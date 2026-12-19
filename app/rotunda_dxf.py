"""
rotunda_dxf.py — Rotunda em DXF (coordenadas reais)
===================================================
A geometria é calculada no editor (rotunda_geo.js) e chega pronta. Desenha:
  ROTUNDA_BORDO       bordo exterior: arcos do anel entre ramos, concordâncias de entrada e saída, bordos dos ramos
  ROTUNDA_ANEL        bordo interior do anel (círculo)
  ROTUNDA_GALGAVEL    limite da galgável / ilha central (círculo)
  ROTUNDA_ILHEUS      ilhéus separadores
  ROTUNDA_EIXO        eixo do anel e eixos dos ramos (tracejado)
  ROTUNDA_COTAS       cotas do pavimento
  ROTUNDA_TEXTO       identificação e dados
  ROTUNDA_SUPERFICIE  superfície de projeto (3DFACE)
"""

from __future__ import annotations

import math
import re
from pathlib import Path

import ezdxf
from ezdxf.enums import TextEntityAlignment as AL

import idioma

CAMADAS = {"ROTUNDA_BORDO": 1, "ROTUNDA_ANEL": 1, "ROTUNDA_GALGAVEL": 8, "ROTUNDA_ILHEUS": 7, "ROTUNDA_EIXO": 8,
           "ROTUNDA_COTAS": 7, "ROTUNDA_TEXTO": 7, "ROTUNDA_SUPERFICIE": 9}


def _ang(c, p):
    return math.degrees(math.atan2(p[1] - c[1], p[0] - c[0]))


def _arco_curto(msp, c, R, p0, p1, camada):
    """Arco de centro c entre p0 e p1 pelo caminho mais curto (o DXF desenha sempre no sentido anti-horário)."""
    a0, a1 = _ang(c, p0), _ang(c, p1)
    d = (a1 - a0 + 540) % 360 - 180
    ini, fim = (a0, a1) if d > 0 else (a1, a0)
    msp.add_arc(tuple(c), R, ini, fim, dxfattribs={"layer": camada})


def exportar(R: dict, pasta: Path, base: str, config: dict) -> dict:
    escala = float(config.get("escala", 500))
    h = float(config.get("altura_texto_mm", 1.5)) * escala / 1000
    doc = ezdxf.new("R2018", setup=True)
    doc.units = ezdxf.units.M
    doc.styles.add("VERTICE", font="arial.ttf")
    for nome, cor in CAMADAS.items():
        doc.layers.add(nome, color=cor)
    msp = doc.modelspace()

    def texto(t, pos, camada="ROTUNDA_TEXTO", esc=1.0, alinh=AL.LEFT, rot=0.0):
        e = msp.add_text(str(t), height=h * esc, dxfattribs={"layer": camada, "style": "VERTICE", "rotation": rot})
        e.set_placement(tuple(pos), align=alinh)

    c = tuple(R["centro"])
    Re, Ri, Rg = float(R["Re"]), float(R["Ri"]), float(R["Rg"])
    # bordo exterior: arcos do anel entre ramos (ângulos em graus, sentido anti-horário)
    if not R["ramos"]:
        msp.add_circle(c, Re, dxfattribs={"layer": "ROTUNDA_BORDO"})
    for a in R["arcos"]:
        if a["a1"] - a["a0"] > 1e-6:
            msp.add_arc(c, Re, a["a0"], a["a1"], dxfattribs={"layer": "ROTUNDA_BORDO"})
    for q in R["ramos"]:
        for lado, fim in (("ent", "fimE"), ("sai", "fimS")):
            k = q.get(lado)
            if not k:
                continue
            _arco_curto(msp, k["F"], float(k["R"]), k["T1"], k["T2"], "ROTUNDA_BORDO")
            msp.add_line(tuple(k["T1"]), tuple(q[fim]), dxfattribs={"layer": "ROTUNDA_BORDO"})
        if q.get("ilheu"):
            msp.add_lwpolyline([tuple(p) for p in q["ilheu"]], close=True, dxfattribs={"layer": "ROTUNDA_ILHEUS"})
        msp.add_line(tuple(q["eixo"][0]), tuple(q["eixo"][1]), dxfattribs={"layer": "ROTUNDA_EIXO", "linetype": "DASHED"})
        p = q["eixo"][1]
        texto(idioma.t("Ramo {n}: entrada {entrada} m R={Rentrada} · saída {saida} m R={Rsaida}", n=q['n'], entrada=f"{float(q['entrada']):.2f}",
                       Rentrada=f"{float(q['Rentrada']):g}", saida=f"{float(q['saida']):.2f}", Rsaida=f"{float(q['Rsaida']):g}"),
              p, esc=0.7, rot=float(q["az"]) if -90 <= ((float(q["az"]) + 180) % 360 - 180) <= 90 else float(q["az"]) + 180)
    msp.add_circle(c, Ri, dxfattribs={"layer": "ROTUNDA_ANEL"})
    msp.add_circle(c, Rg, dxfattribs={"layer": "ROTUNDA_GALGAVEL"})
    msp.add_circle(c, (Re + Ri) / 2, dxfattribs={"layer": "ROTUNDA_EIXO", "linetype": "DASHED"})
    for x, y, z in R.get("cotas", []):
        msp.add_point((float(x), float(y), float(z)), dxfattribs={"layer": "ROTUNDA_COTAS"})
        texto(f"{float(z):.2f}", (float(x) + h * 0.4, float(y) + h * 0.4), "ROTUNDA_COTAS", esc=0.7)
    for l in R.get("taludes", []):   # crista (escavação) e pé de talude (aterro)
        pts = [tuple(map(float, q[:3])) for q in l.get("pts", [])]
        if len(pts) > 1:
            camada = str(l.get("codigo") or "ROTUNDA_BORDO")   # a camada do código, como nas estradas (PASSEIO, CRISTA…)
            if camada not in doc.layers:
                doc.layers.add(camada, color=30 if camada == "CRISTA" else 3 if camada == "PE_TALUDE" else 7)
            msp.add_polyline3d(pts, dxfattribs={"layer": camada})
    if R.get("marcas_talude"):
        if "ROTUNDA_TALUDE" not in doc.layers:
            doc.layers.add("ROTUNDA_TALUDE", color=8)
        for a, b in R["marcas_talude"]:
            msp.add_line(tuple(map(float, a)), tuple(map(float, b)), dxfattribs={"layer": "ROTUNDA_TALUDE"})
    for f in R.get("faces", []):
        a, b, cc = (tuple(map(float, q)) for q in f)
        msp.add_3dface([a, b, cc, cc], dxfattribs={"layer": "ROTUNDA_SUPERFICIE"})
    p = R.get("plano") or {}
    linhas = [R.get("nome") or idioma.t("Rotunda"),
              idioma.t("R exterior {Re} · anel {anel} · galgável {galgavel} · ilha central R {Rg}", Re=f"{Re:.2f}", anel=f"{Re - Ri:.2f}",
                       galgavel=f"{Ri - Rg:.2f}", Rg=f"{Rg:.2f}"),
              idioma.t("Plano: cota {z0} no centro, {i} % a descer para {dir}° · transversal {transversal} % para fora",
                       z0=f"{float(p.get('z0', 0)):.3f}", i=f"{float(p.get('i', 0)):.2f}", dir=f"{float(p.get('dir', 0)):.0f}",
                       transversal=f"{float(R.get('transversal', 0)):.1f}")]
    for k, t in enumerate(linhas):
        texto(t, (c[0], c[1] - k * h * 1.8), esc=1.3 if k == 0 else 0.8, alinh=AL.MIDDLE_CENTER)

    pasta.mkdir(parents=True, exist_ok=True)
    nome = re.sub(r"[^\w-]+", "_", R.get("nome") or "rotunda").strip("_")[:50] or "rotunda"
    saida = pasta / f"{base}_rotunda_{nome}.dxf"
    doc.saveas(saida)
    return {"arquivo": saida.name, "pasta": str(pasta)}
