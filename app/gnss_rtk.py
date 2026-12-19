"""gnss_rtk.py — Separador GNSS, fase 4: translação dos pontos RTK pela base corrigida.

Um levantamento RTK (CSV da coletora) mede os pontos a partir de uma base com uma coordenada aproximada (a do campo).
Depois de a base ser processada no Vértice, desloca-se cada ponto pelo mesmo Δ = base corrigida − base do RTK (E, N
e h). Em planta é rigoroso à escala de uma obra; em altura o Δ vale para a altura elipsoidal (a das coletoras e a do
Vértice).

CSV aceites:
  - o da coletora (cabeçalho com Nome, Latitude/Longitude/Altitude ou Norte/Este/Elevação, Solução, HRMS/VRMS e a base
    de cada ponto: Base ID, Base Latitude/Longitude/Altitude, Base North/East/Height); a base usada é a do marco
    ("Base Height"; a "Base Altitude" é a do ARP);
  - um CSV simples sem cabeçalho: nome, N, E, h (ou nome, lat, lon, h em graus/GMS), sem base: escreve-se à mão.

Os pontos agrupam-se pela base do RTK; cada grupo liga-se sozinho à base processada a menos de 50 m (também a uma
base processada depois de importar o RTK), ou à mão (ligacao "manual"; base_id null = sem translação).
Um grupo sem base ligada (p. ex. medido a partir de uma estação da rede a 47 km) fica como veio, sem translação.

No gnss.json: d["rtk"] = [{id, nome, importado, grupos: [{base_rtk: {id, lat, lon, h, h_arp, e, n}, base_id,
ligacao: "auto"|"manual", pontos: [{nome, codigo, lat, lon, h, e, n, solucao, hrms, vrms, data, hora, altura}]}]}].
O Δ e os pontos corrigidos calculam-se na hora (calcular), por isso acompanham a coordenada escolhida na base."""
from __future__ import annotations

import csv
import io
import math
import re
import unicodedata
from datetime import datetime
from pathlib import Path

import gnss_coord
import gnss_rover
import idioma

DIST_LIGAR_M = 50.0
SOLUCOES = {"fixo": "fixo", "fixed": "fixo", "fix": "fixo", "fija": "fixo", "flutuar": "flutuante",
            "flutuante": "flutuante", "float": "flutuante", "flotante": "flutuante", "dgps": "dgps",
            "diferencial": "dgps", "autonomo": "autonomo", "single": "autonomo", "autonomous": "autonomo",
            "simples": "autonomo"}

COLUNAS = {  # nome normalizado da coluna -> campo
    "nome": ("nome", "name", "ponto", "point", "pt", "p", "id ponto"),
    "codigo": ("codigo", "code", "descricao", "desc", "description"),
    "lat": ("latitude", "lat"), "lon": ("longitude", "lon", "long"),
    "alt": ("altitude", "altitude elipsoidal", "ellipsoid height"),
    "n": ("norte", "northing", "north", "n"), "e": ("este", "easting", "east", "e"),
    "h": ("elevacao", "elevation", "cota", "h", "z"),
    "solucao": ("solucao", "solution", "status", "estado"),
    "hrms": ("hrms",), "vrms": ("vrms",),
    "data": ("data local", "data", "date"), "hora": ("hora local", "hora", "time"),
    "altura": ("altura antena", "antenna height", "altura da antena"),
    "base_id": ("base id",), "base_lat": ("base latitude",), "base_lon": ("base longitude",),
    "base_alt": ("base altitude",), "base_n": ("base north", "base norte"), "base_e": ("base east", "base este"),
    "base_h": ("base height", "base elevacao"),
}


def _norm(t):
    t = unicodedata.normalize("NFKD", str(t)).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"\s+", " ", t.strip().lower().strip(".")).strip()


def _texto(dados: bytes):
    for enc in ("utf-8-sig", "cp1252"):
        try:
            return dados.decode(enc)
        except UnicodeDecodeError:
            continue
    return dados.decode("latin-1")


def angulo(t):
    """Graus decimais de '-22°26'57.1055"', '22 26 57.1 S', '-22.449' ou None."""
    s = str(t or "").strip()
    if not s:
        return None
    neg = s.startswith("-") or s[-1:].upper() in ("S", "W", "O")
    nums = re.findall(r"\d+(?:[.,]\d+)?", s)
    if not nums:
        return None
    v = [float(x.replace(",", ".")) for x in nums[:3]]
    g = v[0] + (v[1] / 60 if len(v) > 1 else 0) + (v[2] / 3600 if len(v) > 2 else 0)
    if len(v) == 1 and ("°" not in s and "º" not in s):
        try:
            g = abs(float(s.replace(",", ".").rstrip("NSEWOnsewo ")))
        except ValueError:
            return None
    return -g if neg else g


def _num(t, sep):
    s = str(t or "").strip()
    if sep == ";":
        s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def _e_angulo(t):
    return bool(re.search(r"[°º'\"]", str(t))) or bool(re.fullmatch(r"-?\d{1,3}\.\d{4,}", str(t).strip()))


def ler_csv(dados: bytes):
    """Pontos de um CSV de RTK: (pontos, avisos). Cada ponto: {nome, codigo, lat, lon, h, e, n, solucao, hrms, vrms,
    data, hora, altura, base: {id, lat, lon, h, h_arp, e, n} ou None}."""
    texto = _texto(dados)
    linhas = [l for l in texto.splitlines() if l.strip()]
    if not linhas:
        return [], [idioma.t("O ficheiro está vazio.")]
    sep = ";" if linhas[0].count(";") > linhas[0].count(",") else ("\t" if "\t" in linhas[0] else ",")
    filas = list(csv.reader(io.StringIO("\n".join(linhas)), delimiter=sep))
    cab = [_norm(c) for c in filas[0]]
    tem_cab = any(c in v for v in COLUNAS.values() for c in cab) and _num(filas[0][1] if len(filas[0]) > 1 else "", sep) is None \
        and not _e_angulo(filas[0][1] if len(filas[0]) > 1 else "")
    pontos, avisos = [], []
    if tem_cab:
        idx = {}
        for campo, nomes in COLUNAS.items():
            for nome in nomes:                         # a primeira coluna com esse nome exato
                if nome in cab:
                    idx[campo] = cab.index(nome)
                    break
        if "nome" not in idx or not (("lat" in idx and "lon" in idx) or ("n" in idx and "e" in idx)):
            return [], [idioma.t("Não encontrei as colunas do nome e das coordenadas (Latitude/Longitude ou Norte/Este).")]
        g = lambda f, c: f[idx[c]].strip() if c in idx and idx[c] < len(f) else ""  # noqa: E731
        for f in filas[1:]:
            nome = g(f, "nome")
            if not nome:
                continue
            p = {"nome": nome, "codigo": g(f, "codigo"), "lat": angulo(g(f, "lat")), "lon": angulo(g(f, "lon")),
                 "h": _num(g(f, "alt"), sep) if "alt" in idx else _num(g(f, "h"), sep),
                 "e": _num(g(f, "e"), sep), "n": _num(g(f, "n"), sep),
                 "solucao": SOLUCOES.get(_norm(g(f, "solucao")), _norm(g(f, "solucao")) or None),
                 "hrms": _num(g(f, "hrms"), sep), "vrms": _num(g(f, "vrms"), sep), "data": g(f, "data") or None,
                 "hora": g(f, "hora") or None, "altura": _num(g(f, "altura"), sep), "base": None}
            if p["h"] is None:
                p["h"] = _num(g(f, "h"), sep)
            if p["h"] is None or (p["lat"] is None and p["e"] is None):
                avisos.append(idioma.t("Ponto {nome} sem coordenadas: ficou de fora.", nome=nome))
                continue
            bl, bo = angulo(g(f, "base_lat")), angulo(g(f, "base_lon"))
            bh, ba = _num(g(f, "base_h"), sep), _num(g(f, "base_alt"), sep)
            if (bl is not None and bo is not None) or (_num(g(f, "base_e"), sep) is not None):
                p["base"] = {"id": g(f, "base_id") or None, "lat": bl, "lon": bo, "h": bh if bh is not None else ba,
                             "h_arp": ba, "e": _num(g(f, "base_e"), sep), "n": _num(g(f, "base_n"), sep)}
            pontos.append(p)
    else:
        for f in filas:
            if len(f) < 4 or not f[0].strip():
                continue
            a, b, h = f[1], f[2], _num(f[3], sep)
            p = {"nome": f[0].strip(), "codigo": (f[4].strip() if len(f) > 4 else ""), "lat": None, "lon": None, "h": h,
                 "e": None, "n": None, "solucao": None, "hrms": None, "vrms": None, "data": None, "hora": None,
                 "altura": None, "base": None}
            if _e_angulo(a) and _e_angulo(b):
                p["lat"], p["lon"] = angulo(a), angulo(b)
            else:
                x, y = _num(a, sep), _num(b, sep)
                if x is None or y is None:
                    continue
                p["n"], p["e"] = (x, y) if abs(x) > abs(y) else (y, x)    # N (milhões) é o maior
            if h is None or (p["lat"] is None and p["e"] is None):
                continue
            pontos.append(p)
    if not pontos:
        avisos.append(idioma.t("Não encontrei pontos válidos no ficheiro."))
    return pontos, avisos


def _chave_base(b):
    if not b:
        return None
    return (b.get("id"), round(b["lat"], 7) if b.get("lat") is not None else None,
            round(b["lon"], 7) if b.get("lon") is not None else None, round(b["h"] or 0, 3),
            round(b.get("e") or 0, 3), round(b.get("n") or 0, 3))


def agrupar(pontos):
    """Grupos pela base do RTK: [{base_rtk, pontos}] pela ordem em que aparecem."""
    grupos, por = [], {}
    for p in pontos:
        k = _chave_base(p.get("base"))
        if k not in por:
            por[k] = {"base_rtk": p.get("base"), "base_id": None, "ligacao": "auto", "pontos": []}
            grupos.append(por[k])
        q = dict(p)
        q.pop("base", None)
        por[k]["pontos"].append(q)
    return grupos


def _dist_m(lat1, lon1, lat2, lon2):
    dy = math.radians(lat2 - lat1) * 6371000
    dx = math.radians(lon2 - lon1) * 6371000 * math.cos(math.radians((lat1 + lat2) / 2))
    return math.hypot(dx, dy)


def _bases(sessoes):
    """Bases processadas: [(sessão, coordenada)]."""
    out = []
    for s in sessoes:
        if s.get("papel") == "rover":
            continue
        try:
            cb = gnss_rover.coordenada_base(s)
        except Exception:  # noqa: BLE001
            cb = None
        if cb:
            out.append((s, cb))
    return out


def ligar_auto(grupo, sessoes):
    """A base processada a menos de 50 m da base do RTK (a mais perto), ou None."""
    b = grupo.get("base_rtk")
    if not b:
        return None
    melhor = None
    for s, cb in _bases(sessoes):
        if b.get("lat") is not None and b.get("lon") is not None:
            d = _dist_m(b["lat"], b["lon"], cb["lat"], cb["lon"])
        elif b.get("e") is not None and b.get("n") is not None:
            d = math.hypot(b["e"] - cb["e"], b["n"] - cb["n"])
        else:
            continue
        if d <= DIST_LIGAR_M and (melhor is None or d < melhor[1]):
            melhor = (s["id"], d)
    return melhor[0] if melhor else None


def _en(p, epsg):
    """E, N de um ponto/base do RTK na projeção da base (pela lat/lon se houver)."""
    if p.get("lat") is not None and p.get("lon") is not None and epsg:
        return gnss_coord.projetar(p["lat"], p["lon"], epsg)
    return p.get("e"), p.get("n")


def metodo_rtk(solucao):
    return "PG6"


def calcular(levantamento, sessoes, epsg_projeto=None):
    """O levantamento com o Δ e os pontos corrigidos de cada grupo."""
    bases = {s["id"]: (s, cb) for s, cb in _bases(sessoes)}
    grupos = []
    for g in levantamento.get("grupos", []):
        bid = g.get("base_id") or (ligar_auto(g, sessoes) if g.get("ligacao", "auto") == "auto" else None)
        sb = bases.get(bid)
        cb = sb[1] if sb else None
        epsg = (cb or {}).get("epsg") or epsg_projeto
        br = g.get("base_rtk")
        delta, avisos = None, []
        if cb and br:
            be, bn = _en(br, epsg)
            if be is not None and br.get("h") is not None:
                delta = {"e": cb["e"] - be, "n": cb["n"] - bn, "h": cb["h"] - br["h"]}
                if math.hypot(delta["e"], delta["n"]) > 5 or abs(delta["h"]) > 5:
                    avisos.append(idioma.t("O Δ passa de 5 m: confirme que é a mesma base e a mesma altura de antena."))
        elif bid and not cb:
            avisos.append(idioma.t("A base escolhida ainda não tem coordenada."))
        elif not br:
            avisos.append(idioma.t("O ficheiro não traz a coordenada da base: escreva-a para poder transladar."))
        sigb = (cb or {}).get("sigma_enu") if delta else None
        pts = []
        for p in g.get("pontos", []):
            e, n = _en(p, epsg)
            if e is None:
                continue
            antes = {"e": e, "n": n, "h": p["h"]}
            depois = {k: antes[k] + delta[k] for k in "enh"} if delta else dict(antes)
            sh = p.get("hrms")
            sv = p.get("vrms")
            sig = None
            if sh is not None or sv is not None:
                sig = [sh or 0.0, sh or 0.0, sv or 0.0]
                if sigb:
                    sig = [math.hypot(a, b) for a, b in zip(sig, sigb)]
            avs = []
            if p.get("solucao") in ("flutuante", "dgps", "autonomo"):
                avs.append({"flutuante": idioma.t("solução flutuante"), "dgps": idioma.t("solução DGPS"),
                            "autonomo": idioma.t("solução autónoma")}[p["solucao"]])
            pts.append(dict(p, antes=antes, depois=depois, sigma=sig, metodo=metodo_rtk(p.get("solucao")),
                            transladado=bool(delta), avisos=avs))
        grupos.append(dict(g, base_id=bid, epsg=epsg, delta=delta, base=(dict(cb, nome=sb[0].get("nome"), sessao=sb[0]["id"]) if cb else None),
                           base_rtk_en=(dict(zip(("e", "n"), _en(br, epsg))) if br else None), pontos=pts, avisos=avisos))
    return dict(levantamento, grupos=grupos)


def importar(dados: bytes, nome: str, sessoes, novo_id):
    """Um levantamento novo a partir do ficheiro, com os grupos já ligados às bases perto: (levantamento, avisos)."""
    pontos, avisos = ler_csv(dados)
    if not pontos:
        return None, avisos
    grupos = agrupar(pontos)
    for g in grupos:
        g["base_id"] = ligar_auto(g, sessoes)
    return {"id": novo_id, "nome": Path(nome).name, "importado": datetime.now().isoformat(timespec="seconds"),
            "grupos": grupos}, avisos
