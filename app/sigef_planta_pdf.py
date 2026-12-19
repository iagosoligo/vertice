r"""sigef_planta_pdf.py — A planta do SIGEF em PDF, sem passar pelo CAD.

Desenha a mesma folha do DXF (o documento ezdxf que o sigef_planta.py acabou de montar) em SVG, em milímetros de papel,
e imprime-a pelo Edge/Chrome sem janela (voos_relatorio.html_para_pdf) com a página do tamanho da folha.
Só conhece as entidades que o sigef_planta.py usa: LINE, LWPOLYLINE, CIRCLE, HATCH (círculos cheios dos marcos e
polígonos cheios: fundo do imóvel, servidão, rosa dos ventos, escala gráfica), TEXT, MTEXT e IMAGE (o logotipo e os
mosaicos da planta de situação). Cores e tipos de linha vêm das camadas, como numa impressão do CAD.
"""
import html
import math
from pathlib import Path

CORES = {1: "#d00000", 2: "#c8a000", 3: "#008a00", 4: "#0090c0", 5: "#0030d0", 6: "#b000b0", 7: "#000000",
         8: "#707070", 9: "#a0a0a0", 30: "#e07000", 34: "#a06000"}
TRACOS = {"DASHED": "3 1.5", "DASHED2": "1.5 0.75", "DASHDOT": "3 1 0.5 1", "DOT": "0.3 1", "HIDDEN": "1.5 0.75"}
ESPESSURA = {"PLANTA_MOLDURA": 0.5, "PLANTA_QUADRO": 0.13, "PLANTA_CARIMBO": 0.25, "PLANTA_ASSINATURAS": 0.2,
             "PLANTA_NORTE": 0.2, "PLANTA_LOCALIZACAO": 0.2, "PLANTA_TABELA": 0.15, "PLANTA_QUADRICULA": 0.1,
             "PLANTA_SITUACAO_IMOVEL": 0.6, "SIGEF_SERVIDAO": 0.3, "SIGEF_SERVIDAO_PONTOS": 0.18, "PLANTA_MUDANCA_CONF": 0.25,
             "PLANTA_ESCALA": 0.15}
# preenchimentos por camada (cor, opacidade); os outros usam a cor da camada, cheia
FUNDOS = {"SIGEF_AREA_FUNDO": ("#dcdcdc", 1.0), "SIGEF_SERVIDAO_FUNDO": ("#e02020", 0.55)}
TRACOS_CAMADA = {"PLANTA_MUDANCA_CONF": "5 3"}
ALINH_H = {0: "start", 1: "middle", 2: "end", 3: "start", 4: "middle", 5: "start"}
ALINH_V = {0: "alphabetic", 1: "text-after-edge", 2: "central", 3: "text-before-edge"}
FONTE = 1 / 0.716          # no CAD a altura do texto é a das maiúsculas; no SVG o tamanho é o "em" (Arial)
LINHA_MTEXT = 5 / 3        # espaçamento das linhas do MTEXT no CAD (× altura das maiúsculas)


def _e(s):
    return html.escape(str(s), quote=True)


def svg_da_folha(doc, W, H, para_papel, s, logo_dados=""):
    """doc: o ezdxf montado; para_papel(x, y) → (mm, mm) com y para cima; s: metros por mm de papel."""
    def pt(x, y):
        a, b = para_papel(x, y)
        return a, H - b

    def estilo(e):
        lay = doc.layers.get(e.dxf.layer) if e.dxf.layer in doc.layers else None
        cor = e.dxf.color if e.dxf.hasattr("color") and e.dxf.color not in (256, 0) else (lay.color if lay else 7)
        tipo = e.dxf.linetype if e.dxf.hasattr("linetype") and e.dxf.linetype.upper() not in ("BYLAYER", "") else (lay.dxf.linetype if lay else "CONTINUOUS")
        larg = ESPESSURA.get(e.dxf.layer, 0.35 if e.dxf.layer.startswith("SIGEF_L") else 0.18)
        return CORES.get(abs(cor), "#000000"), TRACOS_CAMADA.get(e.dxf.layer) or TRACOS.get(str(tipo).upper()), larg

    imagens = {}
    def imagem(e):
        """data URL do arquivo da IMAGE (lido uma vez), ou o logotipo."""
        try:
            arq = Path(e.image_def.dxf.filename)
        except Exception:
            return logo_dados
        if arq not in imagens:
            try:
                import base64
                tipo = "jpeg" if arq.suffix.lower() in (".jpg", ".jpeg") else "png"
                imagens[arq] = f"data:image/{tipo};base64,{base64.b64encode(arq.read_bytes()).decode()}"
            except OSError:
                imagens[arq] = logo_dados
        return imagens[arq]

    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}mm" height="{H}mm" viewBox="0 0 {W} {H}" '
           'font-family="Arial, Helvetica, sans-serif" style="display:block">', f'<rect width="{W}" height="{H}" fill="#fff"/>']
    for e in doc.modelspace():
        t = e.dxftype()
        cor, traco, larg = estilo(e)
        trac = f' stroke-dasharray="{traco}"' if traco else ""
        if t == "LINE":
            a, b = pt(e.dxf.start.x, e.dxf.start.y), pt(e.dxf.end.x, e.dxf.end.y)
            out.append(f'<line x1="{a[0]:.3f}" y1="{a[1]:.3f}" x2="{b[0]:.3f}" y2="{b[1]:.3f}" stroke="{cor}" stroke-width="{larg}"{trac} stroke-linecap="round"/>')
        elif t == "LWPOLYLINE":
            pts = " ".join("%.3f,%.3f" % pt(p[0], p[1]) for p in e.get_points("xy"))
            out.append(f'<{"polygon" if e.closed else "polyline"} points="{pts}" fill="none" stroke="{cor}" stroke-width="{larg}"{trac} stroke-linejoin="round"/>')
        elif t == "CIRCLE":
            c = pt(e.dxf.center.x, e.dxf.center.y)
            out.append(f'<circle cx="{c[0]:.3f}" cy="{c[1]:.3f}" r="{e.dxf.radius / s:.3f}" fill="#fff" stroke="{cor}" stroke-width="0.2"/>')
        elif t == "HATCH":
            fundo, opac = FUNDOS.get(e.dxf.layer, (cor, 1.0))
            for caminho in e.paths:
                if hasattr(caminho, "vertices"):           # polígono cheio
                    pts = " ".join("%.3f,%.3f" % pt(v[0], v[1]) for v in caminho.vertices)
                    out.append(f'<polygon points="{pts}" fill="{fundo}" fill-opacity="{opac}" stroke="none"/>')
                for ed in getattr(caminho, "edges", []):
                    if hasattr(ed, "radius"):
                        c = pt(ed.center[0], ed.center[1])
                        out.append(f'<circle cx="{c[0]:.3f}" cy="{c[1]:.3f}" r="{ed.radius / s:.3f}" fill="{cor}"/>')
        elif t == "TEXT":
            alinhado = e.dxf.halign or e.dxf.valign
            p = e.dxf.align_point if alinhado and e.dxf.hasattr("align_point") else e.dxf.insert
            x, y = pt(p.x, p.y)
            h = e.dxf.height / s
            larg_f = e.dxf.get("width", 1.0) or 1.0
            rot = -(e.dxf.get("rotation", 0) or 0)
            tr = f' transform="rotate({rot:.2f} {x:.3f} {y:.3f}) translate({x:.3f} 0) scale({larg_f:.3f} 1) translate({-x:.3f} 0)"'
            negrito = ' font-weight="bold"' if str(e.dxf.get("style", "")).upper().endswith("_N") else ""
            out.append(f'<text x="{x:.3f}" y="{y:.3f}" font-size="{h * FONTE:.3f}" fill="{cor}"{negrito} text-anchor="{ALINH_H.get(e.dxf.halign, "start")}" '
                       f'dominant-baseline="{ALINH_V.get(e.dxf.valign, "alphabetic")}"{tr}>{_e(e.dxf.text)}</text>')
        elif t == "MTEXT":
            x, y = pt(e.dxf.insert.x, e.dxf.insert.y)
            h = e.dxf.char_height / s
            ap = e.dxf.get("attachment_point", 1)
            largura = (e.dxf.get("width", 0) or 0) / s
            texto = e.plain_text()
            if largura:          # parágrafo com largura: o navegador parte as linhas
                hor = (ap - 1) % 3
                x0 = x - (largura if hor == 2 else largura / 2 if hor == 1 else 0)
                alinhar = ["left", "center", "right"][hor]
                # desenhado a 10× e encolhido: o navegador arredonda a altura das linhas a unidades inteiras
                out.append(f'<g transform="translate({x0:.3f} {y:.3f}) scale(0.1)"><foreignObject x="0" y="0" width="{largura * 10:.2f}" height="{H * 10}">'
                           f'<div xmlns="http://www.w3.org/1999/xhtml" style="font: {h * FONTE * 10:.2f}px/{LINHA_MTEXT / FONTE:.3f} Arial, Helvetica, sans-serif; '
                           f'color:{cor}; text-align:{alinhar}; text-align-last:{alinhar}">{_e(texto).replace(chr(10), "<br/>")}</div></foreignObject></g>')
            else:
                linhas = texto.split("\n")
                passo = h * LINHA_MTEXT
                total = h + (len(linhas) - 1) * passo
                ver = (ap - 1) // 3          # 0 cima, 1 meio, 2 baixo (a primeira linha de base fica h abaixo do topo)
                y0 = y + h if ver == 0 else y - total / 2 + h if ver == 1 else y - total + h
                anc = ["start", "middle", "end"][(ap - 1) % 3]
                spans = "".join(f'<tspan x="{x:.3f}" y="{y0 + k * passo:.3f}">{_e(l)}</tspan>' for k, l in enumerate(linhas))
                out.append(f'<text font-size="{h * FONTE:.3f}" fill="{cor}" text-anchor="{anc}">{spans}</text>')
        elif t == "IMAGE" and imagem(e):
            p = pt(e.dxf.insert.x, e.dxf.insert.y)
            w = e.dxf.u_pixel.x * e.dxf.image_size.x / s
            hh = e.dxf.v_pixel.y * e.dxf.image_size.y / s
            out.append(f'<image x="{p[0]:.3f}" y="{p[1] - hh:.3f}" width="{w:.3f}" height="{hh:.3f}" href="{imagem(e)}" preserveAspectRatio="xMidYMid meet"/>')
    out.append("</svg>")
    return "\n".join(out)


def gravar_pdf(doc, W, H, para_papel, s, destino_pdf, titulo, logo_dados=""):
    """Escreve o HTML (ao lado, apagado no fim se o PDF sair) e imprime-o em PDF. Devolve "" ou o motivo da falha."""
    import voos_relatorio

    destino_pdf = Path(destino_pdf)
    arq_html = destino_pdf.with_suffix(".html")
    arq_html.write_text(f"""<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>{_e(titulo)}</title>
<style>@page {{ size: {W}mm {H}mm; margin: 0; }} html, body {{ margin: 0; padding: 0; }}</style></head>
<body>{svg_da_folha(doc, W, H, para_papel, s, logo_dados)}</body></html>""", "utf-8")
    erro = voos_relatorio.html_para_pdf(arq_html, destino_pdf)
    if not erro:
        try:
            arq_html.unlink()
        except OSError:
            pass
    return erro


# ---------------------------------------------------------------- a folha como layout editável (layout.py / layout.js)
def elementos_da_folha(doc, W, H, para_papel, s):
    """Os mesmos desenhos do SVG, como elementos de layout (mm de papel, y para baixo). Agrupados por blocos: o desenho
    do imóvel, cada tabela, cada caixa da coluna da direita, a quadrícula, a rosa dos ventos, a escala; a moldura fica
    bloqueada. Devolve a lista de elementos."""
    import base64

    def pt(x, y):
        a, b = para_papel(x, y)
        return [round(a, 3), round(H - b, 3)]

    def estilo(e):
        lay = doc.layers.get(e.dxf.layer) if e.dxf.layer in doc.layers else None
        cor = e.dxf.color if e.dxf.hasattr("color") and e.dxf.color not in (256, 0) else (lay.color if lay else 7)
        tipo = e.dxf.linetype if e.dxf.hasattr("linetype") and e.dxf.linetype.upper() not in ("BYLAYER", "") else (lay.dxf.linetype if lay else "CONTINUOUS")
        larg = ESPESSURA.get(e.dxf.layer, 0.35 if e.dxf.layer.startswith("SIGEF_L") else 0.18)
        return CORES.get(abs(cor), "#000000"), TRACOS_CAMADA.get(e.dxf.layer) or TRACOS.get(str(tipo).upper()), larg

    imagens, out = {}, []
    for e in doc.modelspace():
        t, lay = e.dxftype(), e.dxf.layer
        cor, traco, larg = estilo(e)
        base = {"camada": lay}
        if t == "LINE":
            out.append({**base, "tipo": "linha", "pts": [pt(e.dxf.start.x, e.dxf.start.y), pt(e.dxf.end.x, e.dxf.end.y)], "fechada": False,
                        "cor": cor, "esp": larg, **({"traco": traco} if traco else {})})
        elif t == "LWPOLYLINE":
            out.append({**base, "tipo": "linha", "pts": [pt(p[0], p[1]) for p in e.get_points("xy")], "fechada": bool(e.closed),
                        "cor": cor, "esp": larg, **({"traco": traco} if traco else {})})
        elif t == "CIRCLE":
            c = pt(e.dxf.center.x, e.dxf.center.y)
            out.append({**base, "tipo": "circulo", "cx": c[0], "cy": c[1], "r": round(e.dxf.radius / s, 3), "cor": cor, "esp": 0.2, "preench": "#ffffff"})
        elif t == "HATCH":
            fundo, opac = FUNDOS.get(lay, (cor, 1.0))
            for caminho in e.paths:
                if hasattr(caminho, "vertices"):
                    out.append({**base, "tipo": "linha", "pts": [pt(v[0], v[1]) for v in caminho.vertices], "fechada": True,
                                "cor": None, "esp": 0, "preench": fundo, "opac": opac})
                for ed in getattr(caminho, "edges", []):
                    if hasattr(ed, "radius"):
                        c = pt(ed.center[0], ed.center[1])
                        out.append({**base, "tipo": "circulo", "cx": c[0], "cy": c[1], "r": round(ed.radius / s, 3), "cor": None, "preench": cor})
        elif t == "TEXT":
            alinhado = e.dxf.halign or e.dxf.valign
            p = e.dxf.align_point if alinhado and e.dxf.hasattr("align_point") else e.dxf.insert
            x, y = pt(p.x, p.y)
            ha, va = e.dxf.halign, e.dxf.valign
            out.append({**base, "tipo": "texto", "x": x, "y": y, "texto": e.dxf.text, "h": round(e.dxf.height / s, 3),
                        "ah": {1: "middle", 2: "end", 4: "middle"}.get(ha, "start"),
                        "av": "meio" if ha == 4 else {1: "baixo", 2: "meio", 3: "topo"}.get(va, "base"),
                        "rot": round(e.dxf.get("rotation", 0) or 0, 3), "larg": round(e.dxf.get("width", 1.0) or 1.0, 3),
                        "negrito": str(e.dxf.get("style", "")).upper().endswith("_N"), "cor": cor})
        elif t == "MTEXT":
            x, y = pt(e.dxf.insert.x, e.dxf.insert.y)
            ap = e.dxf.get("attachment_point", 1)
            largura = (e.dxf.get("width", 0) or 0) / s
            out.append({**base, "tipo": "texto", "x": x, "y": y, "texto": e.plain_text(), "h": round(e.dxf.char_height / s, 3),
                        "ah": ["start", "middle", "end"][(ap - 1) % 3], "av": ["topo", "meio", "baixo"][(ap - 1) // 3],
                        "cor": cor, **({"quebra": round(largura, 2)} if largura else {})})
        elif t == "IMAGE":
            try:
                arq = Path(e.image_def.dxf.filename)
                if arq not in imagens:
                    tipo = "jpeg" if arq.suffix.lower() in (".jpg", ".jpeg") else "png"
                    imagens[arq] = f"data:image/{tipo};base64,{base64.b64encode(arq.read_bytes()).decode()}"
            except (OSError, AttributeError):
                continue
            p = pt(e.dxf.insert.x, e.dxf.insert.y)
            w = e.dxf.u_pixel.x * e.dxf.image_size.x / s
            hh = e.dxf.v_pixel.y * e.dxf.image_size.y / s
            out.append({**base, "tipo": "imagem", "x": p[0], "y": round(p[1] - hh, 3), "w": round(w, 3), "h": round(hh, 3), "src": imagens[arq]})
    # grupos: blocos que se movem juntos
    def caixa(e):
        if e["tipo"] == "linha":
            xs = [q[0] for q in e["pts"]]; ys = [q[1] for q in e["pts"]]
            return min(xs), min(ys), max(xs), max(ys)
        if e["tipo"] == "circulo":
            return e["cx"] - e["r"], e["cy"] - e["r"], e["cx"] + e["r"], e["cy"] + e["r"]
        if e["tipo"] == "imagem":
            return e["x"], e["y"], e["x"] + e["w"], e["y"] + e["h"]
        return e["x"] - 0.1, e["y"] - e["h"], e["x"] + 0.1, e["y"] + 0.1

    def agrupar(lista, eixo, nome):
        """Junta em grupos os elementos cujos intervalos (no eixo 0 = x, 1 = y) se sobrepõem."""
        itens = sorted(lista, key=lambda e: caixa(e)[eixo])
        g, fim, k = None, None, 0
        for e in itens:
            c = caixa(e)
            ini_, fim_ = c[eixo], c[eixo + 2]
            if g is None or ini_ > fim - 0.3:
                k += 1; g = f"{nome}{k}"; fim = fim_
            else:
                fim = max(fim, fim_)
            e["grupo"] = g
    fixos = {"PLANTA_QUADRICULA": "quadricula", "PLANTA_NORTE": "norte", "PLANTA_ESCALA": "escala"}
    coluna = [e for e in out if e["camada"] in ("PLANTA_CARIMBO", "PLANTA_SITUACAO", "PLANTA_SITUACAO_IMOVEL")]
    agrupar(coluna, 1, "coluna")
    agrupar([e for e in out if e["camada"] == "PLANTA_TABELA"], 0, "tabela")
    for e in out:
        if e["camada"] in fixos:
            e["grupo"] = fixos[e["camada"]]
        elif e["camada"].startswith("SIGEF_"):
            e["grupo"] = "desenho"
        elif e["camada"] == "PLANTA_MOLDURA":
            e["bloqueado"] = True
    # as tabelas por cima do desenho (no DXF vêm antes do fundo do imóvel)
    out = [e for e in out if not str(e.get("grupo", "")).startswith("tabela")] + [e for e in out if str(e.get("grupo", "")).startswith("tabela")]
    for i, e in enumerate(out):
        e["id"] = f"p{i:05d}"
    return out
