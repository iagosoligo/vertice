"""
landxml_cmp.py — LandXML (troca com o Civil 3D) e comparação de pontos com uma superfície
==========================================================================================
LandXML 1.2:
  exportar(): superfícies do projeto (TIN: Pnts + Faces) e estradas (Alignment: CoordGeom com Line, Curve e
              Spiral; Profile/ProfAlign com PVI e ParaCurve). A geometria das estradas chega já calculada do
              editor (estrada_geo.js), em coordenadas reais. O LandXML escreve "norte este [cota]".
  importar(): cada Surface vira uma superfície nova do projeto; cada Alignment vira uma estrada (PIs com R e A,
              a partir das tangentes entre os elementos; rasante a partir dos PVI e das concordâncias).
Comparação:
  comparar(): pontos (de um grupo ou todos) contra uma superfície: cota da superfície por interpolação no
              triângulo, diferença ponto − superfície, estatísticas, e relatório em HTML, CSV e DXF.
"""

from __future__ import annotations

import html
import math
import re
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path

import numpy as np
import idioma
from idioma import t


def nt(frase):
    return frase                      # só marca a frase para o extrator; traduz-se ao escrever


# estado de cada ponto: fica em português no CSV (ficheiro de troca); no relatório e no DXF traduz-se
ESTADO_TXT = {"dentro": nt("dentro|comparação com a superfície"), "acima": nt("acima|comparação com a superfície"),
              "abaixo": nt("abaixo|comparação com a superfície"), "fora da superfície": nt("fora da superfície")}

NS = "http://www.landxml.org/schema/LandXML-1.2"


def _f(v, c=4):
    return f"{float(v):.{c}f}"


# ================================================================ exportar
def exportar(arquivo: Path, projeto: str, superficies: list[dict], alinhamentos: list[dict]) -> dict:
    """superficies: [{nome, pontos: [[num, e, n, z, ...]], triangulos: [[i, j, k]]}]
    alinhamentos: [{nome, pk0, comprimento, elementos: [...], pivs: [{sta, z, L}]}] (ver topo_landxml no editor)"""
    agora = datetime.now()
    L = ['<?xml version="1.0" encoding="UTF-8"?>',
         f'<LandXML xmlns="{NS}" version="1.2" date="{agora:%Y-%m-%d}" time="{agora:%H:%M:%S}">',
         '  <Units><Metric areaUnit="squareMeter" linearUnit="meter" volumeUnit="cubicMeter" temperatureUnit="celsius" '
         'pressureUnit="milliBars" angularUnit="decimal degrees" directionUnit="decimal degrees"/></Units>',
         f'  <Project name="{html.escape(projeto)}"/>',
         '  <Application name="Vértice" manufacturer="Vértice" version="0.8.4.6"/>']
    if superficies:
        L.append("  <Surfaces>")
        for s in superficies:
            L.append(f'    <Surface name="{html.escape(s["nome"])}">')
            L.append('      <Definition surfType="TIN">')
            L.append("        <Pnts>")
            for i, p in enumerate(s["pontos"], start=1):
                L.append(f'          <P id="{i}">{_f(p[2])} {_f(p[1])} {_f(p[3])}</P>')
            L.append("        </Pnts>")
            L.append("        <Faces>")
            for a, b, c in s["triangulos"]:
                L.append(f"          <F>{a + 1} {b + 1} {c + 1}</F>")
            L.append("        </Faces>")
            L.append("      </Definition>")
            L.append("    </Surface>")
        L.append("  </Surfaces>")
    if alinhamentos:
        L.append(f'  <Alignments name="{html.escape(projeto)}">')
        for a in alinhamentos:
            L.append(f'    <Alignment name="{html.escape(a["nome"])}" length="{_f(a["comprimento"])}" staStart="{_f(a["pk0"])}">')
            L.append("      <CoordGeom>")
            for e in a["elementos"]:
                p0, p1 = e["p0"], e["p1"]
                ini, fim = f"<Start>{_f(p0[1])} {_f(p0[0])}</Start>", f"<End>{_f(p1[1])} {_f(p1[0])}</End>"
                if e["tipo"] == "reta":
                    L.append(f'        <Line length="{_f(e["L"])}">{ini}{fim}</Line>')
                elif e["tipo"] == "arco":
                    c = e["centro"]
                    pi = _pi(p0, e["az0"], p1, e["az1"])
                    L.append(f'        <Curve rot="{"ccw" if e["s"] > 0 else "cw"}" crvType="arc" radius="{_f(e["R"])}" length="{_f(e["L"])}">'
                             f'{ini}<Center>{_f(c[1])} {_f(c[0])}</Center>{fim}'
                             + (f"<PI>{_f(pi[1])} {_f(pi[0])}</PI>" if pi else "") + "</Curve>")
                elif e["tipo"] == "clotoide":
                    entrada = e["sub"] == "entrada"
                    pi = _pi(p0, e["az0"], p1, e["az1"])
                    L.append(f'        <Spiral rot="{"ccw" if e["s"] > 0 else "cw"}" spiType="clothoid" length="{_f(e["L"])}" '
                             f'radiusStart="{"INF" if entrada else _f(e["R"])}" radiusEnd="{_f(e["R"]) if entrada else "INF"}">'
                             f'{ini}' + (f"<PI>{_f(pi[1])} {_f(pi[0])}</PI>" if pi else "") + f'{fim}</Spiral>')
            L.append("      </CoordGeom>")
            if len(a.get("pivs") or []) >= 2:
                L.append(f'      <Profile name="{html.escape(a["nome"])}">')
                L.append(f'        <ProfAlign name="{html.escape(a["nome"])} - rasante">')
                for k, v in enumerate(a["pivs"]):
                    if 0 < k < len(a["pivs"]) - 1 and float(v.get("L") or 0) > 0:
                        L.append(f'          <ParaCurve length="{_f(v["L"])}">{_f(v["sta"])} {_f(v["z"])}</ParaCurve>')
                    else:
                        L.append(f'          <PVI>{_f(v["sta"])} {_f(v["z"])}</PVI>')
                L.append("        </ProfAlign>")
                L.append("      </Profile>")
            L.append("    </Alignment>")
        L.append("  </Alignments>")
    L.append("</LandXML>")
    arquivo.parent.mkdir(parents=True, exist_ok=True)
    arquivo.write_text("\n".join(L) + "\n", encoding="utf-8")
    return {"arquivo": arquivo.name, "pasta": str(arquivo.parent), "superficies": len(superficies), "alinhamentos": len(alinhamentos)}


def _pi(p0, az0, p1, az1):
    """Interseção das tangentes no início (direção az0) e no fim (az1) de um elemento."""
    d0, d1 = (math.cos(az0), math.sin(az0)), (math.cos(az1), math.sin(az1))
    den = d0[0] * d1[1] - d0[1] * d1[0]
    if abs(den) < 1e-12:
        return None
    t = ((p1[0] - p0[0]) * d1[1] - (p1[1] - p0[1]) * d1[0]) / den
    return (p0[0] + t * d0[0], p0[1] + t * d0[1])


# ================================================================ importar
def _tag(el):
    return el.tag.split("}")[-1]


def _ne(txt):
    v = [float(x) for x in (txt or "").split()]
    return (v[1], v[0]) if len(v) >= 2 else None    # LandXML: norte este -> (este, norte)


def importar(texto: str) -> dict:
    """{superficies: [{nome, pontos, triangulos}], alinhamentos: [{nome, pk0, pis, pivs}], avisos}"""
    raiz = ET.fromstring(texto.encode("utf-8") if isinstance(texto, str) else texto)
    sups, alins, avisos = [], [], []
    for s in raiz.iter():
        if _tag(s) != "Surface":
            continue
        ids, pontos = {}, []
        tri = []
        for el in s.iter():
            tg = _tag(el)
            if tg == "P":
                v = [float(x) for x in (el.text or "").split()]
                if len(v) >= 3:
                    ids[el.get("id")] = len(pontos)
                    pontos.append([str(el.get("id")), v[1], v[0], v[2], "", "LandXML"])
            elif tg == "F" and el.get("i") != "1":          # i="1": face invisível (fora da superfície)
                k = (el.text or "").split()
                if len(k) >= 3 and all(x in ids for x in k[:3]):
                    tri.append([ids[x] for x in k[:3]])
        if pontos and tri:
            sups.append({"nome": s.get("name") or t("Superfície {n}", n=len(sups) + 1), "pontos": pontos, "triangulos": tri})
        elif pontos:
            avisos.append(t("A superfície “{nome}” não tem faces (só pontos): não foi importada.", nome=s.get('name')))
    for a in raiz.iter():
        if _tag(a) != "Alignment":
            continue
        try:
            alins.append(_alinhamento(a))
        except Exception as e:  # noqa: BLE001
            avisos.append(t("O alinhamento “{nome}” não foi importado: {erro}", nome=a.get('name'), erro=e))
    return {"superficies": sups, "alinhamentos": alins, "avisos": avisos}


def _alinhamento(a) -> dict:
    cg = next((el for el in a if _tag(el) == "CoordGeom"), None)
    if cg is None:
        raise ValueError(idioma.t("sem CoordGeom"))
    els = []
    for el in cg:
        t = _tag(el)
        filhos = {_tag(c): c for c in el}
        p0, p1 = _ne(filhos.get("Start").text if "Start" in filhos else None), _ne(filhos.get("End").text if "End" in filhos else None)
        if not p0 or not p1:
            continue
        if t == "Line":
            d = (p1[0] - p0[0], p1[1] - p0[1])
            els.append({"t": "reta", "p0": p0, "p1": p1, "d0": d, "d1": d})
        elif t == "Curve":
            c = _ne(filhos["Center"].text) if "Center" in filhos else None
            ccw = (el.get("rot") or "ccw").lower() == "ccw"
            if c:
                r0, r1 = (p0[0] - c[0], p0[1] - c[1]), (p1[0] - c[0], p1[1] - c[1])
                rot = (lambda v: (-v[1], v[0])) if ccw else (lambda v: (v[1], -v[0]))
                d0, d1 = rot(r0), rot(r1)
            else:
                pi = _ne(filhos["PI"].text)
                d0, d1 = (pi[0] - p0[0], pi[1] - p0[1]), (p1[0] - pi[0], p1[1] - pi[1])
            els.append({"t": "curva", "p0": p0, "p1": p1, "d0": d0, "d1": d1, "R": float(el.get("radius") or 0),
                        "pi": _ne(filhos["PI"].text) if "PI" in filhos else None})
        elif t == "Spiral":
            pi = _ne(filhos["PI"].text) if "PI" in filhos else None
            d0 = (pi[0] - p0[0], pi[1] - p0[1]) if pi else (p1[0] - p0[0], p1[1] - p0[1])
            d1 = (p1[0] - pi[0], p1[1] - pi[1]) if pi else d0
            rs, re_ = el.get("radiusStart", "INF"), el.get("radiusEnd", "INF")
            R = float(re_ if rs.upper() == "INF" else rs) if not (rs.upper() == "INF" and re_.upper() == "INF") else 0
            els.append({"t": "espiral", "p0": p0, "p1": p1, "d0": d0, "d1": d1, "R": R, "L": float(el.get("length") or 0)})
    if not els:
        raise ValueError(idioma.t("sem elementos"))
    # PIs: início, a interseção das tangentes de cada grupo de elementos curvos, fim
    pis = [{"x": els[0]["p0"][0], "y": els[0]["p0"][1], "R": 0, "A": 0}]
    k = 0
    while k < len(els):
        if els[k]["t"] == "reta":
            k += 1
            continue
        j = k
        while j + 1 < len(els) and els[j + 1]["t"] != "reta":
            j += 1
        g = els[k:j + 1]
        A0, B0 = g[0]["p0"], g[-1]["p1"]
        # curva simples com o PI escrito no ficheiro (o Civil 3D escreve-o): usa-se esse; senão, interseção das tangentes
        pi = g[0]["pi"] if len(g) == 1 and g[0].get("pi") else \
            _pi(A0, math.atan2(g[0]["d0"][1], g[0]["d0"][0]), B0, math.atan2(g[-1]["d1"][1], g[-1]["d1"][0]))
        R = min([e["R"] for e in g if e["t"] == "curva" and e["R"] > 0] or [max([e["R"] for e in g] + [0])])
        Ls = next((e["L"] for e in g if e["t"] == "espiral" and e["L"] > 0), 0)
        if pi:
            pis.append({"x": pi[0], "y": pi[1], "R": round(R, 3), "A": round(math.sqrt(R * Ls), 3) if Ls and R else 0})
        k = j + 1
    pis.append({"x": els[-1]["p1"][0], "y": els[-1]["p1"][1], "R": 0, "A": 0})
    pk0 = float(a.get("staStart") or 0)
    # rasante (o primeiro ProfAlign do primeiro Profile)
    pivs = []
    pa = next((el for el in a.iter() if _tag(el) == "ProfAlign"), None)
    if pa is not None:
        brutos = []
        for el in pa:
            t, v = _tag(el), [float(x) for x in (el.text or "").split()]
            if len(v) >= 2 and t in ("PVI", "ParaCurve", "CircCurve"):
                brutos.append({"d": v[0] - pk0, "z": v[1], "L": float(el.get("length") or 0)})
        for i, v in enumerate(brutos):
            R = 0
            if 0 < i < len(brutos) - 1 and v["L"] > 0:
                i1 = (v["z"] - brutos[i - 1]["z"]) / max(1e-9, v["d"] - brutos[i - 1]["d"])
                i2 = (brutos[i + 1]["z"] - v["z"]) / max(1e-9, brutos[i + 1]["d"] - v["d"])
                R = round(v["L"] / max(1e-9, abs(i2 - i1)), 1)
            pivs.append({"d": round(v["d"], 4), "z": round(v["z"], 4), "R": R})
    return {"nome": a.get("name") or "Alinhamento", "pk0": pk0, "pis": pis, "pivs": pivs}


# ================================================================ comparação pontos x superfície
def _cota_tin(pts, tri, qx, qy):
    """Cota da superfície em cada (qx, qy) por interpolação no triângulo (NaN fora). Índice em grelha."""
    P, T = np.asarray(pts, float), np.asarray(tri, int)
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    tx, ty = x[T], y[T]
    x0, y0 = tx.min(), ty.min()
    lado = max(1e-6, math.sqrt(max(1e-9, (tx.max() - x0) * (ty.max() - y0)) / max(1, len(T))) * 2)
    i0, i1 = ((tx.min(1) - x0) // lado).astype(int), ((tx.max(1) - x0) // lado).astype(int)
    j0, j1 = ((ty.min(1) - y0) // lado).astype(int), ((ty.max(1) - y0) // lado).astype(int)
    grelha: dict[tuple, list] = {}
    for t in range(len(T)):
        for i in range(i0[t], i1[t] + 1):
            for j in range(j0[t], j1[t] + 1):
                grelha.setdefault((i, j), []).append(t)
    out = np.full(len(qx), np.nan)
    for k, (px, py) in enumerate(zip(qx, qy)):
        for t in grelha.get((int((px - x0) // lado), int((py - y0) // lado)), []):
            (ax, bx, cx), (ay, by, cy) = tx[t], ty[t]
            den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if abs(den) < 1e-12:
                continue
            l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den
            l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den
            l3 = 1 - l1 - l2
            if l1 >= -1e-9 and l2 >= -1e-9 and l3 >= -1e-9:
                a, b, c = T[t]
                out[k] = l1 * z[a] + l2 * z[b] + l3 * z[c]
                break
    return out


def _borda(pts, tri, qx, qy, dmax):
    """Para pontos fora da superfície: cota no ponto mais próximo da borda (arestas de um só triângulo),
    interpolada ao longo da aresta. Devolve (cotas, distâncias), com NaN para lá de dmax."""
    P, T = np.asarray(pts, float), np.asarray(tri, int)
    conta: dict[tuple, int] = {}
    for a, b, c in T:
        for u, v in ((a, b), (b, c), (c, a)):
            k = (u, v) if u < v else (v, u)
            conta[k] = conta.get(k, 0) + 1
    B = np.array([k for k, n in conta.items() if n == 1], int)
    zs, ds = np.full(len(qx), np.nan), np.full(len(qx), np.nan)
    if not len(B):
        return zs, ds
    A, C = P[B[:, 0]], P[B[:, 1]]
    AB = C[:, :2] - A[:, :2]
    L2 = np.maximum((AB ** 2).sum(1), 1e-12)
    for k, (x, y) in enumerate(zip(qx, qy)):
        t = np.clip(((x - A[:, 0]) * AB[:, 0] + (y - A[:, 1]) * AB[:, 1]) / L2, 0, 1)
        px, py = A[:, 0] + t * AB[:, 0], A[:, 1] + t * AB[:, 1]
        d2 = (px - x) ** 2 + (py - y) ** 2
        i = int(d2.argmin())
        d = math.sqrt(d2[i])
        if d <= dmax:
            zs[k], ds[k] = A[i, 2] + t[i] * (C[i, 2] - A[i, 2]), d
    return zs, ds


def _estacionar(eixo, qx, qy):
    """PK e afastamento (negativo à esquerda) de cada ponto em relação a um eixo [[x, y, d]] denso."""
    E = np.asarray(eixo["pts"], float)
    a, b = E[:-1], E[1:]
    v = b[:, :2] - a[:, :2]
    L2 = np.maximum((v ** 2).sum(1), 1e-12)
    out = []
    for x, y in zip(qx, qy):
        t = ((x - a[:, 0]) * v[:, 0] + (y - a[:, 1]) * v[:, 1]) / L2
        tc = np.clip(t, 0, 1)
        px, py = a[:, 0] + tc * v[:, 0], a[:, 1] + tc * v[:, 1]
        i = int(((px - x) ** 2 + (py - y) ** 2).argmin())
        d = a[i, 2] + tc[i] * (b[i, 2] - a[i, 2])
        lado = v[i, 0] * (y - a[i, 1]) - v[i, 1] * (x - a[i, 0])    # > 0: à esquerda do sentido do eixo
        af = math.hypot(x - px[i], y - py[i]) * (-1 if lado > 0 else 1)
        fora = (i == 0 and t[i] < -1e-9) or (i == len(a) - 1 and t[i] > 1 + 1e-9)
        out.append((float(d) + float(eixo.get("pk0", 0)), af, fora))
    return out


def pk_txt(pk):
    k = int(math.floor(pk / 1000 + 1e-9))
    return f"{k}+{pk - k * 1000:06.2f}"


def comparar(pontos: list[dict], sup: dict, tol: float, eixo: dict | None = None, borda_max: float | None = None) -> dict:
    """pontos: [{num, x, y, z, desc}]; sup: {pontos: [[num, e, n, z, ...]], triangulos}
    eixo: {nome, pk0, pts: [[x, y, d]]} para o PK e o afastamento; borda_max: metros (fora da superfície usa a borda)"""
    pts = [(p[1], p[2], p[3]) for p in sup["pontos"]]
    qx, qy = [p["x"] for p in pontos], [p["y"] for p in pontos]
    zs = _cota_tin(pts, sup["triangulos"], qx, qy)
    zb, db = (np.full(len(pontos), np.nan), np.full(len(pontos), np.nan))
    if borda_max:
        fora = np.isnan(zs)
        if fora.any():
            idx = np.where(fora)[0]
            z2, d2 = _borda(pts, sup["triangulos"], [qx[i] for i in idx], [qy[i] for i in idx], borda_max)
            zb[idx], db[idx] = z2, d2
    est_pk = _estacionar(eixo, qx, qy) if eixo and len(eixo.get("pts") or []) >= 2 else None
    linhas = []
    for k, (p, zsup) in enumerate(zip(pontos, zs)):
        da_borda = bool(np.isnan(zsup) and not np.isnan(zb[k]))
        if da_borda:
            zsup = zb[k]
        dif = None if np.isnan(zsup) else float(p["z"]) - float(zsup)
        estado = "fora da superfície" if dif is None else ("dentro" if abs(dif) <= tol else ("acima" if dif > 0 else "abaixo"))
        r = {"num": str(p["num"]), "e": p["x"], "n": p["y"], "z": p["z"], "desc": p.get("desc", ""),
             "zsup": None if dif is None else float(zsup), "dif": dif, "estado": estado,
             "borda": float(db[k]) if da_borda else None}
        if est_pk:
            r["pk"], r["afast"], r["fora_eixo"] = est_pk[k]
        linhas.append(r)
    if est_pk:
        linhas.sort(key=lambda r: (r["pk"], r["afast"]))
    d = np.array([r["dif"] for r in linhas if r["dif"] is not None])
    est = {"pontos": len(linhas), "comparados": int(d.size), "fora": len(linhas) - int(d.size), "tolerancia": tol,
           "pela_borda": sum(1 for r in linhas if r["borda"] is not None), "eixo": (eixo or {}).get("nome") if est_pk else None}
    if d.size:
        est.update({"media": float(d.mean()), "desvio": float(d.std(ddof=1)) if d.size > 1 else 0.0,
                    "emq": float(math.sqrt((d ** 2).mean())), "max": float(d.max()), "min": float(d.min()),
                    "dentro": int((abs(d) <= tol).sum()), "acima": int((d > tol).sum()), "abaixo": int((d < -tol).sum())})
    return {"estatisticas": est, "linhas": linhas}


def gravar_relatorio(r: dict, pasta: Path, base: str, titulo: dict, config: dict) -> dict:
    """HTML (para ler e imprimir), CSV e DXF (pontos com etiqueta e, por baixo, a diferença)."""
    import ezdxf
    from ezdxf.enums import TextEntityAlignment as AL
    pasta.mkdir(parents=True, exist_ok=True)
    nome = re.sub(r"[^\w-]+", "_", f"{base}_comparacao_{titulo['grupo']}_{titulo['superficie']}").strip("_")[:120]
    est, linhas, tol = r["estatisticas"], r["linhas"], r["estatisticas"]["tolerancia"]
    # números no relatório com o separador decimal do idioma (vírgula; ponto em inglês)
    dec = idioma.decimal()
    f3 = lambda v: "—" if v is None else f"{v:.3f}".replace(".", dec)            # noqa: E731
    fs = lambda v: "—" if v is None else f"{v:+.3f}".replace(".", dec)           # noqa: E731
    # CSV
    nv = lambda v, sinal=False: "" if v is None else (f"{v:+.3f}" if sinal else f"{v:.3f}")   # noqa: E731  (ficheiro de troca: ponto decimal)
    com_pk = est.get("eixo") is not None
    afs = lambda x: ("E" if x["afast"] < 0 else "D") + f"{abs(x['afast']):.2f}"              # noqa: E731
    pks = lambda x: pk_txt(x["pk"]) + (" (fora do eixo)" if x.get("fora_eixo") else "")       # noqa: E731
    csv = [("pk;afastamento;" if com_pk else "") + "ponto;este;norte;cota_ponto;cota_superficie;diferenca;estado;distancia_borda;descricao"]
    csv += [";".join(([pks(x), afs(x)] if com_pk else []) + [x["num"], nv(x["e"]), nv(x["n"]), nv(x["z"]), nv(x["zsup"]), nv(x["dif"], True),
                      x["estado"] + (" (borda)" if x["borda"] is not None else ""), nv(x["borda"]), x["desc"].replace(";", ",")])
            for x in linhas]
    (pasta / f"{nome}.csv").write_text("\n".join(csv) + "\n", encoding="utf-8-sig")
    # HTML
    cor = {"dentro": "#2e7d32", "acima": "#c62828", "abaixo": "#1565c0", "fora da superfície": "#777"}
    borda_txt = lambda x: " " + t("(borda a {d} m)", d=f3(x['borda'])) if x["borda"] is not None else ""   # noqa: E731
    afs_h = lambda x: (t("E|à esquerda do eixo") if x["afast"] < 0 else t("D|à direita do eixo")) + f"{abs(x['afast']):.2f}".replace(".", dec)  # noqa: E731
    pks_h = lambda x: pk_txt(x["pk"]).replace(".", dec) + (" " + t("(fora do eixo)") if x.get("fora_eixo") else "")  # noqa: E731
    linhas_html = "".join(
        "<tr>" + (f"<td>{pks_h(x)}</td><td>{afs_h(x)}</td>" if com_pk else "") +
        f"<td>{html.escape(x['num'])}</td><td>{f3(x['e'])}</td><td>{f3(x['n'])}</td><td>{f3(x['z'])}</td><td>{f3(x['zsup'])}{' *' if x['borda'] is not None else ''}</td>"
        f"<td style='color:{cor[x['estado']]};font-weight:600'>{fs(x['dif'])}</td><td>{t(ESTADO_TXT.get(x['estado'], x['estado']))}"
        f"{borda_txt(x)}</td><td>{html.escape(x['desc'])}</td></tr>" for x in linhas)
    res = (f"<tr><th>{t('Média')}</th><td>{fs(est.get('media'))} m</td></tr><tr><th>{t('Desvio padrão')}</th><td>{f3(est.get('desvio'))} m</td></tr>"
           f"<tr><th>{t('EMQ')}</th><td>{f3(est.get('emq'))} m</td></tr><tr><th>{t('Máximo / mínimo')}</th><td>{fs(est.get('max'))} / {fs(est.get('min'))} m</td></tr>"
           f"<tr><th>{t('Dentro da tolerância (±{tol} m)', tol=f3(tol))}</th><td>{t('{n} de {total}', n=est.get('dentro', 0), total=est['comparados'])}</td></tr>"
           f"<tr><th>{t('Acima / abaixo')}</th><td>{est.get('acima', 0)} / {est.get('abaixo', 0)}</td></tr>"
           f"<tr><th>{t('Fora da superfície')}</th><td>{est['fora']}</td></tr>"
           + (f"<tr><th>{t('Cota da borda mais próxima (*)')}</th><td>{est['pela_borda']}</td></tr>" if est.get("pela_borda") else ""))
    agora = datetime.now()
    doc_html = f"""<!doctype html><html lang="{idioma.atual()}"><head><meta charset="utf-8"><title>{t('Comparação {grupo} × {superficie}', grupo=html.escape(titulo['grupo']), superficie=html.escape(titulo['superficie']))}</title>
<style>body{{font-family:Segoe UI,Arial,sans-serif;margin:24px;color:#1c2126}}h1{{font-size:20px;margin:0 0 4px}}p{{color:#555;margin:0 0 16px}}
table{{border-collapse:collapse;font-size:12px}}th,td{{border:1px solid #ccc;padding:3px 8px;text-align:right}}th{{background:#f2f2f2}}
.res th{{text-align:left}}.res{{margin-bottom:18px}}td:nth-last-child(1),td:nth-last-child(2){{text-align:left}}</style></head><body>
<h1>{t("Comparação de pontos com superfície")}</h1>
<p>{t("Projeto <b>{projeto}</b> · pontos: <b>{grupo}</b> ({n}) · superfície: <b>{superficie}</b> ·", projeto=html.escape(titulo['projeto']), grupo=html.escape(titulo['grupo']), n=est['pontos'], superficie=html.escape(titulo['superficie']))}
{t("PK e afastamento ao eixo de <b>{eixo}</b> (E à esquerda, D à direita) ·", eixo=html.escape(est['eixo'])) if com_pk else ""}
{t("diferença = cota do ponto − cota da superfície")} · {idioma.data(agora)} {agora:%H:%M}</p>
<table class="res">{res}</table>
<table><thead><tr>{"<th>" + t("PK") + "</th><th>" + t("Afastamento") + "</th>" if com_pk else ""}<th>{t("Ponto")}</th><th>{t("Este")}</th><th>{t("Norte")}</th><th>{t("Cota ponto")}</th><th>{t("Cota superfície")}</th><th>{t("Diferença")}</th><th>{t("Estado")}</th><th>{t("Descrição")}</th></tr></thead>
<tbody>{linhas_html}</tbody></table></body></html>"""
    (pasta / f"{nome}.html").write_text(doc_html, encoding="utf-8")
    # DXF: ponto, etiqueta (número, cota, descrição) e, por baixo, a diferença colorida
    escala = float(config.get("escala", 500))
    h = float(config.get("altura_texto_mm", 1.5)) * escala / 1000
    doc = ezdxf.new("R2018", setup=True)
    doc.units = ezdxf.units.M
    doc.styles.add("VERTICE", font="arial.ttf")
    for nm, c in (("CMP_PONTOS", 7), ("CMP_ETIQUETA", 7), ("CMP_DIF_DENTRO", 3), ("CMP_DIF_ACIMA", 1), ("CMP_DIF_ABAIXO", 5), ("CMP_FORA", 8)):
        doc.layers.add(nm, color=c)
    doc.header["$PDMODE"] = 3
    doc.header["$PDSIZE"] = h * 0.8
    msp = doc.modelspace()
    for x in linhas:
        msp.add_point((x["e"], x["n"], x["z"]), dxfattribs={"layer": "CMP_PONTOS"})
        et = msp.add_text(f"{x['num']}  {x['z']:.3f}  {x['desc']}".strip(), height=h, dxfattribs={"layer": "CMP_ETIQUETA", "style": "VERTICE"})
        et.set_placement((x["e"] + h * 0.8, x["n"] + h * 0.2), align=AL.BOTTOM_LEFT)
        camada = {"dentro": "CMP_DIF_DENTRO", "acima": "CMP_DIF_ACIMA", "abaixo": "CMP_DIF_ABAIXO"}.get(x["estado"], "CMP_FORA")
        txt = t("fora da superfície") if x["dif"] is None else f"Δ {x['dif']:+.3f}" + (" " + t("(borda)") if x["borda"] is not None else "")
        if com_pk:
            txt += f"  {t('PK')} {pk_txt(x['pk'])} {t('E|à esquerda do eixo') if x['afast'] < 0 else t('D|à direita do eixo')}{abs(x['afast']):.2f}"
        d = msp.add_text(txt, height=h * 0.9, dxfattribs={"layer": camada, "style": "VERTICE"})
        d.set_placement((x["e"] + h * 0.8, x["n"] - h * 0.3), align=AL.TOP_LEFT)
    doc.saveas(pasta / f"{nome}.dxf")
    return {"html": f"{nome}.html", "csv": f"{nome}.csv", "dxf": f"{nome}.dxf", "pasta": str(pasta)}
