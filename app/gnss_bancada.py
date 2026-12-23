"""gnss_bancada.py — Bancada de validação do GNSS: trata uma estação permanente como se fosse um ponto desconhecido,
calcula-a com sessões de várias durações e compara com a coordenada oficial. Corre-se à mão (não faz parte da página):

  python gnss_bancada.py --caso SPC1:2024-06-04:MGIN,EESC --caso MGIN:2024-06-04:SPC1,EESC --horas 1,2,4,24
         [--metodos base,ppp] [--por-dia 4] [--partes] [--sem-rede] [--processos 6] [--csv resultado.csv]

Um caso é ALVO:DIA:ESTAÇÕES. Usa os mesmos gnss_base/gnss_ppp do programa, no Automático, com a antena e a altura do
cabeçalho do RINEX do alvo. As janelas de cada duração (--por-dia) espalham-se pelo dia. --partes junta o controlo por
partes de cada sessão, para se ver se ele acompanha o erro verdadeiro. --sem-rede só usa o que está na cache.
O erro inclui o da própria coordenada oficial e o do modelo de velocidades (iguais em todas as durações).
"""
import argparse
import csv
import math
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path

import gnss_base
import gnss_coord
import gnss_descargas
import gnss_estacoes
import gnss_partes
import gnss_ppp
import gnss_rinex
import gnss_rtklib

CAMPOS = ["alvo", "dia", "metodo", "horas", "inicio", "e", "n", "h", "planta", "sigma_planta", "sigma_h", "dist_km",
          "fixos", "vetores", "partes_planta", "partes_h", "erro"]


def _sem_rede(url, *_, **__):
    raise OSError("sem rede: " + str(url).rsplit("/", 1)[-1])


def rede_do_codigo(cod):
    for rede in ("RBMC", "ReNEP"):
        if any(e["codigo"] == cod for e in gnss_estacoes.estacoes(rede)):
            return rede
    raise ValueError(f"Estação desconhecida: {cod}")


def janelas(dia, horas, por_dia):
    """Inícios espalhados pelo dia, sem sobreposição; um dia inteiro dá uma só janela."""
    livres = int(24 // horas)
    n = max(1, min(por_dia, livres))
    passo = (24 - horas) / (n - 1) if n > 1 else 0
    fim_dia = dia + timedelta(hours=24) - timedelta(seconds=30)
    for k in range(n):
        a = dia + timedelta(hours=k * passo)
        yield a, min(a + timedelta(hours=horas), fim_dia)


def preparar(alvo, dia, estacoes, pasta, abrir_url):
    """Sessão inventada com o RINEX do dia do alvo; (sessão, estação oficial)."""
    rede = rede_do_codigo(alvo)
    a, b = dia, dia + timedelta(hours=24) - timedelta(seconds=30)
    itens = [i for c in [alvo, *estacoes] for i in gnss_descargas.ficheiros_estacao(rede, c, a, b, margem_min=0)]
    desc = gnss_descargas.descarregar(itens + gnss_descargas.ficheiros_efemerides(a, b) + [gnss_descargas.ficheiro_antex()],
                                      abrir_url=abrir_url)
    mal = [d for d in desc if d["estado"] != "ok"]
    if mal:
        raise ValueError("; ".join(f"{d['nome']}: {d['erro']}" for d in mal))
    do_alvo = [Path(d["ficheiro"]) for d in desc if d.get("codigo") == alvo]
    if len(do_alvo) == 1:
        rover = do_alvo[0]
    else:
        rover = gnss_rtklib.juntar_rinex(do_alvo, Path(pasta) / f"{alvo}.rnx", a, b)
    oficial = next(e for e in gnss_estacoes.estacoes(rede) if e["codigo"] == alvo)
    cab = gnss_rinex.ler_cabecalho(rover)
    return {"ficheiro": str(rover), "cabecalho": cab, "altura_antena": cab.get("altura_antena"),
            "estacoes": [{"rede": rede, "codigo": c} for c in estacoes],
            "descargas": [d for d in desc if d.get("codigo") != alvo]}, oficial


def ensaiar(alvo, dia, estacoes, horas, inicio, fim, metodo, partes=False, sem_rede=False):
    linha = dict.fromkeys(CAMPOS)
    linha.update(alvo=alvo, dia=dia.date().isoformat(), metodo=metodo, horas=horas, inicio=inicio.isoformat())
    if sem_rede:
        gnss_ppp.ABRIR_URL = _sem_rede
    try:
        with tempfile.TemporaryDirectory(prefix="vertice_bancada_") as tmp:
            s, of = preparar(alvo, dia, estacoes, tmp, gnss_ppp.ABRIR_URL)
            s["opcoes"] = {"inicio": inicio.isoformat(), "fim": fim.isoformat()}
            r = (gnss_base if metodo == "base" else gnss_ppp).processar(s, tmp)
            e, n = gnss_coord.projetar(of["lat"], of["lon"], r["epsg"])
            linha.update(e=r["e"] - e, n=r["n"] - n, h=r["h"] - of["h"], sigma_planta=math.hypot(*r["sigma_enu"][:2]),
                         sigma_h=r["sigma_enu"][2])
            linha["planta"] = math.hypot(linha["e"], linha["n"])
            if metodo == "base":
                linha.update(dist_km=min(v["dist_km"] for v in r["vetores"]), vetores=len(r["vetores"]),
                             fixos=sum(1 for v in r["vetores"] if v.get("q") == 1))
            if partes:
                try:
                    p = gnss_partes.calcular(dict(s, **{metodo: r}), tmp, metodo)
                    linha.update(partes_planta=p["planta"], partes_h=p["altura"])
                except ValueError:
                    pass                          # sessão curta demais para partir
    except (ValueError, OSError) as x:
        linha["erro"] = str(x)
    return linha


def resumo(linhas):
    """Por método e duração: [método, horas, n, sem solução, mediana e máximo em planta, mediana e máximo em |h|]."""
    out = []
    for m, h in sorted({(l["metodo"], l["horas"]) for l in linhas}):
        g = [l for l in linhas if (l["metodo"], l["horas"]) == (m, h)]
        ok = [l for l in g if l["planta"] is not None]
        pl, al = sorted(l["planta"] for l in ok), sorted(abs(l["h"]) for l in ok)
        med = lambda v: (v[(len(v) - 1) // 2] + v[len(v) // 2]) / 2 if v else None  # noqa: E731
        out.append([m, h, len(ok), len(g) - len(ok), med(pl), pl[-1] if pl else None, med(al), al[-1] if al else None])
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="Bancada de validação do GNSS contra estações permanentes.")
    ap.add_argument("--caso", action="append", required=True, help="ALVO:AAAA-MM-DD:EST1,EST2")
    ap.add_argument("--horas", default="1,2,4,24")
    ap.add_argument("--metodos", default="base,ppp")
    ap.add_argument("--por-dia", type=int, default=4)
    ap.add_argument("--partes", action="store_true")
    ap.add_argument("--sem-rede", action="store_true")
    ap.add_argument("--processos", type=int, default=6)
    ap.add_argument("--csv")
    a = ap.parse_args(argv)
    tarefas = []
    for caso in a.caso:
        alvo, dia, ests = caso.split(":")
        dia = datetime.fromisoformat(dia)
        for h in (float(x) for x in a.horas.split(",")):
            for ini, fim in janelas(dia, h, a.por_dia):
                for m in a.metodos.split(","):
                    if m == "ppp" or ests:
                        tarefas.append((alvo.upper(), dia, [c for c in ests.upper().split(",") if c], h, ini, fim, m,
                                        a.partes, a.sem_rede))
    with ProcessPoolExecutor(max_workers=a.processos) as ex:
        linhas = list(ex.map(ensaiar, *zip(*tarefas)))
    if a.csv:
        with open(a.csv, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, CAMPOS)
            w.writeheader()
            w.writerows(linhas)
    cm = lambda v: "—" if v is None else f"{v * 100:.1f}"  # noqa: E731
    print("método  horas   n  falhas  planta: mediana  máx (cm)   altura: mediana  máx (cm)")
    for m, h, n, f, p1, p2, h1, h2 in resumo(linhas):
        print(f"{m:<7}{h:>5g}{n:>5}{f:>7}{cm(p1):>15}{cm(p2):>10}{cm(h1):>20}{cm(h2):>10}")
    for l in linhas:
        if l["erro"]:
            print("sem solução:", l["alvo"], l["metodo"], l["inicio"], l["erro"][:150])
    return 0


if __name__ == "__main__":
    sys.exit(main())
