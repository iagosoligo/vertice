"""registo_bloco.py — Ajuste em bloco de várias nuvens (separador Registo → "Ajuste em bloco"; chamado por registo.py).

Em vez de acertar uma nuvem de cada vez (e o erro passar de uma para a outra), ajustam-se todas ao mesmo tempo por
mínimos quadrados. Incógnitas: uma correção rígida por nuvem (translação, rumo + translação, ou 6 graus), com
rotação em torno do centro da nuvem. As nuvens marcadas como fixas não mexem.

Observações:
  - pares de nuvens sobrepostas, medidos por ICP (registo_icp.icp). Cada par guarda a pose RELATIVA de A no
    referencial de B (por isso continua válido se as nuvens mexerem depois) e a matriz de informação do encaixe:
    as direções que a geometria não segura (só chão → E/N) entram com peso ~0;
  - pontos de controlo (ponto da nuvem → coordenadas absolutas), com σ em planta e em Z;
  - pontos de ligação entre nuvens (marcados nas duas), com σ da marcação.
Pontos com "usar" desligado são de **validação**: não entram no ajuste e só se mostram os resíduos.

Juntas entre troços de uma leitura SLAM (registo_trocos.py): entram como pares com pose relativa e pesos dados
("W6"): firmes na translação e flexíveis na rotação, para a leitura vergar sem degraus nas costuras.

Grupos rígidos: as nuvens com o mesmo "corpo" (um grupo do separador Registo) partilham UMA correção, em torno do
centro do grupo; os pares e os pontos nuvem a nuvem dentro do grupo não entram (só se mostram os resíduos).

Gauss-Newton com pesos robustos (Huber) nas observações de pontos e nos pares; dá σ0, a precisão estimada de
cada nuvem, os resíduos, as observações suspeitas, as direções sem informação e a inclinação aparente das
nuvens (pelos resíduos em Z dos pontos de controlo) quando o ajuste não deixa inclinar.
"""
import math
import time
from datetime import datetime

import numpy as np

import registo_icp
import idioma

N_EFETIVO = 50          # os pontos do ICP não são independentes: a informação do par conta como ~50 pontos
SIGMA_ICP_MIN = 0.003   # m
L_ROT = 100.0           # a rotação entra como deslocamento a 100 m (unidades parecidas com as translações)
IDX = {"rigido": [0, 1, 2, 3, 4, 5], "rumo": [2, 3, 4, 5], "translacao": [3, 4, 5]}
NOMES_PAR = ["rotação X", "rotação Y", "rumo", "E", "N", "Z"]
HUBER = 2.5
_n = registo_icp._n


def _M(m):
    return np.asarray(m, float).reshape(4, 4)


def _ap(M, p):
    return M[:3, :3] @ np.asarray(p, float) + M[:3, 3]


def _skew(v):
    return np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])


def _rotvec(R):
    c = max(-1.0, min(1.0, (np.trace(R) - 1) / 2))
    a = math.acos(c)
    if a < 1e-12:
        return np.zeros(3)
    v = np.array([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]])
    return v * (a / (2 * math.sin(a))) if a < math.pi - 1e-6 else v / max(np.linalg.norm(v), 1e-18) * a


def _correcao(x6, centro):
    """Matriz 4×4 da correção: rotação x6[:3]/L em torno do centro (absoluto) e translação x6[3:]."""
    R = registo_icp.rodrigues(np.asarray(x6[:3]) / L_ROT)
    D = np.eye(4)
    D[:3, :3] = R
    D[:3, 3] = centro + np.asarray(x6[3:]) - R @ centro
    return D


def _A(p, centro):
    """Deslocamento de um ponto p por uma correção x6 = [w·L, t] em torno de `centro`: u = A·x6 (3×6)."""
    return np.hstack([-_skew(np.asarray(p) - centro) / L_ROT, np.eye(3)])


# ---------------------------------------------------------------- medir os pares (ICP)
def pares_candidatos(caixas, minimo=2.0):
    """caixas: {nome: (mn, mx)} absolutas → pares (a, b) cuja sobreposição em planta tem pelo menos `minimo` m de lado."""
    nomes = sorted(caixas)
    out = []
    for i, a in enumerate(nomes):
        for b in nomes[i + 1:]:
            mn = np.maximum(caixas[a][0], caixas[b][0])
            mx = np.minimum(caixas[a][1], caixas[b][1])
            if mx[0] - mn[0] >= minimo and mx[1] - mn[1] >= minimo:
                out.append((a, b))
    return out


def medir_pares(tarefa, nuvens, modo, voxel_fino, dmax, so_pares=None, corpos=None, excluir=None):
    """nuvens: [(nome, arquivo, matriz16)]. Mede cada par sobreposto por ICP (A encosta-se a B).
    corpos: {nome: grupo rígido}; os pares dentro do mesmo grupo não se medem (não mexem no ajuste).
    Devolve a lista de pares com a pose relativa e a informação do encaixe."""
    import registo

    info = {n: (registo._info_nuvem(arq), m) for n, arq, m in nuvens}
    arqs = {n: arq for n, arq, _ in nuvens}
    caixas = {n: tuple(np.array(v) for v in registo._caixa_transformada(i, m)) for n, (i, m) in info.items()}
    cand = pares_candidatos(caixas)
    if so_pares:
        cand = [p for p in cand if list(p) in so_pares or [p[1], p[0]] in so_pares]
    if corpos:
        cand = [p for p in cand if not (corpos.get(p[0]) and corpos.get(p[0]) == corpos.get(p[1]))]
    if excluir:                                                        # troços seguidos da mesma leitura: ligam-se pela junta
        fora = {frozenset(x) for x in excluir if isinstance(x, (list, tuple)) and len(x) == 2}
        cand = [p for p in cand if frozenset(p) not in fora]
    tarefa["total"] = len(cand)
    pares = []
    for k, (a, b) in enumerate(cand):
        tarefa["etapa"] = idioma.t("Par {i}/{n}: {a} ↔ {b}", i=k + 1, n=len(cand), a=a.replace(".copc.laz", ""), b=b.replace(".copc.laz", ""))
        ma, mb = info[a][1], info[b][1]
        caixa = registo_icp.zona_sobreposicao(info[a][0], ma, [info[b]], dmax)
        par = {"a": a, "b": b, "modo": modo, "medido_em": datetime.now().isoformat(timespec="seconds"), "usar": True}
        if caixa is None:
            pares.append({**par, "erro": idioma.t("sem sobreposição")})
            continue
        mn, mx = caixa
        res = registo_icp.resolucao_leitura(mn, mx, voxel_fino)
        src = registo_icp.ler_zona(arqs[a], ma, mn, mx, res)
        ref = registo_icp.ler_zona(arqs[b], mb, mn, mx, res)
        r = registo_icp.icp(src, ref, modo, max(voxel_fino, res), dmax)
        if r.get("erro") or not r.get("info"):
            pares.append({**par, "erro": r.get("erro") or "sem encaixe"})
            continue
        D = _M(r["D"])
        rel = np.linalg.inv(_M(mb)) @ D @ _M(ma)                 # pose de A no referencial de B
        c = np.array(r["info"]["centro"])
        sigma = max(1.4826 * (r["depois"]["mediana"] or 0), SIGMA_ICP_MIN)
        pares.append({**par, "rel": rel.reshape(-1).tolist(), "centro_b": _ap(np.linalg.inv(_M(mb)), c).tolist(),
                      "H": r["info"]["H"], "soma_pesos": r["info"]["soma_pesos"], "L": r["info"]["L"], "sigma": sigma,
                      "sobreposicao": r["depois"]["sobreposicao"], "emq": r["depois"]["emq"], "antes_emq": r["antes"]["emq"],
                      "pontos": r["escalas"][-1]["pontos"], "avisos": r["avisos"],
                      "correcao_mm": float(np.linalg.norm(D[:3, 3] + D[:3, :3] @ c - c) * 1000),
                      "correcao_graus": float(math.degrees(np.linalg.norm(_rotvec(D[:3, :3]))))})
        if r["depois"]["sobreposicao"] < 0.3:
            pares[-1]["usar"] = False
            pares[-1]["avisos"] = pares[-1]["avisos"] + ["Encaixe fraco: desligado do ajuste (confirme e ligue se quiser)."]
    return pares


# ---------------------------------------------------------------- ajuste
def _info_par(par):
    if par.get("W6"):                                                  # junta entre troços: pesos dados (rotação ×L, translação)
        return np.diag(np.asarray(par["W6"], float))
    idx = IDX.get(par.get("modo"), IDX["rumo"])
    H = np.asarray(par["H"], float)
    W = np.zeros((6, 6))
    W[np.ix_(idx, idx)] = H / max(par["soma_pesos"], 1e-12) * N_EFETIVO / par["sigma"] ** 2
    return W


def ajustar(pedido):
    """pedido: {modo, nuvens: [{nuvem, matriz, centro (nas coordenadas da nuvem), fixa}], pares: [...],
    ligacoes: [{id, nome, nuvem, s, alvo: {tipo: "abs", p} | {tipo: "nuvem", nuvem, s}, usar}],
    sigma: {planta, z, marcacao}}  →  {nuvens: {nome: {matriz, ...}}, pares, pontos, sigma0, avisos}."""
    t0 = time.perf_counter()
    modo = pedido.get("modo") if pedido.get("modo") in IDX else "rumo"
    idx = IDX[modo]
    d = len(idx)
    sg = pedido.get("sigma") or {}
    s_pl, s_z, s_mc = (max(float(sg.get(k) or v), 0.001) for k, v in (("planta", 0.02), ("z", 0.02), ("marcacao", 0.03)))
    nuv = {n["nuvem"]: n for n in pedido.get("nuvens") or [] if isinstance(n, dict) and n.get("nuvem")}
    M = {k: _M(n["matriz"]) for k, n in nuv.items()}
    centro_local = {k: np.asarray(n.get("centro") or [0, 0, 0], float) for k, n in nuv.items()}
    # corpos rígidos: cada grupo de nuvens (campo "corpo") é UMA incógnita; uma nuvem solta é um corpo só dela
    corpo = {k: str(n.get("corpo") or k) for k, n in nuv.items()}
    membros = {}
    for k in nuv:
        membros.setdefault(corpo[k], []).append(k)
    nomes_corpo = pedido.get("corpos") or {}
    rotulo = lambda c: str(nomes_corpo.get(c) or c).replace(".copc.laz", "")   # noqa: E731
    fixo = {c: any(nuv[k].get("fixa") for k in ks) for c, ks in membros.items()}
    todos_pares = [p for p in pedido.get("pares") or [] if p.get("usar", True) and p.get("rel") and p["a"] in nuv and p["b"] in nuv]
    pares = [p for p in todos_pares if corpo[p["a"]] != corpo[p["b"]]]         # pares dentro de um grupo: não mexem
    ligs = [l for l in pedido.get("ligacoes") or [] if l.get("nuvem") in nuv and l.get("alvo")]
    ligs = [l for l in ligs if l["alvo"].get("tipo") == "abs" or (l["alvo"].get("tipo") == "nuvem" and l["alvo"].get("nuvem") in nuv
                                                                    and l["alvo"]["nuvem"] != l["nuvem"])]
    usadas = [l for l in ligs if l.get("usar", True) and
              (l["alvo"]["tipo"] == "abs" or corpo[l["alvo"]["nuvem"]] != corpo[l["nuvem"]])]
    # corpos livres: os que não estão fixos e têm alguma observação
    com_obs = {corpo[p["a"]] for p in pares} | {corpo[p["b"]] for p in pares} | {corpo[l["nuvem"]] for l in usadas} | \
              {corpo[l["alvo"]["nuvem"]] for l in usadas if l["alvo"]["tipo"] == "nuvem"}
    livres = [c for c in membros if not fixo[c] and c in com_obs]
    avisos = [f"{rotulo(c)}: sem pares nem pontos; não entra no ajuste." for c in membros
              if not fixo[c] and c not in com_obs]
    if not livres:
        return 400, {"erro": idioma.t("Não há nuvens para ajustar (todas fixas ou sem observações).")}
    if any(p.get("modo") != modo for p in pares if not p.get("junta")):
        avisos.append(idioma.t("Há pares medidos com outros graus de liberdade: meça-os outra vez com o modo do ajuste "
                               "(senão, a inclinação só vem dos pontos de controlo)."))
    pos = {k: i * d for i, k in enumerate(livres)}
    n_par = len(livres) * d
    w_lig = {l.get("id"): 1.0 for l in usadas}
    w_par = {i: 1.0 for i in range(len(pares))}
    W_par = [_info_par(p) for p in pares]

    def centro(c):                                                     # centro do corpo (média dos centros das nuvens)
        return np.mean([_ap(M[k], centro_local[k]) for k in membros[c]], axis=0)

    def observacoes():
        """Lista de (blocos {corpo: J (r×d)}, z (r), W (r×r), chave) com as matrizes atuais."""
        obs = []
        for i, p in enumerate(pares):
            a, b = p["a"], p["b"]
            c = _ap(M[b], p["centro_b"])
            D = M[b] @ _M(p["rel"]) @ np.linalg.inv(M[a])
            z = np.concatenate([_rotvec(D[:3, :3]) * p["L"], _ap(D, c) - c])
            blocos = {}
            for k, sinal in ((corpo[a], 1.0), (corpo[b], -1.0)):
                if k in pos:
                    J = np.vstack([np.hstack([np.eye(3) * p["L"] / L_ROT, np.zeros((3, 3))]), _A(c, centro(k))])
                    blocos[k] = sinal * J[:, idx]
            obs.append((blocos, z, W_par[i] * w_par[i], ("par", i)))
        for l in usadas:
            p = _ap(M[l["nuvem"]], l["s"])
            blocos = {}
            if corpo[l["nuvem"]] in pos:
                blocos[corpo[l["nuvem"]]] = _A(p, centro(corpo[l["nuvem"]]))[:, idx]
            if l["alvo"]["tipo"] == "abs":
                z = np.asarray(l["alvo"]["p"], float) - p
                W = np.diag([1 / s_pl ** 2, 1 / s_pl ** 2, 1 / s_z ** 2])
            else:
                m = l["alvo"]["nuvem"]
                q = _ap(M[m], l["alvo"]["s"])
                z = q - p
                if corpo[m] in pos:
                    blocos[corpo[m]] = blocos.get(corpo[m], 0) - _A(q, centro(corpo[m]))[:, idx]
                W = np.eye(3) / s_mc ** 2
            obs.append((blocos, z, W * w_lig[l.get("id")], ("lig", l.get("id"))))
        return obs

    N = None
    for it in range(8):
        obs = observacoes()
        N = np.eye(n_par) * 1e-6                                       # quase nada: só para não ficar singular
        g = np.zeros(n_par)
        for blocos, z, W, _ in obs:
            for k, J in blocos.items():
                g[pos[k]:pos[k] + d] += J.T @ W @ z
                for k2, J2 in blocos.items():
                    N[pos[k]:pos[k] + d, pos[k2]:pos[k2] + d] += J.T @ W @ J2
        x = np.linalg.solve(N, g)
        for c in livres:
            x6 = np.zeros(6)
            x6[idx] = x[pos[c]:pos[c] + d]
            Dc = _correcao(x6, centro(c))
            for k in membros[c]:                                       # o grupo inteiro mexe como uma peça
                M[k] = Dc @ M[k]
                M[k][:3, :3] = registo_icp._ortonormar(M[k][:3, :3])
        # pesos robustos (Huber) a partir da 2.ª volta
        if it >= 1:
            for blocos, z, W, (tipo, chave) in observacoes():
                W0 = W_par[chave] if tipo == "par" else None
                if tipo == "par":
                    r = int(np.sum(np.linalg.eigvalsh(W0) > 1e-9 * max(np.linalg.eigvalsh(W0).max(), 1e-30)))
                    f = math.sqrt(max(float(z @ W0 @ z), 0) / max(r, 1))
                    w_par[chave] = 1.0 if f <= HUBER else HUBER / f
                else:
                    l = next(q for q in usadas if q.get("id") == chave)
                    Wl = np.diag([1 / s_pl ** 2, 1 / s_pl ** 2, 1 / s_z ** 2]) if l["alvo"]["tipo"] == "abs" else np.eye(3) / s_mc ** 2
                    f = math.sqrt(float(z @ Wl @ z) / 3)
                    w_lig[chave] = 1.0 if f <= HUBER else HUBER / f
        if np.abs(x).max() < 1e-6 and it >= 2:
            break

    # ---------------- resultados
    obs = observacoes()
    vtpv = sum(float(z @ W @ z) for _, z, W, _ in obs)
    n_obs = sum(int(np.sum(np.linalg.eigvalsh(W) > 1e-9 * max(np.linalg.eigvalsh(W).max(), 1e-30))) for _, _, W, _ in obs)
    redund = n_obs - n_par
    sigma0 = math.sqrt(vtpv / redund) if redund > 0 else None
    Q = np.linalg.inv(N)
    # número de redundância de cada observação (0 = nada a confere: o resíduo dá 0 sem querer dizer nada; 1 = toda controlada)
    controlo = {}
    for blocos, z, W, chave in obs:
        A = np.zeros((len(z), n_par))
        for k, J in blocos.items():
            A[:, pos[k]:pos[k] + d] = J
        # só conta nas direções que as incógnitas conseguem mexer (p. ex. a inclinação de um par de 6 graus num
        # ajuste de rumo não é absorvida: não é "controlo" da ligação)
        ev, V = np.linalg.eigh(W)
        Bw = (V * np.sqrt(np.maximum(ev, 0))) @ V.T @ A
        sv = np.linalg.svd(Bw, compute_uv=False) if Bw.size else np.zeros(0)
        rk = int(np.sum(sv > 1e-6 * max(sv.max() if sv.size else 0, 1e-30)))
        controlo[chave] = float(min(1.0, max(0.0, (rk - np.trace(W @ A @ Q @ A.T)) / rk))) if rk else 1.0
    val, vec = np.linalg.eigh(N)
    fracos = set()
    for j in np.where(val < 1 / 0.5 ** 2)[0]:                       # σ > 0,5 m: sem informação
        i = int(np.argmax(np.abs(vec[:, j])))
        k = livres[i // d]
        fracos.add(f"{rotulo(k)} ({NOMES_PAR[idx[i % d]]})")
    if fracos:
        avisos.append(idioma.t("Sem informação suficiente para: {lista}. Fixe uma nuvem, junte pontos de controlo ou pares com "
                               "paredes; essas componentes não mexeram.", lista=", ".join(sorted(fracos))))
    escala = max(sigma0 or 1.0, 1.0)
    res_nuvens = {}
    for k in nuv:
        M0 = _M(nuv[k]["matriz"])
        D = M[k] @ np.linalg.inv(M0)
        c0 = _ap(M0, centro_local[k])
        ck = corpo[k]
        r = {"matriz": M[k].reshape(-1).tolist(), "livre": ck in pos, "fixa": bool(fixo[ck]), "corpo": ck,
             "deslocamento": (_ap(D, c0) - c0).tolist(), "rumo": math.degrees(math.atan2(D[1, 0], D[0, 0])),
             "inclinacao": math.degrees(math.acos(max(-1.0, min(1.0, D[2, 2]))))}
        if ck in pos:
            sub = Q[pos[ck]:pos[ck] + d, pos[ck]:pos[ck] + d]
            dp = np.sqrt(np.maximum(np.diag(sub), 0)) * escala
            r["precisao"] = {NOMES_PAR[idx[i]]: float(dp[i] / (L_ROT if idx[i] < 3 else 1) * (180 / math.pi if idx[i] < 3 else 1))
                             for i in range(d)}
        res_nuvens[k] = r
    res_pares = []
    for p in todos_pares:                                              # também os de dentro dos grupos (só controlo)
        i = next((j for j, q in enumerate(pares) if q is p), None)
        c = _ap(M[p["b"]], p["centro_b"])
        D = M[p["b"]] @ _M(p["rel"]) @ np.linalg.inv(M[p["a"]])
        w = w_par[i] if i is not None else 1.0
        res_pares.append({"a": p["a"], "b": p["b"], "residuo_mm": float(np.linalg.norm(_ap(D, c) - c) * 1000),
                          "residuo_graus": float(math.degrees(np.linalg.norm(_rotvec(D[:3, :3])))),
                          "peso": w, "suspeito": w < 0.999, "interno": i is None,
                          "controlo": controlo.get(("par", i)) if i is not None else None, "junta": bool(p.get("junta"))})
    res_pontos = []
    for l in ligs:
        p = _ap(M[l["nuvem"]], l["s"])
        t = np.asarray(l["alvo"]["p"], float) if l["alvo"]["tipo"] == "abs" else _ap(M[l["alvo"]["nuvem"]], l["alvo"]["s"])
        v = t - p
        w = w_lig.get(l.get("id"), 1.0)
        res_pontos.append({"id": l.get("id"), "nome": l.get("nome"), "nuvem": l["nuvem"], "tipo": l["alvo"]["tipo"],
                           "corpo": rotulo(corpo[l["nuvem"]]), "usado": l in usadas, "dE": float(v[0]), "dN": float(v[1]), "dZ": float(v[2]),
                           "d2": float(math.hypot(v[0], v[1])), "d3": float(np.linalg.norm(v)),
                           "suspeito": bool(l.get("usar", True)) and w < 0.999, "pos": p.tolist(),
                           "controlo": controlo.get(("lig", l.get("id"))) if l in usadas else None})
    for k, s in pesos_suspeitos(res_pontos, res_pares):
        avisos.append(s)
    if modo != "rigido":
        avisos += inclinacoes_aparentes(res_pontos, s_z)
    return 200, {"ok": True, "modo": modo, "nuvens": res_nuvens, "pares": res_pares, "pontos": res_pontos,
                 "sigma0": sigma0, "redundancia": redund, "iteracoes": it + 1, "avisos": avisos,
                 "tempo": round(time.perf_counter() - t0, 2)}


def pesos_suspeitos(pontos, pares):
    for p in pontos:
        if p["suspeito"]:
            yield p["id"], idioma.t("Ponto {nome} em {nuvem} parece errado ({d} cm): o peso foi reduzido. Confirme o alvo.",
                                    nome=p["nome"], nuvem=p["nuvem"].replace(".copc.laz", ""), d=_n(p["d3"] * 100, 1))
    for p in pares:
        if p["suspeito"]:
            yield None, idioma.t("O par {a} ↔ {b} não concorda com o resto ({mm} mm): o peso foi reduzido. "
                                 "Veja se o ICP desse par encaixou bem.", a=p["a"].replace(".copc.laz", ""),
                                 b=p["b"].replace(".copc.laz", ""), mm=_n(p["residuo_mm"], 0))


def inclinacoes_aparentes(pontos, s_z):
    """Resíduos em Z dos pontos de controlo de cada nuvem → plano dz = a·E + b·N + c. Avisa se a nuvem parece inclinada."""
    avisos = []
    por_nuvem = {}
    for p in pontos:
        if p["tipo"] == "abs":
            por_nuvem.setdefault(p.get("corpo") or p["nuvem"], []).append(p)       # um grupo inclina-se como um todo
    for k, ps in por_nuvem.items():
        if len(ps) < 3:
            continue
        xy = np.array([q["pos"][:2] for q in ps])
        xy0 = xy - xy.mean(axis=0)
        if np.sqrt(np.linalg.eigvalsh(np.cov(xy0.T))[0]) < 5:          # pontos quase em linha: não se tira inclinação
            continue
        dz = np.array([q["dZ"] for q in ps])
        A = np.column_stack([xy0, np.ones(len(ps))])
        (a, b, _), *_ = np.linalg.lstsq(A, dz, rcond=None)
        incl = math.hypot(a, b)                                          # m/m
        extensao = float(np.ptp(xy0 @ (np.array([a, b]) / max(incl, 1e-12))))
        if incl * extensao > max(2.5 * s_z, 0.03):
            azim = (math.degrees(math.atan2(a, b)) + 360) % 360           # para onde a nuvem está BAIXA demais (dz > 0)
            avisos.append(idioma.t("{nuvem}: os pontos de controlo mostram uma inclinação de {i} mm/m (≈ {cm} cm de ponta a "
                                   "ponta; a nuvem está baixa para o rumo {rumo}°). Experimente o ajuste de 6 graus.",
                                   nuvem=k.replace(".copc.laz", ""), i=_n(incl * 1000, 1), cm=_n(incl * extensao * 100, 0),
                                   rumo=_n(azim, 0)))
    return avisos
