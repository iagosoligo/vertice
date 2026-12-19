"""gnss_ajuste.py — Ajuste MMQ da base a partir dos vetores (uma posição do ponto por estação fixa, com a covariância
do RTKLIB): média pesada, σ₀, teste χ² e resíduos normalizados em E/N/h.

A estação que "puxa" encontra-se por eliminação sucessiva (data snooping): tira-se a de maior resíduo normalizado
(|w| > 3) e volta-se a ajustar enquanto houver redundância. A solução devolvida usa todas as estações: quem decide
tirar uma é o utilizador (desmarca-a e volta a processar). Com duas estações não se distingue qual está mal.
"""
import math

import numpy as np
from scipy.stats import chi2

import gnss_coord
import idioma

LIMITE_W = 3.0


def _rotacao(lat, lon):
    la, lo = math.radians(lat), math.radians(lon)
    return np.array([[-math.sin(lo), math.cos(lo), 0],
                     [-math.sin(la) * math.cos(lo), -math.sin(la) * math.sin(lo), math.cos(la)],
                     [math.cos(la) * math.cos(lo), math.cos(la) * math.sin(lo), math.sin(la)]])


def _media(xs, cs):
    pesos = [np.linalg.inv(c) for c in cs]
    q = np.linalg.inv(sum(pesos))
    x = q @ sum(p @ v for p, v in zip(pesos, xs))
    return x, q, pesos


def _w(xs, cs):
    """Resíduos normalizados (em ECEF, o maior por estação) de uma média pesada."""
    x, q, _ = _media(xs, cs)
    out = []
    for v, c in zip(xs, cs):
        qv = c - q
        d = np.diag(qv)
        out.append(max(abs((v - x)[k]) / math.sqrt(d[k]) for k in range(3) if d[k] > 0) if (d > 0).any() else 0.0)
    return out


def ajustar(obs):
    xs = [np.array(o["xyz"], float) for o in obs]
    cs = [np.array(o["cov"], float) for o in obs]
    n = len(obs)
    if n == 0:
        raise ValueError(idioma.t("Nenhum vetor para ajustar."))
    x, q, pesos = _media(xs, cs)
    gl = 3 * (n - 1)
    lat, lon, _ = gnss_coord.ecef_para_geod(*x)
    r = _rotacao(lat, lon)
    vtpv = float(sum((v - x) @ p @ (v - x) for v, p in zip(xs, pesos)))
    sigma0 = math.sqrt(vtpv / gl) if gl else None
    teste = None
    if gl:
        inf, sup = chi2.ppf(0.025, gl), chi2.ppf(0.975, gl)
        teste = {"valor": vtpv, "inf": float(inf), "sup": float(sup), "passa": bool(inf <= vtpv <= sup)}
    residuos = []
    for o, v, c in zip(obs, xs, cs):
        v_enu = r @ (v - x)
        w = None
        if gl:
            d = np.diag(r @ (c - q) @ r.T)
            w = [float(v_enu[k] / math.sqrt(d[k])) if d[k] > 0 else None for k in range(3)]
        residuos.append({"codigo": o["codigo"], "enu": [float(a) for a in v_enu], "w": w, "puxa": False})
    nota = None
    if n == 2:
        if any(abs(a) > LIMITE_W for a in residuos[0]["w"] if a is not None):
            for x_ in residuos:
                x_["puxa"] = True
            nota = idioma.t("Com duas estações não se distingue qual está mal: junte uma terceira.")
    elif n > 2:
        ativos = list(range(n))
        while len(ativos) > 2:
            ws = _w([xs[i] for i in ativos], [cs[i] for i in ativos])
            k = max(range(len(ativos)), key=lambda j: ws[j])
            if ws[k] <= LIMITE_W:
                break
            residuos[ativos[k]]["puxa"] = True
            ativos.pop(k)
    escala = max(1.0, sigma0 ** 2) if sigma0 else 1.0
    return {"xyz": [float(a) for a in x], "cov": (q * escala).tolist(), "n": n, "gl": gl, "sigma0": sigma0,
            "chi2": teste, "redundancia": gl > 0, "residuos": residuos, "nota": nota}
