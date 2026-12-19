"""
voos_limites.py — Limites administrativos do Planeador de Voos, por país.

Portugal: a CAOP da DGT (`voos_dados\\caop.gpkg`, feita pelo `voos_preparar.py`), com distritos, concelhos e freguesias.
Brasil: a malha municipal do IBGE (`voos_dados\\limites_br.gpkg`), com as UF no lugar dos distritos e os municípios
no lugar dos concelhos (não há freguesias). Descarrega-se da API de malhas do IBGE (qualidade máxima: as outras
desviam-se do limite até 1,3 km e 6 km) e grava-se com o mesmo esquema da CAOP, para o resto do código ler as duas
da mesma maneira: camadas `distritos` (codigo, nome) e `municipios` (codigo, nome, distrito), com rot_lon/rot_lat.
"""
import json
import urllib.request
from datetime import date
from pathlib import Path
import idioma

PASTA_DADOS = Path(__file__).resolve().parent / "voos_dados"
ARQUIVOS = {"PT": "caop.gpkg", "BR": "limites_br.gpkg"}
FONTES = {"PT": "CAOP (DGT)", "BR": "IBGE"}

IBGE = "https://servicodados.ibge.gov.br/api"
URLS_BR = {
    "municipios": IBGE + "/v3/malhas/paises/BR?formato=application/vnd.geo%2Bjson&qualidade=maxima&intrarregiao=municipio",
    "ufs": IBGE + "/v3/malhas/paises/BR?formato=application/vnd.geo%2Bjson&qualidade=maxima&intrarregiao=UF",
    "nomes": IBGE + "/v1/localidades/municipios",
    "estados": IBGE + "/v1/localidades/estados",
}


def arquivo(pais):
    """O GeoPackage dos limites do país (ou None se o país não tem limites)."""
    nome = ARQUIVOS.get(str(pais or "PT").upper())
    return PASTA_DADOS / nome if nome else None


def tem_freguesias(pais):
    return str(pais or "PT").upper() == "PT"


def estado(pais):
    """{existe, edicao, pode_descarregar} dos limites do país."""
    pais = str(pais or "PT").upper()
    arq = arquivo(pais)
    r = {"pais": pais, "tem": arq is not None, "fonte": FONTES.get(pais), "pode_descarregar": pais == "BR",
         "freguesias": tem_freguesias(pais)}
    if arq is None or not arq.is_file():
        return {**r, "existe": False}
    try:
        from osgeo import ogr
        d = ogr.Open(str(arq))
        return {**r, "existe": True, "edicao": d.GetMetadataItem("edicao") or FONTES.get(pais)}
    except Exception as e:
        return {**r, "existe": False, "erro": str(e)}


def _json_url(url, tempo=180):
    pedido = urllib.request.Request(url, headers={"User-Agent": "Vertice", "Accept-Encoding": "identity"})
    with urllib.request.urlopen(pedido, timeout=tempo) as r:
        return json.loads(r.read().decode("utf-8"))


def gravar_br(municipios, ufs, nomes, estados, destino=None):
    """Grava o GeoPackage dos limites do Brasil a partir das respostas do IBGE (GeoJSON das malhas e as listas
    de localidades). Devolve (caminho, n.º de municípios)."""
    from osgeo import gdal, ogr, osr
    ogr.UseExceptions()
    gdal.PushErrorHandler("CPLQuietErrorHandler")   # avisos de geometria inválida (corrigem-se com Buffer(0))
    try:
        return _gravar_br(ogr, osr, municipios, ufs, nomes, estados, destino)
    finally:
        gdal.PopErrorHandler()


def _gravar_br(ogr, osr, municipios, ufs, nomes, estados, destino):
    destino = Path(destino) if destino else arquivo("BR")
    destino.parent.mkdir(parents=True, exist_ok=True)
    tmp = destino.with_name(destino.stem + ".a_preparar.gpkg")
    if tmp.exists():
        tmp.unlink()
    siglas = {str(e["id"]): (e["sigla"], e["nome"]) for e in estados}
    por_codigo = {}
    for m in nomes:
        uf = (((m.get("microrregiao") or {}).get("mesorregiao") or {}).get("UF")
              or ((m.get("regiao-imediata") or {}).get("regiao-intermediaria") or {}).get("UF") or {})
        por_codigo[str(m["id"])] = (m["nome"], uf.get("sigla") or siglas.get(str(m["id"])[:2], ("", ""))[0])
    wgs = osr.SpatialReference()
    wgs.ImportFromEPSG(4326)
    wgs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    ds = ogr.GetDriverByName("GPKG").CreateDataSource(str(tmp))
    contagem = {}
    for nome, dados, campos in (("distritos", ufs, ("codigo", "nome")), ("municipios", municipios, ("codigo", "nome", "distrito"))):
        camada = ds.CreateLayer(nome, wgs, ogr.wkbMultiPolygon, options=["SPATIAL_INDEX=YES"])
        for c in campos:
            camada.CreateField(ogr.FieldDefn(c, ogr.OFTString))
        camada.CreateField(ogr.FieldDefn("rot_lon", ogr.OFTReal))
        camada.CreateField(ogr.FieldDefn("rot_lat", ogr.OFTReal))
        camada.StartTransaction()
        n = 0
        for f in dados.get("features") or []:
            cod = str((f.get("properties") or {}).get("codarea") or "")
            if not cod or not f.get("geometry"):
                continue
            g = ogr.CreateGeometryFromJson(json.dumps(f["geometry"]))
            if not g.IsValid():
                g = g.Buffer(0)
            if g is None or g.IsEmpty():
                continue
            rot = g.PointOnSurface()
            novo = ogr.Feature(camada.GetLayerDefn())
            if nome == "distritos":
                sigla, nome_uf = siglas.get(cod, (cod, cod))
                novo.SetField("codigo", sigla)
                novo.SetField("nome", nome_uf)
            else:
                nm, uf = por_codigo.get(cod, (cod, siglas.get(cod[:2], ("", ""))[0]))
                novo.SetField("codigo", cod)
                novo.SetField("nome", nm)
                novo.SetField("distrito", uf)
            novo.SetField("rot_lon", rot.GetX())
            novo.SetField("rot_lat", rot.GetY())
            novo.SetGeometry(ogr.ForceToMultiPolygon(g))
            camada.CreateFeature(novo)
            n += 1
        camada.CommitTransaction()
        contagem[nome] = n
    if not contagem.get("municipios"):
        ds = None
        tmp.unlink()
        raise RuntimeError(idioma.t("A malha do IBGE não trouxe municípios (formato inesperado)."))
    ds.SetMetadataItem("edicao", f"Malha municipal do IBGE, descarregada em {date.today():%Y-%m-%d}")
    ds = None
    tmp.replace(destino)
    return destino, contagem["municipios"]


def descarregar_br(destino=None):
    """Descarrega do IBGE (cerca de 60 MB, poucos segundos) e grava o GeoPackage. Devolve (caminho, n.º)."""
    partes = {k: _json_url(u) for k, u in URLS_BR.items()}
    return gravar_br(partes["municipios"], partes["ufs"], partes["nomes"], partes["estados"], destino)
