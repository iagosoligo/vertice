"""
geometria_dxf.py — DXF genérico em coordenadas reais (ligações, superfície da obra)
==================================================================================
Recebe entidades já calculadas no editor:
  {"tipo": "linha", "camada", "pts": [[x, y], ...]}
  {"tipo": "arco",  "camada", "centro", "R", "p0", "p1"}     (arco pelo caminho mais curto de p0 a p1)
  {"tipo": "texto", "camada", "pos", "texto", "esc"}
  {"tipo": "ponto", "camada", "p": [x, y, z], "rotulo"}       (ponto 3D com cruz, número e cota)
e faces (triângulos [[x, y, z] x 3]) que vão para uma camada de superfície (3DFACE).
"""

from __future__ import annotations

import math
import re
from pathlib import Path

import ezdxf
from ezdxf.enums import TextEntityAlignment as AL


def exportar(pedido: dict, pasta: Path, base: str, config: dict) -> dict:
    escala = float(config.get("escala", 500))
    h = float(config.get("altura_texto_mm", 1.5)) * escala / 1000
    doc = ezdxf.new("R2018", setup=True)
    doc.units = ezdxf.units.M
    doc.styles.add("VERTICE", font="arial.ttf")
    msp = doc.modelspace()

    def camada(nome, cor=7):
        nome = re.sub(r"[^\w-]+", "_", str(nome or "0"))
        if nome not in doc.layers:
            doc.layers.add(nome, color=cor)
        return nome

    for e in pedido.get("entidades") or []:
        lay = camada(e.get("camada"), 1 if "BORDO" in str(e.get("camada")) else 7)
        if e["tipo"] == "linha" and len(e.get("pts") or []) > 1:
            msp.add_lwpolyline([tuple(map(float, p[:2])) for p in e["pts"]], dxfattribs={"layer": lay})
        elif e["tipo"] == "arco":
            c, p0, p1 = e["centro"], e["p0"], e["p1"]
            a0 = math.degrees(math.atan2(p0[1] - c[1], p0[0] - c[0]))
            a1 = math.degrees(math.atan2(p1[1] - c[1], p1[0] - c[0]))
            d = (a1 - a0 + 540) % 360 - 180
            ini, fim = (a0, a1) if d > 0 else (a1, a0)
            msp.add_arc((float(c[0]), float(c[1])), float(e["R"]), ini, fim, dxfattribs={"layer": lay})
        elif e["tipo"] == "ponto":                  # ponto 3D com número (em cima) e cota (em baixo)
            x, y, z = (float(v) for v in e["p"])
            msp.add_point((x, y, z), dxfattribs={"layer": lay})
            msp.add_line((x - h * 0.4, y - h * 0.4), (x + h * 0.4, y + h * 0.4), dxfattribs={"layer": lay})
            msp.add_line((x - h * 0.4, y + h * 0.4), (x + h * 0.4, y - h * 0.4), dxfattribs={"layer": lay})
            for txt, dy, al in ((e.get("rotulo", ""), h * 0.5, AL.BOTTOM_LEFT), (f"{z:.3f}", -h * 0.5, AL.TOP_LEFT)):
                if txt:
                    t = msp.add_text(str(txt), height=h * 0.7, dxfattribs={"layer": lay, "style": "VERTICE"})
                    t.set_placement((x + h * 0.6, y + dy), align=al)
        elif e["tipo"] == "texto":
            t = msp.add_text(str(e.get("texto", "")), height=h * float(e.get("esc", 1)),
                             dxfattribs={"layer": lay, "style": "VERTICE", "rotation": float(e.get("rot", 0) or 0)})
            t.set_placement(tuple(map(float, e["pos"][:2])), align=AL.MIDDLE_CENTER)
    faces = pedido.get("faces") or []
    if faces:
        lay = camada(pedido.get("camada_faces") or "SUPERFICIE", 9)
        for f in faces:
            a, b, c = (tuple(map(float, q)) for q in f)
            msp.add_3dface([a, b, c, c], dxfattribs={"layer": lay})
    pasta.mkdir(parents=True, exist_ok=True)
    nome = re.sub(r"[^\w-]+", "_", pedido.get("nome") or "geometria").strip("_")[:60] or "geometria"
    saida = pasta / f"{base}_{nome}.dxf"
    doc.saveas(saida)
    return {"arquivo": saida.name, "pasta": str(pasta), "faces": len(faces)}


# ---------------------------------------------------------------- desenho CAD (separador CAD da Superfície)
def _hex_rgb(h):
    h = str(h or "").lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) if len(h) == 6 else (255, 255, 255)


def acrescentar_desenho(doc, desenho: dict, escala: float = 500, altura_mm: float = 2.0) -> int:
    """Junta ao DXF as linhas do desenho: polilinhas 3D na camada de cada uma, com a cor e o tipo de linha da camada.
    desenho: {camadas: [{nome, cor, tipo: "continua"|"tracejada"}], linhas: [{camada, pts: [[x, y, z]], fechada}]}"""
    if not desenho or not (desenho.get("linhas") or desenho.get("parcelas") or desenho.get("insercoes") or desenho.get("textos")
                           or desenho.get("cotasDxf")):
        return 0
    if "DASHED" not in doc.linetypes:
        doc.linetypes.add("DASHED", pattern=[0.75, 0.5, -0.25], description="Tracejada __ __ __")
    msp, n = doc.modelspace(), 0
    camadas = {c.get("nome"): c for c in desenho.get("camadas") or []}
    for nome, c in camadas.items():
        if not nome:
            continue
        lay = doc.layers.get(nome) if nome in doc.layers else doc.layers.add(nome)
        lay.rgb = _hex_rgb(c.get("cor"))
        if c.get("tipo") == "tracejada":
            lay.dxf.linetype = "DASHED"
        try:   # espessura da camada (mm) -> lineweight em centésimos de mm
            if float(c.get("espessura") or 0) > 0:
                lay.dxf.lineweight = int(round(float(c["espessura"]) * 100))
        except (TypeError, ValueError):
            pass
    try:
        k_lt = float(desenho.get("ltscale") or 1) or 1.0   # escala do tipo de linha do desenho
    except (TypeError, ValueError):
        k_lt = 1.0
    for l in desenho["linhas"]:
        pts = [tuple(float(v) for v in p[:3]) for p in l.get("pts") or [] if len(p) >= 3]
        if len(pts) < 2:
            continue
        nome = l.get("camada") or "0"
        if nome not in doc.layers:
            doc.layers.add(nome)
        if l.get("circulo") and l.get("fechada") and len(pts) >= 8:   # círculo do CAD: CIRCLE verdadeiro (centro e raio dos vértices)
            cx = sum(p[0] for p in pts) / len(pts); cy = sum(p[1] for p in pts) / len(pts)
            r = sum(((p[0] - cx) ** 2 + (p[1] - cy) ** 2) ** 0.5 for p in pts) / len(pts)
            e = msp.add_circle((cx, cy, sum(p[2] for p in pts) / len(pts)), r, dxfattribs={"layer": nome})
        else:
            e = msp.add_polyline3d(pts, close=bool(l.get("fechada")), dxfattribs={"layer": nome})
        if camadas.get(nome, {}).get("tipo") == "tracejada":
            e.dxf.ltscale = max(0.01, k_lt * escala / 1000)
        n += 1
        h = l.get("hatch")
        if h and l.get("fechada") and len(pts) >= 3:   # preenchimento: sólido, ANSI31 (diagonal) ou ANSI37 (cruzado)
            ha = msp.add_hatch(dxfattribs={"layer": nome})
            ha.paths.add_polyline_path([(p[0], p[1]) for p in pts], is_closed=True)
            if h.get("padrao") == "solido":
                ha.set_solid_fill()
            else:
                ha.set_pattern_fill("ANSI37" if h.get("padrao") == "cruzado" else "ANSI31", scale=max(0.05, escala / 1250))
            ha.rgb = _hex_rgb(h.get("cor") or camadas.get(nome, {}).get("cor"))
    n += acrescentar_blocos(doc, desenho, camadas, escala)
    n += acrescentar_textos(doc, desenho.get("textos") or [], camadas, escala, altura_mm)
    n += acrescentar_cotas(doc, desenho.get("cotasDxf") or [], desenho.get("cotasCamada") or "COTAS", escala,
                           float(desenho.get("cotasAltura") or altura_mm))
    acrescentar_parcelas(doc, desenho.get("parcelas") or [], escala, altura_mm)
    return n


def acrescentar_textos(doc, textos: list, camadas: dict, escala: float = 500, altura_mm: float = 2.0) -> int:
    """Textos do CAD: MTEXT na camada do texto, com a altura real (mm no papel x escala), rotação e alinhamento."""
    msp, n = doc.modelspace(), 0
    if textos and "VERTICE" not in doc.styles:
        doc.styles.add("VERTICE", font="arial.ttf")
    for t in textos:
        txt = str(t.get("texto") or "").strip()
        pos = t.get("pos") or []
        if not txt or len(pos) < 2:
            continue
        cam = t.get("camada") or "0"
        if cam not in doc.layers:
            lay = doc.layers.add(cam)
            if camadas.get(cam, {}).get("cor"):
                lay.rgb = _hex_rgb(camadas[cam]["cor"])
        h = float(t.get("altura_mm") or altura_mm) * float(escala) / 1000
        m = msp.add_mtext(txt.replace("\r", "").replace("\n", "\\P"), dxfattribs={"layer": cam, "char_height": h, "style": "VERTICE"})
        # 7 = em baixo à esquerda (como a linha de base no ecrã); 5 = ao centro
        m.set_location((float(pos[0]), float(pos[1]), float(pos[2]) if len(pos) > 2 else 0.0),
                       rotation=float(t.get("rot") or 0), attachment_point=5 if t.get("alinhar") == "centro" else 7)
        n += 1
    return n


def acrescentar_cotas(doc, cotas: list, camada: str = "COTAS", escala: float = 500, altura_mm: float = 2.0) -> int:
    """Cotas (separador Cotas): as linhas e os textos tal como no ecrã, na camada das cotas, com a cor de cada cota."""
    if not cotas:
        return 0
    msp = doc.modelspace()
    if camada not in doc.layers:
        doc.layers.add(camada, color=4)
    if "VERTICE" not in doc.styles:
        doc.styles.add("VERTICE", font="arial.ttf")
    h = float(altura_mm) * float(escala) / 1000
    for c in cotas:
        rgb = _hex_rgb(c.get("cor") or "#4fc3f7")
        for l in c.get("linhas") or []:
            if len(l) >= 2:
                e = msp.add_lwpolyline([(float(q[0]), float(q[1])) for q in l], dxfattribs={"layer": camada})
                e.rgb = rgb
        for f in c.get("cheios") or []:   # pontas das setas e pontos (polígonos cheios)
            if len(f) >= 3:
                e = msp.add_hatch(dxfattribs={"layer": camada})
                e.paths.add_polyline_path([(float(q[0]), float(q[1])) for q in f], is_closed=True)
                e.rgb = rgb
        for t in c.get("textos") or []:
            txt = str(t.get("texto") or "").strip()
            if not txt:
                continue
            m = msp.add_mtext(txt.replace("\r", "").replace("\n", "\\P"),
                              dxfattribs={"layer": camada, "char_height": float(t.get("h") or h), "style": "VERTICE"})
            m.set_location((float(t["pos"][0]), float(t["pos"][1]), 0.0), rotation=float(t.get("rot") or 0),
                           attachment_point={"centro": 5, "direita": 6}.get(t.get("alinhar"), 4))
            m.rgb = rgb
    return len(cotas)


def acrescentar_blocos(doc, desenho: dict, camadas: dict, escala: float = 500) -> int:
    """Blocos do CAD: uma definição por bloco (linhas relativas ao ponto base) e um INSERT por inserção."""
    blocos, ins = desenho.get("blocos") or {}, desenho.get("insercoes") or []
    if not ins:
        return 0
    nomes = {}
    for nome, b in blocos.items():
        dxf_nome = re.sub(r"[^A-Za-z0-9_-]+", "_", str(nome))[:200] or "BLOCO"
        if dxf_nome in doc.blocks:
            doc.blocks.delete_block(dxf_nome, safe=False)
        bl = doc.blocks.new(name=dxf_nome)
        for l in b.get("linhas") or []:
            pts = [tuple(float(v) for v in q[:3]) for q in l.get("pts") or [] if len(q) >= 3]
            if len(pts) < 2:
                continue
            cam = l.get("camada") or "0"
            if cam not in doc.layers:
                doc.layers.add(cam)
            bl.add_polyline3d(pts, close=bool(l.get("fechada")), dxfattribs={"layer": cam})
            h = l.get("hatch")
            if h and l.get("fechada") and len(pts) >= 3:
                ha = bl.add_hatch(dxfattribs={"layer": cam})
                ha.paths.add_polyline_path([(q[0], q[1]) for q in pts], is_closed=True)
                if h.get("padrao") == "solido":
                    ha.set_solid_fill()
                else:
                    ha.set_pattern_fill("ANSI37" if h.get("padrao") == "cruzado" else "ANSI31", scale=max(0.05, escala / 1250))
                ha.rgb = _hex_rgb(h.get("cor") or camadas.get(cam, {}).get("cor"))
        nomes[nome] = dxf_nome
    msp, n = doc.modelspace(), 0
    for i in ins:
        if i.get("bloco") not in nomes:
            continue
        x, y, z = (float(v) for v in (i.get("pos") or [0, 0, 0])[:3])
        k = float(i.get("escala") or 1)
        msp.add_blockref(nomes[i["bloco"]], (x, y, z), dxfattribs={"rotation": float(i.get("rot") or 0), "xscale": k, "yscale": k, "zscale": 1})
        n += 1
    return n


def acrescentar_parcelas(doc, parcelas: list, escala: float = 500, altura_mm: float = 2.0) -> int:
    """Parcelas: contorno (PARCELAS), preenchimento opcional e etiqueta (PARCELAS_ETIQUETAS), centrada no ponto da etiqueta."""
    from ezdxf.enums import TextEntityAlignment as AL
    msp, n = doc.modelspace(), 0
    for nome, cor in (("PARCELAS", 4), ("PARCELAS_ETIQUETAS", 7)):
        if nome not in doc.layers:
            doc.layers.add(nome, color=cor)
    if "VERTICE" not in doc.styles:
        doc.styles.add("VERTICE", font="arial.ttf")
    h = float(altura_mm) * float(escala) / 1000
    for p in parcelas:
        if p.get("visivel") is False:
            continue
        pts = [(float(q[0]), float(q[1])) for q in p.get("pts") or [] if len(q) >= 2]
        if len(pts) < 3:
            continue
        rgb = _hex_rgb(p.get("cor"))
        e = msp.add_lwpolyline(pts, close=True, dxfattribs={"layer": "PARCELAS"})
        e.rgb = rgb
        ilhas = [[(float(q[0]), float(q[1])) for q in il if len(q) >= 2] for il in (p.get("ilhas") or [])]
        ilhas = [il for il in ilhas if len(il) >= 3]
        for il in ilhas:   # as ilhas (áreas descontadas) também se desenham ("h" é a altura do texto)
            msp.add_lwpolyline(il, close=True, dxfattribs={"layer": "PARCELAS"}).rgb = rgb
        pre = p.get("preenchimento")
        if pre in ("solido", "diagonal", "cruzado"):
            ha = msp.add_hatch(dxfattribs={"layer": "PARCELAS"})
            ha.paths.add_polyline_path(pts, is_closed=True)
            for il in ilhas:   # furos no preenchimento
                ha.paths.add_polyline_path(il, is_closed=True)
            if pre == "solido":
                ha.set_solid_fill()
                try:
                    ha.transparency = 0.7   # 70 % transparente, para não tapar o desenho
                except Exception:  # noqa: BLE001 (versões antigas do ezdxf)
                    pass
            else:
                ha.set_pattern_fill("ANSI37" if pre == "cruzado" else "ANSI31", scale=max(0.05, escala / 1250))
            ha.rgb = rgb
        linhas = [str(t) for t in p.get("texto") or [] if str(t).strip()]
        pos = p.get("pos") or pts[0]
        for i, t in enumerate(linhas):
            alt = h * (1.2 if i == 0 else 1.0)
            y = float(pos[1]) - (i - (len(linhas) - 1) / 2) * h * 1.6
            tx = msp.add_text(t, height=alt, dxfattribs={"layer": "PARCELAS_ETIQUETAS", "style": "VERTICE"})
            tx.set_placement((float(pos[0]), y), align=AL.MIDDLE_CENTER)
        n += 1
    return n


def aplicar_camadas_biblioteca(doc, camadas: list) -> int:
    """Camadas padrão da Biblioteca: as camadas do DXF com o mesmo nome ficam com a cor e o tipo de linha de lá
    (as do CAD do projeto aplicam-se a seguir e ganham, se tiverem estilo próprio)."""
    n = 0
    for cm in camadas or []:
        nome = str(cm.get("nome") or "")
        if not nome:
            continue
        lay = doc.layers.get(nome) if nome in doc.layers else (doc.layers.add(nome) if cm.get("criar") else None)
        if lay is None:
            continue
        lay.rgb = _hex_rgb(cm.get("cor"))
        if cm.get("tipo") == "tracejada":
            if "DASHED" not in doc.linetypes:
                doc.linetypes.add("DASHED", pattern=[0.75, 0.5, -0.25], description="Tracejada __ __ __")
            lay.dxf.linetype = "DASHED"
        else:
            lay.dxf.linetype = "Continuous"
        n += 1
    return n


def exportar_desenho(desenho: dict, pasta: Path, base: str, config: dict, camadas: list | None = None) -> dict:
    """DXF só com o desenho CAD (para projetos sem superfície)."""
    doc = ezdxf.new("R2018", setup=True)
    doc.units = ezdxf.units.M
    # as camadas que o desenho vai usar ganham já o estilo da Biblioteca (o do projeto aplica-se por cima)
    usadas = {l.get("camada") for l in (desenho.get("linhas") or [])} | {t.get("camada") for t in (desenho.get("textos") or [])}
    usadas |= {desenho.get("cotasCamada") or "COTAS"} if desenho.get("cotasDxf") else set()
    usadas |= {"PARCELAS", "PARCELAS_ETIQUETAS"} if desenho.get("parcelas") else set()
    aplicar_camadas_biblioteca(doc, [{**c, "criar": True} for c in (camadas or []) if c.get("nome") in usadas])
    n = acrescentar_desenho(doc, desenho, float(config.get("escala", 500)), float(config.get("altura_texto_mm", 2)))
    pasta.mkdir(parents=True, exist_ok=True)
    saida = pasta / f"{base}_desenho.dxf"
    doc.saveas(saida)
    return {"arquivo": saida.name, "pasta": str(pasta), "linhas": n}
