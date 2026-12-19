"""
voos_preparar.py — Prepara os dados de base do separador Voos (corre-se uma vez, ou para atualizar).

Gera, em app\\voos_dados\\:
  caop.gpkg            limites administrativos do Continente (CAOP da DGT), simplificados e em WGS84:
                       camadas distritos, municipios e freguesias, com um ponto para o rótulo;
  geozonas_anac.json   zonas geográficas UAS da ANAC (ED-269), tal como a ANAC as publica.

Uso (ambiente "nuvem"):
    python voos_preparar.py                      descarrega a CAOP e as zonas e prepara tudo
    python voos_preparar.py --caop ficheiro.gpkg usa um GeoPackage da CAOP já descarregado
    python voos_preparar.py --so-zonas           só atualiza as zonas da ANAC
    python voos_preparar.py --brasil             só descarrega os municípios do Brasil (IBGE: limites_br.gpkg)

A CAOP original tem cerca de 190 MB; simplificada fica com poucos MB. A tolerância (4 m nas
freguesias) é muito menor do que a largura de um corredor de voo.
"""
import argparse
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

from osgeo import ogr, osr

ogr.UseExceptions()

PASTA = Path(__file__).resolve().parent / "voos_dados"
URL_CAOP = "https://geo2.dgterritorio.gov.pt/caop/CAOP_Continente_2025-gpkg.zip"
EDICAO_CAOP = "CAOP 2025 (DGT)"
URL_ZONAS = "https://dnt.anac.pt/index.php?action=download-json-ed269"
# camada de saída: (camada da CAOP, tolerância em m, campos de saída <- campos da CAOP)
CAMADAS = {
    "distritos": ("cont_distritos", 60.0, {"codigo": "dt", "nome": "distrito"}),
    "municipios": ("cont_municipios", 15.0, {"codigo": "dtmn", "nome": "municipio", "distrito": "distrito_ilha"}),
    "freguesias": ("cont_freguesias", 4.0, {"codigo": "dtmnfr", "nome": "freguesia", "municipio": "municipio",
                                            "distrito": "distrito_ilha"}),
}


def descarregar(url, destino):
    pedido = urllib.request.Request(url, headers={"User-Agent": "Vertice"})
    with urllib.request.urlopen(pedido, timeout=120) as r, open(destino, "wb") as f:
        while True:
            bocado = r.read(1 << 20)
            if not bocado:
                break
            f.write(bocado)


def descarregar_zonas(destino=None):
    """Descarrega as zonas UAS da ANAC (ED-269). Devolve o caminho gravado."""
    destino = Path(destino) if destino else PASTA / "geozonas_anac.json"
    destino.parent.mkdir(parents=True, exist_ok=True)
    tmp = destino.with_suffix(".tmp")
    descarregar(URL_ZONAS, tmp)
    import json

    bruto = tmp.read_bytes()
    try:
        texto = bruto.decode("utf-8")
    except UnicodeDecodeError:   # a ANAC diz UTF-8 mas grava em Windows-1252
        texto = bruto.decode("cp1252", errors="replace")
    dados = json.loads(texto)
    if not isinstance(dados.get("features"), list) or not dados["features"]:
        tmp.unlink()
        raise RuntimeError("O ficheiro da ANAC não tem zonas (formato inesperado).")
    tmp.replace(destino)
    return destino, len(dados["features"])


def preparar_caop(origem):
    fonte = ogr.Open(str(origem))
    if fonte is None:
        raise RuntimeError(f"Não consegui abrir {origem}")
    PASTA.mkdir(parents=True, exist_ok=True)
    saida = PASTA / "caop.gpkg"
    tmp = PASTA / "caop.a_preparar.gpkg"
    if tmp.exists():
        tmp.unlink()
    wgs = osr.SpatialReference()
    wgs.ImportFromEPSG(4326)
    wgs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    destino = ogr.GetDriverByName("GPKG").CreateDataSource(str(tmp))
    for nome, (camada_caop, tolerancia, campos) in CAMADAS.items():
        entrada = fonte.GetLayerByName(camada_caop)
        if entrada is None:
            raise RuntimeError(f"A CAOP não tem a camada {camada_caop}.")
        srs = entrada.GetSpatialRef().Clone()
        srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        para_wgs = osr.CoordinateTransformation(srs, wgs)
        camada = destino.CreateLayer(nome, wgs, ogr.wkbMultiPolygon, options=["SPATIAL_INDEX=YES"])
        for campo in campos:
            camada.CreateField(ogr.FieldDefn(campo, ogr.OFTString))
        camada.CreateField(ogr.FieldDefn("rot_lon", ogr.OFTReal))
        camada.CreateField(ogr.FieldDefn("rot_lat", ogr.OFTReal))
        camada.StartTransaction()
        n = 0
        for f in entrada:
            g = f.GetGeometryRef()
            if g is None:
                continue
            g = g.SimplifyPreserveTopology(tolerancia)
            rotulo = g.PointOnSurface()
            g.Transform(para_wgs)
            rotulo.Transform(para_wgs)
            novo = ogr.Feature(camada.GetLayerDefn())
            for campo, de in campos.items():
                novo.SetField(campo, str(f[de] or ""))
            novo.SetField("rot_lon", rotulo.GetX())
            novo.SetField("rot_lat", rotulo.GetY())
            novo.SetGeometry(ogr.ForceToMultiPolygon(g))
            camada.CreateFeature(novo)
            n += 1
        camada.CommitTransaction()
        print(f"  {nome}: {n} (tolerância {tolerancia:g} m)", flush=True)
    destino.SetMetadataItem("edicao", EDICAO_CAOP)
    destino = None
    tmp.replace(saida)
    return saida


def main():
    p = argparse.ArgumentParser(description="Prepara a CAOP e as zonas UAS para o separador Voos.")
    p.add_argument("--caop", help="GeoPackage da CAOP já descarregado (senão, descarrega da DGT)")
    p.add_argument("--so-zonas", action="store_true", help="Só atualiza as zonas UAS da ANAC")
    p.add_argument("--brasil", action="store_true", help="Só descarrega os municípios do Brasil (IBGE)")
    a = p.parse_args()
    if a.brasil:
        import voos_limites
        print("A descarregar a malha municipal do IBGE (cerca de 60 MB)...", flush=True)
        destino, n = voos_limites.descarregar_br()
        print(f"Gravado: {destino} ({n} municípios)")
        return
    if not a.so_zonas:
        if a.caop:
            origem = Path(a.caop)
            print(f"CAOP: {origem}")
            print(f"Gravado: {preparar_caop(origem)}")
        else:
            with tempfile.TemporaryDirectory() as t:
                print("A descarregar a CAOP da DGT (cerca de 110 MB)...", flush=True)
                arq = Path(t) / "caop.zip"
                descarregar(URL_CAOP, arq)
                with zipfile.ZipFile(arq) as z:
                    nome = next(n for n in z.namelist() if n.lower().endswith(".gpkg"))
                    z.extract(nome, t)
                print(f"Gravado: {preparar_caop(Path(t) / nome)}")
    print("A descarregar as zonas UAS da ANAC...", flush=True)
    destino, n = descarregar_zonas()
    print(f"Gravado: {destino} ({n} zonas)")


if __name__ == "__main__":
    sys.exit(main())
