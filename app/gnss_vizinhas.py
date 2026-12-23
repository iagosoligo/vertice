"""gnss_vizinhas.py — Correção do PPP pelas estações RBMC vizinhas (só em SIRGAS2000).

Voltar da época da observação a 2000,4 com um modelo de velocidades deixa um desvio de alguns centímetros, igual para
todos os pontos de uma zona e que não passa com mais horas de observação (ver a bancada em docs/FUNCIONALIDADES.md).
Aqui calcula-se o PPP das estações vizinhas com o dia inteiro, do mesmo modo e com o mesmo modelo, e desconta-se ao ponto
a diferença média (oficial − PPP, pesada pelo inverso da distância), só em planta: em altura as diferenças
das estações não são coerentes entre si. O PPP de cada estação e dia fica na cache (em ITRF2020, na época).
"""
import json
import math
import os
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np

import gnss_ajuste
import gnss_coord
import gnss_descargas
import gnss_estacoes
import gnss_referenciais
import gnss_rinex
import gnss_rtklib
import gnss_vemos
import idioma

N_VIZINHAS = 3
RAIO_KM = 500
LIMITE_M = 0.15            # uma estação com mais do que isto (antena trocada, sismo, PPP mau) fica de fora
SIGMA_UMA = 0.015          # incerteza em planta (cada eixo) da correção com uma só estação


def escolher(sessao, lat, lon):
    """As RBMC marcadas na sessão; sem nenhuma, as mais próximas."""
    marcadas = {e["codigo"] for e in sessao.get("estacoes") or [] if e.get("rede") == "RBMC"}
    todas = [dict(e, dist_km=gnss_coord.distancia_km(lat, lon, e["lat"], e["lon"])) for e in gnss_estacoes.estacoes("RBMC")]
    perto = sorted((e for e in todas if e["dist_km"] <= RAIO_KM), key=lambda e: e["dist_km"])
    return ([e for e in perto if e["codigo"] in marcadas] or perto)[:N_VIZINHAS]


def ppp_do_dia(est, dia, navs, sp3s, clks, antex, abrir_url):
    """(xyz ITRF2020, época) do PPP da estação com o dia inteiro. ValueError se não der."""
    produtos = "+".join(sorted(Path(p).name for p in (*sp3s, *clks)))
    chave = gnss_descargas.PASTA_CACHE / "ppp_vizinhas" / f"{est['codigo']}_{dia:%Y%j}.json"
    try:
        g = json.loads(chave.read_text("utf-8"))
        if g["produtos"] == produtos:
            return g["xyz"], g["epoca"]
    except (OSError, ValueError, KeyError):
        pass
    fim = dia + timedelta(hours=24) - timedelta(seconds=30)
    f = gnss_descargas.descarregar(gnss_descargas.ficheiros_estacao("RBMC", est["codigo"], dia, fim, margem_min=0),
                                   abrir_url=abrir_url)[0]
    if f["estado"] != "ok":
        raise ValueError(f["erro"])
    try:
        cab = gnss_rinex.ler_cabecalho(f["ficheiro"])
    except Exception as e:  # noqa: BLE001 — ficheiro estragado: a estação fica de fora
        raise ValueError(str(e)) from None
    with tempfile.TemporaryDirectory(prefix="vertice_viz_") as tmp:
        r = gnss_rtklib.processar_ppp(f["ficheiro"], navs, sp3s, clks, cab.get("antena", ""), cab.get("altura_antena") or 0.0,
                                      antex, dia, fim, tmp)
    if not r["ok"]:
        raise ValueError(r.get("erro") or "")
    xyz, epoca = [float(v) for v in r["xyz"]], gnss_vemos.epoca_decimal(dia + timedelta(hours=12))
    chave.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=chave.parent, suffix=".parcial")
    with os.fdopen(fd, "w", encoding="utf-8") as o:
        json.dump({"produtos": produtos, "xyz": xyz, "epoca": epoca}, o)
    os.replace(tmp, chave)
    return xyz, epoca


def corrigir(sessao, xyz, inicio, fim, modelo, navs, sp3s, clks, antex, abrir_url):
    """xyz (SIRGAS2000 2000,4) corrigido em planta. Devolve {xyz, e, n, sigma_e, sigma_n, estacoes: [...]};
    estacoes traz a diferença oficial − PPP de cada uma (E/N/h, m) ou o erro. Sem nenhuma que sirva: xyz None."""
    lat, lon, _ = gnss_coord.ecef_para_geod(*xyz)
    meio = inicio + (fim - inicio) / 2
    dia = datetime(meio.year, meio.month, meio.day)
    lista = escolher(sessao, lat, lon)

    def uma(est):
        out = {"codigo": est["codigo"], "dist_km": est["dist_km"]}
        try:
            itrf, t = ppp_do_dia(est, dia, navs, sp3s, clks, antex, abrir_url)
            p = gnss_referenciais.para_sirgas2000(itrf, t, modelo=modelo)["xyz"]
        except ValueError as e:
            return dict(out, erro=str(e))
        of = np.array([est["x"], est["y"], est["z"]], float)
        d = gnss_ajuste._rotacao(est["lat"], est["lon"]) @ (of - np.array(p))
        out.update(e=float(d[0]), n=float(d[1]), h=float(d[2]))
        if math.hypot(d[0], d[1]) > LIMITE_M:
            out["erro"] = idioma.t("diferença grande demais para a coordenada oficial")
        return out

    with ThreadPoolExecutor(max_workers=N_VIZINHAS) as ex:
        estacoes = list(ex.map(uma, lista))
    r = {"xyz": None, "estacoes": estacoes}
    ok = [e for e in estacoes if not e.get("erro")]
    if not ok:
        return r
    pesos = np.array([1 / max(e["dist_km"], 10.0) for e in ok])
    pesos /= pesos.sum()
    de, dn = (float(sum(p * e[k] for p, e in zip(pesos, ok))) for k in ("e", "n"))
    # incerteza da correção: a dispersão entre estações, nunca abaixo do que se admite com uma só dividido por √n
    minimo = SIGMA_UMA / math.sqrt(len(ok))
    sig = [max(minimo, math.sqrt(float(sum(p * (e[k] - m) ** 2 for p, e in zip(pesos, ok))))) for k, m in (("e", de), ("n", dn))]
    novo = np.array(xyz, float) + gnss_ajuste._rotacao(lat, lon).T @ np.array([de, dn, 0.0])
    r.update(xyz=[float(v) for v in novo], e=de, n=dn, sigma_e=sig[0], sigma_n=sig[1])
    return r
