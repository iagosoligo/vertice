"""
correcoes.py — Correções manuais da classificação de solo, desenhadas no visualizador.

Cada nuvem pode ter um arquivo C:\\nuvem\\dados\\<nome>.correcoes.json com uma lista de
correções, aplicadas pela ordem:
  - "nao_solo": os pontos de solo dentro do polígono passam a não classificados.
  - "solo": os pontos dentro do polígono que estejam até <altura> metros acima do
    terreno local passam a solo. O terreno local é o ponto mais baixo (não ruído)
    de cada célula de 0,5 m, para não levar troncos, postes ou muros inteiros.

Usado pelo keypoints.py (sem alterar a nuvem) e pelo aplicar_correcoes.py (que grava
as correções no COPC, para a visualização por classificação as mostrar).
"""

import json
from pathlib import Path

import numpy as np

SOLO, NAO_CLASSIFICADO, RUIDO = 2, 1, 7
CELULA_TERRENO = 0.5


def arquivo_correcoes(nuvem):
    """C:\\nuvem\\dados\\x.copc.laz -> C:\\nuvem\\dados\\x.correcoes.json"""
    nuvem = Path(nuvem)
    return nuvem.with_name(nuvem.name.replace(".copc.laz", "") + ".correcoes.json")


def ler_correcoes(nuvem):
    try:
        dados = json.loads(arquivo_correcoes(nuvem).read_text("utf-8"))
        return [c for c in dados.get("correcoes", []) if len(c.get("poligono", [])) >= 3]
    except (OSError, ValueError):
        return []


def dentro_do_poligono(x, y, poligono):
    """Teste par-ímpar, vetorizado sobre os pontos."""
    dentro = np.zeros(len(x), dtype=bool)
    xj, yj = poligono[-1]
    for xi, yi in poligono:
        if yi != yj:
            cruza = ((yi > y) != (yj > y)) & (x < (xj - xi) * (y - yi) / (yj - yi) + xi)
            dentro ^= cruza
        xj, yj = xi, yi
    return dentro


def aplicar(x, y, z, classe, correcoes):
    """Altera 'classe' (array de inteiros) no próprio array. Devolve quantos pontos mudaram."""
    alterados = 0
    for c in correcoes:
        poli = np.asarray(c["poligono"], dtype=float)[:, :2]
        caixa = ((x >= poli[:, 0].min()) & (x <= poli[:, 0].max()) &
                 (y >= poli[:, 1].min()) & (y <= poli[:, 1].max()))
        idx = np.flatnonzero(caixa)
        if len(idx) == 0:
            continue
        idx = idx[dentro_do_poligono(x[idx], y[idx], poli)]
        if len(idx) == 0:
            continue

        if c.get("acao") == "nao_solo":
            alvo = idx[classe[idx] == SOLO]
            classe[alvo] = NAO_CLASSIFICADO
            alterados += len(alvo)
            continue

        # "solo": terreno local = mínimo por célula entre os pontos que não são ruído
        altura = float(c.get("altura", 0.3))
        base = idx[classe[idx] != RUIDO]
        if len(base) == 0:
            continue
        x0, y0 = poli[:, 0].min(), poli[:, 1].min()

        def celula(i):
            ix = np.floor((x[i] - x0) / CELULA_TERRENO).astype(np.int64)
            iy = np.floor((y[i] - y0) / CELULA_TERRENO).astype(np.int64)
            return ix * 1_000_003 + iy

        chaves_base = celula(base)
        unicas, inverso = np.unique(chaves_base, return_inverse=True)
        minimo = np.full(len(unicas), np.inf)
        np.minimum.at(minimo, inverso, z[base])

        # Candidatos: o que ainda não é solo (incluindo ruído pousado no terreno)
        cand = idx[classe[idx] != SOLO]
        pos = np.searchsorted(unicas, celula(cand))
        pos = np.clip(pos, 0, len(unicas) - 1)
        tem_celula = unicas[pos] == celula(cand)
        zmin = np.where(tem_celula, minimo[pos], np.inf)
        ok = tem_celula & (z[cand] >= zmin - 0.05) & (z[cand] <= zmin + altura)
        classe[cand[ok]] = SOLO
        alterados += int(ok.sum())
    return alterados
