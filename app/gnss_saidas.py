"""gnss_saidas.py — Separador GNSS, fase 4: os pontos finais (bases, rovers e RTK transladados) e as saídas.

pontos(d, epsg) junta tudo numa lista {nome, e, n, h, sigma [E, N, h] ou None, metodo (código do SIGEF), origem
("base", "rover", "rtk"), solucao, avisos}. Nomes repetidos ganham " (2)", " (3)"...
Métodos do SIGEF: base por triangulação → PG1 (relativo estático); por PPP ou IBGE-PPP → PG9; rover → PG1 (fase) ou
PG8 (DGPS, quando a fase não se confirmou); RTK → PG6.

Cada ponto leva também `altitude` {H, sigma, n, modelo, datum} (geoide.py) ou None.

Saídas:
  - exportar: CSV (com cabeçalho, σ, altitude e ondulação) ou TXT (P E N Z D) em gnss/saidas/, sempre com ponto decimal;
  - no TXT e nos pontos do projeto, o Z é a altura elipsoidal ou, se se escolher (cota "H"), a altitude;
  - enviar_pontos: para os pontos do projeto como uma importação ("csv:GNSS"), que um novo envio substitui (e que se
    remove como as outras importações); os nomes que já existem com outra origem ficam de fora (diz quais);
  - enviar_sigef: os σ (lat = N, lon = E, h) e o método de cada ponto em sigef.json → sigmas_pontos; os vértices
    criados nesses pontos ficam com eles."""
from __future__ import annotations

import math

import geoide
import gnss_coord
import gnss_rover
import gnss_rtk
import idioma
import projeto_dados

FONTE_PONTOS = "csv:GNSS"


def _metodo_base(fonte):
    return "PG1" if fonte in ("triangulacao", "rede", "fixa") else "PG9"


def _altitudes(lista, geo, modelo):
    """Põe `altitude` em cada ponto. geo[i] = (lat, lon) ou (e, n, epsg)."""
    por_epsg = {}
    for i, g in enumerate(geo):
        if len(g) == 3 and g[2]:
            por_epsg.setdefault(g[2], []).append(i)
    for epsg, ids in por_epsg.items():
        for i, ll in zip(ids, gnss_coord.desprojetar_varios([geo[i][:2] for i in ids], epsg)):
            geo[i] = ll
    bons = [i for i, g in enumerate(geo) if len(g) == 2]
    alt = geoide.altitudes([(*geo[i], lista[i]["h"], (lista[i].get("sigma") or [None] * 3)[2]) for i in bons], modelo)
    for p in lista:
        p["altitude"] = None
    for i, a in zip(bons, alt):
        lista[i]["altitude"] = a


def pontos(d, epsg_projeto=None):
    out, nomes, geo = [], {}, []

    def junta(p, *onde):
        geo.append(onde)
        nome = str(p["nome"])
        k = nomes.get(nome, 0) + 1
        nomes[nome] = k
        if k > 1:
            p["nome"] = f"{nome} ({k})"
        out.append(p)

    sess = d.get("sessoes", [])
    por_id = {s.get("id"): s for s in sess}
    for s in sess:
        if s.get("papel") == "rover":
            continue
        cb = gnss_rover.coordenada_base(s)
        if cb:
            junta({"nome": s.get("nome"), "e": cb["e"], "n": cb["n"], "h": cb["h"], "sigma": cb.get("sigma_enu"),
                   "metodo": _metodo_base(cb["fonte"]), "origem": "base", "solucao": cb["fonte"],
                   "avisos": [idioma.t("coordenada escrita à mão: confirme o método de posicionamento no SIGEF")] if cb["fonte"] == "fixa" else []}, cb["lat"], cb["lon"])
    for s in sess:
        if s.get("papel") != "rover":
            continue
        base = por_id.get(s.get("base_id"))
        c = gnss_rover.coordenadas(s, base) if base else None
        if not c:
            continue
        sol = (s.get("rover") or {}).get("solucao") or "fase"
        junta({"nome": s.get("nome"), "e": c["e"], "n": c["n"], "h": c["h"], "sigma": c.get("sigma_enu"),
               "metodo": "PG8" if sol == "dgps" else "PG1", "origem": "rover", "solucao": sol,
               "avisos": list((s.get("rover") or {}).get("avisos") or [])}, c["lat"], c["lon"])
    for lev in d.get("rtk", []):
        for g in gnss_rtk.calcular(lev, sess, epsg_projeto)["grupos"]:
            for p in g["pontos"]:
                av = list(p["avisos"]) + ([] if p["transladado"] else [idioma.t("sem translação")])
                junta({"nome": p["nome"], "e": p["depois"]["e"], "n": p["depois"]["n"], "h": p["depois"]["h"],
                       "sigma": p.get("sigma"), "metodo": p["metodo"], "origem": "rtk", "solucao": p.get("solucao"),
                       "codigo": p.get("codigo"), "avisos": av}, p["depois"]["e"], p["depois"]["n"], g.get("epsg"))
    _altitudes(out, geo, d.get("geoide"))
    return out


def sem_altitude(lista):
    return [str(p["nome"]) for p in lista if not p.get("altitude")]


def _z(p, cota):
    return p["altitude"]["H"] if cota == "H" else p["h"]


def _f(v, casas):
    return "" if v is None or not math.isfinite(v) else f"{v:.{casas}f}"


def texto(lista, formato, cota="h"):
    if formato == "txt":
        return "".join(f"{p['nome']} {_f(p['e'], 3)} {_f(p['n'], 3)} {_f(_z(p, cota), 3)} {p['metodo']}\n" for p in lista)
    linhas = ["Nome,E,N,h,sigma_E,sigma_N,sigma_h,Metodo,Origem,Solucao,Altitude,sigma_Altitude,Ondulacao,Geoide"]
    for p in lista:
        s = p.get("sigma") or [None, None, None]
        a = p.get("altitude") or {}
        linhas.append(",".join([str(p["nome"]).replace(",", " "), _f(p["e"], 3), _f(p["n"], 3), _f(p["h"], 3),
                                _f(s[0], 4), _f(s[1], 4), _f(s[2], 4), p["metodo"], p["origem"], str(p.get("solucao") or ""),
                                _f(a.get("H"), 3), _f(a.get("sigma"), 4), _f(a.get("n"), 3), a.get("modelo", "")]))
    return "\n".join(linhas) + "\n"


def enviar_pontos(pid, lista, cota="h"):
    """Substitui os pontos "csv:GNSS" do projeto por estes. Devolve (código, resposta)."""
    if not lista:
        return 400, {"erro": idioma.t("Não há pontos GNSS para enviar.")}
    d = projeto_dados.ler_pontos(pid)
    antes = [p for p in d["pontos"] if p.get("fonte") != FONTE_PONTOS]
    substituidos = len(d["pontos"]) - len(antes)
    usados = {str(p["num"]) for p in antes}
    novos, repetidos = [], []
    for p in lista:
        num = str(p["nome"])
        if num in usados:
            repetidos.append(num)
            continue
        usados.add(num)
        novos.append({"num": int(num) if num.isdigit() else num, "x": p["e"], "y": p["n"], "z": round(_z(p, cota), 4) if cota == "H" else p["h"],
                      "desc": p.get("codigo") or p["metodo"], "nuvem": "", "origem": "GNSS", "fonte": FONTE_PONTOS,
                      "exportado": False})
    d["pontos"] = antes + novos
    projeto_dados.gravar_pontos(pid, d)
    return 200, {"enviados": len(novos), "substituidos": substituidos, "repetidos": repetidos}


def enviar_sigef(pasta_projeto, lista):
    """Os σ e o método de cada ponto em sigef.json (sigmas_pontos). Devolve (código, resposta)."""
    arq = pasta_projeto / "sigef.json"
    sig = projeto_dados._ler_json(arq, None) if arq.is_file() else {}
    if not isinstance(sig, dict):
        return 400, {"erro": idioma.t("Não consegui ler os dados do SIGEF deste projeto.")}
    sp = sig.get("sigmas_pontos") if isinstance(sig.get("sigmas_pontos"), dict) else {}
    n, sem = 0, []
    for p in lista:
        s = p.get("sigma")
        if not s:
            sem.append(str(p["nome"]))
            continue
        sp[str(p["nome"])] = {"lat": round(s[1], 4), "lon": round(s[0], 4), "h": round(s[2], 4), "metodo": p["metodo"]}
        n += 1
    sig["sigmas_pontos"] = sp
    projeto_dados._gravar_json(arq, sig)
    return 200, {"enviados": n, "sem_sigma": sem}
