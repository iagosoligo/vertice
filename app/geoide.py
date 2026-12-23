"""geoide.py — Da altura elipsoidal (h, do GNSS) à altitude, com os modelos oficiais.

  altitude = h − ondulação (Brasil: "fator para conversão")

- Brasil: hgeoHNOR2025 do IBGE (altitudes normais, data de Imbituba; no Amapá, data de Santana). O hgeoHNOR2020, o
  modelo anterior, fica como opção para refazer trabalhos antigos; no oeste da Amazónia ele usa um recorte do
  MAPGEO2015 (sem incerteza publicada).
- Portugal continental: GeodPT08 (altitudes ortométricas, data de Cascais; DGT + FCUL, CC BY 4.0), da cópia do PROJ.
Interpolação: spline bicúbica no Brasil (a que o IBGE recomenda), bilinear em Portugal (a do PROJ).

As grelhas descarregam-se com `python gnss_preparar.py --geoide` e ficam em app\\gnss_dados\\geoide\\<modelo>.npz.
Cada modelo é uma lista de zonas por ordem de prioridade; uma zona com polígono só vale dentro dele."""
from __future__ import annotations

import io
import json
import math
import urllib.request
import zipfile

import numpy as np

from gnss_estacoes import PASTA_DADOS

PASTA = PASTA_DADOS / "geoide"
_IBGE = "https://geoftp.ibge.gov.br/modelos_digitais_de_superficie/modelo_de_ondulacao_geoidal/"
_B25 = _IBGE + "hgeoHNOR2025/grades_hgeoHNOR2025/hgeoHNOR2025_"
_B20 = _IBGE + "hgeoHNOR2020/grades_hgeoHNOR2020/hgeoHNOR2020__"
# modelo → zonas (nome do data, grelha, polígono ou None)
FONTES = {
    "hgeoHNOR2025": [("Santana", _B25 + "grades_SANTANA.zip", (_B25 + "poligono_SANTANA.zip", "SANTANA")),
                     ("Imbituba", _B25 + "grades_IMBITUBA.zip", None)],
    "hgeoHNOR2020": [("Santana", _B20 + "grades-SANTANA.zip", (_B20 + "poligonos_SANTANA_e_MAPGEO2015W.zip", "SANTANA")),
                     ("Imbituba", _B20 + "grade-recorte-oeste-MAPGEO2015.zip",
                      (_B20 + "poligonos_SANTANA_e_MAPGEO2015W.zip", "OESTE")),
                     ("Imbituba", _B20 + "grades-IMBITUBA.zip", None)],
    "GeodPT08": [("Cascais", "https://cdn.proj.org/pt_dgt_GeodPT08.tif", None)],
}
MODELOS_BRASIL = ("hgeoHNOR2025", "hgeoHNOR2020")
SIGMA_PT = 0.04                                   # exatidão do GeodPT08 (DGT)
CITACAO = {"hgeoHNOR2025": "IBGE, hgeoHNOR2025", "hgeoHNOR2020": "IBGE, hgeoHNOR2020",
           "GeodPT08": "GeodPT08 © DGT + FCUL, CC BY 4.0"}
CAIXA_PT, CAIXA_BR = (36.8, 42.2, -9.6, -6.1), (-34.0, 6.0, -75.0, -28.0)

_memoria = {}


# ---------------------------------------------------------------- preparar (uma vez)
def ler_grade(texto):
    """Linhas `lon lat valor` (lon 0–360, de norte para sul) → (lat0, lon0, passo, matriz de sul para norte)."""
    a = np.array(texto.split(), float).reshape(-1, 3)
    nc = int(np.argmax(a[:, 1] != a[0, 1])) or len(a)
    nl, resto = divmod(len(a), nc)
    lat, lon = a[::nc, 1], a[:nc, 0]
    if resto or nl < 4 or nc < 4 or np.any(np.diff(lat) >= 0) or np.any(np.diff(lon) <= 0) \
            or np.abs(a[:, 0].reshape(nl, nc) - lon).max() > 1e-6:
        raise ValueError("A grelha do geoide não é regular.")
    passo = (lon[-1] - lon[0]) / (nc - 1)
    return lat[-1], (lon[0] + 180) % 360 - 180, passo, a[:, 2].reshape(nl, nc)[::-1]


def _membros(dados):
    with zipfile.ZipFile(io.BytesIO(dados)) as z:
        return {i.filename: z.read(i).decode("latin-1") for i in z.infolist() if not i.is_dir()}


def _ler_tif(dados):
    from osgeo import gdal
    nome = "/vsimem/vertice_geoide.tif"
    gdal.FileFromMemBuffer(nome, dados)
    try:
        ds = gdal.Open(nome)
        g, z = ds.GetGeoTransform(), ds.GetRasterBand(1).ReadAsArray().astype(float)
        ds = None
    finally:
        gdal.Unlink(nome)
    return g[3] + g[5] * (len(z) - 0.5), g[0] + g[1] / 2, g[1], z[::-1]


def preparar(modelo, ler_url=None):
    """Descarrega as grelhas do modelo e grava-as juntas em PASTA. ler_url(url) → bytes."""
    def pela_rede(url):
        with urllib.request.urlopen(url, timeout=120) as r:
            return r.read()
    ler, zonas, arrs = ler_url or pela_rede, [], {}
    for k, (datum, url, pol) in enumerate(FONTES[modelo]):
        dados = ler(url)
        sig = None
        if url.endswith(".tif"):
            lat0, lon0, passo, z = _ler_tif(dados)
        else:
            ms = _membros(dados)
            inc = [m for m in ms if "incerteza" in m.lower()]
            val = [m for m in ms if m not in inc]
            if len(val) != 1:
                raise ValueError(f"Conteúdo inesperado em {url.rsplit('/', 1)[-1]}.")
            lat0, lon0, passo, z = ler_grade(ms[val[0]])
            if inc:
                sig = ler_grade(ms[inc[0]])[3]
        poligono = None
        if pol:
            txt = next(v for n, v in _membros(ler(pol[0])).items() if pol[1] in n.upper())
            poligono = np.array(txt.split(), float).reshape(-1, 2).tolist()
        zonas.append({"datum": datum, "lat0": lat0, "lon0": lon0, "passo": passo, "poligono": poligono})
        arrs[f"z{k}"] = z.astype("f4")
        if sig is not None:
            arrs[f"s{k}"] = sig.astype("f4")
    PASTA.mkdir(parents=True, exist_ok=True)
    arq = PASTA / f"{modelo}.npz"
    parcial = arq.with_name(modelo + ".parcial")
    with parcial.open("wb") as f:
        np.savez_compressed(f, zonas=json.dumps(zonas), **arrs)
    parcial.replace(arq)
    return arq


def pronto():
    return all((PASTA / f"{m}.npz").is_file() for m in FONTES)


# ---------------------------------------------------------------- calcular
def _modelo(nome):
    arq = PASTA / f"{nome}.npz"
    if not arq.is_file():
        return None
    chave = (str(arq), arq.stat().st_mtime)
    if _memoria.get(nome, (None,))[0] != chave:
        with np.load(arq) as f:
            zonas = json.loads(str(f["zonas"]))
            for k, z in enumerate(zonas):
                z["z"] = f[f"z{k}"].astype(float)
                z["s"] = f[f"s{k}"].astype(float) if f"s{k}" in f else None
        _memoria[nome] = (chave, zonas)
    return _memoria[nome][1]


def _dentro(pol, lat, lon):
    r = np.zeros(len(lat), bool)
    for (x1, y1), (x2, y2) in zip(pol, pol[1:] + pol[:1]):
        if y1 != y2:
            r ^= ((y1 > lat) != (y2 > lat)) & (lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1)
    return r


def _interpolar(zona, qual, lat, lon, grau):
    from scipy.interpolate import RectBivariateSpline
    chave = f"spl_{qual}"
    if chave not in zona:
        m = zona[qual]
        zona[chave] = RectBivariateSpline(np.arange(m.shape[0]), np.arange(m.shape[1]), m, kx=grau, ky=grau, s=0)
    return zona[chave].ev((lat - zona["lat0"]) / zona["passo"], (lon - zona["lon0"]) / zona["passo"])


def ondulacoes(lats, lons, modelo_brasil=None):
    """Para cada ponto (graus decimais): {n, sigma (ou None), modelo, datum} ou None (fora das áreas ou sem a grelha)."""
    lat, lon = np.atleast_1d(np.asarray(lats, float)), np.atleast_1d(np.asarray(lons, float))
    out = [None] * len(lat)
    br = modelo_brasil if modelo_brasil in MODELOS_BRASIL else MODELOS_BRASIL[0]
    for nome, (s, n, o, e), grau in ((br, CAIXA_BR, 3), ("GeodPT08", CAIXA_PT, 1)):
        livres = (lat >= s) & (lat <= n) & (lon >= o) & (lon <= e)
        if not livres.any():
            continue
        for zona in _modelo(nome) or []:
            nl, nc = zona["z"].shape
            i, j = (lat - zona["lat0"]) / zona["passo"], (lon - zona["lon0"]) / zona["passo"]
            m = livres & (i >= 0) & (i <= nl - 1) & (j >= 0) & (j <= nc - 1)
            if zona["poligono"]:
                m &= _dentro(zona["poligono"], lat, lon)
            if not m.any():
                continue
            livres &= ~m
            z = _interpolar(zona, "z", lat[m], lon[m], grau)
            sg = _interpolar(zona, "s", lat[m], lon[m], 1) if zona["s"] is not None else \
                np.full(int(m.sum()), SIGMA_PT if nome == "GeodPT08" else np.nan)
            for k, a, b in zip(np.flatnonzero(m), z, sg):
                out[k] = {"n": float(a), "sigma": None if math.isnan(b) else float(b), "modelo": nome, "datum": zona["datum"]}
    return out


def altitudes(pontos, modelo_brasil=None):
    """pontos: [(lat, lon, h, sigma_h ou None)] → [{H, sigma, n, modelo, datum} ou None]. O σ junta o de h e o do modelo;
    é None se faltar algum dos dois."""
    if not pontos:
        return []
    ond = ondulacoes([p[0] for p in pontos], [p[1] for p in pontos], modelo_brasil)
    return [None if o is None else
            {"H": p[2] - o["n"], "n": o["n"], "modelo": o["modelo"], "datum": o["datum"],
             "sigma": None if o["sigma"] is None or p[3] is None else math.hypot(p[3], o["sigma"])}
            for p, o in zip(pontos, ond)]
