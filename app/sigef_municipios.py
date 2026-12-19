"""sigef_municipios.py — SIGEF: divisas municipais (malhas do IBGE) à volta do sítio onde se trabalha.

Fonte: API de malhas do IBGE (servicodados.ibge.gov.br/api/v3/malhas), qualidade máxima (base cartográfica do IBGE,
~1:250.000: serve de referência, não é a divisa legal). Baixa-se uma vez e guarda-se em %APPDATA%\\Vertice\\ibge\\:
os contornos das UF (para saber em que UF se está), os municípios de cada UF e os nomes. Renova-se ao fim de 180 dias.
Rota /api/sigef/municipios {projeto, caixa: [x0, y0, x1, y1] no sistema do projeto} → os municípios que tocam a caixa,
já no sistema do projeto, com o nome e um ponto para o rótulo.
"""
import json
import idioma
import time
import urllib.error
import urllib.request

import sigef

PASTA = sigef.PASTA_UTILIZADOR / "ibge"
VALIDADE_S = 180 * 24 * 3600
API = "https://servicodados.ibge.gov.br/api"


def _baixar(url, timeout=90):
    req = urllib.request.Request(url, headers={"User-Agent": "Vertice", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _guardado(nome, url):
    """JSON do IBGE guardado neste computador (baixa se não existe ou se é velho)."""
    PASTA.mkdir(parents=True, exist_ok=True)
    arq = PASTA / nome
    if arq.is_file() and time.time() - arq.stat().st_mtime < VALIDADE_S:
        try:
            return json.loads(arq.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
    d = _baixar(url)
    tmp = arq.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    tmp.replace(arq)
    return d


def _aneis(geom):
    """Polígono ou multipolígono GeoJSON → [anel exterior, ...] (os buracos não interessam para as divisas)."""
    if not geom:
        return []
    if geom.get("type") == "Polygon":
        return [geom["coordinates"][0]]
    if geom.get("type") == "MultiPolygon":
        return [p[0] for p in geom["coordinates"]]
    return []


def _caixa_de(aneis):
    xs = [c[0] for a in aneis for c in a]; ys = [c[1] for a in aneis for c in a]
    return (min(xs), min(ys), max(xs), max(ys)) if xs else None


def _toca(a, b):
    return not (a[2] < b[0] or a[0] > b[2] or a[3] < b[1] or a[1] > b[3])


def _ufs():
    """[(codigo, sigla, caixa lon/lat)] das 27 UF."""
    malha = _guardado("ufs.json", f"{API}/v3/malhas/paises/BR?intrarregiao=UF&formato=application/vnd.geo%2Bjson&qualidade=minima")
    siglas = {str(e["id"]): e["sigla"] for e in _guardado("ufs_nomes.json", f"{API}/v1/localidades/estados")}
    res = []
    for f in malha.get("features", []):
        cod = str((f.get("properties") or {}).get("codarea") or "")
        cx = _caixa_de(_aneis(f.get("geometry")))
        if cod in siglas and cx:
            res.append((cod, siglas[cod], cx))
    return res


def _municipios_uf(sigla):
    malha = _guardado(f"municipios_{sigla}_max.json",
                      f"{API}/v3/malhas/estados/{sigla}?intrarregiao=municipio&formato=application/vnd.geo%2Bjson&qualidade=maxima")
    nomes = {str(m["id"]): m["nome"] for m in _guardado(f"municipios_{sigla}_nomes.json", f"{API}/v1/localidades/estados/{sigla}/municipios")}
    return malha, nomes


def municipios(pedido):
    pid = str(pedido.get("projeto") or "")
    if not sigef._arq_sigef(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    try:
        x0, y0, x1, y1 = [float(v) for v in pedido.get("caixa")]
    except (TypeError, ValueError):
        return 400, {"erro": idioma.t("Caixa inválida.")}
    if (x1 - x0) > 300000 or (y1 - y0) > 300000:
        return 200, {"municipios": [], "grande": True}
    try:
        para_geo = sigef._transformacao(sigef._epsg(pid), 4674)
        para_proj = sigef._transformacao(4674, sigef._epsg(pid))
    except ValueError as e:
        return 400, {"erro": str(e)}
    cantos = [para_geo.TransformPoint(x, y)[:2] for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    cg = (min(c[0] for c in cantos), min(c[1] for c in cantos), max(c[0] for c in cantos), max(c[1] for c in cantos))
    if cg[0] < -75 or cg[2] > -28 or cg[1] < -35 or cg[3] > 6:
        return 200, {"municipios": [], "fora": True}
    try:
        res = []
        for _cod, sigla, cx in _ufs():
            if not _toca(cx, cg):
                continue
            malha, nomes = _municipios_uf(sigla)
            for f in malha.get("features", []):
                aneis = _aneis(f.get("geometry"))
                cxm = _caixa_de(aneis)
                if not cxm or not _toca(cxm, cg):
                    continue
                cod = str((f.get("properties") or {}).get("codarea") or "")
                proj = [[[round(v, 1) for v in para_proj.TransformPoint(lon, lat)[:2]] for lon, lat in a] for a in aneis]
                maior = max(proj, key=len)
                rot = [sum(c[0] for c in maior) / len(maior), sum(c[1] for c in maior) / len(maior)]
                res.append({"codigo": cod, "nome": nomes.get(cod, cod), "uf": sigla, "aneis": proj, "rotulo": rot})
    except urllib.error.HTTPError as e:
        return 502, {"erro": idioma.t("O IBGE respondeu com erro {codigo}. Tente mais tarde.", codigo=e.code)}
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        return 502, {"erro": idioma.t("Não foi possível baixar as divisas do IBGE: {motivo}. Precisa de internet.", motivo=getattr(e, 'reason', e))}
    return 200, {"municipios": res}


ROTAS = {"/api/sigef/municipios": municipios}
