"""paredes_nuvem.py — Paredes de uma fatia da nuvem (horizontal ou vertical) e arestas de uma fachada, em polilinhas
(sem servidor: testável à parte).

    r = detetar(x, y, z=None)  →  {"linhas": [{"pts": [[x, y], ...], "fechada": bool}], "comprimento", "rms", "retas"}

Passos:
  1. os pontos reduzem-se a um por célula de 1 cm; tira-se o que não sobe com a fatia (tampos, ruído);
  2. a direção local de cada ponto (os vizinhos a menos de 10 cm) escolhe as sementes;
  3. cada semente cresce numa reta, com os pontos a menos de `tol`, até haver um vazio maior do que `vao`;
  4. as retas perto das direções principais do edifício endireitam-se, só se as pontas mexerem menos do que `tol`;
  5. juntam-se as retas no mesmo alinhamento, fecham-se os cantos na interseção (e os topos curtos, se lá houver
     pontos), encadeiam-se em polilinhas e tiram-se os traços curtos e soltos.
Os pilares e as curvas saem antes (círculos e arcos, em `arco`); as curvas largas saem das retas, que delas fazem cordas.
Cada face da parede é uma linha. Onde não há pontos não se desenha nada (portas, janelas até ao chão, sombras).
"""
from __future__ import annotations

import math

import numpy as np
from scipy.spatial import cKDTree

CEL = 0.01            # m: um ponto por célula
RAIO = 0.10           # m: vizinhança da direção local
VIZINHOS = 24
MAX_CELULAS = 1_500_000


class MuitosPontos(ValueError):
    pass


def _reduzir(x, y):
    """Um ponto por célula (a média dos que lá caem)."""
    i, j = np.floor(x / CEL).astype(np.int64), np.floor(y / CEL).astype(np.int64)
    _, inv, n = np.unique(i * (1 << 32) + j, return_inverse=True, return_counts=True)
    inv = inv.ravel()
    return np.column_stack([np.bincount(inv, x) / n, np.bincount(inv, y) / n])


def _que_sobem(x, y, z, faixas=5, minimo=3, cel=0.05, poucos=12):
    """Tira o que tem muitos pontos mas não ocupa a maior parte da altura da fatia (tampos, folhagem). As células com
    poucos pontos ficam (paredes vistas de longe ou de lado), menos as da borda de um tampo. Se sobrar pouco, fica tudo."""
    z0, z1 = np.percentile(z, [0.5, 99.5])
    if z1 - z0 < 0.04:
        return np.ones(len(x), bool)
    f = np.clip(((z - z0) / (z1 - z0) * faixas).astype(int), 0, faixas - 1)
    i, j = np.floor(x / cel).astype(np.int64), np.floor(y / cel).astype(np.int64)
    ch, inv = np.unique(i * (1 << 32) + j, return_inverse=True)
    inv = inv.ravel()
    tem = np.zeros((len(ch), faixas), bool)
    tem[inv, f] = True
    n = np.bincount(inv)
    viz_n, viz_tem = np.zeros(len(ch), int), np.zeros((len(ch), faixas), bool)      # a célula e as 8 à volta
    for di in (-1, 0, 1):
        for dj in (-1, 0, 1):
            k = np.searchsorted(ch, ch + di * (1 << 32) + dj)
            k[k == len(ch)] = 0
            ha = ch[k] == ch + di * (1 << 32) + dj
            viz_n += np.where(ha, n[k], 0)
            viz_tem |= tem[k] & ha[:, None]
    rala = (n < poucos) & ((viz_n < 3 * poucos) | (viz_tem.sum(1) >= minimo))
    m = ((tem.sum(1) >= minimo) | rala)[inv]
    return m if m.mean() >= 0.4 else np.ones(len(x), bool)


def _direcoes(P, arv):
    """Direção local e linearidade (0 a 1) de cada ponto."""
    dirs, lin = np.zeros((len(P), 2)), np.zeros(len(P))
    for a in range(0, len(P), 100_000):
        b = min(a + 100_000, len(P))
        d, k = arv.query(P[a:b], k=min(VIZINHOS, len(P)), distance_upper_bound=RAIO, workers=-1)
        ok = np.isfinite(d)
        n = ok.sum(1)
        Q = np.where(ok[..., None], P[np.where(ok, k, 0)], 0.0)
        c = Q.sum(1) / np.maximum(n, 1)[:, None]
        D = np.where(ok[..., None], Q - c[:, None], 0.0)
        xx, yy, xy = (D[..., 0] ** 2).sum(1), (D[..., 1] ** 2).sum(1), (D[..., 0] * D[..., 1]).sum(1)
        ang = 0.5 * np.arctan2(2 * xy, xx - yy)
        r = np.hypot((xx - yy) / 2, xy)
        l1, l2 = (xx + yy) / 2 + r, (xx + yy) / 2 - r
        dirs[a:b] = np.column_stack([np.cos(ang), np.sin(ang)])
        lin[a:b] = np.where(n >= 5, 1 - np.sqrt(np.maximum(l2, 0) / np.maximum(l1, 1e-12)), 0)
    return dirs, lin


def _ajustar(Q):
    c = Q.mean(0)
    xx, xy, yy = ((Q[:, 0] - c[0]) ** 2).sum(), ((Q[:, 0] - c[0]) * (Q[:, 1] - c[1])).sum(), ((Q[:, 1] - c[1]) ** 2).sum()
    a = 0.5 * math.atan2(2 * xy, xx - yy)
    return c, np.array([math.cos(a), math.sin(a)])


def _troco(t, vao):
    """Dos t ordenados, a parte seguida (sem vazios maiores do que `vao`) que contém o 0."""
    o = np.argsort(t)
    s = t[o]
    cortes = np.flatnonzero(np.diff(s) > vao)
    i = np.searchsorted(s, 0.0)
    ini = cortes[cortes < i - 0.5]
    fim = cortes[cortes >= i]
    a = ini[-1] + 1 if len(ini) else 0
    b = fim[0] + 1 if len(fim) else len(s)
    return o[a:b]


def _aparar(t, vazio=0.08, curto=0.12):
    """Tira das pontas os bocados curtos separados por um vazio: são a outra face da parede que se cruza, não esta."""
    o = np.argsort(t)
    s = t[o]
    cortes = np.flatnonzero(np.diff(s) > vazio) + 1
    a, b = 0, len(s)
    while len(cortes) and s[cortes[-1]:b][-1] - s[cortes[-1]] < curto:
        b, cortes = cortes[-1], cortes[:-1]
    while len(cortes) and s[cortes[0] - 1] - s[a] < curto:
        a, cortes = cortes[0], cortes[1:]
    return o[a:b]


def _crescer(P, arv, livre, dirs, lin, s, tol, vao):
    c, d = P[s], dirs[s]
    L, melhor = 0.3, None
    for _ in range(14):
        k = np.asarray(arv.query_ball_point(c, L))
        k = k[livre[k]]
        for _ in range(2):
            q = P[k] - c
            m = np.abs(q[:, 0] * d[1] - q[:, 1] * d[0]) <= tol
            m &= (lin[k] < 0.6) | (np.abs(dirs[k, 0] * d[1] - dirs[k, 1] * d[0]) < 0.35)
            kk = k[m]
            if len(kk) < 8:
                return None
            t = (P[kk] - c) @ d
            kk = kk[_troco(t, vao)]
            if len(kk) < 8:
                return None
            _, d2 = _ajustar(P[kk])
            c0 = P[kk].mean(0)
            d = d2 if d2 @ d > 0 else -d2
            c = c0 + d * ((c - c0) @ d)            # a semente, projetada na reta nova
        t = (P[kk] - c) @ d
        melhor = (kk, c, d, float(t.min()), float(t.max()))
        if max(-t.min(), t.max()) < L - vao:
            break
        L *= 1.8
    return melhor


def _retas(P, tol, vao, minimo):
    arv = cKDTree(P)
    dirs, lin = _direcoes(P, arv)
    livre = np.ones(len(P), bool)
    semente = lin > 0.75
    saida = []
    for s in np.argsort(-lin, kind="stable"):
        if not semente[s]:
            if lin[s] <= 0.75:
                break
            continue
        if not livre[s]:
            continue
        semente[arv.query_ball_point(P[s], 0.03)] = False       # não insistir no mesmo sítio
        for v in (vao, vao / 3):                                # muito esburacada: outra vez, só com o troço mais cheio
            r = _crescer(P, arv, livre, dirs, lin, s, tol, v)
            if r is None:
                break
            kk, c, d, t0, t1 = r
            t = (P[kk] - c) @ d
            m = _aparar(t)
            kk, t = kk[m], t[m]
            t0, t1 = float(t.min()), float(t.max())
            comp = t1 - t0
            cheio = len(np.unique(((t - t0) / 0.05).astype(int))) / max(1, math.ceil(comp / 0.05))
            if cheio >= 0.6:
                break
        if r is None or comp < minimo or cheio < 0.6:
            continue
        e = (P[kk] - c) @ np.array([-d[1], d[0]])
        viz = np.asarray(arv.query_ball_point(c + d * (t0 + t1) / 2, comp / 2 + tol))
        q = P[viz] - c
        tt = q @ d
        gasto = viz[(np.abs(q[:, 0] * d[1] - q[:, 1] * d[0]) <= 1.6 * tol) & (tt >= t0 - tol) & (tt <= t1 + tol)]
        livre[gasto] = False
        saida.append({"a": c + d * t0, "b": c + d * t1, "n": len(kk), "e2": float((e ** 2).sum())})
    return saida


# ---------------------------------------------------------------- círculos e arcos
RAIO_MIN, RAIO_MAX = 0.04, 30.0


def _circulo(Q):
    """Círculo por mínimos quadrados: (centro, raio), ou None se os pontos estiverem em linha."""
    m = Q.mean(0)
    q = Q - m
    A = np.column_stack([q, np.ones(len(q))])
    try:
        a, b, c = np.linalg.solve(A.T @ A, A.T @ (q ** 2).sum(1))
    except np.linalg.LinAlgError:
        return None
    r2 = c + (a * a + b * b) / 4
    return (m + (a / 2, b / 2), math.sqrt(r2)) if r2 > 0 else None


def _verificar_arco(P, arv, livre, c, r, s, vao):
    """Afina o círculo com os pontos seguidos que lhe pertencem (a partir do ponto s) e diz se é mesmo um arco."""
    kk = None
    for _ in range(4):
        if not RAIO_MIN <= r <= RAIO_MAX:
            return None
        tol = min(0.025, max(0.010, 0.10 * r))
        k = np.asarray(arv.query_ball_point(c, r + 3 * tol))
        k = k[livre[k]] if len(k) else k
        if len(k) < 8:
            return None
        q = P[k] - c
        d = np.hypot(q[:, 0], q[:, 1])
        m = np.abs(d - r) <= tol
        q, kk = q[m], k[m]
        if len(kk) < 8:
            return None
        a = np.arctan2(q[:, 1], q[:, 0])
        s0 = P[s] - c
        a = (a - math.atan2(s0[1], s0[0]) + math.pi) % (2 * math.pi) - math.pi          # 0 na semente
        salto = min(vao, 0.8 * r) / r
        o = np.argsort(a)
        v = a[o]
        cortes = np.flatnonzero(np.diff(v) > salto)
        if len(cortes) and v[0] + 2 * math.pi - v[-1] <= salto:                          # o troço passa pelos ±180°
            v = np.concatenate([v[cortes[-1] + 1:] - 2 * math.pi, v[:cortes[-1] + 1]])
            o = np.concatenate([o[cortes[-1] + 1:], o[:cortes[-1] + 1]])
            cortes = np.flatnonzero(np.diff(v) > salto)
        i = np.searchsorted(v, 0.0)
        ini, fim = cortes[cortes < i - 0.5], cortes[cortes >= i]
        o = o[(ini[-1] + 1 if len(ini) else 0):(fim[0] + 1 if len(fim) else len(v))]
        kk = kk[o]
        if len(kk) < 8:
            return None
        novo = _circulo(P[kk])
        if novo is None:
            return None
        # desiste cedo: a volta que há fica longe da que se pede
        volta = float(v[-1] - v[0]) if len(kk) == len(v) else len(np.unique(np.round(a[o] / 0.2))) * 0.2
        if r < 1.5 and volta < math.radians(60):
            return None
        c, r = novo
    if not RAIO_MIN <= r <= RAIO_MAX:
        return None
    q = P[kk] - c
    a = np.unwrap(np.arctan2(q[:, 1], q[:, 0]))
    a0, a1 = float(a.min()), float(a.max())
    giro, e = a1 - a0, np.hypot(q[:, 0], q[:, 1]) - r
    if giro < math.radians(200 if r < 0.16 else 150 if r < 0.3 else 100 if r < 1.5 else 20) or r * giro < 0.25:
        return None
    if r * (1 - math.cos(min(giro, math.pi) / 2)) < 0.15 and giro < math.radians(100):   # quase uma reta
        return None
    if math.sqrt(float((e ** 2).mean())) > min(0.013, max(0.006, 0.08 * r)):
        return None
    passo = max(0.05 / r, math.radians(3)) if r > 0.2 else math.radians(20)
    if len(np.unique(((a - a0) / passo).astype(int))) < 0.75 * math.ceil(giro / passo):
        return None
    # um canto reto também aceita um arco encostado às duas faces, mas o desvio vai e vem ao longo dele
    nb = max(6, min(24, int(r * giro / 0.04)))
    b = np.minimum(((a - a0) / giro * nb).astype(int), nb - 1)
    cb = np.bincount(b, minlength=nb)
    mb = (np.bincount(b, e, minlength=nb) / np.maximum(cb, 1))[cb > 0]
    if len(mb) < 0.8 * nb or math.sqrt(float((mb ** 2).mean())) > (0.006 if giro > math.radians(240) else min(0.006, 0.003 + 0.01 * r)):
        return None
    # uma mancha ou um anel grosso também têm pontos a esta distância: o arco tem de se destacar do que o rodeia
    k = np.asarray(arv.query_ball_point(c, r + max(4 * tol, 0.03)))
    q = P[k] - c
    d = np.hypot(q[:, 0], q[:, 1])
    dentro = (np.arctan2(q[:, 1], q[:, 0]) - a0) % (2 * math.pi) <= giro
    perto = dentro & (d > r - max(4 * tol, 0.03))
    if giro < math.radians(300):                                                       # e deixa o bico do canto por fora
        k2 = np.asarray(arv.query_ball_point(c, 1.45 * r + 0.02))
        q2 = P[k2] - c
        fora = (np.hypot(q2[:, 0], q2[:, 1]) > r + 1.5 * tol) & ((np.arctan2(q2[:, 1], q2[:, 0]) - a0) % (2 * math.pi) <= giro)
        if fora.sum() > (0.10 if r < 1.5 else 0.5) * len(kk):
            return None
    if len(kk) < 0.6 * perto.sum() or (r < 0.6 and len(kk) < 0.6 * dentro.sum()):
        return None
    # as retas que saem do arco ainda entram na folga e abrem o raio: afina só com os pontos mesmo em cima dele
    gasto = k[perto & (np.abs(d - r) <= 2 * tol)]
    c0, r0 = c, r
    for _ in range(6):
        d = np.hypot(*(P[kk] - c).T) - r
        f = np.abs(d) <= max(0.006, 2.5 * 1.4826 * float(np.median(np.abs(d))))
        novo = _circulo(P[kk[f]]) if f.sum() >= 8 else None
        if novo is None or abs(novo[1] - r0) > 0.15 * r0:
            break
        c, r = novo
    d = np.hypot(*(P[kk] - c).T) - r
    f = np.abs(d) <= max(0.006, 2.5 * 1.4826 * float(np.median(np.abs(d))))
    a = np.unwrap(np.arctan2(*(P[kk[f]] - c).T[::-1])) if f.sum() >= 8 else a
    if a.max() - a.min() > 0.6 * giro:
        kk, e, a0, a1 = kk[f], d[f], float(a.min()), float(a.max())
        giro = a1 - a0
    else:
        c, r = c0, r0
    inteiro = giro > math.radians(300) or (r < 0.35 and giro > math.radians(200))
    return {"c": c, "r": r, "a0": a0, "a1": a1, "inteiro": inteiro, "n": len(kk), "e2": float((e ** 2).sum()),
            "gasto": gasto}


def _ralos(P, cel):
    _, k = np.unique(np.floor(P / cel).astype(np.int64) @ np.array([1 << 32, 1]), return_index=True)
    return k


def _circulos(P, arv, sementes, R):
    """Os círculos que passam na vizinhança (raio R) de cada semente, todos de uma vez: índices bons, centros e raios."""
    viz = arv.query_ball_point(sementes, R, workers=-1)
    n = np.array([len(v) for v in viz])
    bons = np.flatnonzero(n >= 8)
    if not len(bons):
        return bons, np.zeros((0, 2)), np.zeros(0)
    n = n[bons]
    de = np.repeat(np.arange(len(bons)), n)
    q = P[np.concatenate([viz[b] for b in bons])] - sementes[bons][de]
    u, v, w = q[:, 0], q[:, 1], (q ** 2).sum(1)
    som = lambda a: np.bincount(de, a, minlength=len(bons))
    A = np.empty((len(bons), 3, 3))
    A[:, 0, 0], A[:, 1, 1], A[:, 2, 2] = som(u * u) + 1e-12, som(v * v) + 1e-12, n
    A[:, 0, 1] = A[:, 1, 0] = som(u * v)
    A[:, 0, 2] = A[:, 2, 0] = som(u)
    A[:, 1, 2] = A[:, 2, 1] = som(v)
    mau = np.abs(np.linalg.det(A)) < 1e-18
    A[mau] = np.eye(3)
    s = np.linalg.solve(A, np.stack([som(u * w), som(v * w), som(w)], 1)[:, :, None])[:, :, 0]
    c = s[:, :2] / 2
    r = np.sqrt(np.maximum(s[:, 2] + (c ** 2).sum(1), 0))
    e = som(np.abs(np.hypot(u - c[de, 0], v - c[de, 1]) - r[de])) / n
    ok = ~mau & (r >= RAIO_MIN) & (r <= 4 * R) & (e <= 0.02)                      # senão é quase direito a esta escala
    return bons[ok], c[ok] + sementes[bons[ok]], r[ok]


def _arcos_pequenos(P, vao, raio_min):
    """Pilares, tubos e curvas apertadas (até uns 3 m de raio), antes das retas."""
    arv, livre, saida = cKDTree(P), np.ones(len(P), bool), []
    sem = _ralos(P, 0.06)
    for R, cel in ((0.12, 0.01), (0.30, 0.02), (0.75, 0.04)):
        Q = P if cel <= 0.01 else P[_ralos(P, cel)]
        aq = cKDTree(Q)
        for ini in range(0, len(sem), 5000):
            lote = sem[ini:ini + 5000]
            for k, c, r in zip(*_circulos(Q, aq, P[lote], R)):
                if r >= 0.8 * raio_min and livre[lote[k]]:
                    a = _verificar_arco(P, arv, livre, c, r, lote[k], vao)
                    if a and a["r"] >= raio_min:
                        livre[a["gasto"]] = False
                        saida.append(a)
    return saida, livre


def _arcos_grandes(P, retas, vao):
    """Paredes curvas largas: as retas fizeram delas cordas seguidas, a rodar para o mesmo lado."""
    if len(retas) < 2:
        return [], retas
    arv, livre, saida = cKDTree(P), np.ones(len(P), bool), []
    pontas = np.array([p for r in retas for p in (r["a"], r["b"])])
    gastas = set()
    for i, j in sorted(cKDTree(pontas).query_pairs(vao), key=lambda ij: -_comp(retas[ij[0] // 2]) - _comp(retas[ij[1] // 2])):
        ri, rj = i // 2, j // 2
        if ri == rj or ri in gastas or rj in gastas:
            continue
        va, vb = pontas[i] - pontas[i ^ 1], pontas[j ^ 1] - pontas[j]
        giro = abs(math.degrees(math.atan2(va[0] * vb[1] - va[1] * vb[0], va @ vb)))
        if not 2 < giro < 60:
            continue
        cordas = np.array([pontas[i ^ 1], (pontas[i] + pontas[i ^ 1]) / 2, (pontas[i] + pontas[j]) / 2, (pontas[j] + pontas[j ^ 1]) / 2, pontas[j ^ 1]])
        ci = _circulo(cordas)
        if ci is None:
            continue
        s = int(arv.query(cordas[2])[1])
        a = _verificar_arco(P, arv, livre, ci[0], ci[1], s, vao)
        if not a:
            continue
        for q, r in enumerate(retas):                                       # as cordas que o arco substitui
            if q in gastas:
                continue
            t = r["a"] + (r["b"] - r["a"]) * np.linspace(0, 1, 9)[:, None] - a["c"]
            ang = (np.arctan2(t[:, 1], t[:, 0]) - a["a0"]) % (2 * math.pi)
            if ((np.abs(np.hypot(t[:, 0], t[:, 1]) - a["r"]) < 0.06) & (ang <= a["a1"] - a["a0"])).mean() >= 0.7:
                gastas.add(q)
        livre[a["gasto"]] = False
        saida.append(a)
    return saida, [r for q, r in enumerate(retas) if q not in gastas]


def _ponta_arco(a, qual):
    g = a["a1"] if qual else a["a0"]
    return a["c"] + a["r"] * np.array([math.cos(g), math.sin(g)])


def _colar_aos_arcos(retas, arcos, tol, alcance=0.25):
    """A ponta de uma reta que acaba junto à ponta de um arco, no mesmo alinhamento, passa para lá."""
    for a in arcos:
        for X in () if a["inteiro"] else (_ponta_arco(a, 0), _ponta_arco(a, 1)):
            for r in retas:
                L = _comp(r)
                for k, o in (("a", "b"), ("b", "a")):
                    w, d = X - r[k], (r[k] - r[o]) / L
                    if abs(w @ d) < min(alcance, L / 2) and abs(w[0] * d[1] - w[1] * d[0]) <= tol:
                        r[k] = X.copy()
                        break


def _linha_do_arco(a):
    giro = 2 * math.pi if a["inteiro"] else a["a1"] - a["a0"]
    n = max(6, math.ceil(giro / (2 * math.acos(1 - min(0.003 / a["r"], 0.1)))))            # flecha de 3 mm
    g = a["a0"] + giro * np.arange(n if a["inteiro"] else n + 1) / n
    pts = np.column_stack([a["c"][0] + a["r"] * np.cos(g), a["c"][1] + a["r"] * np.sin(g)])
    return {"pts": pts.tolist(), "fechada": a["inteiro"],
            "arco": {"c": a["c"].tolist(), "r": a["r"], "a0": math.degrees(a["a0"]) % 360, "a1": math.degrees(a["a0"] + giro) % 360,
                     "inteiro": a["inteiro"]}}


def _ang(r):
    v = r["b"] - r["a"]
    return math.atan2(v[1], v[0])


def _comp(r):
    return float(np.hypot(*(r["b"] - r["a"])))


def _endireitar(retas, tol):
    """Roda para as direções principais (a 90° entre si) as retas que quase lá estão, se as pontas mexerem menos do que tol."""
    livres = list(range(len(retas)))
    principais = []
    for _ in range(3):
        if not livres:
            break
        th = np.array([_ang(retas[i]) for i in livres])
        w = np.array([_comp(retas[i]) for i in livres])
        h, _ = np.histogram(np.degrees(th) % 90, bins=180, range=(0, 90), weights=w)
        s = h + np.roll(h, 1) + np.roll(h, -1)
        if s.max() < 0.15 * sum(_comp(r) for r in retas):
            break
        th0 = math.radians((np.argmax(s) + 0.5) / 2)
        dif = (th - th0 + math.pi / 4) % (math.pi / 2) - math.pi / 4
        perto = np.abs(dif) < math.radians(1.5)
        th0 += float(np.sum(dif[perto] * w[perto] ** 2) / np.sum(w[perto] ** 2))
        principais.append(math.degrees(th0) % 90)
        dif = (th - th0 + math.pi / 4) % (math.pi / 2) - math.pi / 4
        resto = []
        for i, df in zip(livres, dif):
            r = retas[i]
            c, v = _comp(r), r["b"] - r["a"]
            if abs(df) < math.radians(4) and c / 2 * abs(math.sin(df)) <= tol:
                m, a = (r["a"] + r["b"]) / 2, math.atan2(v[1], v[0]) - df
                u = np.array([math.cos(a), math.sin(a)]) * c / 2
                r["a"], r["b"] = m - u, m + u
            elif abs(df) >= math.radians(4):
                resto.append(i)
        livres = resto
    return principais


def _juntar(retas, tol, vao):
    """Retas no mesmo alinhamento e seguidas (ou sobrepostas) passam a uma."""
    retas = sorted(retas, key=_comp, reverse=True)
    mudou = True
    while mudou:
        mudou = False
        for i in range(len(retas)):
            r = retas[i]
            if r is None:
                continue
            L = _comp(r)
            d = (r["b"] - r["a"]) / L
            for j in range(i + 1, len(retas)):
                q = retas[j]
                if q is None:
                    continue
                va, vb = q["a"] - r["a"], q["b"] - r["a"]
                if abs(va[0] * d[1] - va[1] * d[0]) > tol or abs(vb[0] * d[1] - vb[1] * d[0]) > tol:
                    continue
                ta, tb = sorted((float(va @ d), float(vb @ d)))
                if ta > L + vao or tb < -vao:
                    continue
                t0, t1 = min(0.0, ta), max(L, tb)
                r["a"], r["b"] = r["a"] + d * t0, r["a"] + d * t1
                r["n"] += q["n"]
                r["e2"] += q["e2"]
                L = _comp(r)
                retas[j] = None
                mudou = True
    return [r for r in retas if r is not None]


def _cantos(retas, alcance):
    """Fecha os cantos: as pontas de duas retas que se cruzam perto passam para a interseção; as que quase tocam a meio
    de outra esticam-se (ou encurtam-se) até ela. Devolve as ligações entre pontas."""
    n = len(retas)
    if not n:
        return []
    pontas = np.array([p for r in retas for p in (r["a"], r["b"])])
    d = np.array([(r["b"] - r["a"]) / _comp(r) for r in retas])
    comp = np.array([_comp(r) for r in retas])
    cand = []
    for i, j in cKDTree(pontas).query_pairs(2 * alcance):
        ri, rj = i // 2, j // 2
        if ri == rj:
            continue
        cr = d[ri][0] * d[rj][1] - d[ri][1] * d[rj][0]
        if abs(cr) < math.sin(math.radians(20)):
            continue
        w = pontas[j] - pontas[i]
        t = (w[0] * d[rj][1] - w[1] * d[rj][0]) / cr
        X = pontas[i] + d[ri] * t
        di, dj = np.hypot(*(X - pontas[i])), np.hypot(*(X - pontas[j]))
        if di <= min(alcance, 0.45 * comp[ri]) and dj <= min(alcance, 0.45 * comp[rj]):
            cand.append((di + dj, i, j, X))
    usada, lig = set(), []
    for _, i, j, X in sorted(cand, key=lambda c: c[0]):
        if i in usada or j in usada:
            continue
        usada.update((i, j))
        lig.append((i, j))
        pontas[i] = pontas[j] = X
    for i in range(2 * n):                       # em T
        if i in usada:
            continue
        ri, fora = i // 2, d[i // 2] * (1 if i % 2 else -1)
        melhor = None
        for rj in range(n):
            if rj == ri:
                continue
            a, b = pontas[2 * rj], pontas[2 * rj + 1]
            cr = fora[0] * (b - a)[1] - fora[1] * (b - a)[0]
            if abs(cr) < math.sin(math.radians(20)) * comp[rj]:
                continue
            w = a - pontas[i]
            t = (w[0] * (b - a)[1] - w[1] * (b - a)[0]) / cr
            u = (w[0] * fora[1] - w[1] * fora[0]) / cr
            if 0 <= u <= 1 and -0.06 <= t <= alcance / 2 and (melhor is None or abs(t) < abs(melhor)):
                melhor = t
        if melhor is not None:
            pontas[i] = pontas[i] + fora * melhor
    for k, r in enumerate(retas):
        r["a"], r["b"] = pontas[2 * k].copy(), pontas[2 * k + 1].copy()
    return lig


def _fechar_topos(retas, lig, arv, maximo=0.6):
    """Os topos curtos (de um pilar, de uma parede) que o comprimento mínimo deixou de fora: liga duas pontas soltas
    quando há pontos da nuvem ao longo da ligação. Acrescenta às retas e às ligações."""
    presas = {i for l in lig for i in l}
    pontas = [p for r in retas for p in (r["a"], r["b"])]
    if len(pontas) < 2:
        return
    A = np.array(pontas)
    pares = sorted((float(np.hypot(*(A[i] - A[j]))), i, j) for i, j in cKDTree(A).query_pairs(maximo) if i // 2 != j // 2)
    for c, i, j in pares:
        if i in presas or j in presas or c < 0.02:
            continue
        n = max(3, int(c / 0.03))
        d, _ = arv.query(A[i] + (A[j] - A[i]) * ((np.arange(n) + 0.5) / n)[:, None])
        if (d <= 0.06).mean() < 0.7:
            continue
        k = len(retas)
        retas.append({"a": A[i].copy(), "b": A[j].copy(), "n": 0, "e2": 0.0})
        lig += [(i, 2 * k), (j, 2 * k + 1)]
        presas.update((i, j))


def _encadear(retas, lig):
    par = {}
    for i, j in lig:
        par[i], par[j] = j, i
    vista, linhas = set(), []
    ponta = lambda i: retas[i // 2]["b" if i % 2 else "a"]
    ordem = sorted(range(2 * len(retas)), key=lambda i: i in par)      # primeiro as pontas soltas
    for ini in ordem:
        if ini // 2 in vista:
            continue
        pts, i, fechada = [ponta(ini)], ini, False
        while True:
            vista.add(i // 2)
            fim = i ^ 1
            pts.append(ponta(fim))
            prox = par.get(fim)
            if prox is None:
                break
            if prox // 2 in vista:
                fechada = prox == ini
                break
            i = prox
        if fechada:
            pts.pop()
        linhas.append({"pts": [[float(p[0]), float(p[1])] for p in pts], "fechada": fechada and len(pts) > 2})
    return linhas


def detetar(x, y, z=None, tol=0.03, vao=0.30, minimo=0.40, canto=0.25, so_principais=False, raio_min=RAIO_MIN) -> dict:
    """so_principais: deixa cair as retas curtas (menos de 2 m) que não seguem as direções principais (fachadas)."""
    vazio = {"linhas": [], "comprimento": 0.0, "rms": None, "retas": 0, "arcos": 0, "direcoes": []}
    x, y = np.asarray(x, float), np.asarray(y, float)
    if len(x) < 20:
        return vazio
    ox, oy = float(x.min()), float(y.min())
    x, y = x - ox, y - oy
    if z is not None:
        m = _que_sobem(x, y, np.asarray(z, float))
        x, y = x[m], y[m]
    P = _reduzir(x, y)
    if len(P) < 20:
        return vazio
    if len(P) > MAX_CELULAS:
        raise MuitosPontos(len(P))
    arcos, livre = _arcos_pequenos(P, vao, raio_min)
    retas = _retas(P[livre], tol, vao, minimo) if livre.sum() >= 20 else []
    grandes, retas = _arcos_grandes(P[livre], retas, vao)
    arcos += grandes
    if not retas and not arcos:
        return vazio
    direcoes = _endireitar(retas, tol)
    if so_principais:
        fora = lambda r: min((abs((math.degrees(_ang(r)) - p + 45) % 90 - 45) for p in direcoes), default=0)
        retas = [r for r in retas if fora(r) < 1.5 or _comp(r) >= 2.0]
    retas = _juntar(retas, tol * 0.7, vao)
    e2, n = sum(r["e2"] for r in retas + arcos), sum(r["n"] for r in retas + arcos)
    _colar_aos_arcos(retas, arcos, tol)
    lig = _cantos(retas, canto)
    _fechar_topos(retas, lig, cKDTree(P))
    comp, linhas = 0.0, []
    for l in _encadear(retas, lig):
        p = np.array(l["pts"] + ([l["pts"][0]] if l["fechada"] else []))
        c = float(np.hypot(*np.diff(p, axis=0).T).sum())
        if c < 2 * minimo and not l["fechada"]:          # traços curtos e soltos: quase sempre móveis ou ruído
            continue
        linhas.append(l)
        comp += c
        l["pts"] = [[a + ox, b + oy] for a, b in l["pts"]]
    linhas.sort(key=lambda l: -len(l["pts"]))
    for a in arcos:
        l = _linha_do_arco(a)
        l["pts"] = [[p + ox, q + oy] for p, q in l["pts"]]
        l["arco"]["c"] = [l["arco"]["c"][0] + ox, l["arco"]["c"][1] + oy]
        comp += a["r"] * (2 * math.pi if a["inteiro"] else a["a1"] - a["a0"])
        linhas.append(l)
    return {"linhas": linhas, "comprimento": comp, "rms": math.sqrt(e2 / max(n, 1)), "retas": len(retas), "arcos": len(arcos), "direcoes": direcoes}


def arestas(u, v, prof, cel=0.02, salto=0.04):
    """Os pontos das arestas de uma fachada vista de frente: onde a profundidade salta mais do que `salto` (vãos,
    pilares, cornijas) ou onde a fachada acaba (vidros e portas abertas não devolvem pontos). u, v: no plano da
    fachada; prof: cresce para longe de quem olha. Devolve (u, v) das arestas: por cada célula do lado de cá do salto, o
    ponto mais chegado a ele (um por célula e por lado, para as arestas ficarem com pontos regulares)."""
    from scipy import ndimage as ndi

    u, v, prof = np.asarray(u, float), np.asarray(v, float), np.asarray(prof, float)
    i, j = ((v - v.min()) / cel).astype(np.int64) + 3, ((u - u.min()) / cel).astype(np.int64) + 3
    H, W = int(i.max()) + 4, int(j.max()) + 4
    k = i * W + j
    d = np.full(H * W, np.inf)
    np.minimum.at(d, k, prof)
    perto = prof <= d[k] + 0.03                              # a superfície da frente de cada célula
    n = np.bincount(k[perto], minlength=H * W)
    with np.errstate(invalid="ignore", divide="ignore"):
        D = (np.bincount(k[perto], prof[perto], minlength=H * W) / n).reshape(H, W)
    vazio = np.isnan(D)
    # onde só há pontos soltos (o interior visto por um vidro) é como se não houvesse nada
    parte = ndi.uniform_filter((~vazio).astype(np.float32), size=7)
    cheia = parte >= 0.3
    D[~cheia] = np.nan
    vazio = np.isnan(D)
    # buracos até 4 células (falta de pontos) não são vãos: ficam com a profundidade mais próxima
    grande = ndi.binary_opening(vazio, np.ones((5, 5), bool))
    tapa = vazio & ~grande & (parte >= 0.5)
    if tapa.any():
        idx = ndi.distance_transform_edt(vazio, return_distances=False, return_indices=True)
        D[tapa] = D[tuple(idx)][tapa]
    F = np.where(np.isnan(D), np.inf, ndi.median_filter(np.where(np.isnan(D), 1e6, D), size=3))
    F[F > 1e5] = np.inf
    Fz = np.where(np.isfinite(F), F, 0)
    kp, up, vp = k[perto], u[perto], v[perto]
    com = n > 0
    meio = [np.bincount(kp, w, minlength=H * W) / np.maximum(n, 1) for w in (up, vp)]
    U, V = [], []
    for di, dj in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        lado = np.zeros((H, W), bool)
        lado[1:-1, 1:-1] = (F[1 + di:H - 1 + di, 1 + dj:W - 1 + dj] - Fz[1:-1, 1:-1]) > salto
        c = np.flatnonzero((lado & cheia & np.isfinite(F)).ravel() & com)
        sinal, w = (di or dj), (vp if di else up)
        ponta = np.full(H * W, -np.inf)
        np.maximum.at(ponta, kp, sinal * w)
        ponta = sinal * ponta[c]
        U.append(meio[0][c] if di else ponta)
        V.append(ponta if di else meio[1][c])
    return np.concatenate(U), np.concatenate(V)
