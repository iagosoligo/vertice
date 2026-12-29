"""
voos.py — separador Voos: organizar planos de voo por blocos (página voos.html, interface voos.js).

O cliente manda um KML com pontos ou linhas curtas ("pedidos"); desenha-se o eixo de cada voo sobre o
satélite e o Vértice mantém tudo arrumado numa pasta (pode ser na NAS), em ficheiros simples:

    <pasta do projeto>\\
        vertice_voos.json                      tudo o que o projeto tem (blocos, pedidos, voos)
        Autorizações por concelho.csv          todos os voos, por distrito e concelho
        _copias\\                               cópias de segurança do vertice_voos.json
        _pedidos do cliente\\                   os ficheiros importados, tal como vieram
        01 - Braga\\                            um bloco
            01 - Braga - conjunto.kml          os voos e os pedidos do bloco (Google Earth)
            01 - Braga - autorizações.csv
            01.01_PRFN - Braga - Braga - Aveleda a Ferreiros\\
                01.01_PRFN - ... .kml          só a linha do eixo (para o DJI FlightHub 2)
                01.01_PRFN - ... - coordenadas.csv

O vertice_voos.json é a única fonte; as pastas, os KML e os CSV são gerados a partir dele em cada
"Guardar". Não há base de dados: nada fica bloqueado na rede. Cada gravação leva a revisão com que o
projeto foi aberto; se entretanto alguém gravou, é recusada (em vez de escrever por cima).

Coordenadas sempre em WGS84 (longitude, latitude). Os limites administrativos (CAOP) e as zonas UAS
da ANAC estão em app\\voos_dados\\ (ver voos_preparar.py).
Pedidos: /api/voos/... (tratar_get, tratar_post no fim).
"""
import csv
import io
import json
import math
import os
import re
import shutil
import threading
import time
import uuid
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime
from pathlib import Path
from xml.sax.saxutils import escape

PASTA_APP = Path(__file__).resolve().parent
PASTA_DADOS = PASTA_APP / "voos_dados"
ARQ_CAOP = PASTA_DADOS / "caop.gpkg"
ARQ_ZONAS = PASTA_DADOS / "geozonas_anac.json"
ARQ_RECENTES = PASTA_APP / "voos_recentes.json"
NOME_PROJETO = "vertice_voos.json"
PASTA_COPIAS = "_copias"
PASTA_PEDIDOS = "_pedidos do cliente"
MAX_COPIAS = 30
PASSO_AMOSTRA = 5.0     # m; passo com que se percorre o eixo para saber em que freguesia está
TRAVA = threading.RLock()   # reentrante: gravar -> localizar -> zonas()
TRAVA_DIALOGO_VOOS = threading.Lock()

from voos_zonas import CORES_RESTRICAO, RAZOES, RESTRICOES  # noqa: E402,F401  (as zonas por país: voos_zonas.py)
import voos_zonas  # noqa: E402
import voos_limites  # noqa: E402
import idioma


def agora():
    return datetime.now().strftime("%Y-%m-%dT%H:%M:%S")


def ler_json(arquivo, padrao=None):
    try:
        return json.loads(Path(arquivo).read_text("utf-8"))
    except Exception:
        return padrao


def gravar_json_atomico(arquivo, dados):
    """Grava num temporário ao lado e troca: numa pasta de rede nunca fica um ficheiro a meio."""
    arquivo = Path(arquivo)
    tmp = arquivo.with_name(arquivo.name + ".tmp")
    tmp.write_text(json.dumps(dados, ensure_ascii=False, indent=1), "utf-8")
    os.replace(tmp, arquivo)


# ---------------------------------------------------------------- nomes
def limpar_nome(texto, maximo=120):
    """Nome válido para pasta/ficheiro no Windows (mantém acentos, que o Explorador aceita)."""
    t = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", str(texto or ""))
    t = re.sub(r"\s+", " ", t).strip().rstrip(". ")
    return t[:maximo].rstrip(". ") or "sem nome"


def nome_bloco(bloco):
    return limpar_nome(f"{int(bloco.get('numero') or 0):02d} - {bloco.get('nome') or 'Bloco'}")


def nome_voo(projeto, bloco, voo):
    """01.01_PRFN - Distrito - Concelho - descrição (as partes vazias saem)."""
    prefixo = f"{int(bloco.get('numero') or 0):02d}.{int(voo.get('numero') or 0):02d}"
    codigo = str(projeto.get("codigo") or "").strip()
    if codigo:
        prefixo += f"_{codigo}"
    partes = [prefixo] + [str(voo.get(k) or "").strip() for k in ("distrito", "concelho", "descricao")]
    return limpar_nome(" - ".join(p for p in partes if p), 150)


# ---------------------------------------------------------------- geometria
def distancia_m(a, b):
    """Distância geodésica aproximada (haversine) entre dois [lon, lat], em metros."""
    r = 6371008.8
    f1, f2 = math.radians(a[1]), math.radians(b[1])
    h = (math.sin((f2 - f1) / 2) ** 2
         + math.cos(f1) * math.cos(f2) * math.sin(math.radians(b[0] - a[0]) / 2) ** 2)
    return 2 * r * math.asin(min(1.0, math.sqrt(h)))


def comprimento_m(linha):
    return sum(distancia_m(linha[i], linha[i + 1]) for i in range(len(linha) - 1))


def gms(valor, positivo, negativo):
    """41.5194403 -> 41°31'09.99\"N"""
    letra = positivo if valor >= 0 else negativo
    v = abs(valor)
    g = int(v)
    m = int((v - g) * 60)
    s = (v - g - m / 60) * 3600
    if s >= 59.995:
        s, m = 0.0, m + 1
    if m >= 60:
        m, g = 0, g + 1
    return f"{g}°{m:02d}'{s:05.2f}\"{letra}"


def _osgeo():
    from osgeo import ogr, osr

    ogr.UseExceptions()
    return ogr, osr


def _transformacoes(epsg=3763):
    ogr, osr = _osgeo()
    wgs, tm = osr.SpatialReference(), osr.SpatialReference()
    wgs.ImportFromEPSG(4326)
    tm.ImportFromEPSG(int(epsg))
    for s in (wgs, tm):
        s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return osr.CoordinateTransformation(wgs, tm), osr.CoordinateTransformation(tm, wgs)


def linha_valida(linha):
    try:
        pts = [[round(float(p[0]), 7), round(float(p[1]), 7)] for p in (linha or [])]
    except (TypeError, ValueError, IndexError):
        return []
    return [p for p in pts if -180 <= p[0] <= 180 and -90 <= p[1] <= 90]


# ---------------------------------------------------------------- CAOP (e os limites dos outros países: voos_limites.py)
def _arq_limites_voos(pais="PT"):
    """GeoPackage dos limites do país: a CAOP em Portugal, a malha do IBGE no Brasil; None sem limites."""
    pais = voos_zonas.pais_valido(pais)
    return ARQ_CAOP if pais == "PT" else voos_limites.arquivo(pais)


def _limites_do_voo(pais):
    """(fonte, camada, chave(f)) da camada mais fina dos limites do país, para localizar; None se não houver.
    chave(f) dá {distrito, concelho, freguesia} (no Brasil: UF, município e freguesia vazia)."""
    arq = _arq_limites_voos(pais)
    if arq is None or not arq.is_file():
        return None
    ogr, _ = _osgeo()
    fonte = ogr.Open(str(arq))
    if voos_limites.tem_freguesias(voos_zonas.pais_valido(pais)):
        return fonte, fonte.GetLayerByName("freguesias"), lambda f: {"distrito": f["distrito"], "concelho": f["municipio"], "freguesia": f["nome"]}
    return fonte, fonte.GetLayerByName("municipios"), lambda f: {"distrito": f["distrito"], "concelho": f["nome"], "freguesia": ""}


def estado_limites_voos(pais="PT"):
    """Estado dos limites do país (em Portugal, o da CAOP, como sempre)."""
    pais = voos_zonas.pais_valido(pais)
    if pais == "PT":
        return {**estado_caop(), **{k: v for k, v in voos_limites.estado("PT").items() if k not in ("existe", "edicao", "erro")}}
    return voos_limites.estado(pais)


def estado_caop():
    if not ARQ_CAOP.is_file():
        return {"existe": False}
    try:
        ogr, _ = _osgeo()
        d = ogr.Open(str(ARQ_CAOP))
        return {"existe": True, "edicao": d.GetMetadataItem("edicao") or "CAOP"}
    except Exception as e:
        return {"existe": False, "erro": str(e)}


def _aneis(geom, casas=6):
    """Todos os anéis (exteriores e buracos) de um polígono ou multipolígono, como listas [lon, lat]."""
    saida = []
    for i in range(geom.GetGeometryCount()):
        g = geom.GetGeometryRef(i)
        if g.GetGeometryCount():
            saida.extend(_aneis(g, casas))
        else:
            saida.append([[round(x, casas), round(y, casas)] for x, y, *_ in g.GetPoints()])
    return saida


def ler_caop(q):
    """Limites que tocam a caixa pedida. nivel: distritos, municipios ou freguesias."""
    nivel = q.get("nivel") if q.get("nivel") in ("distritos", "municipios", "freguesias") else "municipios"
    try:
        o, s, e, n = [float(v) for v in str(q.get("bbox", "")).split(",")]
    except ValueError:
        return 400, {"erro": idioma.t("Caixa inválida.")}
    arq = _arq_limites_voos(q.get("pais") or "PT")
    if arq is None or not arq.is_file():
        return 200, {"feicoes": [], "falta": True}
    ogr, _ = _osgeo()
    fonte = ogr.Open(str(arq))   # manter a referência: sem ela a camada deixa de ser válida
    camada = fonte.GetLayerByName(nivel)
    if camada is None:                                # o Brasil não tem freguesias
        return 200, {"nivel": nivel, "feicoes": []}
    camada.SetSpatialFilterRect(o, s, e, n)
    if camada.GetFeatureCount() > 700:
        return 200, {"feicoes": [], "demasiados": True}
    feicoes = []
    for f in camada:
        item = {"codigo": f["codigo"], "nome": f["nome"], "rot": [round(f["rot_lon"], 6), round(f["rot_lat"], 6)],
                "aneis": _aneis(f.GetGeometryRef())}
        if nivel != "distritos":
            item["distrito"] = f["distrito"]
        if nivel == "freguesias":
            item["municipio"] = f["municipio"]
        feicoes.append(item)
    return 200, {"nivel": nivel, "feicoes": feicoes}


# ---------------------------------------------------------------- zonas UAS (por país: voos_zonas.py)
def zonas(pais="PT", caixa=None):
    """As zonas do país (todas, ou as que cruzam a caixa (oeste, sul, este, norte))."""
    return voos_zonas.zonas(pais, caixa)


def estado_zonas(pais="PT"):
    return voos_zonas.estado(pais)


def instalar_zonas(bruto, pais="PT"):
    return voos_zonas.instalar(pais, bruto)


def atualizar_zonas(pais="PT"):
    return voos_zonas.atualizar(pais)


def pais_voos(projeto):
    return voos_zonas.pais_valido((projeto or {}).get("pais"))


# ---------------------------------------------------------------- onde passa um voo
def sistema_local_voos(linha, pais="PT"):
    """(epsg, nome) do sistema métrico da localização: PT-TM06 em Portugal (como sempre); UTM do fuso fora."""
    if voos_zonas.pais_valido(pais) == "PT" or not linha:
        return 3763, "PT-TM06"
    lon = sum(p[0] for p in linha) / len(linha)
    lat = sum(p[1] for p in linha) / len(linha)
    epsg = epsg_auto_voos(lon, lat)
    return epsg, f"UTM {epsg % 100}{'N' if epsg < 32700 else 'S'}"


def localizar(linha, meia_largura=50.0, tipo="corredor", pais="PT"):
    """Para o eixo de um voo: comprimento, freguesias e concelhos por onde passa (por ordem), concelhos
    em que o corredor ainda toca, zonas UAS atravessadas e os vértices em PT-TM06. Numa área (tipo="area"):
    a área em cada concelho e freguesia (localizar_area_voos)."""
    if tipo == "area":
        return localizar_area_voos(linha, meia_largura, pais)
    linha = linha_valida(linha)
    pais = voos_zonas.pais_valido(pais)
    epsg, nome_sis = sistema_local_voos(linha, pais)
    r = {"comprimento_m": round(comprimento_m(linha), 1) if len(linha) > 1 else 0.0, "trocos": [],
         "concelhos": [], "concelhos_corredor": [], "zonas": [], "tm06": [], "inicio": None, "fim": None,
         "pais": pais, "sistema": nome_sis}
    if len(linha) < 2:
        return r
    ogr, _ = _osgeo()
    para_tm, _para_wgs = _transformacoes(epsg)
    eixo = ogr.Geometry(ogr.wkbLineString)
    for lon, lat in linha:
        eixo.AddPoint_2D(lon, lat)
    eixo_tm = eixo.Clone()
    eixo_tm.Transform(para_tm)
    r["tm06"] = [[round(x, 2), round(y, 2)] for x, y, *_ in eixo_tm.GetPoints()]
    total = eixo_tm.Length()
    corredor = eixo_tm.Buffer(max(float(meia_largura or 0), 0.5), 8)

    # --- freguesias (CAOP, em Portugal) ou municípios (IBGE, no Brasil)
    lim = _limites_do_voo(pais)
    if lim:
        fonte, camada, chave_de = lim   # manter a referência à fonte enquanto se usa a camada
        o, e, s, n = eixo.GetEnvelope()
        folga = (float(meia_largura or 0) + 20) / 111000.0
        camada.SetSpatialFilterRect(o - folga * 1.5, s - folga, e + folga * 1.5, n + folga)
        candidatas = []
        for f in camada:
            g = f.GetGeometryRef().Clone()
            g.Transform(para_tm)
            candidatas.append((chave_de(f), g))
        passo = min(PASSO_AMOSTRA, total / 2) if total > 0 else PASSO_AMOSTRA
        n_am = max(2, int(math.ceil(total / passo)) + 1)
        ultimo, trocos = None, []
        for k in range(n_am):
            d = min(total, k * total / (n_am - 1))
            p = eixo_tm.Value(d)
            onde = ultimo if ultimo is not None and candidatas[ultimo][1].Contains(p) else None
            if onde is None:
                onde = next((i for i, (_, g) in enumerate(candidatas) if g.Contains(p)), None)
            ultimo = onde
            chave = candidatas[onde][0] if onde is not None else None
            if trocos and trocos[-1]["chave"] is chave:
                trocos[-1]["ate_m"] = d
            else:
                if trocos:
                    trocos[-1]["ate_m"] = d
                trocos.append({"chave": chave, "de_m": d, "ate_m": d})
        for t in trocos:
            if t["chave"] is None:
                continue
            r["trocos"].append({**t["chave"], "de_m": round(t["de_m"]), "ate_m": round(t["ate_m"])})
        for t in r["trocos"]:
            c = next((c for c in r["concelhos"] if (c["distrito"], c["concelho"]) == (t["distrito"], t["concelho"])), None)
            if c is None:
                c = {"distrito": t["distrito"], "concelho": t["concelho"], "metros": 0, "freguesias": []}
                r["concelhos"].append(c)
            c["metros"] += t["ate_m"] - t["de_m"]
            if t["freguesia"] and t["freguesia"] not in c["freguesias"]:
                c["freguesias"].append(t["freguesia"])
        if r["trocos"]:
            r["inicio"] = {k: r["trocos"][0][k] for k in ("distrito", "concelho", "freguesia")}
            r["fim"] = {k: r["trocos"][-1][k] for k in ("distrito", "concelho", "freguesia")}
        no_eixo = {(c["distrito"], c["concelho"]) for c in r["concelhos"]}
        vistos = set()
        for chave, g in candidatas:
            par = (chave["distrito"], chave["concelho"])
            if par not in no_eixo and par not in vistos and g.Intersects(corredor):
                vistos.add(par)
                r["concelhos_corredor"].append({"distrito": par[0], "concelho": par[1]})

    # --- zonas UAS
    o, e, s, n = eixo.GetEnvelope()
    folga = (float(meia_largura or 0) + 20) / 111000.0
    r["zonas"] = _zonas_tocadas_voos((o, e, s, n), folga, corredor, para_tm, pais)
    return r


def _zonas_tocadas_voos(caixa, folga, alvo_tm, para_tm, pais="PT"):
    """Zonas UAS que tocam no alvo (geometria no sistema métrico local); caixa = (oeste, este, sul, norte) em WGS84."""
    ogr, _ = _osgeo()
    o, e, s, n = caixa
    out = []
    for z in zonas(pais, (o - folga * 1.5, s - folga, e + folga * 1.5, n + folga)):
        c = z["caixa"]
        if c[2] < o - folga * 1.5 or c[0] > e + folga * 1.5 or c[3] < s - folga or c[1] > n + folga:
            continue
        pol = ogr.Geometry(ogr.wkbPolygon)
        for anel in z["aneis"]:
            a = ogr.Geometry(ogr.wkbLinearRing)
            for lon, lat in anel:
                a.AddPoint_2D(lon, lat)
            a.CloseRings()
            pol.AddGeometry(a)
        pol.Transform(para_tm)
        try:
            toca = pol.Intersects(alvo_tm)
        except Exception:
            toca = pol.Buffer(0).Intersects(alvo_tm)
        if toca:
            out.append({k: z.get(k) for k in ("id", "codigo", "nome", "restricao", "restricao_txt", "cor", "razao",
                                              "inferior", "superior", "ref_inf", "ref_sup", "uom", "inferior_m",
                                              "aproximada", "nota")})
    return out


def localizar_area_voos(anel, meia_largura=50.0, pais="PT"):
    """Para um voo em área: área e perímetro, a área em cada concelho (e as freguesias), os concelhos em que só a
    margem toca, as zonas UAS (polígono + margem) e os vértices em PT-TM06."""
    anel = linha_valida(anel)
    if len(anel) > 1 and anel[0] == anel[-1]:
        anel = anel[:-1]
    pais = voos_zonas.pais_valido(pais)
    epsg, nome_sis = sistema_local_voos(anel, pais)
    r = {"tipo": "area", "comprimento_m": 0.0, "area_m2": 0.0, "perimetro_m": 0.0, "trocos": [], "concelhos": [],
         "concelhos_corredor": [], "zonas": [], "tm06": [], "inicio": None, "fim": None, "pais": pais, "sistema": nome_sis}
    if len(anel) < 3:
        return r
    ogr, _ = _osgeo()
    para_tm, _para_wgs = _transformacoes(epsg)
    tm = [list(para_tm.TransformPoint(lon, lat)[:2]) for lon, lat in anel]
    r["tm06"] = [[round(x, 2), round(y, 2)] for x, y in tm]
    r["perimetro_m"] = round(sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(tm, tm[1:] + tm[:1])), 1)
    a = ogr.Geometry(ogr.wkbLinearRing)
    for x, y in tm + tm[:1]:
        a.AddPoint_2D(x, y)
    pol = ogr.Geometry(ogr.wkbPolygon)
    pol.AddGeometry(a)
    if not pol.IsValid():
        pol = pol.Buffer(0)
    area = pol.GetArea() if pol is not None and not pol.IsEmpty() else 0.0
    if area < max(1.0, r["perimetro_m"] * 0.5):      # degenerada (vértices quase alinhados): largura média < 1 m
        return r
    r["area_m2"] = round(area, 1)
    margem = pol.Buffer(max(float(meia_largura or 0), 0.5), 8)
    lons, lats = [p[0] for p in anel], [p[1] for p in anel]
    o, e, s, n = min(lons), max(lons), min(lats), max(lats)
    folga = (float(meia_largura or 0) + 20) / 111000.0
    lim = _limites_do_voo(pais)
    if lim:
        fonte, camada, chave_de = lim   # manter a referência à fonte enquanto se usa a camada
        camada.SetSpatialFilterRect(o - folga * 1.5, s - folga, e + folga * 1.5, n + folga)
        por_concelho, so_margem = {}, []
        for f in camada:
            g = f.GetGeometryRef().Clone()
            g.Transform(para_tm)
            ch = chave_de(f)
            par = (ch["distrito"], ch["concelho"])
            try:
                dentro = g.Intersection(pol).GetArea()
            except Exception:
                dentro = g.Buffer(0).Intersection(pol).GetArea()
            if dentro > 0.5:
                c = por_concelho.setdefault(par, {"distrito": par[0], "concelho": par[1], "area_m2": 0.0, "metros": 0, "freguesias": []})
                c["area_m2"] += dentro
                if ch["freguesia"]:
                    c["freguesias"].append((dentro, ch["freguesia"]))
            elif g.Intersects(margem):
                so_margem.append(par)
        for c in por_concelho.values():
            c["freguesias"] = [nome for _, nome in sorted(c["freguesias"], reverse=True)]
            c["area_m2"] = round(c["area_m2"], 1)
        r["concelhos"] = sorted(por_concelho.values(), key=lambda c: -c["area_m2"])
        vistos = set(por_concelho)
        for par in so_margem:
            if par not in vistos:
                vistos.add(par)
                r["concelhos_corredor"].append({"distrito": par[0], "concelho": par[1]})
    r["zonas"] = _zonas_tocadas_voos((o, e, s, n), folga, margem, para_tm, pais)
    return r


# ---------------------------------------------------------------- importar (KML, KMZ, SHP, GeoJSON, GPKG)
def _local(tag):
    return tag.rsplit("}", 1)[-1]


def _coords_kml(texto):
    pts = []
    for bloco in (texto or "").split():
        partes = bloco.split(",")
        try:
            pts.append([round(float(partes[0]), 7), round(float(partes[1]), 7)])
        except (ValueError, IndexError):
            continue
    return pts


def _ler_kml(raiz):
    feicoes, pastas = [], []

    def andar(no, pasta):
        for filho in no:
            nome_tag = _local(filho.tag)
            if nome_tag in ("Folder", "Document"):
                nome = next((c.text for c in filho if _local(c.tag) == "name" and c.text), None)
                if nome and nome_tag == "Folder":
                    pastas.append(nome.strip())
                andar(filho, (nome or pasta or "").strip())
            elif nome_tag == "Placemark":
                nome = next((c.text for c in filho if _local(c.tag) == "name" and c.text), "") or ""
                if not nome.strip():
                    fid = next((c.text for c in filho.iter() if _local(c.tag) == "SimpleData"
                                and c.get("name", "").lower() in ("fid", "id", "name", "nome") and c.text), None)
                    nome = f"{pasta} {fid}".strip() if fid else ""
                furos = {id(r) for b in filho.iter() if _local(b.tag) == "innerBoundaryIs"
                         for r in b.iter() if _local(r.tag) == "LinearRing"}
                for g in filho.iter():
                    tipo = _local(g.tag)
                    if tipo not in ("Point", "LineString", "LinearRing"):
                        continue
                    texto = next((c.text for c in g if _local(c.tag) == "coordinates"), "")
                    pts = _coords_kml(texto)
                    if tipo == "Point" and pts:
                        feicoes.append({"nome": nome.strip(), "tipo": "ponto", "coords": pts[:1], "pasta": pasta})
                    elif tipo != "Point" and len(pts) >= 2:
                        f = {"nome": nome.strip(), "tipo": "linha", "coords": pts, "pasta": pasta}
                        if tipo == "LinearRing":                 # para os voos em área (os pedidos não as usam)
                            f["fechada"] = True
                            f["furo"] = id(g) in furos
                        feicoes.append(f)
            else:
                andar(filho, pasta)

    andar(raiz, "")
    return feicoes, pastas


def _ler_ogr(caminho):
    ogr, osr = _osgeo()
    fonte = ogr.Open(str(caminho))
    if fonte is None:
        raise ValueError(idioma.t("Formato não reconhecido."))
    wgs = osr.SpatialReference()
    wgs.ImportFromEPSG(4326)
    wgs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    feicoes, pastas = [], []

    def partes(g, nome, pasta, anel=None):
        if g is None:
            return
        tipo_g = ogr.GT_Flatten(g.GetGeometryType())
        if g.GetGeometryCount() and tipo_g not in (ogr.wkbLineString, ogr.wkbLinearRing):
            poligono = tipo_g == ogr.wkbPolygon
            for i in range(g.GetGeometryCount()):
                partes(g.GetGeometryRef(i), nome, pasta, (i > 0) if poligono else None)
            return
        pts = [[round(x, 7), round(y, 7)] for x, y, *_ in g.GetPoints() or []]
        if tipo_g == ogr.wkbPoint and pts:
            feicoes.append({"nome": nome, "tipo": "ponto", "coords": pts[:1], "pasta": pasta})
        elif len(pts) >= 2:
            f = {"nome": nome, "tipo": "linha", "coords": pts, "pasta": pasta}
            if anel is not None:                                 # anel de um polígono (para os voos em área)
                f["fechada"] = True
                f["furo"] = anel
            feicoes.append(f)

    for camada in fonte:
        pastas.append(camada.GetName())
        srs = camada.GetSpatialRef()
        tr = None
        if srs is not None:
            srs = srs.Clone()
            srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
            tr = osr.CoordinateTransformation(srs, wgs)
        campos = [camada.GetLayerDefn().GetFieldDefn(i).GetName() for i in range(camada.GetLayerDefn().GetFieldCount())]
        campo_nome = next((c for c in campos if c.lower() in ("name", "nome", "designacao", "id", "fid")), None)
        for f in camada:
            g = f.GetGeometryRef()
            if g is None:
                continue
            g = g.Clone()
            if tr is not None:
                g.Transform(tr)
            nome = str(f[campo_nome]) if campo_nome and f[campo_nome] is not None else f"{camada.GetName()} {f.GetFID()}"
            partes(g, nome, camada.GetName())
    return feicoes, pastas


def ler_ficheiro_geo(caminho):
    """Pontos e linhas de um ficheiro, em WGS84. Devolve (feições, nomes de pastas/camadas)."""
    caminho = Path(caminho)
    ext = caminho.suffix.lower()
    if ext == ".kmz":
        with zipfile.ZipFile(caminho) as z:
            nomes = [n for n in z.namelist() if n.lower().endswith(".kml")]
            if not nomes:
                raise ValueError(idioma.t("O KMZ não tem nenhum KML lá dentro."))
            nome = next((n for n in nomes if n.lower() == "doc.kml"), nomes[0])
            raiz = ET.fromstring(z.read(nome))
        return _ler_kml(raiz)
    if ext == ".kml":
        return _ler_kml(ET.fromstring(caminho.read_bytes()))
    return _ler_ogr(caminho)


def escolher_ficheiro(titulo, tipos, inicial=None):
    """Janela do Windows para escolher um ficheiro. Devolve (caminho, erro)."""
    if not TRAVA_DIALOGO_VOOS.acquire(blocking=False):
        return None, idioma.t("A janela de escolha já está aberta (veja a barra de tarefas).")
    try:
        import tkinter as tk
        from tkinter import filedialog

        raiz = tk.Tk()
        raiz.withdraw()
        raiz.attributes("-topmost", True)
        caminho = filedialog.askopenfilename(parent=raiz, title=titulo, filetypes=tipos,
                                             initialdir=inicial if inicial and Path(inicial).is_dir() else None)
        raiz.destroy()
    finally:
        TRAVA_DIALOGO_VOOS.release()
    return (caminho or None), None


def importar_pedidos(pedido):
    pasta = Path(str(pedido.get("pasta") or ""))
    if not (pasta / NOME_PROJETO).is_file():
        return 404, {"erro": idioma.t("Projeto de voos não encontrado.")}
    caminho = pedido.get("ficheiro")
    if not caminho:
        caminho, erro = escolher_ficheiro(
            idioma.t("Ficheiro com os pedidos do cliente"),
            [("KML, KMZ, SHP, GeoJSON, GeoPackage", "*.kml *.kmz *.shp *.geojson *.json *.gpkg"), (idioma.t("Todos"), "*.*")])
        if erro:
            return 409, {"erro": erro}
        if not caminho:
            return 200, {"cancelado": True}
    caminho = Path(caminho)
    if not caminho.is_file():
        return 404, {"erro": idioma.t("Ficheiro não encontrado.")}
    try:
        feicoes, pastas = ler_ficheiro_geo(caminho)
    except Exception as e:
        return 400, {"erro": idioma.t("Não consegui ler {name}: {erro}", name=caminho.name, erro=e)}
    if not feicoes:
        return 400, {"erro": idioma.t("{name} não tem pontos nem linhas.", name=caminho.name)}
    feicoes = [{k: v for k, v in f.items() if k not in ("fechada", "furo")} for f in feicoes]
    for k, f in enumerate(feicoes, 1):
        if not f["nome"]:
            f["nome"] = f"{f.get('pasta') or 'Pedido'} {k}".strip()
    # guarda o original tal como veio
    try:
        destino = pasta / PASTA_PEDIDOS
        destino.mkdir(exist_ok=True)
        if caminho.resolve().parent != destino.resolve():
            shutil.copy2(caminho, destino / caminho.name)
    except OSError:
        pass
    sugestao = next((p for p in pastas if re.fullmatch(r"[A-Za-z0-9_-]{2,12}", p or "")), "")
    return 200, {"ficheiro": caminho.name, "feicoes": feicoes, "sugestao_codigo": sugestao}


# ---------------------------------------------------------------- voos a partir de formas (ficheiro ou CAD)
TIPOS_FORMAS_VOOS = [("KML, KMZ, SHP, GeoJSON, GeoPackage, DXF", "*.kml *.kmz *.shp *.geojson *.json *.gpkg *.dxf"),
                     ("Todos", "*.*")]


def _formas_de_feicoes_voos(feicoes, nome_base="Forma"):
    """Feições [{nome, tipo, coords, fechada?, furo?}] -> formas para voos: fechadas = áreas (sem o ponto de fecho),
    abertas = corredores; os pontos e os furos dos polígonos ficam de fora."""
    formas = []
    for k, f in enumerate(feicoes, 1):
        pts = f.get("coords") or []
        if f.get("tipo") == "ponto" or f.get("furo") or len(pts) < 2:
            continue
        nome = str(f.get("nome") or "").strip() or f"{nome_base} {k}"
        fechada = bool(f.get("fechada")) or (len(pts) >= 4 and pts[0] == pts[-1])
        if fechada:
            anel = pts[:-1] if pts[0] == pts[-1] else pts
            if len(anel) >= 3:
                formas.append({"nome": nome, "tipo": "area", "linha": anel})
        else:
            formas.append({"nome": nome, "tipo": "corredor", "linha": pts})
    return formas


def _para_wgs84_voos(epsg, pts):
    import voo_plano
    ct = voo_plano._transformador(epsg, 4326)
    return [[round(q[0], 7), round(q[1], 7)] for q in (ct.TransformPoint(float(x), float(y)) for x, y in pts)]


def _ler_dxf_voos(caminho, epsg):
    """Polilinhas e linhas de um DXF (no sistema epsg), em WGS84."""
    import ezdxf
    feicoes = []
    for k, e in enumerate(ezdxf.readfile(str(caminho)).modelspace(), 1):
        t = e.dxftype()
        if t == "LWPOLYLINE":
            pts, fechada = [(p[0], p[1]) for p in e.get_points("xy")], bool(e.closed)
        elif t == "POLYLINE" and not (e.is_poly_face_mesh or e.is_polygon_mesh):
            pts, fechada = [(v.dxf.location.x, v.dxf.location.y) for v in e.vertices], bool(e.is_closed)
        elif t == "LINE":
            pts, fechada = [(e.dxf.start.x, e.dxf.start.y), (e.dxf.end.x, e.dxf.end.y)], False
        else:
            continue
        if len(pts) >= 2:
            feicoes.append({"nome": f"{e.dxf.layer} {k}", "tipo": "linha", "coords": _para_wgs84_voos(epsg, pts), "fechada": fechada})
    return feicoes


def formas_de_ficheiro_voos(caminho, projeto):
    """(código, {ficheiro, formas}) de um KML, KMZ, SHP, GeoJSON, GPKG ou DXF (este no sistema do projeto de voos)."""
    import projeto_dados
    caminho = Path(caminho)
    if not caminho.is_file():
        return 404, {"erro": idioma.t("Ficheiro não encontrado.")}
    try:
        if caminho.suffix.lower() == ".dxf":
            pid = str(((projeto or {}).get("ligacao") or {}).get("projeto") or "")
            if not (pid and projeto_dados.existe(pid)) and not _sistema_voos((projeto or {}).get("sistema")):
                return 409, {"erro": idioma.t("Escolha primeiro o sistema do DXF nas definições do projeto "
                                              "(Plano de voo: sistema e relevo).")}
            epsg, _, _ = sistema_do_projeto_voos(projeto)
            feicoes = _ler_dxf_voos(caminho, epsg)
        else:
            feicoes, _ = ler_ficheiro_geo(caminho)
    except Exception as e:
        return 400, {"erro": idioma.t("Não consegui ler {name}: {erro}", name=caminho.name, erro=e)}
    formas = _formas_de_feicoes_voos(feicoes, caminho.stem)
    if not formas:
        return 400, {"erro": idioma.t("{name} não tem linhas nem polígonos.", name=caminho.name)}
    return 200, {"ficheiro": caminho.name, "formas": formas}


def formas_do_cad_voos(projeto):
    """(código, {formas}) das linhas do CAD do projeto do Vértice ligado, em WGS84."""
    import projeto_dados
    import voo_plano
    pid = str(((projeto or {}).get("ligacao") or {}).get("projeto") or "")
    if not (pid and projeto_dados.existe(pid)):
        return 409, {"erro": idioma.t("Ligue primeiro um projeto do Vértice.")}
    epsg = voo_plano.epsg_projeto(pid)
    feicoes = [{"nome": f"{l['camada'] or 'CAD'} {k}", "tipo": "linha", "coords": _para_wgs84_voos(epsg, l["pts"]),
                "fechada": l["fechada"]} for k, l in enumerate(voo_plano.linhas_cad(pid), 1)]
    formas = _formas_de_feicoes_voos(feicoes, "CAD")
    if not formas:
        return 400, {"erro": idioma.t("O CAD do projeto ligado não tem linhas.")}
    return 200, {"ficheiro": idioma.t("CAD de {projeto}", projeto=pid), "formas": formas}


def formas_voos(pedido):
    """POST /api/voos/formas {fonte: "ficheiro" | "cad", projeto, ficheiro?}."""
    projeto = pedido.get("projeto") if isinstance(pedido.get("projeto"), dict) else {}
    if pedido.get("fonte") == "cad":
        return formas_do_cad_voos(projeto)
    caminho = pedido.get("ficheiro")
    if not caminho:
        caminho, erro = escolher_ficheiro(idioma.t("Ficheiro com as formas dos voos"),
                                          [TIPOS_FORMAS_VOOS[0], (idioma.t("Todos"), "*.*")])
        if erro:
            return 409, {"erro": erro}
        if not caminho:
            return 200, {"cancelado": True}
    return formas_de_ficheiro_voos(caminho, projeto)


# ---------------------------------------------------------------- projeto
def recentes():
    lista = ler_json(ARQ_RECENTES, [])
    return [r for r in lista if isinstance(r, dict) and r.get("pasta")] if isinstance(lista, list) else []


def lembrar(pasta, nome):
    pasta = str(Path(pasta))
    lista = [{"pasta": pasta, "nome": nome}] + [r for r in recentes() if r["pasta"].lower() != pasta.lower()]
    try:
        ARQ_RECENTES.write_text(json.dumps(lista[:12], ensure_ascii=False, indent=1), "utf-8")
    except OSError:
        pass


def esquecer(pasta):
    lista = [r for r in recentes() if r["pasta"].lower() != str(Path(pasta)).lower()]
    try:
        ARQ_RECENTES.write_text(json.dumps(lista, ensure_ascii=False, indent=1), "utf-8")
    except OSError:
        pass


def _ligacao_voos(lig):
    """Projeto do Vértice ligado (o plano usa o sistema e o relevo dele) ou None."""
    pid = str((lig or {}).get("projeto") or "").strip() if isinstance(lig, dict) else ""
    return {"projeto": pid} if pid else None


def _sistema_voos(epsg):
    """EPSG escolhido para os planos (None = automático pela localização)."""
    try:
        e = int(epsg)
    except (TypeError, ValueError):
        return None
    return e if 1024 <= e <= 999999 else None


def nome_parte_voos(projeto, bloco, voo, parte):
    """01.03.01_PRFN - Distrito - Concelho - descrição - Parte 01 (uma parte de um voo partido)."""
    pre = f"{int(bloco.get('numero') or 0):02d}.{int(voo.get('numero') or 0):02d}"
    pp = f"{int(parte.get('numero') or 0):02d}"
    return limpar_nome(f"{pre}.{pp}{nome_voo(projeto, bloco, voo)[len(pre):]} - Parte {pp}", 160)


def _partes_normalizadas_voos(d):
    """As partes de um voo partido (etapa 3); None se não houver nenhuma."""
    if not isinstance(d, dict):
        return None
    lista = []
    for q in d.get("lista") or []:
        if not isinstance(q, dict):
            continue
        tipo = "area" if q.get("tipo") == "area" else "corredor"
        linha = linha_valida(q.get("linha"))
        if tipo == "area" and len(linha) > 1 and linha[0] == linha[-1]:
            linha = linha[:-1]
        if len(linha) < (3 if tipo == "area" else 2):
            continue
        lista.append({"id": str(q.get("id") or uuid.uuid4().hex[:8]), "numero": max(1, min(int(q.get("numero") or 1), 99)),
                      "tipo": tipo, "linha": linha, "minutos": float(q.get("minutos") or 0),
                      "linhas_n": int(q.get("linhas_n") or 0), "estado": str(q.get("estado") or "planeado"),
                      "plano": _plano_normalizado_voos(q.get("plano")), "pasta": q.get("pasta") or ""})
    if not lista:
        return None
    return {"modo": "numero" if d.get("modo") == "numero" else "minutos", "valor": float(d.get("valor") or 0),
            "assinatura": str(d.get("assinatura") or ""), "lista": lista}


def _plano_normalizado_voos(pl):
    """O plano de voo de um voo (Planeador de Voos), com as coordenadas em WGS84; None se não tiver."""
    if not isinstance(pl, dict):
        return None
    import voo_plano

    par = {k: v for k, v in (pl.get("parametros") or {}).items() if k in voo_plano.PADROES}
    desc = linha_valida([pl["descolagem"]]) if pl.get("descolagem") else []
    gcps = []
    for g in pl.get("gcps") or []:
        try:
            lon, lat = float(g["lon"]), float(g["lat"])
            z = float(g["z"]) if g.get("z") not in (None, "") else None
        except (KeyError, TypeError, ValueError):
            continue
        gcps.append({"nome": str(g.get("nome") or "")[:20], "lon": round(lon, 7), "lat": round(lat, 7), "z": z,
                     "papel": "verificacao" if g.get("papel") == "verificacao" else "apoio"})
    return {"parametros": par, "descolagem": desc[0] if desc else None, "gcps": gcps,
            "exportado_em": pl.get("exportado_em") or None}


def normalizar(projeto):
    """Põe o projeto no formato certo (tipos, ids, coordenadas arredondadas)."""
    p = {"tipo": "vertice_voos", "versao": 2,
         "revisao": int(projeto.get("revisao") or 0),
         "nome": str(projeto.get("nome") or idioma.t("Planos de voo")).strip(),
         "codigo": limpar_nome(projeto.get("codigo") or "", 20) if str(projeto.get("codigo") or "").strip() else "",
         "meia_largura": max(0.0, min(float(projeto.get("meia_largura") or 50), 2000.0)),
         "max_m": max(0.0, float(projeto.get("max_m") or 0)),
         "criado_em": projeto.get("criado_em") or agora(),
         "atualizado_em": projeto.get("atualizado_em") or agora(),
         "ligacao": _ligacao_voos(projeto.get("ligacao")), "sistema": _sistema_voos(projeto.get("sistema")), "blocos": []}
    if voos_zonas.pais_valido(projeto.get("pais")) != "PT":            # Portugal não se grava (projetos antigos iguais)
        p["pais"] = voos_zonas.pais_valido(projeto.get("pais"))
    for b in projeto.get("blocos") or []:
        bloco = {"id": str(b.get("id") or uuid.uuid4().hex[:8]), "numero": int(b.get("numero") or 0),
                 "nome": str(b.get("nome") or "").strip(), "pasta": b.get("pasta") or "", "pedidos": [], "voos": []}
        for d in b.get("pedidos") or []:
            coords = linha_valida(d.get("coords"))
            if coords:
                bloco["pedidos"].append({"id": str(d.get("id") or uuid.uuid4().hex[:8]), "nome": str(d.get("nome") or ""),
                                         "origem": str(d.get("origem") or ""),
                                         "tipo": "ponto" if len(coords) == 1 else "linha", "coords": coords})
        for v in b.get("voos") or []:
            tipo_v = "area" if v.get("tipo") == "area" else "corredor"
            linha_v = linha_valida(v.get("linha"))
            if tipo_v == "area" and len(linha_v) > 1 and linha_v[0] == linha_v[-1]:
                linha_v = linha_v[:-1]                     # a área guarda o anel sem repetir o 1.º vértice
            bloco["voos"].append({
                "id": str(v.get("id") or uuid.uuid4().hex[:8]), "numero": int(v.get("numero") or 0),
                "distrito": str(v.get("distrito") or "").strip(), "concelho": str(v.get("concelho") or "").strip(),
                "descricao": str(v.get("descricao") or "").strip(), "estado": str(v.get("estado") or "planeado"),
                "notas": str(v.get("notas") or ""), "linha": linha_v, "pasta": v.get("pasta") or "", "tipo": tipo_v,
                "plano": _plano_normalizado_voos(v.get("plano"))})
            partes = _partes_normalizadas_voos(v.get("partes"))
            if partes:                                     # sem partes, o voo grava como antes
                bloco["voos"][-1]["partes"] = partes
        executadas = _executadas_normalizadas_voos(b.get("executadas"))
        if executadas:                                     # sem linhas executadas, o bloco grava como antes
            bloco["executadas"] = executadas
        p["blocos"].append(bloco)
    return p


def _executadas_normalizadas_voos(lista):
    """Linhas executadas de um bloco (o que já se voou, desenhado à mão): [{id, nome, data AAAA-MM-DD, linha}]."""
    out = []
    for e in lista or []:
        if not isinstance(e, dict):
            continue
        linha = linha_valida(e.get("linha"))
        if len(linha) < 2:
            continue
        data = str(e.get("data") or "")
        out.append({"id": str(e.get("id") or uuid.uuid4().hex[:8]), "nome": str(e.get("nome") or "").strip(),
                    "data": data if re.fullmatch(r"\d{4}-\d{2}-\d{2}", data) else "", "linha": linha})
    return out


def ler_projeto(pasta):
    pasta = Path(str(pasta or ""))
    arq = pasta / NOME_PROJETO
    if not str(pasta).strip() or not pasta.is_dir():
        return 404, {"erro": idioma.t("A pasta do projeto não existe ou não está acessível (a NAS está ligada?).")}
    if not arq.is_file():
        return 404, {"erro": idioma.t("Esta pasta não tem um projeto de voos ({NOME_PROJETO}).", NOME_PROJETO=NOME_PROJETO)}
    dados = ler_json(arq)
    if not isinstance(dados, dict) or dados.get("tipo") != "vertice_voos":
        return 400, {"erro": idioma.t("O {NOME_PROJETO} está ilegível. Há cópias de segurança em {PASTA_COPIAS}.", NOME_PROJETO=NOME_PROJETO, PASTA_COPIAS=PASTA_COPIAS)}
    projeto = normalizar(dados)
    lembrar(pasta, projeto["nome"])
    return 200, {"pasta": str(pasta), "projeto": projeto}


def criar_projeto(pedido):
    nome = str(pedido.get("nome") or "").strip()
    mae = Path(str(pedido.get("pasta_mae") or ""))
    if not nome:
        return 400, {"erro": idioma.t("Falta o nome do projeto.")}
    if not str(pedido.get("pasta_mae") or "").strip() or not mae.is_dir():
        return 400, {"erro": idioma.t("Escolha a pasta onde criar o projeto.")}
    pasta = mae / limpar_nome(nome)
    if (pasta / NOME_PROJETO).exists():
        return 409, {"erro": idioma.t("Já existe um projeto de voos em {pasta}.", pasta=pasta)}
    try:
        pasta.mkdir(parents=True, exist_ok=True)
        projeto = normalizar({"nome": nome, "codigo": pedido.get("codigo"), "revisao": 1})
        gravar_json_atomico(pasta / NOME_PROJETO, projeto)
    except OSError as e:
        return 500, {"erro": idioma.t("Não consegui criar a pasta do projeto: {erro}", erro=e)}
    lembrar(pasta, nome)
    return 200, {"pasta": str(pasta), "projeto": projeto}


# ---------------------------------------------------------------- exportação (KML e CSV)
ESTILOS_KML = ('<Style id="eixo"><LineStyle><color>ff00c2f2</color><width>3</width></LineStyle></Style>'
               '<Style id="area"><LineStyle><color>ff00c2f2</color><width>3</width></LineStyle>'
               '<PolyStyle><color>3300c2f2</color></PolyStyle></Style>'
               '<Style id="pedido"><LineStyle><color>ff0000ff</color><width>4</width></LineStyle>'
               '<IconStyle><color>ff0000ff</color><scale>0.9</scale></IconStyle></Style>')


def _coords_txt(linha):
    return " ".join(f"{lon:.7f},{lat:.7f},0" for lon, lat in linha)


def _geo_kml_voo(linha, tipo):
    if tipo == "area":
        anel = list(linha) + ([linha[0]] if linha and linha[0] != linha[-1] else [])
        return (f'<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>{_coords_txt(anel)}'
                '</coordinates></LinearRing></outerBoundaryIs></Polygon>')
    return f'<LineString><tessellate>1</tessellate><coordinates>{_coords_txt(linha)}</coordinates></LineString>'


def kml_voo(nome, linha, tipo="corredor"):
    """Só a linha do eixo (ou o polígono da área), o mais simples possível (é o que o FlightHub 2 importa)."""
    if tipo == "area":
        return ('<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>\n'
                f'<name>{escape(nome)}</name>\n{ESTILOS_KML}\n'
                f'<Placemark><name>{escape(nome)}</name><styleUrl>#area</styleUrl>{_geo_kml_voo(linha, tipo)}'
                '</Placemark>\n</Document>\n</kml>\n')
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>\n'
            f'<name>{escape(nome)}</name>\n{ESTILOS_KML}\n'
            f'<Placemark><name>{escape(nome)}</name><styleUrl>#eixo</styleUrl>'
            f'<LineString><tessellate>1</tessellate><coordinates>{_coords_txt(linha)}</coordinates></LineString>'
            '</Placemark>\n</Document>\n</kml>\n')


def kml_conjunto(titulo, voos, pedidos):
    """voos: [(nome, linha)] ou [(nome, linha, tipo)]; pedidos: [(nome, coords)]"""
    partes = ['<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>\n',
              f'<name>{escape(titulo)}</name>\n{ESTILOS_KML}\n<Folder><name>Voos</name>\n']
    for nome, linha, *tipo in voos:
        tipo = tipo[0] if tipo else "corredor"
        partes.append(f'<Placemark><name>{escape(nome)}</name><styleUrl>#{"area" if tipo == "area" else "eixo"}</styleUrl>'
                      f'{_geo_kml_voo(linha, tipo)}</Placemark>\n')
    partes.append('</Folder>\n<Folder><name>Pedidos do cliente</name>\n')
    for nome, coords in pedidos:
        geo = (f'<Point><coordinates>{_coords_txt(coords)}</coordinates></Point>' if len(coords) == 1 else
               f'<LineString><tessellate>1</tessellate><coordinates>{_coords_txt(coords)}</coordinates></LineString>')
        partes.append(f'<Placemark><name>{escape(nome)}</name><styleUrl>#pedido</styleUrl>{geo}</Placemark>\n')
    partes.append('</Folder>\n</Document>\n</kml>\n')
    return "".join(partes)


def _csv(linhas):
    saida = io.StringIO()
    csv.writer(saida, delimiter=";", lineterminator="\r\n").writerows(linhas)
    return "﻿" + saida.getvalue()      # BOM: o Excel abre com os acentos certos


def tabela_coordenadas(linha, tm06=None):
    """Uma fila por vértice: n.º, lat, lon (decimais e GMS), M e P (PT-TM06) e distância acumulada."""
    filas, acumulada = [], 0.0
    for k, (lon, lat) in enumerate(linha):
        if k:
            acumulada += distancia_m(linha[k - 1], linha[k])
        m, p = (tm06[k] if tm06 and k < len(tm06) else ("", ""))
        filas.append({"n": k + 1, "lat": lat, "lon": lon, "lat_gms": gms(lat, "N", "S"), "lon_gms": gms(lon, "E", "W"),
                      "m": m, "p": p, "dist": round(acumulada, 1)})
    return filas


def csv_coordenadas(nome, linha, tm06, sistema="PT-TM06"):
    m, p = ("M", "P") if sistema == "PT-TM06" else ("E", "N")
    filas = [["Voo", nome], [],
             ["Vértice", "Latitude", "Longitude", "Latitude (GMS)", "Longitude (GMS)", f"{m} ({sistema})", f"{p} ({sistema})",
              "Distância acumulada (m)"]]
    for f in tabela_coordenadas(linha, tm06):
        filas.append([f["n"], f"{f['lat']:.7f}", f"{f['lon']:.7f}", f["lat_gms"], f["lon_gms"],
                      f"{f['m']:.2f}" if f["m"] != "" else "", f"{f['p']:.2f}" if f["p"] != "" else "", f"{f['dist']:.1f}"])
    return _csv(filas)


ESTADOS_TXT = {"por_planear": "Por planear", "planeado": "Planeado", "autorizacao_pedida": "Autorização pedida",
               "autorizado": "Autorizado", "voado": "Voado"}
CABECALHO_AUT = ["Distrito", "Concelho", "Voo", "Comprimento do voo (m)", "Extensão no concelho (m)", "Freguesias",
                 "Só o corredor toca", "Zonas UAS no corredor", "Estado"]


COLUNA_AREA_AUT = "Área no concelho (ha)"    # só quando há voos em área


def filas_autorizacoes(nome, voo, loc):
    """Uma fila por concelho, com a coluna da área no fim (tira-se quando não há áreas: _csv_autorizacoes_voos)."""
    zonas_txt = "; ".join(f"{z['nome']} ({z['restricao_txt']})" for z in loc["zonas"] if z["restricao"] != "NO_RESTRICTION")
    estado = ESTADOS_TXT.get(voo.get("estado"), voo.get("estado") or "")
    if loc.get("tipo") == "area":
        filas = [[c["distrito"], c["concelho"], nome, "", "", ", ".join(c["freguesias"]), "", zonas_txt, estado,
                  f"{c['area_m2'] / 1e4:.2f}".replace(".", ",")] for c in loc["concelhos"]]
        filas += [[c["distrito"], c["concelho"], nome, "", "", "", "sim", zonas_txt, estado, "0"] for c in loc["concelhos_corredor"]]
        return filas
    filas = [[c["distrito"], c["concelho"], nome, f"{loc['comprimento_m']:.0f}", f"{c['metros']:.0f}",
              ", ".join(c["freguesias"]), "", zonas_txt, estado, ""] for c in loc["concelhos"]]
    filas += [[c["distrito"], c["concelho"], nome, f"{loc['comprimento_m']:.0f}", "0", "", "sim", zonas_txt, estado, ""]
              for c in loc["concelhos_corredor"]]
    return filas


def _csv_autorizacoes_voos(filas, com_area):
    """O CSV das autorizações; a coluna da área só entra se houver voos em área (os outros ficam como sempre)."""
    if com_area:
        return _csv([CABECALHO_AUT + [COLUNA_AREA_AUT]] + filas)
    return _csv([CABECALHO_AUT] + [f[:len(CABECALHO_AUT)] for f in filas])


def voo_tem_geometria(voo):
    """Um corredor precisa de 2 vértices; uma área de 3."""
    return len(voo.get("linha") or []) >= (3 if voo.get("tipo") == "area" else 2)


def caminho_longo_voos(p):
    r"""No Windows, um caminho com mais de ~240 caracteres leva o prefixo \\?\ (ou \\?\UNC\ na rede): assim
    grava-se mesmo com a opção dos caminhos longos desligada (os nomes dos voos são compridos)."""
    p = Path(p)
    s = str(p)
    if os.name != "nt" or len(s) < 240 or s.startswith("\\\\?\\"):
        return p
    s = os.path.abspath(s)
    if s.startswith("\\\\"):
        return Path("\\\\?\\UNC\\" + s[2:])
    return Path("\\\\?\\" + s)


def _escrever(arquivo, texto):
    """Só escreve se mudou (na NAS poupa tempo e não mexe nas datas à toa)."""
    arquivo = caminho_longo_voos(arquivo)
    dados = texto.encode("utf-8")
    try:
        if arquivo.is_file() and arquivo.read_bytes() == dados:
            return
    except OSError:
        pass
    arquivo.write_bytes(dados)


def _apagar_gerados(pasta, nomes):
    for n in nomes:
        try:
            caminho_longo_voos(pasta / n).unlink()
        except OSError:
            pass


def _tirar_pasta(pasta, avisos):
    """Apaga a pasta se estiver vazia; se tiver ficheiros do utilizador, fica e avisa."""
    pasta = caminho_longo_voos(pasta)
    try:
        if pasta.is_dir():
            if any(pasta.iterdir()):
                avisos.append(idioma.t("A pasta \"{nome}\" tem ficheiros e não foi apagada.", nome=pasta.name))
            else:
                pasta.rmdir()
    except OSError:
        pass


def _mudar_pasta(mae, antigo, novo, avisos):
    """Garante que existe mae\\novo; se havia mae\\antigo com outro nome, muda-lhe o nome."""
    destino = caminho_longo_voos(mae / novo)
    if antigo and antigo != novo and caminho_longo_voos(mae / antigo).is_dir():
        if destino.exists():
            avisos.append(idioma.t("Já existia uma pasta \"{novo}\"; a antiga \"{antigo}\" ficou como estava.", novo=novo, antigo=antigo))
        else:
            try:
                os.rename(caminho_longo_voos(mae / antigo), destino)
            except OSError as e:
                avisos.append(idioma.t("Não consegui mudar o nome de \"{antigo}\" (algum ficheiro aberto?): {erro}", antigo=antigo, erro=e))
                return antigo
    destino.mkdir(parents=True, exist_ok=True)
    return novo


def ficheiros_do_voo(nome):
    return [f"{nome}.kml", f"{nome} - coordenadas.csv"]


def ficheiros_do_bloco(nome):
    return [f"{nome} - conjunto.kml", f"{nome} - autorizações.csv"]


def relatorios_do_bloco(nome):
    """O relatório do bloco (voos_relatorio.py): não se refaz ao gravar, só quando se pede."""
    return [f"{nome} - relatório.html", f"{nome} - relatório.pdf"]


def _tirar_partes_voos(pv, voo, avisos, ficam=()):
    """Apaga os ficheiros gerados e as subpastas das partes de um voo (menos as de 'ficam')."""
    for q in (voo.get("partes") or {}).get("lista", []):
        if q.get("pasta") and q["id"] not in ficam:
            _apagar_gerados(pv / q["pasta"], ficheiros_do_voo(q["pasta"]) + ficheiros_do_plano_voos(pv / q["pasta"], q["pasta"]))
            _tirar_pasta(pv / q["pasta"], avisos)


def _sincronizar_partes_voos(projeto, bloco, voo, pv, antes, avisos):
    """Subpasta de cada parte dentro da pasta do voo, com o KML e o CSV de coordenadas (como um voo)."""
    meia = projeto["meia_largura"]
    atuais = (voo.get("partes") or {}).get("lista", [])
    antes_p = {q["id"]: q for q in ((antes or {}).get("partes") or {}).get("lista", [])}
    _tirar_partes_voos(pv, antes or {}, avisos, ficam={q["id"] for q in atuais})
    for q in atuais:
        nq = nome_parte_voos(projeto, bloco, voo, q)
        antigo = q.get("pasta") or (antes_p.get(q["id"]) or {}).get("pasta") or ""
        q["pasta"] = _mudar_pasta(pv, antigo, nq, avisos)
        pq = pv / q["pasta"]
        if antigo and antigo != q["pasta"]:
            _apagar_gerados(pq, ficheiros_do_voo(antigo))
            _renomear_plano_voos(pq, antigo, q["pasta"])
        loc = localizar(q["linha"], meia, q["tipo"], pais_voos(projeto))
        _escrever(pq / f"{nq}.kml", kml_voo(nq, q["linha"], q["tipo"]))
        _escrever(pq / f"{nq} - coordenadas.csv", csv_coordenadas(nq, q["linha"], loc["tm06"], loc["sistema"]))


def sincronizar_pastas(pasta, projeto, anterior):
    """Cria/renomeia as pastas dos blocos e dos voos e gera os KML e os CSV. Devolve os avisos."""
    avisos = []
    meia = projeto["meia_largura"]
    todas = []
    antes_blocos = {b["id"]: b for b in (anterior or {}).get("blocos", [])}
    for bloco in projeto["blocos"]:
        nb = nome_bloco(bloco)
        antigo_b = bloco.get("pasta") or (antes_blocos.get(bloco["id"]) or {}).get("pasta") or ""
        bloco["pasta"] = _mudar_pasta(pasta, antigo_b, nb, avisos)
        pb = pasta / bloco["pasta"]
        if antigo_b and antigo_b != nb:
            _apagar_gerados(pb, ficheiros_do_bloco(antigo_b))
            for velho, novo in zip(relatorios_do_bloco(antigo_b), relatorios_do_bloco(nb)):   # o relatório acompanha o nome
                try:
                    if caminho_longo_voos(pb / velho).is_file() and not caminho_longo_voos(pb / novo).exists():
                        os.rename(caminho_longo_voos(pb / velho), caminho_longo_voos(pb / novo))
                except OSError:
                    pass
        antes_voos ={v["id"]: v for v in (antes_blocos.get(bloco["id"]) or {}).get("voos", [])}
        # voos apagados: tira os ficheiros gerados e a pasta, se ficar vazia
        for vid, v in antes_voos.items():
            if v.get("pasta") and vid not in {x["id"] for x in bloco["voos"]}:
                _tirar_partes_voos(pb / v["pasta"], v, avisos)
                _apagar_gerados(pb / v["pasta"], ficheiros_do_voo(v["pasta"]) + ficheiros_do_plano_voos(pb / v["pasta"], v["pasta"]))
                _tirar_pasta(pb / v["pasta"], avisos)
        voos_kml, filas_bloco = [], []
        for voo in bloco["voos"]:
            nv = nome_voo(projeto, bloco, voo)
            antigo_v = voo.get("pasta") or (antes_voos.get(voo["id"]) or {}).get("pasta") or ""
            voo["pasta"] = _mudar_pasta(pb, antigo_v, nv, avisos)
            pv = pb / voo["pasta"]
            if antigo_v and antigo_v != voo["pasta"]:
                _apagar_gerados(pv, ficheiros_do_voo(antigo_v))
                _renomear_plano_voos(pv, antigo_v, voo["pasta"])
            if voo_tem_geometria(voo):
                loc = localizar(voo["linha"], meia, voo["tipo"], pais_voos(projeto))
                _escrever(pv / f"{nv}.kml", kml_voo(nv, voo["linha"], voo["tipo"]))
                _escrever(pv / f"{nv} - coordenadas.csv", csv_coordenadas(nv, voo["linha"], loc["tm06"], loc["sistema"]))
                voos_kml.append((nv, voo["linha"], voo["tipo"]))
                filas_bloco += filas_autorizacoes(nv, voo, loc)
            else:
                _apagar_gerados(pv, ficheiros_do_voo(nv))
            _sincronizar_partes_voos(projeto, bloco, voo, pv, antes_voos.get(voo["id"]), avisos)
        _escrever(pb / f"{nb} - conjunto.kml",
                  kml_conjunto(nb, voos_kml, [(d["nome"], d["coords"]) for d in bloco["pedidos"]]))
        filas_bloco.sort(key=lambda f: (f[0], f[1], f[2]))
        if pais_voos(projeto) == "PT":                             # as autorizações por concelho são de Portugal
            _escrever(pb / f"{nb} - autorizações.csv", _csv_autorizacoes_voos(filas_bloco, any(v["tipo"] == "area" for v in bloco["voos"])))
        else:
            _apagar_gerados(pb, [f"{nb} - autorizações.csv"])
        todas += filas_bloco
    # blocos apagados
    for bid, b in antes_blocos.items():
        if b.get("pasta") and bid not in {x["id"] for x in projeto["blocos"]}:
            pb = pasta / b["pasta"]
            for v in b.get("voos", []):
                if v.get("pasta"):
                    _tirar_partes_voos(pb / v["pasta"], v, avisos)
                    _apagar_gerados(pb / v["pasta"], ficheiros_do_voo(v["pasta"]) + ficheiros_do_plano_voos(pb / v["pasta"], v["pasta"]))
                    _tirar_pasta(pb / v["pasta"], avisos)
            _apagar_gerados(pb, ficheiros_do_bloco(b["pasta"]) + relatorios_do_bloco(b["pasta"]))
            _tirar_pasta(pb, avisos)
    todas.sort(key=lambda f: (f[0], f[1], f[2]))
    if pais_voos(projeto) != "PT":
        _apagar_gerados(pasta, ["Autorizações por concelho.csv"])
    else:
        _escrever(pasta / "Autorizações por concelho.csv",
                  _csv_autorizacoes_voos(todas, any(v["tipo"] == "area" for b in projeto["blocos"] for v in b["voos"])))
    return avisos


def copia_de_seguranca(pasta):
    arq = pasta / NOME_PROJETO
    if not arq.is_file():
        return
    copias = pasta / PASTA_COPIAS
    copias.mkdir(exist_ok=True)
    shutil.copy2(arq, copias / f"vertice_voos_{datetime.now():%Y%m%d_%H%M%S}.json")
    antigas = sorted(copias.glob("vertice_voos_*.json"))
    for f in antigas[:-MAX_COPIAS]:
        try:
            f.unlink()
        except OSError:
            pass


def gravar_projeto(pedido):
    pasta = Path(str(pedido.get("pasta") or ""))
    arq = pasta / NOME_PROJETO
    if not str(pedido.get("pasta") or "").strip() or not pasta.is_dir():
        return 404, {"erro": idioma.t("A pasta do projeto não está acessível (a NAS está ligada?). Nada foi guardado.")}
    if not isinstance(pedido.get("projeto"), dict):
        return 400, {"erro": idioma.t("Projeto inválido.")}
    try:
        projeto = normalizar(pedido["projeto"])
    except (TypeError, ValueError) as e:
        return 400, {"erro": idioma.t("Projeto inválido: {erro}", erro=e)}
    with TRAVA:
        anterior = ler_json(arq) if arq.is_file() else None
        if isinstance(anterior, dict) and int(anterior.get("revisao") or 0) != projeto["revisao"]:
            return 409, {"erro": idioma.t("O projeto foi guardado por outra pessoa (ou noutra janela) depois de o abrir aqui. "
                                          "Para não escrever por cima, nada foi guardado: reabra o projeto."), "conflito": True}
        avisos = []
        try:
            if not pedido.get("so_dados"):
                copia_de_seguranca(pasta)
                avisos = sincronizar_pastas(pasta, projeto, anterior if isinstance(anterior, dict) else None)
            projeto["revisao"] += 1
            projeto["atualizado_em"] = agora()
            gravar_json_atomico(arq, projeto)
        except OSError as e:
            return 500, {"erro": idioma.t("Falhou a gravação na pasta do projeto: {erro}", erro=e)}
    lembrar(pasta, projeto["nome"])
    return 200, {"ok": True, "projeto": projeto, "avisos": avisos}


def abrir_pasta(pedido):
    pasta = Path(str(pedido.get("pasta") or ""))
    alvo = pasta / str(pedido.get("sub") or "") if pedido.get("sub") else pasta
    if not (pasta / NOME_PROJETO).is_file():
        return 404, {"erro": idioma.t("Projeto de voos não encontrado.")}
    if not alvo.is_dir():
        return 404, {"erro": idioma.t("A pasta ainda não existe: guarde o projeto primeiro.")}
    try:
        os.startfile(str(alvo))   # noqa: S606 (abre no Explorador do Windows)
    except Exception as e:
        return 500, {"erro": str(e)}
    return 200, {"ok": True}


# ---------------------------------------------------------------- pedidos HTTP
# ---------------------------------------------------------------- plano de voo de cada voo (Planeador de Voos)
# O motor é o do voo_plano.py (o mesmo do Fotogrametria › Planear). Aqui só se escolhe o sistema de coordenadas
# (o do projeto do Vértice ligado, o escolhido, ou um automático pela localização), se converte WGS84 <-> sistema
# e se põem os ficheiros na pasta do voo.
def epsg_auto_voos(lon, lat):
    """PT-TM06 em Portugal continental; UTM do fuso no resto (Madeira 28N, Açores 26N, ...)."""
    if -9.6 <= lon <= -6.1 and 36.9 <= lat <= 42.2:
        return 3763
    fuso = max(1, min(60, int((lon + 180) // 6) + 1))
    return (32600 if lat >= 0 else 32700) + fuso


def sistema_do_projeto_voos(projeto, ponto=None):
    """(epsg, pid do projeto ligado ou None, aviso ou None)."""
    import projeto_dados
    import voo_plano

    lig = (projeto or {}).get("ligacao") or {}
    pid = str(lig.get("projeto") or "")
    if pid:
        if projeto_dados.existe(pid):
            return voo_plano.epsg_projeto(pid), pid, None
        aviso = idioma.t("O projeto ligado ({projeto}) não foi encontrado: plano sem relevo, sistema automático.", projeto=pid)
    else:
        aviso = None
    epsg = _sistema_voos((projeto or {}).get("sistema"))
    if not epsg:
        lon, lat = ponto or (-8.6, 41.1)
        epsg = epsg_auto_voos(lon, lat)
    return epsg, None, aviso


def _ct_voos(de, para):
    _, osr = _osgeo()
    a, b = osr.SpatialReference(), osr.SpatialReference()
    a.ImportFromEPSG(int(de))
    b.ImportFromEPSG(int(para))
    for s in (a, b):
        s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return osr.CoordinateTransformation(a, b)


def _converter_voos(ct, pts, casas):
    if not pts:
        return []
    return [[round(q[0], casas), round(q[1], casas)] for q in ct.TransformPoints([[float(x), float(y)] for x, y in pts])]


def _voo_e_plano(projeto, voo_id):
    """O voo (e o bloco) e o plano dele no sistema métrico: (bloco, voo, plano_m, epsg, terreno, avisos, ida, volta)."""
    import voo_plano

    projeto = normalizar(projeto if isinstance(projeto, dict) else {})
    achado = None
    for b in projeto["blocos"]:
        for v in b["voos"]:
            if v["id"] == str(voo_id):
                achado = (b, v, [v["pasta"]], nome_voo(projeto, b, v))
            for q in (v.get("partes") or {}).get("lista", []):        # uma parte de um voo partido
                if q["id"] == str(voo_id):
                    achado = (b, q, [v["pasta"], q["pasta"]], nome_parte_voos(projeto, b, v, q))
    if not achado:
        return None
    b, v, sub, nome_v = achado
    v["_subpasta"] = sub                                   # pasta do voo (e da parte) dentro da do bloco
    pl = v.get("plano") or {"parametros": {}, "descolagem": None, "gcps": []}
    epsg, pid, aviso = sistema_do_projeto_voos(projeto, v["linha"][0] if v["linha"] else None)
    ida, volta = _ct_voos(4326, epsg), _ct_voos(epsg, 4326)
    gcps_m = _converter_voos(ida, [(g["lon"], g["lat"]) for g in pl["gcps"]], 3)
    plano_m = {"tipo": v["tipo"], "nome": nome_v,
               "geometria": _converter_voos(ida, v["linha"], 3),
               "descolagem": _converter_voos(ida, [pl["descolagem"]], 3)[0] if pl.get("descolagem") else None,
               "parametros": dict(pl["parametros"]),
               "gcps": [{**{k: g[k] for k in ("nome", "z", "papel")}, "x": q[0], "y": q[1]} for g, q in zip(pl["gcps"], gcps_m)]}
    if pid:
        terreno = voo_plano.Terreno(pid, plano_m["parametros"].get("terreno"))
    else:
        plano_m["parametros"].pop("terreno", None)
        terreno = voo_plano.Terreno.vazio()
    return b, v, plano_m, epsg, terreno, [aviso] if aviso else [], ida, volta


def calcular_plano_voos(pedido):
    import voo_plano

    achado = _voo_e_plano(pedido.get("projeto"), pedido.get("voo"))
    if not achado:
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    _, v, plano_m, epsg, terreno, avisos, _, volta = achado
    if not voo_tem_geometria(v):
        return 200, {"ok": False, "avisos": [idioma.t("Desenhe primeiro o eixo ou a área na Preparação.")], "epsg": epsg}
    if plano_m["tipo"] == "area":
        g = plano_m["geometria"]
        per = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(g, g[1:] + g[:1]))
        if voo_plano._poligono(g).GetArea() < max(1.0, per * 0.5):
            return 200, {"ok": False, "epsg": epsg, "avisos": avisos + [idioma.t("A área é pequena demais ou tem os vértices quase alinhados.")]}
    r = voo_plano.calcular_com(plano_m, terreno)
    r["epsg"] = epsg
    r["avisos"] = avisos + (r.get("avisos") or [])
    if not r.get("ok"):
        return 200, r
    r["linhas_ll"] = [{"passagem": li["passagem"], "pontos": _converter_voos(volta, li["pontos"], 7)} for li in r["linhas"]]
    r["fotos_ll"] = _converter_voos(volta, [(f["x"], f["y"]) for f in r["fotos_pos"]], 7)
    r["waypoints_ll"] = _converter_voos(volta, [(w["x"], w["y"]) for w in r["waypoints"]], 7)
    r["descolagem_ll"] = _converter_voos(volta, [r["descolagem"]], 7)[0]
    g = plano_m["geometria"]
    if plano_m["tipo"] == "area":
        r["faixa_ll"] = _converter_voos(volta, g + g[:1], 7)
    else:
        meia = float(plano_m["parametros"].get("largura") or voo_plano.PADROES["largura"]) / 2
        r["faixa_ll"] = _converter_voos(volta, voo_plano._desvio(g, meia) + voo_plano._desvio(g, -meia)[::-1], 7)
    return 200, r


def partir_voos(pedido):
    """POST /api/voos/partir {projeto, voo, modo: "minutos"|"numero", valor}: as partes (em WGS84), sem gravar."""
    import voo_plano

    achado = _voo_e_plano(pedido.get("projeto"), pedido.get("voo"))
    if not achado:
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    _, v, plano_m, _, terreno, avisos, _, volta = achado
    if not voo_tem_geometria(v):
        return 400, {"erro": idioma.t("Desenhe primeiro o eixo ou a área na Preparação.")}
    r = voo_plano.partir_com(plano_m, pedido.get("modo"), pedido.get("valor"), terreno)
    partes = [{"linha": _converter_voos(volta, q["geometria"], 7), "tipo": q["tipo"], "minutos": q["minutos"],
               "linhas_n": q["linhas_n"]} for q in r["partes"]]
    return 200, {"ok": r["ok"], "partes": partes, "avisos": avisos + r["avisos"]}


def gcps_plano_voos(pedido):
    import voo_plano

    achado = _voo_e_plano(pedido.get("projeto"), pedido.get("voo"))
    if not achado:
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    _, v, plano_m, _, terreno, _, _, volta = achado
    if not voo_tem_geometria(v):
        return 400, {"erro": idioma.t("Desenhe primeiro o eixo ou a área na Preparação.")}
    gs = voo_plano.sugerir_gcps_com(plano_m, terreno)
    ll = _converter_voos(volta, [(q["x"], q["y"]) for q in gs], 7)
    return 200, {"gcps": [{"nome": q["nome"], "lon": c[0], "lat": c[1], "z": q["z"], "papel": q["papel"]} for q, c in zip(gs, ll)]}


def ficheiros_do_plano_voos(pasta_voo, nome):
    """Os ficheiros do plano (exportados) de um voo, pelo nome do voo."""
    fixos = {f"{nome}.kmz", f"{nome}.csv", f"{nome} - plano.kml", f"{nome} - plano.dxf", f"{nome} - pontos de apoio.csv"}
    try:
        return [f.name for f in caminho_longo_voos(pasta_voo).iterdir()
                if f.is_file() and (f.name in fixos or f.name.startswith(f"{nome} - missão "))]
    except OSError:
        return []


def _renomear_plano_voos(pasta_voo, antigo, novo):
    """Os ficheiros do plano acompanham o nome do voo (como o relatório)."""
    for n in ficheiros_do_plano_voos(pasta_voo, antigo):
        alvo = novo + n[len(antigo):]
        try:
            if not caminho_longo_voos(pasta_voo / alvo).exists():
                os.rename(caminho_longo_voos(pasta_voo / n), caminho_longo_voos(pasta_voo / alvo))
        except OSError:
            pass


def exportar_plano_voos(pedido):
    """Exporta o plano de um voo (do projeto gravado) para a pasta do voo."""
    import voo_plano

    cod, r = ler_projeto(pedido.get("pasta"))
    if cod != 200:
        return cod, r
    pasta = Path(r["pasta"])
    achado = _voo_e_plano(r["projeto"], pedido.get("voo"))
    if not achado:
        return 404, {"erro": idioma.t("Voo não encontrado no projeto guardado: guarde primeiro.")}
    b, v, plano_m, epsg, terreno, _, _, _ = achado
    if not b.get("pasta") or not all(v["_subpasta"]):
        return 409, {"erro": idioma.t("A pasta do voo ainda não existe: guarde o projeto primeiro.")}
    calc = voo_plano.calcular_com(plano_m, terreno)
    if not calc.get("ok"):
        return 400, {"erro": " ".join(calc.get("avisos") or [idioma.t("Plano incompleto.")])}
    destino = pasta / b["pasta"] / Path(*v["_subpasta"])
    nome = v["_subpasta"][-1]

    def limpar(d):
        for n in ficheiros_do_plano_voos(d, nome):
            if n.endswith((".kmz", ".csv")) and not n.endswith(" - pontos de apoio.csv"):
                try:
                    caminho_longo_voos(d / n).unlink()
                except OSError:
                    pass
    try:
        feitos = voo_plano.exportar_ficheiros(plano_m, calc, epsg, destino, nome, limpar=limpar, caminho=caminho_longo_voos)
    except OSError as e:
        return 500, {"erro": idioma.t("Não consegui guardar os ficheiros do plano: {erro}", erro=e)}
    app = voo_plano.APPS[calc["app"]]
    return 200, {"ok": True, "pasta": str(destino), "ficheiros": feitos, "missoes": len(calc["missoes"]),
                 "app_nome": app["nome"], "como": app["como"], "exportado_em": agora()}


def planos_fotogrametria_voos(q):
    """Os planos do Fotogrametria › Planear de um projeto do Vértice, como voos do Planeador (em WGS84). Só lê."""
    import projeto_dados
    import voo_plano

    pid = str(q.get("projeto") or "")
    if not (pid and projeto_dados.existe(pid)):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    epsg = voo_plano.epsg_projeto(pid)
    volta = _ct_voos(epsg, 4326)
    base, out = voo_plano.pasta_planos(pid), []
    for f in sorted(base.glob("*.json")) if base.is_dir() else []:
        p = ler_json(f, None)
        if not isinstance(p, dict):
            continue
        tipo = "corredor" if p.get("tipo") == "corredor" else "area"
        geo = [q[:2] for q in p.get("geometria") or [] if len(q) >= 2]
        if tipo == "area" and len(geo) > 3 and geo[0] == geo[-1]:
            geo = geo[:-1]
        if len(geo) < (3 if tipo == "area" else 2):
            continue
        gcps = [g for g in p.get("gcps") or [] if isinstance(g, dict) and g.get("x") is not None and g.get("y") is not None]
        gq = _converter_voos(volta, [(g["x"], g["y"]) for g in gcps], 7)
        desc = p.get("descolagem")
        out.append({"nome": str(p.get("nome") or f.stem), "tipo": tipo, "linha": _converter_voos(volta, geo, 7),
                    "plano": {"parametros": dict(p.get("parametros") or {}),
                              "descolagem": _converter_voos(volta, [desc[:2]], 7)[0] if desc and len(desc) >= 2 else None,
                              "gcps": [{"nome": str(g.get("nome") or ""), "lon": c[0], "lat": c[1], "z": g.get("z"),
                                        "papel": "verificacao" if g.get("papel") == "verificacao" else "apoio"}
                                       for g, c in zip(gcps, gq)],
                              "exportado_em": None}})
    return 200, {"projeto": pid, "epsg": epsg, "voos": out}


def opcoes_plano_voos(q):
    """Drones, apps, valores por omissão e fontes de terreno (as do projeto ligado, se houver)."""
    import projeto_dados
    import voo_plano

    pid = str(q.get("projeto") or "")
    cod, r = voo_plano.tratar_get("/api/plano/lista", {"projeto": pid}) if pid and projeto_dados.existe(pid) else (404, {})
    if cod == 200:
        r.pop("planos", None)
        return 200, r
    return 200, {"drones": voo_plano.drones_para_lista(), "apps": voo_plano.APPS, "padroes": voo_plano.PADROES,
                 "terrenos": [{"id": "", "nome": idioma.t("Sem relevo (altura a partir da descolagem)")}], "epsg": None}


def tratar_get(caminho, q):
    if caminho == "/api/voos/estado":
        return 200, {"caop": estado_limites_voos(q.get("pais") or "PT"), "zonas": estado_zonas(q.get("pais") or "PT"), "recentes": recentes(),
                     "paises": [{k: f.get(k) for k in ("pais", "nome", "entidade", "url", "licenca")} for f in voos_zonas.fontes()]}
    if caminho == "/api/voos/projeto":
        return ler_projeto(q.get("pasta"))
    if caminho == "/api/voos/caop":
        return ler_caop(q)
    if caminho == "/api/voos/zonas":
        pais = q.get("pais") or "PT"
        try:
            caixa = [float(x) for x in str(q.get("caixa") or "").split(",")] if q.get("caixa") else None
        except ValueError:
            caixa = None
        caixa = caixa if caixa and len(caixa) == 4 else None
        return 200, {**estado_zonas(pais), "zonas": zonas(pais, caixa),
                     "frz_omitidas": bool(voos_zonas.estado(pais).get("aerodromos")) and voos_zonas.frz_omitidas(pais, caixa)}
    if caminho == "/api/voos/energia":                 # linhas elétricas do OSM guardadas no projeto
        import voos_energia
        return voos_energia.ler(q.get("pasta"))
    if caminho == "/api/voos/plano/opcoes":
        return opcoes_plano_voos(q)
    if caminho == "/api/voos/planos-fotogrametria":
        try:
            return planos_fotogrametria_voos(q)
        except Exception as e:
            return 500, {"erro": idioma.t("Falha ao ler os planos da Fotogrametria: {erro}", erro=e)}
    return 404, {"erro": idioma.t("Pedido desconhecido.")}


def tratar_post(caminho, pedido):
    if caminho == "/api/voos/criar":
        return criar_projeto(pedido)
    if caminho == "/api/voos/gravar":
        return gravar_projeto(pedido)
    if caminho == "/api/voos/energia/descarregar":
        import voos_energia
        return voos_energia.descarregar(pedido.get("pasta"))
    if caminho == "/api/voos/importar":
        return importar_pedidos(pedido)
    if caminho == "/api/voos/formas":
        return formas_voos(pedido if isinstance(pedido, dict) else {})
    if caminho == "/api/voos/localizar":
        try:
            loc = localizar(pedido.get("linha"), float(pedido.get("meia_largura") or 50), pedido.get("tipo") or "corredor",
                            pedido.get("pais") or "PT")
        except Exception as e:
            return 500, {"erro": idioma.t("Falha ao localizar o voo: {erro}", erro=e)}
        loc["tabela"] = tabela_coordenadas(linha_valida(pedido.get("linha")), loc["tm06"])
        return 200, loc
    if caminho == "/api/voos/esquecer":
        esquecer(pedido.get("pasta") or "")
        return 200, {"recentes": recentes()}
    if caminho == "/api/voos/limites/atualizar":
        pais = voos_zonas.pais_valido((pedido or {}).get("pais") or "PT")
        if pais != "BR":
            return 400, {"erro": idioma.t("Só os limites do Brasil (IBGE) se descarregam daqui; os de Portugal (CAOP) vêm com o instalador do Vértice.")}
        try:
            _arq, n = voos_limites.descarregar_br()
        except Exception as e:
            return 502, {"erro": idioma.t("Não consegui descarregar a malha do IBGE: {erro}", erro=e)}
        return 200, {"ok": True, "n": n, "limites": estado_limites_voos(pais)}
    if caminho == "/api/voos/zonas/atualizar":
        return atualizar_zonas((pedido or {}).get("pais") or "PT")
    if caminho == "/api/voos/zonas/importar":
        caminho_f, erro = escolher_ficheiro(idioma.t("Zonas geográficas UAS (JSON ED-269 ou ED-318)"), [("JSON ED-269 / ED-318", "*.json;*.geojson"), (idioma.t("Todos"), "*.*")])
        if erro:
            return 409, {"erro": erro}
        if not caminho_f:
            return 200, {"cancelado": True}
        try:
            pais = (pedido or {}).get("pais") or "PT"
            n = instalar_zonas(Path(caminho_f).read_bytes(), pais)
        except (OSError, ValueError) as e:
            return 400, {"erro": str(e)}
        return 200, {"ok": True, **estado_zonas(pais), "n": n}
    if caminho == "/api/voos/abrir-pasta":
        return abrir_pasta(pedido)
    if caminho == "/api/voos/partir":
        try:
            return partir_voos(pedido if isinstance(pedido, dict) else {})
        except Exception as e:
            return 500, {"erro": idioma.t("Falha ao partir o voo: {erro}", erro=e)}
    if caminho in ("/api/voos/plano/calcular", "/api/voos/plano/gcps", "/api/voos/plano/exportar"):
        fazer = {"calcular": calcular_plano_voos, "gcps": gcps_plano_voos, "exportar": exportar_plano_voos}[caminho.rsplit("/", 1)[1]]
        try:
            return fazer(pedido if isinstance(pedido, dict) else {})
        except Exception as e:
            return 500, {"erro": idioma.t("Falha no plano de voo: {erro}", erro=e)}
    if caminho == "/api/voos/relatorio":
        import voos_relatorio
        try:
            return voos_relatorio.gerar_relatorio(pedido)
        except Exception as e:
            return 500, {"erro": idioma.t("Falha ao fazer o relatório: {erro}", erro=e)}
    return 404, {"erro": idioma.t("Pedido desconhecido.")}
