r"""layout.py — Layouts de impressão (página Layout: layout.html + layout.js).

Um layout é uma folha (A4…A0, ao alto ou ao baixo) com elementos em milímetros de papel, com y para baixo a partir do
canto de cima à esquerda (como no SVG):
  linha    {pts: [[x, y]…], fechada, cor, esp (mm), traco ("3 1.5" ou null), preench (cor ou null), opac}
  circulo  {cx, cy, r, cor, esp, preench}
  texto    {x, y, texto, h (altura das maiúsculas, mm), negrito, ah ("start"|"middle"|"end"),
            av ("base"|"meio"|"topo"|"baixo"), rot (graus, anti-horário), cor, larg (fator de largura),
            quebra (largura em mm para partir em várias linhas, ou null)}
  imagem   {x, y, w, h, src (data URL)}
  vista    {x, y, w, h, fonte: "gabinete"|"sigef", escala (1:N), centro: [E, N], camadas (lista ou null = as visíveis),
            pontos, nums, moldura}: uma janela para o desenho CAD do Gabinete ou para o desenho do SIGEF, sempre o atual
            (rota /api/layout/modelo?fonte=…&escala=…; no SIGEF os rótulos arrumam-se para a escala da vista)
Todos podem ter: id, grupo (os do mesmo grupo escolhem-se juntos), camada (para o DXF) e bloqueado.
Ficam em <projeto>\layouts\<id>.json ({id, nome, folha, orientacao, elementos, origem?, atualizado_em}).
Saídas em <saídas>\Layouts\: PDF (a página manda o SVG que desenhou e o Edge/Chrome imprime-o no tamanho da folha)
e DXF (folha em milímetros, 1:1, com y para cima; textos com o estilo VERTICE/VERTICE_N; imagens ao lado).
"""
import base64
import json
import re
import time
from pathlib import Path

import projeto_dados
import idioma

FOLHAS = {"A4": (297, 210), "A3": (420, 297), "A2": (594, 420), "A1": (841, 594), "A0": (1189, 841)}


def tamanho(lay):
    w, h = FOLHAS.get(lay.get("folha"), FOLHAS["A3"])
    return (w, h) if lay.get("orientacao", "paisagem") == "paisagem" else (h, w)


def _pasta(pid):
    if not projeto_dados.existe(pid):
        return None
    p = projeto_dados.pasta(pid) / "layouts"
    p.mkdir(exist_ok=True)
    return p


def _id_valido(i):
    return bool(re.fullmatch(r"[A-Za-z0-9_-]{1,60}", str(i or "")))


def listar(q):
    pasta = _pasta(str(q.get("projeto") or ""))
    if not pasta:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    lista = []
    for a in sorted(pasta.glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True):
        try:
            d = json.loads(a.read_text("utf-8"))
            lista.append({"id": d.get("id") or a.stem, "nome": d.get("nome") or a.stem, "folha": d.get("folha"),
                          "orientacao": d.get("orientacao"), "elementos": len(d.get("elementos") or []),
                          "origem": {k: v for k, v in (d.get("origem") or {}).items() if k != "base"} or None, "atualizado_em": d.get("atualizado_em")})
        except (OSError, ValueError):
            continue
    return 200, {"layouts": lista}


def ler(q):
    pasta, lid = _pasta(str(q.get("projeto") or "")), str(q.get("id") or "")
    if not pasta:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    if not _id_valido(lid) or not (pasta / f"{lid}.json").is_file():
        return 404, {"erro": idioma.t("Layout não encontrado.")}
    return 200, {"layout": json.loads((pasta / f"{lid}.json").read_text("utf-8"))}


def gravar_layout(pid, lay):
    pasta = _pasta(pid)
    if not pasta:
        raise ValueError(idioma.t("Projeto não encontrado."))
    if not isinstance(lay, dict) or not isinstance(lay.get("elementos"), list):
        raise ValueError(idioma.t("Layout inválido."))
    if not _id_valido(lay.get("id")):
        import os
        lay["id"] = "l" + time.strftime("%Y%m%d%H%M%S") + os.urandom(2).hex()
    lay["atualizado_em"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    projeto_dados._gravar_json(pasta / f"{lay['id']}.json", lay)
    return lay


def gravar(pedido):
    try:
        lay = gravar_layout(str(pedido.get("projeto") or ""), pedido.get("layout"))
    except ValueError as e:
        return 400, {"erro": str(e)}
    return 200, {"ok": True, "id": lay["id"], "atualizado_em": lay["atualizado_em"]}


def apagar(pedido):
    pasta, lid = _pasta(str(pedido.get("projeto") or "")), str(pedido.get("id") or "")
    if not pasta or not _id_valido(lid):
        return 400, {"erro": idioma.t("Layout inválido.")}
    a = pasta / f"{lid}.json"
    if a.is_file():
        lixo = pasta / "_apagados"
        lixo.mkdir(exist_ok=True)
        a.replace(lixo / f"{lid}_{time.strftime('%Y%m%d_%H%M%S')}.json")
    return 200, {"ok": True}


def _saidas(pid):
    p = projeto_dados.pasta_saidas(pid) / "Layouts"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _nome_arquivo(t):
    import unicodedata
    t = "".join(c for c in unicodedata.normalize("NFD", str(t)) if unicodedata.category(c) != "Mn")
    return re.sub(r"[^A-Za-z0-9]+", "_", t).strip("_")[:60] or "layout"


def pdf(pedido):
    """A página manda o SVG da folha (o mesmo que desenha, sem a seleção); aqui imprime-se em PDF."""
    import voos_relatorio

    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    svg, nome = str(pedido.get("svg") or ""), _nome_arquivo(pedido.get("nome") or "layout")
    try:
        w, h = float(pedido.get("w")), float(pedido.get("h"))
    except (TypeError, ValueError):
        return 400, {"erro": idioma.t("Tamanho da folha inválido.")}
    if not svg.startswith("<svg"):
        return 400, {"erro": idioma.t("Desenho inválido.")}
    pasta = _saidas(pid)
    arq_html, arq_pdf = pasta / f"{nome}.html", pasta / f"{nome}.pdf"
    arq_html.write_text(f"""<!DOCTYPE html><html lang="pt"><head><meta charset="utf-8"><title>{nome}</title>
<style>@page {{ size: {w}mm {h}mm; margin: 0; }} html, body {{ margin: 0; padding: 0; }} svg {{ display: block; }}</style></head>
<body>{svg}</body></html>""", "utf-8")
    erro = voos_relatorio.html_para_pdf(arq_html, arq_pdf)
    if erro:
        return 500, {"erro": idioma.t("Não foi possível fazer o PDF: {erro}", erro=erro)}
    try:
        arq_html.unlink()
    except OSError:
        pass
    return 200, {"ok": True, "arquivo": str(arq_pdf), "pasta": str(pasta)}


def dxf(pedido):
    """O layout em DXF: folha em mm (1:1), y para cima. Para acabar no CAD."""
    import ezdxf
    from ezdxf.enums import TextEntityAlignment
    from ezdxf import colors

    pid = str(pedido.get("projeto") or "")
    lay = pedido.get("layout")
    if not projeto_dados.existe(pid) or not isinstance(lay, dict):
        return 400, {"erro": idioma.t("Layout inválido.")}
    W, H = tamanho(lay)
    pasta = _saidas(pid)
    nome = _nome_arquivo(lay.get("nome") or "layout")
    doc = ezdxf.new("R2010", setup=True)
    doc.units = ezdxf.units.MM
    for st, f in (("VERTICE", "arial.ttf"), ("VERTICE_N", "arialbd.ttf")):
        if st not in doc.styles:
            doc.styles.add(st, font=f)
    msp = doc.modelspace()
    Y = lambda y: H - float(y)

    def cam(e):
        n = re.sub(r"[^A-Za-z0-9_\-]", "_", str(e.get("camada") or "LAYOUT"))[:60] or "LAYOUT"
        if n not in doc.layers:
            doc.layers.add(n)
        return n

    def rgb(c):
        m = re.fullmatch(r"#?([0-9a-fA-F]{6})", str(c or ""))
        return tuple(int(m.group(1)[i:i + 2], 16) for i in (0, 2, 4)) if m else None

    def atrib(e, cor_chave="cor"):
        a = {"layer": cam(e)}
        c = rgb(e.get(cor_chave))
        if c and c != (0, 0, 0):
            a["true_color"] = colors.rgb2int(c)
        return a

    ALI = {("start", "base"): TextEntityAlignment.LEFT, ("middle", "base"): TextEntityAlignment.CENTER, ("end", "base"): TextEntityAlignment.RIGHT,
           ("start", "meio"): TextEntityAlignment.MIDDLE_LEFT, ("middle", "meio"): TextEntityAlignment.MIDDLE_CENTER, ("end", "meio"): TextEntityAlignment.MIDDLE_RIGHT,
           ("start", "topo"): TextEntityAlignment.TOP_LEFT, ("middle", "topo"): TextEntityAlignment.TOP_CENTER, ("end", "topo"): TextEntityAlignment.TOP_RIGHT,
           ("start", "baixo"): TextEntityAlignment.BOTTOM_LEFT, ("middle", "baixo"): TextEntityAlignment.BOTTOM_CENTER, ("end", "baixo"): TextEntityAlignment.BOTTOM_RIGHT}
    n_img = 0
    mods = {}
    for e in lay.get("elementos") or []:
        t = e.get("tipo")
        try:
            if t == "vista":
                mod = modelo_da_vista(pid, e, mods)
                def cam_vista(n, e=e):
                    nome = re.sub(r"[^A-Za-z0-9_\-]", "_", f"VISTA_{n}")[:60]
                    if nome not in doc.layers:
                        doc.layers.add(nome)
                    return nome
                vista_para_dxf(msp, e, mod, H, cam_vista)
                continue
            if t == "linha":
                pts = [(float(x), Y(y)) for x, y in e.get("pts") or []]
                if len(pts) < 2:
                    continue
                if e.get("preench"):
                    hh = msp.add_hatch(dxfattribs=atrib(e, "preench"))
                    hh.paths.add_polyline_path(pts, is_closed=True)
                    if float(e.get("opac", 1)) < 1:
                        hh.transparency = 1 - float(e.get("opac", 1))
                if e.get("cor") is not None and float(e.get("esp", 0.25)) > 0:
                    pl = msp.add_lwpolyline(pts, close=bool(e.get("fechada")), dxfattribs=atrib(e))
                    pl.dxf.const_width = 0
                    if e.get("traco"):
                        pl.dxf.linetype = "DASHED"
            elif t == "circulo":
                c = (float(e["cx"]), Y(e["cy"]))
                if e.get("preench"):
                    hh = msp.add_hatch(dxfattribs=atrib(e, "preench"))
                    hh.paths.add_edge_path().add_arc(c, float(e["r"]), 0, 360)
                msp.add_circle(c, float(e["r"]), dxfattribs=atrib(e))
            elif t == "texto":
                h = float(e.get("h") or 2.5)
                estilo = "VERTICE_N" if e.get("negrito") else "VERTICE"
                if e.get("quebra"):
                    m = msp.add_mtext(str(e.get("texto") or ""), dxfattribs={**atrib(e), "style": estilo, "char_height": h, "width": float(e["quebra"])})
                    m.set_location((float(e["x"]), Y(e["y"])), attachment_point=1)
                    continue
                for k, linha in enumerate(str(e.get("texto") or "").split("\n")):
                    tx = msp.add_text(linha, height=h, rotation=float(e.get("rot") or 0), dxfattribs={**atrib(e), "style": estilo})
                    if e.get("larg") and float(e["larg"]) != 1:
                        tx.dxf.width = float(e["larg"])
                    tx.set_placement((float(e["x"]), Y(float(e["y"]) + k * h * 1.6)), align=ALI.get((e.get("ah", "start"), e.get("av", "base")), TextEntityAlignment.LEFT))
            elif t == "imagem" and str(e.get("src", "")).startswith("data:image/"):
                cab, dados = e["src"].split(",", 1)
                ext = ".png" if "png" in cab else ".jpg"
                n_img += 1
                arq = pasta / f"{nome}_imagens" / f"img{n_img}{ext}"
                arq.parent.mkdir(exist_ok=True)
                arq.write_bytes(base64.b64decode(dados))
                px = _px(arq) or (256, 256)
                d = doc.add_image_def(filename=str(arq), size_in_pixel=px)
                msp.add_image(d, insert=(float(e["x"]), Y(float(e["y"]) + float(e["h"]))), size_in_units=(float(e["w"]), float(e["h"])), dxfattribs={"layer": cam(e)})
        except (KeyError, TypeError, ValueError):
            continue
    arq = pasta / f"{nome}.dxf"
    try:
        doc.saveas(arq)
    except PermissionError:
        return 409, {"erro": idioma.t("Não consegui guardar {nome}: está aberto no CAD?", nome=arq.name)}
    return 200, {"ok": True, "arquivo": str(arq), "pasta": str(pasta)}


def _px(arq):
    import struct
    b = Path(arq).read_bytes()
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return struct.unpack(">II", b[16:24])
    if b[:2] == b"\xff\xd8":
        i = 2
        while i < len(b) - 9:
            if b[i] != 0xFF:
                i += 1; continue
            if b[i + 1] in (0xC0, 0xC1, 0xC2):
                hh, ww = struct.unpack(">HH", b[i + 5:i + 9]); return ww, hh
            i += 2 + struct.unpack(">H", b[i + 2:i + 4])[0]
    return None


def abrir_pasta(pedido):
    import os
    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    os.startfile(str(_saidas(pid)))       # noqa: S606 — a pedido do utilizador
    return 200, {"ok": True}


# ---------------------------------------------------------------- vistas do desenho do Gabinete
ESCALAS = [50, 100, 125, 150, 200, 250, 300, 400, 500, 600, 750, 800, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 2750,
           3000, 3500, 4000, 4500, 5000, 6000, 7500, 8000, 10000, 12500, 15000, 17500, 20000, 25000, 30000, 40000, 50000,
           75000, 100000]


def _cor_papel(c):
    """As cores do CAD são para fundo escuro: as muito claras passam a preto no papel."""
    m = re.fullmatch(r"#?([0-9a-fA-F]{6})", str(c or ""))
    if not m:
        return "#000000"
    r, g, b = (int(m.group(1)[i:i + 2], 16) for i in (0, 2, 4))
    return "#000000" if 0.299 * r + 0.587 * g + 0.114 * b > 200 else f"#{m.group(1).lower()}"


def modelo_gabinete(pid):
    """O desenho CAD do Gabinete (coordenadas absolutas), já com os blocos explodidos, e os pontos do projeto."""
    return _modelo_do_desenho(projeto_dados.ler_obra(pid).get("desenho") or {}, pid)


def modelo_sigef(pid, escala=None):
    """O desenho do SIGEF (parcelas, vértices com os códigos, confrontantes, servidões), como o que vai para o Gabinete;
    os rótulos arrumam-se para a escala pedida (a da vista). Sem pontos do levantamento."""
    import sigef_gabinete
    try:
        d = sigef_gabinete.desenho(pid, escala)
    except ValueError:
        d = {}
    return _modelo_do_desenho(d, None)


def modelo_da_vista(pid, e, memoria=None):
    """O modelo de uma vista (fonte gabinete ou sigef), com uma memória {chave: modelo} para não repetir."""
    memoria = {} if memoria is None else memoria
    if e.get("fonte") == "sigef":
        ch = f"sigef|{int(float(e.get('escala') or 1000))}"
        if ch not in memoria:
            memoria[ch] = modelo_sigef(pid, int(float(e.get("escala") or 1000)))
    else:
        ch = "gabinete"
        if ch not in memoria:
            memoria[ch] = modelo_gabinete(pid)
    return memoria[ch]


def _modelo_do_desenho(d, pid):
    import math
    camadas = [{"nome": c.get("nome"), "cor": _cor_papel(c.get("cor")), "tipo": c.get("tipo") or "continua",
                "visivel": c.get("visivel", True) is not False} for c in d.get("camadas") or [] if c.get("nome")]
    linhas = [{"camada": l.get("camada"), "pts": [[round(q[0], 3), round(q[1], 3)] for q in l.get("pts") or []],
               "fechada": bool(l.get("fechada")), "hatch": bool(l.get("hatch")) and bool(l.get("fechada"))}
              for l in d.get("linhas") or [] if len(l.get("pts") or []) >= 2]
    blocos = d.get("blocos") or {}
    for ins in d.get("insercoes") or []:
        b = blocos.get(ins.get("bloco")) if isinstance(blocos, dict) else None
        if not b:
            continue
        a = math.radians(float(ins.get("rot") or 0)); c, s = math.cos(a), math.sin(a); k = float(ins.get("escala") or 1)
        px, py = ins["pos"][0], ins["pos"][1]
        for l in b.get("linhas") or []:
            linhas.append({"camada": l.get("camada"), "fechada": bool(l.get("fechada")), "hatch": bool(l.get("hatch")) and bool(l.get("fechada")),
                           "pts": [[round(px + k * (q[0] * c - q[1] * s), 3), round(py + k * (q[0] * s + q[1] * c), 3)] for q in l.get("pts") or []]})
    textos = [{"camada": t.get("camada"), "texto": t.get("texto") or "", "pos": [round(t["pos"][0], 3), round(t["pos"][1], 3)],
               "h": float(t.get("altura_mm") or 2), "rot": float(t.get("rot") or 0), "alinhar": t.get("alinhar") or "esquerda"}
              for t in d.get("textos") or [] if t.get("pos")]
    pontos = []
    for q in (projeto_dados.ler_pontos(pid).get("pontos", []) if pid else []):
        try:
            pontos.append({"num": q.get("num"), "x": round(float(q["x"]), 3), "y": round(float(q["y"]), 3)})
        except (KeyError, TypeError, ValueError):
            continue
    return {"camadas": camadas, "linhas": linhas, "textos": textos, "pontos": pontos}


def modelo(q):
    pid = str(q.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    if q.get("fonte") == "sigef":
        try:
            esc = int(float(q.get("escala") or 0)) or None
        except ValueError:
            esc = None
        return 200, modelo_sigef(pid, esc)
    return 200, modelo_gabinete(pid)


def vista_nova(pedido):
    """Uma vista do desenho do Gabinete num layout novo (a ocupar a folha) ou num que já existe (ao centro)."""
    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    try:
        e0, n0, e1, n1 = [float(v) for v in pedido.get("caixa")]
    except (TypeError, ValueError):
        return 400, {"erro": idioma.t("Zona inválida.")}
    lid = str(pedido.get("layout") or "")
    if lid:
        c, r = ler({"projeto": pid, "id": lid})
        if c != 200:
            return c, r
        lay = r["layout"]
    else:
        lay = {"id": "", "nome": str(pedido.get("nome") or idioma.t("Layout do Gabinete")).strip()[:80], "elementos": [],
               "folha": pedido.get("folha") if pedido.get("folha") in FOLHAS else "A3",
               "orientacao": "retrato" if pedido.get("orientacao") == "retrato" else "paisagem"}
    W, H = tamanho(lay)
    if lid:
        w, h = W * 0.6, H * 0.6
    else:
        w, h = W - 30, H - 20
    dx, dy = max(e1 - e0, 0.1), max(n1 - n0, 0.1)
    escala = next((x for x in ESCALAS if x >= max(dx * 1000 / w, dy * 1000 / h) * 1.02), ESCALAS[-1])
    try:
        pedida = int(str(pedido.get("escala") or 0).split(":")[-1].replace(".", "") or 0)
        if pedida > 0:
            escala = pedida
    except ValueError:
        pass
    import os
    vista = {"id": "v" + os.urandom(4).hex(), "tipo": "vista", "fonte": "gabinete", "x": round((W - w) / 2 + (0 if lid else 5), 2),
             "y": round((H - h) / 2, 2), "w": round(w, 2), "h": round(h, 2), "escala": escala,
             "centro": [round((e0 + e1) / 2, 3), round((n0 + n1) / 2, 3)], "camadas": pedido.get("camadas") or None,
             "pontos": bool(pedido.get("pontos")), "nums": bool(pedido.get("nums")), "moldura": True, "camada": "VISTA"}
    lay["elementos"].append(vista)
    lay = gravar_layout(pid, lay)
    return 200, {"ok": True, "id": lay["id"], "escala": escala}


def _clip(a, b, r):
    """Liang–Barsky: o segmento a-b dentro do retângulo r = (x0, y0, x1, y1), ou None."""
    x0, y0, x1, y1 = r
    dx, dy = b[0] - a[0], b[1] - a[1]
    t0, t1 = 0.0, 1.0
    for p, q in ((-dx, a[0] - x0), (dx, x1 - a[0]), (-dy, a[1] - y0), (dy, y1 - a[1])):
        if p == 0:
            if q < 0:
                return None
            continue
        t = q / p
        if p < 0:
            t0 = max(t0, t)
        else:
            t1 = min(t1, t)
        if t0 > t1:
            return None
    return (a[0] + t0 * dx, a[1] + t0 * dy), (a[0] + t1 * dx, a[1] + t1 * dy)


def vista_para_dxf(msp, e, mod, H, cam_vista):
    """Desenha uma vista no DXF da folha (mm, y para cima): linhas cortadas pela moldura, textos e pontos dentro."""
    from ezdxf import colors
    s = float(e.get("escala") or 500) / 1000.0
    cx, cy = e["centro"]
    x0, y0, w, h = float(e["x"]), float(e["y"]), float(e["w"]), float(e["h"])
    rect = (x0, H - y0 - h, x0 + w, H - y0)
    P = lambda E, N: (x0 + w / 2 + (E - cx) / s, H - (y0 + h / 2 - (N - cy) / s))
    vis = set(e["camadas"]) if e.get("camadas") else None
    cores = {c["nome"]: c for c in mod["camadas"]}
    ok = lambda nome: (vis is None and cores.get(nome, {}).get("visivel", True)) or (vis is not None and nome in vis)
    def atr(nome):
        a = {"layer": cam_vista(nome)}
        cor = cores.get(nome, {}).get("cor", "#000000")
        if cor != "#000000":
            a["true_color"] = colors.rgb2int(tuple(int(cor[i:i + 2], 16) for i in (1, 3, 5)))
        return a
    for l in mod["linhas"]:
        if not ok(l["camada"]):
            continue
        pts = [P(*q) for q in l["pts"]] + ([P(*l["pts"][0])] if l["fechada"] else [])
        troco = []
        for a, b in zip(pts, pts[1:]):
            c = _clip(a, b, rect)
            if not c:
                if len(troco) >= 2:
                    msp.add_lwpolyline(troco, dxfattribs=atr(l["camada"]))
                troco = []
                continue
            if troco and (abs(troco[-1][0] - c[0][0]) > 1e-6 or abs(troco[-1][1] - c[0][1]) > 1e-6):
                if len(troco) >= 2:
                    msp.add_lwpolyline(troco, dxfattribs=atr(l["camada"]))
                troco = []
            if not troco:
                troco = [c[0]]
            troco.append(c[1])
        if len(troco) >= 2:
            msp.add_lwpolyline(troco, dxfattribs=atr(l["camada"]))
    for t in mod["textos"]:
        if not ok(t["camada"]):
            continue
        x, y = P(*t["pos"])
        if rect[0] <= x <= rect[2] and rect[1] <= y <= rect[3]:
            for k, linha in enumerate(str(t["texto"]).split("\n")):
                tx = msp.add_text(linha, height=t["h"], rotation=t["rot"], dxfattribs={**atr(t["camada"]), "style": "VERTICE"})
                tx.dxf.insert = (x, y - k * t["h"] * 1.45)
    if e.get("pontos"):
        for q in mod["pontos"]:
            x, y = P(q["x"], q["y"])
            if rect[0] <= x <= rect[2] and rect[1] <= y <= rect[3]:
                msp.add_circle((x, y), 0.4, dxfattribs={"layer": cam_vista("PONTOS")})
                if e.get("nums"):
                    msp.add_text(str(q["num"]), height=1.5, dxfattribs={"layer": cam_vista("PONTOS"), "style": "VERTICE", "insert": (x + 0.7, y + 0.5)})
    if e.get("moldura", True):
        msp.add_lwpolyline([(rect[0], rect[1]), (rect[2], rect[1]), (rect[2], rect[3]), (rect[0], rect[3])], close=True, dxfattribs={"layer": cam_vista("MOLDURA")})


def tratar_get(caminho, q):
    rotas = {"/api/layout/lista": listar, "/api/layout/ler": ler, "/api/layout/modelo": modelo}
    f = rotas.get(caminho)
    return f(q) if f else (404, {"erro": idioma.t("Pedido desconhecido.")})


def tratar_post(caminho, pedido):
    rotas = {"/api/layout/gravar": gravar, "/api/layout/apagar": apagar, "/api/layout/pdf": pdf, "/api/layout/dxf": dxf,
             "/api/layout/pasta": abrir_pasta, "/api/layout/vista-nova": vista_nova}
    f = rotas.get(caminho)
    return f(pedido) if f else (404, {"erro": idioma.t("Pedido desconhecido.")})
