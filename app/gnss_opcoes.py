"""gnss_opcoes.py — Opções de processamento de uma sessão GNSS (separador GNSS) e as regras do modo Automático.

Cada sessão guarda `opcoes` (o que o utilizador escolheu; "auto" = o programa decide). Antes de cada cálculo
resolvem-se as opções efetivas: para um vetor dependem do comprimento e da duração, para o PPP só da duração.

Regras do Automático (ensaio de 2026-12-18 com uma base de 5,5 h e três estações RBMC a 48, 53 e 122 km, comparadas
com o PPP: só GPS + ionosfera e troposfera estimadas + fixar dá 1–2 cm em planta, mesmo com 1 h; com Galileo/GLONASS
deste recetor ou com a ionosfera do broadcast, decímetros a metros):
  - constelações: só GPS (os outros sistemas ficam à escolha);
  - vetor curto (< 10 km): ionosfera do broadcast (Klobuchar) e troposfera de Saastamoinen;
  - vetor longo: ionosfera estimada (est-stec) e atraso zenital da troposfera estimado (est-ztd);
  - ambiguidades: fix-and-hold, limiar do ratio 3;
  - máscara: 15° nos vetores e 10° no PPP; intervalo de cálculo: 30 s em sessões de 1 h ou mais, 5 s a partir de
    15 min, senão o dos dados.
Altura da antena: vertical ao ARP (com o ANTEX: centro de fase e PCV do IGS; sem a antena no ANTEX, soma-se o
"centro de fase acima do ARP" que se indicar), vertical ao centro de fase (sem correções de antena) ou inclinada até
à borda (vertical = √(inclinada² − raio²) − altura da borda acima do ARP).
Cortes (gráfico satélites × tempo): `cortes` = [{sat: "G05", inicio, fim}] (inicio/fim null = desde o início/até ao
fim, os dois null = o satélite todo); aplicam-se a uma cópia do RINEX da sessão antes do RTKLIB (gnss_rtklib.juntar_rinex).
"""
import re
import math
from datetime import datetime

import idioma

LIMITE_CURTO_KM = 10.0
SISTEMAS = {"G": 1, "R": 4, "E": 8, "C": 32}
IONOSFERA = ("auto", "brdc", "est-stec", "dual-freq")
TROPOSFERA = ("auto", "saas", "est-ztd")
AMBIGUIDADES = ("auto", "fix-and-hold", "continuous", "instantaneous", "off")
ALTURA_REF = ("arp", "centro", "inclinada")
INTERVALOS = (1, 2, 5, 10, 15, 30, 60)

PADRAO = {"sistemas": "auto", "elmask": "auto", "intervalo": "auto", "inicio": None, "fim": None,
          "ionosfera": "auto", "troposfera": "auto", "ambiguidades": "auto", "ratio": 3.0,
          "altura_ref": "arp", "raio": None, "borda": None, "pco": None, "ignorar_movimento": False, "cortes": [],
          "velocidades": "auto", "vizinhas": True}
VELOCIDADES = ("auto", "VEMOS2022", "VEMOS2009")
MAX_CORTES = 500


class ErroOpcoes(ValueError):
    """Erro com a mensagem para o utilizador (os outros ValueError dão a mensagem geral)."""


def _num(v, minimo=None, maximo=None):
    if v in (None, "", "auto"):
        return None
    v = float(v)
    if not math.isfinite(v) or (minimo is not None and v < minimo) or (maximo is not None and v > maximo):
        raise ValueError
    return v


def normalizar(pedido, atuais=None):
    """Junta `pedido` às opções `atuais` e valida. Erro claro (ValueError) se algum valor não serve."""
    o = dict(PADRAO, **(atuais if isinstance(atuais, dict) else {}))
    p = pedido if isinstance(pedido, dict) else {}
    try:
        if "sistemas" in p:
            s = p["sistemas"]
            if s in (None, "", "auto"):
                o["sistemas"] = "auto"
            else:
                lista = [x for x in SISTEMAS if x in (s if isinstance(s, (list, str)) else [])]
                if not lista:
                    raise ErroOpcoes(idioma.t("Escolha pelo menos uma constelação."))
                o["sistemas"] = lista
        if "elmask" in p:
            v = _num(p["elmask"], 0, 60)
            o["elmask"] = "auto" if v is None else v
        if "intervalo" in p:
            v = _num(p["intervalo"], 0.05, 3600)
            o["intervalo"] = "auto" if v is None else v
        for k in ("inicio", "fim"):
            if k in p:
                v = p[k]
                o[k] = datetime.fromisoformat(str(v)).replace(microsecond=0).isoformat() if v else None
        for k, validos in (("ionosfera", IONOSFERA), ("troposfera", TROPOSFERA), ("ambiguidades", AMBIGUIDADES),
                           ("altura_ref", ALTURA_REF)):
            if k in p:
                if p[k] not in validos:
                    raise ErroOpcoes(idioma.t("Opção inválida: {opcao}.", opcao=k))
                o[k] = p[k]
        if "ratio" in p:
            o["ratio"] = _num(p["ratio"], 1, 100) or 3.0
        for k, maximo in (("raio", 1.0), ("borda", 1.0), ("pco", 0.5)):
            if k in p:
                o[k] = _num(p[k], -maximo, maximo)
        if "ignorar_movimento" in p:
            o["ignorar_movimento"] = bool(p["ignorar_movimento"])
        if "cortes" in p:
            o["cortes"] = _cortes(p["cortes"])
        if "velocidades" in p:
            if p["velocidades"] not in VELOCIDADES:
                raise ValueError
            o["velocidades"] = p["velocidades"]
        if "vizinhas" in p:
            o["vizinhas"] = bool(p["vizinhas"])
    except ErroOpcoes:
        raise
    except (TypeError, ValueError):
        raise ErroOpcoes(idioma.t("Opções de processamento inválidas.")) from None
    if o["inicio"] and o["fim"] and o["inicio"] >= o["fim"]:
        raise ErroOpcoes(idioma.t("O início da janela tem de ser antes do fim."))
    return o


def _cortes(lista):
    if lista in (None, ""):
        return []
    if not isinstance(lista, list) or len(lista) > MAX_CORTES:
        raise ValueError
    out = []
    for c in lista:
        sat = str((c or {}).get("sat") or "").strip().upper()
        if not re.fullmatch(r"[GRECJSI]\d{2}", sat):
            raise ErroOpcoes(idioma.t("Satélite inválido nos cortes: {sat}.", sat=sat or "—"))
        ini, fim = (datetime.fromisoformat(str(c[k])).replace(microsecond=0).isoformat() if c.get(k) else None
                    for k in ("inicio", "fim"))
        if ini and fim and ini >= fim:
            raise ErroOpcoes(idioma.t("Num corte, o início tem de ser antes do fim."))
        out.append({"sat": sat, "inicio": ini, "fim": fim})
    return sorted(out, key=lambda c: (c["sat"], c["inicio"] or ""))


def automatico(o):
    """True se nada foi mudado em relação ao Automático (para a página dizer "Automático")."""
    return all(o.get(k) == v for k, v in PADRAO.items())


def modelo_velocidades(o):
    """O modelo VEMOS para levar a 2000,4 (Brasil): o Automático é o VEMOS2022."""
    v = (o or {}).get("velocidades", "auto")
    return "VEMOS2022" if v in (None, "auto") else v


def navsys(o):
    s = o.get("sistemas")
    return 1 if s in (None, "auto") else sum(SISTEMAS[x] for x in s)


def janela(o, inicio, fim):
    """A janela de cálculo (datetimes) dentro da sessão; erro se não cruza a sessão."""
    a = datetime.fromisoformat(o["inicio"]) if o.get("inicio") else inicio
    b = datetime.fromisoformat(o["fim"]) if o.get("fim") else fim
    a, b = max(a, inicio), min(b, fim)
    if b <= a:
        raise ValueError(idioma.t("A janela escolhida não cruza a sessão."))
    return a, b


def intervalo(o, duracao_s, intervalo_dados=None):
    """Intervalo de cálculo em segundos (None = o dos dados)."""
    if o.get("intervalo") not in (None, "auto"):
        v = float(o["intervalo"])
    elif duracao_s >= 3600:
        v = 30.0
    elif duracao_s >= 900:
        v = 5.0
    else:
        return None
    if intervalo_dados and v <= float(intervalo_dados):
        return None
    return v


def vetor(o, dist_km, duracao_s, intervalo_dados=None):
    """Opções efetivas de um vetor (para o gnss_rtklib.escrever_conf) e a explicação do que o Automático escolheu."""
    curto = dist_km is not None and dist_km < LIMITE_CURTO_KM
    ion = o.get("ionosfera", "auto")
    tro = o.get("troposfera", "auto")
    arm = o.get("ambiguidades", "auto")
    return {"navsys": navsys(o), "elmask": 15.0 if o.get("elmask") in (None, "auto") else float(o["elmask"]),
            "frequencia": "l1+l2",
            "ionoopt": ion if ion != "auto" else ("brdc" if curto else "est-stec"),
            "tropopt": tro if tro != "auto" else ("saas" if curto else "est-ztd"),
            "armode": arm if arm != "auto" else "fix-and-hold", "ratio": float(o.get("ratio") or 3.0),
            "intervalo": intervalo(o, duracao_s, intervalo_dados), "curto": curto, "cortes": list(o.get("cortes") or [])}


def ppp(o, duracao_s, intervalo_dados=None):
    """Opções efetivas do PPP (sempre só GPS: os produtos do IGS são de GPS)."""
    iv = intervalo(o, duracao_s, intervalo_dados) if o.get("intervalo") not in (None, "auto") else 30.0
    return {"elmask": 10.0 if o.get("elmask") in (None, "auto") else float(o["elmask"]), "navsys": 1,
            "frequencia": "l1+l2", "intervalo": iv or 30.0, "cortes": list(o.get("cortes") or [])}


def altura(o, altura_medida, antena, antena_no_antex):
    """(altura vertical a pôr no RTKLIB, antena a usar no ANTEX ou "" para nenhuma, explicação)."""
    h = float(altura_medida or 0.0)
    ref = o.get("altura_ref", "arp")
    if ref == "centro":
        return h, "", idioma.t("altura ao centro de fase (sem correções de antena)")
    if ref == "inclinada":
        r, b = o.get("raio"), o.get("borda") or 0.0
        if not r:
            raise ValueError(idioma.t("Altura inclinada: indique o raio da antena."))
        if h <= abs(r):
            raise ValueError(idioma.t("Altura inclinada menor do que o raio da antena."))
        h = math.sqrt(h * h - r * r) - b
        explic = idioma.t("inclinada reduzida à vertical do ARP")
    else:
        explic = idioma.t("vertical ao ARP")
    if antena_no_antex:
        return h, antena, explic
    if o.get("pco"):
        return h + float(o["pco"]), "", explic + " " + idioma.t("+ centro de fase indicado à mão")
    return h, antena, explic
