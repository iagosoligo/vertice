"""gnss_ppp.py — Separador GNSS (fase 2b): a base por PPP, alternativa à triangulação (gnss_base.py).

Passos: região pela posição do cabeçalho (Brasil → SIRGAS2000 2000,4; Portugal continental → ETRS89; ilhas e resto do
mundo → erro) → descarregar (cache) as órbitas e relógios do IGS (final ou rápido), a navegação e o ANTEX → PPP
estático do RTKLIB (só GPS, flutuante) → ITRF2020 na época → SIRGAS2000 (VEMOS + ITRF2000) ou ETRF2000 → projeção,
σ, antes × depois, a comparação com a triangulação (se houver, no mesmo sistema) e a convergência (diferença de cada
época para a solução final; "convergiu" quando fica abaixo de 10 cm em planta até ao fim). Opções da sessão
(gnss_opcoes): janela, máscara, intervalo e altura da antena; sempre só GPS. Resultado em `sessao.ppp`.
"""
import math
import tempfile
import urllib.request
from datetime import datetime
from pathlib import Path

import gnss_base
import gnss_coord
import gnss_descargas
import gnss_opcoes
import gnss_referenciais
import gnss_rtklib
import gnss_vemos
import gnss_vizinhas
import idioma

ABRIR_URL = urllib.request.urlopen     # os testes trocam-no
HORAS_MINIMAS = 4


def _ok(itens, frase):
    """frase: função que recebe a lista do que falhou e devolve a mensagem (já traduzida)."""
    falta = [i for i in itens if i.get("estado") != "ok"]
    if falta:
        raise ValueError(frase("; ".join(f"{i['nome']} ({i.get('erro', '')})" for i in falta)))
    return [Path(i["ficheiro"]) for i in itens]


def comparar(base, ppp):
    """Triangulação − PPP {e, n, h, horizontal}, se as duas existem no mesmo sistema; senão None."""
    ok = lambda x: isinstance(x, dict) and all(isinstance(x.get(k), (int, float)) for k in ("e", "n", "h"))  # noqa: E731
    if not (ok(base) and ok(ppp)) or base.get("epsg") != ppp.get("epsg"):
        return None
    de, dn, dh = base["e"] - ppp["e"], base["n"] - ppp["n"], base["h"] - ppp["h"]
    return {"e": de, "n": dn, "h": dh, "horizontal": math.hypot(de, dn)}


LIMITE_CONVERGENCIA_M = 0.10


def convergencia(serie, xyz_final, inicio):
    """[[horas desde o início, ΔE, ΔN, Δh]] (≤ 300 pontos) e as horas até ficar abaixo de 10 cm em planta (ou None)."""
    if not serie:
        return [], None
    lat, lon, _ = gnss_coord.ecef_para_geod(*xyz_final)
    la, lo = math.radians(lat), math.radians(lon)
    pts = []
    for t, xyz in serie:
        dx, dy, dz = (a - b for a, b in zip(xyz, xyz_final))
        e = -math.sin(lo) * dx + math.cos(lo) * dy
        n = -math.sin(la) * math.cos(lo) * dx - math.sin(la) * math.sin(lo) * dy + math.cos(la) * dz
        u = math.cos(la) * math.cos(lo) * dx + math.cos(la) * math.sin(lo) * dy + math.sin(la) * dz
        pts.append([(t - inicio).total_seconds() / 3600, e, n, u])
    conv = None
    for p in reversed(pts):
        if math.hypot(p[1], p[2]) > LIMITE_CONVERGENCIA_M:
            break
        conv = p[0]
    passo = max(1, math.ceil(len(pts) / 300))
    return [[round(v, 4) for v in p] for p in pts[::passo]], conv


def processar(sessao, pasta_gnss, epsg_projeto=None, abrir_url=None):
    c = sessao.get("cabecalho") or {}
    if not c.get("inicio") or not c.get("fim"):
        raise ValueError(idioma.t("A sessão não tem início e fim."))
    gnss_base.verificar_movimento(sessao)
    o = gnss_opcoes.normalizar({}, sessao.get("opcoes"))
    if c.get("lat") is None:
        raise ValueError(idioma.t("O RINEX não tem posição aproximada: não se sabe em que referencial pôr o PPP."))
    regiao = gnss_referenciais.regiao(c["lat"], c["lon"])
    if regiao == "Brasil":
        try:
            gnss_vemos.velocidade(c["lat"], c["lon"], modelo=gnss_opcoes.modelo_velocidades(o))
        except ValueError as erro:
            raise ValueError(idioma.t("Sessão: {erro}", erro=erro)) from None
    inicio, fim = gnss_opcoes.janela(o, datetime.fromisoformat(c["inicio"]), datetime.fromisoformat(c["fim"]))
    t = gnss_vemos.epoca_decimal(inicio + (fim - inicio) / 2)
    duracao_h = (fim - inicio).total_seconds() / 3600
    op = gnss_opcoes.ppp(o, duracao_h * 3600, c.get("intervalo"))
    abrir = abrir_url or ABRIR_URL

    precisas = gnss_descargas.descarregar(gnss_descargas.ficheiros_precisas(inicio, fim), abrir_url=abrir)
    falta = [i for i in precisas if i.get("estado") != "ok"]
    if falta:
        dias = sorted({i["cobre"] for i in falta})
        raise ValueError(idioma.t("Os produtos precisos do IGS para {dias} ainda não saíram ou não se descarregaram "
                                  "(o rápido sai no dia seguinte; o final, meses depois).", dias=", ".join(dias))
                         + " " + "; ".join(i["erro"] for i in falta))
    navs = _ok(gnss_descargas.descarregar(gnss_descargas.ficheiros_efemerides(inicio, fim), abrir_url=abrir),
               lambda lista: idioma.t("Não foi possível obter as efemérides transmitidas: {lista}", lista=lista))
    antex = _ok(gnss_descargas.descarregar([gnss_descargas.ficheiro_antex()], abrir_url=abrir),
                lambda lista: idioma.t("Não foi possível obter o ANTEX: {lista}", lista=lista))[0]
    sp3s = [Path(i["ficheiro"]) for i in precisas if i["produto"] == "orbitas"]
    clks = [Path(i["ficheiro"]) for i in precisas if i["produto"] == "relogios"]

    altura = sessao.get("altura_antena")
    if altura is None:
        altura = c.get("altura_antena") or 0.0
    antena_ok = gnss_rtklib.antena_no_antex(c.get("antena", ""), antex)
    altura_v, antena_usar, altura_explic = gnss_opcoes.altura(o, altura, c.get("antena", ""), antena_ok)
    rover = Path(pasta_gnss) / sessao["ficheiro"]
    with tempfile.TemporaryDirectory(prefix="vertice_ppp_") as tmp:
        r = gnss_rtklib.processar_ppp(rover, navs, sp3s, clks, antena_usar, altura_v, antex, inicio, fim, tmp, op)
    if not r["ok"]:
        raise ValueError(r.get("erro") or idioma.t("O RTKLIB não deu solução PPP."))
    xyz_itrf = [float(v) for v in r["xyz"]]
    serie_conv, horas_conv = convergencia(r.get("serie") or [], xyz_itrf, inicio)

    vel, correcao, xyz_sem = None, None, None
    if regiao == "Brasil":
        try:
            tr = gnss_referenciais.para_sirgas2000(xyz_itrf, t, modelo=gnss_opcoes.modelo_velocidades(o))
        except ValueError as erro:
            raise ValueError(idioma.t("Ponto calculado: {erro}", erro=erro)) from None
        xyz, vel, par, rede = tr["xyz"], list(tr["velocidade"]), gnss_referenciais.ITRF2020_ITRF2000, "RBMC"
        referencial = "SIRGAS2000 (2000,4)"
        if o.get("vizinhas"):
            correcao = gnss_vizinhas.corrigir(sessao, xyz, inicio, fim, gnss_opcoes.modelo_velocidades(o), navs, sp3s, clks,
                                              antex, abrir)
            xyz_sem, xyz = xyz, correcao.pop("xyz") or xyz
    else:
        xyz, par, rede = gnss_referenciais.para_etrf2000(xyz_itrf, t), gnss_referenciais.ITRF2020_ETRF2000, "ReNEP"
        referencial = "ETRS89 (ETRF2000)"
    lat, lon, h = gnss_coord.ecef_para_geod(*xyz)
    epsg = gnss_coord.epsg_saida(lat, lon, rede, epsg_projeto, "ETRS89")
    e_, n_ = gnss_coord.projetar(lat, lon, epsg)
    sigma = gnss_base._sigma_enu(r["cov"], lat, lon)
    avisos = list(r["avisos"])
    if correcao and correcao.get("sigma_e") is not None:
        sigma = [math.hypot(sigma[0], correcao["sigma_e"]), math.hypot(sigma[1], correcao["sigma_n"]), sigma[2]]
        la, lo, _ = gnss_coord.ecef_para_geod(*xyz_sem)
        correcao["sem_correcao"] = dict(zip(("e", "n"), gnss_coord.projetar(la, lo, epsg)))
    elif correcao is not None:
        avisos.append(idioma.t("PPP sem a correção pelas estações vizinhas (nenhuma serviu): em SIRGAS2000 pode ter um "
                               "desvio de alguns centímetros em planta, do modelo de velocidades."))
    antes, delta = gnss_base.antes_depois(sessao, epsg, e_, n_, h)

    comparacao = comparar(sessao.get("base"), {"epsg": epsg, "e": e_, "n": n_, "h": h})

    if duracao_h < HORAS_MINIMAS:
        avisos.append(idioma.t("Sessão de {h} h: o PPP do RTKLIB não fixa ambiguidades e precisa de {minimo} h "
                               "ou mais para chegar aos centímetros; com menos, esperar decímetros.",
                               h=idioma.num(duracao_h, 1), minimo=HORAS_MINIMAS))
    if serie_conv and (horas_conv is None or horas_conv > 0.9 * duracao_h):
        avisos.append(idioma.t("O PPP não convergiu: a solução ainda variava mais de 10 cm em planta no fim da sessão."))
    if any(i.get("qualidade") != "final" for i in precisas):
        avisos.append(idioma.t("Produtos rápidos do IGS (o final ainda não saiu): a diferença para o final é de milímetros."))
    if regiao == "Portugal":
        avisos.append(idioma.t("As coordenadas da ReNEP podem diferir alguns centímetros do ETRF2000 (no ensaio da IGP0, 24 h: "
                               "6 cm em E): a triangulação contra a ReNEP e o PPP não têm de coincidir."))

    return {"processada": datetime.now().replace(microsecond=0).isoformat(), "metodo": "PPP", "regiao": regiao,
            "referencial": referencial, "epoca": t, "duracao_h": duracao_h,
            "produtos": [{"nome": i["nome"], "qualidade": i.get("qualidade"), "url": i.get("url")} for i in precisas],
            "opcoes": op, "opcoes_sessao": o,
            "janela": {"inicio": inicio.isoformat(), "fim": fim.isoformat(), "duracao_s": duracao_h * 3600},
            "altura_vertical": altura_v, "altura_explicacao": altura_explic, "antena_no_antex": antena_ok,
            "convergencia": serie_conv, "convergencia_h": horas_conv,
            "antena": c.get("antena", ""), "altura_antena": altura,
            "transformacao": {"nome": par["nome"], "epsg": par["epsg"],
                              "parametros": {k: par[k] for k in ("T", "dT", "R", "dR", "D", "dD", "epoca")}},
            "vemos": gnss_opcoes.modelo_velocidades(o) if regiao == "Brasil" else None, "velocidade_ponto": vel,
            "xyz_itrf2020": xyz_itrf, "xyz": [float(v) for v in xyz], "lat": lat, "lon": lon, "h": h,
            "sigma_enu": sigma, "correcao": correcao, "q": r["q"], "ns": r["ns"],
            "epsg": epsg, "e": e_, "n": n_, "antes": antes, "delta": delta, "comparacao": comparacao, "avisos": avisos}
