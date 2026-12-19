"""
voos_zonas.py — zonas geográficas UAS por país, para o Planeador de Voos (voos.py).

- Fontes: app\\voos_fontes_zonas.json (país, entidade, endereço, formato, licença).
- Um ficheiro por país em app\\voos_dados\\ (Portugal continua geozonas_anac.json; os outros geozonas_<pp>.json).
- Leitores: ED-269 (ANAC, BAZL, ...), ED-318 (leitura tolerante: GeoJSON com as propriedades do ED-269) e o
  formato próprio do Brasil.
- Brasil: o GeoAISWEB do DECEA (WFS) dá os espaços aéreos condicionados (P, R, D), as CTR e as ATZ, os aeródromos,
  os helipontos e as pistas. As FRZ da ICA 100-40/2026 (figuras 2 a 5, operação padrão / aerolevantamento)
  calculam-se quando se pedem (por caixa), com memória.

Uma zona é um dicionário simples: id, codigo, nome, restricao, restricao_txt, cor, razao, mensagem, inferior,
superior, ref_inf, ref_sup, uom, inferior_m (o limite inferior em metros, se se souber), permanente, inicio, fim,
autoridade, contacto, aneis ([[lon, lat]], o 1.º é o exterior), caixa (oeste, sul, este, norte), aproximada, nota.
"""
import json
import math
import os
import re
import threading
from datetime import datetime
from pathlib import Path
import idioma

PASTA_APP = Path(__file__).resolve().parent
PASTA_DADOS = PASTA_APP / "voos_dados"
ARQ_FONTES = PASTA_APP / "voos_fontes_zonas.json"
TRAVA_ZONAS = threading.RLock()
PAIS_PADRAO = "PT"

RESTRICOES = {"PROHIBITED": "Proibido", "REQ_AUTHORISATION": "Requer autorização",
              "CONDITIONAL": "Condicionado", "NO_RESTRICTION": "Sem restrição"}
CORES_RESTRICAO = {"PROHIBITED": "FF0000", "REQ_AUTHORISATION": "FF9900",
                   "CONDITIONAL": "FFD800", "NO_RESTRICTION": "33CC66"}
RAZOES = {"AIR_TRAFFIC": "Tráfego aéreo", "SENSITIVE": "Área sensível", "PRIVACY": "Privacidade",
          "POPULATION": "População", "NATURE": "Natureza", "NOISE": "Ruído", "FOREIGN_TERRITORY": "Território estrangeiro",
          "EMERGENCY": "Emergência", "OTHER": "Outra"}
PE = 0.3048
NOTA_BR = "Referência; a autorização é sempre no SARPAS (DECEA)."


# ---------------------------------------------------------------- fontes e ficheiros
def fontes():
    try:
        return json.loads(ARQ_FONTES.read_text("utf-8")).get("fontes") or []
    except Exception:
        return [{"pais": "PT", "nome": "Portugal", "entidade": "ANAC", "url": None, "formato": "ed269", "licenca": ""}]


def pais_valido(pais):
    p = str(pais or PAIS_PADRAO).strip().upper()
    return p if re.fullmatch(r"[A-Z]{2}", p) else PAIS_PADRAO


def fonte(pais):
    p = pais_valido(pais)
    return next((f for f in fontes() if f.get("pais") == p), {"pais": p, "nome": p, "entidade": "", "url": None,
                                                              "formato": "ed269", "licenca": ""})


def arquivo(pais):
    p = pais_valido(pais)
    return PASTA_DADOS / ("geozonas_anac.json" if p == "PT" else f"geozonas_{p.lower()}.json")


def texto_json(bruto):
    try:
        return bruto.decode("utf-8-sig")
    except UnicodeDecodeError:   # a ANAC diz UTF-8 mas grava em Windows-1252
        return bruto.decode("cp1252", errors="replace")


# ---------------------------------------------------------------- leitura
def circulo(centro, raio_m, n=64):
    lon, lat = float(centro[0]), float(centro[1])
    dlat = raio_m / 111320.0
    dlon = raio_m / (111320.0 * max(math.cos(math.radians(lat)), 1e-6))
    return [[round(lon + dlon * math.cos(2 * math.pi * k / n), 6), round(lat + dlat * math.sin(2 * math.pi * k / n), 6)]
            for k in range(n + 1)]


def _em_metros(valor, uom):
    try:
        v = float(valor)
    except (TypeError, ValueError):
        return None
    u = str(uom or "M").upper()
    return round(v * PE, 1) if u in ("FT", "F") else round(v, 1)


def _caixa(aneis):
    xs = [p[0] for p in aneis[0]]
    ys = [p[1] for p in aneis[0]]
    return [min(xs), min(ys), max(xs), max(ys)]


def _zona(base, k, aneis, g):
    """Uma entrada da lista a partir das propriedades da zona (base), da geometria k e dos limites verticais (g)."""
    uom = g.get("uomDimensions") or g.get("uom") or "M"
    return {**base, "id": f"{base['codigo']}#{k}",
            "inferior": g.get("lowerLimit"), "superior": g.get("upperLimit"),
            "ref_inf": g.get("lowerVerticalReference"), "ref_sup": g.get("upperVerticalReference"), "uom": uom,
            "inferior_m": _em_metros(g.get("lowerLimit"), uom), "aneis": aneis, "caixa": _caixa(aneis)}


def _base(z):
    restricao = str(z.get("restriction") or "").upper().replace("AUTHORIZATION", "AUTHORISATION")
    cor = str((z.get("extendedProperties") or {}).get("color") or "").strip("# ")
    if not re.fullmatch(r"[0-9A-Fa-f]{6}", cor):
        cor = CORES_RESTRICAO.get(restricao, "999999")
    ap = z.get("applicability") or z.get("limitedApplicability") or [{}]
    ap = ap[0] if isinstance(ap, list) and ap else (ap if isinstance(ap, dict) else {})
    razoes = [RAZOES.get(r, r) for r in (z.get("reason") or [])]
    if z.get("otherReasonInfo"):
        razoes.append(str(z["otherReasonInfo"]))
    autoridade = z.get("zoneAuthority") or [{}]
    autoridade = autoridade[0] if isinstance(autoridade, list) and autoridade else (autoridade if isinstance(autoridade, dict) else {})
    return {"codigo": z.get("identifier") or z.get("id") or "", "nome": z.get("name") or "",
            "restricao": restricao, "restricao_txt": RESTRICOES.get(restricao, restricao), "cor": cor.upper(),
            "razao": ", ".join(razoes), "mensagem": z.get("message") or "",
            "permanente": str(ap.get("permanent") or "").upper() == "YES",
            "inicio": str(ap.get("startDateTime") or "")[:10], "fim": str(ap.get("endDateTime") or "")[:10],
            "autoridade": autoridade.get("name") or "", "contacto": autoridade.get("email") or "",
            "aproximada": False, "nota": ""}


def _aneis_poligono(coords):
    return [a for a in ([[round(float(p[0]), 6), round(float(p[1]), 6)] for p in anel] for anel in coords or []) if len(a) >= 4]


def ler_ed269(dados):
    """ED-269 -> lista simples: uma entrada por geometria (uma zona pode ter várias, a alturas diferentes)."""
    lista = []
    for z in dados.get("features") or []:
        base = _base(z)
        for k, g in enumerate(z.get("geometry") or []):
            hp = g.get("horizontalProjection") or {}
            try:
                if hp.get("type") == "Circle":
                    aneis = [circulo(hp["center"], float(hp["radius"]))]
                elif hp.get("type") == "Polygon":
                    aneis = _aneis_poligono(hp.get("coordinates"))
                else:
                    continue
            except (KeyError, TypeError, ValueError):
                continue
            if aneis:
                lista.append(_zona(base, k, aneis, g))
    return lista


def ler_ed318(dados):
    """ED-318 (GeoJSON). Leitura tolerante: as propriedades com os nomes do ED-269; os limites verticais nas
    propriedades, num "layer" das propriedades ou da geometria."""
    lista = []
    for z in dados.get("features") or []:
        props = z.get("properties") or {}
        geo = z.get("geometry") or {}
        base = _base(props)
        if not base["codigo"]:
            base["codigo"] = str(z.get("id") or "")
        g = {**props, **(props.get("layer") or {}), **(geo.get("layer") or {}), **(geo.get("properties") or {})}
        for chave, nova in (("upper", "upperLimit"), ("lower", "lowerLimit"), ("upperReference", "upperVerticalReference"),
                            ("lowerReference", "lowerVerticalReference")):
            if chave in g and nova not in g:
                g[nova] = g[chave]
        t = geo.get("type")
        try:
            if t == "Polygon":
                partes = [_aneis_poligono(geo.get("coordinates"))]
            elif t == "MultiPolygon":
                partes = [_aneis_poligono(p) for p in geo.get("coordinates") or []]
            elif t == "Point" and (g.get("radius") or props.get("radius")):
                partes = [[circulo(geo["coordinates"], float(g.get("radius") or props.get("radius")))]]
            else:
                partes = []
        except (KeyError, TypeError, ValueError):
            partes = []
        for k, aneis in enumerate(partes):
            if aneis:
                lista.append(_zona(base, k, aneis, g))
    return lista


def ler_dados(dados):
    """Lê qualquer dos formatos (escolhe pelo conteúdo). Devolve (lista de zonas, aerodromos do Brasil, título)."""
    if not isinstance(dados, dict):
        raise ValueError(idioma.t("formato desconhecido"))
    if dados.get("formato") == "vertice-decea":
        return dados.get("zonas") or [], dados.get("aerodromos") or [], dados.get("descricao") or ""
    feats = dados.get("features") or []
    titulo = dados.get("description") or dados.get("title") or dados.get("name") or ""
    if feats and isinstance(feats[0], dict) and isinstance(feats[0].get("geometry"), list):
        return ler_ed269(dados), [], titulo
    return ler_ed318(dados), [], titulo


# ---------------------------------------------------------------- altura do voo contra as zonas
def altura_do_voo(voo):
    """A altura do plano do voo (m acima do solo), se o voo tiver plano."""
    par = ((voo or {}).get("plano") or {}).get("parametros") or {}
    try:
        return float(par["altura"]) if par.get("altura") not in (None, "") else None
    except (TypeError, ValueError):
        return None


def voo_na_zona(z, altura_m):
    """True se, a essa altura, o voo entra no volume da zona (passa o limite inferior); False se passa por baixo;
    None se não se sabe (sem altura, ou limite ao nível do mar, que depende do terreno)."""
    if altura_m is None:
        return None
    inf = z.get("inferior_m")
    if inf is None:
        inf = _em_metros(z.get("inferior"), z.get("uom"))
    if inf is None:
        return None
    if inf <= 0:
        return True
    if str(z.get("ref_inf") or "AGL").upper() not in ("AGL", "SFC", "GND"):
        return None
    return altura_m > inf


# ---------------------------------------------------------------- memória por país
_MEM = {}


def _carregar(pais):
    arq = arquivo(pais)
    with TRAVA_ZONAS:
        if not arq.is_file():
            _MEM.pop(pais, None)
            return None
        m = arq.stat().st_mtime
        mem = _MEM.get(pais)
        if not mem or mem["mtime"] != m:
            try:
                lista, aerodromos, titulo = ler_dados(json.loads(texto_json(arq.read_bytes())))
            except Exception:
                lista, aerodromos, titulo = [], [], ""
            mem = _MEM[pais] = {"mtime": m, "lista": lista, "aerodromos": aerodromos, "titulo": titulo, "frz": {}}
        return mem


def _cruza(c, caixa, folga=0.0):
    o, s, e, n = caixa
    return not (c[2] < o - folga or c[0] > e + folga or c[3] < s - folga or c[1] > n + folga)


def zonas(pais=PAIS_PADRAO, caixa=None):
    """As zonas do país (todas, ou só as que cruzam a caixa (oeste, sul, este, norte) em graus)."""
    pais = pais_valido(pais)
    mem = _carregar(pais)
    if not mem:
        return []
    lista = mem["lista"] if caixa is None else [z for z in mem["lista"] if _cruza(z["caixa"], caixa)]
    if mem["aerodromos"] and not frz_omitidas(pais, caixa):
        if caixa is None:
            alvo = mem["aerodromos"]
        else:
            folga = 7000 / 111000.0 / max(math.cos(math.radians((caixa[1] + caixa[3]) / 2)), 0.2)
            alvo = [a for a in mem["aerodromos"] if _cruza([a["lon"], a["lat"], a["lon"], a["lat"]], caixa, folga)]
        for a in alvo:
            chave = a["codigo"] + "|" + a["tipo"]
            with TRAVA_ZONAS:
                frz = mem["frz"].get(chave)
                if frz is None:
                    frz = mem["frz"][chave] = frz_aerodromo(a)
            lista = lista + (frz if caixa is None else [z for z in frz if _cruza(z["caixa"], caixa)])
    return lista


LARGURA_MAX_FRZ = 4.0    # graus: numa vista mais larga as FRZ não se calculam (seriam milhares, ilegíveis)


def frz_omitidas(pais, caixa):
    """Numa caixa muito larga (país inteiro) não se mandam as FRZ dos aeródromos."""
    return caixa is not None and (caixa[2] - caixa[0] > LARGURA_MAX_FRZ or caixa[3] - caixa[1] > LARGURA_MAX_FRZ)


def estado(pais=PAIS_PADRAO):
    pais = pais_valido(pais)
    f = fonte(pais)
    info = {"pais": pais, "fonte": {k: f.get(k) for k in ("pais", "nome", "entidade", "url", "formato", "licenca")}}
    mem = _carregar(pais)
    if not mem:
        return {**info, "existe": False, "n": 0}
    return {**info, "existe": True, "n": len(mem["lista"]), "versao": mem.get("titulo") or "",
            "data": datetime.fromtimestamp(arquivo(pais).stat().st_mtime).strftime("%Y-%m-%d"),
            "aerodromos": len(mem["aerodromos"])}


def instalar(pais, bruto):
    """Valida um ficheiro de zonas (ED-269, ED-318 ou o do Brasil) e passa a usá-lo no país. Devolve o n.º de zonas."""
    pais = pais_valido(pais)
    try:
        lista, aerodromos, _ = ler_dados(json.loads(texto_json(bruto)))
    except Exception:
        raise ValueError(idioma.t("O ficheiro não é um JSON de zonas geográficas UAS (ED-269 ou ED-318).")) from None
    if not lista and not aerodromos:
        raise ValueError(idioma.t("O ficheiro não tem zonas geográficas UAS (ED-269 ou ED-318)."))
    PASTA_DADOS.mkdir(parents=True, exist_ok=True)
    arq = arquivo(pais)
    tmp = arq.with_suffix(".tmp")
    tmp.write_bytes(bruto)
    os.replace(tmp, arq)
    return len(lista) + len(aerodromos)


def _descarregar(url, timeout=120):
    import urllib.request

    pedido = urllib.request.Request(url, headers={"User-Agent": "Vertice"})
    with urllib.request.urlopen(pedido, timeout=timeout) as r:
        return r.read()


def atualizar(pais):
    """Descarrega as zonas do país da fonte da lista. (código HTTP, resposta)"""
    pais = pais_valido(pais)
    f = fonte(pais)
    if not f.get("url"):
        return 400, {"erro": idioma.t("{pais}: não há endereço para descarregar ({ficheiro}).", pais=f.get('nome') or pais, ficheiro=f.get('licenca') or 'importe o ficheiro')}
    try:
        bruto = construir_br(f["url"]) if f.get("formato") == "decea" else _descarregar(f["url"])
        n = instalar(pais, bruto)
    except ValueError as e:
        return 502, {"erro": idioma.t("{pais} respondeu com um ficheiro inesperado. {erro}", pais=f.get('entidade') or pais, erro=e)}
    except Exception as e:
        return 502, {"erro": idioma.t("Não consegui descarregar as zonas de {pais}: {erro}", pais=f.get('entidade') or pais, erro=e)}
    return 200, {"ok": True, **estado(pais), "n": n}


# ---------------------------------------------------------------- Brasil: DECEA (GeoAISWEB)
CAMADAS_BR = {"eac_p": "P", "eac_r": "R", "eac_d": "D", "CTR": "CTR", "ATZ": "ATZ"}
TIPO_EAC = {"P": ("PROHIBITED", "Espaço aéreo proibido"), "R": ("REQ_AUTHORISATION", "Espaço aéreo restrito"),
            "D": ("CONDITIONAL", "Espaço aéreo perigoso"), "CTR": ("REQ_AUTHORISATION", "Zona de controlo (CTR)"),
            "ATZ": ("REQ_AUTHORISATION", "Zona de tráfego de aeródromo (ATZ)")}


def _wfs(url, camada, timeout=180):
    q = f"{url}?service=WFS&version=1.0.0&request=GetFeature&outputFormat=application/json&typeName=ICA:{camada}"
    return json.loads(texto_json(_descarregar(q, timeout)))


def _aneis_geojson(geo):
    t = (geo or {}).get("type")
    if t == "Polygon":
        return [_aneis_poligono(geo.get("coordinates"))]
    if t == "MultiPolygon":
        return [_aneis_poligono(p) for p in geo.get("coordinates") or []]
    return []


def zonas_espaco_br(camadas):
    """Os espaços aéreos (P, R, D, CTR, ATZ) do WFS -> zonas. camadas: {sigla: GeoJSON}."""
    out = []
    for sigla, dados in camadas.items():
        restricao, tipo_txt = TIPO_EAC[sigla]
        for f in dados.get("features") or []:
            p = f.get("properties") or {}
            if sigla in ("CTR", "ATZ"):
                codigo, nome = p.get("ident") or "", p.get("nam") or ""
                inf, sup = p.get("lowerlimi1"), p.get("upperlimit")
                uom = p.get("uplimituni") or "FT"
                ref_inf, ref_sup = p.get("codedistv1") or "SFC", p.get("codedistve") or "MSL"
            else:
                codigo, nome = p.get("id") or "", p.get("nome") or ""
                inf, sup = p.get("lowerlimit"), p.get("upperlimit")
                uom = p.get("uom_llimit") or p.get("uom_ulimit") or "FT"
                ref_inf, ref_sup = "SFC", ""
            for k, aneis in enumerate(_aneis_geojson(f.get("geometry"))):
                if not aneis:
                    continue
                out.append({"id": f"BR-{sigla}-{codigo}#{k}", "codigo": codigo, "nome": f"{codigo} {nome}".strip(),
                            "restricao": restricao, "restricao_txt": RESTRICOES[restricao], "cor": CORES_RESTRICAO[restricao],
                            "razao": tipo_txt, "mensagem": p.get("observacao") or "", "inferior": inf, "superior": sup,
                            "ref_inf": ref_inf, "ref_sup": ref_sup, "uom": uom, "inferior_m": _em_metros(inf, uom),
                            "permanente": True, "inicio": str(p.get("efetivacao") or p.get("effectived") or "")[:10], "fim": "",
                            "autoridade": "DECEA", "contacto": "", "aproximada": False, "nota": NOTA_BR,
                            "aneis": aneis, "caixa": _caixa(aneis)})
    return out


def aerodromos_br(pontos, pistas):
    """Aeródromos e helipontos (pontos do WFS) com as pistas (polígonos) de cada um -> lista compacta."""
    por_pk = {}
    for f in pistas.get("features") or []:
        p = f.get("properties") or {}
        for aneis in _aneis_geojson(f.get("geometry")):
            if aneis and p.get("airport_pk") is not None:
                por_pk.setdefault(int(p["airport_pk"]), []).append(aneis[0])
    out = []
    for f in pontos.get("features") or []:
        p = f.get("properties") or {}
        try:
            lon, lat = float(p.get("longitude_dec")), float(p.get("latitude_dec"))
        except (TypeError, ValueError):
            c = (f.get("geometry") or {}).get("coordinates") or [None, None]
            if c[0] is None:
                continue
            lon, lat = float(c[0]), float(c[1])
        tipo = "HP" if str(p.get("tipo") or "").upper() == "HP" else "AD"
        pk = p.get("airport_pk")
        out.append({"codigo": p.get("localidade_id") or p.get("ciad") or "", "nome": p.get("nome") or "", "tipo": tipo,
                    "lon": round(lon, 6), "lat": round(lat, 6), "cidade": p.get("cidade") or "", "uf": p.get("uf") or "",
                    "pistas": por_pk.get(int(pk), []) if (tipo == "AD" and pk is not None) else []})
    return out


def construir_br(url):
    """Descarrega do GeoAISWEB e devolve os bytes do ficheiro do Brasil (formato próprio, compacto)."""
    camadas = {sigla: _wfs(url, nome) for nome, sigla in CAMADAS_BR.items()}
    zs = zonas_espaco_br(camadas)
    ads = aerodromos_br(_wfs(url, "airport_heliport"), _wfs(url, "runway_v2"))
    if not zs or not ads:
        raise ValueError(idioma.t("O GeoAISWEB não devolveu os espaços aéreos ou os aeródromos."))
    dados = {"formato": "vertice-decea", "descricao": f"DECEA (GeoAISWEB) {datetime.now():%Y-%m-%d} + FRZ da ICA 100-40/2026",
             "zonas": zs, "aerodromos": ads}
    return json.dumps(dados, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


# ---------------------------------------------------------------- FRZ da ICA 100-40/2026 (operação padrão / aerolevantamento)
# (setor, altura máxima em pés, raio exterior em metros); a zona aplica-se acima da altura máxima do anel.
ZEA = [("A", 0, 1740), ("B", 100, 2350), ("C", 200, 2960), ("D", 300, 3570)]
ZAD = [("F", 0, 3550), ("G", 100, 4480), ("H", 200, 5400), ("I", 300, 6320)]
ZEH = [("A", 0, 1740), ("B", 100, 2350), ("C", 200, 2960), ("D", 300, 3570)]
CORES_FRZ = {0: "C00000", 100: "FF2020", 200: "FFA500", 300: "FFE600"}
ZAD_ANGULO = 20.0     # graus, para cada lado do eixo da pista
ZAD_RECUO = 300.0     # m: o vértice do cone fica a 300 m da cabeceira


def _eixo_pista(anel, para):
    """Pontas do eixo de uma pista (polígono) no plano local: o eixo principal dos vértices."""
    pts = [para(p) for p in anel[:-1] if p] or [para(anel[0])]
    n = len(pts)
    cx, cy = sum(p[0] for p in pts) / n, sum(p[1] for p in pts) / n
    sxx = sum((p[0] - cx) ** 2 for p in pts)
    syy = sum((p[1] - cy) ** 2 for p in pts)
    sxy = sum((p[0] - cx) * (p[1] - cy) for p in pts)
    ang = 0.5 * math.atan2(2 * sxy, sxx - syy)
    ux, uy = math.cos(ang), math.sin(ang)
    t = [(p[0] - cx) * ux + (p[1] - cy) * uy for p in pts]
    return (cx + ux * min(t), cy + uy * min(t)), (cx + ux * max(t), cy + uy * max(t))


def _setor(apice, u, raio, n=12):
    """Cone de ±ZAD_ANGULO a partir do ápice, na direção u, até ao raio (plano local)."""
    base = math.atan2(u[1], u[0])
    pts = [apice]
    for k in range(n + 1):
        a = base + math.radians(-ZAD_ANGULO + 2 * ZAD_ANGULO * k / n)
        pts.append((apice[0] + raio * math.cos(a), apice[1] + raio * math.sin(a)))
    pts.append(apice)
    return pts


def frz_aerodromo(a):
    """As FRZ de um aeródromo ou heliponto (zonas da lista), calculadas num plano local à volta dele."""
    from osgeo import ogr

    ogr.UseExceptions()
    lon0, lat0 = a["lon"], a["lat"]
    kx, ky = 111320.0 * math.cos(math.radians(lat0)), 110540.0
    para = lambda p: ((p[0] - lon0) * kx, (p[1] - lat0) * ky)
    de = lambda x, y: [round(lon0 + x / kx, 6), round(lat0 + y / ky, 6)]

    def pol(pts):
        r = ogr.Geometry(ogr.wkbLinearRing)
        for x, y in pts:
            r.AddPoint_2D(x, y)
        g = ogr.Geometry(ogr.wkbPolygon)
        g.AddGeometry(r)
        return g

    def aneis_de(g):
        out = []
        if g is None or g.IsEmpty():
            return out
        partes = [g] if g.GetGeometryType() in (ogr.wkbPolygon, ogr.wkbPolygon25D) else [g.GetGeometryRef(i) for i in range(g.GetGeometryCount())]
        for p in partes:
            if p.GetGeometryType() not in (ogr.wkbPolygon, ogr.wkbPolygon25D):
                continue
            aneis = [[de(x, y) for x, y, *_ in p.GetGeometryRef(i).GetPoints()] for i in range(p.GetGeometryCount())]
            if aneis and len(aneis[0]) >= 4:
                out.append(aneis)
        return out

    heli = a["tipo"] == "HP"
    eixos = [] if heli else [_eixo_pista(p, para) for p in a.get("pistas") or [] if len(p) >= 4]
    if eixos:
        nucleo = ogr.Geometry(ogr.wkbMultiLineString)
        for p1, p2 in eixos:
            ln = ogr.Geometry(ogr.wkbLineString)
            ln.AddPoint_2D(*p1)
            ln.AddPoint_2D(*p2)
            nucleo.AddGeometry(ln)
    else:
        nucleo = ogr.Geometry(ogr.wkbPoint)
        nucleo.AddPoint_2D(0.0, 0.0)
    aprox = not heli and not eixos
    rotulo = "heliponto" if heli else "aeródromo"
    nome = f"{a['codigo']} {a['nome']}".strip()
    zonas_out = []

    def juntar(setor, ft, geom, grupo, ident=""):
        restricao = "PROHIBITED" if ft == 0 else "REQ_AUTHORISATION"
        txt = "altura máx. 0 ft" if ft == 0 else f"altura máx. {ft} ft ({round(ft * PE)} m)"
        for k, aneis in enumerate(aneis_de(geom)):
            zonas_out.append({
                "id": f"BR-FRZ-{a['codigo']}-{a['tipo']}-{grupo}{ident}{setor}#{k}", "codigo": a["codigo"],
                "nome": f"FRZ {nome} — {grupo} {setor}: {txt}", "restricao": restricao,
                "restricao_txt": RESTRICOES[restricao], "cor": CORES_FRZ[ft],
                "razao": f"Zona de restrição de voo do {rotulo} (ICA 100-40/2026)", "mensagem": "",
                "inferior": ft, "superior": None, "ref_inf": "AGL", "ref_sup": "", "uom": "FT", "inferior_m": round(ft * PE, 1),
                "permanente": True, "inicio": "", "fim": "", "autoridade": "DECEA", "contacto": "",
                "aproximada": aprox, "nota": NOTA_BR + (" Aeródromo sem pista publicada: anéis à volta do ponto, sem cones de aproximação." if aprox else ""),
                "aneis": aneis, "caixa": _caixa(aneis)})

    anterior = None
    for setor, ft, raio in (ZEH if heli else ZEA):
        g = nucleo.Buffer(raio, 8)
        juntar(setor, ft, g if anterior is None else g.Difference(anterior), "ZEH" if heli else "ZEA")
        anterior = g
    for j, (p1, p2) in enumerate(eixos):                              # cones de aproximação nas duas cabeceiras
        L = math.hypot(p2[0] - p1[0], p2[1] - p1[1]) or 1.0
        u = ((p2[0] - p1[0]) / L, (p2[1] - p1[1]) / L)
        for c, (cab, d) in enumerate(((p2, u), (p1, (-u[0], -u[1])))):
            apice = (cab[0] + d[0] * ZAD_RECUO, cab[1] + d[1] * ZAD_RECUO)
            anterior = None
            for setor, ft, raio in ZAD:
                g = pol(_setor(apice, d, raio))
                juntar(setor, ft, g if anterior is None else g.Difference(anterior), "ZAD", f"{j}{c}")
                anterior = g
    return zonas_out
