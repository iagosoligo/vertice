r"""gnss_estacoes.py — Separador GNSS: estações de referência RBMC (Brasil) e ReNEP (Portugal).

RBMC: a lista com as coordenadas oficiais (SIRGAS2000, época 2000,4) sai dos descritivos em PDF do IBGE
(geoftp …/rbmc/relatorio/Descritivo_XXXX.pdf), lidos aqui sem bibliotecas de PDF (são FPDF: stream Flate com
"(texto) Tj"). atualizar_rbmc() grava gnss_dados\rbmc.json (fora do git; gnss_preparar.py --rbmc).
ReNEP: gnss_renep.json (no git), tirado da tabela oficial da DGT (ReNEP-Coordenadas.pdf) e conferido com as
coordenadas planas da própria tabela. proximas() junta as duas redes e ordena pela distância.
"""
import json
import re
import urllib.request
import zlib
from datetime import date
from pathlib import Path

import gnss_coord
import idioma

PASTA_APP = Path(__file__).resolve().parent
PASTA_DADOS = PASTA_APP / "gnss_dados"
ARQ_RBMC = PASTA_DADOS / "rbmc.json"
ARQ_RENEP = PASTA_APP / "gnss_renep.json"
URL_RELATORIOS = "https://geoftp.ibge.gov.br/informacoes_sobre_posicionamento_geodesico/rbmc/relatorio/"

UF = {"acre": "AC", "alagoas": "AL", "amapá": "AP", "amazonas": "AM", "bahia": "BA", "ceará": "CE",
      "distrito federal": "DF", "espírito santo": "ES", "goiás": "GO", "maranhão": "MA", "mato grosso": "MT",
      "mato grosso do sul": "MS", "minas gerais": "MG", "pará": "PA", "paraíba": "PB", "paraná": "PR",
      "pernambuco": "PE", "piauí": "PI", "rio de janeiro": "RJ", "rio grande do norte": "RN",
      "rio grande do sul": "RS", "rondônia": "RO", "roraima": "RR", "santa catarina": "SC", "são paulo": "SP",
      "sergipe": "SE", "tocantins": "TO"}


def _textos_pdf(pdf):
    """Os pedaços de texto "(…) Tj" de todos os streams Flate de um PDF simples, por ordem."""
    out = []
    for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", pdf, re.S):
        try:
            s = zlib.decompress(m.group(1))
        except zlib.error:
            continue
        for t in re.findall(rb"\(((?:\\.|[^\\)])*)\)\s*Tj", s):
            t = re.sub(rb"\\([()\\])", rb"\1", t)
            out.append(t.decode("latin-1").strip())
    return out


def _numero_br(t):
    """'4.115.014,0848 m' → 4115014.0848; '- 0,0080 (…)' → 0.008."""
    m = re.search(r"-?\s*[\d.]*\d,\d+|-?\s*\d+", t)
    if not m:
        raise ValueError(t)
    return float(m.group(0).replace(" ", "").replace(".", "").replace(",", "."))


def _depois(textos, etiqueta, inicio=0):
    for i in range(inicio, len(textos) - 1):
        if textos[i] == etiqueta:
            return textos[i + 1], i + 1
    return None, -1


def ler_descritivo_rbmc(pdf):
    t = _textos_pdf(pdf)
    i0 = next((i for i, s in enumerate(t) if s.startswith("3.1.") and "SIRGAS2000" in s), -1)
    if i0 < 0:
        raise ValueError(idioma.t("descritivo sem coordenadas"))
    try:
        x = _numero_br(_depois(t, "X:", i0)[0])
        y = _numero_br(_depois(t, "Y:", i0)[0])
        z = _numero_br(_depois(t, "Z:", i0)[0])
    except (TypeError, ValueError):
        raise ValueError(idioma.t("descritivo sem coordenadas"))
    lat, lon, h = gnss_coord.ecef_para_geod(x, y, z)
    codigo = (_depois(t, "Ident. da Estação:")[0] or "").strip().upper()
    if not re.fullmatch(r"[A-Z0-9]{4}", codigo):
        raise ValueError(idioma.t("descritivo sem o código da estação"))
    estado = (_depois(t, "Estado:")[0] or "").strip()
    antena, i = _depois(t, "Tipo de Antena")
    antena = re.sub(r"\s*\(.*\)\s*$", "", (antena or "").lstrip("- ").strip())
    alt, _ = _depois(t, "Altura da Antena (m)", max(i, 0))
    try:
        altura = _numero_br(alt) if alt else 0.0
    except ValueError:
        altura = 0.0
    return {"codigo": codigo, "nome": (_depois(t, "Nome da Estação:")[0] or codigo).strip(),
            "cidade": (_depois(t, "Cidade:")[0] or "").strip(), "uf": UF.get(estado.lower(), estado[:2].upper()),
            "x": x, "y": y, "z": z, "lat": lat, "lon": lon, "h": h, "antena": antena, "altura_antena": abs(altura),
            "referencial": "SIRGAS2000", "epoca": 2000.4}


def atualizar_rbmc(abrir_url=urllib.request.urlopen):
    """Descarrega os descritivos da RBMC e grava rbmc.json. Uma estação que falha não estraga as outras."""
    with abrir_url(URL_RELATORIOS, timeout=60) as r:
        listagem = r.read().decode("latin-1", errors="replace")
    codigos = sorted(set(re.findall(r'href="Descritivo_([A-Za-z0-9]{4})\.pdf"', listagem)))
    estacoes, falhas = [], []
    for cod in codigos:
        try:
            with abrir_url(f"{URL_RELATORIOS}Descritivo_{cod}.pdf", timeout=60) as r:
                estacoes.append(ler_descritivo_rbmc(r.read()))
        except Exception:                       # noqa: BLE001 — PDF estragado, sem coordenadas, rede
            falhas.append(cod.upper())
    if estacoes:
        PASTA_DADOS.mkdir(parents=True, exist_ok=True)
        tmp = ARQ_RBMC.with_suffix(".tmp")
        tmp.write_text(json.dumps({"atualizado": date.today().isoformat(), "fonte": URL_RELATORIOS,
                                   "estacoes": estacoes}, ensure_ascii=False, indent=1), "utf-8")
        tmp.replace(ARQ_RBMC)
    return {"ok": bool(estacoes), "n": len(estacoes), "falhas": falhas}


def _ler(arq):
    try:
        return json.loads(arq.read_text("utf-8")).get("estacoes", [])
    except (OSError, ValueError):
        return []


def estacoes(rede=None):
    out = []
    if rede in (None, "RBMC"):
        out += [dict(e, rede="RBMC") for e in _ler(ARQ_RBMC)]
    if rede in (None, "ReNEP"):
        out += [dict(e, rede="ReNEP") for e in _ler(ARQ_RENEP)]
    return out


def proximas(lat, lon, n=5, raio_km=500):
    if lat is None or lon is None:
        return []
    lista = []
    for e in estacoes():
        d = gnss_coord.distancia_km(lat, lon, e["lat"], e["lon"])
        if d <= raio_km:
            lista.append(dict(e, dist_km=round(d, 1)))
    lista.sort(key=lambda e: e["dist_km"])
    return lista[:n]
