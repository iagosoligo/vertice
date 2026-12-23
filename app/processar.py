"""
processar.py — Prepara uma nuvem de pontos para o visualizador.

Remove ruído, classifica o solo (classe 2) e grava em COPC com resolução
milimétrica na pasta C:\\nuvem\\dados.

Nuvens grandes (mais de 15 milhões de pontos) são processadas em blocos, vários ao mesmo
tempo, um por núcleo do processador:
  1. A nuvem é lida aos bocados (pouca memória) e repartida em células de 15×15 m, gravadas
     sem compressão numa pasta temporária. Fica-se a saber quantos pontos há em cada célula.
     Cada célula é depois rareada: guarda-se à parte um ponto por cubo de 5 cm (o
     "representante") e, para cada ponto, o índice do seu representante.
  2. A área é dividida em blocos com cerca de 4 milhões de pontos (mais pequenos onde a nuvem
     é densa).
  3. Cada bloco lê os representantes com uma margem à volta (o SMRF/CSF precisa de ver o
     terreno vizinho) e corre os mesmos filtros de sempre sobre eles. A classe passa depois
     para todos os pontos do miolo, lidos aos bocados. A memória depende da área e não do
     número de pontos, por isso nuvens muito densas (laser fixo, 600 milhões de pontos num
     edifício) também passam. Não há costuras nem pontos repetidos entre blocos.
  4. Os miolos juntam-se e grava-se o COPC final. Se a nuvem não couber na memória, o COPC é
     gravado pelo untwine (do PDAL), que trabalha em disco.
O número de blocos em simultâneo depende dos núcleos e da memória livre.

Uso (no Miniforge Prompt, com o ambiente "nuvem" ativo):
    python C:\\nuvem\\app\\processar.py "caminho\\da\\nuvem.las" --tipo drone
    python C:\\nuvem\\app\\processar.py "nuvem.laz" --tipo mls --nome trecho_A
    python C:\\nuvem\\app\\processar.py "nuvem.laz" --tipo tls --epsg 3763
    python C:\\nuvem\\app\\processar.py "nuvem.laz" --tipo mls --nucleos 8    (forçar n.º de núcleos)
    python C:\\nuvem\\app\\processar.py "nuvem.laz" --tipo mls --sem-blocos   (modo antigo, tudo de uma vez)
"""

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
import unicodedata
from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait
from pathlib import Path

import numpy as np
import pdal

import nuvem_formatos

PASTA_DADOS = Path(__file__).resolve().parent.parent / "dados"

# ---- Processamento em blocos
MINIMO_PARA_BLOCOS = 15_000_000   # abaixo disto processa-se tudo de uma vez (é rápido na mesma)
PONTOS_POR_BLOCO = 4_000_000      # alvo de pontos no miolo de cada bloco (antes de rarear)
LADO_INICIAL = 240.0              # m; os blocos começam assim e dividem-se em 4 enquanto forem densos
LADO_MINIMO = 15.0                # m; abaixo disto não se divide mais (a margem passaria a pesar demais)
CELULA = 15.0                     # m; lado das células em que a nuvem é repartida no 1.º passo
PONTOS_POR_LEITURA = 2_000_000    # a nuvem é lida aos bocados deste tamanho (pouca memória)
# Memória estimada por ponto lido (com margem) num bloco a processar: a leitura, as cópias do
# miolo e os filtros sobre os pontos rareados. Sem rarear, os filtros pesam muito mais.
BYTES_POR_PONTO = 220
BYTES_POR_PONTO_SEM_RAREAR = 400
# Com as células rareadas: memória por representante lido (filtros, normais) e, à parte, a
# dos bocados de pontos do miolo que se classificam e gravam.
BYTES_POR_REPRESENTANTE = 400
# Gravação final em memória: a nuvem junta (numpy) mais a cópia que o PDAL faz para o COPC.
VEZES_MEMORIA_GRAVAR = 2.5
VOXEL_CHAVE_Z = 10_000_000        # posições em Z na chave dos cubos (chega para 500 km a 5 cm)
# Dimensões criadas pelos filtros que não vão para o ficheiro final (só ocupariam espaço nos temporários)
DIMENSOES_TEMPORARIAS = ("NormalX", "NormalY", "NormalZ", "Curvature", "ClusterID",
                         "Eigenvalue0", "Eigenvalue1", "Eigenvalue2", "HeightAboveGround")

# Predefinições por tipo de dado.
# "drone": SMRF, calibrada com a nuvem de Bragança (3Dsurvey); verticalidade e remoção de
#   ilhas tiram os pés das paredes e os fragmentos soltos que a fotogrametria deixa.
# "mls"/"tls": CSF (simulação de pano) + filtro de verticalidade, que tira do solo
#   as faces quase verticais (lados de carros, pés de muros) que o filtro deixa passar.
PREDEFINICOES = {
    "drone": {
        "descricao": "Fotogrametria de drone",
        "outlier": {"mean_k": 8, "multiplier": 3.0},
        "algoritmo": "smrf",
        "limiar": 0.5,        # m acima da superfície provisória que ainda conta como solo
        "resolucao": 1.0,     # m (célula do SMRF ou malha do pano do CSF)
        "rigidez": 2,         # só CSF: 1 relevo íngreme, 2 ondulado, 3 plano
        "janela": 18.0,       # só SMRF: maior objeto (m) que o filtro consegue tirar do solo
        "verticalidade": 0.5, # 0 = desligado; senão, solo com NormalZ abaixo disto deixa de ser solo
        "ilha": 2.0,          # m²; grupos de solo soltos menores que isto deixam de ser solo (0 = desligado)
        # m; nos blocos, os filtros correm sobre um ponto por cubo deste lado e a classe passa
        # depois para todos os pontos do cubo (0 = desligado, classifica ponto a ponto)
        "rarear": 0.05,
    },
    "mls": {
        "descricao": "LiDAR móvel terrestre",
        # 3.0: com 2.5 os pontos esparsos longe da trajetória eram marcados como ruído
        "outlier": {"mean_k": 12, "multiplier": 3.0},
        "algoritmo": "csf",
        "limiar": 0.15,
        "resolucao": 0.5,
        "rigidez": 2,
        "janela": 18.0,
        "verticalidade": 0.5,
        # Desligado: longe da trajetória o solo é esparso e seria cortado em "ilhas" falsas
        "ilha": 0.0,
        "rarear": 0.05,
    },
    "tls": {
        "descricao": "Laser scanner fixo",
        "outlier": {"mean_k": 12, "multiplier": 3.0},
        "algoritmo": "csf",
        "limiar": 0.15,
        "resolucao": 0.5,
        "rigidez": 2,
        "janela": 18.0,
        "verticalidade": 0.5,
        "ilha": 0.0,
        "rarear": 0.05,
    },
}


def nome_seguro(texto):
    """Tira acentos e espaços para o nome do arquivo de saída."""
    sem_acento = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9_-]+", "_", sem_acento).strip("_").lower() or "nuvem"


def milhar(n):
    return f"{n:,}".replace(",", ".")


def aviso(texto):
    print(texto, flush=True)


def ler_cabecalho(arquivo, leitor="readers.las"):
    """Número de pontos, caixa e sistema de coordenadas, só pelo cabeçalho (é rápido)."""
    info = pdal.Pipeline(json.dumps({"pipeline": [
        {"type": leitor, "filename": str(arquivo), "count": 0}]}))
    info.execute()
    meta = info.metadata
    if isinstance(meta, str):
        meta = json.loads(meta)
    m = meta["metadata"][leitor]
    if isinstance(m, list):
        m = m[0]
    srs = ""
    if isinstance(m.get("srs"), dict):
        srs = m["srs"].get("wkt") or m["srs"].get("compoundwkt") or ""
    srs = srs or m.get("comp_spatialreference") or m.get("spatialreference") or ""
    return {"count": int(m["count"]), "minx": m["minx"], "maxx": m["maxx"],
            "miny": m["miny"], "maxy": m["maxy"], "minz": m.get("minz", 0.0), "srs": srs}


def densidade_media(entrada):
    """Pontos por m² na caixa da nuvem (só pelo cabeçalho, é rápido)."""
    try:
        m = ler_cabecalho(entrada)
        area = max((m["maxx"] - m["minx"]) * (m["maxy"] - m["miny"]), 1.0)
        return m["count"] / area
    except Exception:  # sem cabeçalho legível, usa um valor típico de drone
        return 150.0


def montar_filtros(tipo, op, densidade):
    """Os filtros de ruído e solo, iguais no modo antigo e em cada bloco.
    op: opções efetivas (predefinição do tipo + o que foi alterado)."""
    p = PREDEFINICOES[tipo]
    etapas = [
        # Algumas nuvens (SLAM, fotogrametria) vêm sem número de retorno; os filtros
        # de solo só consideram retornos válidos, por isso marcamos como retorno único.
        {"type": "filters.assign", "value": [
            "Classification = 1",
            "ReturnNumber = 1 WHERE ReturnNumber == 0",
            "NumberOfReturns = 1 WHERE NumberOfReturns == 0",
        ]},
        {"type": "filters.elm"},
        {"type": "filters.outlier", "method": "statistical", **p["outlier"]},
    ]
    if op["algoritmo"] == "csf":
        etapas.append({
            "type": "filters.csf",
            "ignore": "Classification[7:7]",
            "resolution": op["resolucao"],
            "rigidness": int(op["rigidez"]),
            "threshold": op["limiar"],
            "smooth": True,
            "iterations": 500,
        })
    else:
        etapas.append({
            "type": "filters.smrf",
            "ignore": "Classification[7:7]",
            "cell": op["resolucao"],
            "threshold": op["limiar"],
            "slope": 0.15,
            "window": op["janela"],
            "scalar": 1.25,
        })
    if op["verticalidade"] > 0:
        # Normais calculadas só entre os pontos de solo; superfícies quase verticais saem do solo
        etapas.append({"type": "filters.normal", "knn": 16, "where": "Classification == 2"})
        etapas.append({"type": "filters.assign", "value":
                       f"Classification = 1 WHERE Classification == 2 && NormalZ < {op['verticalidade']}"})
    if op["ilha"] > 0:
        # Agrupa o solo por proximidade (0,5 m em 3D); grupos pequenos e soltos,
        # típicos de ruído a flutuar ou restos de paredes, deixam de ser solo.
        minimo = max(20, int(op["ilha"] * densidade * 0.5))
        etapas.append({"type": "filters.cluster", "tolerance": 0.5, "min_points": minimo,
                       "is3d": True, "where": "Classification == 2"})
        etapas.append({"type": "filters.assign", "value":
                       "Classification = 1 WHERE Classification == 2 && ClusterID == 0"})
    return etapas


def escritor_copc(saida, srs=""):
    etapa = {"type": "writers.copc", "filename": str(saida),
             "scale_x": 0.001, "scale_y": 0.001, "scale_z": 0.001}
    if srs:
        etapa["a_srs"] = srs
    return etapa


def montar_pipeline(entrada, saida, tipo, epsg, op):
    """Modo antigo: a nuvem inteira num só pipeline."""
    leitor = {"type": "readers.las", "filename": str(entrada),
              # Só é usado se o arquivo não tiver sistema de coordenadas gravado
              "default_srs": f"EPSG:{epsg}"}
    densidade = densidade_media(entrada) if op["ilha"] > 0 else 0.0
    return {"pipeline": [leitor, *montar_filtros(tipo, op, densidade), escritor_copc(saida)]}


# ---------------------------------------------------------------- processamento em blocos
def memoria_livre():
    """Memória RAM livre em bytes (Windows e Linux). None se não se conseguir saber."""
    try:
        if os.name == "nt":
            import ctypes

            class Estado(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
            e = Estado()
            e.dwLength = ctypes.sizeof(Estado)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(e))
            return int(e.ullAvailPhys)
        return os.sysconf("SC_AVPHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    except Exception:
        return None


def margem_dos_filtros(op):
    """Margem (m) à volta de cada bloco: o filtro de solo tem de ver o terreno vizinho para
    decidir bem junto à borda. No SMRF é a janela (maior objeto a tirar); no CSF, 10 m chegam."""
    return max(10.0, float(op["janela"])) if op["algoritmo"] == "smrf" else 12.0


def repartir_em_celulas(entrada, epsg, pasta, cab):
    """Lê a nuvem aos bocados e grava cada ponto no ficheiro da sua célula (CELULA × CELULA m).
    Usa pouca memória: nunca tem mais do que PONTOS_POR_LEITURA pontos carregados.
    Devolve a origem da grelha, o tipo de dados dos pontos e a contagem por célula."""
    x0, y0 = math.floor(cab["minx"]), math.floor(cab["miny"])
    leitor = pdal.Pipeline(json.dumps({"pipeline": [
        {"type": "readers.las", "filename": str(entrada), "default_srs": f"EPSG:{epsg}"}]}))
    try:
        pedacos = leitor.iterator(chunk_size=PONTOS_POR_LEITURA)
    except AttributeError:  # PDAL para Python muito antigo: lê tudo de uma vez
        leitor.execute()
        pedacos = iter(leitor.arrays)
    contagem = {}
    tipo = None
    lidos, proximo_aviso = 0, 0.1
    for pts in pedacos:
        if not len(pts):
            continue
        if tipo is None:
            tipo = pts.dtype
        elif pts.dtype != tipo:
            pts = pts.astype(tipo)
        ci = ((pts["X"] - x0) // CELULA).astype(np.int64)
        cj = ((pts["Y"] - y0) // CELULA).astype(np.int64)
        chave = ci * 1_000_000 + cj
        ordem = np.argsort(chave, kind="stable")
        chave, pts = chave[ordem], pts[ordem]
        cortes = np.flatnonzero(np.diff(chave)) + 1
        for ini_, fim_ in zip(np.r_[0, cortes], np.r_[cortes, len(chave)]):
            k = int(chave[ini_])
            celula = (k // 1_000_000, k % 1_000_000)
            with open(pasta / f"c_{celula[0]}_{celula[1]}.bin", "ab") as f:
                pts[ini_:fim_].tofile(f)
            contagem[celula] = contagem.get(celula, 0) + int(fim_ - ini_)
        lidos += len(pts)
        if cab["count"] and lidos / cab["count"] >= proximo_aviso:
            aviso(f"    lidos {lidos / cab['count'] * 100:.0f}% ({milhar(lidos)} pontos)")
            proximo_aviso += 0.1
    del leitor
    return (x0, y0), tipo, contagem


def celulas_na_caixa(origem, a, b, c, d):
    """Células (i, j) que tocam a caixa [a, b[ × [c, d[."""
    x0, y0 = origem
    i0, i1 = int((a - x0) // CELULA), int(math.ceil((b - x0) / CELULA))
    j0, j1 = int((c - y0) // CELULA), int(math.ceil((d - y0) / CELULA))
    return [(i, j) for i in range(i0, i1) for j in range(j0, j1)]


def dividir_em_blocos(origem, contagem, margem):
    """Divide a área em blocos: começam com LADO_INICIAL e partem-se em 4 enquanto tiverem mais
    de PONTOS_POR_BLOCO pontos. As contagens são exatas (vêm do 1.º passo). Os blocos alinham com
    as células, por isso cada célula pertence a um só bloco e nenhum ponto fica de fora."""
    x0, y0 = origem
    if not contagem:
        return []
    imax = max(i for i, _ in contagem) + 1
    jmax = max(j for _, j in contagem) + 1
    passo = int(round(LADO_INICIAL / CELULA))  # células por lado do bloco inicial (16)

    def contar(i0, i1, j0, j1):
        return sum(n for (i, j), n in contagem.items() if i0 <= i < i1 and j0 <= j < j1)

    blocos = []

    def partir(i0, i1, j0, j1):
        n = contar(i0, i1, j0, j1)
        if n == 0:
            return
        if n > PONTOS_POR_BLOCO and (i1 - i0) > 1:
            mi, mj = (i0 + i1) // 2, (j0 + j1) // 2
            for sub in ((i0, mi, j0, mj), (mi, i1, j0, mj), (i0, mi, mj, j1), (mi, i1, mj, j1)):
                if sub[0] < sub[1] and sub[2] < sub[3]:
                    partir(*sub)
            return
        caixa = (x0 + i0 * CELULA, x0 + i1 * CELULA, y0 + j0 * CELULA, y0 + j1 * CELULA)
        a, b, c, d = caixa
        vizinhas = celulas_na_caixa(origem, a - margem, b + margem, c - margem, d + margem)
        blocos.append({"caixa": caixa, "estimados": n,
                       "com_margem": sum(contagem.get(cel, 0) for cel in vizinhas),
                       "celulas": [cel for cel in vizinhas if cel in contagem],
                       "miolo": [(i, j) for i in range(i0, i1) for j in range(j0, j1) if (i, j) in contagem]})

    for bi in range(0, imax, passo):
        for bj in range(0, jmax, passo):
            partir(bi, bi + passo, bj, bj + passo)
    # Os mais pesados primeiro: assim não fica um bloco grande sozinho no fim
    blocos.sort(key=lambda b: -b["estimados"])
    return blocos


def processar_bloco(tarefa):
    """Corre num processo à parte (um por núcleo). Lê o bloco com margem, aplica os filtros e
    guarda só o miolo num ficheiro .npy temporário."""
    inicio = time.time()
    a, b, c, d = tarefa["caixa"]
    m = tarefa["margem"]
    tipo = np.dtype([tuple(campo) for campo in tarefa["tipo"]])
    partes = [np.fromfile(Path(tarefa["pasta"]) / f"c_{i}_{j}.bin", dtype=tipo) for i, j in tarefa["celulas"]]
    pts = np.concatenate(partes) if partes else None
    del partes
    if pts is not None and len(pts):
        x, y = pts["X"], pts["Y"]
        pts = pts[(x >= a - m) & (x < b + m) & (y >= c - m) & (y < d + m)]
    if pts is None or not len(pts):
        return {"indice": tarefa["indice"], "pontos": 0, "segundos": time.time() - inicio}
    x, y = pts["X"], pts["Y"]
    if not np.any((x >= a) & (x < b) & (y >= c) & (y < d)):
        return {"indice": tarefa["indice"], "pontos": 0, "segundos": time.time() - inicio}

    # Rarear: um representante por cubo de lado "rarear"; os filtros correm só sobre eles.
    voxel = tarefa["rarear"]
    inverso = None
    entrada_filtros = pts
    if voxel > 0 and len(pts) > 1000:
        x0, y0, z0 = x.min(), y.min(), pts["Z"].min()
        i = ((x - x0) / voxel).astype(np.int64)
        j = ((y - y0) / voxel).astype(np.int64)
        k = ((pts["Z"] - z0) / voxel).astype(np.int64)
        chave = (i * (int(j.max()) + 1) + j) * (int(k.max()) + 1) + k
        del i, j, k
        _, primeiro, inverso = np.unique(chave, return_index=True, return_inverse=True)
        del chave
        from numpy.lib import recfunctions
        entrada_filtros = recfunctions.append_fields(
            pts[primeiro], "IndiceRep", np.arange(len(primeiro), dtype=np.int64), usemask=False)
        del primeiro

    try:
        p = pdal.Pipeline(json.dumps({"pipeline": tarefa["filtros"]}), arrays=[entrada_filtros])
        p.execute()
        saida = p.arrays[0]
        del p
    except Exception:
        if len(entrada_filtros) > 5000:
            raise
        # Meia dúzia de pontos soltos na borda da nuvem: os filtros de solo não funcionam
        # com tão poucos; ficam como "não classificado".
        saida = entrada_filtros.copy()
        saida["Classification"] = 1
    representantes = len(entrada_filtros)
    del entrada_filtros

    if inverso is None:
        pts = saida
    else:
        # A classe de cada representante passa para todos os pontos do seu cubo
        classe = np.ones(representantes, dtype=pts["Classification"].dtype)
        classe[saida["IndiceRep"]] = saida["Classification"]
        pts = pts.copy()
        pts["Classification"] = classe[inverso.ravel()]
        del saida, classe, inverso

    x, y = pts["X"], pts["Y"]
    miolo = pts[(x >= a) & (x < b) & (y >= c) & (y < d)]
    from numpy.lib import recfunctions
    nomes = [k for k in miolo.dtype.names if k not in DIMENSOES_TEMPORARIAS]
    miolo = recfunctions.repack_fields(miolo[nomes])
    np.save(tarefa["destino"], miolo)
    return {"indice": tarefa["indice"], "pontos": len(miolo), "lidos": len(pts),
            "representantes": representantes, "segundos": time.time() - inicio}


def chave_voxel(pts, cx0, cy0, z0, voxel, nlado):
    """Chave do cubo (lado "voxel") de cada ponto, numa grelha alinhada com a célula de origem
    (cx0, cy0) e com a cota mínima da nuvem: os cubos nunca atravessam duas células."""
    i = np.clip(((pts["X"] - cx0) / voxel).astype(np.int64), 0, nlado - 1)
    j = np.clip(((pts["Y"] - cy0) / voxel).astype(np.int64), 0, nlado - 1)
    k = np.clip(((pts["Z"] - z0) / voxel).astype(np.int64), 0, VOXEL_CHAVE_Z - 1)
    return (i * nlado + j) * VOXEL_CHAVE_Z + k


def rarear_celula(tarefa):
    """Corre num processo à parte. Lê a célula aos bocados e grava:
      r_i_j.bin — um representante por cubo (o 1.º ponto do cubo, com todos os campos);
      v_i_j.bin — para cada ponto da célula, o índice (int32) do seu representante.
    Usa pouca memória: só um bocado de pontos e os representantes."""
    tipo = np.dtype([tuple(campo) for campo in tarefa["tipo"]])
    pasta = Path(tarefa["pasta"])
    i, j = tarefa["celula"]
    x0, y0 = tarefa["origem"]
    cx0, cy0 = x0 + i * CELULA, y0 + j * CELULA
    voxel = tarefa["voxel"]
    nlado = max(1, int(math.ceil(CELULA / voxel - 1e-9)))
    pts = np.memmap(pasta / f"c_{i}_{j}.bin", dtype=tipo, mode="r")
    n = len(pts)
    chaves, reps = [], []
    for s in range(0, n, PONTOS_POR_LEITURA):
        p = np.array(pts[s:s + PONTOS_POR_LEITURA])
        u, primeiro = np.unique(chave_voxel(p, cx0, cy0, tarefa["z0"], voxel, nlado), return_index=True)
        chaves.append(u)
        reps.append(p[primeiro])
        del p
    # O 1.º de cada cubo na ordem do ficheiro (os bocados estão por ordem)
    unicas, primeiro = np.unique(np.concatenate(chaves), return_index=True)
    np.concatenate(reps)[primeiro].tofile(pasta / f"r_{i}_{j}.bin")
    del chaves, reps, primeiro
    with open(pasta / f"v_{i}_{j}.bin", "wb") as f:
        for s in range(0, n, PONTOS_POR_LEITURA):
            p = np.array(pts[s:s + PONTOS_POR_LEITURA])
            np.searchsorted(unicas, chave_voxel(p, cx0, cy0, tarefa["z0"], voxel, nlado)).astype(np.int32).tofile(f)
            del p
    del pts
    return {"celula": (i, j), "representantes": len(unicas)}


def gravar_parte(pts, destino, formato, las):
    """Grava um bocado do miolo: .npy (junta-se em memória no fim) ou .las (para o untwine)."""
    if formato == "npy":
        np.save(destino + ".npy", pts)
        return
    etapa = {"type": "writers.las", "filename": destino + ".las", "minor_version": 4,
             "dataformat_id": las["formato"], "scale_x": 0.001, "scale_y": 0.001, "scale_z": 0.001,
             "offset_x": las["offset"][0], "offset_y": las["offset"][1], "offset_z": las["offset"][2]}
    if las["srs"]:
        etapa["a_srs"] = las["srs"]
    pdal.Pipeline(json.dumps({"pipeline": [etapa]}), arrays=[pts]).execute()


def processar_bloco_rareado(tarefa):
    """Corre num processo à parte. Os filtros correm sobre os representantes do bloco com margem
    (já rareados por célula); a classe passa depois para os pontos do miolo, lidos aos bocados."""
    inicio = time.time()
    a, b, c, d = tarefa["caixa"]
    m = tarefa["margem"]
    pasta = Path(tarefa["pasta"])
    tipo = np.dtype([tuple(campo) for campo in tarefa["tipo"]])
    partes, posicao = [], {}
    total = 0
    for i, j in tarefa["celulas"]:
        r = np.fromfile(pasta / f"r_{i}_{j}.bin", dtype=tipo)
        posicao[(i, j)] = (total, len(r))
        total += len(r)
        partes.append(r)
    if not total:
        return {"indice": tarefa["indice"], "pontos": 0, "segundos": time.time() - inicio}
    from numpy.lib import recfunctions
    reps = recfunctions.append_fields(np.concatenate(partes), "IndiceRep",
                                      np.arange(total, dtype=np.int64), usemask=False)
    del partes
    x, y = reps["X"], reps["Y"]
    reps = reps[(x >= a - m) & (x < b + m) & (y >= c - m) & (y < d + m)]
    try:
        p = pdal.Pipeline(json.dumps({"pipeline": tarefa["filtros"]}), arrays=[reps])
        p.execute()
        saida = p.arrays[0]
        del p
    except Exception:
        if len(reps) > 5000:
            raise
        # Meia dúzia de pontos soltos na borda da nuvem: ficam como "não classificado".
        saida = reps.copy()
        saida["Classification"] = 1
    representantes = len(reps)
    del reps
    classe = np.ones(total, dtype=tipo["Classification"])
    classe[saida["IndiceRep"]] = saida["Classification"]
    del saida

    escritos, parte = 0, 0
    for i, j in tarefa["miolo"]:
        ini, nrep = posicao[(i, j)]
        da_celula = classe[ini:ini + nrep]
        pts = np.memmap(pasta / f"c_{i}_{j}.bin", dtype=tipo, mode="r")
        indice = np.memmap(pasta / f"v_{i}_{j}.bin", dtype=np.int32, mode="r")
        for s in range(0, len(pts), PONTOS_POR_LEITURA):
            bocado = np.array(pts[s:s + PONTOS_POR_LEITURA])
            bocado["Classification"] = da_celula[np.asarray(indice[s:s + PONTOS_POR_LEITURA])]
            gravar_parte(bocado, f"{tarefa['destino']}_{parte:05d}", tarefa["formato"], tarefa["las"])
            escritos += len(bocado)
            parte += 1
            del bocado
        del pts, indice
        # Os pontos completos do miolo já não fazem falta (as margens dos vizinhos usam só os
        # representantes): liberta-se o disco logo.
        for nome in (f"c_{i}_{j}.bin", f"v_{i}_{j}.bin"):
            try:
                (pasta / nome).unlink()
            except OSError:
                pass
    return {"indice": tarefa["indice"], "pontos": escritos, "representantes": representantes,
            "segundos": time.time() - inicio}


def preparar_sem_classificar(entrada, temporario, epsg, cab, forcar_untwine=False):
    """Só passa a nuvem a COPC, sem filtros (nem ruído nem solo): na memória se couber, senão com o untwine."""
    n_cab = cab["count"] if cab else 0
    orcamento, _ = orcamento_de_memoria()
    untwine = caminho_untwine()
    if untwine and (forcar_untwine or n_cab * BYTES_POR_PONTO_SEM_RAREAR > orcamento):
        aviso("A gravar o COPC com o untwine (em disco)...")
        pasta = Path(temporario).with_name(Path(temporario).name + ".tmp")
        try:
            gravar_com_untwine(entrada, temporario, pasta)
        finally:
            shutil.rmtree(pasta, ignore_errors=True)
        return ler_cabecalho(temporario)["count"], {"modo": "sem_classificar", "untwine": True}
    aviso("A gravar o COPC (sem classificar)...")
    leitor = {"type": "readers.las", "filename": str(entrada), "default_srs": f"EPSG:{epsg}"}
    p = pdal.Pipeline(json.dumps({"pipeline": [leitor, escritor_copc(temporario)]}))
    try:
        n = p.execute()
    except MemoryError:
        raise falta_de_memoria("ao gravar o COPC") from None
    return n, {"modo": "sem_classificar"}


def caminho_untwine():
    """O untwine (grava COPC em disco, com pouca memória) vem no ambiente Python do programa."""
    for c in (Path(sys.prefix) / "Library" / "bin" / "untwine.exe", Path(sys.prefix) / "bin" / "untwine"):
        if c.is_file():
            return str(c)
    return shutil.which("untwine")


def gravar_com_untwine(pasta_las, saida, pasta_tmp):
    """Junta os .las da pasta num COPC, com o untwine. Mostra o progresso de 10 em 10%."""
    pasta_tmp.mkdir(parents=True, exist_ok=True)
    comando = [caminho_untwine(), "--files", str(pasta_las), "--output_dir", str(saida),
               "--temp_dir", str(pasta_tmp), "--progress_debug"]
    proc = subprocess.Popen(comando, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                            encoding="utf-8", errors="replace",
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    ultimas, proximo = [], 10
    for linha in proc.stdout:
        linha = linha.strip()
        if not linha:
            continue
        ultimas = (ultimas + [linha])[-15:]
        num = re.search(r"(\d+(?:\.\d+)?)\s*%", linha)
        if num and float(num.group(1)) >= proximo:
            aviso(f"    untwine: {float(num.group(1)):.0f}%")
            proximo = (int(float(num.group(1))) // 10 + 1) * 10
    codigo = proc.wait()
    if codigo != 0 or not Path(saida).is_file():
        livre = shutil.disk_usage(pasta_tmp).free / 1e9
        raise RuntimeError(f"O untwine não conseguiu gravar o COPC final (código {codigo & 0xFFFFFFFF:#x}, "
                           f"{livre:.0f} GB livres no disco temporário):\n" + "\n".join(ultimas[-6:]))


def memoria_do_bloco(bloco, rarear):
    if rarear > 0 and "reps_com_margem" in bloco:
        return max(bloco["reps_com_margem"], 1e5) * BYTES_POR_REPRESENTANTE + PONTOS_POR_LEITURA * 200
    return max(bloco["com_margem"], 1e5) * (BYTES_POR_PONTO if rarear > 0 else BYTES_POR_PONTO_SEM_RAREAR)


def orcamento_de_memoria():
    """Memória que os blocos podem usar ao mesmo tempo (75% da livre no arranque)."""
    livre = memoria_livre()
    return (livre * 0.75 if livre else 8 * 1024 ** 3), livre


def formatar_tempo(segundos):
    if segundos < 90:
        return f"{segundos:.0f} s"
    if segundos < 5400:
        return f"{segundos / 60:.0f} min"
    return f"{segundos / 3600:.1f} h".replace(".", ",")


def falta_de_memoria(etapa):
    return RuntimeError(
        f"Faltou memória {etapa}. Feche outros programas e tente de novo; se continuar, "
        "aumente o \"rarear\" (por exemplo --rarear 0.1) para os filtros trabalharem com menos pontos.")


def processar_em_blocos(entrada, temporario, tipo_levantamento, epsg, op, cab, nucleos_pedidos,
                        forcar_untwine=False):
    pasta = temporario.with_name(temporario.name.replace(".copc.laz", "_blocos"))
    if pasta.exists():
        shutil.rmtree(pasta, ignore_errors=True)  # restos de um processamento interrompido
    pasta.mkdir(parents=True)
    try:
        # 1. Repartir em células, lendo a nuvem aos bocados
        aviso("1/4 A ler a nuvem e repartir em células de 15 m...")
        t = time.time()
        origem, tipo, contagem = repartir_em_celulas(entrada, epsg, pasta, cab)
        if tipo is None:
            raise RuntimeError("A nuvem não tem pontos.")
        srs = cab["srs"] or f"EPSG:{epsg}"
        aviso(f"    {len(contagem)} células com pontos, em {formatar_tempo(time.time() - t)}.")
        rarear = float(op.get("rarear") or 0)
        orcamento, livre = orcamento_de_memoria()
        # No máximo, todos os núcleos menos 2 (para o Windows, o programa e o visualizador)
        nucleos_max = max(1, int(nucleos_pedidos) if nucleos_pedidos else (os.cpu_count() or 4) - 2)
        descricao_tipo = [list(campo) for campo in tipo.descr]

        # 1b. Rarear cada célula (um representante por cubo), vários núcleos em paralelo
        reps = {}
        if rarear > 0:
            aviso(f"    a rarear as células (um ponto por cubo de {rarear * 100:g} cm)...")
            t = time.time()
            z0 = math.floor(float(cab.get("minz") or 0.0))
            em_paralelo = max(1, min(nucleos_max, int(orcamento // (1.5 * 1024 ** 3)), len(contagem)))
            tarefas_celulas = [{"pasta": str(pasta), "tipo": descricao_tipo, "celula": cel,
                                "origem": origem, "z0": z0, "voxel": rarear} for cel in contagem]
            try:
                with ProcessPoolExecutor(max_workers=em_paralelo) as executor:
                    for r in executor.map(rarear_celula, tarefas_celulas):
                        reps[tuple(r["celula"])] = r["representantes"]
            except MemoryError:
                raise falta_de_memoria("ao rarear as células") from None
            total_reps = sum(reps.values())
            aviso(f"    {milhar(total_reps)} representantes ({total_reps / max(cab['count'], 1) * 100:.1f}% "
                  f"dos pontos), em {formatar_tempo(time.time() - t)}.")

        # 2. Dividir em blocos
        aviso("2/4 A dividir em blocos...")
        margem = margem_dos_filtros(op)
        blocos = dividir_em_blocos(origem, contagem, margem)
        for bl in blocos:
            if reps:
                bl["reps_com_margem"] = sum(reps.get(cel, 0) for cel in bl["celulas"])
        nucleos = max(1, min(nucleos_max, len(blocos)))

        # Gravação final: em memória (como sempre) ou, se a nuvem não couber, com o untwine
        precisa = cab["count"] * tipo.itemsize * VEZES_MEMORIA_GRAVAR
        disponivel = (livre or 16 * 1024 ** 3) * 0.6
        usar_untwine = bool(reps) and (forcar_untwine or precisa > disponivel)
        if usar_untwine and not caminho_untwine():
            if precisa > (livre or 16 * 1024 ** 3):
                raise RuntimeError(
                    f"A nuvem precisa de cerca de {precisa / 1024 ** 3:.0f} GB para gravar o COPC em "
                    "memória e falta o untwine no Python do programa. Reinstale o Vértice ou instale-o "
                    "no ambiente (conda install -c conda-forge untwine).")
            aviso("    Atenção: falta o untwine; o COPC final é gravado em memória (pode faltar).")
            usar_untwine = False
        pasta_las = pasta / "las"
        if usar_untwine:
            pasta_las.mkdir()
            if precisa > disponivel:
                aviso(f"    A nuvem não cabe na memória para gravar de uma vez (precisaria de cerca de "
                      f"{precisa / 1024 ** 3:.0f} GB): o COPC final será gravado pelo untwine, em disco.")
            else:
                aviso("    O COPC final será gravado pelo untwine, em disco (pedido com --untwine).")
        las = {"formato": 7 if "Red" in tipo.names else 6, "srs": srs,
               "offset": [math.floor(cab["minx"]), math.floor(cab["miny"]),
                          math.floor(float(cab.get("minz") or 0.0))]}
        area = len(contagem) * CELULA * CELULA
        densidade = cab["count"] / max(area, 1.0)
        filtros = montar_filtros(tipo_levantamento, op, densidade)
        aviso(f"    {len(blocos)} blocos, margem de {margem:g} m, até {nucleos} em simultâneo, "
              f"conforme a memória ({os.cpu_count()} núcleos lógicos"
              + (f", {livre / 1024 ** 3:.0f} GB de memória livre" if livre else "") + ")"
              + (f"; filtros sobre um ponto por cubo de {rarear * 100:g} cm." if rarear > 0 else "."))

        # 3. Processar os blocos em paralelo
        aviso(f"3/4 A processar os blocos (ruído, solo)...")
        if reps:
            funcao = processar_bloco_rareado
            tarefas = [{"indice": k, "caixa": bl["caixa"], "margem": margem, "celulas": bl["celulas"],
                        "miolo": bl["miolo"], "pasta": str(pasta), "tipo": descricao_tipo,
                        "filtros": filtros, "formato": "las" if usar_untwine else "npy", "las": las,
                        "destino": str((pasta_las if usar_untwine else pasta) / f"bloco_{k:05d}")}
                       for k, bl in enumerate(blocos)]
        else:  # sem rarear: como antes, o bloco inteiro com margem em memória
            funcao = processar_bloco
            tarefas = [{"indice": k, "caixa": bl["caixa"], "margem": margem, "celulas": bl["celulas"],
                        "pasta": str(pasta), "tipo": descricao_tipo, "filtros": filtros, "rarear": rarear,
                        "destino": str(pasta / f"bloco_{k:05d}.npy")}
                       for k, bl in enumerate(blocos)]
        t = time.time()
        feitos, pontos_feitos, lidos, representantes = 0, 0, 0, 0
        total_estimado = max(sum(bl["estimados"] for bl in blocos), 1.0)
        # Os blocos são lançados enquanto couberem na memória: os pesados correm sozinhos ou
        # poucos de cada vez, os leves muitos ao mesmo tempo.
        por_lancar = list(range(len(tarefas)))  # já vêm do mais pesado para o mais leve
        a_correr = {}  # futuro -> (índice, memória reservada)
        with ProcessPoolExecutor(max_workers=nucleos) as executor:
            while por_lancar or a_correr:
                usada = sum(mem for _, mem in a_correr.values())
                k = 0
                while k < len(por_lancar) and len(a_correr) < nucleos:
                    idx = por_lancar[k]
                    mem = memoria_do_bloco(blocos[idx], rarear)
                    if not a_correr or usada + mem <= orcamento:
                        a_correr[executor.submit(funcao, tarefas[idx])] = (idx, mem)
                        usada += mem
                        por_lancar.pop(k)
                    else:
                        break  # não cabe agora: espera que acabe algum (sem passar à frente dos pesados)
                feitos_agora, _ = wait(list(a_correr), return_when=FIRST_COMPLETED)
                for futuro in feitos_agora:
                    a_correr.pop(futuro)
                    try:
                        r = futuro.result()  # se um bloco falhar, o erro aparece aqui e para tudo
                    except MemoryError:
                        raise falta_de_memoria("ao processar um bloco") from None
                    feitos += 1
                    pontos_feitos += blocos[r["indice"]]["estimados"]
                    lidos += r.get("lidos", 0)
                    representantes += r.get("representantes", 0)
                    decorrido = time.time() - t
                    fracao = min(pontos_feitos / total_estimado, 0.999)
                    falta = decorrido * (1 - fracao) / fracao if fracao > 0.02 else None
                    aviso(f"    Bloco {feitos}/{len(blocos)} ({fracao * 100:.0f}%), "
                          f"{len(a_correr) + 1} em simultâneo"
                          + (f" — faltam cerca de {formatar_tempo(falta)}" if falta else ""))
        aviso(f"    blocos processados em {formatar_tempo(time.time() - t)}."
              + (f" Filtros sobre {representantes / max(lidos, 1) * 100:.0f}% dos pontos lidos."
                 if rarear > 0 and lidos else ""))

        # 4. Juntar e gravar
        aviso("4/4 A juntar os blocos e gravar o COPC final...")
        t = time.time()
        if usar_untwine:
            if not any(pasta_las.glob("*.las")):
                raise RuntimeError("Nenhum bloco tinha pontos. A nuvem está vazia?")
            for f in pasta.glob("*.bin"):  # as margens já não fazem falta: liberta o disco
                f.unlink()
            gravar_com_untwine(pasta_las, temporario, pasta / "untwine_tmp")
            n = ler_cabecalho(temporario)["count"]
        else:
            partes = [np.load(f, mmap_mode="r") for f in sorted(pasta.glob("bloco_*.npy"))]
            if not partes:
                raise RuntimeError("Nenhum bloco tinha pontos. A nuvem está vazia?")
            nomes = partes[0].dtype.names
            try:
                todos = np.concatenate([np.asarray(pt[list(nomes)]) if pt.dtype.names != nomes else pt
                                        for pt in partes])
                del partes
                n = len(todos)
                pdal.Pipeline(json.dumps({"pipeline": [escritor_copc(temporario, srs)]}),
                              arrays=[todos]).execute()
                del todos
            except MemoryError:
                raise falta_de_memoria("ao gravar o COPC final") from None
        aviso(f"    gravado em {formatar_tempo(time.time() - t)}.")
        if n != cab["count"]:
            aviso(f"Atenção: a entrada tinha {milhar(cab['count'])} pontos e a saída tem {milhar(n)}.")
        else:
            aviso(f"Conferência: {milhar(n)} pontos à entrada e à saída.")
        return n, {"blocos": len(blocos), "nucleos": nucleos, "margem_m": margem, "rarear_m": rarear,
                   "untwine": usar_untwine}
    finally:
        shutil.rmtree(pasta, ignore_errors=True)


def main():
    parser = argparse.ArgumentParser(description="Prepara uma nuvem para o visualizador (LAS/LAZ, E57, PTX, PTS, PLY, PCD, XYZ).")
    parser.add_argument("entrada", help="Arquivo de entrada (.las, .laz, .e57, .ptx, .pts, .ply, .pcd, .xyz, .txt, .csv)")
    parser.add_argument("--tipo", choices=PREDEFINICOES.keys(), required=True,
                        help="drone, mls ou tls")
    parser.add_argument("--nome", help="Nome da nuvem de saída (padrão: nome do arquivo)")
    parser.add_argument("--pasta", help="Pasta onde gravar a nuvem processada (padrão: dados)")
    parser.add_argument("--epsg", type=int, default=3763,
                        help="Sistema a atribuir se o arquivo não tiver (padrão: 3763, PT-TM06)")
    parser.add_argument("--sem-classificar", action="store_true",
                        help="Só prepara a nuvem (COPC), sem tirar o ruído nem classificar o solo")
    avancado = parser.add_argument_group("opções avançadas (por omissão, as da predefinição do tipo)")
    avancado.add_argument("--algoritmo", choices=("smrf", "csf"))
    avancado.add_argument("--limiar", type=float, help="Distância máxima à superfície para ser solo (m)")
    avancado.add_argument("--resolucao", type=float, help="Célula do SMRF ou malha do pano do CSF (m)")
    avancado.add_argument("--rigidez", type=int, choices=(1, 2, 3), help="Só CSF: 1 íngreme, 2 ondulado, 3 plano")
    avancado.add_argument("--janela", type=float, help="Só SMRF: maior objeto a tirar do solo (m)")
    avancado.add_argument("--ilha", type=float,
                          help="Grupos de solo soltos menores que isto (m²) deixam de ser solo (0 desliga)")
    avancado.add_argument("--verticalidade", type=float,
                          help="Tira do solo superfícies com NormalZ abaixo disto (0 desliga)")
    avancado.add_argument("--rarear", type=float,
                          help="Nos blocos, filtros sobre um ponto por cubo deste lado em m (0 desliga)")
    avancado.add_argument("--nucleos", type=int, help="Blocos em simultâneo (por omissão, automático)")
    avancado.add_argument("--sem-blocos", action="store_true",
                          help="Processa a nuvem inteira de uma vez (modo antigo, um só núcleo)")
    avancado.add_argument("--untwine", action="store_true",
                          help="Grava o COPC final com o untwine, em disco (automático se a nuvem não couber na memória)")
    args = parser.parse_args()
    op = {k: PREDEFINICOES[args.tipo][k]
          for k in ("algoritmo", "limiar", "resolucao", "rigidez", "janela", "verticalidade", "ilha", "rarear")}
    op.update({k: v for k, v in vars(args).items() if k in op and v is not None})

    entrada = Path(args.entrada)
    if not entrada.exists():
        sys.exit(f"Arquivo não encontrado: {entrada}")
    if not nuvem_formatos.aceite(entrada):
        sys.exit(f"Formato não suportado ({entrada.suffix}). Aceites: {', '.join(nuvem_formatos.EXTENSOES)}.")

    nome = nome_seguro(args.nome or entrada.stem.replace(".copc", ""))
    pasta_dados = Path(args.pasta) if args.pasta else PASTA_DADOS
    pasta_dados.mkdir(parents=True, exist_ok=True)
    saida = pasta_dados / f"{nome}.copc.laz"
    # Grava primeiro num temporário: se algo falhar, a nuvem antiga continua intacta
    temporario = pasta_dados / f"{nome}.a_processar.copc.laz"

    print(f"Entrada:  {entrada}")
    print(f"Saída:    {saida}")
    print(f"Tipo:     {PREDEFINICOES[args.tipo]['descricao']}")
    convertido = None
    if nuvem_formatos.precisa_conversao(entrada):
        # E57, PLY, texto...: primeiro um LAZ temporário ao lado da saída; daqui para a frente é tudo igual
        convertido = pasta_dados / f"{nome}.a_converter.laz"
        print(f"Conversão: {entrada.suffix.lower()[1:].upper()} → LAZ temporário...", flush=True)
        t = time.time()
        try:
            n_conv = nuvem_formatos.converter_para_laz(entrada, convertido, args.epsg, avisar=aviso)
        except Exception as e:
            convertido.unlink(missing_ok=True)
            sys.exit(f"Não foi possível ler {entrada.name}: {e}")
        print(f"    {milhar(n_conv)} pontos convertidos em {formatar_tempo(time.time() - t)}.", flush=True)
    try:
        return _processar_main(args, op, entrada, convertido or entrada, nome, saida, temporario)
    finally:
        if convertido:
            convertido.unlink(missing_ok=True)


def _processar_main(args, op, entrada, origem, nome, saida, temporario):
    """O processamento de sempre; `origem` é o LAS/LAZ a ler (a entrada ou o LAZ convertido)."""
    if args.sem_classificar:
        print("Solo:     sem classificar (só a nuvem em COPC; a classificação que o ficheiro tiver fica)")
    else:
        print(f"Solo:     {op['algoritmo'].upper()}, limiar {op['limiar']:g} m, resolução {op['resolucao']:g} m"
              + (f", rigidez {op['rigidez']}" if op["algoritmo"] == "csf" else f", janela {op['janela']:g} m")
              + (f", verticalidade {op['verticalidade']:g}" if op["verticalidade"] > 0 else "")
              + (f", ilhas até {op['ilha']:g} m²" if op["ilha"] > 0 else ""))

    try:
        cab = ler_cabecalho(origem)
    except Exception:
        cab = None
    if cab:
        print(f"Pontos:   {milhar(cab['count'])}")
    em_blocos = bool(cab) and not args.sem_blocos and cab["count"] >= MINIMO_PARA_BLOCOS

    inicio = time.time()
    extra = {"modo": "inteira"}
    if args.sem_classificar:
        n, extra = preparar_sem_classificar(origem, temporario, args.epsg, cab, args.untwine)
    elif em_blocos:
        print("Modo:     em blocos, vários núcleos em paralelo", flush=True)
        n, extra = processar_em_blocos(origem, temporario, args.tipo, args.epsg, op, cab, args.nucleos,
                                       args.untwine)
        extra["modo"] = "blocos"
    else:
        print("Modo:     nuvem inteira de uma vez")
        print("A processar (ruído, solo, COPC)... isto pode levar alguns minutos.", flush=True)
        pipeline = pdal.Pipeline(json.dumps(montar_pipeline(origem, temporario, args.tipo, args.epsg, op)))
        n = pipeline.execute()
        del pipeline
    os.replace(temporario, saida)
    minutos = (time.time() - inicio) / 60

    # Ficha da nuvem, usada pela página inicial (tipo e origem)
    ficha = {"tipo": args.tipo, "origem": str(entrada.resolve()), "classificada": not args.sem_classificar,
             **({} if args.sem_classificar else {"opcoes": op}),
             "processada_em": time.strftime("%Y-%m-%dT%H:%M"), **extra,
             "minutos": round(minutos, 1)}
    saida.with_name(f"{nome}.json").write_text(json.dumps(ficha, ensure_ascii=False, indent=2), "utf-8")

    tamanho_mb = saida.stat().st_size / 1024 / 1024
    print(f"\nConcluído: {n:,} pontos em {minutos:.1f} min, {tamanho_mb:,.0f} MB.".replace(",", "."))
    print("Com o servidor ligado, abra no navegador:")
    print(f"  http://localhost:8000/app/visualizador.html?nuvem={saida.name}")


if __name__ == "__main__":
    main()
