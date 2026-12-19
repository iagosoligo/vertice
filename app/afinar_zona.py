"""
afinar_zona.py — Pré-visualização do afinamento (e das correções manuais) numa zona.

Lê só a zona pedida (mais uma margem, para a superfície não ter bordas) da nuvem ORIGINAL,
a mesma de onde parte o afinamento da nuvem toda, e devolve os pontos com a classe antes
e depois. A leitura fica guardada em memória: mudar os limiares ou desenhar correções na
mesma zona só volta a calcular, não volta a ler.
"""

import base64
import contextlib
import io
import json
import threading
from collections import OrderedDict
from pathlib import Path

import numpy as np

import afinar
import correcoes
import idioma

MARGEM = 8.0              # m à volta da zona, para a superfície não ter bordas
MAX_PONTOS = 600_000      # pontos enviados à janela (amostra fixa: não muda com os limiares)
CACHE = OrderedDict()     # (arquivo, mtime, limites) -> pontos lidos
TRAVA = threading.Lock()


def fonte(dados, nuvem):
    """A nuvem original (de antes do afinamento), se ainda corresponder à atual."""
    arquivo = dados / nuvem
    original = arquivo.parent / afinar.PASTA_ORIGINAIS / nuvem
    ficha = afinar.ler_json(dados / (nuvem[: -len(".copc.laz")] + ".afinamento.json"))
    if original.is_file() and ficha:
        atual = arquivo.stat()
        if abs(ficha.get("mtime_resultado", 0) - atual.st_mtime) < 1 and ficha.get("tamanho_resultado") == atual.st_size:
            return original
    return arquivo


def ler(arquivo, limites):
    import pdal

    chave = (str(arquivo), arquivo.stat().st_mtime, limites)
    with TRAVA:
        if chave in CACHE:
            CACHE.move_to_end(chave)
            return CACHE[chave]
    x0, y0, x1, y1 = limites
    p = pdal.Pipeline(json.dumps({"pipeline": [
        {"type": "readers.copc", "filename": str(arquivo), "bounds": f"([{x0}, {x1}], [{y0}, {y1}])"}]}))
    n = p.execute()
    a = p.arrays[0] if n else None
    if a is None or not len(a):
        return None
    d = {"x": np.ascontiguousarray(a["X"], dtype=np.float64), "y": np.ascontiguousarray(a["Y"], dtype=np.float64),
         "z": np.ascontiguousarray(a["Z"], dtype=np.float64), "classe": a["Classification"].astype(np.int16)}
    if all(c in a.dtype.names for c in ("Red", "Green", "Blue")) and a["Red"].max() > 0:
        rgb = np.column_stack([a["Red"], a["Green"], a["Blue"]]).astype(np.uint32)
        if rgb.max() > 255:
            rgb >>= 8
        d["rgb"] = rgb.astype(np.uint8)
    with TRAVA:
        CACHE[chave] = d
        while len(CACHE) > 3:
            CACHE.popitem(last=False)
    return d


def numero(pedido, campo, minimo, maximo, padrao):
    try:
        v = float(pedido.get(campo, padrao))
    except (TypeError, ValueError):
        return padrao
    return min(max(v, minimo), maximo)


def zona(dados, pedido):
    nuvem = Path(str(pedido.get("nuvem", ""))).name
    if not nuvem.endswith(".copc.laz") or not (dados / nuvem).is_file():
        return 404, {"erro": idioma.t("Nuvem não encontrada.")}
    try:
        cx, cy = (float(v) for v in pedido["centro"][:2])
    except (KeyError, TypeError, ValueError):
        return 400, {"erro": idioma.t("Centro da zona inválido.")}
    lado = numero(pedido, "lado", 5, 200, 40)
    limiar = numero(pedido, "limiar_cm", 3, 100, 15) / 100
    recuperar = numero(pedido, "recuperar_cm", 0, 20, 4) / 100
    verde = numero(pedido, "verde", 0.01, 1, 0.08)
    usar_cor = bool(pedido.get("usar_cor", True))

    h = lado / 2
    zx0, zy0, zx1, zy1 = cx - h, cy - h, cx + h, cy + h
    limites = (round(zx0 - MARGEM, 2), round(zy0 - MARGEM, 2), round(zx1 + MARGEM, 2), round(zy1 + MARGEM, 2))
    arquivo = fonte(dados, nuvem)
    try:
        d = ler(arquivo, limites)
    except Exception as e:
        return 500, {"erro": idioma.t("Não foi possível ler a zona: {erro}", erro=e)}
    if d is None:
        return 200, {"total": 0}

    x, y, z, antes = d["x"], d["y"], d["z"], d["classe"]
    rgb = d.get("rgb") if usar_cor else None
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            depois, _ = afinar.afinar(x, y, z, antes, (rgb[:, 0], rgb[:, 1], rgb[:, 2]) if rgb is not None else None,
                                      limiar, verde, recuperar)
    except ValueError as e:
        return 400, {"erro": str(e)}
    sem_correcoes = depois.copy()

    lista = pedido.get("correcoes")
    if not isinstance(lista, list):
        lista = correcoes.ler_correcoes(dados / nuvem)
    lista = [c for c in lista if isinstance(c, dict) and len(c.get("poligono") or []) >= 3]
    if lista:
        correcoes.aplicar(x, y, z, depois, lista)

    dentro = (x >= zx0) & (x <= zx1) & (y >= zy0) & (y <= zy1)
    idx = np.flatnonzero(dentro)
    a, b, s = antes[idx], depois[idx], sem_correcoes[idx]
    resumo = {
        "pontos": int(len(idx)),
        "solo_antes": int((a == 2).sum()),
        "solo_depois": int((b == 2).sum()),
        "tirados": int(((a == 2) & (s != 2)).sum()),
        "recuperados": int(((a != 2) & (s == 2)).sum()),
        "pelas_correcoes": int((s != b).sum()),
        "cor": rgb is not None,
        "fonte": "original" if arquivo != dados / nuvem else "atual",
    }
    if len(idx) > MAX_PONTOS:   # amostra sempre igual para a mesma zona
        idx = np.sort(np.random.default_rng(0).choice(idx, MAX_PONTOS, replace=False))
    origem = [float(x[idx].min()), float(y[idx].min()), float(z[idx].min())] if len(idx) else [cx, cy, 0.0]
    xyz = np.column_stack([x[idx] - origem[0], y[idx] - origem[1], z[idx] - origem[2]]).astype("<f4")
    b64 = lambda arr: base64.b64encode(np.ascontiguousarray(arr).tobytes()).decode("ascii")
    cores = d["rgb"][idx] if "rgb" in d else np.full((len(idx), 3), 160, np.uint8)
    return 200, {
        "total": int(dentro.sum()), "enviados": int(len(idx)), "origem": origem,
        "zona": [zx0, zy0, zx1, zy1], "resumo": resumo,
        "xyz": b64(xyz), "antes": b64(antes[idx].astype(np.uint8)), "depois": b64(depois[idx].astype(np.uint8)),
        "rgb": b64(cores),
    }
