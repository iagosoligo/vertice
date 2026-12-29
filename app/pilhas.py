"""pilhas.py — Volumes de pilhas de madeira por secções (janela Pilhas do visualizador, pilhas.js).

Cada pilha tem colunas de toros; cada coluna é um contorno desenhado no perfil ao longo dela × a espessura (o comprimento
dos toros). Parciais por coluna, subtotal por pilha, total geral. O volume é o empilhado (com os vazios); com o
coeficiente da pilha sai também o sólido.

Guarda-se em projetos/<id>/pilhas.json:
  {"pilhas": [{"id", "nome", "coef", "colunas": [{"id", "nome", "esp", "largura", "a": [x, y], "meio": [[x, y], ...], "b": [x, y],
   "pts": [[s, z], ...]}]}]}
s é a distância ao longo do eixo desde a ponta A e z a cota; meio são os vértices de um eixo em polilinha (vazio: reta). Exporta para <saídas>/pilhas/<data>/: Excel com fórmulas, DXF dos
perfis deitados, DXF 3D no sítio e relatório HTML com as imagens da nuvem.
"""
from __future__ import annotations

import base64
import math
import os
import re
import time
import zipfile
from datetime import datetime
from html import escape
from pathlib import Path

import numpy as np

import eixo_nuvem
import idioma
import planta_nuvem
import projeto_dados
from idioma import t

MAX_COLUNAS, MAX_VERTICES = 2000, 2000
IMAGEM = 1000                    # px de largura das imagens do relatório


# ---------------------------------------------------------------- dados
def _num(v, menor=None):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) and (menor is None or v > menor) else None


def limpar(dados) -> list[dict]:
    """As pilhas do pedido, conferidas. Levanta ValueError se algum contorno não prestar."""
    pilhas, n = [], 0
    for p in (dados or {}).get("pilhas") or []:
        colunas = []
        for c in p.get("colunas") or []:
            n += 1
            pts = [[_num(q[0]), _num(q[1])] for q in c["pts"]]
            a, b = ([_num(v) for v in c[k][:2]] for k in ("a", "b"))
            if n > MAX_COLUNAS or not 3 <= len(pts) <= MAX_VERTICES or None in (*a, *b, *(v for q in pts for v in q)) or math.dist(a, b) < 0.01 and not c.get("meio"):
                raise ValueError
            meio = eixo_nuvem.limpar([a, *(c.get("meio") or []), b])[1:-1]
            colunas.append({"id": str(c.get("id") or n)[:40], "nome": str(c.get("nome") or "")[:80], "esp": _num(c.get("esp"), 0),
                            "largura": _num(c.get("largura"), 0) or 0.5, "a": a, "meio": meio, "b": b, "pts": pts})
        pilhas.append({"id": str(p.get("id") or len(pilhas) + 1)[:40], "nome": str(p.get("nome") or "")[:80], "coef": _num(p.get("coef"), 0),
                       "colunas": colunas})
    return pilhas


def _arq(pid):
    return projeto_dados.pasta(pid) / "pilhas.json" if pid and projeto_dados.existe(pid) else None


def ler(pedido: dict) -> tuple[int, dict]:
    arq = _arq(str(pedido.get("projeto") or ""))
    if arq and arq.is_file():
        try:
            return 200, {"pilhas": limpar(projeto_dados.json.loads(arq.read_text("utf-8")))}
        except (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError):       # não se grava por cima de um ficheiro estragado
            return 409, {"erro": t("O ficheiro das pilhas deste projeto (pilhas.json) não se consegue ler.")}
    return 200, {"pilhas": []}


def gravar(pedido: dict) -> tuple[int, dict]:
    arq = _arq(str(pedido.get("projeto") or ""))
    if not arq:
        return 400, {"erro": t("Abra a nuvem a partir de um projeto para guardar as pilhas.")}
    projeto_dados._gravar_json(arq, {"pilhas": limpar(pedido)})
    return 200, {"ok": True}


# ---------------------------------------------------------------- contas (as mesmas do pilhas_geo.js)
def area(pts) -> float:
    p = np.asarray(pts, float)
    p = p - p[0]
    q = np.roll(p, -1, 0)
    return float(abs((p[:, 0] * q[:, 1] - q[:, 0] * p[:, 1]).sum()) / 2)


def altura(pts) -> float:
    melhor = 0.0
    for s0, _ in pts:
        for s in (s0 - 1e-6, s0 + 1e-6):
            zs = sorted(a[1] + (b[1] - a[1]) * (s - a[0]) / (b[0] - a[0])
                        for a, b in zip(pts, pts[1:] + pts[:1]) if (a[0] < s) != (b[0] < s))
            melhor = max(melhor, sum(z1 - z0 for z0, z1 in zip(zs[::2], zs[1::2])))
    return melhor


def medir(pilhas) -> dict:
    """Acrescenta as medidas a cada coluna e pilha e devolve o total."""
    for p in pilhas:
        for c in p["colunas"]:
            s = [q[0] for q in c["pts"]]
            c.update(area=area(c["pts"]), comprimento=max(s) - min(s), altura=altura(c["pts"]))
            c["volume"] = c["area"] * c["esp"] if c["esp"] else None
        p["area"] = sum(c["area"] for c in p["colunas"])
        p["volume"] = sum(c["volume"] or 0 for c in p["colunas"])
        p["solido"] = p["volume"] * p["coef"] if p["coef"] else None
    solidos = [p["solido"] for p in pilhas]
    return {"area": sum(p["area"] for p in pilhas), "volume": sum(p["volume"] for p in pilhas),
            "solido": None if None in solidos or not solidos else sum(solidos), "colunas": sum(len(p["colunas"]) for p in pilhas),
            "faltam": sum(c["volume"] is None for p in pilhas for c in p["colunas"])}


def _eixo(c):
    return [c["a"], *c["meio"], c["b"]]


def _faixa(c):
    """(eixo do princípio ao fim do contorno, faixa da coluna em planta com a espessura)."""
    s, h = [q[0] for q in c["pts"]], (c["esp"] or c["largura"]) / 2
    e = eixo_nuvem.bocado(_eixo(c), min(s), max(s))
    return e, eixo_nuvem.paralelo(e, -h) + eixo_nuvem.paralelo(e, h)[::-1]


# ---------------------------------------------------------------- Excel (escrito à mão: o Vértice não traz bibliotecas de Excel)
ESTILOS = {"": 0, "titulo": 1, "cab": 2, "n2": 3, "n3": 4, "sub": 5, "sub2": 6, "sub3": 7, "tot": 8, "tot2": 9, "editar": 10, "editar3": 11}
_ESTILOS_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="0.000"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>
<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>""" + "".join(
    f'<fill><patternFill patternType="solid"><fgColor rgb="FF{c}"/></patternFill></fill>' for c in ("D9E2EC", "EEF2F6", "C5D3E0", "FFF7D6")) + """</fills>
<borders count="2"><border/><border><left style="thin"><color rgb="FFBBBBBB"/></left><right style="thin"><color rgb="FFBBBBBB"/></right><top style="thin"><color rgb="FFBBBBBB"/></top><bottom style="thin"><color rgb="FFBBBBBB"/></bottom></border></borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="12">""" + "".join(
    f'<xf numFmtId="{n}" fontId="{f}" fillId="{p}" borderId="{b}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1">'
    + ('<alignment wrapText="1" vertical="center"/>' if (f, p) == (1, 2) else "") + "</xf>"
    for n, f, p, b in ((0, 0, 0, 1), (0, 2, 0, 0), (0, 1, 2, 1), (164, 0, 0, 1), (165, 0, 0, 1), (0, 1, 3, 1), (164, 1, 3, 1), (165, 1, 3, 1),
                       (0, 1, 4, 1), (164, 1, 4, 1), (164, 0, 5, 1), (165, 1, 5, 1))) + "</cellXfs></styleSheet>"


def _xlsx(destino: Path, folhas) -> None:
    """folhas: [(nome, larguras, linha fixa, linhas)]; cada célula é (valor, estilo) ou None; valor ("f", fórmula, resultado) é uma fórmula."""
    def cel(ref, c):
        if c is None:
            return ""
        v, s = c
        a = f'<c r="{ref}" s="{ESTILOS[s]}"'
        if v is None:
            return a + "/>"
        if isinstance(v, tuple):
            r = v[2]
            if r is None:
                return a + f' t="str"><f>{escape(v[1])}</f><v></v></c>'
            return a + f"><f>{escape(v[1])}</f><v>{float(r)!r}</v></c>"
        if isinstance(v, str):
            limpo = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", v)
            return a + f' t="inlineStr"><is><t xml:space="preserve">{escape(limpo)}</t></is></c>'
        return a + f"><v>{float(v)!r}</v></c>"

    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    cab = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    pac = "http://schemas.openxmlformats.org/package/2006"
    tipo = "application/vnd.openxmlformats-officedocument.spreadsheetml"
    k = range(1, len(folhas) + 1)
    with zipfile.ZipFile(destino, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", cab + f'<Types xmlns="{pac}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                   f'<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="{tipo}.sheet.main+xml"/>'
                   f'<Override PartName="/xl/styles.xml" ContentType="{tipo}.styles+xml"/>'
                   + "".join(f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="{tipo}.worksheet+xml"/>' for i in k) + "</Types>")
        z.writestr("_rels/.rels", cab + f'<Relationships xmlns="{pac}/relationships"><Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        z.writestr("xl/workbook.xml", cab + f'<workbook {ns} xmlns:r="{rel}"><sheets>'
                   + "".join(f'<sheet name="{escape(f[0])}" sheetId="{i}" r:id="rId{i}"/>' for i, f in zip(k, folhas)) + '</sheets><calcPr fullCalcOnLoad="1"/></workbook>')
        z.writestr("xl/_rels/workbook.xml.rels", cab + f'<Relationships xmlns="{pac}/relationships">'
                   + "".join(f'<Relationship Id="rId{i}" Type="{rel}/worksheet" Target="worksheets/sheet{i}.xml"/>' for i in k)
                   + f'<Relationship Id="rId{len(folhas) + 1}" Type="{rel}/styles" Target="styles.xml"/></Relationships>')
        z.writestr("xl/styles.xml", _ESTILOS_XML)
        for i, (_, larguras, fixa, linhas) in zip(k, folhas):
            z.writestr(f"xl/worksheets/sheet{i}.xml", cab + f'<worksheet {ns}><sheetViews><sheetView workbookViewId="0"><pane ySplit="{fixa}" topLeftCell="A{fixa + 1}" '
                       f'activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'
                       + "".join(f'<col min="{j}" max="{j}" width="{w}" customWidth="1"/>' for j, w in enumerate(larguras, 1)) + "</cols><sheetData>"
                       + "".join(f'<row r="{r}">' + "".join(cel(f"{chr(65 + j)}{r}", c) for j, c in enumerate(l)) + "</row>" for r, l in enumerate(linhas, 1))
                       + '</sheetData><pageSetup paperSize="9" orientation="landscape"/></worksheet>')


def _excel(destino, pilhas, tot, titulo):
    L = [[(titulo, "titulo")], [],
         [(x, "cab") for x in (t("Pilha"), t("Coluna"), t("Comprimento (m)"), t("Altura máxima (m)"), t("Área (m²)"), t("Espessura (m)"),
                               t("Volume empilhado (m³)"), t("Coeficiente"), t("Volume sólido (m³)"))]]
    subs = []
    for p in pilhas:
        if not p["colunas"]:
            continue
        r0 = len(L) + 1
        for c in p["colunas"]:
            r = len(L) + 1
            L.append([(p["nome"], ""), (c["nome"], ""), (c["comprimento"], "n2"), (c["altura"], "n2"), (c["area"], "n2"), (c["esp"], "editar"),
                      (("f", f"E{r}*F{r}", c["volume"] or 0.0), "n2"), (None, ""), (None, "")])
        r, r1 = len(L) + 1, len(L)
        subs.append(r)
        L.append([(t("Subtotal de {pilha}", pilha=p["nome"]), "sub"), (None, "sub"), (None, "sub"), (None, "sub"),
                  (("f", f"SUM(E{r0}:E{r1})", p["area"]), "sub2"), (None, "sub"), (("f", f"SUM(G{r0}:G{r1})", p["volume"]), "sub2"),
                  (p["coef"], "editar3"), (("f", f'IF(H{r}="","",G{r}*H{r})', p["solido"]), "sub2")])
    soma = lambda col: "+".join(f"{col}{r}" for r in subs)
    coefs = "+".join(f"COUNT(H{r})" for r in subs)          # o total sólido só com o coeficiente de todas as pilhas
    L.append([(t("Total"), "tot"), (None, "tot"), (None, "tot"), (None, "tot"), (("f", soma("E"), tot["area"]), "tot2"), (None, "tot"),
              (("f", soma("G"), tot["volume"]), "tot2"), (None, "tot"), (("f", f'IF({coefs}<{len(subs)},"",{soma("I")})', tot["solido"]), "tot2")])
    L += [[], [(t("As células amarelas podem mudar-se: os volumes acompanham."), "")],
          [(t("Volume empilhado = área × espessura, com os vazios entre os toros. Volume sólido = empilhado × coeficiente."), "")]]
    if tot["faltam"]:
        L.append([(t("Colunas sem espessura, fora dos volumes: {n}.", n=tot["faltam"]), "")])
    V = [[(x, "cab") for x in (t("Pilha"), t("Coluna"), t("Vértice|contorno"), t("Distância (m)"), t("Cota (m)"), "E", "N")]]
    for p in pilhas:
        for c in p["colunas"]:
            eixo = _eixo(c)
            for i, (s, z) in enumerate(c["pts"], 1):
                e, n = eixo_nuvem.ponto(eixo, s)[0]
                V.append([(p["nome"], ""), (c["nome"], ""), (i, ""), (s, "n3"), (z, "n3"), (float(e), "n3"), (float(n), "n3")])
    _xlsx(destino, [(t("Volumes"), (26, 16, 14, 14, 12, 13, 16, 13, 16), 3, L), (t("Contornos"), (26, 16, 9, 13, 12, 15, 15), 1, V)])


# ---------------------------------------------------------------- DXF
def _n(v, casas=2):
    return "—" if v is None else idioma.num(v, casas)


def _rotulo(c):
    return t("Área {a} m² · espessura {e} m · volume {v} m³", a=_n(c["area"]), e=_n(c["esp"]), v=_n(c["volume"]))


def _dxf_novo():
    import ezdxf

    doc = ezdxf.new("R2010", setup=True)
    doc.units = ezdxf.units.M
    doc.styles.add("VERTICE", font="arial.ttf")
    for nome, cor in (("PILHAS_CONTORNO", 1), ("PILHAS_EIXO", 5), ("PILHAS_FAIXA", 3), ("PILHAS_TEXTO", 7), ("PILHAS_COTA", 8)):
        doc.layers.add(nome, color=cor)
    return doc, doc.modelspace()


def _dxf_perfis(destino, pilhas):
    """Os perfis deitados, à escala: uma linha de perfis por pilha, com as colunas ao lado umas das outras."""
    doc, msp = _dxf_novo()
    txt = lambda s, x, y, h=0.2: msp.add_text(s, height=h, dxfattribs={"layer": "PILHAS_TEXTO", "style": "VERTICE", "insert": (x, y)})
    y, maior = 0.0, 1.0
    for p in pilhas:
        if not p["colunas"]:
            continue
        alto = max(max(q[1] for q in c["pts"]) - min(q[1] for q in c["pts"]) for c in p["colunas"])
        y -= alto + 1.5
        txt(p["nome"], 0, y + alto + 0.8, 0.4)
        x = 0.0
        for c in p["colunas"]:
            s0, z0 = min(q[0] for q in c["pts"]), min(q[1] for q in c["pts"])
            base = math.floor(z0)
            msp.add_lwpolyline([(x + s - s0, y + z - z0) for s, z in c["pts"]], close=True, dxfattribs={"layer": "PILHAS_CONTORNO"})
            msp.add_line((x, y + base - z0), (x + c["comprimento"], y + base - z0), dxfattribs={"layer": "PILHAS_COTA"})
            txt(t("Cota {z} m", z=_n(base)), x, y + base - z0 - 0.25, 0.15)
            txt(c["nome"], x, y - 1.6, 0.25)
            txt(_rotulo(c), x, y - 1.95, 0.18)
            x += max(c["comprimento"], 6.0) + 2.0
        maior = max(maior, x)
        y -= 2.6
    doc.set_modelspace_vport(height=max(-y, maior * 0.6) * 1.05, center=(maior / 2, y / 2))
    doc.saveas(destino)


def _dxf_3d(destino, pilhas):
    """No sítio, nas coordenadas do projeto: contornos ao alto, eixos e a faixa de cada coluna em planta."""
    doc, msp = _dxf_novo()
    xs = []
    for p in pilhas:
        for c in p["colunas"]:
            eixo = _eixo(c)
            P = [(*eixo_nuvem.ponto(eixo, s)[0], z) for s, z in eixo_nuvem.dobrar(c["pts"], eixo)]
            z0, z1 = min(q[2] for q in P), max(q[2] for q in P)
            meio, faixa = _faixa(c)
            msp.add_polyline3d(P, close=True, dxfattribs={"layer": "PILHAS_CONTORNO"})
            msp.add_polyline3d([(*q, z0) for q in meio], dxfattribs={"layer": "PILHAS_EIXO"})
            msp.add_polyline3d([(*q, z0) for q in faixa], close=True, dxfattribs={"layer": "PILHAS_FAIXA"})
            onde, u = eixo_nuvem.ponto(meio, eixo_nuvem.comprimento(meio) / 2)
            msp.add_text(f"{p['nome']} · {c['nome']}", height=0.3, rotation=math.degrees(math.atan2(u[1], u[0])),
                         dxfattribs={"layer": "PILHAS_TEXTO", "style": "VERTICE", "insert": (*onde, z1)})
            xs += faixa
    lo, hi = np.min(xs, 0), np.max(xs, 0)
    doc.set_modelspace_vport(height=float(max(hi - lo)) * 1.1, center=tuple((lo + hi) / 2))
    doc.saveas(destino)


# ---------------------------------------------------------------- relatório
def _jpg(im) -> str:
    from osgeo import gdal

    gdal.UseExceptions()
    mem = gdal.GetDriverByName("MEM").Create("", im.shape[2], im.shape[1], 3, gdal.GDT_Byte)
    for b in range(3):
        mem.GetRasterBand(b + 1).WriteArray(im[b])
    nome = f"/vsimem/pilhas_{time.time_ns()}.jpg"
    gdal.GetDriverByName("JPEG").CreateCopy(nome, mem, options=["QUALITY=85"])
    f = gdal.VSIFOpenL(nome, "rb")
    try:
        d = gdal.VSIFReadL(1, gdal.VSIStatL(nome).size, f)
    finally:
        gdal.VSIFCloseL(f)
        gdal.Unlink(nome)
    return "data:image/jpeg;base64," + base64.b64encode(bytes(d)).decode("ascii")


def _imagem(ler_pontos, cx, minimo):
    """A caixa (x0, y0, x1, y1) em imagem, com os pontos a 2 × 2 px. (data URL ou None, W, H, píxel)"""
    px = max((cx[2] - cx[0]) / IMAGEM, (cx[3] - cx[1]) / IMAGEM, minimo)
    W, H = max(1, math.ceil((cx[2] - cx[0]) / px)), max(1, math.ceil((cx[3] - cx[1]) / px))
    r = ler_pontos(cx, px)
    if r is None:
        return None, W, H, px
    x, y, d, c = r
    dx, dy = np.array([0, px, 0, px]), np.array([0, 0, -px, -px])
    x4, y4 = (x[:, None] + dx).ravel(), (y[:, None] + dy).ravel()
    m = (x4 < cx[2]) & (y4 > cx[1])
    im = planta_nuvem.desenhar((x4[m], y4[m], np.repeat(d, 4)[m], np.repeat(c, 4, 0)[m]), cx[0], cx[3], W, H, px, "rgb", 0, 1)
    return _jpg(im), W, H, px


def _svg(im, W, H, dentro, titulo):
    img = f"<image href='{im}' width='{W}' height='{H}'/>" if im else ""
    return (f"<svg viewBox='0 0 {W} {H}' role='img' aria-label='{escape(titulo, True)}' style='width:100%;max-height:150mm;border:1px solid #bbb;background:#fff'>"
            f"{img}{dentro}</svg>")


def _passo(v):
    p = 10 ** math.floor(math.log10(v))
    return next(m * p for m in (1, 2, 5, 10) if m * p >= v)


def _planta_svg(arquivos, p):
    cantos = np.array([q for c in p["colunas"] for q in _faixa(c)[1]])
    lo, hi = cantos.min(0) - 2, cantos.max(0) + 2
    cx = (*map(float, lo), *map(float, hi))
    im, W, H, px = _imagem(lambda cx, r: planta_nuvem.Fatia(arquivos, cx, "cota", -1e5, 1e5).ler(cx, r, True), cx, 0.01)
    xy = lambda q: ((q[0] - cx[0]) / px, (cx[3] - q[1]) / px)
    f, d = max(W, H) / 60, []
    for c in p["colunas"]:
        E, F = _faixa(c)
        d.append("<polygon points='" + " ".join("{:.1f},{:.1f}".format(*xy(q)) for q in F) + "' fill='rgba(242,194,0,.12)' stroke='#f2c200' stroke-width='1.5'/>")
        d.append("<polyline points='" + " ".join("{:.1f},{:.1f}".format(*xy(q)) for q in E) + "' fill='none' stroke='#e02020' stroke-width='2'/>")
        onde, u = eixo_nuvem.ponto(E, eixo_nuvem.comprimento(E) / 2)
        ang = math.degrees(math.atan2(-u[1], u[0]))
        ang = ang - 180 if ang > 90 else ang + 180 if ang <= -90 else ang
        mx, my = xy(onde)
        d.append(f"<text transform='translate({mx:.1f} {my:.1f}) rotate({ang:.1f})' y='{-f * .3:.1f}' font-size='{f:.1f}' text-anchor='middle' "
                 f"fill='#111' stroke='#fff' stroke-width='{f / 5:.1f}' paint-order='stroke'>{escape(c['nome'])}</text>")
    k = _passo(max(W * px / 6, 0.5))
    d.append(f"<path d='M{f:.1f} {H - f:.1f}h{k / px:.1f}' stroke='#111' stroke-width='3'/><text x='{f:.1f}' y='{H - f * 1.5:.1f}' font-size='{f:.1f}' "
             f"fill='#111' stroke='#fff' stroke-width='{f / 5:.1f}' paint-order='stroke'>{_n(k, 0 if k >= 1 else 1)} m</text>")
    return _svg(im, W, H, "".join(d), p["nome"])


def _perfil_svg(arquivos, c):
    s, z = [q[0] for q in c["pts"]], [q[1] for q in c["pts"]]
    cx = (min(s) - 1, min(z) - 0.8, max(s) + 1, max(z) + 0.8)
    fonte = eixo_nuvem.Curva(arquivos, _eixo(c), c["largura"]) if c["meio"] else planta_nuvem.Vertical(arquivos, c["a"], c["b"], c["largura"], False)
    im, W, H, px = _imagem(lambda cx, r: fonte.ler(cx, r, "rgb"), cx, 0.005)
    f, d, k = W / 65, [], _passo((cx[2] - cx[0]) / 12)
    casas = 0 if k >= 1 else 1
    for i in range(math.ceil(cx[1] / k), math.floor(cx[3] / k) + 1):
        y = (cx[3] - i * k) / px
        d.append(f"<path d='M0 {y:.1f}H{W}' stroke='#888' stroke-opacity='.35'/><text x='3' y='{y - 2:.1f}' font-size='{f:.1f}' fill='#333'>{_n(i * k, casas)}</text>")
    for i in range(0, math.floor((cx[2] - min(s)) / k) + 1):
        x = (min(s) + i * k - cx[0]) / px
        d.append(f"<path d='M{x:.1f} {H}v{-f / 2:.1f}' stroke='#333'/><text x='{x + 2:.1f}' y='{H - 3}' font-size='{f:.1f}' fill='#333'>{_n(i * k, casas)}</text>")
    d.append("<polygon points='" + " ".join(f"{(q[0] - cx[0]) / px:.1f},{(cx[3] - q[1]) / px:.1f}" for q in c["pts"])
             + "' fill='rgba(224,32,32,.08)' stroke='#e02020' stroke-width='2'/>")
    return _svg(im, W, H, "".join(d), c["nome"])


def _relatorio(arquivos, pilhas, tot, titulo, projeto, vista):
    from gnss_relatorio import CSS

    e = escape
    p = [f"<h1>{e(titulo)}</h1><div class='sub'>{e(projeto)}{' · ' if projeto else ''}{e(idioma.data_hora(datetime.now()))}</div>"]
    cab = "".join(f"<th>{x}</th>" for x in (t("Pilha"), t("Colunas|pilhas"), t("Área (m²)"), t("Volume empilhado (m³)"), t("Coeficiente"), t("Volume sólido (m³)")))
    num = lambda v, casas=2: f"<td class='n'>{_n(v, casas)}</td>"
    p.append(f"<h2>{t('Resumo')}</h2><table><tr>{cab}</tr>" + "".join(
        f"<tr><td>{e(q['nome'])}</td>{num(len(q['colunas']), 0)}{num(q['area'])}{num(q['volume'])}{num(q['coef'], 3)}{num(q['solido'])}</tr>" for q in pilhas)
        + f"<tr class='tot'><td>{t('Total')}</td>{num(tot['colunas'], 0)}{num(tot['area'])}{num(tot['volume'])}<td></td>{num(tot['solido'])}</tr></table>")
    p.append("<p class='cit'>" + t("Volume empilhado = área × espessura, com os vazios entre os toros. Volume sólido = empilhado × coeficiente.") + "</p>")
    if tot["faltam"]:
        p.append("<p class='mal'>" + t("Colunas sem espessura, fora dos volumes: {n}.", n=tot["faltam"]) + "</p>")
    if vista:
        p.append(f"<h2>{t('Vista da nuvem')}</h2><img src='{vista}' alt='{e(t('Vista da nuvem'), True)}'>")
    cab = "".join(f"<th>{x}</th>" for x in (t("Coluna"), t("Comprimento (m)"), t("Altura máxima (m)"), t("Área (m²)"), t("Espessura (m)"), t("Volume empilhado (m³)")))
    for q in pilhas:
        p.append(f"<h2 class='nova'>{e(q['nome'])}</h2><figure>{_planta_svg(arquivos, q)}<figcaption>"
                 + t("Vista de cima: os eixos dos perfis (vermelho) e a faixa de cada coluna (amarelo).") + f"</figcaption></figure><table><tr>{cab}</tr>"
                 + "".join(f"<tr><td>{e(c['nome'])}</td>{num(c['comprimento'])}{num(c['altura'])}{num(c['area'])}{num(c['esp'])}{num(c['volume'])}</tr>" for c in q["colunas"])
                 + f"<tr class='tot'><td>{t('Subtotal')}</td><td></td><td></td>{num(q['area'])}<td></td>{num(q['volume'])}</tr></table>")
        for c in q["colunas"]:
            p.append(f"<figure><figcaption><strong>{e(q['nome'])} · {e(c['nome'])}</strong> · {_rotulo(c)}</figcaption>{_perfil_svg(arquivos, c)}</figure>")
    css = CSS + "tr.tot td{font-weight:600;background:#eef2f6} figure{margin:0 0 5mm;break-inside:avoid} figcaption{font-size:9pt;margin:1mm 0} img{max-width:100%;border:1px solid #bbb} @media print{h2.nova{break-before:page}}"
    return (f"<!DOCTYPE html><html lang='{idioma.lang_html()}'><head><meta charset='utf-8'><title>{e(titulo)}</title><style>{css}</style></head><body>"
            + "".join(p) + "</body></html>")


# ---------------------------------------------------------------- pedidos
def _raiz(pid) -> Path:
    base = projeto_dados.pasta_saidas(pid) if pid and projeto_dados.existe(pid) else projeto_dados.SAIDAS
    return Path(base) / "pilhas"


def exportar(dados, pedido: dict) -> tuple[int, dict]:
    """{projeto?, pilhas, nuvens, vista? (JPEG em data URL)} → os quatro ficheiros numa pasta nova."""
    pid = str(pedido.get("projeto") or "")
    pilhas = [p for p in limpar(pedido) if p["colunas"]]
    if not pilhas:
        return 400, {"erro": t("Ainda não há colunas para exportar.")}
    nuvens = [Path(str(n)).name for n in pedido.get("nuvens") or []]
    arquivos = [dados / n for n in nuvens if n.endswith(".copc.laz") and (dados / n).is_file()]
    vista = str(pedido.get("vista") or "")
    if not re.fullmatch(r"data:image/jpeg;base64,[A-Za-z0-9+/=]+", vista):
        vista = ""
    projeto = ""
    if pid and projeto_dados.existe(pid):
        projeto = str(projeto_dados._ler_json(projeto_dados.arq(pid, "projeto"), {}).get("nome") or pid)
    tot, titulo = medir(pilhas), t("Volumes das pilhas de madeira")
    pasta = _raiz(pid) / datetime.now().strftime("%Y-%m-%d_%H%M%S")
    pasta.mkdir(parents=True, exist_ok=True)
    _excel(pasta / "pilhas.xlsx", pilhas, tot, titulo)
    _dxf_perfis(pasta / "pilhas_perfis.dxf", pilhas)
    _dxf_3d(pasta / "pilhas_3d.dxf", pilhas)
    (pasta / "pilhas_relatorio.html").write_text(_relatorio(arquivos, pilhas, tot, titulo, projeto, vista), "utf-8")
    return 200, {"nome": pasta.name, "pasta": str(pasta), "volume": tot["volume"], "faltam": tot["faltam"], "sem_nuvem": not arquivos}


def abrir(pedido: dict) -> tuple[int, dict]:
    nome = str(pedido.get("nome") or "")
    p = _raiz(str(pedido.get("projeto") or "")) / nome
    if not re.fullmatch(r"[\d_-]+", nome) or not p.is_dir():
        return 404, {"erro": t("Não encontrei essa exportação.")}
    os.startfile(str(p / "pilhas_relatorio.html" if pedido.get("relatorio") else p))       # noqa: S606 — a pedido do utilizador
    return 200, {"ok": True}


def tratar(dados, caminho: str, pedido: dict) -> tuple[int, dict]:
    acao = caminho.rsplit("/", 1)[-1]
    f = {"ler": ler, "gravar": gravar, "abrir": abrir, "exportar": lambda p: exportar(dados, p)}.get(acao)
    if not f:
        return 404, {"erro": t("Pedido inválido.")}
    try:
        return f(pedido)
    except (KeyError, TypeError, ValueError, IndexError, AttributeError):
        import traceback
        traceback.print_exc()
        return 400, {"erro": t("Pedido inválido.")}
    except Exception as e:  # noqa: BLE001 — erro do PDAL ou do disco: mostra-se na janela
        __import__("traceback").print_exc()
        return 500, {"erro": t("Não foi possível concluir: {erro}", erro=e)}
