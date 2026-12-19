"""
afinar.py — Afina a classificação de solo de uma nuvem COPC já processada.

Não volta a correr o SMRF/CSF: parte da classificação que existe e corrige-a, em minutos.
  1. Superfície local robusta: em cada zona (7×7 células) o terreno é uma superfície quadrática
     que ignora o que está por cima. Pontos de solo mais de LIMIAR acima dela deixam de ser solo
     (entulho, material, vegetação baixa). Por ser curva, segue as cristas e os pés de talude.
  2. Cor (se houver RGB): pontos verdes mais de 6 cm acima do terreno deixam de ser solo.
  3. Recuperar: pontos que ficaram de fora mas estão colados à superfície final voltam a solo.
  4. As correções manuais (.correcoes.json) aplicam-se por cima de tudo.

A nuvem original (como saiu do processamento) é guardada em dados\\originais na primeira vez.
Voltar a afinar parte sempre dessa original, por isso pode experimentar limiares à vontade;
--repor devolve a original.

Uso:
    python C:\\nuvem\\app\\afinar.py C:\\nuvem\\dados\\slam_1.copc.laz [--limiar 0.15] [--verde 0.08]
           [--recuperar 0.04] [--celula 0] [--sem-cor] [--repor]
"""

import argparse
import json
import math
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

import numpy as np
from scipy import ndimage as ndi
import idioma

PASTA_ORIGINAIS = "originais"


def milhar(n):
    return f"{n:,}".replace(",", ".")


def decimal(x, casas=2):
    return f"{x:.{casas}f}".replace(".", ",")


def aviso(texto):
    print(texto, flush=True)


# ---------------------------------------------------------------- algoritmo
def grelha(x, y, z, sel, cel, perc, x0, y0, W, H):
    """Percentil da cota por célula (só os pontos de sel); NaN onde não há pontos."""
    i = ((x[sel] - x0) / cel).astype(np.int64)
    j = ((y[sel] - y0) / cel).astype(np.int64)
    k = j * W + i
    zs = z[sel]
    ordem = np.lexsort((zs, k))
    k, zs = k[ordem], zs[ordem]
    todas = np.arange(W * H)
    ini = np.searchsorted(k, todas)
    fim = np.searchsorted(k, todas, side="right")
    n = fim - ini
    tem = n > 0
    G = np.full(W * H, np.nan)
    G[tem] = zs[(ini + np.floor((n - 1) * perc).astype(np.int64))[tem]]
    return G.reshape(H, W)


def nucleo_quadratico(n):
    """Pesos (Savitzky-Golay 2D) para o valor no centro de uma superfície quadrática ajustada
    à janela n×n. Ao contrário de um plano, segue as cristas e os pés de talude."""
    r = n // 2
    yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
    A = np.stack([np.ones(n * n), xx.ravel(), yy.ravel(), xx.ravel() ** 2, (xx * yy).ravel(), yy.ravel() ** 2], 1)
    return np.linalg.pinv(A)[0].reshape(n, n)


def superficie(x, y, z, sel, cel, x0, y0, W, H, janela=7, iteracoes=4, lim_cel=0.10):
    """Superfície local robusta: em cada janela ajusta-se uma superfície quadrática (segue cristas
    e taludes); as células que ficam acima dela são trocadas pela própria superfície, e repete-se,
    para que entulho e vegetação não a puxem para cima. Devolve a cota da superfície em cada ponto."""
    P = superficie_grelha(x, y, z, sel, cel, x0, y0, W, H, janela, iteracoes, lim_cel)
    return interpolar(P, x, y, cel, x0, y0, W, H)


def interpolar(P, x, y, cel, x0, y0, W, H):
    fx = (x - x0) / cel - 0.5
    fy = (y - y0) / cel - 0.5
    i0 = np.clip(np.floor(fx).astype(np.int64), 0, W - 2)
    j0 = np.clip(np.floor(fy).astype(np.int64), 0, H - 2)
    ax = np.clip(fx - i0, 0, 1)
    ay = np.clip(fy - j0, 0, 1)
    return (P[j0, i0] * (1 - ax) * (1 - ay) + P[j0, i0 + 1] * ax * (1 - ay)
            + P[j0 + 1, i0] * (1 - ax) * ay + P[j0 + 1, i0 + 1] * ax * ay)


def superficie_grelha(x, y, z, sel, cel, x0, y0, W, H, janela=7, iteracoes=4, lim_cel=0.10):
    """A mesma superfície, como grelha (linha j = y0 + (j+0,5)·cel, coluna i = x0 + (i+0,5)·cel)."""
    K = nucleo_quadratico(janela)
    G = grelha(x, y, z, sel, cel, 0.5, x0, y0, W, H)
    vazio = np.isnan(G)
    if vazio.all():
        raise ValueError(idioma.t("não há pontos de solo"))
    idx = ndi.distance_transform_edt(vazio, return_distances=False, return_indices=True)
    G = G[tuple(idx)]
    G = ndi.median_filter(G, size=3)
    S = G.copy()
    for _ in range(iteracoes):
        P = ndi.correlate(S, K, mode="nearest")
        S = np.where(S - P > lim_cel, P, G)
    return ndi.correlate(S, K, mode="nearest")


def celula_automatica(x, y, solo):
    """~60 pontos de solo por célula, entre 25 cm (SLAM, muito densa) e 1 m."""
    x0, y0 = x.min(), y.min()
    W = int((x.max() - x0)) + 1
    k = ((y[solo] - y0).astype(np.int64)) * W + (x[solo] - x0).astype(np.int64)
    ocupadas = max(len(np.unique(k)), 1)
    densidade = solo.sum() / ocupadas          # pontos de solo por m² onde há solo
    return float(np.clip(math.sqrt(60.0 / max(densidade, 1e-6)), 0.25, 1.0)), densidade


def afinar(x, y, z, classe, rgb=None, limiar=0.15, verde=0.08, recuperar=0.04, celula=0.0):
    """Devolve a nova classificação e um resumo. Só mexe nas classes 1 e 2; o ruído (7) fica."""
    solo = classe == 2
    if not solo.any():
        raise ValueError(idioma.t("A nuvem não tem pontos de solo (classe 2)."))
    cel_auto, densidade = celula_automatica(x, y, solo)
    cel = celula if celula > 0 else cel_auto
    x0, y0 = x.min() - cel, y.min() - cel
    W = int((x.max() - x0) / cel) + 3
    H = int((y.max() - y0) / cel) + 3
    resumo = {"celula_m": round(cel, 3), "densidade_solo": round(float(densidade), 1),
              "solo_antes": int(solo.sum())}
    aviso(f"Solo com {milhar(int(densidade))} pontos/m²: superfície em células de {decimal(cel)} m.")

    zg = superficie(x, y, z, solo, cel, x0, y0, W, H)
    acima = solo & (z - zg > limiar)
    solo &= ~acima
    resumo["acima_do_terreno"] = int(acima.sum())
    aviso(f"{milhar(int(acima.sum()))} pontos acima do terreno deixam de ser solo.")

    e_verde = None
    if rgb is not None:
        r, g, b = (c.astype(np.float32) for c in rgb)
        soma = r + g + b + 1e-6
        e_verde = (2 * g - r - b) / soma > verde
        veg = solo & e_verde & (z - zg > 0.06)
        solo &= ~veg
        resumo["vegetacao"] = int(veg.sum())
        aviso(f"{milhar(int(veg.sum()))} pontos de vegetação acima do chão deixam de ser solo.")

    zg = superficie(x, y, z, solo, cel, x0, y0, W, H)
    rec = (~solo) & (classe != 7) & (np.abs(z - zg) < recuperar)
    if e_verde is not None:
        rec &= ~e_verde
    solo |= rec
    resumo["recuperados"] = int(rec.sum())
    aviso(f"{milhar(int(rec.sum()))} pontos colados ao terreno voltam a ser solo.")

    nova = classe.copy()
    nova[(classe == 2) & ~solo] = 1
    nova[solo] = 2
    resumo["solo_depois"] = int(solo.sum())
    return nova, resumo


# ---------------------------------------------------------------- nuvem
def srs_da_nuvem(arquivo):
    exe = shutil.which("pdal")
    if not exe:
        return ""
    saida = subprocess.run([exe, "info", "--summary", str(arquivo)], capture_output=True).stdout
    try:
        return (json.loads(saida)["summary"].get("srs") or {}).get("wkt") or ""
    except (ValueError, KeyError):
        return ""


def caminhos(arquivo):
    nome = arquivo.name[: -len(".copc.laz")]
    original = arquivo.parent / PASTA_ORIGINAIS / arquivo.name
    ficha = arquivo.with_name(f"{nome}.afinamento.json")
    return nome, original, ficha


def ler_json(arquivo):
    try:
        return json.loads(arquivo.read_text("utf-8"))
    except (OSError, ValueError):
        return None


def guardar_original(arquivo):
    """Na primeira vez (ou se a nuvem foi reprocessada depois do último afinamento),
    a nuvem atual passa a ser a original de referência."""
    nome, original, ficha = caminhos(arquivo)
    f = ler_json(ficha)
    atual = arquivo.stat()
    ainda_e_nossa = (f and original.is_file() and abs(f.get("mtime_resultado", 0) - atual.st_mtime) < 1
                     and f.get("tamanho_resultado") == atual.st_size)
    if not ainda_e_nossa:
        original.parent.mkdir(exist_ok=True)
        aviso(f"{nome}: a guardar a classificação original em dados\\{PASTA_ORIGINAIS}...")
        temporario = original.with_name(original.name + ".a_copiar")
        shutil.copy2(arquivo, temporario)
        os.replace(temporario, original)
    return original


def repor(arquivo):
    nome, original, ficha = caminhos(arquivo)
    if not original.is_file():
        sys.exit(f"{nome}: não há original guardada; a nuvem nunca foi afinada.")
    temporario = arquivo.with_name(f"{nome}.a_processar.copc.laz")
    shutil.copy2(original, temporario)
    os.replace(temporario, arquivo)
    ficha.unlink(missing_ok=True)
    print(f"Concluído: {nome} voltou à classificação original.", flush=True)


def afinar_nuvem(arquivo, args):
    import pdal

    import correcoes

    nome, _, ficha = caminhos(arquivo)
    original = guardar_original(arquivo)

    aviso(f"{nome}: a ler a nuvem...")
    leitura = pdal.Pipeline(json.dumps({"pipeline": [{"type": "readers.copc", "filename": str(original)}]}))
    leitura.execute()
    pontos = leitura.arrays[0]
    del leitura
    srs = srs_da_nuvem(original)
    aviso(f"{nome}: {milhar(len(pontos))} pontos lidos.")

    x = np.ascontiguousarray(pontos["X"], dtype=np.float64)
    y = np.ascontiguousarray(pontos["Y"], dtype=np.float64)
    z = np.ascontiguousarray(pontos["Z"], dtype=np.float64)
    classe = pontos["Classification"].astype(np.int16)

    rgb = None
    nomes = pontos.dtype.names
    if not args.sem_cor and all(c in nomes for c in ("Red", "Green", "Blue")) and pontos["Red"].max() > 0:
        rgb = (pontos["Red"], pontos["Green"], pontos["Blue"])
    else:
        aviso(f"{nome}: sem cor; o filtro da vegetação não é usado.")

    nova, resumo = afinar(x, y, z, classe, rgb, args.limiar, args.verde, args.recuperar, args.celula)
    del x, y, z

    lista = correcoes.ler_correcoes(arquivo)
    if lista:
        n = correcoes.aplicar(pontos["X"], pontos["Y"], pontos["Z"], nova, lista)
        resumo["correcoes_manuais"] = int(n)
        aviso(f"{nome}: {len(lista)} correção(ões) manual(is) aplicada(s) por cima ({milhar(n)} pontos).")
    pontos["Classification"] = nova.astype(pontos["Classification"].dtype)

    aviso(f"{nome}: a gravar a nuvem afinada...")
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

    atual = arquivo.stat()
    resumo.update({"limiar_m": args.limiar, "verde": args.verde, "recuperar_m": args.recuperar,
                   "cor": rgb is not None, "afinado_em": datetime.now().isoformat(timespec="seconds"),
                   "mtime_resultado": atual.st_mtime, "tamanho_resultado": atual.st_size})
    ficha.write_text(json.dumps(resumo, ensure_ascii=False, indent=2), "utf-8")
    return resumo


def main():
    ap = argparse.ArgumentParser(description="Afina a classificação de solo de nuvens COPC já processadas.")
    ap.add_argument("nuvens", nargs="+")
    ap.add_argument("--limiar", type=float, default=0.15, help="altura acima do terreno que deixa de ser solo (m)")
    ap.add_argument("--verde", type=float, default=0.08, help="índice de verde a partir do qual é vegetação")
    ap.add_argument("--recuperar", type=float, default=0.04, help="distância ao terreno para voltar a solo (m)")
    ap.add_argument("--celula", type=float, default=0.0, help="célula da superfície (m); 0 = automática")
    ap.add_argument("--sem-cor", action="store_true", help="não usar o filtro da vegetação")
    ap.add_argument("--repor", action="store_true", help="voltar à classificação original")
    args = ap.parse_args()

    inicio = time.time()
    tirados = recuperados = 0
    for caminho in args.nuvens:
        arquivo = Path(caminho)
        if not arquivo.is_file():
            sys.exit(f"Arquivo não encontrado: {arquivo}")
        if args.repor:
            repor(arquivo)
            continue
        r = afinar_nuvem(arquivo, args)
        tirados += r["acima_do_terreno"] + r.get("vegetacao", 0)
        recuperados += r["recuperados"]
    if not args.repor:
        minutos = (time.time() - inicio) / 60
        print(f"Concluído: {milhar(tirados)} pontos deixaram de ser solo e {milhar(recuperados)} voltaram a solo, "
              f"em {decimal(minutos, 1)} min.", flush=True)


if __name__ == "__main__":
    main()
