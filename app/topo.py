"""
Vértice - Módulo Topo
=========================================
Le pontos (P,E,N,Z,D), aplica as regras de estilizacao por codigo
e exporta um DXF com camadas, simbolos e etiquetas.

Logica das regras (imita os Point Groups do Civil 3D):
  - O codigo do ponto e a PRIMEIRA palavra da descricao ("TN", "EDP 12" -> "EDP").
    O resto da descricao fica como texto livre.
  - As regras sao testadas de cima para baixo; a primeira que encaixa ganha.
  - Os codigos aceitam wildcards: "AR*", "POSTE?", etc. (sem distinguir maiusculas).
  - Ponto sem regra -> regra geral.
  - Pode forcar a regra geral em todos os pontos ou so em alguns.

Uso pela linha de comandos:
  python topo.py pontos.csv saida.dxf
  python topo.py superficie.json saida.dxf      (pontos + triangulos + curvas,
                                                  vindos do editor de superficie)
  python topo.py pontos.csv saida.dxf --regras regras_padrao.json
  python topo.py pontos.csv saida.dxf --geral todos
  python topo.py pontos.csv saida.dxf --geral 5,7,10-20
"""

from __future__ import annotations

import argparse
import csv
import fnmatch
import json
import math
from dataclasses import dataclass
from pathlib import Path

import ezdxf

PASTA = Path(__file__).resolve().parent
REGRAS_PADRAO = PASTA / "regras_padrao.json"


# ---------------------------------------------------------------- dados
@dataclass
class Ponto:
    numero: str
    e: float
    n: float
    z: float
    descricao: str = ""
    origem: str = ""          # Drone, SLAM, GNSS, Keypoints, CSV... (ver biblioteca.py)

    @property
    def codigo(self) -> str:
        partes = self.descricao.strip().split()
        return partes[0].upper() if partes else ""


# ---------------------------------------------------------------- leitura
def _num(txt: str) -> float:
    return float(txt.strip().replace(",", "."))


def ler_pontos(caminho: str | Path) -> list[Ponto]:
    """Le ficheiro PENZD. Detecta separador ( , ; tab espaco ) e ignora cabecalho."""
    texto = Path(caminho).read_text(encoding="utf-8-sig", errors="replace")
    linhas = [l for l in texto.splitlines() if l.strip()]
    if not linhas:
        return []

    amostra = linhas[0]
    if "\t" in amostra:
        sep = "\t"
    elif ";" in amostra:
        sep = ";"
    elif amostra.count(",") >= 4:
        sep = ","
    else:
        sep = None  # espacos

    pontos = []
    for linha in linhas:
        if sep is None:
            cols = linha.split(None, 4)
        else:
            cols = next(csv.reader([linha], delimiter=sep))
        cols = [c.strip() for c in cols]
        if len(cols) < 4:
            continue
        try:
            e, n, z = _num(cols[1]), _num(cols[2]), _num(cols[3])
        except ValueError:
            continue  # cabecalho ou linha invalida
        desc = cols[4] if len(cols) > 4 else ""
        pontos.append(Ponto(cols[0], e, n, z, desc))
    return pontos


def carregar_regras(caminho: str | Path = REGRAS_PADRAO) -> dict:
    """Aceita as regras antigas ou uma biblioteca de códigos (versão 2)."""
    dados = json.loads(Path(caminho).read_text(encoding="utf-8"))
    if dados.get("versao") == 2:
        import biblioteca
        dados = biblioteca.expandir(dados)
    return dados


# ---------------------------------------------------------------- regras
def escolher_regra(ponto: Ponto, regras: dict, forcar_geral: bool = False) -> dict:
    if forcar_geral:
        return regras["regra_geral"]
    cod = ponto.codigo
    for regra in regras["regras"]:
        for padrao in regra["codigos"]:
            if fnmatch.fnmatchcase(cod, padrao.upper()):
                return regra
    return regras["regra_geral"]


def interpretar_selecao(txt: str | None) -> set[str] | bool:
    """'todos' -> True ; '5,7,10-20' -> {'5','7','10',...,'20'} ; None -> False"""
    if not txt:
        return False
    if txt.strip().lower() in ("todos", "all", "*"):
        return True
    sel: set[str] = set()
    for parte in txt.split(","):
        parte = parte.strip()
        if "-" in parte:
            a, b = parte.split("-", 1)
            if a.isdigit() and b.isdigit():
                sel.update(str(i) for i in range(int(a), int(b) + 1))
                continue
        if parte:
            sel.add(parte)
    return sel


# ---------------------------------------------------------------- DXF
def _criar_blocos(doc, regras: dict, fator_papel: float):
    """Blocos em 'papel_mm' sao desenhados ja a escala do desenho.
    Elementos: circulo, linha, polilinha, preenchimento e texto (ver ler_blocos_dxf)."""
    for nome, bloco in regras.get("blocos", {}).items():
        f = fator_papel if bloco.get("unidades") == "papel_mm" else 1.0
        if nome in doc.blocks:
            continue
        blk = doc.blocks.new(name=nome)
        for el in bloco["elementos"]:
            # sem cor propria -> BYBLOCK: o bloco assume a cor definida na regra
            attrs = {"color": int(el.get("cor", 0))}
            tipo = el["tipo"]
            if tipo == "circulo":
                cx, cy = el["centro"]
                blk.add_circle((cx * f, cy * f), el["raio"] * f, dxfattribs=attrs)
            elif tipo == "linha":
                (x1, y1), (x2, y2) = el["de"], el["ate"]
                blk.add_line((x1 * f, y1 * f), (x2 * f, y2 * f), dxfattribs=attrs)
            elif tipo == "polilinha" and len(el["pontos"]) >= 2:
                blk.add_lwpolyline([(x * f, y * f) for x, y in el["pontos"]],
                                   close=bool(el.get("fechada")), dxfattribs=attrs)
            elif tipo == "preenchimento" and len(el["pontos"]) >= 3:
                h = blk.add_hatch(color=attrs["color"])
                h.paths.add_polyline_path([(x * f, y * f) for x, y in el["pontos"]], is_closed=True)
            elif tipo == "texto" and el.get("texto"):
                from ezdxf.enums import TextEntityAlignment

                t = blk.add_text(el["texto"], height=el.get("altura", 1.0) * f,
                                 rotation=el.get("rotacao", 0.0),
                                 dxfattribs={**attrs, "style": "VERTICE" if "VERTICE" in doc.styles else "Standard"})
                alinhar = TextEntityAlignment.__members__.get(el.get("alinhar", "LEFT"), TextEntityAlignment.LEFT)
                if alinhar in (TextEntityAlignment.ALIGNED, TextEntityAlignment.FIT):
                    alinhar = TextEntityAlignment.LEFT
                t.set_placement((el["pos"][0] * f, el["pos"][1] * f), align=alinhar)


def _texto_etiqueta(ponto: Ponto, campos: list[str], decimais: int) -> list[str]:
    linhas = []
    for campo in campos:
        if campo == "numero":
            linhas.append(ponto.numero)
        elif campo == "cota":
            linhas.append(f"{ponto.z:.{decimais}f}")
        elif campo == "descricao" and ponto.descricao:
            linhas.append(ponto.descricao)
        elif campo == "codigo" and ponto.codigo:
            linhas.append(ponto.codigo)
        elif campo == "origem" and ponto.origem:
            linhas.append(ponto.origem)
    return linhas


ATRIBUTOS_PONTO = ("numero", "cota", "codigo", "descricao", "origem")
BLOCO_ATRIBUTOS = "VERTICE_PONTO"


def _bloco_atributos_ponto(doc, h_txt: float, estilo: str) -> str:
    """Bloco só com atributos (NUMERO, COTA, CODIGO, DESCRICAO, ORIGEM), editáveis depois no ZWCAD (ATTEDIT, BATTMAN)."""
    if BLOCO_ATRIBUTOS not in doc.blocks:
        blk = doc.blocks.new(name=BLOCO_ATRIBUTOS)
        for i, campo in enumerate(ATRIBUTOS_PONTO):
            blk.add_attdef(campo.upper(), (0, -i * h_txt * 1.5), dxfattribs={"height": h_txt, "style": estilo, "prompt": campo.capitalize()})
    return BLOCO_ATRIBUTOS


def _etiqueta_com_atributos(msp, nome_bloco: str, p: Ponto, campos: list[str], dec: int, camada: str, cor: int,
                            x: float, y: float, zt: float, h_txt: float, estilo: str):
    """A etiqueta como atributos de um bloco no ponto: os campos da etiqueta visíveis (pela ordem da regra), os outros invisíveis."""
    valores = {"numero": p.numero, "cota": f"{p.z:.{dec}f}", "codigo": p.codigo, "descricao": p.descricao, "origem": p.origem}
    ref = msp.add_blockref(nome_bloco, (x, y, zt), dxfattribs={"layer": camada})
    ordem = [c for c in campos if c in valores] + [c for c in ATRIBUTOS_PONTO if c not in campos]
    linha = 0
    for campo in ordem:
        val = str(valores.get(campo) or "")
        visivel = campo in campos and val
        a = ref.add_attrib(campo.upper(), val, insert=(x, y - linha * h_txt * 1.5, zt),
                           dxfattribs={"layer": camada, "color": cor, "style": estilo, "height": h_txt})
        if visivel:
            linha += 1
        else:
            a.is_invisible = True
    return ref


def exportar_dxf(pontos: list[Ponto], saida: str | Path, regras: dict,
                 forcar_geral: bool | set[str] = False,
                 regra_por_numero: dict[str, dict] | None = None) -> dict:
    """regra_por_numero: estilos forçados por grupos de pontos ({número: regra}, ver grupos.py)."""
    cfg = regras["config"]
    fator = cfg["escala"] / 1000.0           # mm de papel -> metros no terreno
    h_txt = cfg["altura_texto_mm"] * fator
    dec = cfg["decimais_cota"]
    z0 = cfg.get("anotacoes_em_z0", True)
    atributos = bool(cfg.get("pontos_atributos", False))   # etiquetas como atributos de bloco (em vez de textos soltos)

    doc = ezdxf.new("R2018", setup=True)
    doc.units = ezdxf.units.M
    doc.header["$PDMODE"] = 3                 # X do point do AutoCAD
    doc.header["$PDSIZE"] = cfg["tamanho_x_mm"] * fator
    estilo = "VERTICE"
    doc.styles.add(estilo, font="arial.ttf")
    msp = doc.modelspace()

    _criar_blocos(doc, regras, fator)
    bloco_atrib = _bloco_atributos_ponto(doc, h_txt, estilo) if atributos else None

    todas = regras["regras"] + [regras["regra_geral"]]
    for r in todas:
        if r["camada"] not in doc.layers:
            doc.layers.add(r["camada"], color=7)

    contagem: dict[str, int] = {}
    for p in pontos:
        forcar = forcar_geral is True or (isinstance(forcar_geral, set) and p.numero in forcar_geral)
        regra = (regra_por_numero or {}).get(p.numero) if not forcar else None
        regra = regra or escolher_regra(p, regras, forcar)
        contagem[regra["nome"]] = contagem.get(regra["nome"], 0) + 1

        camada = regra["camada"]
        if camada not in doc.layers:              # camada própria de um grupo de pontos
            doc.layers.add(camada, color=7)
        simb = regra.get("simbolo") or {"tipo": "x"}
        tipo = simb["tipo"]
        meio = cfg["tamanho_x_mm"] * fator / 2

        if "x" in tipo.split("+"):
            msp.add_point((p.e, p.n, p.z), dxfattribs={"layer": camada})
        if tipo == "cruz":                        # + com o tamanho do X, à cota do ponto
            msp.add_line((p.e - meio, p.n, p.z), (p.e + meio, p.n, p.z), dxfattribs={"layer": camada})
            msp.add_line((p.e, p.n - meio, p.z), (p.e, p.n + meio, p.z), dxfattribs={"layer": camada})
        if tipo == "circulo":
            msp.add_circle((p.e, p.n, p.z), meio, dxfattribs={"layer": camada})
        if "bloco" in tipo.split("+"):
            msp.add_blockref(simb["bloco"], (p.e, p.n, p.z),
                             dxfattribs={"layer": camada, "color": simb.get("cor", 256)})

        etq = regra.get("etiqueta")
        if bloco_atrib:
            _etiqueta_com_atributos(msp, bloco_atrib, p, (etq or {}).get("campos") or [], dec, camada, (etq or {}).get("cor", 256),
                                    p.e + 0.8 * fator, p.n + 0.8 * fator, 0.0 if z0 else p.z, h_txt, estilo)
        elif etq:
            linhas = _texto_etiqueta(p, etq["campos"], dec)
            zt = 0.0 if z0 else p.z
            x = p.e + 0.8 * fator              # afasta 0.8 mm de papel do ponto
            y = p.n + 0.8 * fator
            for i, linha in enumerate(linhas):
                msp.add_text(linha, height=h_txt, dxfattribs={
                    "layer": camada, "color": etq.get("cor", 256), "style": estilo,
                    "insert": (x, y - i * h_txt * 1.5, zt),
                })

    doc.saveas(saida)
    return contagem


# ---------------------------------------------------------------- superficie
def ler_superficie(caminho: str | Path) -> dict:
    d = json.loads(Path(caminho).read_text(encoding="utf-8"))
    if d.get("tipo") != "consultop-superficie":
        raise ValueError(f"{caminho} nao e uma superficie do Consultop")
    d["pontos_obj"] = [Ponto(str(p[0]), p[1], p[2], p[3], p[4] if len(p) > 4 else "",
                             p[5] if len(p) > 5 and p[5] else "")
                       for p in d["pontos"]]
    return d


def calcular_curvas(pontos: list[Ponto], triangulos: list[list[int]],
                    equidistancia: float, mestra_cada: int):
    """Devolve [(cota, e_mestra, [(pts, fechada), ...]), ...].
    Os segmentos sao ligados pelas arestas da triangulacao, por isso as
    linhas saem continuas. pts de uma linha fechada nao repete o 1.o ponto."""
    eps = 1e-7
    z = [p.z for p in pontos]
    zmin = min(z[v] for t in triangulos for v in t)
    zmax = max(z[v] for t in triangulos for v in t)
    k0, k1 = math.ceil(zmin / equidistancia), math.floor(zmax / equidistancia)
    resultado = []
    for k in range(k0, k1 + 1):
        nivel = k * equidistancia
        vizinhos: dict[tuple, list[tuple]] = {}
        coord: dict[tuple, tuple] = {}
        for t in triangulos:
            cortes = []
            for j in range(3):
                a, b = t[j], t[(j + 1) % 3]
                za, zb = z[a], z[b]
                if za == nivel: za += eps
                if zb == nivel: zb += eps
                if (za - nivel) * (zb - nivel) < 0:
                    f = (nivel - za) / (zb - za)
                    pa, pb = pontos[a], pontos[b]
                    chave = (min(a, b), max(a, b))
                    coord[chave] = (pa.e + f * (pb.e - pa.e), pa.n + f * (pb.n - pa.n))
                    cortes.append(chave)
            if len(cortes) == 2:
                c1, c2 = cortes
                vizinhos.setdefault(c1, []).append(c2)
                vizinhos.setdefault(c2, []).append(c1)
        if not vizinhos:
            continue
        usados: set[frozenset] = set()
        linhas = []
        inicios = [c for c, v in vizinhos.items() if len(v) == 1] + list(vizinhos)
        for ini in inicios:
            atual, cadeia = ini, [ini]
            while True:
                prox = next((v for v in vizinhos[atual]
                             if frozenset((atual, v)) not in usados), None)
                if prox is None:
                    break
                usados.add(frozenset((atual, prox)))
                cadeia.append(prox)
                atual = prox
            if len(cadeia) > 1:
                fechada = cadeia[0] == cadeia[-1]
                pts = [coord[c] for c in cadeia]
                linhas.append((pts[:-1] if fechada else pts, fechada))
        resultado.append((round(nivel, 6), k % mestra_cada == 0, linhas))
    return resultado


def suavizar(pts: list[tuple], fechada: bool, n: int) -> list[tuple]:
    """Catmull-Rom centripeta: passa por todos os pontos originais e acrescenta
    n-1 pontos entre cada par. Devolve a linha (fechada repete o 1.o ponto no fim)."""
    if n < 2 or len(pts) < 3:
        return pts + [pts[0]] if fechada else pts
    if fechada:
        P = pts
    else:
        P = ([(2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1])] + pts +
             [(2 * pts[-1][0] - pts[-2][0], 2 * pts[-1][1] - pts[-2][1])])
    m = len(P)
    get = (lambda i: P[i % m]) if fechada else (lambda i: P[i])
    rng = range(0, m) if fechada else range(1, m - 2)
    out = []

    def dt(a, b):
        return max(math.dist(a, b) ** 0.5, 1e-6)

    def lerp(a, b, ta, tb, t):
        return (((tb - t) * a[0] + (t - ta) * b[0]) / (tb - ta),
                ((tb - t) * a[1] + (t - ta) * b[1]) / (tb - ta))

    for i in rng:
        p0, p1, p2, p3 = get(i - 1), get(i), get(i + 1), get(i + 2)
        t0 = 0.0
        t1 = t0 + dt(p0, p1)
        t2 = t1 + dt(p1, p2)
        t3 = t2 + dt(p2, p3)
        for j in range(n):
            t = t1 + (t2 - t1) * j / n
            a1, a2, a3 = lerp(p0, p1, t0, t1, t), lerp(p1, p2, t1, t2, t), lerp(p2, p3, t2, t3, t)
            b1, b2 = lerp(a1, a2, t0, t2, t), lerp(a2, a3, t1, t3, t)
            out.append(lerp(b1, b2, t1, t2, t))
    out.append(out[0] if fechada else pts[-1])
    return out


def etiquetar_linha(pts: list[tuple], fechada: bool, espac: float, larg: float):
    """Escolhe posicoes para as etiquetas e corta a linha onde elas ficam.
    Devolve (pecas, [(x, y, angulo_graus), ...])."""
    s = [0.0]
    for i in range(1, len(pts)):
        s.append(s[-1] + math.dist(pts[i], pts[i - 1]))
    L = s[-1]
    if L < larg * 3:
        return [pts], []
    posicoes = []
    if L < espac:
        posicoes.append(L / 2)
    else:
        d = espac / 2
        while d + larg / 2 < L:
            posicoes.append(d)
            d += espac

    def ponto(d):
        i = 1
        while i < len(s) - 1 and s[i] < d:
            i += 1
        f = (d - s[i - 1]) / ((s[i] - s[i - 1]) or 1)
        return (pts[i - 1][0] + f * (pts[i][0] - pts[i - 1][0]),
                pts[i - 1][1] + f * (pts[i][1] - pts[i - 1][1]))

    def troco(d0, d1):
        return [ponto(d0)] + [pts[i] for i in range(len(s)) if d0 < s[i] < d1] + [ponto(d1)]

    etiquetas, aberturas = [], []
    for d in posicoes:
        a, b, c = ponto(d - larg / 2), ponto(d + larg / 2), ponto(d)
        ang = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
        if ang > 90: ang -= 180
        if ang <= -90: ang += 180
        etiquetas.append((c[0], c[1], ang))
        aberturas.append((d - larg / 2, d + larg / 2))
    pecas, ini = [], 0.0
    for g0, g1 in aberturas:
        if g0 > ini:
            pecas.append(troco(ini, g0))
        ini = g1
    if fechada and aberturas:
        fim_peca, ini_peca = troco(ini, L), troco(0, aberturas[0][0])
        pecas.pop(0)
        pecas.append(fim_peca + ini_peca[1:])
    elif ini < L:
        pecas.append(troco(ini, L))
    return pecas, etiquetas


def exportar_superficie(sup: dict, saida: str | Path, regras: dict,
                        regra_por_numero: dict[str, dict] | None = None) -> dict:
    """Exporta pontos estilizados + triangulos (3DFACE) + curvas suavizadas e etiquetadas."""
    from ezdxf.enums import TextEntityAlignment

    pontos = sup["pontos_obj"]
    tri = sup["triangulos"]
    cs = regras.get("superficie", {})
    cfg = regras["config"]
    cur = {"equidistancia": 0.5, "mestra_cada": 5, "suavizacao": 4,
           "etiquetas": "mestras", "espacamento_etiquetas_mm": 60}
    cur.update(sup.get("curvas", {}))
    fator = cfg["escala"] / 1000.0
    h = cs.get("altura_texto_curvas_mm", cfg["altura_texto_mm"]) * fator
    espac = cur["espacamento_etiquetas_mm"] * fator
    eq = cur["equidistancia"]
    dec = cs.get("decimais_curvas")
    if dec is None:
        txt_eq = repr(float(eq)).rstrip("0").rstrip(".")
        dec = len(txt_eq.split(".")[1]) if "." in txt_eq else 0

    contagem = exportar_dxf(pontos, saida, regras, regra_por_numero=regra_por_numero)
    if not tri:
        return contagem
    doc = ezdxf.readfile(saida)
    msp = doc.modelspace()

    def camada(nome, cor):
        if nome not in doc.layers:
            doc.layers.add(nome, color=cor)

    if cs.get("exportar_triangulos", True):
        ct = cs.get("camada_triangulos", "TOP_Superficie")
        camada(ct, cs.get("cor_triangulos", 9))
        for a, b, c in tri:
            pa, pb, pc = pontos[a], pontos[b], pontos[c]
            msp.add_3dface([(pa.e, pa.n, pa.z), (pb.e, pb.n, pb.z),
                            (pc.e, pc.n, pc.z), (pc.e, pc.n, pc.z)],
                           dxfattribs={"layer": ct})

    cm = cs.get("camada_mestras", "TOP_Curvas mestras")
    csec = cs.get("camada_secundarias", "TOP_Curvas secundarias")
    cet = cs.get("camada_etiquetas_curvas", "TOP_Curvas cotas")
    camada(cm, cs.get("cor_mestras", 30))
    camada(csec, cs.get("cor_secundarias", 8))
    camada(cet, cs.get("cor_etiquetas_curvas", 30))
    z0 = cfg.get("anotacoes_em_z0", True)

    n_linhas = n_etq = 0
    for cota, mestra, linhas in calcular_curvas(pontos, tri, eq, cur["mestra_cada"]):
        etiquetar = cur["etiquetas"] == "todas" or (cur["etiquetas"] == "mestras" and mestra)
        texto = f"{cota:.{dec}f}"
        larg = len(texto) * 0.62 * h + h
        lay = cm if mestra else csec
        for pts, fechada in linhas:
            lin = suavizar(pts, fechada, int(cur["suavizacao"]))
            if etiquetar:
                pecas, etqs = etiquetar_linha(lin, fechada, espac, larg)
            else:
                pecas, etqs = [lin], []
            for peca in pecas:
                fecha = len(peca) > 3 and math.dist(peca[0], peca[-1]) < 1e-9
                msp.add_lwpolyline(peca[:-1] if fecha else peca, close=fecha,
                                   dxfattribs={"layer": lay, "elevation": cota})
                n_linhas += 1
            for x, y, ang in etqs:
                t = msp.add_text(texto, height=h, rotation=ang,
                                 dxfattribs={"layer": cet, "style": "VERTICE"})
                t.set_placement((x, y, 0.0 if z0 else cota), align=TextEntityAlignment.MIDDLE_CENTER)
                n_etq += 1

    doc.saveas(saida)
    contagem["Triangulos"] = len(tri)
    contagem["Curvas (polilinhas)"] = n_linhas
    contagem["Etiquetas de curvas"] = n_etq
    return contagem


# ---------------------------------------------------------------- CLI
def main():
    ap = argparse.ArgumentParser(description="Consultop Topo - pontos para DXF")
    ap.add_argument("pontos", help="ficheiro de pontos (.csv/.txt) ou superficie (.json)")
    ap.add_argument("saida")
    ap.add_argument("--regras", default=str(REGRAS_PADRAO))
    ap.add_argument("--geral", default=None,
                    help="'todos' ou lista de numeros: 5,7,10-20")
    a = ap.parse_args()

    regras = carregar_regras(a.regras)
    if a.pontos.lower().endswith(".json"):
        sup = ler_superficie(a.pontos)
        pontos = sup["pontos_obj"]
        contagem = exportar_superficie(sup, a.saida, regras)
    else:
        pontos = ler_pontos(a.pontos)
        contagem = exportar_dxf(pontos, a.saida, regras, interpretar_selecao(a.geral))

    print(f"{len(pontos)} pontos exportados para {a.saida}")
    for nome, n in contagem.items():
        print(f"  {nome:<20} {n}")


if __name__ == "__main__":
    main()
