"""gnss_base.py — Processar a base do utilizador por triangulação contra as estações RBMC/ReNEP marcadas.

Ordem: validar (redes, descargas, coordenadas, VEMOS) → opções da sessão (gnss_opcoes: janela, constelações, modelos;
no Automático, ionosfera e troposfera estimadas nos vetores de 10 km ou mais) → época t do meio da janela → cada estação RBMC levada de
2000,4 a t com a velocidade do VEMOS → um vetor do RTKLIB por estação → ajuste MMQ → RBMC: o ponto volta a 2000,4 com
a sua velocidade → geodésicas, projeção, σ em E/N/h e o antes × depois. ReNEP (ETRS89; ilhas em ITRF93/PTRA08): sem correção de época.
"""
import math
import tempfile
from datetime import datetime
from pathlib import Path

import numpy as np

import gnss_ajuste
import gnss_coord
import gnss_descargas
import gnss_estacoes
import gnss_opcoes
import gnss_rtklib
import gnss_sugestoes
import gnss_vemos
import idioma

EPOCA_SIRGAS = 2000.4
# precisão mínima de um vetor no ajuste (somada à formal do RTKLIB, que dá milímetros mesmo a 120 km): 5 mm + 0,2 ppm
# em planta e 10 mm + 0,4 ppm em altura. Sem isto o χ² nunca passa e uma estação "puxa mal" com 2 cm de resíduo.
SIGMA_MIN_H = (0.005, 0.2e-6)
SIGMA_MIN_V = (0.010, 0.4e-6)


def cov_realista(cov, xyz, dist_km):
    lat, lon, _ = gnss_coord.ecef_para_geod(*xyz)
    d = (dist_km or 0.0) * 1000
    sh, sv = SIGMA_MIN_H[0] + SIGMA_MIN_H[1] * d, SIGMA_MIN_V[0] + SIGMA_MIN_V[1] * d
    r = gnss_ajuste._rotacao(lat, lon)
    return (np.array(cov, float) + r.T @ np.diag([sh * sh, sh * sh, sv * sv]) @ r).tolist()


def _sigma_enu(cov, lat, lon):
    r = gnss_ajuste._rotacao(lat, lon)
    d = np.diag(r @ np.array(cov, float) @ r.T)
    return [float(math.sqrt(max(v, 0.0))) for v in d]


def _ficheiros_ok(descargas, filtro, nome):
    """nome: o código da estação, ou None para as efemérides."""
    itens = [d for d in descargas if filtro(d)]
    if not itens:
        raise ValueError(idioma.t("Faltam os ficheiros das efemérides: carregue em Descarregar.") if nome is None else
                         idioma.t("Faltam os ficheiros de {nome}: carregue em Descarregar.", nome=nome))
    mal = [d for d in itens if d.get("estado") != "ok" or not d.get("ficheiro") or not Path(d["ficheiro"]).is_file()]
    if mal:
        lista = ", ".join(d.get("nome", "?") for d in mal)
        raise ValueError(idioma.t("Faltam ficheiros das efemérides ({mal}): volte a descarregar.", mal=lista) if nome is None else
                         idioma.t("Faltam ficheiros de {nome} ({mal}): volte a descarregar.", nome=nome, mal=lista))
    return [Path(d["ficheiro"]) for d in itens]


def antes_depois(sessao, epsg, e_, n_, h):
    """"Antes" = posição usada no campo (do utilizador, ou a do cabeçalho projetada em `epsg`); Δ = depois − antes."""
    c = sessao.get("cabecalho") or {}
    antes = None
    a = sessao.get("antes")
    if isinstance(a, dict) and all(isinstance(a.get(k), (int, float)) for k in ("e", "n", "h")):
        antes = {"e": float(a["e"]), "n": float(a["n"]), "h": float(a["h"]), "origem": "utilizador"}
    elif c.get("lat") is not None:
        ea, na = gnss_coord.projetar(c["lat"], c["lon"], epsg)
        antes = {"e": ea, "n": na, "h": c.get("h"), "origem": "cabecalho"}
    delta = None
    if antes and antes.get("h") is not None:
        de, dn, dh = e_ - antes["e"], n_ - antes["n"], h - antes["h"]
        delta = {"e": de, "n": dn, "h": dh, "horizontal": math.hypot(de, dn)}
    return antes, delta


def verificar_movimento(sessao):
    """Erro se a verificação viu a antena a mexer-se e não se escolheu uma janela (nem se mandou ignorar)."""
    v = sessao.get("verificacao") or {}
    o = gnss_opcoes.normalizar({}, sessao.get("opcoes"))
    if v.get("movimento") and not (o.get("inicio") or o.get("fim")) and not o.get("ignorar_movimento"):
        raise ValueError(idioma.t("A antena mexeu-se durante a sessão (ver Verificação): escolha um período parado nas "
                                  "opções de processamento, ou marque \"Calcular mesmo assim\"."))


def processar(sessao, pasta_gnss, epsg_projeto=None):
    c = sessao.get("cabecalho") or {}
    if not c.get("inicio") or not c.get("fim"):
        raise ValueError(idioma.t("A sessão não tem início e fim."))
    verificar_movimento(sessao)
    o = gnss_opcoes.normalizar({}, sessao.get("opcoes"))
    estacoes = sessao.get("estacoes") or []
    if not estacoes:
        raise ValueError(idioma.t("Marque pelo menos uma estação de referência."))
    redes = {e["rede"] for e in estacoes}
    if len(redes) > 1:
        raise ValueError(idioma.t("Não se podem misturar estações RBMC e ReNEP na mesma base (referenciais diferentes)."))
    rede = redes.pop()
    descargas = sessao.get("descargas") or []
    inicio, fim = gnss_opcoes.janela(o, datetime.fromisoformat(c["inicio"]), datetime.fromisoformat(c["fim"]))
    duracao_s = (fim - inicio).total_seconds()
    t = gnss_vemos.epoca_decimal(inicio + (fim - inicio) / 2)
    lista = {e["codigo"]: e for e in gnss_estacoes.estacoes(rede)}
    navs = _ficheiros_ok(descargas, lambda d: d.get("tipo") == "efemerides", None)
    antex_itens = [d for d in descargas if d.get("tipo") == "antex" and d.get("estado") == "ok" and d.get("ficheiro")]
    antex = Path(antex_itens[0]["ficheiro"]) if antex_itens else gnss_descargas.PASTA_CACHE / "antex" / "igs20.atx"
    if not antex.is_file():
        raise ValueError(idioma.t("Falta o ANTEX (igs20.atx): carregue em Descarregar."))
    rover = Path(pasta_gnss) / sessao["ficheiro"]
    if not rover.is_file():
        raise ValueError(idioma.t("Não se encontra o RINEX da sessão ({ficheiro}).", ficheiro=sessao['ficheiro']))

    refs = {lista[e["codigo"]].get("referencial") or "ETRS89" for e in estacoes if e["codigo"] in lista}
    if rede == "ReNEP" and len(refs) > 1:
        raise ValueError(idioma.t("Não se podem misturar estações do continente (ETRS89) e das ilhas (ITRF93/PTRA08) na mesma base."))
    referencial = "SIRGAS2000 (2000,4)" if rede == "RBMC" else (refs.pop() if refs else "ETRS89")
    preparadas = []
    for e in estacoes:
        cod = e["codigo"]
        est = lista.get(cod)
        if est is None or est.get("x") is None:
            raise ValueError(idioma.t("A estação {cod} não tem coordenadas na lista da {rede}.", cod=cod, rede=rede))
        obs = _ficheiros_ok(descargas, lambda d, cod=cod: d.get("tipo") == "estacao" and d.get("codigo") == cod,
                            f"{cod}")
        xyz = (est["x"], est["y"], est["z"])
        vel = None
        if rede == "RBMC":
            try:
                vel = gnss_vemos.velocidade(est["lat"], est["lon"], modelo=gnss_opcoes.modelo_velocidades(o))
            except ValueError as erro:
                raise ValueError(idioma.t("Estação {cod}: {erro}", cod=cod, erro=erro)) from None
            xyz = gnss_vemos.levar(xyz, gnss_vemos.velocidade_ecef(est["lat"], est["lon"], *vel), EPOCA_SIRGAS, t)
        preparadas.append((e, est, obs, xyz, vel))

    altura = sessao.get("altura_antena")
    if altura is None:
        altura = c.get("altura_antena") or 0.0
    antena_ok = gnss_rtklib.antena_no_antex(c.get("antena", ""), antex)
    altura_v, antena_usar, altura_explic = gnss_opcoes.altura(o, altura, c.get("antena", ""), antena_ok)
    vetores, obs_ajuste, avisos, residuos = [], [], [], []
    if o.get("sistemas") not in (None, "auto") and o["sistemas"] != ["G"]:
        avisos.append(idioma.t("Constelações além do GPS: com alguns recetores estragam os vetores longos (decímetros a "
                               "metros). Se os vetores discordarem entre si, experimente só GPS."))
    if duracao_s < 1200:
        avisos.append(idioma.t("Janela de cálculo de {min} min: curta demais para vetores longos (dezenas de km); "
                               "esperar soluções flutuantes e erros de decímetros a metros.", min=round(duracao_s / 60)))
    cobre = gnss_descargas.falta_efemerides(navs, inicio, fim)
    if cobre:
        aviso_nav = (idioma.t("As efemérides transmitidas só cobrem de {a} a {b} (tempo GPS): fora disso não há satélites. Escolha "
                               "uma janela dentro desse período ou use o PPP.",
                               a=cobre[0].strftime("%d/%m %H:%M"), b=cobre[1].strftime("%d/%m %H:%M")))
        avisos.append(aviso_nav)
    for e, est, obs, xyz, vel in preparadas:
        dist = (gnss_coord.distancia_km(c["lat"], c["lon"], est["lat"], est["lon"])
                if c.get("lat") is not None else None)
        ov = gnss_opcoes.vetor(o, dist, duracao_s, c.get("intervalo"))
        with tempfile.TemporaryDirectory(prefix="vertice_gnss_") as tmp:
            r = gnss_rtklib.processar_vetor(rover, obs, navs, xyz, antena_usar, altura_v, antex, inicio, fim,
                                            Path(tmp), ov)
        v = {"codigo": e["codigo"], "rede": rede, "dist_km": dist, "opcoes": ov, "ok": r["ok"], "q": r.get("q"),
             "ratio": r.get("ratio"), "ns": r.get("ns"), "sigma_enu": None, "estacao_xyz": [est["x"], est["y"], est["z"]],
             "estacao_xyz_epoca": [float(a) for a in xyz], "velocidade": list(vel) if vel else None,
             "avisos": r.get("avisos", [])}
        if r["ok"]:
            la, lo, _ = gnss_coord.ecef_para_geod(*r["xyz"])
            v["sigma_enu"] = _sigma_enu(r["cov"], la, lo)
            residuos.append(r.get("residuos"))
            obs_ajuste.append({"codigo": e["codigo"], "xyz": r["xyz"], "cov": cov_realista(r["cov"], r["xyz"], dist)})
        else:
            v["erro"] = r.get("erro")
            avisos.append(f"{e['codigo']}: {r.get('erro')}")
        avisos += [f"{e['codigo']}: {a}" for a in r.get("avisos", []) if f"{e['codigo']}: {a}" not in avisos
                   and "ANTEX" not in a]
        for a in r.get("avisos", []):
            if "ANTEX" in a and a not in avisos:
                avisos.append(a)
        vetores.append(v)
    if not obs_ajuste:
        raise ValueError((aviso_nav + " " if cobre else "") + idioma.t("Nenhum vetor teve solução: ") + "; ".join(f"{v['codigo']}: {v.get('erro')}" for v in vetores))

    aj = gnss_ajuste.ajustar(obs_ajuste)
    if aj.get("nota"):
        avisos.append(aj["nota"])
    for x in aj["residuos"]:
        if x["puxa"] and not aj.get("nota"):
            avisos.append(idioma.t("A estação {codigo} puxa mal (resíduo normalizado acima de 3).", codigo=x["codigo"]))
    xyz = aj["xyz"]
    vel_ponto = None
    if rede == "RBMC":
        la, lo, _ = gnss_coord.ecef_para_geod(*xyz)
        try:
            vel_ponto = gnss_vemos.velocidade(la, lo, modelo=gnss_opcoes.modelo_velocidades(o))
        except ValueError as erro:
            raise ValueError(idioma.t("Ponto calculado: {erro}", erro=erro)) from None
        xyz = gnss_vemos.levar(xyz, gnss_vemos.velocidade_ecef(la, lo, *vel_ponto), t, EPOCA_SIRGAS)
    lat, lon, h = gnss_coord.ecef_para_geod(*xyz)
    epsg = gnss_coord.epsg_saida(lat, lon, rede, epsg_projeto, referencial)
    e_, n_ = gnss_coord.projetar(lat, lon, epsg)

    antes, delta = antes_depois(sessao, epsg, e_, n_, h)
    sugestoes = (gnss_sugestoes.sugerir(residuos, inicio, fim)
                 if gnss_sugestoes.ha_problema(gnss_sugestoes.estado({"vetores": vetores, "ajuste": aj})) else [])

    return {"processada": datetime.now().replace(microsecond=0).isoformat(), "rede": rede,
            "referencial": referencial, "epoca": t,
            "vemos": gnss_opcoes.modelo_velocidades(o) if rede == "RBMC" else None, "velocidade_ponto": list(vel_ponto) if vel_ponto else None,
            "opcoes": dict(max((v["opcoes"] for v in vetores), key=lambda x: not x["curto"])),
            "opcoes_sessao": o, "janela": {"inicio": inicio.isoformat(), "fim": fim.isoformat(), "duracao_s": duracao_s},
            "altura_vertical": altura_v, "altura_explicacao": altura_explic, "antena_no_antex": antena_ok,
            "altura_antena": altura, "antena": c.get("antena", ""),
            "vetores": vetores, "ajuste": aj, "xyz": [float(v) for v in xyz], "lat": lat, "lon": lon, "h": h,
            "sigma_enu": _sigma_enu(aj["cov"], lat, lon), "epsg": epsg, "e": e_, "n": n_, "antes": antes,
            "delta": delta, "avisos": avisos, "sugestoes": sugestoes}
