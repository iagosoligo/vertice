"""
estrada_dxf.py — Ler o eixo de uma estrada de um DXF
====================================================
Aceita polilinhas (LWPOLYLINE e POLYLINE 2D). Cada vértice entre dois troços retos vira um PI
sem curva; cada arco (bulge), desenhado como concordância tangente às retas (o "fillet" do
CAD), vira um PI com o raio desse arco. As clotoides não se conseguem ler de um DXF (vêm como
splines ou polilinhas aproximadas): acrescentam-se depois, no parâmetro A de cada PI.
"""

from __future__ import annotations

import io
import math
import idioma


def _pis_de(pts: list[tuple[float, float, float]]) -> list[list[float]]:
    """[(x, y, bulge)] -> [[x, y, R]] (R = 0 nos vértices sem curva, no início e no fim)."""
    n = len(pts)
    if n < 2:
        return []
    seg_arco = [abs(pts[i][2]) > 1e-9 for i in range(n - 1)]
    pis = [[pts[0][0], pts[0][1], 0.0]]
    for i in range(n - 1):
        x0, y0, b = pts[i]
        x1, y1 = pts[i + 1][0], pts[i + 1][1]
        if seg_arco[i]:
            th = 4 * math.atan(abs(b))                    # ângulo ao centro
            c = math.hypot(x1 - x0, y1 - y0)
            if c < 1e-9 or th < 1e-9:
                continue
            R = c / (2 * math.sin(th / 2))
            s = 1 if b > 0 else -1                        # bulge positivo: arco anti-horário (vira à esquerda)
            az0 = math.atan2(y1 - y0, x1 - x0) - s * th / 2
            T = R * math.tan(th / 2)
            pis.append([x0 + T * math.cos(az0), y0 + T * math.sin(az0), R])
        elif i + 1 < n - 1 and not seg_arco[i + 1]:
            # vértice entre duas retas: PI sem curva (se houver mudança de direção)
            x2, y2 = pts[i + 2][0], pts[i + 2][1]
            a1, a2 = math.atan2(y1 - y0, x1 - x0), math.atan2(y2 - y1, x2 - x1)
            d = abs((a2 - a1 + math.pi) % (2 * math.pi) - math.pi)
            if d > 1e-6:
                pis.append([x1, y1, 0.0])
    pis.append([pts[-1][0], pts[-1][1], 0.0])
    return pis


def ler_eixos(texto: str) -> tuple[int, dict]:
    try:
        import ezdxf
    except ImportError as e:
        return 500, {"erro": idioma.t("Falta a biblioteca ezdxf ({erro}).", erro=e)}
    try:
        doc = ezdxf.read(io.StringIO(texto))
    except Exception:
        return 400, {"erro": idioma.t("Não consegui ler o DXF. Guarde-o como DXF ASCII (não binário) e tente de novo.")}
    eixos = []
    for e in doc.modelspace().query("LWPOLYLINE POLYLINE"):
        try:
            if e.dxftype() == "LWPOLYLINE":
                pts = [(float(x), float(y), float(b)) for x, y, b in e.get_points("xyb")]
            else:
                if e.is_3d_polyline or e.is_poly_face_mesh or e.is_polygon_mesh:
                    pts = [(float(v.dxf.location.x), float(v.dxf.location.y), 0.0) for v in e.vertices]
                else:
                    pts = [(float(v.dxf.location.x), float(v.dxf.location.y), float(v.dxf.bulge)) for v in e.vertices]
        except Exception:
            continue
        if len(pts) < 2:
            continue
        L = sum(math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) for i in range(len(pts) - 1))
        pis = _pis_de(pts)
        eixos.append({"camada": e.dxf.layer, "vertices": len(pts), "arcos": sum(1 for p in pts[:-1] if abs(p[2]) > 1e-9),
                      "comprimento": L, "pis": pis, "fechada": bool(getattr(e, "closed", False) or getattr(e, "is_closed", False))})
    if not eixos:
        return 400, {"erro": idioma.t("O DXF não tem polilinhas. Desenhe o eixo como polilinha (com arcos nas curvas, se quiser) e guarde de novo.")}
    eixos.sort(key=lambda x: -x["comprimento"])
    return 200, {"eixos": eixos[:50]}
