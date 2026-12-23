"""gnss_rover.py — Separador GNSS (fase 3): pontos levantados com o rover (estáticos/rápido-estáticos) contra a base
do utilizador já processada.

Cada sessão tem um papel: "base" (por omissão) ou "rover" (com `base_id`, a sessão da base). Um rover calcula-se
com um vetor do RTKLIB (gnss_rtklib.processar_vetor) com a base fixa: os RINEX da base e do rover cortados à janela
comum, as efemérides descarregadas para a base, a antena e a altura de cada um (gnss_opcoes.altura). Guarda-se o
vetor (ΔX, ΔY, ΔZ e a covariância) em `sessao.rover`; a coordenada do ponto é sempre base + vetor, com a coordenada
da base escolhida na sessão da base (`coord_rovers`: "auto", "triangulacao", "ppp" ou "ibge"). Mudar essa escolha (ou
escrever o IBGE-PPP mais tarde) muda logo os pontos, sem voltar a processar.
Coordenada conhecida ("fixa"): escrita pelo utilizador na base; não precisa de triangulação nem de PPP.
Automático "auto": a conhecida, se houver; senão o IBGE-PPP se estiver escrito, senão a triangulação, senão o PPP do Vértice.
A verificação de um rover não o impede de calcular (as ocupações são curtas e, debaixo de árvores, o ruído da
posição simples parece movimento): fica um aviso. A proteção é a comparação da fase com o código diferencial (DGPS):
se não batem, o ponto fica com o DGPS, marcado como tal.
"""
import math
import tempfile
from datetime import datetime
from pathlib import Path

import numpy as np

import gnss_ajuste
import gnss_base
import gnss_coord
import gnss_descargas
import gnss_opcoes
import gnss_rtklib
import idioma

FONTES = ("auto", "triangulacao", "ppp", "ibge", "rede", "fixa")
# a solução de fase tem de bater com a do código diferencial (DGPS, mediana): senão as ambiguidades fixaram mal ou os
# saltos de ciclo estragaram a fase (rover debaixo de árvores). Ensaio de 2026-12-18: 11 pontos com o sinal 12 dB
# abaixo do da base davam "fixas" com ratio 3–14 a dezenas de metros do DGPS.
LIMITE_DGPS_H = 3.0
LIMITE_DGPS_V = 6.0
SNR_QUEDA_DB = 6.0
DIST_MAX_KM = 50.0          # para sugerir uma base ao importar
MIN_COMUM_S = 60            # janela comum mínima entre o rover e a base


def _tempos(s):
    c = s.get("cabecalho") or {}
    if not c.get("inicio") or not c.get("fim"):
        return None
    return datetime.fromisoformat(c["inicio"]), datetime.fromisoformat(c["fim"])


def sugerir_base(cab, sessoes):
    """id da sessão (papel base) cuja janela contém a do ficheiro novo, a menos de 50 km e pelo menos duas vezes
    mais longa; a mais próxima se houver várias. None se nenhuma serve (o ficheiro fica como base)."""
    if not cab.get("inicio") or not cab.get("fim"):
        return None
    a, b = datetime.fromisoformat(cab["inicio"]), datetime.fromisoformat(cab["fim"])
    melhor = None
    for s in sessoes:
        if s.get("papel") == "rover":
            continue
        t = _tempos(s)
        c = s.get("cabecalho") or {}
        if not t or not (t[0] <= a and b <= t[1]) or (t[1] - t[0]) < 2 * (b - a):
            continue
        d = (gnss_coord.distancia_km(cab["lat"], cab["lon"], c["lat"], c["lon"])
             if cab.get("lat") is not None and c.get("lat") is not None else None)
        if d is not None and d > DIST_MAX_KM:
            continue
        if melhor is None or (d or 0) < melhor[0]:
            melhor = (d or 0, s["id"])
    return melhor[1] if melhor else None


def _ok(x):
    return isinstance(x, dict) and all(isinstance(x.get(k), (int, float)) for k in ("e", "n", "h"))


def sistema(base, epsg_projeto=None):
    """(EPSG, referencial) em que saem, e se escrevem, as coordenadas da base; (None, None) sem posição aproximada."""
    import gnss_estacoes
    r, c = base.get("base") or base.get("ppp") or {}, base.get("cabecalho") or {}
    if r.get("epsg"):
        return r["epsg"], r.get("referencial")
    perto = gnss_estacoes.proximas(c.get("lat"), c.get("lon"), n=1, raio_km=1500)
    if not perto:
        return None, None
    ref = "SIRGAS2000 (2000,4)" if perto[0]["rede"] == "RBMC" else perto[0].get("referencial") or "ETRS89"
    return gnss_coord.epsg_saida(c["lat"], c["lon"], perto[0]["rede"], epsg_projeto, ref), ref


def fixa(base, e, n, z, cota="h", nota="", epsg_projeto=None, modelo=None):
    """A coordenada conhecida da base, para `base["fixa"]`: (E, N) no sistema de saída da base e z = h elipsoidal ou,
    com cota "H", a altitude (passa a h com a ondulação do geoide)."""
    import geoide
    epsg, ref = sistema(base, epsg_projeto)
    if not epsg:
        raise ValueError(idioma.t("O RINEX não tem posição aproximada, por isso não se sabe em que sistema está a coordenada."))
    lat, lon = gnss_coord.desprojetar(e, n, epsg)
    if not (math.isfinite(lat) and math.isfinite(lon) and abs(lat) <= 90 and abs(lon) <= 180):
        raise ValueError(idioma.t("Coordenada conhecida inválida: confira E e N (EPSG {epsg}).", epsg=epsg))
    h, geo = z, None
    if cota == "H":
        o = geoide.ondulacoes([lat], [lon], modelo)[0]
        if o is None:
            raise ValueError(idioma.t("Sem modelo de geoide para este sítio: escreva a altura elipsoidal h."))
        h, geo = z + o["n"], {"n": float(o["n"]), "modelo": o["modelo"], "datum": o["datum"]}
    return {"e": e, "n": n, "h": float(h), "z": z, "cota": cota, "geoide": geo, "nota": nota, "epsg": epsg, "referencial": ref,
            "lat": lat, "lon": lon, "xyz": [float(v) for v in gnss_coord.geod_para_ecef(lat, lon, h)]}


def conferir_fixa(base):
    """Diferença entre a coordenada conhecida e a melhor que houver para conferir: {contra: "triangulacao"|"ppp"|"cabecalho",
    e, n, h, planta} (m) ou None."""
    f, c = base.get("fixa"), base.get("cabecalho") or {}
    if not _ok(f):
        return None
    for nome, k in (("triangulacao", "base"), ("ppp", "ppp")):
        x = base.get(k)
        if _ok(x) and x.get("epsg") == f["epsg"]:
            break
    else:
        if c.get("lat") is None or c.get("h") is None:
            return None
        nome, (e, n) = "cabecalho", gnss_coord.projetar(c["lat"], c["lon"], f["epsg"])
        x = {"e": e, "n": n, "h": c["h"]}
    d = {k: f[k] - x[k] for k in ("e", "n", "h")}
    return dict(d, contra=nome, planta=math.hypot(d["e"], d["n"]))


def rede_valida(base):
    """A coordenada da rede (gnss_rede) da base, se a triangulação de onde veio ainda é a mesma; senão None."""
    r, b = base.get("rede"), base.get("base")
    return r if _ok(r) and _ok(b) and not r.get("caduca") and r.get("processada_base") == b.get("processada") else None


def coordenada_base(base):
    """A coordenada da base usada pelos rovers: {fonte, referencial, epsg, xyz, lat, lon, h, e, n, sigma_enu} ou None."""
    escolha = base.get("coord_rovers") or "auto"
    b, q, ib = base.get("base"), base.get("ppp"), base.get("ibge")
    ref = q or b
    ordem = {"auto": ("fixa", "ibge", "triangulacao", "ppp"), "fixa": ("fixa",), "triangulacao": ("triangulacao",), "ppp": ("ppp",),
             "ibge": ("ibge",), "rede": ("rede", "triangulacao")}.get(escolha, ("ibge", "triangulacao", "ppp"))
    for f in ordem:
        if f == "triangulacao" and _ok(b):
            x = b
        elif f == "ppp" and _ok(q):
            x = q
        elif f == "fixa" and _ok(base.get("fixa")):
            x = base["fixa"]
        elif f == "rede" and rede_valida(base):
            x = base["rede"]
        elif f == "ibge" and _ok(ib) and ref and ref.get("epsg"):
            lat, lon = gnss_coord.desprojetar(ib["e"], ib["n"], ref["epsg"])
            return {"fonte": "ibge", "escolha": escolha, "referencial": ref.get("referencial"), "epsg": ref["epsg"],
                    "xyz": list(gnss_coord.geod_para_ecef(lat, lon, ib["h"])), "lat": lat, "lon": lon, "h": ib["h"],
                    "e": ib["e"], "n": ib["n"], "sigma_enu": None}
        else:
            continue
        return {"fonte": f, "escolha": escolha, "referencial": x.get("referencial"), "epsg": x.get("epsg"),
                "xyz": [float(v) for v in x["xyz"]], "lat": x["lat"], "lon": x["lon"], "h": x["h"], "e": x["e"],
                "n": x["n"], "sigma_enu": x.get("sigma_enu")}
    return None


def coordenadas(rover, base):
    """O ponto do rover = base escolhida + vetor: {xyz, lat, lon, h, e, n, epsg, referencial, fonte, sigma_enu,
    sigma_vetor_enu, sigma_base_enu} ou None (sem vetor, ou sem coordenada da base)."""
    r = rover.get("rover")
    if not isinstance(r, dict) or not r.get("dxyz") or not base:
        return None
    cb = coordenada_base(base)
    if cb is None:
        return None
    xyz = [cb["xyz"][k] + r["dxyz"][k] for k in range(3)]
    lat, lon, h = gnss_coord.ecef_para_geod(*xyz)
    e_, n_ = gnss_coord.projetar(lat, lon, cb["epsg"])
    sv = gnss_base._sigma_enu(r["cov"], lat, lon)
    sb = cb.get("sigma_enu")
    s = [math.hypot(a, b) for a, b in zip(sv, sb)] if sb else sv
    return {"xyz": xyz, "lat": lat, "lon": lon, "h": h, "e": e_, "n": n_, "epsg": cb["epsg"],
            "referencial": cb["referencial"], "fonte": cb["fonte"], "escolha": cb["escolha"],
            "sigma_enu": s, "sigma_vetor_enu": sv, "sigma_base_enu": sb}


def _efemerides(base):
    itens = [d for d in base.get("descargas") or [] if d.get("tipo") == "efemerides"]
    ok = [Path(d["ficheiro"]) for d in itens if d.get("estado") == "ok" and d.get("ficheiro") and Path(d["ficheiro"]).is_file()]
    if not itens or len(ok) != len(itens):
        raise ValueError(idioma.t("Faltam as efemérides da base: carregue em Descarregar na sessão da base."))
    return ok


def processar(rover, base, pasta_gnss):
    """O vetor base → rover. Devolve o que vai para `rover["rover"]`."""
    if not base or base.get("papel") == "rover":
        raise ValueError(idioma.t("Escolha a sessão da base deste rover."))
    if coordenada_base(base) is None:
        raise ValueError(idioma.t("A base {nome} ainda não tem coordenada (processe-a por triangulação ou PPP, ou "
                                  "escreva o IBGE-PPP).", nome=base.get("nome")))
    tr, tb = _tempos(rover), _tempos(base)
    if not tr or not tb:
        raise ValueError(idioma.t("A sessão não tem início e fim."))
    o = gnss_opcoes.normalizar({}, rover.get("opcoes"))
    inicio, fim = gnss_opcoes.janela(o, *tr)
    inicio, fim = max(inicio, tb[0]), min(fim, tb[1])
    duracao_s = (fim - inicio).total_seconds()
    if duracao_s < MIN_COMUM_S:
        raise ValueError(idioma.t("O rover e a base {nome} não estiveram a gravar ao mesmo tempo.", nome=base.get("nome")))
    navs = _efemerides(base)
    antex_itens = [d for d in base.get("descargas") or [] if d.get("tipo") == "antex" and d.get("estado") == "ok"
                   and d.get("ficheiro")]
    antex = Path(antex_itens[0]["ficheiro"]) if antex_itens else gnss_descargas.PASTA_CACHE / "antex" / "igs20.atx"
    if not antex.is_file():
        raise ValueError(idioma.t("Falta o ANTEX (igs20.atx): carregue em Descarregar."))
    f_rover, f_base = Path(pasta_gnss) / rover["ficheiro"], Path(pasta_gnss) / base["ficheiro"]
    for s, f in ((rover, f_rover), (base, f_base)):
        if not f.is_file():
            raise ValueError(idioma.t("Não se encontra o RINEX da sessão ({ficheiro}).", ficheiro=s["ficheiro"]))

    cr, cbc = rover.get("cabecalho") or {}, base.get("cabecalho") or {}
    alt_r = rover.get("altura_antena") if rover.get("altura_antena") is not None else (cr.get("altura_antena") or 0.0)
    alt_b = base.get("altura_antena") if base.get("altura_antena") is not None else (cbc.get("altura_antena") or 0.0)
    ob = gnss_opcoes.normalizar({}, base.get("opcoes"))
    hr, ant_r, explic_r = gnss_opcoes.altura(o, alt_r, cr.get("antena", ""),
                                             gnss_rtklib.antena_no_antex(cr.get("antena", ""), antex))
    hb, ant_b, explic_b = gnss_opcoes.altura(ob, alt_b, cbc.get("antena", ""),
                                             gnss_rtklib.antena_no_antex(cbc.get("antena", ""), antex))
    cb = coordenada_base(base)
    dist = (gnss_coord.distancia_km(cr["lat"], cr["lon"], cb["lat"], cb["lon"]) if cr.get("lat") is not None else None)
    ov = gnss_opcoes.vetor(o, dist, duracao_s, cr.get("intervalo"))
    with tempfile.TemporaryDirectory(prefix="vertice_rover_") as tmp:
        r = gnss_rtklib.processar_vetor(f_rover, [f_base], navs, cb["xyz"], ant_r, hr, antex, inicio, fim, Path(tmp),
                                        dict(ov, antena_base=ant_b, altura_base=hb, cortes_base=ob.get("cortes") or []),
                                        diagnostico=True)
    if not r["ok"]:
        raise ValueError(idioma.t("O vetor da base para o rover não teve solução: {erro}", erro=r.get("erro")))
    avisos = list(r.get("avisos", []))
    v = rover.get("verificacao") or {}
    if v.get("movimento") and not (o.get("inicio") or o.get("fim")):     # aviso, não bloqueia (ver o cabeçalho)
        avisos.append(idioma.t("A verificação viu movimento na sessão (com sinal fraco pode ser só ruído): se o "
                               "ponto andou, escolha o período parado nas opções."))
    snr = r.get("snr") or {}
    if snr.get("rover") and snr.get("base") and snr["rover"] < snr["base"] - SNR_QUEDA_DB:
        avisos.append(idioma.t("Sinal fraco no rover ({r} dB-Hz contra {b} na base): obstruções (árvores, edifícios) que "
                               "trazem saltos de ciclo e soluções pouco fiáveis.", r=round(snr["rover"]), b=round(snr["base"])))
    fase = {"dxyz": [r["xyz"][k] - cb["xyz"][k] for k in range(3)], "q": r["q"], "ratio": r.get("ratio")}
    dg = r.get("dgps")
    dif = None
    if dg:
        lat, lon, _ = gnss_coord.ecef_para_geod(*r["xyz"])
        rr = gnss_ajuste._rotacao(lat, lon)
        d = rr @ [r["xyz"][k] - dg["xyz"][k] for k in range(3)]
        dif = {"h": float(math.hypot(d[0], d[1])), "v": float(d[2])}
    solucao = "fase"
    if dif and (dif["h"] > LIMITE_DGPS_H or abs(dif["v"]) > LIMITE_DGPS_V):
        solucao = "dgps"
        avisos.insert(0, idioma.t("A solução de fase não bate com a do código diferencial ({h} m em planta, {v} m em "
                                  "altura): ambiguidades mal fixadas ou fase estragada. O ponto fica com a solução por "
                                  "código (DGPS), de precisão métrica.", h=round(dif["h"], 1), v=round(dif["v"], 1)))
        dxyz = [dg["xyz"][k] - cb["xyz"][k] for k in range(3)]
        la, lo, _ = gnss_coord.ecef_para_geod(*dg["xyz"])
        rr = gnss_ajuste._rotacao(la, lo)
        de, dn, du = dg["disp_enu"]
        cov = (rr.T @ np.diag([de * de, dn * dn, du * du]) @ rr).tolist()
        q = 4
    else:
        dxyz = fase["dxyz"]
        cov = gnss_base.cov_realista(r["cov"], r["xyz"], math.sqrt(sum(v * v for v in dxyz)) / 1000)
        q = r["q"]
    comp = math.sqrt(sum(v * v for v in dxyz))
    if duracao_s < 300:
        avisos.append(idioma.t("Ocupação de {min} min: curta; confirme que a solução é fixa.", min=round(duracao_s / 60, 1)))
    return {"processada": datetime.now().replace(microsecond=0).isoformat(), "base_id": base["id"],
            "base_nome": base.get("nome"), "base_fonte_calculo": cb["fonte"], "solucao": solucao, "fase": fase,
            "dgps": dg, "dif_dgps": dif, "snr": snr,
            "dxyz": dxyz, "cov": cov, "cov_rtklib": r["cov"], "comprimento_m": comp, "q": q, "ratio": r.get("ratio"),
            "ns": r.get("ns"), "opcoes": ov, "opcoes_sessao": o,
            "janela": {"inicio": inicio.isoformat(), "fim": fim.isoformat(), "duracao_s": duracao_s},
            "altura_antena": alt_r, "altura_vertical": hr, "altura_explicacao": explic_r, "antena": cr.get("antena", ""),
            "altura_base": hb, "altura_base_explicacao": explic_b, "antena_base": cbc.get("antena", ""),
            "avisos": avisos}

