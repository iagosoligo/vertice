r"""sigef.py — Separador SIGEF (sigef.html): georreferenciamento de imóveis rurais para o INCRA (Brasil).

- credenciado (programa, não projeto): o código de 3 ou 4 caracteres vem do perfil ativo (perfil.py, ⚙) e cada
  código tem os seus contadores de M, P e V. A numeração dos vértices continua de trabalho para trabalho e nunca se
  repete: só o servidor dá números (reservar), os contadores só andam para a frente e fica o registo de cada código
  dado (%APPDATA%\Vertice\sigef_credenciado.json, do utilizador do Windows: não vai no instalador nem se perde ao
  reinstalar; apagar um perfil não apaga os contadores do código dele);
- o imóvel de cada projeto: sigef.json na pasta do projeto (vértices, parcelas, dados do imóvel);
- coordenadas: do sistema do projeto (EPSG, ex.: 31983 SIRGAS 2000 / UTM 23S) para geodésicas SIRGAS 2000 (EPSG 4674);
- parcelas já certificadas: baixa-as do WFS do GeoPortal do INCRA (camada SIGEF, só à volta do levantamento) ou
  importa o shapefile (ou .zip, KML, GeoJSON, GeoPackage) já baixado; guarda só as que ficam perto do levantamento
  (sigef_certificadas.json na pasta do projeto).
"""
import json
import idioma
import os
import re
import threading
from datetime import datetime
from pathlib import Path

import projeto_dados

PASTA_APP = Path(__file__).resolve().parent
# fora da pasta do programa: não se perde ao reinstalar nem vai no instalador/portátil para outra pessoa
PASTA_UTILIZADOR = Path(os.environ.get("APPDATA") or Path.home()) / "Vertice"
ARQ_CRED = Path(os.environ.get("VERTICE_SIGEF_CREDENCIADO") or PASTA_UTILIZADOR / "sigef_credenciado.json")   # (a variável: para ensaios)
TIPOS = ("M", "P", "V")
TRAVA_SIGEF = threading.Lock()
MARGEM_CERTIFICADAS = 5000.0      # m à volta dos pontos do projeto
MAX_CERTIFICADAS = 20000
# GeoPortal do INCRA (desde nov. 2026; o Acervo Fundiário e certificacao.incra.gov.br saíram do ar)
WFS_INCRA = "https://geoportal.incra.gov.br/geoserver/wfs"
CAMADA_INCRA = "geonode:sigef_geo"
RE_CODIGO = re.compile(r"^[A-Z0-9]{3,4}$")


def _agora():
    return datetime.now().strftime("%Y-%m-%dT%H:%M:%S")


def _ler(arq, padrao):
    try:
        return json.loads(Path(arq).read_text("utf-8"))
    except (OSError, ValueError):
        return padrao


def _gravar_simples(arq, dados):
    arq = Path(arq)
    arq.parent.mkdir(parents=True, exist_ok=True)
    tmp = arq.with_name(arq.name + ".tmp")
    tmp.write_text(json.dumps(dados, ensure_ascii=False, indent=2), "utf-8")
    tmp.replace(arq)


# ---------------------------------------------------------------- credenciado e contadores
def _ler_credenciados():
    """{"versao": 2, "codigo_v1": …, "credenciados": {código: {"nome", "proximo", "usados"}}}. O formato antigo (um só
    código) passa a este: os códigos já dados repartem-se pelo prefixo; o "codigo_v1" fica para o perfil.py saber o
    código de antes dos perfis."""
    d = _ler(ARQ_CRED, {})
    d = d if isinstance(d, dict) else {}
    if isinstance(d.get("credenciados"), dict):
        return {"versao": 2, "codigo_v1": str(d.get("codigo_v1") or ""),
                "credenciados": {str(k): v for k, v in d["credenciados"].items() if isinstance(v, dict)}}
    cod = str(d.get("codigo") or "").strip().upper()
    usados = d.get("usados") if isinstance(d.get("usados"), list) else []
    creds = {}
    for u in usados:
        pre = str((u or {}).get("codigo") or "").split("-")[0] if isinstance(u, dict) else ""
        if pre:
            creds.setdefault(pre, {"nome": "", "proximo": {}, "usados": []})["usados"].append(u)
    if cod or d:
        e = creds.setdefault(cod, {"nome": "", "proximo": {}, "usados": []})
        e["nome"] = str(d.get("nome") or "")
        e["proximo"] = d.get("proximo") if isinstance(d.get("proximo"), dict) else {}
    for e in creds.values():                       # os outros prefixos: continuam depois do maior dado
        prox = e["proximo"]
        for t in TIPOS:
            prox[t] = max(int(prox.get(t) or 1), _maior_usado(e, t) + 1)
    return {"versao": 2, "codigo_v1": cod, "credenciados": creds}


def ler_credenciado():
    """O credenciado do perfil ativo: {"codigo", "nome", "proximo": {M, P, V}, "usados"} (como antes dos perfis)."""
    import perfil
    cod = perfil.codigo_credenciado()
    c = _ler_credenciados()["credenciados"].get(cod) or {}
    prox = c.get("proximo") if isinstance(c.get("proximo"), dict) else {}
    return {"codigo": cod, "nome": str(c.get("nome") or ""),
            "proximo": {t: max(1, int(prox.get(t) or 1)) for t in TIPOS},
            "usados": c.get("usados") if isinstance(c.get("usados"), list) else []}


def _gravar_credenciado_codigo(cred):
    d = _ler_credenciados()
    d["credenciados"][cred["codigo"]] = {"nome": cred["nome"], "proximo": cred["proximo"], "usados": cred["usados"]}
    _gravar_simples(ARQ_CRED, d)


def _maior_usado(cred, tipo):
    m = 0
    for u in cred.get("usados") or []:
        if not isinstance(u, dict):
            continue
        cod = str(u.get("codigo") or "")
        partes = cod.split("-")
        if len(partes) == 3 and partes[1] == tipo and partes[2].isdigit():
            m = max(m, int(partes[2]))
    return m


def gravar_credenciado(pedido):
    with TRAVA_SIGEF:
        cred = ler_credenciado()
        if "codigo" in pedido:
            cod = str(pedido.get("codigo") or "").strip().upper()
            if cod and not RE_CODIGO.match(cod):
                return 400, {"erro": idioma.t("O código do credenciado tem 3 ou 4 letras ou algarismos (ex.: ABCD).")}
            if cod != cred["codigo"]:                  # o código é do perfil ativo; os contadores, do código
                import perfil
                perfil.definir_credenciado(cod)
                cred = ler_credenciado()
                pedido = {k: v for k, v in pedido.items() if k != "proximo"}   # os do outro código não servem
        if "nome" in pedido:
            cred["nome"] = str(pedido.get("nome") or "").strip()[:200]
        prox = pedido.get("proximo")
        if isinstance(prox, dict):
            for t in TIPOS:
                if t not in prox:
                    continue
                try:
                    n = int(prox[t])
                except (TypeError, ValueError):
                    return 400, {"erro": idioma.t("Próximo número de {tipo} inválido.", tipo=t)}
                minimo = _maior_usado(cred, t) + 1
                if n < minimo:
                    return 400, {"erro": idioma.t("O próximo {tipo} não pode ficar abaixo de {minimo}: já foi dado o {codigo} neste computador.",
                                                  tipo=t, minimo=minimo, codigo=f"{t}-{minimo - 1:05d}")}
                cred["proximo"][t] = n
        _gravar_credenciado_codigo(cred)
    return 200, {"credenciado": cred}


def reservar_codigos(pedido):
    """Dá os próximos códigos de cada tipo e avança os contadores (de uma vez, sob trava)."""
    pid = str(pedido.get("projeto") or "")
    quantos = pedido.get("quantos") if isinstance(pedido.get("quantos"), dict) else {}
    with TRAVA_SIGEF:
        cred = ler_credenciado()
        if not cred["codigo"]:
            return 400, {"erro": idioma.t("Indique primeiro o código do credenciado.")}
        dados = {}
        for t in TIPOS:
            try:
                n = int(quantos.get(t) or 0)
            except (TypeError, ValueError):
                n = 0
            if not 0 <= n <= 5000:
                return 400, {"erro": idioma.t("Quantidade de códigos inválida.")}
            lista = []
            for _ in range(n):
                cod = f"{cred['codigo']}-{t}-{cred['proximo'][t]:05d}"     # 5 algarismos, como na planilha do SIGEF
                cred["proximo"][t] += 1
                cred["usados"].append({"codigo": cod, "projeto": pid, "data": _agora()})
                lista.append(cod)
            dados[t] = lista
        _gravar_credenciado_codigo(cred)
    return 200, {"codigos": dados, "credenciado": cred}


# ---------------------------------------------------------------- dados do imóvel (por projeto)
def _arq_sigef(pid, nome="sigef.json"):
    p = projeto_dados.pasta(pid) if projeto_dados.existe(pid) else None
    return p / nome if p else None


def _epsg(pid):
    p = _ler(projeto_dados.arq(pid, "projeto"), {})
    try:
        return int(p.get("epsg") or 3763)
    except (TypeError, ValueError):
        return 3763


def _grupos_dos_pontos(pid):
    """Os grupos de pontos do projeto (os do Gabinete), com os números dos pontos de cada um, para o filtro da página."""
    try:
        import grupos
        lista = projeto_dados.ler_grupos(pid)
        if not lista:
            return []
        pts = projeto_dados.ler_pontos(pid).get("pontos", [])
        membros = grupos.avaliar(pts, lista)
        return [{"id": g["id"], "nome": g.get("nome") or g["id"], "cor": g.get("cor") or "",
                 "nums": [str(pts[i].get("num")) for i in membros.get(g["id"], [])]} for g in lista if g.get("id")]
    except Exception:          # um grupo mal escrito não pode impedir a página de abrir
        return []


def ler_projeto_sigef(pid):
    arq = _arq_sigef(pid)
    if not arq:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    ficha = _ler(projeto_dados.arq(pid, "projeto"), {})
    pontos = []
    for q in projeto_dados.ler_pontos(pid).get("pontos", []):
        try:
            pontos.append({"num": q.get("num"), "x": float(q["x"]), "y": float(q["y"]), "z": float(q.get("z") or 0),
                           "desc": q.get("desc") or "", "origem": q.get("origem") or ""})
        except (KeyError, TypeError, ValueError):
            continue
    sig = _ler(arq, {})
    return 200, {"grupos": _grupos_dos_pontos(pid),
                 "projeto": {"id": pid, "nome": ficha.get("nome") or pid, "epsg": _epsg(pid), "epsg_indicado": bool(ficha.get("epsg"))},
                 "sigef": sig if isinstance(sig, dict) else {}, "pontos": pontos, "credenciado": ler_credenciado(),
                 "tem_certificadas": bool(_arq_sigef(pid, "sigef_certificadas.json") and _arq_sigef(pid, "sigef_certificadas.json").is_file())}


def gravar_projeto_sigef(pedido):
    pid = str(pedido.get("projeto") or "")
    arq = _arq_sigef(pid)
    if not arq:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    sig = pedido.get("sigef")
    if not isinstance(sig, dict) or not isinstance(sig.get("vertices", {}), dict) or not isinstance(sig.get("parcelas", []), list):
        return 400, {"erro": idioma.t("Dados do SIGEF inválidos.")}
    sig["versao"] = 1
    sig["gravado_em"] = _agora()
    projeto_dados._gravar_json(arq, sig)          # com a cópia de segurança automática do projeto
    return 200, {"ok": True, "gravado_em": sig["gravado_em"]}


# ---------------------------------------------------------------- coordenadas
def _transformacao(epsg_origem, epsg_destino):
    from osgeo import osr

    a, b = osr.SpatialReference(), osr.SpatialReference()
    if a.ImportFromEPSG(int(epsg_origem)) != 0 or b.ImportFromEPSG(int(epsg_destino)) != 0:
        raise ValueError(idioma.t("Sistema de coordenadas desconhecido."))
    for s in (a, b):
        s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return osr.CoordinateTransformation(a, b)


def geodesicas(pedido):
    """[[E, N], ...] no sistema do projeto → [[lat, lon], ...] em SIRGAS 2000 (EPSG 4674)."""
    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    pts = pedido.get("pts")
    if not isinstance(pts, list) or len(pts) > 200000:
        return 400, {"erro": idioma.t("Pontos inválidos.")}
    try:
        ct = _transformacao(_epsg(pid), 4674)
        res = []
        for p in pts:
            lon, lat, *_ = ct.TransformPoint(float(p[0]), float(p[1]))
            res.append([lat, lon])
    except Exception as e:
        return 400, {"erro": idioma.t("Falha ao converter as coordenadas: {e}", e=e)}
    return 200, {"geo": res, "epsg": _epsg(pid)}


# sistemas aceites para a restituição de matrículas (sigef_matricula.js): SIRGAS 2000, SAD69 e Córrego Alegre em UTM
SISTEMAS_MATRICULA = {**{31960 + f: f"SIRGAS 2000 / UTM {f}S" for f in range(18, 26)},
                      **{29170 + f: f"SAD69 / UTM {f}S" for f in range(18, 26)},
                      **{22500 + f: f"Córrego Alegre / UTM {f}S" for f in range(21, 26)}}


def transformar_matricula(pedido):
    """{projeto, epsg (o da matrícula), pts: [[E, N], ...]} → as coordenadas no sistema do projeto."""
    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    try:
        epsg = int(pedido.get("epsg"))
    except (TypeError, ValueError):
        return 400, {"erro": idioma.t("Sistema inválido.")}
    pts = pedido.get("pts")
    if epsg not in SISTEMAS_MATRICULA or not isinstance(pts, list) or len(pts) > 20000:
        return 400, {"erro": idioma.t("Sistema ou pontos inválidos.")}
    destino = _epsg(pid)
    try:
        ct = _transformacao(epsg, destino)
        res = [list(ct.TransformPoint(float(p[0]), float(p[1]))[:2]) for p in pts]
    except Exception as e:  # noqa: BLE001
        return 400, {"erro": idioma.t("Falha ao converter as coordenadas: {e}", e=e)}
    return 200, {"pts": res, "de": epsg, "para": destino}


def ocr_matricula(pedido):
    """{nome, dados (base64)} → texto do PDF digitalizado ou da imagem, pelo OCR do Windows (matricula_ocr.py)."""
    import matricula_ocr
    return matricula_ocr.ocr_pedido(pedido)


# ---------------------------------------------------------------- parcelas já certificadas
def _escolher_ficheiro_certificadas():
    import servidor

    if not servidor.TRAVA_DIALOGO.acquire(blocking=False):
        return None, idioma.t("A janela de escolha já está aberta (veja na barra de tarefas).")
    try:
        import tkinter as tk
        from tkinter import filedialog

        raiz = tk.Tk()
        raiz.withdraw()
        raiz.attributes("-topmost", True)
        caminho = filedialog.askopenfilename(
            parent=raiz, title="Parcelas certificadas (shapefile do Acervo Fundiário ou do SIGEF)",
            filetypes=[("Shapefile, ZIP, KML, GeoJSON, GeoPackage", "*.shp *.zip *.kml *.kmz *.geojson *.json *.gpkg"),
                       ("Todos os arquivos", "*.*")])
        raiz.destroy()
    finally:
        servidor.TRAVA_DIALOGO.release()
    return caminho or None, None


def _aneis(geom, ct):
    """Polígonos (simples ou múltiplos) → lista de anéis [[x, y], ...] no sistema do projeto."""
    from osgeo import ogr

    if geom is None:
        return []
    geom = geom.Clone()
    geom.FlattenTo2D()
    geom.Transform(ct)
    t = ogr.GT_Flatten(geom.GetGeometryType())
    polis = [geom] if t == ogr.wkbPolygon else [geom.GetGeometryRef(i) for i in range(geom.GetGeometryCount())] \
        if t in (ogr.wkbMultiPolygon, ogr.wkbGeometryCollection) else []
    aneis = []
    for pol in polis:
        if pol is None or ogr.GT_Flatten(pol.GetGeometryType()) != ogr.wkbPolygon:
            continue
        for i in range(pol.GetGeometryCount()):
            r = pol.GetGeometryRef(i)
            aneis.append([[round(r.GetX(j), 3), round(r.GetY(j), 3)] for j in range(r.GetPointCount())])
    return aneis


def importar_certificadas(pedido):
    pid = str(pedido.get("projeto") or "")
    arq_saida = _arq_sigef(pid, "sigef_certificadas.json")
    if not arq_saida:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    caminho = pedido.get("caminho")
    if not caminho:
        caminho, erro = _escolher_ficheiro_certificadas()
        if erro:
            return 409, {"erro": erro}
        if not caminho:
            return 200, {"cancelado": True}
    from osgeo import ogr, osr

    fonte = str(caminho)
    abrir = f"/vsizip/{fonte}" if fonte.lower().endswith((".zip", ".kmz")) else fonte
    ds = ogr.Open(abrir)
    if ds is None:
        return 400, {"erro": idioma.t("Não foi possível abrir o arquivo (shapefile, ZIP, KML, GeoJSON ou GeoPackage).")}
    destino = osr.SpatialReference()
    destino.ImportFromEPSG(_epsg(pid))
    destino.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    # só as que ficam perto do levantamento (os ficheiros do Acervo são do estado inteiro)
    xs, ys = [], []
    for q in projeto_dados.ler_pontos(pid).get("pontos", []):
        try:
            xs.append(float(q["x"])); ys.append(float(q["y"]))
        except (KeyError, TypeError, ValueError):
            pass
    caixa = (min(xs) - MARGEM_CERTIFICADAS, min(ys) - MARGEM_CERTIFICADAS,
             max(xs) + MARGEM_CERTIFICADAS, max(ys) + MARGEM_CERTIFICADAS) if xs else None
    feicoes, campos, cortadas, lidas = [], [], False, 0
    for li in range(ds.GetLayerCount()):
        cam = ds.GetLayer(li)
        origem = cam.GetSpatialRef()
        if origem is None:
            origem = osr.SpatialReference()
            origem.ImportFromEPSG(4674)
        origem.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        ct = osr.CoordinateTransformation(origem, destino)
        defn = cam.GetLayerDefn()
        nomes = [defn.GetFieldDefn(i).GetName() for i in range(defn.GetFieldCount())]
        campos += [n for n in nomes if n not in campos]
        if caixa:      # filtro rápido no sistema do ficheiro
            inv = osr.CoordinateTransformation(destino, origem)
            cantos = [inv.TransformPoint(x, y)[:2] for x, y in ((caixa[0], caixa[1]), (caixa[2], caixa[1]), (caixa[2], caixa[3]), (caixa[0], caixa[3]))]
            cam.SetSpatialFilterRect(min(c[0] for c in cantos), min(c[1] for c in cantos), max(c[0] for c in cantos), max(c[1] for c in cantos))
        for f in cam:
            lidas += 1
            aneis = _aneis(f.GetGeometryRef(), ct)
            if not aneis:
                continue
            if len(feicoes) >= MAX_CERTIFICADAS:
                cortadas = True
                break
            props = {}
            for n in nomes:
                v = f.GetField(n)
                props[n] = v if isinstance(v, (int, float, str)) or v is None else str(v)
            feicoes.append({"props": props, "aneis": aneis})
    ds = None
    fonte = str(pedido.get("rotulo_fonte") or fonte)     # baixar_certificadas_incra: o nome do serviço, não o temporário
    dados = {"fonte": fonte, "importado_em": _agora(), "epsg": _epsg(pid), "campos": campos, "feicoes": feicoes,
             "recortado": bool(caixa), "cortadas": cortadas}
    _gravar_simples(arq_saida, dados)
    return 200, {"n": len(feicoes), "lidas": lidas, "recortado": bool(caixa), "cortadas": cortadas, "fonte": fonte}


def baixar_certificadas_incra(pedido):
    """Parcelas certificadas do SIGEF à volta do levantamento (margem de 5 km), pelo WFS do GeoPortal do INCRA;
    depois segue o mesmo caminho da importação de um ficheiro (GeoJSON temporário)."""
    import tempfile
    import urllib.error
    import urllib.parse
    import urllib.request
    from osgeo import osr

    pid = str(pedido.get("projeto") or "")
    if not _arq_sigef(pid, "sigef_certificadas.json"):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    xs, ys = [], []
    for q in projeto_dados.ler_pontos(pid).get("pontos", []):
        try:
            xs.append(float(q["x"])); ys.append(float(q["y"]))
        except (KeyError, TypeError, ValueError):
            pass
    if not xs:
        return 400, {"erro": idioma.t("O projeto ainda não tem pontos: sem o levantamento não se sabe que região baixar.")}
    m = MARGEM_CERTIFICADAS
    origem = osr.SpatialReference(); origem.ImportFromEPSG(_epsg(pid))
    geo = osr.SpatialReference(); geo.ImportFromEPSG(4674)
    for r in (origem, geo):
        r.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    ct = osr.CoordinateTransformation(origem, geo)
    cantos = [ct.TransformPoint(x, y)[:2] for x in (min(xs) - m, max(xs) + m) for y in (min(ys) - m, max(ys) + m)]
    lon0, lon1 = min(c[0] for c in cantos), max(c[0] for c in cantos)
    lat0, lat1 = min(c[1] for c in cantos), max(c[1] for c in cantos)
    if not (-75 < lon0 < lon1 < -28 and -35 < lat0 < lat1 < 7):
        return 400, {"erro": idioma.t("O levantamento não fica no Brasil (confira o sistema de coordenadas do projeto).")}
    params = {
        "service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeNames": CAMADA_INCRA,
        "outputFormat": "application/json", "srsName": "EPSG:4674", "count": str(MAX_CERTIFICADAS + 1),
        "bbox": f"{lat0:.6f},{lon0:.6f},{lat1:.6f},{lon1:.6f},urn:ogc:def:crs:EPSG::4674",
    }
    url = WFS_INCRA + "?" + urllib.parse.urlencode(params)
    pedido_http = urllib.request.Request(url, headers={"User-Agent": "Vertice"})
    try:
        with urllib.request.urlopen(pedido_http, timeout=180) as resp:
            corpo = resp.read()
    except urllib.error.HTTPError as e:
        return 502, {"erro": idioma.t("O GeoPortal do INCRA respondeu com erro {codigo}. Tente mais tarde ou importe um arquivo.", codigo=e.code)}
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        motivo = getattr(e, "reason", e)
        return 502, {"erro": idioma.t("Não foi possível falar com o GeoPortal do INCRA ({motivo}). Verifique a internet (ou a VPN) ou importe um arquivo baixado.", motivo=motivo)}
    try:
        n_baixadas = len(json.loads(corpo.decode("utf-8")).get("features") or [])
    except ValueError:
        return 502, {"erro": idioma.t("O GeoPortal do INCRA não devolveu dados válidos. Tente mais tarde ou importe um arquivo.")}
    fd, temporario = tempfile.mkstemp(prefix="vertice_incra_", suffix=".geojson")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(corpo)
        codigo, res = importar_certificadas({"projeto": pid, "caminho": temporario,
                                             "rotulo_fonte": "GeoPortal do INCRA (SIGEF)"})
    finally:
        try:
            os.unlink(temporario)
        except OSError:
            pass
    if codigo == 200:
        res["baixadas"] = n_baixadas
        res["incra"] = True
    return codigo, res


def ler_certificadas(pid):
    arq = _arq_sigef(pid, "sigef_certificadas.json")
    if not arq:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    dados = _ler(arq, {"feicoes": [], "campos": []})
    return 200, _certificadas_no_sistema_atual(pid, dados)


def _certificadas_no_sistema_atual(pid, dados):
    """As certificadas gravam-se no sistema do projeto de então; se o sistema mudou depois (ex.: estava por indicar),
    passam para o atual ao ler (o ficheiro fica como está)."""
    try:
        de, para = int(dados.get("epsg") or 0), _epsg(pid)
    except (TypeError, ValueError):
        return dados
    if not de or de == para or not dados.get("feicoes"):
        return dados
    try:
        ct = _transformacao(de, para)
    except Exception:
        return dados
    def ponto(x, y):
        q = ct.TransformPoint(float(x), float(y))
        return round(q[0], 4), round(q[1], 4)
    for f in dados["feicoes"]:
        f["aneis"] = [[list(ponto(*c[:2])) + list(c[2:]) for c in anel] for anel in f.get("aneis") or []]
        for v in f.get("vertices") or []:
            if isinstance(v, dict) and v.get("e") is not None and v.get("n") is not None:
                v["e"], v["n"] = ponto(v["e"], v["n"])
    dados["epsg"] = para
    return dados


def limpar_certificadas(pedido):
    arq = _arq_sigef(str(pedido.get("projeto") or ""), "sigef_certificadas.json")
    if not arq:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    if arq.is_file():
        arq.unlink()
    return 200, {"ok": True}


# ---------------------------------------------------------------- rotas
def tratar_get(caminho, q):
    if caminho == "/api/sigef/credenciado":
        return 200, {"credenciado": ler_credenciado()}
    if caminho == "/api/sigef/projeto":
        return ler_projeto_sigef(str(q.get("projeto") or ""))
    if caminho == "/api/sigef/certificadas":
        return ler_certificadas(str(q.get("projeto") or ""))
    return 404, {"erro": idioma.t("Pedido desconhecido.")}


def tratar_post(caminho, pedido):
    rotas = {
        "/api/sigef/credenciado": gravar_credenciado,
        "/api/sigef/codigos/reservar": reservar_codigos,
        "/api/sigef/gravar": gravar_projeto_sigef,
        "/api/sigef/geodesicas": geodesicas,
        "/api/sigef/matricula/transformar": transformar_matricula,
        "/api/sigef/matricula/ocr": ocr_matricula,
        "/api/sigef/certificadas/importar": importar_certificadas,
        "/api/sigef/certificadas/baixar-incra": baixar_certificadas_incra,
        **__import__("sigef_incra").ROTAS,          # pesquisa no INCRA, área à vista, memorial PDF, vértices → pontos
        **__import__("sigef_cartorios").ROTAS,      # CNS dos cartórios (Justiça Aberta, CNJ)
        **__import__("sigef_municipios").ROTAS,     # divisas municipais (malhas do IBGE)
        **__import__("sigef_documentos").ROTAS,     # requerimentos e declarações a partir de modelos .docx
        **__import__("sigef_servidao").ROTAS,       # caminhos de servidão (tabela, pontos)
        **__import__("sigef_notas").ROTAS,          # notas devolutivas: original da nota e ofício de resposta
        **__import__("sigef_gabinete").ROTAS,       # o desenho do imóvel para o CAD do Gabinete
        **__import__("sigef_sigri").ROTAS,          # polígonos para o Mapa do RI (ONR, antigo SIG-RI): shapefile e .zip
        "/api/sigef/certificadas/limpar": limpar_certificadas,
        "/api/sigef/kml": lambda p: __import__("kml").exportar_sigef(p),             # parcelas para o Google Earth
        "/api/sigef/exportar": lambda p: __import__("sigef_saidas").exportar(p),     # planilha .ods e memorial
        "/api/sigef/abrir": lambda p: __import__("sigef_saidas").abrir(p),
        "/api/sigef/planta-layout": lambda p: __import__("sigef_saidas").planta_layout(p),   # planta editável (página Layout)
    }
    f = rotas.get(caminho)
    if not f:
        return 404, {"erro": idioma.t("Pedido desconhecido.")}
    try:
        return f(pedido if isinstance(pedido, dict) else {})
    except Exception as e:      # mostrar na página em vez de cair
        return 500, {"erro": idioma.t("Falha no SIGEF: {e}", e=e)}
