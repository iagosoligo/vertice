"""linhas_terreno.py — As linhas que sobressaem numa nuvem vista de cima (só contas: quem lê e grava é o orto_nuvem.py).

Trabalha sobre uma grelha regular (linha 0 a norte): G, a cota do chão, e T, a do ponto mais alto (NaN onde não há).
  - curvatura(): em cada célula, quanto muda o declive e para que lado (a crista de uma aresta é um pico desta mudança);
  - arestas(): as cristas seguidas em linhas com cota, afinadas no perfil através da aresta (de cima e de baixo);
  - edificios(): o contorno do que está alto e é liso (os telhados), com os lados direitos;
  - realce() e pintar(): o sombreado e os traços escuros que se põem por cima da foto.
As coordenadas são em células (coluna, linha), a contar do centro da célula (0, 0); quem chama passa-as a metros.
"""
from __future__ import annotations

import math
from functools import lru_cache

import numpy as np
from scipy import ndimage as ndi

RAIZ = math.sqrt(2 * math.pi)
ALTURA_EDIFICIO = 2.0          # m acima do chão
RUGOSIDADE = 0.10              # m: desvio ao plano local; os telhados têm pouco, as árvores muito
AREA_EDIFICIO = 12.0           # m²


def tapar(G):
    """A grelha sem buracos: cada vazio fica com o valor mais próximo."""
    falta = np.isnan(G)
    if not falta.any():
        return G
    i = ndi.distance_transform_edt(falta, return_distances=False, return_indices=True)
    return G[tuple(i)]


def curvatura(G, cel, sigma):
    """(R, ang, sinal, Z): mudança de declive (m/m), direção através da aresta (rad), +1 côncava (aresta de baixo) ou
    -1 convexa (de cima), e a cota suavizada."""
    ok = ~np.isnan(G)
    if not ok.any():
        v = np.zeros(G.shape, np.float32)
        return v, v, v.astype(np.int8), v
    s, ref = sigma / cel, float(np.nanmedian(G))
    w = ndi.gaussian_filter(ok.astype(np.float32), s)
    Z = ndi.gaussian_filter(np.where(ok, G - ref, 0).astype(np.float32), s) / np.maximum(w, 1e-6)
    zy, zx = np.gradient(Z, cel)
    zyy, zyx = np.gradient(zy, cel)
    _, zxx = np.gradient(zx, cel)
    meio, q = (zxx + zyy) / 2, np.hypot((zxx - zyy) / 2, zyx)
    pos = np.abs(meio + q) > np.abs(meio - q)
    lam = np.where(pos, meio + q, meio - q)
    ang = .5 * np.arctan2(2 * zyx, zxx - zyy) + np.where(pos, 0, np.pi / 2)
    perto = ndi.uniform_filter(ok.astype(np.float32), max(3, int(2 * s) | 1)) > .55
    R = np.where(perto & (w > .5), np.abs(lam) * sigma * RAIZ, 0)
    return R.astype(np.float32), ang.astype(np.float32), np.sign(lam).astype(np.int8), (Z + ref).astype(np.float32)


def picos(R, ang):
    """Onde R é máximo na direção através da aresta."""
    yy, xx = np.mgrid[:R.shape[0], :R.shape[1]].astype(np.float32)
    ux, uy = np.cos(ang), np.sin(ang)
    a = ndi.map_coordinates(R, [yy + uy, xx + ux], order=1, mode="nearest")
    b = ndi.map_coordinates(R, [yy - uy, xx - ux], order=1, mode="nearest")
    return (R > 0) & (R >= a) & (R > b)


_VIZ = [(ry, rx, math.hypot(rx, ry)) for ry in range(-2, 3) for rx in range(-2, 3) if rx or ry]


def _seguir(pico, R, ang, sinal, forte, fraco, parar=None):
    """Liga os picos em linhas, das mais fortes para as mais fracas, pelo vizinho que melhor continua a direção."""
    m = pico & (R > fraco)
    H, W = m.shape
    livre, linhas = m.copy(), []
    J, I = np.nonzero(m & (R > forte))
    for q, n in enumerate(np.argsort(-R[J, I], kind="stable")):
        if parar and q % 2000 == 0:
            parar()
        y, x = int(J[n]), int(I[n])
        if not livre[y, x]:
            continue
        livre[y, x], sn, lados = False, sinal[y, x], []
        a0 = float(ang[y, x])
        for sg in (1, -1):
            dx, dy, cy, cx, ln = -math.sin(a0) * sg, math.cos(a0) * sg, y, x, []
            while True:
                melhor = None
                for ry, rx, r in _VIZ:
                    c = (rx * dx + ry * dy) / r
                    if c < .6:
                        continue
                    a, b = cy + ry, cx + rx
                    if 0 <= a < H and 0 <= b < W and livre[a, b] and sinal[a, b] == sn:
                        v = c - .25 * r
                        if melhor is None or v > melhor[0]:
                            melhor = (v, a, b, rx / r, ry / r)
                if melhor is None:
                    break
                _, cy, cx, ex, ey = melhor
                ln.append((cx, cy))
                livre[max(cy - 1, 0):cy + 2, max(cx - 1, 0):cx + 2] = False
                dx, dy = .7 * dx + .3 * ex, .7 * dy + .3 * ey
                r = math.hypot(dx, dy)
                dx, dy = dx / r, dy / r
            lados.append(ln)
        l = lados[1][::-1] + [(x, y)] + lados[0]
        if len(l) > 2:
            linhas.append((np.array(l, float), int(sn)))
    return linhas


@lru_cache(maxsize=8)
def _modelos(alc):
    """Os perfis possíveis de -alc a alc: um só vinco, ou dois (um degrau: em cima e em baixo). (t, os dois nós de cada um,
    as bases ortonormadas, quantos são de um só vinco)."""
    t = np.linspace(-alc, alc, 25)
    nos = range(2, len(t) - 2)
    pares = [(a, a) for a in nos] + [(a, b) for a in nos for b in nos if b > a]
    Q = np.zeros((len(pares), len(t), 4))
    for k, (a, b) in enumerate(pares):
        c = [np.ones_like(t), t, np.maximum(t - t[a], 0)] + ([np.maximum(t - t[b], 0)] if b > a else [])
        Q[k, :, :len(c)] = np.linalg.qr(np.column_stack(c))[0]
    return t, np.array(pares), Q, len(nos)


def _afinar(l, sn, F, ang, s):
    """Põe cada vértice no vinco do perfil através da aresta (a suavização afasta-o para os lados de um degrau) e dá-lhe
    a cota de lá. l: (x, y) em células; devolve (x, y, z)."""
    p = np.column_stack([ndi.uniform_filter1d(l[:, k], 5, mode="nearest") for k in (0, 1)]) if len(l) > 5 else l.copy()
    tg = np.gradient(p, axis=0)
    tg /= np.maximum(np.hypot(*tg.T), 1e-9)[:, None]
    nx, ny = -tg[:, 1], tg[:, 0]
    alc = max(3.0, 3 * s)
    t, pares, Q, n1 = _modelos(alc)
    Y = ndi.map_coordinates(F, [p[:, 1, None] + ny[:, None] * t, p[:, 0, None] + nx[:, None] * t], order=1, mode="nearest").astype(float)
    Y = ndi.uniform_filter1d(Y, min(9, len(l) | 1), axis=0, mode="nearest")
    base = Y.mean(1, keepdims=True)
    Y0 = Y - base
    tot = (Y0 ** 2).sum(1)
    sse = tot[:, None] - (np.tensordot(Y0, Q, axes=(1, 1)) ** 2).sum(2)
    k = np.arange(len(l))
    i1, i2 = sse[:, :n1].argmin(1), n1 + sse[:, n1:].argmin(1)
    esc = np.where(sse[k, i2] < .5 * sse[k, i1], i2, i1)    # o degrau só se ganhar claramente
    q = Q[esc]
    aj = np.einsum("ntc,nc->nt", q, np.einsum("ntc,nt->nc", q, Y0)) + base
    nos = pares[esc]                                        # (n, 2): iguais quando há um só vinco
    muda = np.stack([sn * (aj[k, v + 2] - 2 * aj[k, v] + aj[k, v - 2]) for v in nos.T], 1)
    qual = muda.argmax(1)
    v = np.where(muda[k, qual] > 0, nos[k, qual], len(t) // 2)
    off, z = t[v], aj[k, v]
    # face vertical (lancil, muro): a grelha não separa os dois vincos; ficam encostados ao meio da face, sem se cruzarem
    vao = t[nos[:, 1]] - t[nos[:, 0]]
    face = (vao > 0) & (vao <= 2.6) & (muda[k, qual] > 0)
    off = np.where(face, t[nos].mean(1) + np.where(qual == 1, .25, -.25), off)
    m = min(9, len(l) | 1)
    off = ndi.uniform_filter1d(ndi.median_filter(off, m, mode="nearest"), min(5, m), mode="nearest")
    z = ndi.uniform_filter1d(ndi.median_filter(z, m, mode="nearest"), min(5, m), mode="nearest")
    return np.column_stack([p[:, 0] + nx * off, p[:, 1] + ny * off, z])


def simplificar(p, tol, tolz=None):
    """Douglas-Peucker em planta e, com tolz, também na cota."""
    n = len(p)
    fica = np.zeros(n, bool)
    fica[[0, -1]] = True
    pilha = [(0, n - 1)]
    while pilha:
        a, b = pilha.pop()
        if b - a < 2:
            continue
        q, v = p[a + 1:b], p[b, :2] - p[a, :2]
        L2 = float(v @ v)
        u = np.clip(((q[:, :2] - p[a, :2]) @ v) / L2, 0, 1) if L2 > 1e-12 else np.zeros(len(q))
        e = np.hypot(*(q[:, :2] - p[a, :2] - u[:, None] * v).T) / tol
        if tolz:
            e = np.maximum(e, np.abs(q[:, 2] - p[a, 2] - u * (p[b, 2] - p[a, 2])) / tolz)
        i = int(e.argmax())
        if e[i] > 1:
            i += a + 1
            fica[i] = True
            pilha += [(a, i), (i, b)]
    return p[fica]


def endireitar_linha(p, cel, tol=.15, minimo=1.5):
    """Os troços direitos de uma linha passam a retas ajustadas (planta e cota); as curvas ficam como estão. Nada mexe mais do
    que uns `tol` metros. tol: o que uma reta pode ondular; minimo: o comprimento a partir do qual conta como reta."""
    n = len(p)
    if n < 5:
        return p
    q = np.column_stack([p[:, :2], np.arange(n)])
    cortes = simplificar(q, max(tol / cel, 1.0))[:, 2].astype(int)
    trocos = []
    for a, b in zip(cortes, cortes[1:]):
        r = p[a:b + 1]
        if _comp(r[[0, -1]]) * cel < minimo or len(r) < 5:
            trocos.append((r, None))
            continue
        folga = min(len(r) // 5, 3)                         # os cantos vêm arredondados
        m = r[folga:len(r) - folga]
        c = m[:, :2].mean(0)
        d = np.linalg.svd(m[:, :2] - c, full_matrices=False)[2][0]
        d = d if d @ (r[-1, :2] - r[0, :2]) > 0 else -d
        u = np.clip((r[:, :2] - c) @ d, (r[0, :2] - c) @ d, (r[-1, :2] - c) @ d)
        trocos.append((np.column_stack([c + u[:, None] * d, r[:, 2:]]), (c, d)))
    saida = [trocos[0][0]]
    for (_, ra), (r, rb) in zip(trocos, trocos[1:]):
        ant = saida[-1]
        if ra and rb:
            det = ra[1][0] * rb[1][1] - ra[1][1] * rb[1][0]
            if abs(det) > .17:                              # duas retas: o canto é onde se cruzam, se for ali
                v = rb[0] - ra[0]
                x = ra[0] + ra[1] * ((v[0] * rb[1][1] - v[1] * rb[1][0]) / det)
                if np.hypot(*(x - (ant[-1, :2] + r[0, :2]) / 2)) * cel < .6:
                    ant[-1, :2] = x
                    r = r.copy()
                    r[0, :2] = x
        elif rb:                                            # curva → reta: a curva acaba onde a reta começa
            ant[-1] = r[0]
        saida.append(r if np.hypot(*(r[0, :2] - ant[-1, :2])) > 1e-9 and (ra and rb) else r[1:] if len(r) > 1 else r)
    return np.vstack(saida)


def _comp(p):
    return float(np.hypot(*np.diff(p[:, :2], axis=0).T).sum())


def partir(p, dentro):
    """Os troços de uma linha onde `dentro` é verdadeiro."""
    m = np.concatenate([[False], dentro, [False]])
    d = np.flatnonzero(m[1:] != m[:-1])
    return [p[a:b] for a, b in zip(d[::2], d[1::2]) if b - a > 2]


def cortar_caixa(p, fechada, caixa):
    """O que de uma linha está dentro da caixa (xa, ya, xb, yb): [(pontos, fechada, cortada no início, cortada no fim)]. O
    corte é exato, com a cota interpolada."""
    xa, ya, xb, yb = caixa
    lo, hi = p[:, :2].min(0), p[:, :2].max(0)
    if lo[0] >= xa and lo[1] >= ya and hi[0] <= xb and hi[1] <= yb:
        return [(p, fechada, False, False)]
    if hi[0] < xa or hi[1] < ya or lo[0] > xb or lo[1] > yb:
        return []
    q = np.vstack([p, p[:1]]) if fechada else p
    saida, atual = [], None                                 # atual: [pontos, cortada no início]
    for i, (a, b) in enumerate(zip(q[:-1], q[1:])):
        d, t0, t1 = b - a, 0.0, 1.0
        for e, m, M in ((0, xa, xb), (1, ya, yb)):
            if abs(d[e]) < 1e-12:
                if not m <= a[e] <= M:
                    t1 = -1
                continue
            u, v = sorted(((m - a[e]) / d[e], (M - a[e]) / d[e]))
            t0, t1 = max(t0, u), min(t1, v)
        if t1 <= t0:
            if atual:
                saida.append((np.array(atual[0]), False, atual[1], True))
                atual = None
            continue
        if atual is None:
            atual = [[a + t0 * d], i > 0 or t0 > 0]        # também quando um vértice cai mesmo na junta
        atual[0].append(a + t1 * d)
        if t1 < 1:
            saida.append((np.array(atual[0]), False, atual[1], True))
            atual = None
    if atual:
        saida.append((np.array(atual[0]), False, atual[1], False))
    if fechada and len(saida) > 1 and not saida[0][2] and not saida[-1][3]:      # o anel começava a meio de um troço
        u, v = saida.pop(), saida.pop(0)
        saida.append((np.vstack([u[0], v[0][1:]]), False, u[2], v[3]))
    return saida


def coser(pecas, tol):
    """Junta as linhas que foram cortadas entre ladrilhos. pecas: [(tipo, pontos (n, 3), fechada, cortada no início, cortada
    no fim)] → [(tipo, pontos, fechada)]. Só liga pontas cortadas, do mesmo tipo e no seguimento uma da outra."""
    pontas, dirs, ids = [], [], []
    for i, (_, p, _, c0, c1) in enumerate(pecas):
        for lado, c in ((0, c0), (1, c1)):
            if c:
                a, b = (p[0], p[1]) if lado == 0 else (p[-1], p[-2])
                pontas.append(a[:2])
                dirs.append((a[:2] - b[:2]) / max(float(np.hypot(*(a[:2] - b[:2]))), 1e-9))
                ids.append(2 * i + lado)
    par = {}
    if len(pontas) > 1:
        from scipy.spatial import cKDTree
        A = np.array(pontas)
        for i, j in sorted(cKDTree(A).query_pairs(tol), key=lambda q: float(np.hypot(*(A[q[0]] - A[q[1]])))):
            a, b = ids[i], ids[j]
            if a not in par and b not in par and pecas[a // 2][0] == pecas[b // 2][0] and float(dirs[i] @ dirs[j]) < -.7 \
                    and (a // 2 != b // 2 or len(pecas[a // 2][1]) > 3):
                par[a], par[b] = b, a
    vistas, saida = set(), []
    for e in sorted(range(2 * len(pecas)), key=lambda e: e in par):       # primeiro as pontas livres
        if e // 2 in vistas:
            continue
        i, p, fecha, junta, q = e // 2, None, pecas[e // 2][2], False, e
        while True:
            vistas.add(q // 2)
            x = pecas[q // 2][1]
            x = x[::-1] if q % 2 else x
            if p is None:
                p = x
            else:
                p, junta = np.vstack([p[:-1], (p[-1:] + x[:1]) / 2, x[1:]]), True
            q = par.get(q ^ 1)
            if q is None:
                break
            if q // 2 in vistas:                            # deu a volta
                fecha, p = True, np.vstack([(p[:1] + p[-1:]) / 2, p[1:-1]])
                break
        saida.append((pecas[i][0], simplificar(p, .03, .03) if junta and not fecha else p, fecha))
    return saida


def arestas(G, cel, sigma, minimo_declive, comprimento, dentro=None, curv=None, parar=None):
    """[(pontos (x, y em células, z em metros), sinal)]. dentro(x, y) → máscara: o que fica de fora corta-se."""
    R, ang, sinal, _ = curv or curvatura(G, cel, sigma)
    F, saida = tapar(G), []
    for l, sn in _seguir(picos(R, ang), R, ang, sinal, minimo_declive, minimo_declive * .5, parar):
        if _comp(l) * cel < comprimento:
            continue
        p = endireitar_linha(_afinar(l, sn, F, ang, sigma / cel), cel)
        for q in partir(p, dentro(p[:, 0], p[:, 1])) if dentro else [p]:
            if _comp(q) * cel >= comprimento:
                saida.append((simplificar(q, .4, .02), sn))
    return saida


def _chao_liso(G, cel):
    """O chão sem buracos e sem pormenor, para medir alturas."""
    H, W = G.shape
    p = max(1, int(round(.5 / cel)))
    C = tapar(G)[::p, ::p]
    C = ndi.zoom(ndi.median_filter(C, 5), p, order=1, grid_mode=True, mode="nearest")[:H, :W]
    return np.pad(C, ((0, H - C.shape[0]), (0, W - C.shape[1])), mode="edge")


def mascara_edificios(T, G, cel):
    """Onde há telhados: mais de 2 m acima do chão, sem chão por baixo, e lisos."""
    H, W = G.shape
    C = _chao_liso(G, cel)
    ref = float(np.nanmedian(C))
    S = np.where(np.isnan(T), C, T) - ref
    S5 = ndi.median_filter(S, 5)
    alto = (S5 - (C - ref) > ALTURA_EDIFICIO) & np.isnan(G)
    w = int(1.5 / cel) | 1
    yy, xx = np.mgrid[:H, :W] * cel
    m = lambda v: ndi.uniform_filter(v, w)
    mz, mx, my = m(S5), m(xx), m(yy)
    sxx, syy = m(xx * xx) - mx * mx, m(yy * yy) - my * my
    sxz, syz = m(xx * S5) - mx * mz, m(yy * S5) - my * mz
    rug = np.sqrt(np.maximum(m(S5 * S5) - mz * mz - sxz ** 2 / np.maximum(sxx, 1e-6) - syz ** 2 / np.maximum(syy, 1e-6), 0))
    liso = ndi.minimum_filter(rug, w) < RUGOSIDADE
    k = max(1, int(.4 / cel))
    ed = ndi.binary_opening(ndi.binary_closing(alto & liso, iterations=2), np.ones((2 * k + 1,) * 2))
    ed = ndi.binary_dilation(ed, iterations=int(.8 / cel), mask=alto | ed)      # até à beira do telhado
    ed = ndi.binary_fill_holes(ndi.binary_opening(ed, np.ones((2 * k + 1,) * 2)))
    lab, n = ndi.label(ed)
    if not n:
        return ed
    idx = range(1, n + 1)
    area = np.bincount(lab.ravel(), minlength=n + 1)[1:] * cel * cel
    parte = ndi.mean(rug < RUGOSIDADE, lab, idx)            # uma copa pode ter um bocado liso; um telhado é quase todo
    return np.isin(lab, 1 + np.flatnonzero((area > AREA_EDIFICIO) & (np.asarray(parte) > .45)))


def _aneis(M):
    """Os contornos fechados da máscara, em células, com a posição entre células."""
    from osgeo import gdal, ogr

    gdal.UseExceptions()
    A = ndi.gaussian_filter(np.pad(M.astype(np.float32), 2), 1.0)
    ds = gdal.GetDriverByName("MEM").Create("", A.shape[1], A.shape[0], 1, gdal.GDT_Float32)
    ds.SetGeoTransform((-2.5, 1, 0, -2.5, 0, 1))
    ds.GetRasterBand(1).WriteArray(A)
    v = ogr.GetDriverByName("MEM").CreateDataSource("")
    cam = v.CreateLayer("c", None, ogr.wkbLineString)
    gdal.ContourGenerateEx(ds.GetRasterBand(1), cam, options=["FIXED_LEVELS=0.5"])
    return [np.array(f.GetGeometryRef().GetPoints())[:, :2] for f in cam]


def _ate_ao_beirado(anel, A, cel, alcance=1.6):
    """Encosta o contorno à beira do telhado: em cada ponto, para fora, até a altura A cair a metade da do telhado ali. A
    máscara fica por dentro, porque na beira a nuvem é rugosa. Os pontos sem uma queda clara seguem os vizinhos."""
    fecha = np.allclose(anel[0], anel[-1])
    P = anel[:-1] if fecha else anel
    n, v = len(P), max(3, int(.6 / cel))
    if n < 4 * v:
        return anel
    tg = ndi.gaussian_filter1d(P, v / 2, axis=0, mode="wrap")
    tg = np.roll(tg, -1, axis=0) - np.roll(tg, 1, axis=0)
    tg /= np.maximum(np.hypot(*tg.T), 1e-9)[:, None]
    nx, ny = tg[:, 1], -tg[:, 0]
    if float(P[:, 0] @ np.roll(P[:, 1], -1) - P[:, 1] @ np.roll(P[:, 0], -1)) < 0:
        nx, ny = -nx, -ny
    t = np.arange(-1.0, alcance + 1e-9, cel / 2) / cel
    Y = ndi.map_coordinates(A, [P[:, 1, None] + ny[:, None] * t, P[:, 0, None] + nx[:, None] * t], order=1, mode="nearest")
    dentro = t * cel <= -.4
    baixo = (Y < np.median(Y[:, dentro], axis=1)[:, None] / 2) & ~dentro
    d = np.where(baixo.any(1), t[baixo.argmax(1)] - .25, np.nan)
    if np.isnan(d).mean() > .8:
        return anel
    larg = min(int(2.5 / cel) | 1, n)                       # a mediana de 2,5 m tira os sítios onde encosta uma árvore
    viz = np.lib.stride_tricks.sliding_window_view(np.pad(d, larg // 2, mode="wrap"), larg)
    import warnings
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        d = np.nan_to_num(np.nanmedian(viz, axis=1))[:n]
    Q = P + np.column_stack([nx, ny]) * d[:, None]
    return _sem_nos(np.vstack([Q, Q[:1]]), cel) if fecha else Q


def _sem_nos(anel, cel):
    """Nos cantos para dentro, o contorno deslocado cruza-se: pinta-se, limpa-se e volta-se a contornar."""
    from osgeo import gdal, ogr

    o = np.floor(anel.min(0)).astype(int) - 3
    w, h = np.ceil(anel.max(0)).astype(int) + 4 - o
    f = 2                                                   # a metade da célula, para não perder a posição
    ds = gdal.GetDriverByName("MEM").Create("", int(w * f), int(h * f), 1, gdal.GDT_Byte)
    ds.SetGeoTransform((o[0] - .5, 1 / f, 0, o[1] - .5, 0, 1 / f))
    v = ogr.GetDriverByName("MEM").CreateDataSource("")
    cam = v.CreateLayer("p", None, ogr.wkbPolygon)
    r, g, e = ogr.Geometry(ogr.wkbLinearRing), ogr.Geometry(ogr.wkbPolygon), ogr.Feature(cam.GetLayerDefn())
    for x, y in anel:
        r.AddPoint_2D(float(x), float(y))
    g.AddGeometry(r)
    e.SetGeometry(g)
    cam.CreateFeature(e)
    gdal.RasterizeLayer(ds, [1], cam, burn_values=[1])
    M = ds.ReadAsArray() > 0
    k = np.ones((2 * max(1, int(round(.4 * f / cel))) + 1,) * 2)
    M = ndi.binary_opening(ndi.binary_closing(np.pad(M, 20), k), k)[20:-20, 20:-20]
    novos = _aneis(M)
    if not novos:
        return anel
    n = max(novos, key=len)
    return (n + .5) / f - .5 + o


def _endireitar(anel, cel, tol=.30):
    """Um contorno fechado com os lados em retas ajustadas; as que andam perto de 90° da principal ficam a 90°."""
    P = anel[:-1] if np.allclose(anel[0], anel[-1]) else anel
    c = P.mean(0)
    P = np.roll(P, -int(np.hypot(*(P - c).T).argmax()), axis=0)
    s = simplificar(np.vstack([P, P[:1]]), tol / cel)
    if len(s) < 4:
        return None
    i = [int(np.hypot(*(P - q).T).argmin()) for q in s[:-1]] + [len(P)]
    lados = []
    for a, b in zip(i, i[1:]):
        q = P[a:b + 1] if b < len(P) else np.vstack([P[a:], P[:1]])
        folga = min(len(q) // 4, max(1, int(.3 / cel)))     # as pontas arredondam no canto
        r = q[folga:len(q) - folga] if len(q) - 2 * folga > 2 else q
        m = r.mean(0)
        d = np.linalg.svd(r - m, full_matrices=False)[2][0]
        if d @ (q[-1] - q[0]) < 0:
            d = -d
        lados.append([m, math.atan2(d[1], d[0]), float(np.hypot(*(q[-1] - q[0]))), q[0], q[-1]])
    # a direção principal: a soma dos lados, com o ângulo a 4 voltas
    z = sum(L * np.exp(4j * a) for _, a, L, _, _ in lados)
    princ = float(np.angle(z)) / 4
    for l in lados:
        dif = (l[1] - princ + math.pi / 4) % (math.pi / 2) - math.pi / 4
        if abs(dif) < math.radians(6 if l[2] * cel > 3 else 15):
            l[1] -= dif
    # cantos cortados: um lado curto e enviesado entre dois que se cruzam sai, e o canto é o cruzamento
    k = 0
    while len(lados) > 4 and k < len(lados):
        a, m, b = lados[k - 1], lados[k], lados[(k + 1) % len(lados)]
        fora = abs((m[1] - princ + math.pi / 4) % (math.pi / 2) - math.pi / 4)
        if m[2] * cel < 1.2 and fora > math.radians(15) and min(a[2], b[2]) > m[2] and abs(math.sin(a[1] - b[1])) > .7:
            a[4] = b[3] = (m[3] + m[4]) / 2
            del lados[k]
        else:
            k += 1
    # lados seguidos com a mesma direção: juntam-se, se estiverem na mesma reta; senão ficam ligados por um degrau
    k = 0
    while len(lados) > 3 and k < len(lados):
        a, b = lados[k], lados[(k + 1) % len(lados)]
        n = np.array([-math.sin(a[1]), math.cos(a[1])])
        if abs((a[1] - b[1] + math.pi) % (2 * math.pi) - math.pi) < math.radians(3) and abs((b[0] - a[0]) @ n) < tol / cel:
            t = a[2] + b[2]
            a[0], a[2], a[4] = (a[0] * a[2] + b[0] * b[2]) / t, t, b[4]
            del lados[(k + 1) % len(lados)]
            k = 0
        else:
            k += 1
    pts = []
    for j, a in enumerate(lados):
        b = lados[(j + 1) % len(lados)]
        da, db = (np.array([math.cos(v[1]), math.sin(v[1])]) for v in (a, b))
        det = da[0] * db[1] - da[1] * db[0]
        if abs(det) > math.sin(math.radians(12)):
            v = b[0] - a[0]
            q = a[0] + da * ((v[0] * db[1] - v[1] * db[0]) / det)
            if np.hypot(*(q - a[4])) * cel < .8:            # o cruzamento longe do canto fazia bicos
                pts.append(q)
                continue
        pts += [a[0] + da * float((a[4] - a[0]) @ da), b[0] + db * float((b[3] - b[0]) @ db)]
    return np.array(pts)


def edificios(T, G, cel, dentro=None, mascara=None):
    """[(pontos (x, y em células), fechada)]: os contornos dos telhados. Os que saem da zona vêm cortados e abertos."""
    M = mascara_edificios(T, G, cel) if mascara is None else mascara
    H, W = M.shape
    A, saida = None, []
    for anel in _aneis(M):
        if A is None:
            A = np.maximum(ndi.median_filter(tapar(T), 3) - _chao_liso(G, cel), 0)
        bordo = (anel.min() < 1) or anel[:, 0].max() > W - 2 or anel[:, 1].max() > H - 2
        anel = _ate_ao_beirado(anel, A, cel)
        f = _endireitar(anel, cel)
        if f is None or len(f) < 3:
            continue
        x, y = f.T
        area = abs(float(x @ np.roll(y, -1) - y @ np.roll(x, -1))) / 2 * cel * cel
        if area < AREA_EDIFICIO:
            continue
        cd = dentro(anel[:, 0], anel[:, 1]) if dentro else np.ones(len(anel), bool)
        if not bordo and cd.any():
            saida.append((f, True))
        elif bordo:
            saida += [(simplificar(q, .3 / cel), False) for q in partir(anel, cd)]
    return saida


# ---------------------------------------------------------------- o realce da imagem
def sombra(D, cel):
    """Relevo sombreado de várias direções (0 a 1; 0,5 no plano), para não depender de onde vem a luz."""
    zy, zx = np.gradient(D, cel)
    n = np.sqrt(1 + zx * zx + zy * zy)
    alt, soma, pesos = math.radians(45), 0, 0
    for az, w in ((315, .5), (270, .2), (0, .2), (45, .1)):
        a = math.radians(az)
        lx, ly, lz = math.sin(a) * math.cos(alt), math.cos(a) * math.cos(alt), math.sin(alt)
        soma = soma + w * np.clip((-zx * lx + zy * ly + lz) / n, 0, 1)     # zy a crescer para sul
        pesos += w
    return np.clip(soma / pesos / (2 * math.sin(alt)), 0, 1).astype(np.float32)


def realce(D, cel, sigma, ref, parar=None):
    """(sombra 0–1, traços) da superfície D sem buracos. Cada traço é (pontos x, y em células, força 0–1): linhas contínuas,
    e não células escurecidas, que ficavam em degraus. ref: a mudança de declive que já dá um traço cheio."""
    R, ang, sinal, Z = curvatura(D, cel, sigma)
    tracos = []
    for l, sn in _seguir(picos(R, ang), R, ang, sinal, ref * .5, ref * .3, parar):
        if _comp(l) * cel < 1.0:                            # os picos soltos (relva, copas) não se desenham
            continue
        c = l.astype(int)
        forca = float(np.clip((np.median(R[c[:, 1], c[:, 0]]) / ref - .35) / .65, .15, 1))
        tracos.append((endireitar_linha(_afinar(l, sn, D, ang, sigma / cel), cel)[:, :2], forca))
    return sombra(Z, cel), tracos


def pintar(tracos, W, H, largura):
    """Os traços (em píxeis da imagem) com as margens suaves: a tinta, de 0 a 1, numa imagem de H × W."""
    T, m = np.zeros((H, W), np.float32), largura / 2 + 1
    for p, forca in tracos:
        a, b = p[:-1], p[1:]
        lo, hi = np.minimum(a, b) - m, np.maximum(a, b) + m
        for k in np.flatnonzero((hi[:, 0] > 0) & (hi[:, 1] > 0) & (lo[:, 0] < W) & (lo[:, 1] < H)):
            x0, y0 = max(int(lo[k, 0]), 0), max(int(lo[k, 1]), 0)
            x1, y1 = min(int(hi[k, 0]) + 2, W), min(int(hi[k, 1]) + 2, H)
            if x1 <= x0 or y1 <= y0:
                continue
            X, Y = np.arange(x0, x1)[None, :] - a[k, 0], np.arange(y0, y1)[:, None] - a[k, 1]
            v = b[k] - a[k]
            u = np.clip((X * v[0] + Y * v[1]) / max(float(v @ v), 1e-12), 0, 1)
            d = np.hypot(X - u * v[0], Y - u * v[1])
            z = T[y0:y1, x0:x1]
            np.maximum(z, forca * np.clip(largura / 2 + .5 - d, 0, 1), out=z)
    return T
