r"""gnss_coord.py — Separador GNSS: coordenadas e tempo.

Geodésicas ↔ cartesianas no elipsoide GRS80 (o do SIRGAS2000 e do ETRS89), distância para ordenar estações, dia do
ano e semana GPS, e graus em GMS. Os tempos são sempre tempo GPS (o do RINEX): nunca se convertem para hora local.
"""
import math
from datetime import datetime

A = 6378137.0                       # GRS80
F = 1 / 298.257222101
E2 = F * (2 - F)
B = A * (1 - F)
EP2 = (A * A - B * B) / (B * B)
INICIO_GPS = datetime(1980, 1, 6)


def ecef_para_geod(x, y, z):
    """(X, Y, Z) em metros → (lat, lon em graus decimais, h elipsoidal em metros)."""
    lon = math.atan2(y, x)
    p = math.hypot(x, y)
    if p < 1e-9:                                   # nos polos
        return (90.0 if z >= 0 else -90.0), math.degrees(lon), abs(z) - B
    lat = math.atan2(z, p * (1 - E2))
    for _ in range(20):
        n = A / math.sqrt(1 - E2 * math.sin(lat) ** 2)
        h = p / math.cos(lat) - n
        nova = math.atan2(z, p * (1 - E2 * n / (n + h)))
        if abs(nova - lat) < 1e-13:
            lat = nova
            break
        lat = nova
    n = A / math.sqrt(1 - E2 * math.sin(lat) ** 2)
    h = p / math.cos(lat) - n
    return math.degrees(lat), math.degrees(lon), h


def geod_para_ecef(lat, lon, h):
    """(lat, lon em graus, h em metros) → (X, Y, Z) em metros."""
    fi, la = math.radians(lat), math.radians(lon)
    n = A / math.sqrt(1 - E2 * math.sin(fi) ** 2)
    return ((n + h) * math.cos(fi) * math.cos(la),
            (n + h) * math.cos(fi) * math.sin(la),
            (n * (1 - E2) + h) * math.sin(fi))


def distancia_km(lat1, lon1, lat2, lon2):
    """Distância aproximada (esfera de raio médio): chega para ordenar as estações por proximidade."""
    f1, f2 = math.radians(lat1), math.radians(lat2)
    df, dl = f2 - f1, math.radians(lon2 - lon1)
    a = math.sin(df / 2) ** 2 + math.cos(f1) * math.cos(f2) * math.sin(dl / 2) ** 2
    return 2 * 6371.0088 * math.asin(min(1.0, math.sqrt(a)))


def dia_do_ano(t):
    return t.timetuple().tm_yday


def semana_gps(t):
    return (t - INICIO_GPS).days // 7


def gms(graus, casas=5):
    """-15.9475... → -15°56'50,91123" (vírgula decimal, como nos descritivos)."""
    sinal = "-" if graus < 0 else ""
    seg_total = round(abs(graus) * 3600, casas)
    g = int(seg_total // 3600)
    m = int((seg_total - g * 3600) // 60)
    s = seg_total - g * 3600 - m * 60
    texto = f"{s:0{3 + casas}.{casas}f}".replace(".", ",") if casas else f"{s:02.0f}"
    return f"{sinal}{g}°{m:02d}'{texto}\""


def projetar(lat, lon, epsg):
    """(E, N) no sistema projetado `epsg`, a partir de geodésicas no mesmo datum (GDAL/osr)."""
    from osgeo import osr
    alvo = osr.SpatialReference()
    alvo.ImportFromEPSG(int(epsg))
    geo = alvo.CloneGeogCS()
    for s in (alvo, geo):
        s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    e, n, _ = osr.CoordinateTransformation(geo, alvo).TransformPoint(lon, lat)
    return e, n


def desprojetar(e, n, epsg):
    """(lat, lon) em graus a partir de (E, N) no sistema projetado `epsg` (o inverso de `projetar`)."""
    from osgeo import osr
    alvo = osr.SpatialReference()
    alvo.ImportFromEPSG(int(epsg))
    geo = alvo.CloneGeogCS()
    for s in (alvo, geo):
        s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    lon, lat, _ = osr.CoordinateTransformation(alvo, geo).TransformPoint(e, n)
    return lat, lon


def desprojetar_varios(en, epsg):
    """[(lat, lon)] de uma lista de (E, N), numa só transformação."""
    from osgeo import osr
    alvo = osr.SpatialReference()
    alvo.ImportFromEPSG(int(epsg))
    geo = alvo.CloneGeogCS()
    for s in (alvo, geo):
        s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    r = osr.CoordinateTransformation(alvo, geo).TransformPoints([(float(e), float(n)) for e, n in en])
    return [(p[1], p[0]) for p in r]


def epsg_saida(lat, lon, rede, epsg_projeto=None, referencial=None):
    """O sistema projetado da saída: o do projeto, se servir para o referencial (PT-TM06 para o ETRS89, PTRA08-UTM para
    a Madeira e os Açores, UTM do SIRGAS2000 para a RBMC); senão o próprio do referencial e do fuso."""
    try:
        p = int(epsg_projeto) if epsg_projeto else None
    except (TypeError, ValueError):
        p = None
    fuso = int((lon + 180) // 6) + 1
    if rede == "ReNEP":
        if str(referencial or "").startswith("ITRF93"):          # Madeira e Açores: PTRA08 / UTM 25N, 26N, 28N
            return p if p in (5014, 5015, 5016) else {25: 5014, 26: 5015, 28: 5016}.get(fuso, 5016)
        return 3763
    if p and 31954 <= p <= 31985:
        return p
    return (31960 if lat < 0 else 31954) + fuso
