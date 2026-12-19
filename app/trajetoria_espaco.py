"""trajetoria_espaco.py — Correção de uma leitura SLAM pelo ESPAÇO (Registo › Trajetória, "Pelo espaço").

Para o SLAM que já fechou o percurso: a nuvem é coerente por dentro (a mesma parede vista em passagens diferentes
coincide) e o que sobra é uma deformação suave de conjunto. Corrigir pelo tempo partia essas paredes em duas (cada
passagem levava a sua correção); aqui o mesmo sítio leva sempre a mesma correção.

  1. Encaixe rígido local → PT-TM06 pelos pontos de apoio (o de trajetoria_calc).
  2. Por cima, um campo de correção D(E, N) (3 componentes) numa grelha regular na planta, interpolado bilinear:
         x' = M·x + D(M·x)
     Observações: os pontos de apoio (σ 2 cm) e, se houver nuvens de referência, ligações ponto-plano às superfícies
     delas (σ 1,5 cm, mas as de cada célula valem juntas uma só: milhares de encostos não abafam os alvos da estação,
     que são a verdade; a referência pode estar menos certa longe dos alvos dela: aí o σ cresce, ver fator_confianca). Regularização: 2.ª diferença do campo entre células (σ 1 cm, curva suave), 1.ª diferença
     (σ 8 cm, "tensão": longe dos dados acalma em vez de extrapolar) e um valor muito fraco (só para ficar determinado).
     Mínimos quadrados lineares (esparsos) com pesos robustos (Huber), refeitos algumas vezes.
  Coerência interna (coerencia): os pontos de uma passagem contra a mesma superfície vista noutra (|Δt| > 60 s) —
  mede se uma correção parte a nuvem.
Só numpy/scipy (testa-se com arrays).
"""
import math

import numpy as np
import idioma

CELULA_MIN = 5.0            # m: lado mínimo das células do campo
CELULAS_MAX = 60            # células no lado maior (acima disto as células crescem)
MARGEM = 10.0               # m à volta da nuvem
SIGMA_APOIO = 0.02          # m
SIGMA_LIGACAO = 0.015       # m (ponto-plano)
SUAVE = 0.01                # m: σ da 2.ª diferença do campo entre células (curvatura)
TENSAO = 0.08               # m: σ da 1.ª diferença entre células: longe dos dados o campo acalma em ~8 células,
                            #    em vez de continuar em linha reta (extrapolar)
PRIOR = 50.0                # m: σ do valor do campo (só para não ficar indeterminado longe dos dados; somado em
                            #    milhares de nós, um valor pequeno travava a deformação)
ITERACOES = 6
MINIMO_APOIO = 3
ALCANCE_REFERENCIA = 20.0   # m: até aqui dos alvos da nuvem de referência confia-se nela por inteiro; mais longe
                            #    o σ das ligações cresce com (d/20)² (lá a referência foi extrapolada)
SUAVE_REFERENCIAS = 0.04   # m: σ da 2.ª diferença quando há referências (as ligações seguram o campo por todo o
                            #    lado e ele pode dobrar mais: na leitura do edifício E eram 19 cm de estiramento em 25 m)



# ---------------------------------------------------------------- grelha e interpolação
def grelha(limites, celula=None):
    """limites = (e0, n0, e1, n1) absolutos → {x0, y0, celula, nx, ny} (nós nos cantos das células)."""
    e0, n0, e1, n1 = (float(v) for v in limites)
    e0, n0, e1, n1 = e0 - MARGEM, n0 - MARGEM, e1 + MARGEM, n1 + MARGEM
    lado = max(e1 - e0, n1 - n0, 1.0)
    c = float(celula) if celula else max(CELULA_MIN, lado / CELULAS_MAX)
    nx, ny = int(math.ceil((e1 - e0) / c)) + 1, int(math.ceil((n1 - n0) / c)) + 1
    return {"x0": e0, "y0": n0, "celula": c, "nx": nx, "ny": ny}


def _pesos(g, xy):
    """Índices (n, 4) dos nós e pesos bilineares (n, 4); fora da grelha fica na borda."""
    xy = np.atleast_2d(np.asarray(xy, float))
    fx = np.clip((xy[:, 0] - g["x0"]) / g["celula"], 0, g["nx"] - 1 - 1e-9)
    fy = np.clip((xy[:, 1] - g["y0"]) / g["celula"], 0, g["ny"] - 1 - 1e-9)
    i, j = np.floor(fx).astype(int), np.floor(fy).astype(int)
    u, v = fx - i, fy - j
    nx = g["nx"]
    idx = np.column_stack([j * nx + i, j * nx + i + 1, (j + 1) * nx + i, (j + 1) * nx + i + 1])
    w = np.column_stack([(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v])
    return idx, w


def _celula(g, xy):
    fx = np.clip((xy[:, 0] - g["x0"]) / g["celula"], 0, g["nx"] - 1 - 1e-9)
    fy = np.clip((xy[:, 1] - g["y0"]) / g["celula"], 0, g["ny"] - 1 - 1e-9)
    return np.floor(fy).astype(int), np.floor(fx).astype(int)


def campo_em(campo, xy):
    """Valor do campo (n, 3) nos pontos (E, N)."""
    V = np.asarray(campo["v"], float).reshape(-1, 3)
    idx, w = _pesos(campo, xy)
    return np.einsum("nk,nkc->nc", w, V[idx])


def _aplicar(M, x):
    return np.atleast_2d(np.asarray(x, float)) @ M[:3, :3].T + M[:3, 3]


def corrigir(xyz, modelo):
    """Pontos locais (n, 3) → PT-TM06 corrigidos (encaixe + campo)."""
    y = _aplicar(np.asarray(modelo["M"], float), xyz)
    if modelo.get("campo"):
        y = y + campo_em(modelo["campo"], y[:, :2])
    return y


# ---------------------------------------------------------------- ajuste
def _regularizacao(g, suave=SUAVE):
    """Linhas (esparsas) da 2.ª diferença em E, em N e cruzada, por componente, e do valor (prior)."""
    from scipy import sparse

    nx, ny = g["nx"], g["ny"]
    k = np.arange(nx * ny).reshape(ny, nx)
    blocos = []
    if nx >= 2:
        blocos.append(([k[:, :-1], k[:, 1:]], [1, -1], TENSAO))
    if ny >= 2:
        blocos.append(([k[:-1, :], k[1:, :]], [1, -1], TENSAO))
    if nx >= 3:
        blocos.append(([k[:, :-2], k[:, 1:-1], k[:, 2:]], [1, -2, 1], suave))
    if ny >= 3:
        blocos.append(([k[:-2, :], k[1:-1, :], k[2:, :]], [1, -2, 1], suave))
    if nx >= 2 and ny >= 2:
        blocos.append(([k[:-1, :-1], k[:-1, 1:], k[1:, :-1], k[1:, 1:]], [1, -1, -1, 1], suave))
    linhas, cols, vals, r = [], [], [], 0
    for nos, coef, sigma in blocos:
        m = nos[0].size
        for c in range(3):
            for kk, a in zip(nos, coef):
                linhas.append(np.arange(r, r + m)); cols.append(kk.ravel() * 3 + c); vals.append(np.full(m, a / sigma))
            r += m
    n = nx * ny * 3
    linhas.append(np.arange(r, r + n)); cols.append(np.arange(n)); vals.append(np.full(n, 1.0 / PRIOR))
    r += n
    return sparse.csr_matrix((np.concatenate(vals), (np.concatenate(linhas), np.concatenate(cols))), shape=(r, n))


def _linhas_apoio(g, Y, sig):
    """3 linhas por apoio: Σ w·V[c] = (W − Y)[c] (antes de dividir pelo σ)."""
    idx, w = _pesos(g, Y[:, :2])
    n = len(Y)
    linhas = np.repeat(np.arange(n * 3), 4)
    cols = (idx[:, None, :] * 3 + np.arange(3)[None, :, None]).reshape(-1)
    vals = np.repeat(w[:, None, :], 3, axis=1).reshape(-1)
    return linhas, cols, vals, np.repeat(np.asarray(sig, float)[None, :], n, axis=0).ravel()


def _linhas_ligacao(g, Y, N):
    """1 linha por ligação: Σ w·(n·V) = −n·(Y − C)."""
    idx, w = _pesos(g, Y[:, :2])
    n = len(Y)
    linhas = np.repeat(np.arange(n), 12)
    cols = (idx[:, :, None] * 3 + np.arange(3)[None, None, :]).reshape(-1)
    vals = (w[:, :, None] * N[:, None, :]).reshape(-1)
    return linhas, cols, vals


def ajustar_espaco(obs, ligacoes=None, modo="rumo", limites=None, opcoes=None):
    """Encaixe rígido + campo D(E, N) pelos apoios e pelas ligações às referências.

    obs: [{nome, local, absoluto, t, papel}]; ligacoes: {"local": (n,3), "c": (n,3), "n": (n,3)} (planos absolutos
    das referências); limites: (e0, n0, e1, n1) absolutos da nuvem (senão, dos dados)."""
    from scipy import sparse
    from scipy.sparse.linalg import spsolve

    import trajetoria_calc as TC

    op = {"sigma_planta": SIGMA_APOIO, "sigma_z": SIGMA_APOIO, "sigma_ligacao": SIGMA_LIGACAO, "celula": None, **(opcoes or {})}
    modo = "rigido" if modo == "rigido" else "rumo"
    apoio = [o for o in obs if o.get("papel", "apoio") == "apoio"]
    if not apoio:
        raise ValueError(idioma.t("Não há pontos de apoio."))
    M = TC.encaixe_rigido([o["local"] for o in apoio], [o["absoluto"] for o in apoio], modo)
    sig = np.array([op["sigma_planta"], op["sigma_planta"], op["sigma_z"]], float)
    L = ligacoes or {}
    lig_x = np.asarray(L.get("local", np.zeros((0, 3))), float).reshape(-1, 3)
    lig_c = np.asarray(L.get("c", np.zeros((0, 3))), float).reshape(-1, 3)
    lig_n = np.asarray(L.get("n", np.zeros((0, 3))), float).reshape(-1, 3)
    lig_f = np.asarray(L.get("fator", np.ones(len(lig_x))), float).reshape(-1)
    avisos, campo, pesos = [], None, {}
    Ya = _aplicar(M, [o["local"] for o in apoio])
    Wa = np.array([o["absoluto"] for o in apoio], float)
    Yl = _aplicar(M, lig_x) if len(lig_x) else np.zeros((0, 3))
    antes_lig = np.abs(np.einsum("ni,ni->n", Yl - lig_c, lig_n)) if len(Yl) else np.zeros(0)
    if len(apoio) < MINIMO_APOIO and not len(lig_x):
        avisos.append(idioma.t("São precisos pelo menos 3 pontos de apoio (ou uma nuvem de referência) para a deformação: ficou só o encaixe rígido."))
    else:
        if limites is None:
            tudo = np.vstack([Ya[:, :2], Yl[:, :2]]) if len(Yl) else Ya[:, :2]
            limites = (*tudo.min(axis=0), *tudo.max(axis=0))
        g = grelha(limites, op["celula"])
        n_inc = g["nx"] * g["ny"] * 3
        R = _regularizacao(g, SUAVE_REFERENCIAS if len(Yl) else SUAVE)
        la, ca, va, sa = _linhas_apoio(g, Ya, sig)
        A_ap = sparse.csr_matrix((va, (la, ca)), shape=(len(Ya) * 3, n_inc))
        b_ap = (Wa - Ya).ravel()
        if len(Yl):
            ll, cl, vl = _linhas_ligacao(g, Yl, lig_n)
            A_li = sparse.csr_matrix((vl, (ll, cl)), shape=(len(Yl), n_inc))
            b_li = -np.einsum("ni,ni->n", Yl - lig_c, lig_n)
        w_ap, w_li = np.ones(len(b_ap)), np.ones(len(Yl))
        if len(Yl):                                      # σ de cada ligação × √(ligações na mesma célula)
            ii, jj = _celula(g, Yl[:, :2])
            _, inv, cont = np.unique(ii * g["nx"] + jj, return_inverse=True, return_counts=True)
            s_li = op["sigma_ligacao"] * np.sqrt(cont[inv]) * lig_f
        for _ in range(ITERACOES):
            partes_A, partes_b = [sparse.diags(w_ap / sa) @ A_ap], [w_ap * b_ap / sa]
            if len(Yl):
                partes_A.append(sparse.diags(w_li / s_li) @ A_li)
                partes_b.append(w_li * b_li / s_li)
            partes_A.append(R); partes_b.append(np.zeros(R.shape[0]))
            A, b = sparse.vstack(partes_A).tocsr(), np.concatenate(partes_b)
            v = spsolve((A.T @ A).tocsc(), A.T @ b)          # equações normais, resolvidas de forma exata
            # pesos robustos (Huber): apoios a partir de 3 σ (por ponto, pior componente: são a verdade, só um erro
            # grosseiro os tira); ligações a partir de 2 σ e fora acima de 10 σ (vegetação, carros, o que mudou)
            z = np.abs((A_ap @ v - b_ap) / sa).reshape(-1, 3).max(axis=1)
            w_ap = np.repeat(np.where(z <= 3, 1.0, 3.0 / np.maximum(z, 1e-9)), 3)
            if len(Yl):
                zl = np.abs(A_li @ v - b_li) / op["sigma_ligacao"]
                w_li = np.where(zl <= 2, 1.0, np.where(zl > 10, 0.0, 2.0 / np.maximum(zl, 1e-9)))
        campo = {**g, "v": np.round(v, 5).tolist()}
        for o, z_ in zip(apoio, w_ap[::3]):
            pesos[id(o)] = round(float(z_), 3)
            if z_ < 0.5:
                avisos.append(idioma.t("{nome}: não concorda com os outros (peso baixo).", nome=o["nome"]))
    modelo = {"tipo": "espaco", "M": M.tolist(), "modo": modo, "campo": campo}
    residuos = []
    for o in obs:
        x, w = np.array([o["local"]], float), np.array(o["absoluto"], float)
        residuos.append({"nome": o["nome"], "papel": o.get("papel", "apoio"), "t": float(o.get("t", 0.0)),
                         "antes": (_aplicar(M, x)[0] - w).tolist(), "depois": (corrigir(x, modelo)[0] - w).tolist(),
                         "peso": pesos.get(id(o), 1.0)})

    def emq(papel):
        v = [np.linalg.norm(r["depois"]) for r in residuos if r["papel"] == papel]
        return float(math.sqrt(np.mean(np.square(v)))) if v else None

    lig = None
    if len(Yl):
        depois = np.abs(np.einsum("ni,ni->n", corrigir(lig_x, modelo) - lig_c, lig_n))
        lig = {"n": int(len(Yl)), "antes": float(np.median(antes_lig)), "depois": float(np.median(depois)),
               "antes_p90": float(np.percentile(antes_lig, 90)), "depois_p90": float(np.percentile(depois, 90)),
               "usadas": int((w_li > 0).sum()) if campo else int(len(Yl))}
    maior = float(np.linalg.norm(np.asarray(campo["v"]).reshape(-1, 3), axis=1).max()) if campo else 0.0
    modelo.update(avisos=avisos, residuos=residuos, emq_apoio=emq("apoio"), emq_verificacao=emq("verificacao"),
                  maior_correcao=maior, ligacoes=lig)
    return modelo


# ---------------------------------------------------------------- ligações a uma nuvem de referência
def planos(ref, pontos, raio=0.3, k=15, planura=0.02):
    """Para cada ponto: o plano da referência ali perto (centro, normal) ou nada. Devolve (índices, centros, normais).
    ref: cKDTree ou (n, 3)."""
    from scipy.spatial import cKDTree

    arvore = ref if isinstance(ref, cKDTree) else cKDTree(np.asarray(ref, float))
    P = np.asarray(pontos, float)
    d, _ = arvore.query(P, k=1, distance_upper_bound=raio)
    ok = np.where(np.isfinite(d))[0]
    if not len(ok):
        return ok, np.zeros((0, 3)), np.zeros((0, 3))
    _, viz = arvore.query(P[ok], k=k)
    Q = arvore.data[viz]
    c = Q.mean(axis=1)
    C = np.einsum("nki,nkj->nij", Q - c[:, None], Q - c[:, None])
    w, v = np.linalg.eigh(C)
    plano = w[:, 0] / (w.sum(axis=1) + 1e-12) < planura
    return ok[plano], c[plano], v[plano][:, :, 0]


def fator_confianca(centros, alvos, alcance=ALCANCE_REFERENCIA):
    """Multiplicador do σ de cada ligação: 1 até `alcance` m (na planta) do alvo mais próximo da referência,
    depois (d/alcance)². Sem alvos conhecidos (referência que não veio da Trajetória): 1 (confia-se nela)."""
    C = np.asarray(centros, float).reshape(-1, 3)
    A = np.asarray(alvos if alvos is not None else [], float).reshape(-1, 3)
    if not len(A) or not len(C):
        return np.ones(len(C))
    from scipy.spatial import cKDTree

    d, _ = cKDTree(A[:, :2]).query(C[:, :2])
    return np.maximum(1.0, d / alcance) ** 2


def rarear(pontos, passo=1.0, maximo=30000, semente=0):
    """Índices de no máximo um ponto por cubo de `passo` m, até `maximo` (ao acaso)."""
    P = np.asarray(pontos, float)
    if not len(P):
        return np.zeros(0, int)
    chave = np.floor(P / passo).astype(np.int64)
    _, primeiro = np.unique(chave, axis=0, return_index=True)
    if len(primeiro) > maximo:
        primeiro = np.random.default_rng(semente).choice(primeiro, maximo, replace=False)
    return np.sort(primeiro)


# ---------------------------------------------------------------- coerência interna
def coerencia(xyz, t, amostras=100000, raio=0.4, separacao=60.0, semente=0):
    """Distância (ponto-plano) de pontos de uma passagem à mesma superfície vista noutra (|Δt| > separacao s).
    Devolve {mediana, p90, acima_3cm (fração), pares} ou None se não houver superfícies revisitadas."""
    from scipy.spatial import cKDTree

    X, t = np.asarray(xyz, float), np.asarray(t, float)
    if len(X) < 100:
        return None
    rng = np.random.default_rng(semente)
    q = rng.choice(len(X), min(amostras, len(X)), replace=False)
    arvore = cKDTree(X)
    _, viz = arvore.query(X[q], k=60, distance_upper_bound=raio)
    res = []
    for j, vs in zip(q, viz):
        vs = vs[vs < len(X)]
        outros = vs[np.abs(t[vs] - t[j]) > separacao]
        if len(outros) < 12:
            continue
        P = X[outros]
        c = P.mean(axis=0)
        w, v = np.linalg.eigh(np.cov((P - c).T))
        if w[0] / (w.sum() + 1e-12) > 0.01:
            continue
        res.append(abs((X[j] - c) @ v[:, 0]))
    if len(res) < 50:
        return None
    res = np.asarray(res)
    return {"mediana": float(np.median(res)), "p90": float(np.percentile(res, 90)),
            "acima_3cm": float((res > 0.03).mean()), "pares": int(len(res))}
