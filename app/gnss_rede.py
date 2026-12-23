"""gnss_rede.py — Separador GNSS: ajuste em rede de várias bases do utilizador.

Cada base já tem a sua triangulação (vetores longos às estações oficiais). Aqui juntam-se vetores curtos entre as bases
que gravaram ao mesmo tempo e ajusta-se tudo por MMQ, com as estações oficiais fixas: as bases ficam coerentes entre si.

Vetores entre bases: a árvore de ligações mais curta entre as que se cruzam no tempo (n − 1 por grupo), os únicos
independentes; os outros pares repetiriam os mesmos dados. Pela mesma razão, os vetores longos de m bases simultâneas à
mesma estação levam a covariância × m: juntos valem um, não m, e as precisões não ficam otimistas. E cada base leva-os ×
σ₀² do seu próprio ajuste (se > 1): uma triangulação que já não batia certo pesa pouco e não estraga as boas. Vetores flutuantes ou
que não batem com o código (DGPS) ficam de fora. Trabalha-se na época final das bases (SIRGAS2000: 2000,4).

Mesmo ponto em dias diferentes (reocupação): as sessões que o utilizador disser que são o mesmo marco (`mesmos`) têm uma só
incógnita no ajuste. Só se sugerem as que estão a menos de DIST_MESMO_M e nunca gravaram ao mesmo tempo.

Bases com a coordenada conhecida em uso (gnss_rover.fixa) ficam fixas. No grupo que uma delas prende, as triangulações às
estações oficiais não entram no ajuste (só servem de conferência): as outras bases calculam-se a partir da conhecida.

Aceitar grava em cada base `rede` {xyz, lat, lon, h, e, n, epsg, referencial, sigma_enu, processada_base} e
`coord_rovers` = "rede" (gnss_rover); a triangulação individual não se toca. Se a base for reprocessada, a `rede` caduca."""
from __future__ import annotations

import math
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

import numpy as np
from scipy.stats import chi2

import gnss_ajuste
import gnss_base
import gnss_coord
import gnss_rover
import gnss_vemos
import idioma

DIST_MAX_KM = 50.0
MIN_COMUM_S = 1200
DIST_MESMO_M = 1.0


def _nome(s):
    return str(s.get("nome") or s.get("id"))


def _comum(a, b):
    ta, tb = gnss_rover._tempos(a), gnss_rover._tempos(b)
    return (min(ta[1], tb[1]) - max(ta[0], tb[0])).total_seconds() if ta and tb else 0


def bases(sessoes):
    """As sessões que podem entrar: bases com triangulação ou com a coordenada conhecida em uso. As fixas vêm numa cópia, com a
    conhecida no lugar da triangulação (`orig` = a sessão tal como está)."""
    out = []
    for s in sessoes:
        if s.get("papel") == "rover":
            continue
        f, b = s.get("fixa"), s.get("base")
        if gnss_rover._ok(f) and s.get("coord_rovers", "auto") in ("fixa", "auto"):
            x = {k: f[k] for k in ("xyz", "lat", "lon", "h", "e", "n", "epsg", "referencial")}
            out.append(dict(s, orig=s, base=dict(x, processada=(b or {}).get("processada"), vetores=[], sigma_enu=[0.0] * 3)))
        elif gnss_rover._ok(b) and b.get("xyz"):
            out.append(s)
    return out


def _estado(s):
    """O que tem de se manter igual para a rede continuar válida."""
    f = s.get("fixa") if "orig" in s else None
    return [s["base"].get("processada"), [f["e"], f["n"], f["h"]] if f else None]


def fixa_mudou(sessoes):
    """Uma coordenada conhecida mudou: as redes aceites, que podem depender dela, caducam."""
    for s in sessoes:
        if s.get("rede"):
            s["rede"]["caduca"] = True


def pares(sessoes):
    """[{a, b (ids), dist_km, comum_s}] das bases que gravaram juntas (MIN_COMUM_S) a menos de DIST_MAX_KM, por distância."""
    out, bs = [], bases(sessoes)
    for i, a in enumerate(bs):
        for b in bs[i + 1:]:
            d, c = math.dist(a["base"]["xyz"], b["base"]["xyz"]) / 1000, _comum(a, b)
            if c >= MIN_COMUM_S and d <= DIST_MAX_KM:
                out.append({"a": a["id"], "b": b["id"], "dist_km": d, "comum_s": c})
    return sorted(out, key=lambda p: p["dist_km"])


def reocupacoes(sessoes):
    """[{a, b (ids), dist_m}] das bases que podem ser o mesmo ponto, ocupado em alturas diferentes."""
    out, bs = [], bases(sessoes)
    for i, a in enumerate(bs):
        for b in bs[i + 1:]:
            d = math.dist(a["base"]["xyz"], b["base"]["xyz"])
            if d < DIST_MESMO_M and _comum(a, b) <= 0:
                out.append({"a": a["id"], "b": b["id"], "dist_m": d})
    return out


def _pontos(ids, mesmos):
    """{sessão: ponto}: as sessões do mesmo marco ficam com o mesmo ponto."""
    p = {i: i for i in ids}
    for a, b in mesmos:
        pa, pb = p[a], p[b]
        p = {i: (pa if x == pb else x) for i, x in p.items()}
    return p


def arvore(lista):
    """As ligações mais curtas que unem cada grupo, sem fechar triângulos."""
    grupo, out = {}, []

    def raiz(x):
        while grupo.setdefault(x, x) != x:
            x = grupo[x]
        return x
    for p in lista:
        a, b = raiz(p["a"]), raiz(p["b"])
        if a != b:
            grupo[a] = b
            out.append(p)
    return out


def fraca(s):
    """A triangulação da base não passa no seu próprio teste χ² (os vetores dela não concordam)."""
    c = (s["base"].get("ajuste") or {}).get("chi2")
    return bool(c and c["valor"] > c["sup"])


def _longos(s, todas):
    """[(estação, xyz da base por esse vetor na época final, cov)] a partir da triangulação guardada."""
    b, out = s["base"], []
    r = gnss_ajuste._rotacao(b["lat"], b["lon"])
    peso = max(1.0, (b.get("ajuste") or {}).get("sigma0") or 1.0) ** 2
    res = {x["codigo"]: x["enu"] for x in (b.get("ajuste") or {}).get("residuos") or []}
    for v in b.get("vetores") or []:
        if not v.get("ok") or v["codigo"] not in res or not v.get("sigma_enu"):
            continue
        m = sum(1 for o in todas if (o is s or _comum(o, s) > 0)
                and any(w.get("ok") and w["codigo"] == v["codigo"] for w in o["base"].get("vetores") or []))
        cov = r.T @ np.diag(np.square(v["sigma_enu"])) @ r
        out.append((v["codigo"], np.array(b["xyz"]) + r.T @ np.array(res[v["codigo"]]),
                    m * peso * np.array(gnss_base.cov_realista(cov, b["xyz"], v.get("dist_km")))))
    return out


def ajustar(ids, longos, curtos, fixos=None):
    """longos: [(id, xyz, cov)]; curtos: [(id a, id b, dxyz a → b, cov)]; fixos: {id: xyz}. MMQ com as estações e os fixos
    a não mexer."""
    fixos = {i: np.array(x, float) for i, x in (fixos or {}).items()}
    ids = [i for i in ids if i not in fixos]
    k = {x: 3 * i for i, x in enumerate(ids)}
    n = 3 * len(ids)
    linhas = [((None, a), x, c) for a, x, c in longos]
    for a, b, d, c in curtos:               # um extremo fixo passa para o lado dos termos conhecidos
        l = np.array(d, float) + (fixos.get(a, 0) if a in fixos else 0) - (fixos[b] if b in fixos else 0)
        linhas.append(((None if a in fixos else a, None if b in fixos else b), l, c))
    N, u, A = np.zeros((n, n)), np.zeros(n), []
    for (a, b), l, c in linhas:
        m = np.zeros((3, n))
        if b is not None:
            m[:, k[b]:k[b] + 3] = np.eye(3)
        if a is not None:
            m[:, k[a]:k[a] + 3] = -np.eye(3)
        p = np.linalg.inv(c)
        N, u = N + m.T @ p @ m, u + m.T @ p @ l
        A.append((m, p))
    q = np.linalg.inv(N)
    x = q @ u
    gl, vtpv, res = 3 * len(linhas) - n, 0.0, []
    for ((a, b), l, c), (m, p) in zip(linhas, A):
        v = np.array(l) - m @ x
        vtpv += float(v @ p @ v)
        res.append((v, np.array(c) - m @ q @ m.T))
    s0 = math.sqrt(vtpv / gl) if gl else None
    return {"x": {**{i: x[k[i]:k[i] + 3] for i in ids}, **fixos}, "q": q * max(1.0, s0 ** 2 if s0 else 1.0), "k": k, "gl": gl, "sigma0": s0,
            "chi2": {"valor": vtpv, "inf": float(chi2.ppf(0.025, gl)), "sup": float(chi2.ppf(0.975, gl))} if gl else None,
            "res": res}


def _w(v, qv, r):
    e, d = r @ v, np.diag(r @ qv @ r.T)
    w = [abs(e[i]) / math.sqrt(d[i]) for i in range(3) if d[i] > 1e-12]
    return [float(a) for a in e], float(max(w)) if w else None


def calcular(sessoes, ids, pasta_gnss, mesmos=()):
    """A rede das bases `ids`; `mesmos` = [(id, id)] do mesmo marco. Devolve {bases, vetores, longos, reocupacoes, fora,
    sigma0, gl, chi2, processada}; não grava nada."""
    bs = [s for s in bases(sessoes) if s["id"] in set(ids)]
    if len(bs) < 2:
        raise ValueError(idioma.t("Escolha pelo menos duas bases já processadas por triangulação."))
    if all("orig" in s for s in bs):
        raise ValueError(idioma.t("Todas estas bases têm a coordenada conhecida: não há nada para ajustar."))
    if (len({(s["base"].get("epsg"), s["base"].get("referencial")) for s in bs}) > 1
            or len({s["base"].get("vemos") for s in bs if "orig" not in s}) > 1):
        raise ValueError(idioma.t("As bases não estão todas no mesmo sistema (referencial, fuso ou modelo de velocidades)."))
    lig = arvore(pares(bs))
    quer = {frozenset(m) for m in mesmos}
    reoc = [r for r in reocupacoes(bs) if frozenset((r["a"], r["b"])) in quer]
    if not lig and not reoc:
        raise ValueError(idioma.t("Nenhum par destas bases gravou ao mesmo tempo durante 20 min a menos de 50 km."))
    por_id = {s["id"]: s for s in bs}

    def vetor(p):
        a, b = por_id[p["a"]], por_id[p["b"]]
        try:
            # a origem do vetor é a triangulação, e não a coordenada escolhida para os rovers
            r = gnss_rover.processar(dict(b.get("orig", b), papel="rover", base_id=a["id"]),
                                     dict(a.get("orig", a), coord_rovers="fixa" if "orig" in a else "triangulacao"), pasta_gnss)
        except ValueError as e:
            return dict(p, usado=False, erro=str(e))
        bom = r["q"] == 1 and r["solucao"] == "fase"
        return dict(p, usado=bom, q=r["q"], solucao=r["solucao"], ratio=r["ratio"], dxyz=r["dxyz"], cov=r["cov"],
                    erro=None if bom else idioma.t("sem solução fixa: não entra no ajuste"))
    with ThreadPoolExecutor(3) as ex:
        vets = list(ex.map(vetor, lig))
    curtos = []
    for v in vets:
        if not v["usado"]:
            continue
        a, b, d = por_id[v["a"]]["base"], por_id[v["b"]]["base"], np.array(v["dxyz"])
        if a.get("velocidade_ponto") and b.get("velocidade_ponto"):     # da época da observação para a final
            va, vb = (np.array(gnss_vemos.velocidade_ecef(x["lat"], x["lon"], *x["velocidade_ponto"])) for x in (a, b))
            d = d - (vb - va) * ((a["epoca"] + b["epoca"]) / 2 - gnss_base.EPOCA_SIRGAS)
        curtos.append((v["a"], v["b"], d, np.array(v["cov"])))
    ligadas = {x for c in curtos for x in c[:2]} | {x for r in reoc for x in (r["a"], r["b"])}
    fora = [s for s in bs if s["id"] not in ligadas]
    dentro = [s for s in bs if s["id"] in ligadas]
    if not dentro:
        raise ValueError(idioma.t("Nenhum vetor entre as bases ficou fixo: {lista}", lista="; ".join(
            f"{_nome(por_id[v['a']])} – {_nome(por_id[v['b']])}: {v['erro']}" for v in vets)))
    longos = [(s["id"], cod, x, c) for s in dentro for cod, x, c in _longos(s, dentro)]
    pt = _pontos([s["id"] for s in dentro], [(r["a"], r["b"]) for r in reoc])
    fixos = {}
    for s in dentro:
        if "orig" in s:
            x = fixos.setdefault(pt[s["id"]], s["base"]["xyz"])
            if math.dist(x, s["base"]["xyz"]) > 0.0005:
                raise ValueError(idioma.t("O mesmo ponto tem duas coordenadas conhecidas diferentes: {nome}.", nome=_nome(s)))
    grupo = _pontos(list(dict.fromkeys(pt.values())), [(pt[a], pt[b]) for a, b, _, _ in curtos])
    presos = {grupo[i] for i in fixos}      # os grupos com uma base conhecida não usam as estações oficiais
    livres = [o for o in longos if grupo[pt[o[0]]] not in presos]
    confere = [o for o in longos if grupo[pt[o[0]]] in presos]
    longos = livres + confere
    aj = ajustar(list(dict.fromkeys(pt.values())), [(pt[i], x, c) for i, _, x, c in livres],
                 [(pt[a], pt[b], d, c) for a, b, d, c in curtos], fixos)
    out_b = []
    for s in dentro:
        b, x = s["base"], aj["x"][pt[s["id"]]]
        lat, lon, h = gnss_coord.ecef_para_geod(*x)
        e, n = gnss_coord.projetar(lat, lon, b["epsg"])
        i = aj["k"].get(pt[s["id"]])
        fx, o = "orig" in s, s.get("orig", s).get("base")
        o = o if gnss_rover._ok(o) and o.get("epsg") == b["epsg"] else None
        out_b.append({"id": s["id"], "nome": _nome(s), "xyz": [float(a) for a in x], "lat": lat, "lon": lon, "h": h, "e": e, "n": n,
                      "epsg": b["epsg"], "referencial": b.get("referencial"), "processada_base": b.get("processada"),
                      "estado": _estado(s), "fixa": fx,
                      "sigma_enu": [0.0] * 3 if i is None else gnss_base._sigma_enu(aj["q"][i:i + 3, i:i + 3], lat, lon),
                      "antes": {k: o[k] for k in ("e", "n", "h")} if o else None,
                      "fraca": fraca(s), "delta": {"e": e - o["e"], "n": n - o["n"], "h": h - o["h"]} if o else None})
    it = iter(aj["res"][len(livres):])
    out_v, dcurto = [], {(a, b): d for a, b, d, _ in curtos}
    for v in vets:
        a, b = por_id[v["a"]], por_id[v["b"]]
        o = {"a": v["a"], "b": v["b"], "nomes": [_nome(a), _nome(b)], "dist_km": v["dist_km"], "comum_s": v["comum_s"],
             "usado": v["usado"], "ratio": v.get("ratio"), "erro": v.get("erro"), "desencontro": None, "residuo": None, "w": None}
        if v["usado"]:
            r = gnss_ajuste._rotacao(a["base"]["lat"], a["base"]["lon"])
            dif = np.array(b["base"]["xyz"]) - np.array(a["base"]["xyz"]) - dcurto[v["a"], v["b"]]
            o["desencontro"] = [float(x) for x in r @ dif]              # triangulações individuais − vetor curto
            o["residuo"], o["w"] = _w(*next(it), r)
        out_v.append(o)
    out_l = []
    so_ver = [(x - aj["x"][pt[i]], None) for i, _, x, _ in confere]
    for (i, cod, _, _), (rv, qv) in zip(longos, aj["res"][:len(livres)] + so_ver):
        b = por_id[i]["base"]
        r = gnss_ajuste._rotacao(b["lat"], b["lon"])
        enu, w = _w(rv, qv, r) if qv is not None else ([float(v) for v in r @ rv], None)
        est = next((v.get("estacao_xyz") for v in b.get("vetores") or [] if v["codigo"] == cod), None)
        la, lo = gnss_coord.ecef_para_geod(*est)[:2] if est else (None, None)
        out_l.append({"id": i, "nome": _nome(por_id[i]), "estacao": cod, "rede": b.get("rede"), "lat": la, "lon": lo,
                      "residuo": enu, "w": w, "usado": qv is not None})
    out_r = []
    for r in reoc:
        a, b = por_id[r["a"]]["base"], por_id[r["b"]]["base"]
        dif = gnss_ajuste._rotacao(a["lat"], a["lon"]) @ (np.array(b["xyz"]) - np.array(a["xyz"]))
        out_r.append({"a": r["a"], "b": r["b"], "nomes": [_nome(por_id[r["a"]]), _nome(por_id[r["b"]])], "dif": [float(x) for x in dif]})
    return {"processada": datetime.now().replace(microsecond=0).isoformat(), "bases": out_b, "vetores": out_v, "longos": out_l, "reocupacoes": out_r,
            "fora": [_nome(s) for s in fora], "sigma0": aj["sigma0"], "gl": aj["gl"], "chi2": aj["chi2"]}


def aceitar(sessoes, rede):
    """Grava em cada base a coordenada da rede e põe-na em uso. ValueError se alguma base mudou desde o cálculo."""
    por_id, estados = {s["id"]: s for s in sessoes}, {s["id"]: _estado(s) for s in bases(sessoes)}
    for b in rede["bases"]:
        s = por_id.get(b["id"])
        if s is None or estados.get(b["id"]) != b.get("estado", [b["processada_base"], None]):
            raise ValueError(idioma.t("As bases mudaram desde o ajuste: ajuste a rede outra vez."))
    anular([s for s in sessoes if s["id"] not in {b["id"] for b in rede["bases"]}])     # não misturar duas redes
    for b in rede["bases"]:
        s = por_id[b["id"]]
        if b.get("fixa"):               # a conhecida já é a que está em uso
            continue
        if s.get("coord_rovers") != "rede":
            s["coord_antes_rede"] = s.get("coord_rovers") or "auto"
        s["rede"] = {k: b[k] for k in ("xyz", "lat", "lon", "h", "e", "n", "epsg", "referencial", "sigma_enu", "processada_base")}
        s["coord_rovers"] = "rede"


def anular(sessoes):
    """Volta à coordenada que cada base usava antes da rede."""
    for s in sessoes:
        if s.pop("rede", None) is not None and s.get("coord_rovers") == "rede":
            s["coord_rovers"] = s.get("coord_antes_rede") or "auto"
        s.pop("coord_antes_rede", None)


def para_pagina(d):
    """{bases, pares, ultima (o último ajuste, com `caduca`), aceite}."""
    ss, u = d["sessoes"], d.get("rede")
    if u:
        agora = {s["id"]: _estado(s) for s in bases(ss)}
        u = dict(u, caduca=any(agora.get(b["id"]) != b.get("estado", [b["processada_base"], None]) for b in u["bases"]))
    return {"bases": [s["id"] for s in bases(ss)], "fixas": [s["id"] for s in bases(ss) if "orig" in s], "pares": pares(ss), "reocupacoes": reocupacoes(ss), "ultima": u,
            "aceite": any(s.get("rede") for s in ss)}
