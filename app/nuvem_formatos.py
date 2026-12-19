r"""nuvem_formatos.py — Converte nuvens de pontos noutros formatos para LAZ, antes do processamento normal.

O processar.py trabalha só com LAS/LAZ; um E57 (laser scanner terrestre), PTX, PTS, PLY, PCD ou texto (XYZ, TXT,
CSV) passa primeiro por converter_para_laz(), que grava um LAZ temporário com o PDAL (em fluxo, sem ter a nuvem
toda na memória). Cores de 8 bits (0–255) passam a 16 bits, como no LAS; uma intensidade de 0 a 1 passa a 0–65535 e
uma negativa (PTS da Leica, -2048 a 2047) é deslocada para começar em 0.

Texto: com cabeçalho (X, Y, Z, Intensity, R, G, B... em qualquer ordem) usam-se os nomes; sem cabeçalho, pelo número
de colunas: 3 X Y Z · 4 X Y Z I · 6 X Y Z R G B · 7 X Y Z I R G B. Separador: espaço, tabulação, vírgula ou ponto e
vírgula. Uma 1.ª linha só com um número (o total de pontos) salta-se.
"""
import json
import re
from pathlib import Path
import idioma

EXTENSOES_LAS = (".las", ".laz")
LEITORES = {".e57": "readers.e57", ".ptx": "readers.ptx", ".pts": "readers.pts", ".ply": "readers.ply",
            ".pcd": "readers.pcd", ".xyz": "readers.text", ".txt": "readers.text", ".csv": "readers.text"}
EXTENSOES = EXTENSOES_LAS + tuple(LEITORES)
# para as janelas de escolha do Windows (tkinter)
PADRAO_FICHEIROS = " ".join(f"*{e}" for e in EXTENSOES)

_SINONIMOS = {"x": "X", "y": "Y", "z": "Z", "e": "X", "n": "Y", "h": "Z", "i": "Intensity", "int": "Intensity",
              "intensity": "Intensity", "intensidade": "Intensity", "r": "Red", "red": "Red", "g": "Green",
              "green": "Green", "b": "Blue", "blue": "Blue", "class": "Classification", "classification": "Classification",
              "classificacao": "Classification", "classificação": "Classification"}
_POR_NUMERO = {3: "X Y Z", 4: "X Y Z Intensity", 6: "X Y Z Red Green Blue", 7: "X Y Z Intensity Red Green Blue"}


def aceite(caminho):
    """O Vértice sabe processar este ficheiro (pela extensão)?"""
    return Path(str(caminho)).suffix.lower() in EXTENSOES


def precisa_conversao(caminho):
    return Path(str(caminho)).suffix.lower() in LEITORES


def _separador(linha):
    for s in (";", "\t", ","):
        if s in linha:
            return s
    return " "


def _partir(linha, sep):
    return linha.split() if sep == " " else [c.strip() for c in linha.split(sep)]


def _numero(texto):
    try:
        float(texto)
        return True
    except ValueError:
        return False


def leitor_texto(caminho):
    """Opções do readers.text para um XYZ/TXT/CSV: {header, separator, skip}. ValueError se não se perceber."""
    linhas, saltar = [], 0
    with open(caminho, encoding="utf-8", errors="replace") as f:
        for linha in f:
            if linha.strip():
                linhas.append(linha.strip())
            elif not linhas:
                saltar += 1
            if len(linhas) >= 6:
                break
    nome = Path(caminho).name
    if not linhas:
        raise ValueError(idioma.t("{nome}: o ficheiro está vazio.", nome=nome))
    if re.fullmatch(r"\d+", linhas[0]):                       # 1.ª linha com o total de pontos
        linhas, saltar = linhas[1:], saltar + 1
        if not linhas:
            raise ValueError(idioma.t("{nome}: o ficheiro não tem pontos.", nome=nome))
    sep = _separador(linhas[1] if len(linhas) > 1 else linhas[0])
    if sep == ";" and any(re.fullmatch(r"-?\d+,\d+", v) for v in _partir(linhas[-1], sep)):
        raise ValueError(idioma.t("{nome}: os números usam vírgula decimal. Exporte com ponto decimal.", nome=nome))
    primeira = _partir(linhas[0], sep)
    if not all(_numero(c) for c in primeira):                 # cabeçalho com os nomes das colunas
        nomes = []
        for c in primeira:
            limpo = c.strip().strip('"\'/').strip()
            nomes.append(_SINONIMOS.get(limpo.lower(), re.sub(r"\W+", "_", limpo) or f"Coluna{len(nomes) + 1}"))
        if not {"X", "Y", "Z"} <= set(nomes):
            raise ValueError(idioma.t("{nome}: o cabeçalho não tem as colunas X, Y e Z ({primeira}).", nome=nome, primeira=', '.join(primeira)))
        dados = linhas[1:2]
        saltar += 1
    else:
        dados = linhas[:1]
        n = len(primeira)
        if n not in _POR_NUMERO:
            raise ValueError(idioma.t("{nome}: {n} colunas sem cabeçalho. Sem cabeçalho, o Vértice lê 3 (X Y Z), 4 (X Y Z I), 6 (X Y Z R G B) ou 7 (X Y Z I R G B) colunas; ponha na 1.ª linha os nomes das colunas.", nome=nome, n=n))
        nomes = _POR_NUMERO[n].split()
    if dados:
        valores = _partir(dados[0], sep)
        if len(valores) != len(nomes) or not all(_numero(v) for v in valores):
            raise ValueError(idioma.t("{nome}: não consegui ler as colunas da linha «{dados}».", nome=nome, dados=dados[0][:80]))
    return {"header": sep.join(nomes), "separator": sep, "skip": saltar}


def _leitor(entrada):
    ext = Path(entrada).suffix.lower()
    etapa = {"type": LEITORES[ext], "filename": str(entrada)}
    if ext in (".xyz", ".txt", ".csv"):
        etapa.update(leitor_texto(entrada))
    return etapa


def _amostra(leitor, n=200000):
    import pdal
    p = pdal.Pipeline(json.dumps({"pipeline": [{**leitor, "count": n}]}))
    p.execute()
    return p.arrays[0] if p.arrays else None


def _ajustes(amostra):
    """Expressões do filters.assign para pôr cores e intensidade nas gamas do LAS (pela amostra)."""
    if amostra is None or not len(amostra):
        return []
    nomes, out = amostra.dtype.names, []
    cores = [c for c in ("Red", "Green", "Blue") if c in nomes]
    if cores and max(float(amostra[c].max()) for c in cores) <= 255:
        out += [f"{c} = {c} * 256" for c in cores]
    if "Intensity" in nomes:
        mi, ma = float(amostra["Intensity"].min()), float(amostra["Intensity"].max())
        if mi < 0:
            out.append(f"Intensity = Intensity + {-mi:g}")
        elif ma <= 1.0 and ma > 0:
            out.append("Intensity = Intensity * 65535")
    return out


def converter_para_laz(entrada, saida, epsg=None, avisar=print):
    """Grava `saida` (.laz) a partir de um E57, PTX, PTS, PLY, PCD ou texto. Devolve o número de pontos."""
    import pdal
    entrada, saida = Path(entrada), Path(saida)
    if not precisa_conversao(entrada):
        raise ValueError(idioma.t("{nome}: formato que não precisa de conversão.", nome=entrada.name))
    leitor = _leitor(entrada)
    ajustes = _ajustes(_amostra(leitor))
    if ajustes:
        avisar("    cores/intensidade ajustadas às gamas do LAS: " + "; ".join(ajustes))
    escritor = {"type": "writers.las", "filename": str(saida), "minor_version": 4, "dataformat_id": 7,
                "scale_x": 0.001, "scale_y": 0.001, "scale_z": 0.001,
                "offset_x": "auto", "offset_y": "auto", "offset_z": "auto"}
    if epsg:
        escritor["a_srs"] = f"EPSG:{int(epsg)}"
    etapas = [leitor] + ([{"type": "filters.assign", "value": ajustes}] if ajustes else []) + [escritor]
    p = pdal.Pipeline(json.dumps({"pipeline": etapas}))
    n = p.execute_streaming(chunk_size=1_000_000) if p.streamable else p.execute()
    if not n:
        saida.unlink(missing_ok=True)
        raise ValueError(idioma.t("{nome}: o ficheiro não tem pontos.", nome=entrada.name))
    return int(n)
