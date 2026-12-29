"""
dxf_importar.py — Lê um DXF para o desenho CAD da Superfície (separador CAD → Importar DXF).

Converte para polilinhas (com a cota Z de cada vértice): LINE, LWPOLYLINE, POLYLINE (2D e 3D), ARC, CIRCLE,
ELLIPSE e SPLINE (os arcos e curvas são aproximados com segmentos de ~2 cm). Os blocos (INSERT) são explodidos
e as linhas de dentro vêm marcadas com "bloco": True (o utilizador escolhe se as traz). TEXT e MTEXT vêm como textos.
Cada camada vem com a cor (da camada) e o tipo de linha (contínua ou tracejada).
"""
from __future__ import annotations

import base64
import os
import tempfile

import ezdxf
from ezdxf import colors, recover
from ezdxf import path as dxfpath
import idioma

LIMITE_PONTOS = 400_000   # acima disto o desenho vem cortado (com aviso)
TRACEJADOS = ("DASH", "HIDDEN", "CENTER", "DOT", "PHANTOM", "DIVIDE", "BORDER", "TRACEJ", "ACAD_ISO")


def _cor_camada(layer) -> str:
    try:
        if layer.rgb:
            r, g, b = layer.rgb
        else:
            r, g, b = colors.aci2rgb(abs(int(layer.dxf.color or 7)))
        if (r, g, b) in ((0, 0, 0), (255, 255, 255)):
            return "#e6e8ea"   # preto/branco: a cor "do papel" do CAD
        return f"#{r:02x}{g:02x}{b:02x}"
    except Exception:  # noqa: BLE001
        return "#e6e8ea"


def _tipo_camada(layer) -> str:
    lt = str(layer.dxf.get("linetype", "") or "").upper()
    return "tracejada" if any(t in lt for t in TRACEJADOS) else "continua"


def _fechada(e) -> bool:
    t = e.dxftype()
    if t == "CIRCLE":
        return True
    if t == "LWPOLYLINE":
        return bool(e.closed)
    if t == "POLYLINE":
        return bool(e.is_closed)
    if t == "SPLINE":
        return bool(e.closed)
    if t == "ELLIPSE":
        import math
        return abs(abs(e.dxf.end_param - e.dxf.start_param) - 2 * math.pi) < 1e-6
    return False


def ler(pedido: dict) -> tuple[int, dict]:
    conteudo = pedido.get("conteudo")
    if not conteudo:
        return 400, {"erro": idioma.t("Não chegou nenhum ficheiro.")}
    try:
        dados = base64.b64decode(conteudo)
    except Exception:  # noqa: BLE001
        return 400, {"erro": idioma.t("O ficheiro não chegou inteiro.")}
    fd, caminho = tempfile.mkstemp(suffix=".dxf")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(dados)
        try:
            doc, _auditor = recover.readfile(caminho)
        except (IOError, ezdxf.DXFStructureError) as e:
            return 400, {"erro": idioma.t("Não consegui ler o DXF ({erro}). Guarde-o de novo no ZWCAD/AutoCAD como DXF e tente outra vez.", erro=e)}
    finally:
        try:
            os.remove(caminho)
        except OSError:
            pass

    camadas: dict[str, dict] = {}
    linhas: list[dict] = []
    textos: list[dict] = []
    ignorados: dict[str, int] = {}
    total = [0]
    cortado = [False]

    def camada(nome: str) -> dict:
        if nome not in camadas:
            lay = doc.layers.get(nome) if nome in doc.layers else None
            camadas[nome] = {"nome": nome, "cor": _cor_camada(lay) if lay else "#e6e8ea",
                             "tipo": _tipo_camada(lay) if lay else "continua", "linhas": 0, "textos": 0, "dos_blocos": 0}
        return camadas[nome]

    def processar(e, bloco: bool, nivel: int = 0):
        if cortado[0]:
            return
        t = e.dxftype()
        lay = e.dxf.get("layer", "0") or "0"
        if t == "INSERT":
            if nivel < 6:
                try:
                    for v in e.virtual_entities():
                        processar(v, True, nivel + 1)
                except Exception:  # noqa: BLE001 (blocos com problemas: ignoram-se)
                    ignorados["INSERT com erro"] = ignorados.get("INSERT com erro", 0) + 1
            return
        if t in ("TEXT", "MTEXT"):
            try:
                txt = e.plain_text() if t == "MTEXT" else e.dxf.text
                txt = str(txt or "").strip()
                if not txt:
                    return
                ins = e.dxf.insert
                h = float(e.dxf.char_height if t == "MTEXT" else e.dxf.height)
                rot = float(e.get_rotation() if t == "MTEXT" else e.dxf.get("rotation", 0))
                textos.append({"camada": lay, "texto": txt, "pos": [round(ins.x, 4), round(ins.y, 4), round(ins.z, 4)],
                               "altura_m": h, "rot": round(rot, 4), "bloco": bloco})
                c = camada(lay); c["textos"] += 1
            except Exception:  # noqa: BLE001
                ignorados[t] = ignorados.get(t, 0) + 1
            return
        if t == "LINE":
            a, b = e.dxf.start, e.dxf.end
            pts = [[a.x, a.y, a.z], [b.x, b.y, b.z]]
        elif t in ("LWPOLYLINE", "POLYLINE", "ARC", "CIRCLE", "ELLIPSE", "SPLINE"):
            try:
                p = dxfpath.make_path(e)
                pts = [[v.x, v.y, v.z] for v in p.flattening(distance=0.02, segments=8)]
            except Exception:  # noqa: BLE001
                ignorados[t] = ignorados.get(t, 0) + 1
                return
        else:
            ignorados[t] = ignorados.get(t, 0) + 1
            return
        fechada = _fechada(e)
        if fechada and len(pts) > 2 and all(abs(pts[0][k] - pts[-1][k]) < 1e-9 for k in range(3)):
            pts = pts[:-1]
        # tira vértices repetidos seguidos
        limpos = [pts[0]] if pts else []
        for q in pts[1:]:
            if any(abs(q[k] - limpos[-1][k]) > 1e-9 for k in range(2)):
                limpos.append(q)
        if len(limpos) < 2:
            return
        total[0] += len(limpos)
        if total[0] > LIMITE_PONTOS:
            cortado[0] = True
            return
        linhas.append({"camada": lay, "pts": [[round(q[0], 4), round(q[1], 4), round(q[2], 4)] for q in limpos],
                       "fechada": bool(fechada and len(limpos) >= 3), "bloco": bloco})
        c = camada(lay); c["linhas"] += 1
        if bloco:
            c["dos_blocos"] += 1

    for e in doc.modelspace():
        processar(e, False)

    xs = [q[0] for l in linhas for q in l["pts"]] + [t["pos"][0] for t in textos]
    ys = [q[1] for l in linhas for q in l["pts"]] + [t["pos"][1] for t in textos]
    extensao = [min(xs), min(ys), max(xs), max(ys)] if xs else None
    return 200, {"ok": True, "camadas": sorted(camadas.values(), key=lambda c: c["nome"].lower()),
                 "linhas": linhas, "textos": textos, "extensao": extensao, "ignorados": ignorados,
                 "pontos": total[0], "cortado": cortado[0], "versao": doc.dxfversion}
