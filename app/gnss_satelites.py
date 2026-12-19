"""gnss_satelites.py — Separador GNSS: o mapa satélites × tempo de uma sessão (para o gráfico com cortes).

Lê o RINEX 3 de observações (também Hatanaka/gz/zip, pelo gnss_rtklib) e resume, para cada satélite, em colunas de
tempo (no máximo COLUNAS): se houve dados, o sinal médio (dB-Hz, do primeiro tipo S da 1.ª frequência) e se houve
saltos de ciclo: o bit 0 do LLI da fase L1 ou, porque muitos recetores não o preenchem, um salto na combinação livre
da geometria (λ1·L1 − λ2·L2, GPS L1/L2 e Galileo E1/E5a) maior do que SALTO_GF_M entre épocas seguidas. Resultado:
  {t0, t1, passo_s, colunas, sats: {"G05": {"snr": [int|0|None...], "saltos": [col...]}}, sistemas, n_epocas}
em que snr[i] = None sem dados nessa coluna, 0 com dados mas sem sinal no RINEX, senão o sinal arredondado.
Guarda-se em gnss/satelites/<id>.json (o RINEX não muda; refaz-se se o ficheiro for mais recente)."""
from __future__ import annotations

import json
import math
from datetime import datetime
from pathlib import Path

import gnss_rtklib
import idioma

COLUNAS = 360
SALTO_GF_M = 0.08                       # mais 1 mm por segundo entre épocas (a ionosfera muda devagar)
LAMBDA = {"G": {"1": 0.190293672798, "2": 0.244210213425, "5": 0.254828048791},
          "E": {"1": 0.190293672798, "5": 0.254828048791, "7": 0.248349369523}}


def mapa(caminho, pasta_tmp, inicio=None, fim=None):
    """O mapa satélites × tempo do RINEX (inicio/fim: datetimes da sessão, para as colunas)."""
    caminho = Path(caminho)
    if gnss_rtklib._versao(caminho) < 3:
        raise ValueError(idioma.t("O gráfico dos satélites só lê RINEX 3."))
    cab = gnss_rtklib._ler_cab(caminho, Path(pasta_tmp))
    tipos = gnss_rtklib._tipos_cabecalho(cab)
    i_snr, i_fase, i_gf = {}, {}, {}
    for s, ts in tipos.items():
        i_snr[s] = next((k for k, x in enumerate(ts) if x.startswith("S") and x[1] in "12"), None)
        i_fase[s] = next((k for k, x in enumerate(ts) if x.startswith("L") and x[1] in "12"), None)
        lam = LAMBDA.get(s)
        if lam:
            a = next((k for k, x in enumerate(ts) if x.startswith("L1")), None)
            b = next((k for k, x in enumerate(ts) if x.startswith("L") and x[1] in lam and x[1] != "1"), None)
            if a is not None and b is not None:
                i_gf[s] = (a, b, lam["1"], lam[ts[b][1]])
    if not inicio or not fim:
        raise ValueError(idioma.t("A sessão não tem início e fim no cabeçalho."))
    dur = max((fim - inicio).total_seconds(), 1.0)
    passo = max(1.0, math.ceil(dur / COLUNAS))
    ncol = int(math.ceil(dur / passo)) + 1
    soma, cont, saltos = {}, {}, {}
    n_epocas, t = 0, None
    gf_ant = {}                                   # sat -> (t, gf) da última época com as duas fases
    with gnss_rtklib._linhas(caminho, Path(pasta_tmp)) as fb:
        linhas = (l.decode("ascii", "replace").rstrip("\r\n") for l in fb)
        for l in linhas:
            if l[60:].strip() == "END OF HEADER":
                break
        col, ativa = 0, False
        for l in linhas:
            if l.startswith(">"):
                flag = l[31:32].strip()
                n = int(l[32:35]) if l[32:35].strip().isdigit() else 0
                if flag not in ("", "0", "1"):
                    for _ in range(n):
                        next(linhas, None)
                    ativa = False
                    continue
                try:
                    t = gnss_rtklib._tempo(l)
                except (ValueError, IndexError):
                    ativa = False
                    continue
                col = int((t - inicio).total_seconds() // passo)
                ativa = 0 <= col < ncol
                n_epocas += ativa
                continue
            if not ativa or not l[:1].strip():
                continue
            s, sat = l[0], l[:3].replace(" ", "0")
            if sat not in soma:
                soma[sat], cont[sat], saltos[sat] = [0.0] * ncol, [0] * ncol, set()
            cont[sat][col] += 1
            k = i_snr.get(s)
            if k is not None:
                try:
                    v = float(l[3 + 16 * k:3 + 16 * k + 14] or 0)
                except ValueError:
                    v = 0.0
                soma[sat][col] += v
            k = i_fase.get(s)
            if k is not None:
                lli = l[3 + 16 * k + 14:3 + 16 * k + 15]
                if lli.strip().isdigit() and int(lli) & 1:
                    saltos[sat].add(col)
            g = i_gf.get(s)
            if g is not None:
                try:
                    l1, l2 = float(l[3 + 16 * g[0]:3 + 16 * g[0] + 14]), float(l[3 + 16 * g[1]:3 + 16 * g[1] + 14])
                except ValueError:
                    gf_ant.pop(sat, None)          # falta uma fase: recomeça
                    continue
                gf = g[2] * l1 - g[3] * l2
                ant = gf_ant.get(sat)
                if ant:
                    dt = (t - ant[0]).total_seconds()
                    if dt <= 3 * passo + 60 and abs(gf - ant[1]) > SALTO_GF_M + 0.001 * dt:
                        saltos[sat].add(col)
                gf_ant[sat] = (t, gf)
    sats = {}
    for sat in sorted(soma, key=lambda x: ("GRECJSI".find(x[0]), x)):
        snr = [None if c == 0 else (round(s_ / c) if s_ > 0 else 0) for s_, c in zip(soma[sat], cont[sat])]
        sats[sat] = {"snr": snr, "saltos": sorted(saltos[sat])}
    return {"t0": inicio.isoformat(), "t1": fim.isoformat(), "passo_s": passo, "colunas": ncol, "sats": sats,
            "sistemas": sorted({x[0] for x in sats}, key="GRECJSI".find), "n_epocas": n_epocas}


def do_ficheiro(sessao, pasta_gnss, pasta_tmp):
    """O mapa da sessão, da cache em gnss/satelites/<id>.json se o RINEX não mudou."""
    rinex = pasta_gnss / sessao["ficheiro"]
    if not rinex.is_file():
        raise ValueError(idioma.t("Não encontrei o RINEX desta sessão no projeto."))
    cache = pasta_gnss / "satelites" / f"{sessao['id']}.json"
    if cache.is_file() and cache.stat().st_mtime >= rinex.stat().st_mtime:
        try:
            return json.loads(cache.read_text("utf-8"))
        except (OSError, ValueError):
            pass
    c = sessao.get("cabecalho") or {}
    ini = datetime.fromisoformat(c["inicio"]) if c.get("inicio") else None
    fim = datetime.fromisoformat(c["fim"]) if c.get("fim") else None
    m = mapa(rinex, pasta_tmp, ini, fim)
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(m, separators=(",", ":")), "utf-8")
    return m
