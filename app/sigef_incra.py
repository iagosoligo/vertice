r"""sigef_incra.py — Separador SIGEF: o que vem do INCRA pela internet e dos memoriais certificados.

- pesquisar no GeoPortal do INCRA (WFS, camada SIGEF): código do imóvel (SNCR, 13 algarismos), código da parcela
  (o da certificação, UUID), matrícula, nome do imóvel, ou uma coordenada "lat, lon";
- baixar as parcelas certificadas de uma área (a vista do mapa ou à volta de um resultado) e juntá-las às que o projeto
  já tem (sigef_certificadas.json, as mesmas da importação de ficheiros);
- ler o memorial descritivo em PDF gerado pelo SIGEF (ReportLab, letras normais: chega um leitor mínimo, sem bibliotecas):
  dá os códigos e as altitudes dos vértices, que o WFS não tem; liga-se à parcela pelo código da certificação;
- juntar os vértices de uma parcela certificada aos pontos do projeto (com o código como número, quando se sabe).
O WFS só tem os polígonos (coordenadas iguais às do memorial, pela mesma ordem). A consulta do SIGEF pede login gov.br.
"""
import base64
import idioma
import json
import math
import re
import zlib
from pathlib import Path

import projeto_dados
import sigef

WFS = sigef.WFS_INCRA
CAMADA = sigef.CAMADA_INCRA
CAMPOS_LISTA = "nome_area,codigo_imovel,parcela_codigo,registro_matricula,municipio_id,uf_id,area_hectares,status,natureza"
UF = {11: "RO", 12: "AC", 13: "AM", 14: "RR", 15: "PA", 16: "AP", 17: "TO", 21: "MA", 22: "PI", 23: "CE", 24: "RN", 25: "PB",
      26: "PE", 27: "AL", 28: "SE", 29: "BA", 31: "MG", 32: "ES", 33: "RJ", 35: "SP", 41: "PR", 42: "SC", 43: "RS", 50: "MS",
      51: "MT", 52: "GO", 53: "DF"}
RE_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
RE_COORD = re.compile(r"^\s*(-?\d{1,2}(?:[.,]\d+)?)\s*[;,\s]\s*(-?\d{1,3}(?:[.,]\d+)?)\s*$")
RE_COD_VERT = re.compile(r"^[A-Z0-9]{3,4}-[MPV]-\d{4,5}$")


# ---------------------------------------------------------------- WFS
def _wfs(params, timeout=120):
    import urllib.error
    import urllib.parse
    import urllib.request

    base = {"service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeNames": CAMADA,
            "outputFormat": "application/json", "srsName": "EPSG:4674"}
    url = WFS + "?" + urllib.parse.urlencode({**base, **params})
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Vertice"}), timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8")), None
    except urllib.error.HTTPError as e:
        return None, idioma.t("O GeoPortal do INCRA respondeu com erro {codigo}. Tente mais tarde.", codigo=e.code)
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        return None, idioma.t("Não foi possível falar com o GeoPortal do INCRA ({motivo}). Verifique a internet.", motivo=getattr(e, 'reason', e))
    except ValueError:
        return None, idioma.t("O GeoPortal do INCRA não devolveu dados válidos. Tente mais tarde.")


def _cql_texto(s):
    return "'" + str(s).replace("'", "''") + "'"


def epsg_utm_sirgas(lon, lat):
    """SIRGAS 2000 / UTM do fuso do ponto (31960 + fuso no hemisfério sul, 31954 + fuso no norte)."""
    fuso = int((lon + 180) // 6) + 1
    return (31960 if lat < 0 else 31954) + fuso


def _epsg_brasileiro(epsg):
    return 31954 <= epsg <= 31985 or epsg in (4674, 5880, 5641) or 29168 <= epsg <= 29195 or 32718 <= epsg <= 32725


def _projeto_vazio(pid):
    if projeto_dados.ler_pontos(pid).get("pontos"):
        return False
    sig = sigef._ler(sigef._arq_sigef(pid), {}) or {}
    if sig.get("vertices"):
        return False
    pj = sigef._ler(projeto_dados.arq(pid, "projeto"), {})
    return not pj.get("nuvens")


def _garantir_epsg(pid, lon, lat):
    """Projeto vazio com um sistema que não é do Brasil (o padrão é o PT-TM06): passa para o UTM SIRGAS 2000 do sítio.
    Devolve (epsg, mensagem ou None)."""
    epsg = sigef._epsg(pid)
    if _epsg_brasileiro(epsg) or not _projeto_vazio(pid):
        return epsg, None
    novo = epsg_utm_sirgas(lon, lat)
    arq = projeto_dados.arq(pid, "projeto")
    pj = sigef._ler(arq, {})
    pj["epsg"] = novo
    projeto_dados._gravar_json(arq, pj)
    fuso = novo - (31960 if lat < 0 else 31954)
    return novo, idioma.t("O sistema de coordenadas do projeto passou a ser {sistema} (EPSG {epsg}).",
                          sistema=f"SIRGAS 2000 / UTM {fuso}{'S' if lat < 0 else 'N'}", epsg=novo)


def _feicoes(geojson, epsg):
    """GeoJSON (EPSG 4674) → [{"props", "aneis"}] no sistema do projeto."""
    from osgeo import ogr, osr

    origem = osr.SpatialReference(); origem.ImportFromEPSG(4674)
    destino = osr.SpatialReference(); destino.ImportFromEPSG(int(epsg))
    for s in (origem, destino):
        s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    ct = osr.CoordinateTransformation(origem, destino)
    out = []
    for f in geojson.get("features") or []:
        g = f.get("geometry")
        if not g:
            continue
        aneis = sigef._aneis(ogr.CreateGeometryFromJson(json.dumps(g)), ct)
        if aneis:
            props = {k: (v if isinstance(v, (int, float, str)) or v is None else str(v)) for k, v in (f.get("properties") or {}).items()}
            out.append({"props": props, "aneis": aneis})
    return out


def _juntar(pid, novas, fonte):
    """Junta parcelas às certificadas do projeto (a mesma parcela, pelo parcela_codigo, é substituída mas guarda o que
    se leu do memorial). Devolve (acrescentadas, total)."""
    arq = sigef._arq_sigef(pid, "sigef_certificadas.json")
    dados = sigef._certificadas_no_sistema_atual(pid, sigef._ler(arq, {})) if arq.is_file() else {}
    feicoes = dados.get("feicoes") or []
    if dados and dados.get("epsg") and int(dados["epsg"]) != sigef._epsg(pid):
        feicoes = []                       # o sistema do projeto mudou: as antigas já não batem certo
    por_cod = {f["props"].get("parcela_codigo"): i for i, f in enumerate(feicoes) if f.get("props", {}).get("parcela_codigo")}
    n = 0
    for f in novas:
        cod = f["props"].get("parcela_codigo")
        if cod and cod in por_cod:
            antiga = feicoes[por_cod[cod]]
            for k in ("vertices", "memorial"):
                if k in antiga:
                    f[k] = antiga[k]
            feicoes[por_cod[cod]] = f
        else:
            if cod:
                por_cod[cod] = len(feicoes)
            feicoes.append(f)
            n += 1
    feicoes = feicoes[-sigef.MAX_CERTIFICADAS:]
    campos = list(dict.fromkeys([c for f in feicoes for c in f["props"]]))
    sigef._gravar_simples(arq, {"fonte": fonte, "importado_em": sigef._agora(), "epsg": sigef._epsg(pid), "campos": campos,
                                "feicoes": feicoes, "recortado": True, "cortadas": False})
    return n, len(feicoes)


def _caixa_geo(pid, caixa):
    """[x0, y0, x1, y1] no sistema do projeto → (lon0, lat0, lon1, lat1)."""
    ct = sigef._transformacao(sigef._epsg(pid), 4674)
    cantos = [ct.TransformPoint(float(x), float(y))[:2] for x in (caixa[0], caixa[2]) for y in (caixa[1], caixa[3])]
    return min(c[0] for c in cantos), min(c[1] for c in cantos), max(c[0] for c in cantos), max(c[1] for c in cantos)


def _baixar_caixa_geo(pid, lon0, lat0, lon1, lat1):
    if not (-75 < lon0 < lon1 < -28 and -35 < lat0 < lat1 < 7):
        return 400, {"erro": idioma.t("A área não fica no Brasil (confira o sistema de coordenadas do projeto).")}
    if (lon1 - lon0) * (lat1 - lat0) > 0.25:          # ~ 55 × 55 km
        return 400, {"erro": idioma.t("Área grande demais: aproxime o mapa (até uns 50 km de lado).")}
    d, erro = _wfs({"count": str(sigef.MAX_CERTIFICADAS),
                    "bbox": f"{lat0:.6f},{lon0:.6f},{lat1:.6f},{lon1:.6f},urn:ogc:def:crs:EPSG::4674"}, timeout=180)
    if erro:
        return 502, {"erro": erro}
    novas = _feicoes(d, sigef._epsg(pid))
    n, total = _juntar(pid, novas, "GeoPortal do INCRA (SIGEF)")
    return 200, {"baixadas": len(novas), "novas": n, "total": total}


# ---------------------------------------------------------------- pedidos
def pesquisar(pedido):
    pid = str(pedido.get("projeto") or "")
    if not sigef._arq_sigef(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    texto = str(pedido.get("texto") or "").strip()
    if len(texto) < 3:
        return 400, {"erro": idioma.t("Escreva pelo menos 3 caracteres.")}
    m = RE_COORD.match(texto)
    if m:
        lat, lon = float(m[1].replace(",", ".")), float(m[2].replace(",", "."))
        if not (-35 < lat < 7 and -75 < lon < -28):
            return 400, {"erro": idioma.t("Coordenada fora do Brasil. Use \"latitude, longitude\" em graus decimais (ex.: -22.27, -46.63).")}
        epsg, msg = _garantir_epsg(pid, lon, lat)
        x, y, _ = sigef._transformacao(4674, epsg).TransformPoint(lon, lat)
        return 200, {"tipo": "ponto", "ponto": [x, y], "resultados": [], "aviso": msg}
    m = re.search(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", texto, re.I)
    if m:                         # o link da parcela no SIGEF (…/geo/parcela/detalhe/<código>/) ou só o código
        texto = m[0]
    so_num = re.sub(r"[.\-\s/]", "", texto)
    if RE_UUID.match(texto):
        filtro, o_que = f"parcela_codigo={_cql_texto(texto.lower())}", idioma.t("código da parcela")
    elif so_num.isdigit() and len(so_num) == 13:
        filtro, o_que = f"codigo_imovel={_cql_texto(so_num)}", idioma.t("código do imóvel (SNCR)")
    elif so_num.isdigit():
        filtro, o_que = f"registro_matricula ILIKE {_cql_texto('%' + texto + '%')}", idioma.t("matrícula")
    else:
        filtro, o_que = f"nome_area ILIKE {_cql_texto('%' + texto + '%')}", idioma.t("nome do imóvel")
    d, erro = _wfs({"count": "40", "CQL_FILTER": filtro, "propertyName": CAMPOS_LISTA + ",geometry"}, timeout=90)
    if erro:
        return 502, {"erro": erro}
    fs = [f for f in d.get("features") or [] if f.get("geometry")]
    if not fs:
        return 200, {"tipo": o_que, "resultados": [], "aviso": None}
    # sistema do projeto (um projeto vazio passa para o UTM do primeiro resultado)
    c0 = fs[0]["geometry"]["coordinates"][0][0][0]
    epsg, msg = _garantir_epsg(pid, c0[0], c0[1])
    feicoes = _feicoes({"features": fs}, epsg)
    nomes = _municipios({f["props"].get("municipio_id") for f in feicoes})
    res = []
    for f in feicoes:
        xs = [p[0] for a in f["aneis"] for p in a]; ys = [p[1] for a in f["aneis"] for p in a]
        p = f["props"]
        res.append({"nome": p.get("nome_area") or "(sem nome)", "codigo_imovel": p.get("codigo_imovel"),
                    "parcela_codigo": p.get("parcela_codigo"), "matricula": p.get("registro_matricula"),
                    "area_ha": p.get("area_hectares"), "status": p.get("status"),
                    "municipio": nomes.get(p.get("municipio_id")) or UF.get(p.get("uf_id"), ""),
                    "caixa": [min(xs), min(ys), max(xs), max(ys)]})
    return 200, {"tipo": o_que, "resultados": res, "mais": len(fs) >= 40, "aviso": msg}


def _municipios(ids):
    """Nomes dos municípios (IBGE), para a lista de resultados; sem internet fica só a UF."""
    import urllib.request

    ids = [str(int(i)) for i in ids if i]
    if not ids:
        return {}
    try:
        url = "https://servicodados.ibge.gov.br/api/v1/localidades/municipios/" + "|".join(ids)
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Vertice"}), timeout=8) as r:
            d = json.loads(r.read().decode("utf-8"))
        d = d if isinstance(d, list) else [d]
        return {int(m["id"]): f'{m["nome"]}-{m["microrregiao"]["mesorregiao"]["UF"]["sigla"]}' for m in d if m.get("id")}
    except Exception:
        return {}


def baixar_area(pedido):
    """Parcelas certificadas numa caixa do sistema do projeto ([x0, y0, x1, y1]: a vista do mapa ou um resultado)."""
    pid = str(pedido.get("projeto") or "")
    if not sigef._arq_sigef(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    try:
        caixa = [float(v) for v in pedido.get("caixa")][:4]
        margem = float(pedido.get("margem") or 0)
    except (TypeError, ValueError):
        return 400, {"erro": idioma.t("Área inválida.")}
    if len(caixa) != 4 or not all(math.isfinite(v) for v in caixa):
        return 400, {"erro": idioma.t("Área inválida.")}
    caixa = [caixa[0] - margem, caixa[1] - margem, caixa[2] + margem, caixa[3] + margem]
    return _baixar_caixa_geo(pid, *_caixa_geo(pid, caixa))


# ---------------------------------------------------------------- memorial descritivo em PDF (do SIGEF)
_OCT = re.compile(rb"\\([0-7]{1,3})")
_ESC = re.compile(rb"\\(.)", re.S)


def textos_pdf(dados: bytes):
    """Os textos de um PDF simples (ReportLab, letras Type1 com WinAnsi), pela ordem em que estão desenhados."""
    out = []
    for m in re.finditer(rb"<<(.*?)>>\s*stream\r?\n(.*?)endstream", dados, re.S):
        dic, s = m.group(1), m.group(2)
        try:
            if b"ASCII85" in dic:
                s = s.strip()
                s = s[:-2] if s.endswith(b"~>") else s
                s = base64.a85decode(re.sub(rb"\s", b"", s), adobe=False)
            if b"Flate" in dic:
                s = zlib.decompress(s)
        except Exception:
            continue
        if b"BT" not in s:
            continue
        for t in re.finditer(rb"\(((?:\\.|[^\\)])*)\)\s*Tj", s, re.S):
            b = _OCT.sub(lambda x: bytes([int(x.group(1), 8) & 255]), t.group(1))
            out.append(_ESC.sub(rb"\1", b).decode("cp1252", "replace"))
    return out


def _gms(s):
    m = re.match(r"\s*(-?)(\d+)°\s*(\d+)'\s*([\d,.]+)\"", s)
    if not m:
        return None
    v = int(m[2]) + int(m[3]) / 60 + float(m[4].replace(",", ".")) / 3600
    return -v if m[1] else v


def ler_memorial_texto(t):
    """Lista de textos do memorial → {"certificacao", "cabecalho": {...}, "vertices": [{codigo, lat, lon, h, conf}]}."""
    cab = {}
    rotulos = {"Denominação:": "denominacao", "Proprietário(a):": "proprietario", "Matrícula do imóvel:": "matricula",
               "CPF:": "cpf", "CNPJ:": "cpf", "Código INCRA/SNCR:": "codigo_imovel", "Município/UF:": "municipio",
               "Área (Sistema Geodésico Local):": "area", "Perímetro (m):": "perimetro", "Natureza da Área:": "natureza"}
    for i, s in enumerate(t[:-1]):
        k = rotulos.get(s.strip())
        if k and k not in cab:
            cab[k] = t[i + 1].strip()
    cert = None
    for i, s in enumerate(t):
        m = re.search(r"CERTIFICA[ÇC][ÃA]O:\s*([0-9a-f-]{36})", s, re.I)
        if m:
            cert = m[1].lower()
        elif s.strip().upper().startswith("CERTIFICA") and i + 1 < len(t) and RE_UUID.match(t[i + 1].strip()):
            cert = t[i + 1].strip().lower()
    vertices, vistos = [], set()
    for i in range(len(t) - 7):
        cod = t[i].strip()
        if not RE_COD_VERT.match(cod) or not RE_COD_VERT.match(t[i + 4].strip()):
            continue
        lon, lat = _gms(t[i + 1]), _gms(t[i + 2])
        try:
            h = float(t[i + 3].strip().replace(".", "").replace(",", "."))
        except ValueError:
            continue
        if lon is None or lat is None or cod in vistos:
            continue
        vistos.add(cod)
        vertices.append({"codigo": cod, "lon": lon, "lat": lat, "h": h, "conf": t[i + 7].strip()})
    return {"certificacao": cert, "cabecalho": cab, "vertices": vertices}


def _escolher_pdf():
    import servidor

    if not servidor.TRAVA_DIALOGO.acquire(blocking=False):
        return None, idioma.t("A janela de escolha já está aberta (veja na barra de tarefas).")
    try:
        import tkinter as tk
        from tkinter import filedialog

        raiz = tk.Tk(); raiz.withdraw(); raiz.attributes("-topmost", True)
        caminho = filedialog.askopenfilename(parent=raiz, title="Memorial descritivo do SIGEF (PDF)",
                                             filetypes=[("Memorial do SIGEF (PDF)", "*.pdf"), ("Todos os arquivos", "*.*")])
        raiz.destroy()
    finally:
        servidor.TRAVA_DIALOGO.release()
    return caminho or None, None


def _anexar(pid, alvo, verts, origem, props_novas=None):
    """Junta os dados dos vértices (de um memorial ou dos CSV do SIGEF) à parcela certificada `alvo` (parcela_codigo).
    verts: [{codigo, lon, lat, h, e opcionalmente metodo, tipo, sig {lon, lat, h}, limite, conf}] pela ordem da parcela.
    Se o projeto não tem a parcela, vai buscá-la ao INCRA; sem internet, a que tem mais vértices no mesmo sítio; se nem
    assim, entra com o anel destes vértices. Devolve (código HTTP, resposta)."""
    arq = sigef._arq_sigef(pid, "sigef_certificadas.json")
    _, aviso_epsg = _garantir_epsg(pid, verts[0]["lon"], verts[0]["lat"])      # projeto vazio: UTM do sítio
    dados = sigef._certificadas_no_sistema_atual(pid, sigef._ler(arq, {})) if arq.is_file() else {}
    feicoes = dados.get("feicoes") or []
    if aviso_epsg:
        dados, feicoes = {}, []                       # as que lá estavam eram de outro sistema
    idx = next((i for i, f in enumerate(feicoes) if alvo and f["props"].get("parcela_codigo") == alvo), None)
    ct = sigef._transformacao(4674, sigef._epsg(pid))
    pts = [ct.TransformPoint(v["lon"], v["lat"])[:2] for v in verts]
    if idx is None and alvo:
        d, erro = _wfs({"CQL_FILTER": f"parcela_codigo={_cql_texto(alvo)}"}, timeout=60)
        if d and d.get("features"):
            _juntar(pid, _feicoes(d, sigef._epsg(pid)), "GeoPortal do INCRA (SIGEF)")
            dados = sigef._certificadas_no_sistema_atual(pid, sigef._ler(arq, {})); feicoes = dados.get("feicoes") or []
            idx = next((i for i, f in enumerate(feicoes) if f["props"].get("parcela_codigo") == alvo), None)
    if idx is None:          # sem internet ou parcela que o WFS não tem: a que tem mais vértices em comum
        melhor = (0, None)
        for i, f in enumerate(feicoes):
            anel = [q for a in f["aneis"] for q in a]
            n = sum(any(abs(q[0] - x) < 0.05 and abs(q[1] - y) < 0.05 for q in anel) for x, y in pts)
            melhor = max(melhor, (n, i), key=lambda z: z[0])
        idx = melhor[1] if melhor[0] >= 3 else None
    vertices = []
    for v, (x, y) in zip(verts, pts):
        w = {"codigo": v["codigo"], "h": v.get("h"), "e": round(x, 4), "n": round(y, 4)}
        for k in ("metodo", "tipo", "sig", "limite", "conf"):
            if v.get(k) not in (None, "", {}):
                w[k] = v[k]
        vertices.append(w)
    if idx is None:
        # a parcela não está no projeto: entra só com o anel destes vértices
        f = {"props": {"parcela_codigo": alvo, **(props_novas or {})},
             "aneis": [[[v["e"], v["n"]] for v in vertices] + [[vertices[0]["e"], vertices[0]["n"]]]]}
        feicoes.append(f); idx = len(feicoes) - 1
    f = feicoes[idx]
    anel = [q for a in f["aneis"] for q in a]
    desvio = max(min(math.hypot(q[0] - v["e"], q[1] - v["n"]) for q in anel) for v in vertices)
    f["vertices"] = vertices
    f["memorial"] = {"lido_em": sigef._agora(), **origem}
    dados["feicoes"] = feicoes
    dados.setdefault("epsg", sigef._epsg(pid))
    dados["campos"] = list(dict.fromkeys([c for g in feicoes for c in g["props"]]))
    sigef._gravar_simples(arq, dados)
    return 200, {"i": idx, "vertices": len(vertices), "desvio_max_m": round(desvio, 3), "certificacao": alvo,
                 "completos": all(v.get("metodo") and v.get("sig") for v in vertices), "aviso": aviso_epsg}


def ler_memorial(pedido):
    """Lê um memorial do SIGEF (PDF) e junta os códigos e as altitudes à parcela certificada dele (pelo código da
    certificação; se o projeto ainda não a tem, vai buscá-la ao INCRA). Os vértices emparelham-se pelas coordenadas."""
    pid = str(pedido.get("projeto") or "")
    if not sigef._arq_sigef(pid, "sigef_certificadas.json"):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    caminho = pedido.get("caminho")
    if not caminho:
        caminho, erro = _escolher_pdf()
        if erro:
            return 409, {"erro": erro}
        if not caminho:
            return 200, {"cancelado": True}
    try:
        mem = ler_memorial_texto(textos_pdf(Path(caminho).read_bytes()))
    except OSError as e:
        return 400, {"erro": idioma.t("Não foi possível ler o arquivo: {e}", e=e)}
    if len(mem["vertices"]) < 3:
        return 400, {"erro": idioma.t("Não encontrei a tabela de vértices. É o memorial descritivo gerado pelo SIGEF (PDF)?")}
    cab = mem["cabecalho"]
    codigo, r = _anexar(pid, pedido.get("parcela_codigo") or mem["certificacao"], mem["vertices"],
                        {"arquivo": Path(caminho).name, **cab},
                        {"nome_area": cab.get("denominacao"), "codigo_imovel": cab.get("codigo_imovel"),
                         "registro_matricula": cab.get("matricula")})
    if codigo == 200:
        r["denominacao"] = cab.get("denominacao")
    return codigo, r


# ---------------------------------------------------------------- CSV do SIGEF (exportação de uma parcela)
# Consulta de Parcelas do SIGEF → Vértices / Limites (CSV, separado por ";", com cabeçalho):
#   vértices: QRCODE;CODIGO;METODO_POSICIONAMENTO;TIPO_VERTICE;SIGMA_X;SIGMA_Y;SIGMA_Z;LADO;INDICE;X;Y;Z;GEOMETRIA_WKT
#   limites:  QRCODE;DO_VERTICE;AO_VERTICE;TIPO;AZIMUTE;COMPRIMENTO;CONFRONTANTE_DESC;LADO;INDICE;GEOMETRIA_WKT
URL_SIGEF = "https://sigef.incra.gov.br"
ROTA_EXPORTAR = "/geo/exportar/{tipo}/csv/{codigo}/"


def _tabela_csv(texto):
    linhas = [l for l in str(texto or "").replace("\ufeff", "").splitlines() if l.strip()]
    if not linhas:
        return []
    cab = [c.strip().upper() for c in linhas[0].split(";")]
    return [dict(zip(cab, [c.strip() for c in l.split(";")])) for l in linhas[1:]]


def _num_br(t):
    t = str(t or "").strip()
    if not t:
        return None
    if "," in t:
        t = t.replace(".", "").replace(",", ".")
    try:
        return float(t)
    except ValueError:
        return None


def ler_csv_sigef(texto_vertices, texto_limites=None):
    """Os dois CSV do SIGEF → (parcela_codigo, [vértices pela ordem]) com código, coordenadas (do WKT), altitude,
    método, tipo, sigmas, e do lado que parte de cada vértice: tipo de limite e confrontante."""
    tv = _tabela_csv(texto_vertices)
    if not tv or "CODIGO" not in tv[0]:
        raise ValueError(idioma.t("Não é o CSV de vértices do SIGEF (falta a coluna CODIGO)."))
    limites = {}
    for l in _tabela_csv(texto_limites):
        if l.get("DO_VERTICE") and (l.get("LADO") or "EXTERNO").upper() == "EXTERNO":
            limites[l["DO_VERTICE"]] = l
    out, cod_parcela = [], None
    tv = [v for v in tv if (v.get("LADO") or "EXTERNO").upper() == "EXTERNO"]
    tv.sort(key=lambda v: int(_num_br(v.get("INDICE")) or 0))
    for v in tv:
        cod_parcela = cod_parcela or (v.get("QRCODE") or "").lower() or None
        m = re.search(r"POINT\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)", v.get("GEOMETRIA_WKT") or "")
        if not m:
            continue
        lim = limites.get(v.get("CODIGO")) or {}
        sig = {k: _num_br(v.get(c)) for k, c in (("lon", "SIGMA_X"), ("lat", "SIGMA_Y"), ("h", "SIGMA_Z"))}
        z = (v.get("Z") or "").strip()
        out.append({"codigo": v["CODIGO"].strip(), "lon": float(m[1]), "lat": float(m[2]),
                    "h": float(z) if re.fullmatch(r"-?\d+(\.\d+)?", z) else _num_br(z),
                    "metodo": (v.get("METODO_POSICIONAMENTO") or "").strip(), "tipo": (v.get("TIPO_VERTICE") or "").strip(),
                    "sig": {k: x for k, x in sig.items() if x is not None},
                    "limite": (lim.get("TIPO") or "").strip(), "conf": (lim.get("CONFRONTANTE_DESC") or "").strip()})
    if len(out) < 3:
        raise ValueError(idioma.t("O CSV de vértices tem menos de 3 vértices."))
    return cod_parcela, out


def aplicar_csv_sigef(pid, texto_vertices, texto_limites=None, origem="SIGEF (CSV)", alvo=None):
    try:
        cod, verts = ler_csv_sigef(texto_vertices, texto_limites)
    except ValueError as e:
        return 400, {"erro": str(e)}
    codigo, r = _anexar(pid, alvo or cod, verts, {"arquivo": origem, "limites": bool(texto_limites)})
    if codigo == 200:
        r["com_limites"] = bool(texto_limites)
    return codigo, r


def _escolher_csvs():
    import servidor

    if not servidor.TRAVA_DIALOGO.acquire(blocking=False):
        return None, idioma.t("A janela de escolha já está aberta (veja na barra de tarefas).")
    try:
        import tkinter as tk
        from tkinter import filedialog

        raiz = tk.Tk(); raiz.withdraw(); raiz.attributes("-topmost", True)
        caminhos = filedialog.askopenfilenames(
            parent=raiz, title="CSV do SIGEF: os Vértices (e, se tiver, os Limites) de uma parcela",
            filetypes=[("CSV do SIGEF", "*.csv"), ("Todos os arquivos", "*.*")])
        raiz.destroy()
    finally:
        servidor.TRAVA_DIALOGO.release()
    return list(caminhos or []), None


def importar_csv_sigef(pedido):
    """Os CSV descarregados à mão do SIGEF (Vértices e, opcionalmente, Limites; ambos vêm como exportacao.csv)."""
    pid = str(pedido.get("projeto") or "")
    if not sigef._arq_sigef(pid, "sigef_certificadas.json"):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    caminhos = pedido.get("caminhos")
    if not caminhos:
        caminhos, erro = _escolher_csvs()
        if erro:
            return 409, {"erro": erro}
        if not caminhos:
            return 200, {"cancelado": True}
    tv = tl = None
    for c in caminhos[:4]:
        try:
            b = Path(c).read_bytes()
        except OSError as e:
            return 400, {"erro": idioma.t("Não foi possível ler {nome}: {e}", nome=Path(c).name, e=e)}
        t = b.decode("utf-8", "replace") if b[:3] == b"\xef\xbb\xbf" or _utf8(b) else b.decode("cp1252", "replace")
        cab = t.split("\n", 1)[0].upper()
        if "CODIGO" in cab and "SIGMA_X" in cab:
            tv = t
        elif "DO_VERTICE" in cab:
            tl = t
    if not tv:
        return 400, {"erro": idioma.t("Não encontrei o CSV de Vértices do SIGEF entre os arquivos escolhidos.")}
    return aplicar_csv_sigef(pid, tv, tl, "SIGEF (CSV importado)", pedido.get("parcela_codigo"))


def _utf8(b):
    try:
        b.decode("utf-8")
        return True
    except UnicodeDecodeError:
        return False


# ---------------------------------------------------------------- janela do SIGEF (no programa, pywebview)
# Pedidos diretos do Python levam "Request Rejected" do firewall do INCRA, e a consulta pede um CAPTCHA (que só a
# pessoa resolve). Por isso abre-se o SIGEF numa janela do programa; depois de uma consulta, a sessão dessa janela
# deixa exportar os CSV de uma parcela, e o Vértice pede-os de dentro dela (fetch na própria página do SIGEF).
JS_EXPORTAR = """(async () => {
  const pedir = async (tipo) => {
    const r = await fetch(%s.replace("{tipo}", tipo), { credentials: "include" });
    const t = await r.text();
    return { estado: r.status, tipo: r.headers.get("content-type") || "", texto: t };
  };
  return JSON.stringify({ v: await pedir("vertice"), l: await pedir("limite") });
})()"""
URL_CONSULTA = URL_SIGEF + "/consultar/parcelas/"
TRABALHOS = {}            # pedidos à espera do CAPTCHA: id → {estado, projeto, codigo, resultado}
TRAVA_TRAB = __import__("threading").Lock()


def _janela_sigef():
    try:
        import webview
    except ImportError:
        return None, None
    for w in list(getattr(webview, "windows", []) or []):
        if getattr(w, "_vertice_sigef", False):
            return webview, w
    return webview, None


def _nova_janela(webview):
    w = webview.create_window("SIGEF (INCRA) · Vértice", URL_CONSULTA, width=1100, height=880)
    w._vertice_sigef = True
    w.events.loaded += _ao_carregar
    return w


def _pendente():
    with TRAVA_TRAB:
        abertos = [t for t in TRABALHOS.values() if t["estado"] == "pendente"]
    return abertos[-1] if abertos else None


# na página de consulta: preenche o código da parcela, mostra uma faixa e, quando o CAPTCHA está resolvido (há
# resposta do hCaptcha), carrega em Pesquisar sozinho. O CAPTCHA é sempre a pessoa que o resolve.
JS_PREENCHER = r"""(() => {
  const c = document.querySelector("#id_codigo"), f = document.querySelector("#pesquisaForm");
  if (!c || !f) return "sem formulário";
  c.value = %s;
  let faixa = document.getElementById("vertice-faixa");
  if (!faixa) {
    faixa = document.createElement("div"); faixa.id = "vertice-faixa";
    faixa.style.cssText = "position:fixed;z-index:99999;left:0;right:0;top:0;padding:10px 16px;background:#f2c200;color:#1b1f23;font:600 14px Segoe UI,Arial;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.3)";
    document.body.appendChild(faixa);
  }
  faixa.textContent = "Vértice: marque “Sou humano” (CAPTCHA). A pesquisa segue sozinha e os dados da parcela vão para o Vértice.";
  const cap = document.querySelector(".h-captcha, iframe[src*='hcaptcha']");
  (cap || c).scrollIntoView({ block: "center" });
  clearInterval(window.__verticeVigia);
  window.__verticeVigia = setInterval(() => {
    const t = document.querySelector('[name="h-captcha-response"]');
    if (t && t.value) {
      clearInterval(window.__verticeVigia);
      faixa.textContent = "Vértice: a pesquisar…";
      const b = f.querySelector('[type="submit"]');
      if (f.requestSubmit) f.requestSubmit(b || undefined); else f.submit();
    }
  }, 400);
  return "ok";
})()"""

JS_FAIXA = r"""(() => { let f = document.getElementById("vertice-faixa");
  if (!f) { f = document.createElement("div"); f.id = "vertice-faixa"; document.body.appendChild(f); }
  f.style.cssText = "position:fixed;z-index:99999;left:0;right:0;top:0;padding:10px 16px;background:%s;color:#1b1f23;font:600 14px Segoe UI,Arial;text-align:center";
  f.textContent = %s; return "ok"; })()"""


def _faixa(w, texto, cor="#7ee0a0"):
    try:
        w.evaluate_js(JS_FAIXA % (cor, json.dumps(texto)))
    except Exception:
        pass


def _ao_carregar(window):
    """Cada página que carrega na janela do SIGEF: na consulta, preenche; nos resultados, puxa os dados."""
    t = _pendente()
    if not t:
        return
    try:
        url = window.get_current_url() or ""
    except Exception:
        return
    if "/consultar/parcelas" not in url:
        return
    if "?" in url:                                    # resultados de uma pesquisa: a sessão já serve
        codigo, r = _puxar_agora(window, t["projeto"], t["codigo"])
        with TRAVA_TRAB:
            t.update(estado="feito" if codigo == 200 else "erro", resultado=r)
        if codigo == 200:
            _faixa(window, "Vértice: dados da parcela recebidos. Pode voltar ao Vértice (e deixar esta janela aberta para as próximas).")
        else:
            _faixa(window, "Vértice: " + str(r.get("erro", "não foi possível puxar os dados")), "#ff8a8a")
    else:
        try:
            window.evaluate_js(JS_PREENCHER % json.dumps(t["codigo"]))
        except Exception:
            pass


def _exportar(w, cod):
    """Os CSV de Vértices e Limites de uma parcela, pedidos de dentro da janela do SIGEF. (código, resposta|textos)"""
    import threading

    pronto, res = threading.Event(), {}

    def volta(valor):
        res["v"] = valor
        pronto.set()

    try:
        w.evaluate_js(JS_EXPORTAR % json.dumps(ROTA_EXPORTAR.replace("{codigo}", cod)), volta)
    except Exception as e:
        return 502, {"erro": idioma.t("A janela do SIGEF não respondeu ({e}). Feche-a e abra outra vez.", e=e)}
    if not pronto.wait(90):
        return 504, {"erro": idioma.t("O SIGEF não respondeu a tempo. Tente outra vez.")}
    try:
        d = json.loads(res["v"]) if isinstance(res["v"], str) else res["v"]
        if isinstance(d, str):
            d = json.loads(d)
        v, l = d["v"], d["l"]
    except (KeyError, TypeError, ValueError):
        return 502, {"erro": idioma.t("O SIGEF devolveu uma resposta inesperada.")}
    if "csv" not in (v.get("tipo") or "").lower() or "CODIGO" not in (v.get("texto") or "")[:200].upper():
        return 409, {"erro": "A sessão do SIGEF expirou.", "sessao": True}
    return 200, {"v": v["texto"], "l": l.get("texto") if "csv" in (l.get("tipo") or "").lower() else None}


def _puxar_agora(w, pid, cod):
    codigo, r = _exportar(w, cod)
    if codigo != 200:
        return codigo, r
    return aplicar_csv_sigef(pid, r["v"], r["l"], "SIGEF (pela janela do programa)", cod)


def abrir_sigef(pedido):
    """Abre (ou mostra) a janela do SIGEF no programa. O login gov.br e a sessão ficam guardados entre arranques."""
    webview, w = _janela_sigef()
    if webview is None or not getattr(webview, "windows", None):
        return 409, {"erro": "A janela do SIGEF só abre no programa (não no navegador). Aqui, consulte o SIGEF no navegador, "
                             "baixe os CSV de Vértices e Limites da parcela e use \"Importar CSV do SIGEF…\".",
                     "url": URL_CONSULTA}
    if w is None:
        _nova_janela(webview)
        return 200, {"ok": True}
    try:
        w.show(); w.restore()
    except Exception:
        pass
    return 200, {"ok": True, "ja_aberta": True}


def puxar_sigef(pedido):
    """Os dados de uma parcela (código ou link) a partir do SIGEF. Se a sessão da janela do SIGEF ainda serve, vêm logo;
    senão abre a consulta já preenchida com o código da parcela e fica à espera: a pessoa marca o CAPTCHA, a pesquisa
    segue sozinha e, quando os resultados carregam, os dados vêm. A página segue o estado em /sigef-estado."""
    import time
    import uuid

    pid = str(pedido.get("projeto") or "")
    if not sigef._arq_sigef(pid, "sigef_certificadas.json"):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    m = re.search(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", str(pedido.get("parcela") or ""), re.I)
    if not m:
        return 400, {"erro": idioma.t("Indique o código da parcela (ou cole o link dela no SIGEF).")}
    cod = m[0].lower()
    webview, w = _janela_sigef()
    if webview is None or not getattr(webview, "windows", None):
        return 409, {"erro": "Puxar do SIGEF só funciona no programa (não no navegador). Aqui, baixe no SIGEF os CSV de "
                             "Vértices e Limites da parcela e use \"Importar CSV do SIGEF…\".", "url": URL_CONSULTA}
    if w is not None:
        codigo, r = _puxar_agora(w, pid, cod)
        if codigo != 409 or not r.get("sessao"):
            return codigo, r
    # sem sessão: consulta preenchida, à espera do CAPTCHA
    tid = uuid.uuid4().hex[:12]
    with TRAVA_TRAB:
        for t in TRABALHOS.values():              # um pedido de cada vez: o anterior fica sem efeito
            if t["estado"] == "pendente":
                t.update(estado="erro", resultado={"erro": idioma.t("Substituído por outro pedido.")})
        TRABALHOS[tid] = {"estado": "pendente", "projeto": pid, "codigo": cod, "resultado": None, "criado": time.time()}
    if w is None:
        _nova_janela(webview)
    else:
        try:
            w.load_url(URL_CONSULTA); w.show(); w.restore()
        except Exception:
            _nova_janela(webview)
    return 202, {"pendente": tid}


def estado_sigef(pedido):
    import time

    with TRAVA_TRAB:
        t = TRABALHOS.get(str(pedido.get("id") or ""))
        if not t:
            return 404, {"erro": idioma.t("Pedido desconhecido.")}
        if t["estado"] == "pendente" and time.time() - t["criado"] > 15 * 60:
            t.update(estado="erro", resultado={"erro": idioma.t("Passou muito tempo sem a consulta no SIGEF. Tente outra vez.")})
        return 200, {"estado": t["estado"], "resultado": t["resultado"]}


def juntar_pontos(pedido):
    """Os vértices de uma parcela certificada passam a pontos do projeto (o código como número quando se sabe; sem
    código: INCRA-<n>, e Z=0, que o WFS não tem altitudes). Não repete pontos que já existem no mesmo sítio (1 cm)."""
    pid = str(pedido.get("projeto") or "")
    arq = sigef._arq_sigef(pid, "sigef_certificadas.json")
    if not arq or not arq.is_file():
        return 404, {"erro": idioma.t("Não há parcelas certificadas neste projeto.")}
    dados = sigef._certificadas_no_sistema_atual(pid, sigef._ler(arq, {}))
    try:
        f = (dados.get("feicoes") or [])[int(pedido.get("i"))]
    except (TypeError, ValueError, IndexError):
        return 400, {"erro": idioma.t("Parcela certificada não encontrada.")}
    info = f.get("vertices") or []
    existentes = projeto_dados.ler_pontos(pid).get("pontos", [])
    nums = {str(p.get("num")) for p in existentes}
    linhas, vistos, ja, k = [], [], 0, 0
    for anel in f["aneis"]:
        for x, y in anel:
            if any(abs(x - a) < 0.01 and abs(y - b) < 0.01 for a, b in vistos):
                continue                                  # o fecho do anel e vértices repetidos
            vistos.append((x, y))
            if any(abs(x - float(p["x"])) < 0.01 and abs(y - float(p["y"])) < 0.01 for p in existentes):
                ja += 1
                continue
            v = next((w for w in info if abs(w["e"] - x) < 0.02 and abs(w["n"] - y) < 0.02), None)
            if v and v["codigo"] not in nums:
                num = v["codigo"]
            else:
                k += 1
                while f"INCRA-{k}" in nums:
                    k += 1
                num = f"INCRA-{k}"
            nums.add(num)
            # sem o memorial não há altitude: entra 0 e a descrição di-lo (o CSV dos pontos precisa de Z)
            tem_h = bool(v) and v.get("h") is not None
            z = f'{v["h"]:.3f}' if tem_h else "0"
            linhas.append(f'{num},{x:.4f},{y:.4f},{z},{"Certificado SIGEF" if tem_h else "Certificado SIGEF (sem código nem altitude: Z=0)"}')
    if not linhas:
        return 200, {"acrescentados": 0, "ja_existiam": ja}
    nome = (f["props"].get("nome_area") or "parcela certificada")[:60]
    codigo, r = projeto_dados.importar_csv(pid, {"texto": "\n".join(linhas), "nome": f"INCRA {nome}.csv", "formato": "PENZD",
                                                 "origem": "INCRA", "repetidos": "renumerar"})
    if codigo != 200:
        return codigo, r
    return 200, {"acrescentados": r.get("acrescentados", 0) + r.get("renumerados", 0), "ja_existiam": ja,
                 "com_codigo": sum(1 for l in linhas if not l.startswith("INCRA-")), "sem_altitude": sum("Z=0" in l for l in linhas)}


ROTAS = {
    "/api/sigef/incra/pesquisar": pesquisar,
    "/api/sigef/incra/sigef-abrir": abrir_sigef,
    "/api/sigef/incra/sigef-puxar": puxar_sigef,
    "/api/sigef/incra/sigef-estado": estado_sigef,
    "/api/sigef/incra/sigef-csv": importar_csv_sigef,
    "/api/sigef/incra/baixar-area": baixar_area,
    "/api/sigef/incra/memorial": ler_memorial,
    "/api/sigef/incra/pontos": juntar_pontos,
}
