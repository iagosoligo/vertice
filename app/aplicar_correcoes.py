"""
aplicar_correcoes.py — Grava as correções manuais da classificação dentro da nuvem COPC.

Os keypoints já usam as correções sem este passo; isto serve para a visualização
por classificação mostrar o resultado. A nuvem é regravada num temporário e só
substitui a original no fim, se tudo correr bem.

Uso:
    python C:\\nuvem\\app\\aplicar_correcoes.py C:\\nuvem\\dados\\slam_1.copc.laz [outra.copc.laz ...]
"""

import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import pdal

import correcoes


def milhar(n):
    return f"{n:,}".replace(",", ".")


def srs_da_nuvem(arquivo):
    exe = shutil.which("pdal")
    if not exe:
        return ""
    saida = subprocess.run([exe, "info", "--summary", str(arquivo)], capture_output=True).stdout
    try:
        return (json.loads(saida)["summary"].get("srs") or {}).get("wkt") or ""
    except (ValueError, KeyError):
        return ""


def aplicar_numa_nuvem(arquivo):
    lista = correcoes.ler_correcoes(arquivo)
    nome = arquivo.name.replace(".copc.laz", "")
    if not lista:
        print(f"{nome}: sem correções, nada a fazer.", flush=True)
        return 0

    print(f"{nome}: a ler a nuvem...", flush=True)
    leitura = pdal.Pipeline(json.dumps({"pipeline": [{"type": "readers.copc", "filename": str(arquivo)}]}))
    leitura.execute()
    pontos = leitura.arrays[0]
    srs = srs_da_nuvem(arquivo)

    classe = pontos["Classification"].astype(np.int16)
    alterados = correcoes.aplicar(pontos["X"], pontos["Y"], pontos["Z"], classe, lista)
    pontos["Classification"] = classe.astype(pontos["Classification"].dtype)
    print(f"{nome}: {len(lista)} correção(ões), {milhar(alterados)} pontos reclassificados. A gravar...",
          flush=True)

    temporario = arquivo.with_name(f"{nome}.a_processar.copc.laz")
    etapa = {"type": "writers.copc", "filename": str(temporario),
             "scale_x": 0.001, "scale_y": 0.001, "scale_z": 0.001}
    if srs:
        etapa["a_srs"] = srs
    try:
        pdal.Pipeline(json.dumps({"pipeline": [etapa]}), arrays=[pontos]).execute()
        os.replace(temporario, arquivo)
    finally:
        if temporario.exists():
            temporario.unlink()
    return alterados


def main():
    if len(sys.argv) < 2:
        sys.exit("Indique a(s) nuvem(ns) .copc.laz.")
    inicio = time.time()
    total = 0
    for caminho in sys.argv[1:]:
        arquivo = Path(caminho)
        if not arquivo.is_file():
            sys.exit(f"Arquivo não encontrado: {arquivo}")
        total += aplicar_numa_nuvem(arquivo)
    minutos = (time.time() - inicio) / 60
    tempo = f"{minutos:.1f}".replace(".", ",")
    print(f"Concluído: {milhar(total)} pontos reclassificados em {len(sys.argv) - 1} nuvem(ns), {tempo} min.")


if __name__ == "__main__":
    main()
