"""
kml.py — Exportar um projeto para KML (Google Earth)
====================================================
Leva, em pastas:
  - os pontos do projeto (todos, ou por grupo, cada grupo com a sua cor)
  - os eixos dos perfis guardados na superfície
  - as curvas de nível da superfície (mestras e secundárias)

As coordenadas do projeto (PT-TM06, Datum 73...) passam a WGS84 com o GDAL (osr), que já
está no ambiente nuvem; se faltar, tenta o pyproj. Os elementos ficam "colados ao terreno"
do Google Earth (clampToGround): assim não importa se as cotas são ortométricas ou elipsoidais.
"""

from __future__ import annotations

import html
from pathlib import Path
import idioma

# Sistemas mais usados em Portugal (o utilizador pode escrever outro EPSG)
SISTEMAS = [
    (3763, "PT-TM06/ETRS89 (Portugal continental)"),
    (27493, "Datum 73 / Hayford-Gauss IPCC"),
    (20790, "Datum Lisboa / Hayford-Gauss IGeoE (militares)"),
    (20791, "Datum Lisboa / Hayford-Gauss IPCC"),
    (25829, "ETRS89 / UTM 29N"),
    (5016, "PTRA08 / UTM 28N (Madeira)"),
    (5015, "PTRA08 / UTM 26N (Açores Oc. e Central)"),
    (5014, "PTRA08 / UTM 25N (Açores Ocidental)"),
    (32629, "WGS84 / UTM 29N"),
]


def transformador(epsg: int):
    """Função (x, y) -> (lon, lat). Levanta RuntimeError se não houver GDAL nem pyproj."""
    try:
        from osgeo import osr
        a, b = osr.SpatialReference(), osr.SpatialReference()
        if a.ImportFromEPSG(int(epsg)) != 0:
            raise RuntimeError(idioma.t("O EPSG {epsg} não é conhecido.", epsg=epsg))
        b.ImportFromEPSG(4326)
        for s in (a, b):
            s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        ct = osr.CoordinateTransformation(a, b)

        def f(x, y):
            lon, lat, _ = ct.TransformPoint(float(x), float(y))
            return lon, lat
        return f
    except ImportError:
        pass
    try:
        from pyproj import Transformer
        from pyproj.exceptions import CRSError
    except ImportError:
        raise RuntimeError(idioma.t("Falta o GDAL (ou o pyproj) para converter as coordenadas. No Miniforge Prompt, com o ambiente nuvem ativo: conda install gdal"))
    try:
        t = Transformer.from_crs(int(epsg), 4326, always_xy=True)
    except CRSError:
        raise RuntimeError(idioma.t("O EPSG {epsg} não é conhecido.", epsg=epsg))
    return lambda x, y: t.transform(float(x), float(y))


def _cor_kml(hexa: str, alfa: str = "ff") -> str:
    """#rrggbb -> aabbggrr (a ordem do KML)."""
    h = (hexa or "#f2c200").lstrip("#")
    if len(h) != 6:
        h = "f2c200"
    return alfa + h[4:6] + h[2:4] + h[0:2]


def _e(t) -> str:
    return html.escape(str(t if t is not None else ""), quote=True)


def gerar(nome: str, epsg: int, pontos: list[dict], grupos: list[dict] | None,
          membros: dict[str, list[int]] | None, perfis: list[dict], curvas: list[tuple] | None,
          rotulos: bool = True, estradas: list[dict] | None = None, rotundas: list[dict] | None = None) -> tuple[str, dict]:
    """Devolve (texto do KML, contagem)."""
    para_wgs = transformador(epsg)
    estilos, partes = [], []
    contagem = {"pontos": 0, "perfis": 0, "curvas": 0, "estradas": 0, "rotundas": 0}

    def estilo_ponto(id_, cor):
        estilos.append(f"""<Style id="{id_}"><IconStyle><color>{_cor_kml(cor)}</color><scale>0.6</scale>
<Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle>
<LabelStyle><scale>{0.7 if rotulos else 0}</scale></LabelStyle></Style>""")

    def placemark(p, estilo):
        lon, lat = para_wgs(p["x"], p["y"])
        desc = (f"<b>{_e(p.get('desc'))}</b><br>Cota {float(p['z']):.3f} m"
                + (f"<br>Origem: {_e(p['origem'])}" if p.get("origem") else "")
                + f"<br>E {float(p['x']):.3f} · N {float(p['y']):.3f}")
        return (f"<Placemark><name>{_e(p['num'])}</name><description><![CDATA[{desc}]]></description>"
                f"<styleUrl>#{estilo}</styleUrl><Point><coordinates>{lon:.8f},{lat:.8f},0</coordinates></Point></Placemark>")

    # ---- pontos
    if pontos:
        if grupos:
            pastas = []
            usados = set()
            for k, g in enumerate(grupos):
                idx = membros.get(g["id"], [])
                if not idx:
                    continue
                estilo_ponto(f"g{k}", g.get("cor"))
                usados.update(idx)
                pastas.append(f"<Folder><name>{_e(g['nome'])} ({len(idx)})</name>"
                              + "".join(placemark(pontos[i], f"g{k}") for i in idx) + "</Folder>")
                contagem["pontos"] += len(idx)
            resto = [i for i in range(len(pontos)) if i not in usados]
            if resto:
                estilo_ponto("sem_grupo", "#cfd5da")
                pastas.append(f"<Folder><name>Sem grupo ({len(resto)})</name>"
                              + "".join(placemark(pontos[i], "sem_grupo") for i in resto) + "</Folder>")
                contagem["pontos"] += len(resto)
            partes.append("<Folder><name>Pontos</name>" + "".join(pastas) + "</Folder>")
        else:
            estilo_ponto("pt", "#f2c200")
            partes.append(f"<Folder><name>Pontos ({len(pontos)})</name>"
                          + "".join(placemark(p, "pt") for p in pontos) + "</Folder>")
            contagem["pontos"] = len(pontos)

    def linha(coords, estilo, nome_l, desc=""):
        txt = " ".join(f"{lon:.8f},{lat:.8f},0" for lon, lat in (para_wgs(x, y) for x, y in coords))
        return (f"<Placemark><name>{_e(nome_l)}</name>{f'<description>{_e(desc)}</description>' if desc else ''}"
                f"<styleUrl>#{estilo}</styleUrl><LineString><tessellate>1</tessellate>"
                f"<altitudeMode>clampToGround</altitudeMode><coordinates>{txt}</coordinates></LineString></Placemark>")

    # ---- perfis
    if perfis:
        estilos.append('<Style id="eixo"><LineStyle><color>ffffb87f</color><width>3</width></LineStyle></Style>')
        estilos.append('<Style id="transv"><LineStyle><color>99ffb87f</color><width>1</width></LineStyle></Style>')
        itens = []
        for p in perfis:
            itens.append(linha(p["linha"], "eixo", p.get("nome") or "Perfil"))
            for t in p.get("transversais", []):
                itens.append(linha(t["linha"], "transv", f"{p.get('nome') or 'Perfil'} · {t['pk']}"))
        partes.append("<Folder><name>Perfis</name>" + "".join(itens) + "</Folder>")
        contagem["perfis"] = len(perfis)

    # ---- estradas (eixo denso guardado com a superfície)
    estradas = [e for e in (estradas or []) if len(e.get("linha") or []) > 1]
    if estradas:
        estilos.append('<Style id="estrada"><LineStyle><color>ff6b6bff</color><width>4</width></LineStyle></Style>')
        partes.append("<Folder><name>Estradas</name>" + "".join(linha(e["linha"], "estrada", e.get("nome") or "Estrada") for e in estradas) + "</Folder>")
        contagem["estradas"] = len(estradas)

    # ---- rotundas (contorno do pavimento)
    rot = [r for r in (rotundas or []) if len(r.get("contorno") or []) > 2]
    if rot:
        estilos.append('<Style id="rotunda"><LineStyle><color>ff6b6bff</color><width>3</width></LineStyle></Style>')
        partes.append("<Folder><name>Rotundas</name>" + "".join(linha(r["contorno"] + [r["contorno"][0]], "rotunda", r.get("nome") or "Rotunda") for r in rot) + "</Folder>")
        contagem["rotundas"] = len(rot)

    # ---- curvas de nível
    if curvas:
        estilos.append('<Style id="mestra"><LineStyle><color>ff3c3cff</color><width>2</width></LineStyle></Style>')
        estilos.append('<Style id="secundaria"><LineStyle><color>9950c850</color><width>1</width></LineStyle></Style>')
        mestras, secs = [], []
        for cota, mestra, linhas in curvas:
            for pts in linhas:
                (mestras if mestra else secs).append(linha(pts, "mestra" if mestra else "secundaria", f"{cota:g}"))
                contagem["curvas"] += 1
        partes.append("<Folder><name>Curvas de nível</name>"
                      + (f"<Folder><name>Mestras</name>{''.join(mestras)}</Folder>" if mestras else "")
                      + (f"<Folder><name>Secundárias</name><visibility>0</visibility>{''.join(secs)}</Folder>" if secs else "")
                      + "</Folder>")

    kml = ('<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>'
           f"<name>{_e(nome)}</name>" + "".join(estilos) + "".join(partes) + "</Document></kml>\n")
    return kml, contagem


def exportar_projeto(pid: str, opcoes: dict) -> tuple[int, dict]:
    """opcoes: {por_grupo: bool, perfis: bool, curvas: bool, rotulos: bool}"""
    import grupos as G
    import projeto_dados as PD

    if not PD.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    projeto = PD._ler_json(PD.arq(pid, "projeto"), {})
    epsg = projeto.get("epsg") or 3763
    pontos = PD.ler_pontos(pid)["pontos"]
    lista = PD.ler_grupos(pid) if opcoes.get("por_grupo") else []
    membros = G.avaliar(pontos, lista) if lista else {}

    # curvas da superfície do terreno; perfis, estradas e rotundas da obra
    a_sup = PD.arq_sup(pid, PD.sup_terreno(pid) or "terreno")
    sup = {**(PD._ler_json(a_sup, {}) if a_sup and a_sup.is_file() else {}), **PD.ler_obra(pid)}
    perfis = sup.get("perfis", []) if opcoes.get("perfis", True) else []
    curvas = None
    if opcoes.get("curvas", True) and sup.get("triangulos"):
        import topo
        pts = [topo.Ponto(str(p[0]), p[1], p[2], p[3], p[4] if len(p) > 4 else "") for p in sup["pontos"]]
        cur = {"equidistancia": 0.5, "mestra_cada": 5, "suavizacao": 4, **(sup.get("curvas") or {})}
        curvas = []
        for cota, mestra, linhas in topo.calcular_curvas(pts, sup["triangulos"], float(cur["equidistancia"]), int(cur["mestra_cada"])):
            lins = []
            for l, f in linhas:
                lin = topo.suavizar(l, f, int(cur["suavizacao"]))
                lins.append(lin + [lin[0]] if f else lin)     # fechada: volta ao início
            curvas.append((cota, mestra, lins))
    try:
        texto, contagem = gerar(projeto.get("nome", pid), epsg, pontos, lista, membros, perfis, curvas,
                                opcoes.get("rotulos", True), sup.get("estradas", []) if opcoes.get("perfis", True) else [],
                                sup.get("rotundas", []) if opcoes.get("perfis", True) else [])
    except RuntimeError as e:
        return 400, {"erro": str(e)}
    pasta = PD.pasta_saidas(pid)
    pasta.mkdir(parents=True, exist_ok=True)
    saida = pasta / f"{pid}.kml"
    try:
        saida.write_text(texto, "utf-8")
    except PermissionError:
        return 409, {"erro": idioma.t("Não foi possível gravar {name}. Está aberto noutro programa?", name=saida.name)}
    return 200, {"arquivo": saida.name, "pasta": str(pasta), "epsg": epsg, "contagem": contagem}
