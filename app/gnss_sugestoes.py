"""gnss_sugestoes.py — Separador GNSS: sugestões de cortes de satélites pelos resíduos do último cálculo.

O rnx2rtkp escreve (out-outstat=residual) uma linha $SAT por época, satélite e frequência, com o resíduo do código e da
fase e as marcas de salto de ciclo. `resumir_stat` junta-as em blocos de BLOCO_S; `sugerir` marca os blocos maus:
  - resíduo da fase muito acima do dos outros satélites (à mesma elevação: compara-se rms·sen(elevação)); ou
  - saltos de ciclo seguidos.
Os cortes só se aplicam ao RINEX da base do utilizador; por isso, com vários vetores, um satélite só é sugerido se for mau
em todos os que o usaram (se for só num, o problema é da estação de referência).

Cortar às cegas faz mal: o RTKLIB já dá pouco peso aos dados maus, e menos satélites também estragam (ensaio com 32 sessões
da RBMC com 2 ou 4 satélites estragados de propósito: em 5 o corte piorou mais de 2 cm em planta). Por isso só há
sugestões quando a triangulação dá sinais de problema (`ha_problema`), e o corte primeiro ensaia-se (`comparar`): só se
recomenda se os vetores passarem a concordar bem melhor. Precisa de dois vetores; no PPP não há com que conferir."""
from __future__ import annotations

import math
from datetime import datetime, timedelta
from pathlib import Path

BLOCO_S = 600
FATOR_FASE, MINIMO_FASE_M = 3.0, 0.010
MIN_SALTOS = 3                                   # épocas com salto num bloco
MIN_EPOCAS = 5
MAX_SATS = 3                                     # não se sugere tirar mais do que isto
MIN_RESTAM = 6                                   # satélites que têm de sobrar em cada bloco
LIMITE_DISCORDANCIA_M = 0.08
FATOR_MELHOR = 0.7
_GPS0 = datetime(1980, 1, 6)


def resumir_stat(caminho):
    """{sat: {bloco (segundos GPS // BLOCO_S): [n, rms da fase (m), sen(elevação) médio, épocas com salto, rms do código (m)]}}."""
    caminho = Path(caminho)
    if not caminho.is_file():
        return {}
    ac = {}
    with open(caminho, encoding="ascii", errors="replace") as f:
        for l in f:
            if not l.startswith("$SAT"):
                continue
            p = l.split(",")
            try:
                t = int(p[1]) * 604800 + float(p[2])
                sat, el, cod, fase = p[3], float(p[6]), float(p[7]), float(p[8])
                valido, salto = p[9] == "1", bool(int(p[12]) & 1)
            except (ValueError, IndexError):
                continue
            b = ac.setdefault(sat, {}).setdefault(int(t // BLOCO_S), [0, 0.0, 0.0, set(), 0.0])
            if salto:
                b[3].add(t)
            if valido:
                b[0] += 1
                b[1] += fase * fase
                b[2] += math.sin(math.radians(max(el, 5.0)))
                b[4] += cod * cod
    return {s: {k: [b[0], math.sqrt(b[1] / b[0]) if b[0] else None, b[2] / b[0] if b[0] else None, len(b[3]),
                    math.sqrt(b[4] / b[0]) if b[0] else None] for k, b in bs.items()} for s, bs in ac.items()}


def estado(base):
    """{fixos, vetores, discordancia (m; o maior afastamento de um vetor à média ajustada), ratio} da triangulação."""
    ok = [v for v in base.get("vetores") or [] if v.get("ok")]
    res = [math.dist((0, 0, 0), r["enu"]) for r in (base.get("ajuste") or {}).get("residuos") or [] if r.get("enu")]
    return {"fixos": sum(1 for v in ok if v.get("q") == 1), "vetores": len(ok), "discordancia": max(res) if len(res) > 1 else None,
            "ratio": min((v.get("ratio") or 0 for v in ok), default=None)}


def ha_problema(e):
    return e["discordancia"] is not None and (e["fixos"] < e["vetores"] or e["discordancia"] > LIMITE_DISCORDANCIA_M)


def comparar(antes, depois):
    """antes/depois: resultados da triangulação sem e com os cortes. {antes, depois, delta (m), melhor}."""
    a, b = estado(antes), estado(depois)
    melhor = (a["discordancia"] is not None and b["discordancia"] is not None and b["vetores"] >= a["vetores"]
              and b["fixos"] >= a["fixos"] and b["discordancia"] < FATOR_MELHOR * a["discordancia"])
    delta = {k: depois[k] - antes[k] for k in ("e", "n", "h")} if antes.get("epsg") == depois.get("epsg") else None
    return {"antes": a, "depois": b, "delta": delta, "melhor": melhor}


def _maus(resumo):
    """{(sat, bloco): (razões, gravidade)} de um vetor."""
    z = {(s, k): b[1] * b[2] for s, bs in resumo.items() for k, b in bs.items() if b[0] >= MIN_EPOCAS and b[1]}
    if len(z) < 4:
        return {}
    med = sorted(z.values())[len(z) // 2]
    out = {}
    for s, bs in resumo.items():
        for k, b in bs.items():
            r, g = [], 0.0
            v = z.get((s, k))
            if v is not None and b[1] > MINIMO_FASE_M and v > FATOR_FASE * med:
                r.append("fase")
                g += v / med
            if b[3] >= MIN_SALTOS:
                r.append("saltos")
                g += b[3]
            if r:
                out[s, k] = (r, g)
    return out


def sugerir(resumos, inicio, fim):
    """resumos: um por vetor (ou o do PPP). [{sat, inicio, fim (ISO; None = até à ponta da sessão), razoes, fase_m, saltos}],
    dos mais graves para os menos."""
    resumos = [r for r in resumos if r]
    if not resumos:
        return []
    maus = [_maus(r) for r in resumos]
    grav = {}
    for s, k in set().union(*maus):
        usaram = [i for i, r in enumerate(resumos) if k in r.get(s, {})]
        if all((s, k) in maus[i] for i in usaram):
            grav[s, k] = min(maus[i][s, k][1] for i in usaram)
    por_sat = {}
    for (s, k), g in grav.items():
        por_sat.setdefault(s, {})[k] = g
    ordem = sorted(por_sat, key=lambda s: -sum(por_sat[s].values()))[:MAX_SATS]
    presentes = {}
    for s, bs in resumos[0].items():
        for k in bs:
            presentes.setdefault(k, set()).add(s)
    out = []
    for s in ordem:
        blocos = sorted(k for k in por_sat[s] if len(presentes.get(k, ())) > MIN_RESTAM)
        for k in blocos:
            presentes[k].discard(s)
        grupos = []
        for k in blocos:                          # junta blocos seguidos (ou com um só bom no meio)
            if grupos and k - grupos[-1][-1] <= 2:
                grupos[-1].append(k)
            else:
                grupos.append([k])
        for g in grupos:
            a, b = _GPS0 + timedelta(seconds=g[0] * BLOCO_S), _GPS0 + timedelta(seconds=(g[-1] + 1) * BLOCO_S)
            dados = [r[s][k] for r in resumos for k in g if k in r.get(s, {})]
            fase = [d[1] for d in dados if d[1]]
            raz = {x for m in maus for k in g for x in m.get((s, k), ((), 0))[0]}
            out.append({"sat": s, "inicio": None if a <= inicio else a.isoformat(), "fim": None if b >= fim else b.isoformat(),
                        "razoes": sorted(raz), "fase_m": round(max(fase), 4) if fase else None,
                        "saltos": max(sum(r[s][k][3] for k in g if k in r.get(s, {})) for r in resumos)})
    return out
