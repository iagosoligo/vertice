"""eixo_nuvem.py — Faixa da nuvem ao longo de um eixo em polilinha (perfis curvos). As contas são as do eixo_geo.js.

O eixo é uma lista [[x, y], ...]; o afastamento é positivo à esquerda de quem anda do primeiro para o último ponto."""
from __future__ import annotations

import math

import numpy as np

import planta_nuvem


def limpar(eixo) -> list[list[float]]:
    P = []
    for p in eixo:
        q = [float(p[0]), float(p[1])]
        if not all(map(math.isfinite, q)):
            raise ValueError
        if not P or math.dist(P[-1], q) > 1e-6:
            P.append(q)
    if not 2 <= len(P) <= 500:
        raise ValueError
    return P


def trocos(P):
    P = np.asarray(P, float)
    d = np.diff(P, axis=0)
    L = np.hypot(d[:, 0], d[:, 1])
    return P[:-1], d / L[:, None], L, np.concatenate([[0], np.cumsum(L)])


def comprimento(P) -> float:
    return float(trocos(P)[3][-1])


def projetar(P, x, y):
    """(s, afastamento, dentro): dentro é falso para o que fica para lá das pontas."""
    A, U, L, S = trocos(P)
    n = len(x)
    md, s, o, dentro = np.full(n, np.inf), np.zeros(n), np.zeros(n), np.ones(n, bool)
    for i in range(len(L)):
        dx, dy = x - A[i, 0], y - A[i, 1]
        k, lado = dx * U[i, 0] + dy * U[i, 1], dy * U[i, 0] - dx * U[i, 1]
        c = np.clip(k, 0, L[i])
        d = (k - c) ** 2 + lado ** 2
        m = d < md
        md[m], s[m], o[m] = d[m], S[i] + c[m], (np.sqrt(d) * np.where(lado < 0, -1, 1))[m]
        dentro[m] = ~(((i == 0) & (k < 0)) | ((i == len(L) - 1) & (k > L[i])))[m]
    return s, o, dentro


def ponto(P, s):
    """(ponto do eixo à distância s, direção)."""
    A, U, _, S = trocos(P)
    i = int(np.clip(np.searchsorted(S, s, "right") - 1, 0, len(U) - 1))
    return A[i] + U[i] * (s - S[i]), U[i]


def bocado(P, s0, s1):
    """O eixo só entre s0 e s1."""
    return [ponto(P, s0)[0], *(np.asarray(P[i], float) for i, s in enumerate(trocos(P)[3]) if 0 < i < len(P) - 1 and s0 < s < s1), ponto(P, s1)[0]]


def paralelo(P, d):
    A, U, L, _ = trocos(P)
    n = np.column_stack([-U[:, 1], U[:, 0]])
    R = [A[0] + n[0] * d]
    for i in range(1, len(U)):
        R.append(A[i] + (n[i - 1] + n[i]) * d / max(1 + float(U[i - 1] @ U[i]), 0.2))
    return R + [A[-1] + U[-1] * L[-1] + n[-1] * d]


def dobrar(pts, P):
    """O contorno com um vértice onde cada lado passa por um vértice do eixo."""
    V, R = trocos(P)[3][1:-1], []
    for p, q in zip(pts, pts[1:] + pts[:1]):
        R.append(p)
        cortes = sorted((float(s) for s in V if (s - p[0]) * (s - q[0]) < 0), key=lambda s: abs(s - p[0]))
        R += [[s, p[1] + (q[1] - p[1]) * (s - p[0]) / (q[0] - p[0])] for s in cortes]
    return R


def wkt(P, largura) -> str:
    """A faixa à volta do eixo, com as pontas redondas: o que passar delas tira-se com o `dentro` do projetar."""
    from osgeo import ogr

    g = ogr.Geometry(ogr.wkbLineString)
    for x, y in P:
        g.AddPoint_2D(float(x), float(y))
    return g.Buffer(largura / 2, 8).ExportToWkt()


class Curva(planta_nuvem.Vertical):
    """Como o Vertical do planta_nuvem.py, com o eixo em polilinha: u é a distância ao longo dela."""

    def __init__(self, arquivos, P, largura):
        self.arquivos, self.P, self.largura, self.tons = arquivos, P, largura, None
        self.L = comprimento(P)

    def ler(self, cx, resolucao, com_cor=False):
        import json

        import pdal

        faixa, partes = wkt(self.P, self.largura), []
        for arq in self.arquivos:
            p = pdal.Pipeline(json.dumps([{"type": "readers.copc", "filename": str(arq), "polygon": faixa, "resolution": resolucao}]))
            if not p.execute():
                continue
            a = p.arrays[0]
            u, o, dentro = projetar(self.P, np.asarray(a["X"]), np.asarray(a["Y"]))
            v = np.asarray(a["Z"], np.float64)
            m = dentro & (a["Classification"] != 7) & (u >= cx[0]) & (u < cx[2]) & (v > cx[1]) & (v <= cx[3])
            if m.any():
                partes.append((u[m], v[m], o[m], self._cor(a, m, com_cor) if com_cor else None))
        if not partes:
            return None
        return (*(np.concatenate([p[i] for p in partes]) for i in range(3)), np.concatenate([p[3] for p in partes]) if com_cor else None)
