"""
horizontal.py — Corte horizontal: os pontos de uma zona entre duas alturas, vistos de cima.

Dois modos:
  - "cota":    entre duas cotas fixas (corte clássico, plano).
  - "terreno": entre duas alturas ACIMA DO TERRENO, que acompanha o declive.
Devolve também a grelha do terreno da zona, para a janela dar a cota do chão em qualquer
ponto (pickar a esquina de um edifício com a cota do pavimento).

Desempenho: a janela pede a zona inteira com o detalhe que se vê (cerca de um ponto por pixel)
e, quando se aproxima, pede só a área visível com mais detalhe ("caixa" + "resolucao").
As leituras das várias nuvens e do terreno correm em paralelo (o PDAL liberta o GIL).
"""

import base64
import json
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

import afinar
import idioma

CELULA = 0.5          # m, grelha do terreno
MARGEM = 4.0          # m à volta da zona, para a superfície não ter bordas
RESOLUCAO_TERRENO = 0.15
MAX_PONTOS = 500_000
FOLGA_Z = 0.5          # m lidos a mais por cima e por baixo: subir/descer um pouco o corte não volta a ler
DETALHES = {"rapido": 0.03, "normal": 0.01, "maximo": None}   # espaçamento mínimo entre pontos lidos
RES_MIN, RES_MAX = 0.003, 0.25   # limites da "resolucao" pedida pela janela (m)
DIMENSOES = ["X", "Y", "Z", "Classification", "Red", "Green", "Blue"]   # só estas saem do PDAL
TRABALHADORES = 4
MAX_PONTOS_CACHE = 20_000_000
_CACHE_FATIA = OrderedDict()
_TRAVA = threading.Lock()


def milhar(n):
    return f"{int(n):,}".replace(",", " ")


def b64(arr):
    return base64.b64encode(np.ascontiguousarray(arr).tobytes()).decode("ascii")


def ler(arquivo, limites, resolucao=None):
    import pdal

    x0, y0, x1, y1 = limites[:4]
    bounds = f"([{x0}, {x1}], [{y0}, {y1}]" + (f", [{limites[4]}, {limites[5]}])" if len(limites) == 6 else ")")
    etapa = {"type": "readers.copc", "filename": str(arquivo), "bounds": bounds}
    if resolucao:
        etapa["resolution"] = resolucao
    p = pdal.Pipeline(json.dumps({"pipeline": [etapa]}))
    try:
        n = p.execute(allowed_dims=DIMENSOES)   # pdal-python 3.2+: não monta as outras dimensões
    except TypeError:
        n = p.execute()
    return p.arrays[0] if n else None


_CACHE_TERRENO = {}


def terreno(arquivos, x0, y0, x1, y1):
    """Grelha do terreno (guardada por zona: mudar as alturas do corte não a volta a calcular)."""
    chave = (tuple((str(a), a.stat().st_mtime) for a in arquivos), round(x0, 2), round(y0, 2), round(x1, 2), round(y1, 2))
    if chave not in _CACHE_TERRENO:
        if len(_CACHE_TERRENO) > 8:
            _CACHE_TERRENO.clear()
        _CACHE_TERRENO[chave] = _terreno(arquivos, x0, y0, x1, y1)
    return _CACHE_TERRENO[chave]


def _terreno(arquivos, x0, y0, x1, y1):
    """Grelha do terreno a partir dos pontos de solo (classe 2), lidos com resolução reduzida."""
    xs, ys, zs, cs = [], [], [], []
    for arq in arquivos:
        a = ler(arq, (x0, y0, x1, y1), RESOLUCAO_TERRENO)
        if a is None or not len(a):
            continue
        xs.append(a["X"]); ys.append(a["Y"]); zs.append(a["Z"]); cs.append(a["Classification"])
    if not xs:
        return None
    x, y, z = (np.concatenate(v).astype(np.float64) for v in (xs, ys, zs))
    c = np.concatenate(cs)
    solo = c == 2
    W = int((x1 - x0) / CELULA) + 2
    H = int((y1 - y0) / CELULA) + 2
    if solo.sum() >= 50:
        P = afinar.superficie_grelha(x, y, z, solo, CELULA, x0, y0, W, H)
    else:   # nuvem sem classificação: o mais baixo de cada célula, suavizado
        from scipy import ndimage as ndi

        sel = c != 7
        G = afinar.grelha(x, y, z, sel, CELULA, 0.02, x0, y0, W, H)
        vazio = np.isnan(G)
        if vazio.all():
            return None
        idx = ndi.distance_transform_edt(vazio, return_distances=False, return_indices=True)
        P = ndi.median_filter(G[tuple(idx)], size=5)
    return {"P": P, "x0": x0, "y0": y0, "W": W, "H": H, "solo": bool(solo.sum() >= 50)}


def ler_zona(arq, caixa, zmin, zmax, resolucao):
    """Lê a zona entre zmin e zmax (com folga) e guarda-a: os pedidos seguintes na mesma zona,
    dentro dessa faixa de cotas, filtram em memória em vez de voltarem a ler a nuvem."""
    base = (str(arq), arq.stat().st_mtime, tuple(round(v, 2) for v in caixa), resolucao)
    with _TRAVA:
        for (b, z0, z1), a in reversed(_CACHE_FATIA.items()):
            if b == base and z0 <= zmin and z1 >= zmax:
                _CACHE_FATIA.move_to_end((b, z0, z1))
                return a
    z0, z1 = zmin - FOLGA_Z, zmax + FOLGA_Z
    a = ler(arq, (*caixa, z0, z1), resolucao)
    if a is not None:
        a = a[["X", "Y", "Z", "Classification"] + [c for c in ("Red", "Green", "Blue") if c in a.dtype.names]].copy()
    with _TRAVA:
        _CACHE_FATIA[(base, z0, z1)] = a
        # guarda as últimas leituras até um total de pontos (a zona leve e as caixas de detalhe)
        while len(_CACHE_FATIA) > 1 and (len(_CACHE_FATIA) > 24 or
                                         sum(len(v) for v in _CACHE_FATIA.values() if v is not None) > MAX_PONTOS_CACHE):
            _CACHE_FATIA.popitem(last=False)
    return a


def fatia(dados, pedido):
    nuvens = [Path(str(n)).name for n in pedido.get("nuvens") or []]
    arquivos = [dados / n for n in nuvens if n.endswith(".copc.laz") and (dados / n).is_file()]
    if not arquivos:
        return 400, {"erro": idioma.t("Nenhuma camada ligada.")}
    try:
        cx, cy = (float(v) for v in pedido["centro"][:2])
        lado = min(max(float(pedido.get("lado", 30)), 5), 150)
        de, ate = float(pedido["de"]), float(pedido["ate"])
    except (KeyError, TypeError, ValueError):
        return 400, {"erro": idioma.t("Pedido inválido.")}
    if ate <= de:
        return 400, {"erro": idioma.t("O topo do corte tem de estar acima da base.")}
    if ate - de > 50:
        return 400, {"erro": idioma.t("O corte não pode ter mais de 50 m de espessura.")}
    modo = "terreno" if pedido.get("modo") == "terreno" else "cota"

    h = lado / 2
    zx0, zy0, zx1, zy1 = cx - h, cy - h, cx + h, cy + h
    # caixa: só uma parte da zona (o detalhe da área visível quando se aproxima)
    bx0, by0, bx1, by1 = zx0, zy0, zx1, zy1
    if pedido.get("caixa"):
        try:
            c = [float(v) for v in pedido["caixa"][:4]]
        except (TypeError, ValueError):
            return 400, {"erro": idioma.t("Caixa inválida.")}
        bx0, by0 = max(min(c[0], c[2]), zx0), max(min(c[1], c[3]), zy0)
        bx1, by1 = min(max(c[0], c[2]), zx1), min(max(c[1], c[3]), zy1)
        if bx1 - bx0 < 0.05 or by1 - by0 < 0.05:
            return 400, {"erro": idioma.t("A caixa está fora da zona.")}
    # resolução: a da janela (m entre pontos; 0 = todos) ou a dos detalhes fixos antigos
    detalhe = pedido.get("detalhe") if pedido.get("detalhe") in DETALHES else "normal"
    resolucao = DETALHES[detalhe]
    if pedido.get("resolucao") is not None:
        try:
            r = float(pedido["resolucao"])
        except (TypeError, ValueError):
            return 400, {"erro": idioma.t("Resolução inválida.")}
        resolucao = None if r <= 0 else min(max(r, RES_MIN), RES_MAX)

    t0 = time.perf_counter()
    tempos = {}
    ex = ThreadPoolExecutor(max_workers=TRABALHADORES)
    try:
        def com_tempo(nome, f, *args):
            t = time.perf_counter()
            try:
                return f(*args)
            finally:
                tempos[nome] = round(time.perf_counter() - t, 2)

        fut_T = ex.submit(com_tempo, "terreno", terreno, arquivos, zx0 - MARGEM, zy0 - MARGEM, zx1 + MARGEM, zy1 + MARGEM)
        if modo == "terreno":   # a faixa de cotas a ler depende do terreno: espera por ele
            try:
                T = fut_T.result()
            except Exception as e:
                return 500, {"erro": idioma.t("Não foi possível ler o terreno: {erro}", erro=e)}
            if T is None:
                return 400, {"erro": idioma.t("Não há pontos nesta zona para calcular o terreno.")}
            # só o terreno debaixo da caixa (mais uma célula à volta) decide a faixa de cotas
            i0 = max(int((bx0 - T["x0"]) / CELULA) - 1, 0)
            i1 = min(int((bx1 - T["x0"]) / CELULA) + 2, T["W"])
            j0 = max(int((by0 - T["y0"]) / CELULA) - 1, 0)
            j1 = min(int((by1 - T["y0"]) / CELULA) + 2, T["H"])
            sub = T["P"][j0:j1, i0:i1]
            if not np.isfinite(sub).any():
                sub = T["P"]
            zmin, zmax = float(np.nanmin(sub)) + de, float(np.nanmax(sub)) + ate
        else:
            zmin, zmax = de, ate
        t_ler = time.perf_counter()
        futs = [ex.submit(ler_zona, arq, (bx0, by0, bx1, by1), zmin, zmax, resolucao) for arq in arquivos]
        try:
            lidas = [f.result() for f in futs]
        except Exception as e:
            return 500, {"erro": idioma.t("Não foi possível ler o corte: {erro}", erro=e)}
        tempos["leitura"] = round(time.perf_counter() - t_ler, 2)
        if modo == "cota":
            try:
                T = fut_T.result()
            except Exception as e:
                return 500, {"erro": idioma.t("Não foi possível ler o terreno: {erro}", erro=e)}
    finally:
        ex.shutdown(wait=False)

    lidos = sum(len(a) for a in lidas if a is not None)
    xs, ys, zs, cs, cores = [], [], [], [], []
    try:
        for a in lidas:
            if a is None or not len(a):
                continue
            x, y, z = (np.asarray(a[k], dtype=np.float64) for k in ("X", "Y", "Z"))
            if modo == "terreno":   # altura acima do terreno de cada ponto
                hag = z - afinar.interpolar(T["P"], x, y, CELULA, T["x0"], T["y0"], T["W"], T["H"])
                m = (hag >= de) & (hag <= ate)
            else:
                m = (z >= de) & (z <= ate)
            m &= (x >= bx0) & (x <= bx1) & (y >= by0) & (y <= by1)
            if not m.any():
                continue
            xs.append(x[m]); ys.append(y[m]); zs.append(z[m]); cs.append(a["Classification"][m])
            if "Red" in a.dtype.names and a["Red"].max() > 0:
                rgb = np.column_stack([a["Red"][m], a["Green"][m], a["Blue"][m]]).astype(np.uint32)
                if rgb.max() > 255:
                    rgb >>= 8
                cores.append(rgb.astype(np.uint8))
            else:
                cores.append(np.full((int(m.sum()), 3), 170, np.uint8))
    except Exception as e:
        return 500, {"erro": idioma.t("Não foi possível ler o corte: {erro}", erro=e)}

    tempos["total"] = round(time.perf_counter() - t0, 2)
    resposta = {"modo": modo, "de": de, "ate": ate, "zona": [zx0, zy0, zx1, zy1], "caixa": [bx0, by0, bx1, by1],
                "nuvens": nuvens, "detalhe": detalhe, "resolucao": resolucao, "lidos": int(lidos), "tempos": tempos}
    no_corte = int(sum(len(v) for v in xs))
    print(f"Corte horizontal ({'caixa' if pedido.get('caixa') else 'zona'} {bx1 - bx0:.0f}×{by1 - by0:.0f} m, "
          f"{'todos os pontos' if resolucao is None else f'{resolucao * 100:.1f} cm'}, {len(arquivos)} nuvem(ns)): "
          f"terreno {tempos.get('terreno', 0)} s, leitura {tempos['leitura']} s, {milhar(lidos)} pontos lidos, "
          f"{milhar(no_corte)} no corte, total {tempos['total']} s", flush=True)
    if T is not None and pedido.get("terreno", True):
        resposta["terreno"] = {"grelha": b64(T["P"].astype("<f4")), "x0": T["x0"], "y0": T["y0"],
                               "cel": CELULA, "W": T["W"], "H": T["H"], "de_solo": T["solo"]}
    if not xs:
        resposta.update(total=0, enviados=0)
        return 200, resposta
    x, y, z = np.concatenate(xs), np.concatenate(ys), np.concatenate(zs)
    classe, rgb = np.concatenate(cs), np.concatenate(cores)
    total = len(x)
    if total > MAX_PONTOS:
        idx = np.sort(np.random.default_rng(0).choice(total, MAX_PONTOS, replace=False))
        x, y, z, classe, rgb = x[idx], y[idx], z[idx], classe[idx], rgb[idx]
    origem = [float(x.min()), float(y.min()), float(z.min())]
    resposta.update({
        "total": int(total), "enviados": int(len(x)), "origem": origem,
        "xyz": b64(np.column_stack([x - origem[0], y - origem[1], z - origem[2]]).astype("<f4")),
        "rgb": b64(rgb), "classe": b64(classe.astype(np.uint8)),
    })
    return 200, resposta


# ================================================================ cota exata do chão num ponto
# A grelha do terreno (acima) serve o corte e a pré-visualização; é suavizada e não chega para a
# cota de um ponto pickado. Aqui lê-se a coluna à volta do clique com todo o detalhe e calcula-se:
#   1. "solo": plano robusto pelos pontos de solo (classe 2) mais próximos, avaliado no X,Y do clique;
#   2. "pe":   encostado a uma parede sem solo classificado perto, o pé da parede (o ponto mais baixo
#              da coluna com mais 2 pontos a menos de 3 cm), conferido com o plano do solo vizinho;
#   3. "extrapolado"/"grelha": o que houver, com aviso.
RAIOS_SOLO = (0.25, 0.5, 1.0)     # m: alarga até haver solo
SOLO_PERTO = 0.20                 # m: solo mais próximo a menos disto → plano direto
K_SOLO = 2000                     # pontos de solo mais próximos considerados (a inclinação usa os de perto)
RAIO_PE = 0.12                    # m: coluna onde se procura o pé da parede
TOL_PE = 0.03                     # m: apoio do pé (mais 2 pontos a menos disto na vertical)
CAMADA_PE = 0.04                 # m: espessura da camada do chão junto à parede, acima do ponto mais baixo
DIF_PE = 0.30                     # m: o pé não pode afastar-se mais disto do plano do solo vizinho
RUIDO = (7, 18)                   # classes de ruído (baixo e alto)


def plano_robusto(dx, dy, z, w=None):
    """Plano z = a·dx + b·dy + c pelos pontos (coordenadas relativas ao clique), com rejeição
    iterativa dos que se afastam (MAD) e pesos opcionais. Devolve (c, rms dos aceites, n aceites, inclinação %)."""
    if len(z) < 3 or (np.ptp(dx) < 0.03 and np.ptp(dy) < 0.03):   # pontos todos no mesmo sítio
        m = float(np.median(z))
        return m, float(np.sqrt(np.mean((z - m) ** 2))), len(z), 0.0, None, np.ones(len(z), bool)
    A = np.column_stack([dx, dy, np.ones_like(dx)])
    sw = np.ones(len(z)) if w is None else np.sqrt(w)
    ok = np.ones(len(z), bool)
    for _ in range(5):
        coef, *_ = np.linalg.lstsq(A[ok] * sw[ok, None], z[ok] * sw[ok], rcond=None)
        res = z - A @ coef
        s = 1.4826 * float(np.median(np.abs(res[ok]))) + 0.005
        novo = np.abs(res) <= 2.5 * s
        if novo.sum() < 3 or (novo == ok).all():
            break
        ok = novo
    rms = float(np.sqrt(np.mean(res[ok] ** 2)))
    return float(coef[2]), rms, int(ok.sum()), float(np.hypot(coef[0], coef[1]) * 100), coef, ok


def ransac_plano(dx, dy, z, tol, rng, iteracoes=300):
    """O plano que melhor encosta aos pontos (MSAC, com tolerância tol; mínimos quadrados nos encostados
    no fim). Um plano inclinado a atravessar um degrau encosta mal; um dos patamares encosta bem."""
    n = len(z)
    if n < 3:
        return None, np.zeros(n, bool)
    A = np.column_stack([dx, dy, np.ones(n)])
    melhor, mais = None, -np.inf
    for _ in range(iteracoes):
        t = rng.choice(n, 3, replace=False)
        try:
            coef = np.linalg.solve(A[t], z[t])
        except np.linalg.LinAlgError:
            continue
        if np.hypot(coef[0], coef[1]) > 3:          # mais de 300 %: não é chão
            continue
        # MSAC: cada ponto vale pelo quão bem encosta (não só se encosta): um patamar verdadeiro tem os
        # pontos junto ao plano; um plano a atravessar um degrau na diagonal tem-nos espalhados
        r2 = np.minimum((A @ coef - z) ** 2, tol * tol)
        nota = -float(r2.sum())
        if nota > mais:
            melhor, mais = coef, nota
    if melhor is None:
        return None, np.zeros(n, bool)
    dentro = np.abs(A @ melhor - z) <= tol
    for _ in range(2):                                 # afina com mínimos quadrados nos encostados
        if dentro.sum() < 3:
            break
        melhor, *_ = np.linalg.lstsq(A[dentro], z[dentro], rcond=None)
        dentro = np.abs(A @ melhor - z) <= tol
    return melhor, dentro


def plano_local(dx, dy, z, d):
    """Cota do chão no clique (dx = dy = 0).
    1) Pontos regionais: até 15 cm além do mais próximo (mínimo 80, máximo 400).
    2) Patamar principal por RANSAC; um segundo patamar nos que sobram. Se os dois derem cotas
       diferentes no clique (mais do que o ruído), há um degrau (lancil, murete) junto ao clique.
    3) Cota de um patamar: mediana dos 8 pontos dele mais próximos do clique, levados até ao clique
       com a inclinação dele (só se os pontos se estenderem na direção em que se extrapola).
    Devolve: z (lado com mais pontos perto do clique), outro_lado e degrau, rms, n, incl, aviso."""
    o = np.argsort(d)
    raio_reg = max(float(d[o[min(79, len(o) - 1)]]), float(d[o[0]]) + 0.15)
    reg = o[d[o] <= raio_reg]
    if len(reg) > 400:
        reg = reg[np.linspace(0, len(reg) - 1, 400).astype(int)]
    X, Y, Z, D = dx[reg], dy[reg], z[reg], d[reg]
    rng = np.random.default_rng(len(reg))
    # ruído local: primeiro com 3 cm, depois com 3 desvios do ruído medido (entre 1 e 4 cm)
    coef, dentro = ransac_plano(X, Y, Z, 0.03, rng)
    if coef is None:
        m = float(np.median(z[o[:8]]))
        return {"z": m, "rms": 0.0, "n": len(reg), "incl": 0.0, "aviso": "", "outro_lado": None, "degrau": 0.0}
    sig = 1.4826 * float(np.median(np.abs(Z[dentro] - (coef[0] * X[dentro] + coef[1] * Y[dentro] + coef[2])))) if dentro.any() else 0.01
    tol = float(np.clip(3 * sig, 0.01, 0.04))
    coef, dentro = ransac_plano(X, Y, Z, tol, rng)
    patamares = [(coef, dentro)]
    resto = ~dentro
    if resto.sum() >= max(8, 0.15 * len(reg)):
        c2, d2 = ransac_plano(X[resto], Y[resto], Z[resto], tol, rng)
        if c2 is not None and d2.sum() >= max(8, 0.15 * len(reg)):
            m2 = np.zeros(len(reg), bool); m2[np.flatnonzero(resto)[d2]] = True
            patamares.append((c2, m2))

    def cota(coef, membros):
        k = np.flatnonzero(membros)
        k = k[np.argsort(D[k])]
        perto = k[:8]
        a, b = coef[0], coef[1]
        aviso = ""
        dmin = float(D[k[0]])
        if dmin > 0.05:   # extrapolação: os pontos têm de se estender na direção do clique
            u = -np.array([np.mean(X[perto]), np.mean(Y[perto])]); u /= max(np.hypot(*u), 1e-9)
            if float(np.ptp(X[k] * u[0] + Y[k] * u[1])) < 0.6 * dmin or np.hypot(a, b) > 1.5:
                a = b = 0.0
                aviso = f"solo mais próximo a {dmin:.2f} m e sem extensão para a inclinação: cota sem correção de inclinação"
        zc = float(np.median(Z[perto] - (a * X[perto] + b * Y[perto])))
        res = Z[k] - (coef[0] * X[k] + coef[1] * Y[k] + coef[2])
        return {"z": zc, "dmin": dmin, "rms": float(np.sqrt(np.mean(res ** 2))), "incl": float(np.hypot(a, b) * 100),
                "aviso": aviso, "n": int(len(k)), "plano": float(coef[2])}

    lados = [cota(c, m) for c, m in patamares]
    # o lado do clique: o patamar com mais pontos entre os 8 mais próximos do clique (de todos)
    p8 = np.argsort(D)[:8]
    votos = [int(m[p8].sum()) for _, m in patamares]
    principal = lados[int(np.argmax(votos))]
    r = {"z": principal["z"], "rms": principal["rms"], "n": principal["n"], "incl": principal["incl"],
         "aviso": principal["aviso"], "outro_lado": None, "degrau": 0.0}
    if len(lados) == 2:
        outro = lados[1 - int(np.argmax(votos))]
        # degrau: os dois patamares dão cotas diferentes no clique e o outro está perto
        if abs(outro["plano"] - principal["plano"]) > max(2 * tol, 0.04) and outro["dmin"] <= 0.15:
            # num degrau, cada lado vale o seu patamar no clique (ajustado a muitos pontos só desse lado)
            r["z"] = principal["plano"]
            r["outro_lado"], r["degrau"] = outro["plano"], outro["plano"] - principal["plano"]
    return r


def pe_apoiado(z):
    """O ponto mais baixo que tem por cima, até CAMADA_PE, uma camada a sério (pelo menos 8 pontos e 1 %
    da coluna): é o chão junto à parede. Pontos de ruído soltos ou em pequenos grupos ficam de fora."""
    s = np.sort(z)
    minimo = max(8, int(0.01 * len(s)))
    topo = np.searchsorted(s, s + CAMADA_PE, side="right")
    for i in range(len(s)):
        if topo[i] - i >= minimo:
            return float(s[i]), i
    return None, 0


def cota_chao(dados, pedido):
    nuvens = [Path(str(n)).name for n in pedido.get("nuvens") or []]
    arquivos = [dados / n for n in nuvens if n.endswith(".copc.laz") and (dados / n).is_file()]
    if not arquivos:
        return 400, {"erro": idioma.t("Nenhuma camada ligada.")}
    try:
        x, y = float(pedido["x"]), float(pedido["y"])
        zref = pedido.get("zref")
        zref = float(zref) if zref is not None and np.isfinite(float(zref)) else None
    except (KeyError, TypeError, ValueError):
        return 400, {"erro": idioma.t("Pedido inválido.")}
    t0 = time.perf_counter()
    R = RAIOS_SOLO[-1]
    # coluna de 2 m × 2 m; se houver uma cota aproximada, só ±4 m à volta dela
    lim = (x - R, y - R, x + R, y + R) + ((zref - 4, zref + 4) if zref is not None else ())
    partes = []
    with ThreadPoolExecutor(max_workers=TRABALHADORES) as ex:
        for a in ex.map(lambda arq: ler(arq, lim, 0.004), arquivos):
            if a is not None and len(a):
                partes.append(a)
    if not partes:
        return 200, {"z": None, "metodo": "nada", "aviso": idioma.t("Não há pontos da nuvem neste sítio.")}
    a = np.concatenate([p[["X", "Y", "Z", "Classification"]] for p in partes])
    px, py, pz = (np.asarray(a[k], np.float64) for k in ("X", "Y", "Z"))
    pc = np.asarray(a["Classification"])
    d = np.hypot(px - x, py - y)
    limpo = ~np.isin(pc, RUIDO)
    solo = (pc == 2) & limpo

    # 1. plano do solo (alarga o raio até haver pontos suficientes)
    plano = None
    k = np.flatnonzero(solo & (d <= RAIOS_SOLO[-1]))
    if len(k) >= 8:
        k = k[np.argsort(d[k])[:K_SOLO]]
        plano = plano_local(px[k] - x, py[k] - y, pz[k], d[k])
        plano["dist"] = float(d[k].min())
    # 2. pé da parede / do objeto, na coluna estreita
    col = limpo & (d <= RAIO_PE)
    pe, soltos = pe_apoiado(pz[col]) if col.sum() >= 3 else (None, 0)
    if pe is not None:
        # o ponto mais baixo fica abaixo do chão (é o extremo do ruído): usa-se a camada logo acima dele,
        # que é o chão junto à parede, com um plano robusto avaliado no clique
        camada = col & (pz >= pe - 0.005) & (pz <= pe + CAMADA_PE)
        if camada.sum() >= 8:
            pe = plano_local(px[camada] - x, py[camada] - y, pz[camada], d[camada])["z"]

    r = {"x": x, "y": y, "tempo": round(time.perf_counter() - t0, 2), "lidos": int(len(pz))}
    lado = pedido.get("lado") if pedido.get("lado") in ("alto", "baixo") else None
    if plano and plano["dist"] <= SOLO_PERTO:
        r.update(z=plano["z"], metodo="solo", n=plano["n"], rms=plano["rms"], incl=plano["incl"], dist=plano["dist"])
        if plano["outro_lado"] is not None:   # degrau junto ao clique: lado pela regra do código, se houver
            cima = plano["degrau"] > 0
            if lado and (lado == "alto") == cima:
                r["z"] = plano["outro_lado"]
            ficou_cima = r["z"] >= min(plano["z"], plano["outro_lado"]) + abs(plano["degrau"]) / 2
            r["degrau"] = abs(plano["degrau"])
            r["aviso"] = (f"degrau de {abs(plano['degrau']) * 100:.0f} cm junto ao clique: ficou o lado de "
                          f"{'cima' if ficou_cima else 'baixo'} " +
                          ("(regra do código)" if lado else "(o lado com mais pontos perto do clique)"))
    elif pe is not None and (plano is None or abs(pe - plano["z"]) <= DIF_PE + 0.5 * plano["incl"] / 100 * plano["dist"]):
        r.update(z=pe, metodo="pe", n=int(col.sum()), soltos=soltos)
        if plano:
            r.update(dif_plano=pe - plano["z"], dist=plano["dist"])
    elif plano:
        r.update(z=plano["z"], metodo="extrapolado", n=plano["n"], rms=plano["rms"], dist=plano["dist"], incl=plano["incl"])
        if plano["aviso"]:
            r["aviso"] = plano["aviso"]
        if pe is not None:
            r["aviso"] = (f"O ponto mais baixo junto ao clique está {abs(pe - plano['z']):.2f} m "
                          f"{'acima' if pe > plano['z'] else 'abaixo'} do solo vizinho; ficou o solo vizinho.")
    elif pe is not None:
        r.update(z=pe, metodo="pe", n=int(col.sum()), soltos=soltos,
                 aviso="Sem solo classificado a menos de 1 m: confirme esta cota.")
    else:
        r.update(z=zref, metodo="grelha", aviso="Sem solo nem pontos junto ao clique: ficou a superfície geral (aproximada).")
    return 200, r
