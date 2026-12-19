"""registo_icp.py — Afinação automática do registo por ICP ponto-a-plano (separador Registo; chamado por registo.py).

Sem dependências novas: só numpy e scipy (cKDTree). A nuvem que se está a acertar ("móvel") encosta-se às de
referência na zona onde se sobrepõem:

  1. Lê-se, de cada nuvem, só a zona de sobreposição (readers.copc com `bounds` e `resolution`, para não ler
     milhões de pontos a mais) e aplica-se a matriz atual de cada uma. O ruído (classes 7 e 18) fica de fora.
  2. Em três escalas (voxel ×4, ×2, ×1), com a distância de procura a encolher: correspondência ao ponto mais
     próximo da referência, normais da referência por PCA (k vizinhos), resíduo ponto-a-plano.
  3. Cada passo resolve o sistema linearizado (mínimos quadrados com pesos robustos de Cauchy e peso de
     planaridade, para a vegetação e os carros contarem pouco), com os graus de liberdade escolhidos:
     "translacao" (3), "rumo" (rotação em planta + translação, 4: o normal no SLAM, que já vem nivelado) ou
     "rigido" (6).
  4. As direções que a geometria não segura (p. ex. só chão plano → E/N sem informação) não se mexem e ficam
     nos avisos, em vez de o ICP "escorregar".

Devolve a correção D (4×4 por linhas, em coordenadas absolutas): matriz nova da móvel = D · matriz atual.
A função `icp()` trabalha só com arrays e testa-se sem ficheiros.
"""
import json
import math
import time

import numpy as np
import idioma

NOMES_GL = {"rigido": ["rotação em X", "rotação em Y", "rotação em planta", "E", "N", "Z"],
            "rumo": ["rotação em planta", "E", "N", "Z"],
            "translacao": ["E", "N", "Z"]}
CLASSES_FORA = (7, 18)          # ruído baixo e alto
MAX_LIDOS = 4_000_000           # pontos lidos por nuvem, no máximo (a resolução da leitura sobe se for preciso)
MAX_ORIGEM = 150_000            # pontos da móvel usados em cada escala
MAX_REF = 1_500_000             # pontos da referência em cada escala
K_NORMAIS = 12


def _n(v, c=2):
    """Número no idioma da interface, para as mensagens."""
    return idioma.num(v, c)


# ---------------------------------------------------------------- utilidades de geometria
def voxel(p, v):
    """Um ponto por voxel (o primeiro que lá cair; chega para o ICP e é rápido)."""
    if len(p) == 0:
        return p
    k = np.floor((p - p.min(axis=0)) / v).astype(np.int64)
    k = (k[:, 0] * 73856093) ^ (k[:, 1] * 19349663) ^ (k[:, 2] * 83492791)
    _, i = np.unique(k, return_index=True)
    return p[np.sort(i)]


def amostra(p, n, semente=7):
    if len(p) <= n:
        return p
    return p[np.random.default_rng(semente).choice(len(p), n, replace=False)]


def normais(ref, arvore, k=K_NORMAIS, bloco=200_000):
    """Normais (PCA dos k vizinhos) e um peso de planaridade (1 em superfícies planas, ~0 na vegetação)."""
    n = len(ref)
    N = np.zeros((n, 3))
    W = np.zeros(n)
    k = min(k, n)
    for a in range(0, n, bloco):
        _, idx = arvore.query(ref[a:a + bloco], k=k, workers=-1)
        viz = ref[idx]
        viz = viz - viz.mean(axis=1, keepdims=True)
        C = np.einsum("nki,nkj->nij", viz, viz) / k
        val, vec = np.linalg.eigh(C)                       # valores por ordem crescente
        N[a:a + bloco] = vec[:, :, 0]
        curv = val[:, 0] / np.maximum(val.sum(axis=1), 1e-18)
        W[a:a + bloco] = np.clip(1.0 - curv / 0.08, 0.0, 1.0)
    return N, W


def rodrigues(w):
    a = float(np.linalg.norm(w))
    if a < 1e-15:
        return np.eye(3)
    k = w / a
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) + math.sin(a) * K + (1 - math.cos(a)) * K @ K


def _ortonormar(R):
    u, _, vt = np.linalg.svd(R)
    R = u @ vt
    if np.linalg.det(R) < 0:
        u[:, -1] *= -1
        R = u @ vt
    return R


# ---------------------------------------------------------------- núcleo
def _passo(p, q, nrm, peso, modo, L, c_robusto):
    """Um passo de Gauss-Newton ponto-a-plano. Devolve (R, t, H normalizado, colunas, resíduos)."""
    r = np.einsum("ij,ij->i", p - q, nrm)
    w = peso / (1.0 + (r / c_robusto) ** 2)                    # Cauchy
    cruz = np.cross(p, nrm) / L                                 # rotação escalada pelo raio da zona (fica em metros)
    if modo == "rigido":
        J = np.hstack([cruz, nrm])
    elif modo == "rumo":
        J = np.hstack([cruz[:, 2:3], nrm])
    else:
        J = nrm
    H = J.T @ (J * w[:, None])
    g = J.T @ (w * r)
    escala = max(float(np.trace(H)) / H.shape[0], 1e-18)
    val, vec = np.linalg.eigh(H / escala)
    bons = val > 1e-3 * val.max()
    x = -(vec[:, bons] @ ((vec[:, bons].T @ (g / escala)) / val[bons]))
    if modo == "rigido":
        R, t = rodrigues(x[:3] / L), x[3:]
    elif modo == "rumo":
        R, t = rodrigues(np.array([0.0, 0.0, x[0] / L])), x[1:]
    else:
        R, t = np.eye(3), x
    return R, t, (val, vec, bons, H, float(w.sum())), r


def _estatisticas(p, arvore, ref, nrm, dmax):
    d, idx = arvore.query(p, distance_upper_bound=dmax, workers=-1)
    ok = np.isfinite(d)
    if not ok.any():
        return {"sobreposicao": 0.0, "emq": None, "mediana": None, "pares": 0}
    r = np.einsum("ij,ij->i", p[ok] - ref[idx[ok]], nrm[idx[ok]])
    return {"sobreposicao": float(ok.mean()), "emq": float(np.sqrt(np.mean(r ** 2))),
            "mediana": float(np.median(np.abs(r))), "pares": int(ok.sum())}


def icp(origem, ref, modo="rumo", voxel_fino=0.1, dmax=1.0, progresso=None, iter_max=40):
    """origem, ref: arrays N×3 em coordenadas absolutas (a origem já com a matriz atual).
    Devolve {D (16, por linhas, absolutas), antes, depois, escalas, avisos, ...} ou {erro}."""
    from scipy.spatial import cKDTree

    if modo not in NOMES_GL:
        return {"erro": idioma.t("Modo de ajuste desconhecido.")}
    if len(origem) < 100 or len(ref) < 100:
        return {"erro": idioma.t("Pontos a menos na zona de sobreposição (são precisos pelo menos 100 de cada lado).")}
    t0 = time.perf_counter()
    c = ref.mean(axis=0)
    src0, ref0 = origem - c, ref - c
    L = max(float(np.percentile(np.linalg.norm(src0[:, :2] - np.median(src0[:, :2], axis=0), axis=1), 90)), 1.0)
    escalas = [voxel_fino * 4, voxel_fino * 2, voxel_fino]
    dists = [dmax, max(dmax / 2, 3 * escalas[1]), max(dmax / 4, 3 * escalas[2])]
    R, t = np.eye(3), np.zeros(3)
    avisos, info_escalas, ultimo_H = [], [], None
    for nivel, (v, dl) in enumerate(zip(escalas, dists)):
        rl = amostra(voxel(ref0, v), MAX_REF)
        sl = amostra(voxel(src0, v), MAX_ORIGEM)
        if len(rl) < 50 or len(sl) < 50:
            continue
        arv = cKDTree(rl)
        nrm, pplan = normais(rl, arv)
        it_feitas = 0
        for it in range(iter_max):
            p = sl @ R.T + t
            d, idx = arv.query(p, distance_upper_bound=dl, workers=-1)
            ok = np.isfinite(d)
            if ok.sum() < 30:
                break
            q, n_, pw = rl[idx[ok]], nrm[idx[ok]], pplan[idx[ok]]
            r_atual = np.einsum("ij,ij->i", p[ok] - q, n_)
            sigma = 1.4826 * float(np.median(np.abs(r_atual)))
            c_rob = max(2.5 * sigma, 0.1 * v, 0.002)
            dR, dt, ultimo_H, _ = _passo(p[ok], q, n_, pw + 1e-3, modo, L, c_rob)
            R, t = dR @ R, dR @ t + dt
            R = _ortonormar(R)
            it_feitas = it + 1
            ang = math.acos(max(-1.0, min(1.0, (np.trace(dR) - 1) / 2)))
            if ang < 1e-6 and np.linalg.norm(dt) < 1e-5:
                break
            if progresso:
                progresso(f"ICP: escala {nivel + 1}/3 ({v:.2f} m), iteração {it + 1}")
        info_escalas.append({"voxel": v, "dist": dl, "iteracoes": it_feitas, "pontos": int(len(sl)), "ref": int(len(rl))})
    if not info_escalas:
        return {"erro": idioma.t("Pontos a menos na zona de sobreposição.")}
    # estatísticas finais na escala fina
    rl = amostra(voxel(ref0, escalas[-1]), MAX_REF)
    arv = cKDTree(rl)
    nrm, _ = normais(rl, arv)
    sl = amostra(voxel(src0, escalas[-1]), MAX_ORIGEM)
    antes = _estatisticas(sl, arv, rl, nrm, dists[-1])
    depois = _estatisticas(sl @ R.T + t, arv, rl, nrm, dists[-1])
    # direções sem informação (a geometria não as segura; ficaram como estavam)
    if ultimo_H is not None:
        val, vec, bons = ultimo_H[:3]
        nomes = NOMES_GL[modo]
        fracos = sorted({nomes[int(np.argmax(np.abs(vec[:, j])))] for j in range(len(val)) if not bons[j] or val[j] < 1e-2 * val.max()})
        if fracos:
            avisos.append((idioma.t("A geometria quase não segura: {lista} (pouco além de chão plano?). Essas componentes ficam como "
                                    "estavam; confirme com pontos de ligação.", lista=", ".join(fracos))
                           if any(x in fracos for x in ("E", "N")) else
                           idioma.t("A geometria quase não segura: {lista}. Essas componentes ficam como estavam; confirme com "
                                    "pontos de ligação.", lista=", ".join(fracos))))
    if depois["sobreposicao"] < 0.25:
        avisos.append(idioma.t("Só {p}% dos pontos da nuvem encontram a referência a menos de {d} m: a sobreposição é pequena "
                               "ou a posição de partida está longe.", p=_n(depois["sobreposicao"] * 100, 0), d=_n(dists[-1])))
    D = np.eye(4)
    D[:3, :3] = R
    D[:3, 3] = t + c - R @ c
    rumo = math.degrees(math.atan2(R[1, 0], R[0, 0]))
    mov = np.linalg.norm(sl @ R.T + t - sl, axis=1)                  # quanto se mexeu cada ponto da sobreposição
    desloc = (R @ sl.mean(axis=0) + t) - sl.mean(axis=0)               # correção no centro da sobreposição
    m90 = float(np.percentile(mov, 90))
    if m90 > 0.8 * dmax and depois["sobreposicao"] < 0.5:            # mexeu muito e não encaixou bem
        avisos.append(idioma.t("A correção ({c} m) chega perto da distância de procura ({d} m) e o encaixe não é "
                               "completo: aumente a procura ou aproxime melhor e corra outra vez.", c=_n(m90), d=_n(dmax)))
    return {"D": [float(v) for v in D.reshape(-1)], "antes": antes, "depois": depois, "escalas": info_escalas,
            "avisos": avisos, "modo": modo, "rumo": rumo, "deslocamento": [float(v) for v in desloc],
            "movimento_max": float(mov.max()),
            # para o ajuste em bloco: informação do encaixe (Σ w·JᵀJ da última iteração, parâmetros [rotação·L, t]
            # no centro c, com as colunas do modo) e a soma dos pesos
            "info": None if ultimo_H is None else {"H": ultimo_H[3].tolist(), "soma_pesos": ultimo_H[4],
                                                   "centro": [float(v) for v in c], "L": L},
            "pontos_origem": int(len(origem)), "pontos_ref": int(len(ref)), "tempo": round(time.perf_counter() - t0, 1)}


# ---------------------------------------------------------------- leitura das nuvens
def _aplicar(m, p):
    M = np.asarray(m, float).reshape(4, 4)
    return p @ M[:3, :3].T + M[:3, 3]


def _caixa_de_cantos(cantos):
    return cantos.min(axis=0), cantos.max(axis=0)


def _cantos(mn, mx):
    return np.array([[x, y, z] for x in (mn[0], mx[0]) for y in (mn[1], mx[1]) for z in (mn[2], mx[2])], float)


def ler_zona(arq, m, mn, mx, resolucao):
    """Pontos da nuvem `arq` (já com a matriz m) dentro da caixa absoluta [mn, mx], sem ruído."""
    import pdal

    Minv = np.linalg.inv(np.asarray(m, float).reshape(4, 4))
    a, b = _caixa_de_cantos(_aplicar(Minv.reshape(-1), _cantos(mn, mx)))
    leitor = {"type": "readers.copc", "filename": str(arq), "resolution": float(resolucao),
              "bounds": f"([{a[0]},{b[0]}],[{a[1]},{b[1]}],[{a[2]},{b[2]}])"}
    p = pdal.Pipeline(json.dumps([leitor]))
    p.execute()
    arr = p.arrays[0] if p.arrays else None
    if arr is None or len(arr) == 0:
        return np.zeros((0, 3))
    if "Classification" in arr.dtype.names:
        arr = arr[~np.isin(arr["Classification"], CLASSES_FORA)]
    P = _aplicar(m, np.column_stack([arr["X"], arr["Y"], arr["Z"]]).astype(float))
    dentro = np.all((P >= mn) & (P <= mx), axis=1)
    return P[dentro]


def zona_sobreposicao(info_movel, m_movel, refs, dmax, zona=None):
    """Caixa absoluta onde a móvel e as referências se sobrepõem (alargada pela distância de procura)."""
    import registo

    a0, a1 = registo._caixa_transformada(info_movel, m_movel)
    a0, a1 = np.array(a0), np.array(a1)
    r0 = np.min([registo._caixa_transformada(i, m)[0] for i, m in refs], axis=0)
    r1 = np.max([registo._caixa_transformada(i, m)[1] for i, m in refs], axis=0)
    mn, mx = np.maximum(a0, r0 - dmax), np.minimum(a1, r1 + dmax)
    if zona:
        mn[:2] = np.maximum(mn[:2], zona[:2])
        mx[:2] = np.minimum(mx[:2], zona[2:4])
    if np.any(mx[:2] <= mn[:2]):
        return None
    return mn, mx


def resolucao_leitura(mn, mx, voxel_fino):
    """Resolução da leitura COPC: a do voxel fino, ou mais grossa se a zona for grande (~2 superfícies por m²)."""
    area = float((mx[0] - mn[0]) * (mx[1] - mn[1]))
    return max(voxel_fino, math.sqrt(2.0 * area / MAX_LIDOS))
