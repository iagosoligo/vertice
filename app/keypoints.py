"""
keypoints.py — Gera model keypoints do solo (classe 2) de uma nuvem COPC.

Antes de triangular, o solo é reduzido a um ponto por célula pequena: o ponto
com a cota mediana da célula, o que filtra o ruído da nuvem.
Começa com uma malha grossa de pontos de solo, triangula e vai acrescentando,
em cada triângulo, o ponto de solo mais distante (na vertical) da superfície,
até que nenhum ponto de solo fique fora da tolerância. Grava:
  - <nome>_keypoints_<tol>.txt   ENZ separado por vírgulas (para "Point Files" da superfície)
  - <nome>_keypoints_<tol>.xml   LandXML com o TIN triangulado
  - <nome>_keypoints_<tol>.copc.laz e .json   para ver no visualizador
na pasta C:\\nuvem\\saidas\\<nome>.

Com --zona (JSON com "nome" e "poligono" [[E, N], ...]) só lê os pontos dentro do polígono e tira os triângulos
cujo centro fica fora; os resultados levam "_<nome da zona>" no nome. Com --classes todos usa todos os pontos menos
o ruído (classes 7 e 18), para zonas onde a classificação do solo não serve (montes de terras, nuvens sem classes).

Uso:
    python C:\\nuvem\\app\\keypoints.py C:\\nuvem\\dados\\braganca.copc.laz --tolerancia 0.05
"""

import argparse
import json
import math
import shutil
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

import numpy as np
from scipy.spatial import ConvexHull, Delaunay

import correcoes

RAIZ = Path(__file__).resolve().parent.parent
PASTA_SAIDAS = RAIZ / "saidas"
PONTOS_POR_BLOCO = 15_000_000  # pontos lidos de cada vez, para caber na memória
TAMANHO_LOTE = 2_000_000       # pontos avaliados de cada vez contra o TIN


def milhar(n):
    return f"{n:,}".replace(",", ".")


def decimal(x, casas=3):
    return f"{x:.{casas}f}".replace(".", ",")


# ---------------- Leitura do solo ----------------
def info_nuvem(arquivo):
    exe = shutil.which("pdal")
    if not exe:
        sys.exit("Não encontrei o programa pdal. O ambiente 'nuvem' está ativo?")
    saida = subprocess.run([exe, "info", "--summary", str(arquivo)],
                           capture_output=True, check=True).stdout
    resumo = json.loads(saida)["summary"]
    srs = (resumo.get("srs") or {}).get("wkt") or ""
    return resumo["bounds"], resumo["num_points"], srs


def mediana_por_celula(xyz, celula, x0, y0):
    """Um ponto por célula: o de cota mediana (um ponto real da nuvem)."""
    ix = np.floor((xyz[:, 0] - x0) / celula).astype(np.int64)
    iy = np.floor((xyz[:, 1] - y0) / celula).astype(np.int64)
    chave = ix * (1 << 32) + iy
    ordem = np.lexsort((xyz[:, 2], chave))
    _, inicio, contagem = np.unique(chave[ordem], return_index=True, return_counts=True)
    return xyz[ordem[inicio + contagem // 2]]


CLASSES_RUIDO = (7, 18)


def ler_zona(arquivo):
    """Zona do JSON: (nome, polígono N×2 em coordenadas absolutas)."""
    dados = json.loads(Path(arquivo).read_text("utf-8"))
    if Path(arquivo).name.startswith("vertice_zona_"):     # temporário do servidor: já não faz falta
        try:
            Path(arquivo).unlink()
        except OSError:
            pass
    poli = np.asarray(dados["poligono"], dtype=float)[:, :2]
    if len(poli) >= 2 and np.allclose(poli[0], poli[-1]):
        poli = poli[:-1]
    if len(poli) < 3:
        sys.exit("A zona tem de ter pelo menos 3 vértices.")
    return str(dados.get("nome") or "zona"), poli


def ler_solo(arquivo, celula, zona=None, classes="solo"):
    """Lê só os pontos de solo (ou todos menos o ruído), por blocos, já reduzidos à mediana por célula.
    Com zona (polígono N×2), só a parte da nuvem dentro dela."""
    import pdal

    b, total, srs = info_nuvem(arquivo)
    if zona is not None:
        densidade_toda = total / max((b["maxx"] - b["minx"]) * (b["maxy"] - b["miny"]), 1.0)
        b = dict(b, minx=max(b["minx"], zona[:, 0].min()), maxx=min(b["maxx"], zona[:, 0].max()),
                 miny=max(b["miny"], zona[:, 1].min()), maxy=min(b["maxy"], zona[:, 1].max()))
        if b["minx"] >= b["maxx"] or b["miny"] >= b["maxy"]:
            print(f"A zona não toca nesta nuvem.", flush=True)
            return np.zeros((0, 3)), srs
        total = int(densidade_toda * (b["maxx"] - b["minx"]) * (b["maxy"] - b["miny"]))
    largura, altura = b["maxx"] - b["minx"], b["maxy"] - b["miny"]
    densidade = total / max(largura * altura, 1.0)
    lado = min(max(math.sqrt(PONTOS_POR_BLOCO / densidade), 50.0), 5000.0)
    nx, ny = max(1, math.ceil(largura / lado)), max(1, math.ceil(altura / lado))
    print(f"{'Zona com cerca de' if zona is not None else 'Nuvem com'} {milhar(total)} pontos; "
          f"a ler {'o solo' if classes == 'solo' else 'os pontos (menos o ruído)'} em {nx * ny} bloco(s).", flush=True)
    lista_correcoes = correcoes.ler_correcoes(arquivo)
    if lista_correcoes:
        print(f"A aplicar {len(lista_correcoes)} correção(ões) manual(is) da classificação.", flush=True)
    alterados = 0

    partes = []
    for i in range(nx):
        for j in range(ny):
            x0 = b["minx"] + i * lado
            y0 = b["miny"] + j * lado
            limites = f"([{x0}, {x0 + lado}], [{y0}, {y0 + lado}])"
            etapas = [
                {"type": "readers.copc", "filename": str(arquivo), "bounds": limites},
            ]
            # Sem correções, basta ler o solo; com elas, é preciso ver também o resto
            if not lista_correcoes:
                etapas.append({"type": "filters.range", "limits": "Classification[2:2]" if classes == "solo"
                               else "Classification![7:7],Classification![18:18]"})
            p = pdal.Pipeline(json.dumps({"pipeline": etapas}))
            if p.execute() > 0:
                a = p.arrays[0]
                if lista_correcoes:
                    classe = a["Classification"].astype(np.int16)
                    alterados += correcoes.aplicar(a["X"], a["Y"], a["Z"], classe, lista_correcoes)
                    a = a[classe == 2] if classes == "solo" else a[~np.isin(classe, CLASSES_RUIDO)]
                if len(a) and zona is not None:
                    a = a[correcoes.dentro_do_poligono(a["X"], a["Y"], zona)]
                if len(a):
                    bloco = np.column_stack([a["X"], a["Y"], a["Z"]])
                    partes.append(mediana_por_celula(bloco, celula, b["minx"], b["miny"]))
            print(f"Bloco {i * ny + j + 1} de {nx * ny} lido.", flush=True)

    if lista_correcoes:
        print(f"Correções manuais: {milhar(alterados)} pontos reclassificados.", flush=True)
    if not partes:
        if zona is not None:
            return np.zeros((0, 3)), srs
        sys.exit("A nuvem não tem pontos de solo (classe 2). Ela foi processada com a classificação?")
    xyz = np.vstack(partes)

    # Pontos na fronteira entre blocos podem vir repetidos
    origem = xyz[:, :2].min(axis=0)
    mm = np.round((xyz[:, :2] - origem) * 1000).astype(np.int64)
    chave = mm[:, 0] * (1 << 31) + mm[:, 1]
    _, unicos = np.unique(chave, return_index=True)
    return xyz[np.sort(unicos)], srs


# ---------------- Várias nuvens (projeto) ----------------
def chaves_celula(xy, tamanho):
    ix = np.floor(xy[:, 0] / tamanho).astype(np.int64)
    iy = np.floor(xy[:, 1] / tamanho).astype(np.int64)
    return ix * (1 << 32) + iy


def mediana_por_chave(chaves, z):
    ordem = np.lexsort((z, chaves))
    unicas, inicio, contagem = np.unique(chaves[ordem], return_index=True, return_counts=True)
    return unicas, z[ordem[inicio + contagem // 2]]


def combinar(solos, nomes, cobertura):
    """Junta o solo de várias nuvens por prioridade (a primeira manda).

    Cada nuvem só contribui nas células de 'cobertura' metros onde nenhuma nuvem
    mais prioritária tem solo. Nas células em comum, mede a diferença de cota,
    o que mostra se as aquisições estão bem coregistradas.
    """
    partes = [solos[0]]
    ocupadas = np.unique(chaves_celula(solos[0][:, :2], cobertura))
    comparacoes = []
    for xyz, nome in zip(solos[1:], nomes[1:]):
        chaves = chaves_celula(xyz[:, :2], cobertura)
        livre = ~np.isin(chaves, ocupadas)

        # Comparação com o que já está junto, nas células em comum
        junto = np.vstack(partes)
        k_a, z_a = mediana_por_chave(chaves_celula(junto[:, :2], cobertura), junto[:, 2])
        k_b, z_b = mediana_por_chave(chaves, xyz[:, 2])
        comuns, ia, ib = np.intersect1d(k_a, k_b, return_indices=True)
        if len(comuns) >= 20:
            dz = z_b[ib] - z_a[ia]
            mediana = float(np.median(dz))
            dispersao = float(1.4826 * np.median(np.abs(dz - mediana)))
            comparacoes.append({"nuvem": nome, "celulas": int(len(comuns)),
                                "diferenca": round(mediana, 4), "dispersao": round(dispersao, 4)})
            print(f"Comparação {nome} com as nuvens anteriores: {milhar(len(comuns))} células em comum, "
                  f"diferença mediana {decimal(mediana * 100, 1)} cm, dispersão {decimal(dispersao * 100, 1)} cm.",
                  flush=True)
        else:
            print(f"Comparação {nome}: quase sem sobreposição com as nuvens anteriores.", flush=True)

        partes.append(xyz[livre])
        print(f"{nome}: {milhar(int(livre.sum()))} de {milhar(len(xyz))} pontos de solo usados "
              f"(o resto já estava coberto).", flush=True)
        ocupadas = np.union1d(ocupadas, np.unique(chaves[livre]))
    return np.vstack(partes), comparacoes


# ---------------- Refinamento do TIN ----------------
def interpolar(tri, z_vertices, pts):
    """Cota do TIN em cada ponto (NaN fora da triangulação) e índice do triângulo."""
    simplex = tri.find_simplex(pts)
    zt = np.full(len(pts), np.nan)
    ok = np.flatnonzero(simplex >= 0)
    for ini in range(0, len(ok), TAMANHO_LOTE):
        k = ok[ini:ini + TAMANHO_LOTE]
        s = simplex[k]
        T = tri.transform[s]
        b = np.einsum("ijk,ik->ij", T[:, :2, :], pts[k] - T[:, 2, :])
        pesos = np.column_stack([b, 1.0 - b.sum(axis=1)])
        zt[k] = (z_vertices[tri.simplices[s]] * pesos).sum(axis=1)
    return zt, simplex


def refinar(pts, z, tolerancia, malha, max_iteracoes=80):
    """Devolve os índices dos keypoints, o TIN final e o erro máximo."""
    n = len(pts)
    sel = np.zeros(n, dtype=bool)

    # Casco convexo, para todos os pontos ficarem dentro do TIN
    sel[ConvexHull(pts).vertices] = True

    # Um ponto por célula da malha inicial: o mais perto do centro da célula
    ix = np.floor(pts[:, 0] / malha).astype(np.int64)
    iy = np.floor(pts[:, 1] / malha).astype(np.int64)
    d = (pts[:, 0] - (ix + 0.5) * malha) ** 2 + (pts[:, 1] - (iy + 0.5) * malha) ** 2
    celula = ix * (iy.max() + 1) + iy
    ordem = np.lexsort((d, celula))
    _, primeiros = np.unique(celula[ordem], return_index=True)
    sel[ordem[primeiros]] = True

    erro_max = float("inf")
    for it in range(1, max_iteracoes + 1):
        idx = np.flatnonzero(sel)
        tri = Delaunay(pts[idx])
        cand = np.flatnonzero(~sel)
        if len(cand) == 0:
            erro_max = 0.0
            break
        zt, simplex = interpolar(tri, z[idx], pts[cand])
        dentro = ~np.isnan(zt)
        cand, simplex, erro = cand[dentro], simplex[dentro], np.abs(z[cand][dentro] - zt[dentro])
        erro_max = float(erro.max()) if len(erro) else 0.0
        print(f"Iteração {it}: {milhar(len(idx))} keypoints, erro máximo {decimal(erro_max)} m",
              flush=True)

        fora = erro > tolerancia
        if not fora.any():
            break
        # O pior ponto de cada triângulo entra no TIN
        c, s, e = cand[fora], simplex[fora], erro[fora]
        ordem = np.lexsort((-e, s))
        _, primeiros = np.unique(s[ordem], return_index=True)
        sel[c[ordem[primeiros]]] = True
    else:
        print(f"Aviso: parei ao fim de {max_iteracoes} iterações sem atingir a tolerância.", flush=True)

    idx = np.flatnonzero(sel)
    return idx, Delaunay(pts[idx]), erro_max


def faces_validas(pts_kp, simplices, aresta_max, zona_local=None):
    """Tira triângulos com lados longos (vãos sem solo) e, com zona, os de centro fora dela; orienta no
    sentido anti-horário."""
    a, b, c = (pts_kp[simplices[:, k]] for k in range(3))
    lados = np.column_stack([
        np.linalg.norm(a - b, axis=1), np.linalg.norm(b - c, axis=1), np.linalg.norm(c - a, axis=1)
    ])
    manter = lados.max(axis=1) <= aresta_max
    if zona_local is not None:
        centro = (a + b + c) / 3
        manter &= correcoes.dentro_do_poligono(centro[:, 0], centro[:, 1], zona_local)
    faces = simplices[manter].copy()
    a, b, c = (pts_kp[faces[:, k]] for k in range(3))
    horario = ((b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])) < 0
    faces[horario] = faces[horario][:, [0, 2, 1]]
    return faces


# ---------------- Gravação ----------------
def gravar_xyz(arquivo, e, n, z):
    np.savetxt(arquivo, np.column_stack([e, n, z]), fmt="%.3f", delimiter=",")


def gravar_copc(arquivo, e, n, z, srs):
    import pdal

    pontos = np.zeros(len(e), dtype=[("X", "<f8"), ("Y", "<f8"), ("Z", "<f8")])
    pontos["X"], pontos["Y"], pontos["Z"] = e, n, z
    etapa = {"type": "writers.copc", "filename": str(arquivo),
             "scale_x": 0.001, "scale_y": 0.001, "scale_z": 0.001}
    if srs:
        etapa["a_srs"] = srs
    pdal.Pipeline(json.dumps({"pipeline": [etapa]}), arrays=[pontos]).execute()


def gravar_landxml(arquivo, nome, e, n, z, faces):
    agora = datetime.now()
    with open(arquivo, "w", encoding="utf-8", newline="\n") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n')
        f.write('<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2" '
                f'date="{agora:%Y-%m-%d}" time="{agora:%H:%M:%S}">\n')
        f.write('  <Units><Metric areaUnit="squareMeter" linearUnit="meter" volumeUnit="cubicMeter" '
                'temperatureUnit="celsius" pressureUnit="milliBars" angularUnit="decimal degrees" '
                'directionUnit="decimal degrees"/></Units>\n')
        f.write('  <Application name="Nuvens de pontos" version="0.1"/>\n')
        f.write(f'  <Surfaces>\n    <Surface name="{nome}">\n      <Definition surfType="TIN">\n')
        f.write("        <Pnts>\n")
        # LandXML usa a ordem norte, este, cota
        f.writelines(f'          <P id="{i}">{nn:.3f} {ee:.3f} {zz:.3f}</P>\n'
                     for i, (ee, nn, zz) in enumerate(zip(e, n, z), start=1))
        f.write("        </Pnts>\n        <Faces>\n")
        f.writelines(f"          <F>{a} {b} {c}</F>\n" for a, b, c in faces + 1)
        f.write("        </Faces>\n      </Definition>\n    </Surface>\n  </Surfaces>\n</LandXML>\n")


# ---------------- Programa ----------------
def main():
    ap = argparse.ArgumentParser(description="Gera model keypoints do solo de uma ou várias nuvens COPC.")
    ap.add_argument("nuvens", nargs="+",
                    help="Arquivo(s) .copc.laz; com vários, a ordem é a prioridade (o primeiro manda)")
    ap.add_argument("--nome", help="Nome dos resultados (padrão: nome da nuvem)")
    ap.add_argument("--pasta", help="Pasta onde gravar os resultados (padrão: saidas\\<nome>)")
    ap.add_argument("--cobertura", type=float, default=1.0,
                    help="Com várias nuvens: célula (m) onde uma nuvem prioritária exclui as outras")
    ap.add_argument("--tolerancia", type=float, default=0.05, help="Tolerância vertical em metros")
    ap.add_argument("--malha", type=float, default=10.0, help="Malha inicial em metros")
    ap.add_argument("--aresta", type=float, default=20.0,
                    help="Lado máximo de triângulo no LandXML, em metros")
    ap.add_argument("--celula", type=float, default=None,
                    help="Célula da mediana prévia, em metros (padrão: tolerância x 10, mín. 0,2)")
    ap.add_argument("--zona", help="JSON com a zona: {\"nome\": ..., \"poligono\": [[E, N], ...]}")
    ap.add_argument("--classes", choices=["solo", "todos"], default="solo",
                    help="solo = só a classe 2 (padrão); todos = todos menos o ruído (7 e 18)")
    args = ap.parse_args()
    zona_nome, zona = ler_zona(args.zona) if args.zona else ("", None)

    arquivos = [Path(n) for n in args.nuvens]
    for arquivo in arquivos:
        if not arquivo.is_file():
            sys.exit(f"Arquivo não encontrado: {arquivo}")
    limpo = lambda a: a.name.replace(".copc.laz", "").replace(".laz", "").replace(".las", "")
    nome = args.nome or limpo(arquivos[0])
    celula = args.celula or max(args.tolerancia * 10, 0.2)
    rotulo_tol = f"{args.tolerancia * 100:g}cm".replace(".", "_")
    pasta = Path(args.pasta) if args.pasta else PASTA_SAIDAS / nome
    if zona is not None:
        nome += "_" + "".join(ch if ch.isalnum() or ch in "-" else "_" for ch in zona_nome).strip("_")[:40]
    if args.classes == "todos":
        nome += "_todos"
    pasta.mkdir(parents=True, exist_ok=True)

    inicio = time.time()
    print(f"Tolerância {decimal(args.tolerancia)} m, malha inicial {args.malha:g} m, "
          f"mediana em células de {celula:g} m.", flush=True)
    solos, srs = [], ""
    for arquivo in arquivos:
        if len(arquivos) > 1:
            print(f"A ler {limpo(arquivo)}...", flush=True)
        xyz_nuvem, srs_nuvem = ler_solo(arquivo, celula, zona, args.classes)
        if len(xyz_nuvem) or not len(solos):
            solos.append(xyz_nuvem)
        srs = srs or srs_nuvem
    solos = [x for x in solos if len(x)] or solos
    if len(solos[0]) < 3:
        sys.exit("A zona não tem pontos " + ("de solo (classe 2). Experimente \"todos menos o ruído\"."
                                             if args.classes == "solo" else "suficientes."))
    comparacoes = []
    if len(solos) > 1:
        xyz, comparacoes = combinar(solos, [limpo(a) for a in arquivos], args.cobertura)
    else:
        xyz = solos[0]
    origem = xyz[:, :2].min(axis=0)
    pts = xyz[:, :2] - origem  # coordenadas locais, mais estáveis para a triangulação
    print(f"{milhar(len(xyz))} pontos de {'solo' if args.classes == 'solo' else 'terreno'} após a mediana. "
          "A refinar o TIN...", flush=True)

    idx, tri, erro_max = refinar(pts, xyz[:, 2], args.tolerancia, args.malha)
    faces = faces_validas(pts[idx], tri.simplices, args.aresta, None if zona is None else zona - origem)

    e = xyz[idx, 0]
    n = xyz[idx, 1]
    z = xyz[idx, 2]
    arq_txt = pasta / f"{nome}_keypoints_{rotulo_tol}.txt"
    arq_xml = pasta / f"{nome}_keypoints_{rotulo_tol}.xml"
    gravar_xyz(arq_txt, e, n, z)
    gravar_landxml(arq_xml, f"{nome}_keypoints_{rotulo_tol}", e, n, z, faces)
    gravar_copc(pasta / f"{nome}_keypoints_{rotulo_tol}.copc.laz", e, n, z, srs)
    minutos = (time.time() - inicio) / 60
    ficha = {
        "tolerancia": args.tolerancia, "malha": args.malha, "aresta": args.aresta, "celula": celula,
        "keypoints": int(len(idx)), "pontos_solo": int(len(xyz)), "erro_max": round(erro_max, 4),
        "triangulos": int(len(faces)), "minutos": round(minutos, 1),
        "gerado_em": datetime.now().isoformat(timespec="minutes"),
        "nuvens": [limpo(a) for a in arquivos], "comparacoes": comparacoes, "classes": args.classes,
    }
    if zona is not None:
        ficha["zona"] = {"nome": zona_nome, "poligono": [[round(float(x), 3), round(float(y), 3)] for x, y in zona]}
    (pasta / f"{nome}_keypoints_{rotulo_tol}.json").write_text(json.dumps(ficha, indent=2), "utf-8")

    print(f"Pasta: {pasta}")
    print(f"Concluído: {milhar(len(idx))} keypoints de {milhar(len(xyz))} pontos de "
          f"{'solo' if args.classes == 'solo' else 'terreno'} "
          f"({decimal(100 * len(idx) / len(xyz), 1)}%), erro máximo {decimal(erro_max)} m, "
          f"{milhar(len(faces))} triângulos, {decimal(minutos, 1)} min.")


if __name__ == "__main__":
    main()
