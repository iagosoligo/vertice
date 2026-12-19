"""trajetoria_calc.py — Correção da trajetória de uma leitura SLAM pelos pontos de controlo (Registo › Trajetória).

Só numpy/scipy (testa-se com arrays). A nuvem vem num sistema local; os pontos (estação total, GNSS) em PT-TM06.
  1. Encaixe rígido local → PT-TM06 (rumo + translação, ou 6 graus; sem escala).
  2. Por cima, uma correção que muda com o tempo t (GpsTime) de cada ponto:
         y = M·x ;  P(t) = M·p(t)  (p: caminho do scanner, local)
         x' = Rz(θ(t))·(y − P(t)) + P(t) + d(t)
     d (E, N, Z) e θ (rumo) são lineares por troços entre nós de 30 s em 30 s, só entre o 1.º e o último ponto de
     apoio (fora disso ficam com o valor da ponta), com o 1.º nó a zero (o encaixe rígido segura esse instante) e uma
     penalização da 2.ª diferença (curva suave). Mínimos quadrados robustos (Huber) com o encaixe e a curva juntos:
     um ponto com erro grosseiro perde o peso em tudo.
  O rumo ao longo do tempo só fica se a precisão formal o segurar (σθ ≤ 0,05° em todos os nós); senão fica o rumo do
  encaixe rígido, com aviso.
"""
import math

import numpy as np
import idioma

PASSO_S = 30.0              # s entre nós da curva
SIGMA = 0.02                # m: σ das observações (planta e Z), por omissão
SUAVE_D = 0.003             # m: σ da 2.ª diferença de d entre nós
SUAVE_T = math.radians(0.01)  # rad: σ da 2.ª diferença do rumo entre nós
LIMITE_SIGMA_RUMO = 0.05    # graus
MINIMO_APOIO = 3
PASSAGEM_MINIMO = 20        # pontos: abaixo disto a passagem é fraca
PASSAGEM_FRACAO = 0.01      # … ou abaixo de 1 % da passagem com mais pontos



# ---------------------------------------------------------------- utilitários
def _rz(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]])


def _rotvec(v):
    v = np.asarray(v, float)
    a = np.linalg.norm(v)
    if a < 1e-15:
        return np.eye(3)
    k = v / a
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) + math.sin(a) * K + (1 - math.cos(a)) * K @ K


def _aplicar(M, x):
    return np.asarray(x, float) @ M[:3, :3].T + M[:3, 3]


def _interp_caminho(caminho, t):
    tc = np.asarray(caminho["t"], float)
    xyz = np.asarray(caminho["xyz"], float)
    t = np.asarray(t, float)
    return np.column_stack([np.interp(t, tc, xyz[:, j]) for j in range(3)])


def _pesos_lineares(nos, t):
    """Para cada t: índices dos dois nós e o peso do segundo (t fora dos nós fica na ponta)."""
    t = np.clip(np.asarray(t, float), nos[0], nos[-1])
    if len(nos) == 1:
        z = np.zeros(len(t), int)
        return z, z, np.zeros(len(t))
    i = np.clip(np.searchsorted(nos, t, side="right") - 1, 0, len(nos) - 2)
    w = (t - nos[i]) / (nos[i + 1] - nos[i])
    return i, i + 1, w


def _curva(nos, valores, t):
    """Valores nos nós (K, ...) interpolados em t."""
    i, j, w = _pesos_lineares(nos, t)
    v = np.asarray(valores, float)
    w = w.reshape((-1,) + (1,) * (v.ndim - 1))
    return v[i] * (1 - w) + v[j] * w


# ---------------------------------------------------------------- passagens
def passagens(xyz, t, centro, raio=0.3, intervalo=10.0):
    """Os pontos a menos de `raio` do centro, agrupados por passagem no tempo (separadas por mais de `intervalo` s)."""
    xyz, t = np.asarray(xyz, float), np.asarray(t, float)
    perto = np.linalg.norm(xyz - np.asarray(centro, float), axis=1) <= raio
    if not perto.any():
        return []
    xs, ts = xyz[perto], t[perto]
    ordem = np.argsort(ts)
    xs, ts = xs[ordem], ts[ordem]
    cortes = np.where(np.diff(ts) > intervalo)[0] + 1
    out = []
    for a, b in zip(np.r_[0, cortes], np.r_[cortes, len(ts)]):
        out.append({"t": float(ts[a:b].mean()), "n": int(b - a), "centro": xs[a:b].mean(axis=0).tolist()})
    # fraca: poucos pontos perto do clique (vistos de longe ou de raspão) — quase nunca é o alvo nessa passagem
    maior = max(p["n"] for p in out)
    for p in out:
        p["fraca"] = bool(p["n"] < PASSAGEM_MINIMO or p["n"] < PASSAGEM_FRACAO * maior)
    return out


# ---------------------------------------------------------------- encaixe rígido
def encaixe_rigido(local, absoluto, modo="rumo"):
    """Matriz 4×4 local → absoluto, sem escala. "rumo": rumo + translação (SLAM nivelado); "rigido": 6 graus."""
    L, A = np.atleast_2d(np.asarray(local, float)), np.atleast_2d(np.asarray(absoluto, float))
    precisa = 3 if modo == "rigido" else 2
    if len(L) < precisa or len(L) != len(A):
        raise ValueError((idioma.t("São precisos pelo menos {n} pontos para o encaixe (6 graus).", n=precisa) if modo == "rigido"
                         else idioma.t("São precisos pelo menos {n} pontos para o encaixe (rumo + translação).", n=precisa)))
    cl, ca = L.mean(axis=0), A.mean(axis=0)
    l, a = L - cl, A - ca
    if modo == "rigido":
        U, _, Vt = np.linalg.svd(l.T @ a)
        D = np.diag([1.0, 1.0, np.sign(np.linalg.det(Vt.T @ U.T))])
        R = Vt.T @ D @ U.T
    else:
        ang = math.atan2(np.sum(l[:, 0] * a[:, 1] - l[:, 1] * a[:, 0]), np.sum(l[:, 0] * a[:, 0] + l[:, 1] * a[:, 1]))
        R = _rz(ang)
    M = np.eye(4)
    M[:3, :3] = R
    M[:3, 3] = ca - R @ cl
    return M


# ---------------------------------------------------------------- ajuste
def _nos(t_apoio, passo):
    t0, t1 = float(min(t_apoio)), float(max(t_apoio))
    k = max(1, int(math.ceil((t1 - t0) / passo - 1e-9)))
    return np.linspace(t0, t1, k + 1)


def _desmontar(v, modo, k, com_rumo):
    nr = 3 if modo == "rigido" else 1
    rot, tr = v[:nr], v[nr:nr + 3]
    pos = nr + 3
    d = np.vstack([np.zeros(3), v[pos:pos + 3 * (k - 1)].reshape(k - 1, 3)])
    pos += 3 * (k - 1)
    th = np.r_[0.0, v[pos:pos + (k - 1)]] if com_rumo else None
    return rot, tr, d, th


def _matriz(Mi, rot, tr, centro, modo):
    """Mi seguida de uma pequena rotação em torno do centro (absoluto) e de uma translação."""
    R = _rotvec(rot) if modo == "rigido" else _rz(rot[0])
    D = np.eye(4)
    D[:3, :3] = R
    D[:3, 3] = centro - R @ centro + tr
    return D @ Mi


def _corrigir_com(M, nos, d, th, caminho, x, t):
    y = _aplicar(M, x)
    if nos is None or len(nos) == 0:
        return y
    P = _aplicar(M, _interp_caminho(caminho, t))
    out = y + _curva(nos, d, t)
    if th is not None:
        a = _curva(nos, th, t)
        c, s = np.cos(a), np.sin(a)
        rel = y - P
        out[:, 0] = c * rel[:, 0] - s * rel[:, 1] + P[:, 0] + _curva(nos, d[:, 0], t)
        out[:, 1] = s * rel[:, 0] + c * rel[:, 1] + P[:, 1] + _curva(nos, d[:, 1], t)
    return out


def _resolver(obs_ap, Mi, centro, nos, caminho, modo, com_rumo, sig):
    from scipy.optimize import least_squares

    k = len(nos)
    X = np.array([o["local"] for o in obs_ap], float)
    W = np.array([o["absoluto"] for o in obs_ap], float)
    T = np.array([o["t"] for o in obs_ap], float)
    nr = 3 if modo == "rigido" else 1
    n = nr + 3 + 3 * (k - 1) + ((k - 1) if com_rumo else 0)

    def fun(v):
        rot, tr, d, th = _desmontar(v, modo, k, com_rumo)
        M = _matriz(Mi, rot, tr, centro, modo)
        r = (_corrigir_com(M, nos, d, th, caminho, X, T) - W) / sig
        partes = [r.ravel()]
        if k >= 3:
            partes.append(((d[:-2] - 2 * d[1:-1] + d[2:]) / SUAVE_D).ravel())
            if com_rumo:
                partes.append((th[:-2] - 2 * th[1:-1] + th[2:]) / SUAVE_T)
        return np.concatenate(partes)

    sol = least_squares(fun, np.zeros(n), loss="huber", f_scale=1.0, x_scale="jac", max_nfev=2000)
    return sol, fun


def ajustar_trajetoria(obs, caminho, modo="rumo", opcoes=None):
    """Encaixe rígido + correção no tempo pelas observações de apoio. Devolve o modelo (ver o topo do ficheiro)."""
    op = {"passo_s": PASSO_S, "sigma_planta": SIGMA, "sigma_z": SIGMA, "rumo_tempo": "auto", **(opcoes or {})}
    modo = "rigido" if modo == "rigido" else "rumo"
    apoio = [o for o in obs if o.get("papel", "apoio") == "apoio"]
    if not apoio:
        raise ValueError(idioma.t("Não há pontos de apoio."))
    Mi = encaixe_rigido([o["local"] for o in apoio], [o["absoluto"] for o in apoio], modo)
    sig = np.array([op["sigma_planta"], op["sigma_planta"], op["sigma_z"]], float)
    centro = np.mean([o["absoluto"] for o in apoio], axis=0)
    avisos = []
    M, nos, d, th, pesos = Mi, np.array([]), np.zeros((0, 3)), None, {}
    if len(apoio) < MINIMO_APOIO:
        avisos.append(idioma.t("São precisos pelo menos 3 pontos de apoio para corrigir a deriva: ficou só o encaixe rígido."))
    else:
        nos = _nos([o["t"] for o in apoio], float(op["passo_s"]))
        if len(nos) < 2:
            avisos.append(idioma.t("Os pontos de apoio foram todos vistos no mesmo instante: ficou só o encaixe rígido."))
            nos = np.array([])
        else:
            com_rumo = op["rumo_tempo"] != "nao"
            sol, fun = _resolver(apoio, Mi, centro, nos, caminho, modo, com_rumo, sig)
            if com_rumo:
                J = sol.jac
                try:
                    cov = np.linalg.pinv(J.T @ J)
                    k = len(nos)
                    nr = 3 if modo == "rigido" else 1
                    ini = nr + 3 + 3 * (k - 1)
                    s_th = np.sqrt(np.abs(np.diag(cov)[ini:ini + k - 1]))
                    seguro = s_th.size and math.degrees(float(s_th.max())) <= LIMITE_SIGMA_RUMO
                except np.linalg.LinAlgError:
                    seguro = False
                if not seguro:
                    avisos.append(idioma.t("O rumo ao longo do tempo não fica seguro com estes pontos: ficou o rumo do encaixe rígido."))
                    com_rumo = False
                    sol, fun = _resolver(apoio, Mi, centro, nos, caminho, modo, False, sig)
            rot, tr, d, th = _desmontar(sol.x, modo, len(nos), com_rumo)
            M = _matriz(Mi, rot, tr, centro, modo)
            # peso de cada apoio (Huber, f_scale = 1): 1 até 1 σ, depois 1/|z|
            r = sol.fun[:3 * len(apoio)].reshape(-1, 3)
            for o, z in zip(apoio, np.abs(r).max(axis=1)):
                pesos[id(o)] = 1.0 if z <= 1 else 1.0 / z
            for o in apoio:
                if pesos[id(o)] < 0.5:
                    avisos.append(idioma.t("{nome}: não concorda com os outros (peso baixo).", nome=o["nome"]))
    residuos = []
    for o in obs:
        x, w, t = np.array([o["local"]], float), np.array(o["absoluto"], float), np.array([o["t"]], float)
        antes = _aplicar(Mi, x)[0] - w
        depois = _corrigir_com(M, nos, d, th, caminho, x, t)[0] - w
        residuos.append({"nome": o["nome"], "papel": o.get("papel", "apoio"), "t": float(o["t"]),
                         "antes": antes.tolist(), "depois": depois.tolist(), "peso": round(pesos.get(id(o), 1.0), 3)})

    def emq(papel):
        v = [np.linalg.norm(x["depois"]) for x in residuos if x["papel"] == papel]
        return float(math.sqrt(np.mean(np.square(v)))) if v else None

    return {"M": M.tolist(), "modo": modo, "nos_t": nos.tolist(), "d": np.asarray(d).tolist(),
            "theta": None if th is None else np.asarray(th).tolist(), "avisos": avisos, "residuos": residuos,
            "emq_apoio": emq("apoio"), "emq_verificacao": emq("verificacao"),
            "maior_correcao": float(np.linalg.norm(d, axis=1).max()) if len(d) else 0.0,
            "maior_salto_rumo_graus": float(np.degrees(np.abs(np.diff(th)).max())) if th is not None and len(th) > 1 else 0.0}


def corrigir(xyz, t, modelo, caminho):
    """Pontos locais (n, 3) vistos nos instantes t → PT-TM06 corrigidos."""
    if modelo.get("tipo") == "espaco":                   # correção pelo espaço (trajetoria_espaco)
        import trajetoria_espaco as TE
        return TE.corrigir(xyz, modelo)
    nos = np.asarray(modelo.get("nos_t") or [], float)
    th = modelo.get("theta")
    return _corrigir_com(np.asarray(modelo["M"], float), nos if len(nos) else None,
                         np.asarray(modelo.get("d") or np.zeros((0, 3)), float),
                         None if th is None else np.asarray(th, float), caminho, xyz, t)
