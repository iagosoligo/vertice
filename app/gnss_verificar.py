"""gnss_verificar.py — Verificação de uma sessão GNSS antes de a processar (separador GNSS, resultados preliminares).

Posição simples (SPP, só GPS, efemérides transmitidas) de 10 em 10 s (ou ao intervalo dos dados) ao longo da sessão:
  - a série E/N/h em relação à mediana, para o gráfico da página;
  - se a antena esteve parada: janelas de 2 min com dispersão horizontal acima de 3 m, ou saltos de mais de 5 m
    entre janelas seguidas, são movimento (no ensaio de 2026-12-18 um ficheiro de "base" era um rover a levantar
    pontos: parava 1–2 min e andava até 200 m; calculado como estático dava 26–37 m de erro);
  - os períodos parados (início, fim, duração, distância ao principal), para escolher a janela de cálculo;
  - as falhas de dados (sem épocas durante mais de 3 intervalos) e os satélites GPS usados.
O SPP tem metros de ruído: movimentos de decímetros não se veem aqui (veem-se no ajuste dos vetores). Com sinal fraco
(rover debaixo de árvores: o SPP varia ±15 m) os limites crescem com o ruído (2× o 1.º quartil da dispersão das
janelas), senão tudo pareceria movimento; a verificação avisa que só apanha movimentos maiores.
Resultado em `sessao.verificacao`.
"""
import math
import statistics
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

import gnss_coord
import gnss_descargas
import gnss_rtklib
import idioma

JANELA_S = 120
DISPERSAO_MAX_M = 3.0
SALTO_MAX_M = 5.0
PARADO_MIN_S = 120
MAX_PONTOS = 1500


def _enu(xyz, ref, lat, lon):
    dx, dy, dz = (a - b for a, b in zip(xyz, ref))
    la, lo = math.radians(lat), math.radians(lon)
    e = -math.sin(lo) * dx + math.cos(lo) * dy
    n = -math.sin(la) * math.cos(lo) * dx - math.sin(la) * math.sin(lo) * dy + math.cos(la) * dz
    u = math.cos(la) * math.cos(lo) * dx + math.cos(la) * math.sin(lo) * dy + math.sin(la) * dz
    return e, n, u


def analisar(serie, intervalo_s):
    """serie: [(datetime, [x, y, z], ns)] por ordem de tempo. Devolve o dicionário da verificação (sem a data)."""
    if len(serie) < 10:
        raise ValueError(idioma.t("Poucas posições para verificar a sessão (faltam efemérides ou satélites GPS)."))
    ref = [statistics.median(p[1][i] for p in serie) for i in range(3)]
    lat, lon, _ = gnss_coord.ecef_para_geod(*ref)
    t0 = serie[0][0]
    pts = [((t - t0).total_seconds(), *_enu(xyz, ref, lat, lon), ns) for t, xyz, ns in serie]

    # janelas de 2 min: mediana e dispersão horizontal; movimento = dispersão grande ou salto para a anterior
    janelas, atual = [], []
    for p in pts:
        if atual and p[0] - atual[0][0] >= JANELA_S:
            janelas.append(atual)
            atual = []
        atual.append(p)
    if atual:
        janelas.append(atual)
    info = []
    for w in janelas:
        e = statistics.median(p[1] for p in w)
        n = statistics.median(p[2] for p in w)
        disp = math.sqrt(statistics.pvariance([p[1] for p in w]) + statistics.pvariance([p[2] for p in w])) if len(w) > 1 else 0.0
        info.append({"t0": w[0][0], "t1": w[-1][0], "e": e, "n": n, "disp": disp})
    # ruído: 1.º quartil da dispersão (num pare-e-siga as janelas paradas são as de menos dispersão)
    disps = sorted(j["disp"] for j in info)
    ruido = disps[(len(disps) - 1) // 4]
    lim_disp, lim_salto = max(DISPERSAO_MAX_M, 2 * ruido), max(SALTO_MAX_M, 2 * ruido)
    for j in info:
        j["parada"] = j["disp"] <= lim_disp
    periodos, cur = [], None
    for j in info:
        if not j["parada"]:
            cur = None
            continue
        if cur and math.hypot(j["e"] - cur["e_ult"], j["n"] - cur["n_ult"]) <= lim_salto:
            cur["t1"], cur["e_ult"], cur["n_ult"] = j["t1"], j["e"], j["n"]
            cur["es"].append(j["e"])
            cur["ns"].append(j["n"])
        else:
            cur = {"t0": j["t0"], "t1": j["t1"], "e_ult": j["e"], "n_ult": j["n"], "es": [j["e"]], "ns": [j["n"]]}
            periodos.append(cur)
    periodos = [p for p in periodos if p["t1"] - p["t0"] + intervalo_s >= PARADO_MIN_S]
    principal = max(periodos, key=lambda p: p["t1"] - p["t0"]) if periodos else None
    saida_periodos = []
    for p in periodos:
        e, n = statistics.median(p["es"]), statistics.median(p["ns"])
        saida_periodos.append({
            "inicio": (t0 + timedelta(seconds=p["t0"])).isoformat(), "fim": (t0 + timedelta(seconds=p["t1"])).isoformat(),
            "duracao_s": p["t1"] - p["t0"] + intervalo_s, "e": e, "n": n,
            "dist_m": math.hypot(e - statistics.median(principal["es"]), n - statistics.median(principal["ns"])),
            "principal": p is principal})
    tempo_total = pts[-1][0] - pts[0][0] + intervalo_s
    em_movimento = sum(j["t1"] - j["t0"] + intervalo_s for j in info if not j["parada"])
    afastados = [p for p in saida_periodos if p["dist_m"] > lim_salto]
    movimento = em_movimento > 0.05 * tempo_total or bool(afastados)

    lacunas = []
    for a, b in zip(pts, pts[1:]):
        if b[0] - a[0] > 3 * intervalo_s:
            lacunas.append({"inicio": (t0 + timedelta(seconds=a[0])).isoformat(),
                            "fim": (t0 + timedelta(seconds=b[0])).isoformat(), "duracao_s": b[0] - a[0]})
    passo = max(1, math.ceil(len(pts) / MAX_PONTOS))
    ns = [p[4] for p in pts]
    hs = [math.hypot(p[1], p[2]) for p in pts]
    avisos = []
    if movimento:
        avisos.append(idioma.t("A antena mexeu-se durante a sessão ({min} min em movimento, {n} períodos parados): "
                               "calcular a sessão inteira como estática dá erros de metros. Escolha um período parado "
                               "nas opções.", min=round(em_movimento / 60), n=len(saida_periodos)))
    if lim_disp > DISPERSAO_MAX_M:
        avisos.append(idioma.t("Posição simples com muito ruído ({m} m em 2 min): sinal fraco ou obstruções; a verificação "
                               "só apanha movimentos de mais de {lim} m.", m=round(ruido, 1), lim=round(lim_salto)))
    if lacunas:
        avisos.append(idioma.t("Há {n} falhas nos dados (a maior com {min} min).", n=len(lacunas),
                               min=round(max(x["duracao_s"] for x in lacunas) / 60)))
    if min(ns) < 5:
        avisos.append(idioma.t("Há épocas com menos de 5 satélites GPS (mínimo {n}).", n=min(ns)))
    return {"t0": t0.isoformat(), "intervalo_s": intervalo_s, "n": len(pts), "movimento": movimento,
            "em_movimento_s": em_movimento, "periodos": saida_periodos, "lacunas": lacunas,
            "ns_min": min(ns), "ns_medio": statistics.mean(ns),
            "dispersao_h_m": statistics.median(j["disp"] for j in info),
            "afastamento_max_m": max(hs), "limite_movimento_m": lim_salto,
            "serie": [[round(p[0], 1), round(p[1], 2), round(p[2], 2), round(p[3], 2), p[4]] for p in pts[::passo]],
            "avisos": avisos}


def _conf_spp():
    v = [("pos1-posmode", "single"), ("pos1-navsys", "1"), ("pos1-elmask", "10"), ("pos1-ionoopt", "brdc"),
         ("pos1-tropopt", "saas"), ("pos1-sateph", "brdc"), ("out-solformat", "xyz"), ("out-solstatic", "all"),
         ("out-timesys", "gpst")]
    return "".join(f"{k:<19}={val}\n" for k, val in v)


def _efemerides(sessao, inicio, fim, abrir_url):
    itens = [d for d in sessao.get("descargas") or [] if d.get("tipo") == "efemerides"]
    if itens and all(d.get("estado") == "ok" and d.get("ficheiro") and Path(d["ficheiro"]).is_file() for d in itens):
        return [Path(d["ficheiro"]) for d in itens]
    itens = gnss_descargas.descarregar(gnss_descargas.ficheiros_efemerides(inicio, fim), abrir_url=abrir_url)
    falta = [i for i in itens if i.get("estado") != "ok"]
    if falta:
        raise ValueError(idioma.t("Não foi possível obter as efemérides transmitidas: {lista}",
                                  lista="; ".join(f"{i['nome']} ({i.get('erro', '')})" for i in falta)))
    return [Path(i["ficheiro"]) for i in itens]


def verificar(sessao, pasta_gnss, abrir_url=None):
    c = sessao.get("cabecalho") or {}
    if not c.get("inicio") or not c.get("fim"):
        raise ValueError(idioma.t("A sessão não tem início e fim."))
    inicio, fim = datetime.fromisoformat(c["inicio"]), datetime.fromisoformat(c["fim"])
    if not gnss_rtklib.RNX2RTKP.is_file() and gnss_rtklib.correr is gnss_rtklib._correr_original:
        raise ValueError(idioma.t("Falta o programa de cálculo RTKLIB. Abra a página GNSS com internet: descarrega-se sozinho."))
    navs = _efemerides(sessao, inicio, fim, abrir_url)
    rover = Path(pasta_gnss) / sessao["ficheiro"]
    if not rover.is_file():
        raise ValueError(idioma.t("Não se encontra o RINEX da sessão ({ficheiro}).", ficheiro=sessao["ficheiro"]))
    iv = float(c.get("intervalo") or 1.0)
    if (fim - inicio).total_seconds() >= 1200:    # sessões curtas (rovers): todas as épocas, para haver posições
        iv = max(10.0, iv)
    with tempfile.TemporaryDirectory(prefix="vertice_verificar_") as tmp:
        tmp = Path(tmp)
        if gnss_rtklib._versao(rover) >= 3:
            rov = gnss_rtklib.juntar_rinex([rover], tmp / "rover.rnx", inicio, fim, intervalo=iv, sistemas="G")
        else:
            rov = gnss_rtklib._descomprimido_rinex(rover, tmp / "rover.rnx")
        nav = [gnss_rtklib._descomprimido(n, tmp) for n in navs]
        conf = tmp / "spp.conf"
        conf.write_text(_conf_spp(), "ascii")
        pos = tmp / "spp.pos"
        gnss_rtklib.correr([gnss_rtklib.RNX2RTKP, "-k", conf, "-ti", f"{iv:g}", "-o", pos, rov, *nav], tmp)
        serie = [(t, xyz, ns) for t, xyz, q, ns in gnss_rtklib.ler_serie(pos) if q in (1, 2, 4, 5)]
    r = analisar(serie, iv)
    r["feita"] = datetime.now().replace(microsecond=0).isoformat()
    return r
