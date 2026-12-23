"""
kml.py — Exportar um projeto para KML (Google Earth)
====================================================
Leva, em pastas:
  - os pontos do projeto (todos, ou por grupo, cada grupo com a sua cor)
  - os eixos dos perfis guardados na superfície
  - as curvas de nível da superfície (mestras e secundárias)
  - o desenho do Gabinete (linhas, textos, blocos, parcelas e cotas), uma pasta por camada, e os DXF de referência à vista
  - as parcelas do SIGEF, com os vértices (código, método, altitude) e a divisa de cada confrontante

As coordenadas do projeto (PT-TM06, Datum 73...) passam a WGS84 com o GDAL (osr), que já
está no ambiente nuvem; se faltar, tenta o pyproj. Os elementos ficam "colados ao terreno"
do Google Earth (clampToGround): assim não importa se as cotas são ortométricas ou elipsoidais.
"""

from __future__ import annotations

import html
import math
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
          rotulos: bool = True, estradas: list[dict] | None = None, rotundas: list[dict] | None = None,
          parcelas: list[dict] | None = None, desenho: dict | None = None) -> tuple[str, dict]:
    """Devolve (texto do KML, contagem)."""
    converter = transformador(epsg)

    def para_wgs(x, y):
        lon, lat = converter(x, y)
        if not (math.isfinite(lon) and math.isfinite(lat)):      # senão saía "inf" e o Google Earth recusava o ficheiro
            raise RuntimeError(idioma.t("As coordenadas do projeto não cabem no sistema EPSG {epsg}. Confira o sistema de coordenadas do projeto.", epsg=epsg))
        return lon, lat
    estilos, partes = [], []
    contagem = {"pontos": 0, "perfis": 0, "curvas": 0, "estradas": 0, "rotundas": 0, "parcelas": 0, "desenho": 0}

    def estilo_ponto(id_, cor):
        estilos.append(f"""<Style id="{id_}"><IconStyle><color>{_cor_kml(cor)}</color><scale>0.6</scale>
<Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle>
<LabelStyle><scale>{0.7 if rotulos else 0}</scale></LabelStyle></Style>""")

    def placemark(p, estilo):
        lon, lat = para_wgs(p["x"], p["y"])
        cota = f"<br>Cota {float(p['z']):.3f} m" if p.get("z") is not None else ""       # há pontos sem cota
        desc = (f"<b>{_e(p.get('desc'))}</b>{cota}"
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

    # ---- desenho do Gabinete: uma pasta por camada; as camadas desligadas vão desligadas
    pastas_cad = []
    for k, (camada, cor, visivel, itens) in enumerate(_camadas_desenho(desenho or {})):
        estilos.append(f'<Style id="cad{k}"><IconStyle><scale>0</scale></IconStyle><LabelStyle><color>{_cor_kml(cor)}</color><scale>0.8</scale></LabelStyle>'
                       f'<LineStyle><color>{_cor_kml(cor)}</color><width>2</width></LineStyle><PolyStyle><color>{_cor_kml(cor, "66")}</color></PolyStyle></Style>')
        ver, marcas = "" if visivel else "<visibility>0</visibility>", []
        for tipo, pts, texto in itens:
            coord = " ".join(f"{lon:.8f},{lat:.8f},0" for lon, lat in (para_wgs(q[0], q[1]) for q in pts))
            geo = (f"<Point><coordinates>{coord}</coordinates></Point>" if tipo == "texto" else
                   f"<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>{coord}</coordinates></LinearRing></outerBoundaryIs></Polygon>"
                   if tipo == "cheio" else f"<LineString><tessellate>1</tessellate><coordinates>{coord}</coordinates></LineString>")
            marcas.append(f"<Placemark><name>{_e(texto or camada)}</name>{ver}<styleUrl>#cad{k}</styleUrl>{geo}</Placemark>")
        pastas_cad.append(f"<Folder><name>{_e(camada)} ({len(itens)})</name>{ver}{''.join(marcas)}</Folder>")
        contagem["desenho"] += len(itens)
    if pastas_cad:
        partes.append("<Folder><name>Desenho</name>" + "".join(pastas_cad) + "</Folder>")

    # ---- parcelas do SIGEF (de sigef_saidas.preparar: já em SIRGAS 2000, que no Google Earth é o mesmo que WGS84)
    if parcelas:
        estilos.append('<Style id="parcela"><LineStyle><color>ff00ffff</color><width>3</width></LineStyle>'
                       '<PolyStyle><color>3300ffff</color></PolyStyle></Style>')
        estilos.append('<Style id="divisa"><LineStyle><color>ff00a5ff</color><width>4</width></LineStyle></Style>')
        estilo_ponto("vertice", "#ffffff")
        pastas = []
        for p in parcelas:
            ls = p["linhas"]
            coord = [f"{l['lon']:.8f},{l['lat']:.8f},0" for l in ls]
            itens = [f"<Placemark><name>{_e(p['nome'])}</name><description>{p['area'] / 10000:.4f} ha · {p['perimetro']:.2f} m</description>"
                     "<styleUrl>#parcela</styleUrl><Polygon><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode>"
                     f"<outerBoundaryIs><LinearRing><coordinates>{' '.join(coord + coord[:1])}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>"]
            verts = []
            for i, l in enumerate(ls):
                det = [str(l.get("metodo") or ""), "" if l.get("sem_h") else f"h {float(l['h']):.2f} m"]
                verts.append(f"<Placemark><name>{_e(l.get('codigo') or i + 1)}</name><description>{_e(' · '.join(x for x in det if x))}</description>"
                             f"<styleUrl>#vertice</styleUrl><Point><coordinates>{coord[i]}</coordinates></Point></Placemark>")
            itens.append(f"<Folder><name>Vértices ({len(verts)})</name>{''.join(verts)}</Folder>")
            # divisas: os lados seguidos com o mesmo confrontante numa só linha (a começar onde o confrontante muda)
            n, chave = len(ls), lambda k: (ls[k % len(ls)].get("conf") or {}).get("id")
            ini = next((k for k in range(n) if chave(k) != chave(k - 1)), 0)
            divs, k = [], 0
            while k < n:
                m = k + 1
                while m < n and chave(ini + m) == chave(ini + k):
                    m += 1
                c = ls[(ini + k) % n].get("conf")
                if c:
                    txt = " ".join(coord[(ini + j) % n] for j in range(k, m + 1))
                    det = " · ".join(x for x in (c.get("cns") and f"CNS {c['cns']}", c.get("matricula") and f"Mat. {c['matricula']}") if x)
                    divs.append(f"<Placemark><name>{_e(c.get('descritivo'))}</name><description>{_e(det)}</description><styleUrl>#divisa</styleUrl>"
                                f"<LineString><tessellate>1</tessellate><coordinates>{txt}</coordinates></LineString></Placemark>")
                k = m
            if divs:
                itens.append(f"<Folder><name>Confrontantes</name>{''.join(divs)}</Folder>")
            pastas.append(f"<Folder><name>{_e(p['nome'])}</name>{''.join(itens)}</Folder>")
        partes.append("<Folder><name>Parcelas (SIGEF)</name>" + "".join(pastas) + "</Folder>")
        contagem["parcelas"] = len(parcelas)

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


def _camadas_desenho(d: dict) -> list[tuple]:
    """O desenho do obra.json em [(camada, cor, visível, [(tipo, pontos, texto)])]; tipo: "linha", "cheio" ou "texto"."""
    estilo = {c.get("nome"): c for c in d.get("camadas") or []}
    saida = {}

    def junta(camada, tipo, pts, texto="", cor=None):
        camada = camada or "0"
        c = estilo.get(camada) or {}
        cor = cor or c.get("cor") or "#e6e8ea"
        if tipo != "texto" and len(pts) < 2:
            return
        saida.setdefault((camada, cor), (camada, cor, c.get("visivel") is not False, []))[3].append((tipo, pts, texto))

    def linha(l, mover=lambda q: q):
        pts = [mover(q) for q in l.get("pts") or [] if len(q) >= 2]
        fechada = l.get("fechada") and len(pts) >= 3
        if fechada:
            pts.append(pts[0])
        junta(l.get("camada"), "cheio" if fechada and l.get("hatch") else "linha", pts)

    for l in d.get("linhas") or []:
        linha(l)
    for t in d.get("textos") or []:
        if str(t.get("texto") or "").strip() and len(t.get("pos") or []) >= 2:
            junta(t.get("camada"), "texto", [t["pos"]], " ".join(str(t["texto"]).split()))
    for i in d.get("insercoes") or []:                   # blocos: linhas relativas ao ponto base, rodadas e à escala
        b, pos = (d.get("blocos") or {}).get(i.get("bloco")), i.get("pos") or []
        if not b or len(pos) < 2:
            continue
        k, a = float(i.get("escala") or 1), math.radians(float(i.get("rot") or 0))
        c, s = k * math.cos(a), k * math.sin(a)
        for l in b.get("linhas") or []:
            linha(l, lambda q: (pos[0] + q[0] * c - q[1] * s, pos[1] + q[0] * s + q[1] * c))
    for p in d.get("parcelas") or []:
        pts = [q for q in p.get("pts") or [] if len(q) >= 2]
        if p.get("visivel") is False or len(pts) < 3:
            continue
        for anel in [pts] + [il for il in p.get("ilhas") or [] if len(il) >= 3]:
            junta("PARCELAS", "linha", anel + [anel[0]], str(p.get("nome") or ""), p.get("cor"))
        texto = " · ".join(str(x) for x in p.get("texto") or [] if str(x).strip())
        if texto:
            junta("PARCELAS", "texto", [p.get("pos") or pts[0]], texto, p.get("cor"))
    for c in d.get("cotasDxf") or []:
        camada, cor = d.get("cotasCamada") or "COTAS", c.get("cor") or "#4fc3f7"
        for l in c.get("linhas") or []:
            junta(camada, "linha", l, "", cor)
        for t in c.get("textos") or []:
            if str(t.get("texto") or "").strip():
                junta(camada, "texto", [t["pos"]], str(t["texto"]), cor)
    for r in d.get("_dxf") or []:                         # DXF de referência já lidos (ver _com_referencias)
        for l in r["linhas"]:
            linha({**l, "camada": f"{r['nome']} · {l.get('camada') or '0'}", "hatch": None})
        for t in r["textos"]:
            junta(f"{r['nome']} · {t.get('camada') or '0'}", "texto", [t["pos"]], " ".join(str(t.get("texto") or "").split()))
    return list(saida.values())


def _com_referencias(pid: str, desenho: dict) -> tuple[dict, list[str]]:
    """Junta ao desenho os DXF abertos como referência que estão à vista. Devolve também os nomes dos que não se leram."""
    import referencias

    lidos, falhas = [], []
    for r in desenho.get("referencias") or []:
        if r.get("tipo") != "dxf" or r.get("visivel") is False:
            continue
        nome = r.get("nome") or Path(str(r.get("caminho"))).name
        cod, d = referencias.ler({"projeto": pid, "caminho": r.get("caminho")})
        if cod != 200:
            falhas.append(nome)
            continue
        estilos = [{**c, "nome": f"{nome} · {c.get('nome') or '0'}", "visivel": True} for c in d["camadas"]]
        lidos.append({"nome": nome, "linhas": d["linhas"], "textos": d["textos"] if r.get("textos") is not False else [], "camadas": estilos})
    if not lidos:
        return desenho, falhas
    return {**desenho, "_dxf": lidos, "camadas": (desenho.get("camadas") or []) + [c for r in lidos for c in r["camadas"]]}, falhas


def parcelas_sigef(pid: str) -> tuple[dict, list[dict]]:
    """(imóvel, parcelas) do separador SIGEF, prontas para gerar(); sem parcelas válidas → ({}, [])."""
    import projeto_dados as PD
    import sigef_saidas

    if not (PD.pasta(pid) / "sigef.json").is_file():
        return {}, []
    try:
        imovel, parcelas, _ = sigef_saidas.preparar(pid)
    except ValueError:                       # ainda sem parcelas
        return {}, []
    return imovel, parcelas


def _gravar_kml(saida: Path, texto: str) -> tuple[int, dict] | None:
    """Grava; devolve o erro para mostrar na página, ou None se correu bem."""
    try:
        saida.parent.mkdir(parents=True, exist_ok=True)
        saida.write_text(texto, "utf-8")
    except PermissionError:
        return 409, {"erro": idioma.t("Não foi possível gravar {name}. Está aberto noutro programa?", name=saida.name)}
    except OSError as e:                     # a pasta das saídas noutro disco ou rede que não está ligado
        return 409, {"erro": idioma.t("Não foi possível gravar na pasta das saídas ({pasta}): {erro}", pasta=saida.parent, erro=e.strerror or e)}
    return None


def exportar_sigef(pedido: dict) -> tuple[int, dict]:
    """POST /api/sigef/kml {projeto, parcelas?}: só as parcelas do SIGEF, em <saídas>\\SIGEF."""
    import projeto_dados as PD
    import sigef_saidas

    pid = str(pedido.get("projeto") or "")
    if not PD.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    imovel, todas = parcelas_sigef(pid)
    pedidas = pedido.get("parcelas")
    ps = [p for p in todas if p.get("id") in pedidas] if pedidas else sigef_saidas.sem_situacao_atual(todas)
    if not ps:
        return 400, {"erro": idioma.t("Nenhuma parcela para exportar.")}
    base = imovel.get("denominacao") or imovel.get("matricula") or "imovel"
    texto, contagem = gerar(base, 4674, [], None, None, [], None, parcelas=ps)
    parte = "_" + "_".join(sigef_saidas._slug(p["nome"]) for p in ps)[:60] if pedidas and len(ps) < len(todas) else ""
    saida = PD.pasta_saidas(pid) / "SIGEF" / f"{sigef_saidas._slug(base)}{parte}.kml"
    return _gravar_kml(saida, texto) or (200, {"arquivo": str(saida), "contagem": contagem})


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
    import sigef_saidas
    parcelas = sigef_saidas.sem_situacao_atual(parcelas_sigef(pid)[1])
    desenho, falhas = _com_referencias(pid, sup.get("desenho") or {}) if opcoes.get("desenho", True) else ({}, [])
    try:
        texto, contagem = gerar(projeto.get("nome", pid), epsg, pontos, lista, membros, perfis, curvas,
                                opcoes.get("rotulos", True), sup.get("estradas", []) if opcoes.get("perfis", True) else [],
                                sup.get("rotundas", []) if opcoes.get("perfis", True) else [], parcelas, desenho)
    except RuntimeError as e:
        return 400, {"erro": str(e)}
    if not any(contagem.values()):           # antes gravava um KML vazio e dizia que tinha corrido bem
        return 400, {"erro": idioma.t("O projeto não tem pontos, desenho, perfis, estradas, curvas nem parcelas do SIGEF para exportar.")}
    pasta = PD.pasta_saidas(pid)
    saida = pasta / f"{pid}.kml"
    erro = _gravar_kml(saida, texto)
    if erro:
        return erro
    return 200, {"arquivo": saida.name, "pasta": str(pasta), "epsg": epsg, "contagem": contagem, "falhas": falhas}
