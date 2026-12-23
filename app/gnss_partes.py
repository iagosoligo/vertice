"""gnss_partes.py — Controlo por partes: a mesma sessão calculada em 2 ou 3 pedaços iguais, com as opções do resultado
que já existe (triangulação ou PPP), e a diferença de cada pedaço para a solução da sessão inteira.

Mede a repetibilidade: o que muda com os satélites, a atmosfera e as ambiguidades ao longo da sessão. NÃO vê o que é
comum a todos os pedaços (altura da antena mal medida, coordenadas das estações, multicaminho que se mantém).
Os pedaços são mais curtos do que a sessão, por isso cada um é pior do que o resultado inteiro.
"""
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

import gnss_base
import gnss_opcoes
import gnss_ppp
import idioma

# duração mínima de cada pedaço (s): na triangulação, menos do que isto não fixa vetores longos; no PPP não converge
MINIMO = {"base": 1200, "ppp": 3600}


def dividir(inicio, fim, minimo_s):
    """[(início, fim)] em 3 pedaços iguais, ou 2 se 3 ficarem abaixo do mínimo; [] se nem 2 cabem."""
    total = (fim - inicio).total_seconds()
    for n in (3, 2):
        if total / n >= minimo_s:
            cortes = [inicio + timedelta(seconds=round(total * k / n)) for k in range(n + 1)]
            return list(zip(cortes, cortes[1:]))
    return []


def _sessao_do_resultado(sessao, r, metodo):
    """A sessão tal como estava quando se calculou o resultado r (opções, altura e estações podem ter mudado depois)."""
    s = dict(sessao, base=None, ppp=None, verificacao=None, altura_antena=r.get("altura_antena"))
    if metodo == "base":
        s["estacoes"] = [{"rede": v["rede"], "codigo": v["codigo"]} for v in r["vetores"] if v.get("ok")]
    return s


def calcular(sessao, pasta_gnss, metodo, epsg_projeto=None):
    r = sessao.get(metodo)
    if metodo not in MINIMO or not isinstance(r, dict) or not r.get("janela"):
        raise ValueError(idioma.t("Calcule primeiro a sessão inteira."))
    inicio, fim = (datetime.fromisoformat(r["janela"][k]) for k in ("inicio", "fim"))
    pedacos = dividir(inicio, fim, MINIMO[metodo])
    if not pedacos:
        raise ValueError(idioma.t("Sessão curta demais para o controlo por partes: são precisos {min} min.",
                                  min=round(2 * MINIMO[metodo] / 60)))
    s = _sessao_do_resultado(sessao, r, metodo)
    processar = gnss_base.processar if metodo == "base" else gnss_ppp.processar

    def um(p):
        o = dict(gnss_opcoes.normalizar({}, r.get("opcoes_sessao")), inicio=p[0].isoformat(), fim=p[1].isoformat())
        out = {"inicio": p[0].isoformat(), "fim": p[1].isoformat()}
        try:
            x = processar(dict(s, opcoes=o), pasta_gnss, r.get("epsg") or epsg_projeto)
        except ValueError as e:
            return dict(out, erro=str(e))
        if x["epsg"] != r["epsg"]:
            return dict(out, erro=idioma.t("O sistema de saída não é o do resultado."))
        out.update(e=x["e"] - r["e"], n=x["n"] - r["n"], h=x["h"] - r["h"])
        out["horizontal"] = math.hypot(out["e"], out["n"])
        if metodo == "base":
            out["fixos"] = sum(1 for v in x["vetores"] if v.get("q") == 1)
            out["vetores"] = len(x["vetores"])
        else:
            out["convergencia_h"] = x.get("convergencia_h")
        return out

    with ThreadPoolExecutor(max_workers=len(pedacos)) as ex:
        partes = list(ex.map(um, pedacos))
    return dict(resumir(partes), calculado=datetime.now().replace(microsecond=0).isoformat())


def resumir(partes):
    """Maior afastamento entre dois pedaços, em planta e em altura (None com menos de dois pedaços com solução)."""
    ok = [p for p in partes if not p.get("erro")]
    pares = [(a, b) for i, a in enumerate(ok) for b in ok[i + 1:]]
    return {"partes": partes,
            "planta": max((math.hypot(a["e"] - b["e"], a["n"] - b["n"]) for a, b in pares), default=None),
            "altura": max((abs(a["h"] - b["h"]) for a, b in pares), default=None)}
