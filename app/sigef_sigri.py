"""sigef_sigri.py — Polígonos das parcelas para o Mapa do Registro de Imóveis do ONR (antigo SIG-RI).

Manual "Mapa 2 – Profissional Técnico" v1.0 (16/11/2026), Gerenciador de Imóveis → + Imóvel → Upload de arquivo:
"Somente serão aceitos arquivos em formato shapefile (.shp e seus arquivos complementares (.shx, .dbf, .prj) em sistema
de referência Sirgas 2000. As coordenadas do arquivo devem estar em graus decimais." Regras de envio: os 4 arquivos
juntos ou num único .zip, todos com o mesmo nome base; pede-se ainda o cartório (CNS) e o número do protocolo.
O texto "lon, lat; …" do SIG-RI antigo (manual V 1.3) deixou de existir.
Se o arquivo trouxer a altitude, o Mapa calcula a área no sistema geodésico local (como o INCRA) — a área tem de bater
com a do memorial a 0,1 %; por isso o polígono leva o Z quando todos os vértices têm altitude.
Aqui, por parcela (ou só as pedidas): um shapefile (polígono, EPSG 4674 = SIRGAS 2000 geográficas) e o .zip com os
4 arquivos, em <saídas>\\SIGEF\\SIG-RI\\. Os nomes levam a data e a hora, para nunca se repetirem.
O .dbf leva campos informativos (o manual não pede nenhum): parcela, denominação, matrícula, código INCRA, área (ha).
Rota: POST /api/sigef/sigri {projeto, parcelas?} → {ok, pasta, arquivos, avisos}.
"""
import re
import idioma
import time
import unicodedata
import zipfile
from pathlib import Path

import projeto_dados


def _nome_arquivo(t):
    t = unicodedata.normalize("NFKD", str(t or "")).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9]+", "_", t).strip("_")[:40] or "parcela"


def gravar_shapefile(destino, parcela, imovel):
    """Um shapefile com um polígono (anel exterior no sentido horário, como pede o formato ESRI); com Z (altitude)
    quando todos os vértices a têm."""
    from osgeo import ogr, osr

    ogr.UseExceptions()
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(4674)
    srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)       # x = longitude, y = latitude
    drv = ogr.GetDriverByName("ESRI Shapefile")
    if Path(destino).exists():
        drv.DeleteDataSource(str(destino))
    ds = drv.CreateDataSource(str(destino))
    com_z = not any(l.get("sem_h") for l in parcela["linhas"])
    camada = ds.CreateLayer(Path(destino).stem, srs, ogr.wkbPolygon25D if com_z else ogr.wkbPolygon, options=["ENCODING=UTF-8"])
    for nome, tipo, larg in (("parcela", ogr.OFTString, 120), ("denominac", ogr.OFTString, 120), ("matricula", ogr.OFTString, 40),
                             ("cod_incra", ogr.OFTString, 40), ("area_ha", ogr.OFTReal, 0)):
        f = ogr.FieldDefn(nome, tipo)
        if larg:
            f.SetWidth(larg)
        else:
            f.SetWidth(16); f.SetPrecision(4)
        camada.CreateField(f)
    anel = ogr.Geometry(ogr.wkbLinearRing)
    pts = [(l["lon"], l["lat"], float(l.get("h") or 0)) for l in parcela["linhas"]]
    # sentido horário (área com sinal negativa em lon/lat)
    area2 = sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts)))
    if area2 > 0:
        pts = pts[::-1]
    for lon, lat, h in pts + [pts[0]]:
        if com_z:
            anel.AddPoint(lon, lat, h)
        else:
            anel.AddPoint_2D(lon, lat)
    pol = ogr.Geometry(ogr.wkbPolygon25D if com_z else ogr.wkbPolygon)
    pol.AddGeometry(anel)
    ft = ogr.Feature(camada.GetLayerDefn())
    ft.SetField("parcela", str(parcela.get("nome") or "")[:120])
    ft.SetField("denominac", str(imovel.get("denominacao") or "")[:120])
    ft.SetField("matricula", str(imovel.get("matricula") or "")[:40])
    ft.SetField("cod_incra", str(imovel.get("codigo_incra") or "")[:40])
    ft.SetField("area_ha", round(float(parcela.get("area") or 0) / 10000, 4))
    ft.SetGeometry(pol)
    camada.CreateFeature(ft)
    ft = None
    ds = None
    return [Path(destino).with_suffix(x) for x in (".shp", ".shx", ".dbf", ".prj")]


def exportar(pedido):
    import sigef_saidas

    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    try:
        imovel, parcelas, avisos = sigef_saidas.preparar(pid)
    except ValueError as e:
        return 400, {"erro": str(e)}
    pedidas = pedido.get("parcelas")
    escolhidas = [p for p in parcelas if p.get("id") in pedidas] if pedidas else sigef_saidas.sem_situacao_atual(parcelas)
    if not escolhidas:
        return 400, {"erro": idioma.t("Nenhuma parcela para exportar.")}
    pasta = projeto_dados.pasta_saidas(pid) / "SIGEF" / "SIG-RI"
    pasta.mkdir(parents=True, exist_ok=True)
    data = time.strftime("%Y%m%d_%H%M%S")
    arquivos = []
    for i, p in enumerate(escolhidas):
        base = f"{_nome_arquivo(p['nome'])}_{data}" + (f"_{i + 1}" if len(escolhidas) > 1 else "")
        try:
            feitos = gravar_shapefile(pasta / f"{base}.shp", p, imovel)
        except Exception as e:      # noqa: BLE001 — dizer na página
            return 500, {"erro": idioma.t("Não consegui gravar o shapefile de {nome}: {e}", nome=p['nome'], e=e)}
        with zipfile.ZipFile(pasta / f"{base}.zip", "w", zipfile.ZIP_DEFLATED) as zf:
            for a in feitos:
                zf.write(a, a.name)
        arquivos += [str(a) for a in feitos] + [str(pasta / f"{base}.zip")]
        sem_h = sum(1 for l in p["linhas"] if l.get("sem_h"))
        if sem_h:
            avisos.append(idioma.t("{nome}: {n} vértice(s) sem altitude — o polígono vai sem altitude e o Mapa não calcula a área no SGL (pode não bater com o memorial a 0,1 %).", nome=p['nome'], n=sem_h))
    return 200, {"ok": True, "pasta": str(pasta), "arquivos": arquivos, "avisos": avisos}


ROTAS = {"/api/sigef/sigri": exportar}
