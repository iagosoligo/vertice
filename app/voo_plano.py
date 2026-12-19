"""
voo_plano.py — Planeamento de voo (separador Fotogrametria > Planear).

Desenha-se uma área ou um corredor, escolhe-se o drone e os parâmetros, e o Vértice calcula as
linhas de voo, os pontos de foto, as missões (a DJI Fly aceita no máximo 200 waypoints por missão),
o tempo e as baterias, sugere os pontos de apoio e exporta:
  - um KMZ por missão para a DJI Fly (Mini 4 Pro, Mini 3 Pro, Mini 5 Pro...);
  - um KML de conjunto para o Google Earth;
  - o CSV dos pontos de apoio a implantar (sistema do projeto).

Formato do KMZ da DJI Fly
  É um zip com wpmz/template.kml e wpmz/waylines.wpml (WPML da DJI). A DJI Fly só lê o waylines.
  Os valores seguem ficheiros gravados pela própria DJI Fly: namespace http://www.uav.com/wpmz/1.0.2,
  author "fly", droneEnumValue 68 / droneSubEnumValue 0, alturas relativeToStartPoint,
  finishAction goHome, executeRCLostAction goBack. A DJI Fly não tem "Importar": cria-se uma missão
  qualquer na DJI Fly e substitui-se o KMZ dela pelo nosso (com o mesmo nome).

Fotos
  Uma foto em cada waypoint, com o drone parado (toPointAndStopWithDiscontinuityCurvature +
  takePhoto). É o modo comprovado na DJI Fly e o melhor para o obturador eletrónico dos Mini (foto
  parada não arrasta). O disparo por distância (multipleDistance) fica como opção experimental: está
  na especificação, mas não foi confirmado nos Mini.

Tudo o que é geometria trabalha no sistema de coordenadas do projeto (metros); só a exportação passa
a WGS84. A página desenha o que este módulo devolve: o que se vê é o que vai para o KMZ.
Pedidos: /api/plano/... (tratar_get, tratar_post no fim).
"""
import json
import math
import re
import time
import zipfile
from datetime import datetime
from pathlib import Path

import projeto_dados
import idioma

PASTA_APP = Path(__file__).resolve().parent
ID_PLANO = re.compile(r"^[a-z0-9_-]{1,60}$")
LIMITE_WAYPOINTS = 200          # a DJI Fly recusa missões com mais
ALTURA_MAX_UE = 120.0           # metros acima do solo (categoria aberta na UE)

# Cada drone: câmara (campo de visão diagonal, píxeis por resolução), obturador, a app que voa a
# missão e os códigos que essa app espera. Fontes: especificações da DJI; códigos da DJI Fly tirados de
# ficheiros gravados por ela (68/0 em todos os drones da DJI Fly); códigos da DJI Pilot 2 da página
# "Product Support" da Cloud API da DJI (M3E 77/0 câmara 66; M4E 99/0 câmara 88).
APPS = {
    "fly": {"nome": "DJI Fly", "limite": 200, "formato": "kmz",
            "como": "Sem importação na app: substitui-se o KMZ de uma missão de reserva (ver instruções)."},
    "pilot2": {"nome": "DJI Pilot 2", "limite": 1000, "formato": "kmz",
               "como": "Na DJI Pilot 2: Rota > Importar rota (KMZ/KML) e escolher o ficheiro."},
    "litchi": {"nome": "Litchi", "limite": 99, "formato": "csv",
               "como": "No Litchi Mission Hub (computador): Missions > Import > CSV; depois abrir a missão na app Litchi."},
    "nenhuma": {"nome": "Nenhuma (só planear)", "limite": 100000, "formato": None,
                "como": "Sem ficheiro de voo: linhas, fotos e pontos de apoio no KML e no DXF, para planear e implantar."},
}
DRONES = {
    "mini4pro": {"intervalo_s": {"48": 5, "12": 2}, "nome": "DJI Mini 4 Pro", "app": "fly", "fov_diag": 82.1, "enum": 68, "sub": 0,
                 "resolucoes": {"48": [8064, 6048], "12": [4032, 3024]}, "bateria_min": 25, "vel_max": 15, "mecanico": False},
    "mini3pro": {"intervalo_s": {"48": 5, "12": 2}, "nome": "DJI Mini 3 Pro", "app": "fly", "fov_diag": 82.1, "enum": 68, "sub": 0,
                 "resolucoes": {"48": [8064, 6048], "12": [4032, 3024]}, "bateria_min": 25, "vel_max": 15, "mecanico": False},
    "mini5pro": {"intervalo_s": {"50": 5, "12": 2}, "nome": "DJI Mini 5 Pro", "app": "fly", "fov_diag": 84.0, "enum": 68, "sub": 0,
                 "resolucoes": {"50": [8192, 6144], "12": [4096, 3072]}, "bateria_min": 28, "vel_max": 15, "mecanico": False,
                 "nota": "Campo de visão do Mini 5 Pro a confirmar nas especificações (usa-se 84°)."},
    "air3": {"intervalo_s": {"48": 5, "12": 2}, "nome": "DJI Air 3 (câmara grande angular)", "app": "fly", "fov_diag": 82.0, "enum": 68, "sub": 0,
             "resolucoes": {"48": [8064, 6048], "12": [4032, 3024]}, "bateria_min": 30, "vel_max": 15, "mecanico": False},
    "mavic3pro": {"intervalo_s": {"20": 2}, "nome": "DJI Mavic 3 Pro / Classic (Hasselblad)", "app": "fly", "fov_diag": 84.0, "enum": 68, "sub": 0,
                  "resolucoes": {"20": [5280, 3956]}, "bateria_min": 32, "vel_max": 15, "mecanico": False},
    "mavic4pro": {"intervalo_s": {"100": 10, "25": 2}, "nome": "DJI Mavic 4 Pro (Hasselblad)", "app": "fly", "fov_diag": 72.0, "enum": 68, "sub": 0,
                  "resolucoes": {"100": [12288, 8192], "25": [6144, 4096]}, "bateria_min": 38, "vel_max": 15, "mecanico": False,
                  "nota": "Mavic 4 Pro: fotos 3:2 e 28 mm (72°); a 100 MP, confirme o intervalo mínimo entre fotos."},
    "mavic3e": {"intervalo_s": {"20": 0.7}, "nome": "DJI Mavic 3 Enterprise (M3E)", "app": "pilot2", "fov_diag": 84.0, "enum": 77, "sub": 0, "payload": 66,
                "resolucoes": {"20": [5280, 3956]}, "bateria_min": 35, "vel_max": 15, "mecanico": True},
    "matrice4e": {"intervalo_s": {"20": 0.5}, "nome": "DJI Matrice 4E (câmara grande angular)", "app": "pilot2", "fov_diag": 84.0, "enum": 99, "sub": 0, "payload": 88,
                  "resolucoes": {"20": [5280, 3956]}, "bateria_min": 38, "vel_max": 15, "mecanico": True},
    "mavic2pro": {"intervalo_s": {"20": 2}, "nome": "DJI Mavic 2 Pro (Hasselblad)", "app": "litchi", "fov_diag": 77.0,
                  "resolucoes": {"20": [5472, 3648]}, "bateria_min": 22, "vel_max": 15, "mecanico": False,
                  "nota": "Mavic 2 Pro: a DJI GO 4 não faz waypoints; a missão vai para o Litchi (CSV)."},
    "phantom4pro": {"intervalo_s": {"20": 2}, "nome": "DJI Phantom 4 Pro / Pro V2", "app": "litchi", "fov_diag": 84.0,
                    "resolucoes": {"20": [5472, 3648]}, "bateria_min": 22, "vel_max": 15, "mecanico": True},
    "mavicair2": {"intervalo_s": {"48": 5, "12": 2}, "nome": "DJI Mavic Air 2", "app": "litchi", "fov_diag": 84.0,
                  "resolucoes": {"48": [8000, 6000], "12": [4000, 3000]}, "bateria_min": 25, "vel_max": 15, "mecanico": False},
    "mini2": {"intervalo_s": {"12": 2}, "nome": "DJI Mini 2", "app": "litchi", "fov_diag": 83.0,
              "resolucoes": {"12": [4000, 3000]}, "bateria_min": 22, "vel_max": 15, "mecanico": False},
    "personalizado": {"intervalo_s": {"x": 2}, "nome": "Personalizado (DJI Fly)", "app": "fly", "oculto": True, "fov_diag": 84.0, "enum": 68, "sub": 0,
                      "resolucoes": {"x": [4000, 3000]}, "bateria_min": 20, "vel_max": 15, "mecanico": False,
                      "nota": "Indique a imagem (píxeis) e o campo de visão diagonal da sua câmara."},
}

PADROES = {"drone": "mini4pro", "resolucao": "48", "exportar_para": "", "modo_altura": "gsd", "gsd_cm": 1.5, "altura": 80.0,
           "frontal": 80, "lateral": 70, "direcao": None, "margem": 10.0, "velocidade": 8.0, "paragem_s": 3.0,
           "cruzada": False, "pitch": -90, "largura": 40.0, "terreno": "", "disparo": "parado", "intervalo_s": None,
           "gcp_espaco": 200.0, "fov_diag": None, "img_w": None, "img_h": None}


# ---------------------------------------------------------------- utilitários
def agora():
    return datetime.now().isoformat(timespec="minutes")


def ler_json(arq, padrao):
    try:
        return json.loads(Path(arq).read_text("utf-8"))
    except (OSError, ValueError):
        return padrao


def gravar_json(arq, dados):
    arq = Path(arq)
    arq.parent.mkdir(parents=True, exist_ok=True)
    tmp = arq.with_name(arq.name + ".tmp")
    tmp.write_text(json.dumps(dados, ensure_ascii=False, indent=1), "utf-8")
    tmp.replace(arq)


def slug(texto):
    import unicodedata

    t = unicodedata.normalize("NFKD", str(texto)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9_-]+", "_", t).strip("_")[:50] or "plano"


def pasta_planos(pid):
    return projeto_dados.pasta(pid) / "fotogrametria" / "planos"


def pasta_saidas_plano(pid, plano_id):
    s = projeto_dados.pasta_saidas(pid)
    return (s / "fotogrametria" / "planos" / plano_id) if s else None


def epsg_projeto(pid):
    p = ler_json(projeto_dados.arq(pid, "projeto"), {})
    try:
        return int(p.get("epsg") or 3763)
    except (TypeError, ValueError):
        return 3763


def _transformador(epsg_de, epsg_para):
    from osgeo import osr

    a, b = osr.SpatialReference(), osr.SpatialReference()
    a.ImportFromEPSG(int(epsg_de))
    b.ImportFromEPSG(int(epsg_para))
    for s in (a, b):
        s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return osr.CoordinateTransformation(a, b)


def para_wgs84(epsg, pontos):
    """[(E, N)] no sistema do projeto -> [(lon, lat)]."""
    ct = _transformador(epsg, 4326)
    return [tuple(ct.TransformPoint(float(x), float(y))[:2]) for x, y in pontos]


# ---------------------------------------------------------------- os meus drones (comuns a todos os projetos)
def arq_meus_drones():
    return projeto_dados.PROJETOS / "drones.json"


def meus_drones():
    d = ler_json(arq_meus_drones(), {})
    return d if isinstance(d, dict) else {}


def drones_todos():
    """Os drones da lista e os criados pelo utilizador (ids "u_...")."""
    return {**DRONES, **{k: {**v, "meu": True} for k, v in meus_drones().items()}}


def drone_de(par):
    return drones_todos().get(par.get("drone")) or DRONES["mini4pro"]


def gravar_drone(pedido):
    """Cria ou altera um drone do utilizador. A câmara vem em píxeis + campo de visão diagonal, ou
    píxeis + largura do sensor e focal (mm), que vêm em qualquer ficha técnica."""
    d = pedido.get("drone") or {}
    nome = str(d.get("nome") or "").strip()[:60]
    try:
        w, h = int(d["w"]), int(d["h"])
        if w < 100 or h < 100:
            raise ValueError
    except (KeyError, TypeError, ValueError):
        return 400, {"erro": idioma.t("Indique o tamanho da imagem em píxeis (largura e altura).")}
    fov = d.get("fov_diag")
    if fov in (None, ""):
        try:
            sw, f = float(d["sensor_mm"]), float(d["focal_mm"])
            diag = sw * math.hypot(w, h) / w
            fov = math.degrees(2 * math.atan(diag / (2 * f)))
        except (KeyError, TypeError, ValueError, ZeroDivisionError):
            return 400, {"erro": idioma.t("Indique o campo de visão diagonal, ou a largura do sensor e a focal (mm).")}
    fov = float(fov)
    if not 10 <= fov <= 150 or not nome:
        return 400, {"erro": idioma.t("Nome em falta ou campo de visão fora do normal (10° a 150°).")}
    app = d.get("app") if d.get("app") in ("fly", "litchi", "nenhuma") else "nenhuma"
    todos = meus_drones()
    did = str(d.get("id") or "")
    if not did.startswith("u_") or did not in todos:
        base, did, k = "u_" + slug(nome), "u_" + slug(nome), 2
        while did in todos or did in DRONES:
            did, k = f"{base}_{k}", k + 1
    todos[did] = {"nome": nome, "app": app, "fov_diag": round(fov, 2), "resolucoes": {"x": [w, h]},
                  "bateria_min": max(3, min(int(float(d.get("bateria_min") or 20)), 120)),
                  "vel_max": 15, "mecanico": bool(d.get("mecanico")), "enum": 68, "sub": 0,
                  "sensor_mm": d.get("sensor_mm"), "focal_mm": d.get("focal_mm"), "intervalo_s": {"x": 2}}
    gravar_json(arq_meus_drones(), todos)
    return 200, {"ok": True, "id": did, "drone": todos[did]}


def apagar_drone(pedido):
    todos = meus_drones()
    did = str(pedido.get("id") or "")
    if did not in todos:
        return 404, {"erro": idioma.t("Drone não encontrado.")}
    del todos[did]
    gravar_json(arq_meus_drones(), todos)
    return 200, {"ok": True}


def app_efetiva(par):
    """A app para que se exporta: a escolhida no plano ou a do drone. A DJI Pilot 2 precisa dos
    códigos do drone e da câmara, que só os drones de empresa da lista têm."""
    d = drone_de(par)
    a = par.get("exportar_para") or d["app"]
    if a == "pilot2" and "payload" not in d:
        a = d["app"] if d["app"] != "pilot2" else "nenhuma"
    return a if a in APPS else "nenhuma"


# ---------------------------------------------------------------- câmara
def camara(par):
    """Imagem (px), campo de visão e pegada no chão por metro de altura."""
    d = drone_de(par)
    res = d["resolucoes"].get(str(par.get("resolucao")), next(iter(d["resolucoes"].values())))
    w = int(par.get("img_w") or res[0]) if par.get("drone") == "personalizado" else res[0]
    h = int(par.get("img_h") or res[1]) if par.get("drone") == "personalizado" else res[1]
    fov = float(par.get("fov_diag") or d["fov_diag"]) if par.get("drone") == "personalizado" else d["fov_diag"]
    diag_por_m = 2 * math.tan(math.radians(fov) / 2)           # diagonal da pegada por metro de altura
    k = diag_por_m / math.hypot(w, h)
    return {"w": w, "h": h, "fov": fov, "largura_por_m": w * k, "altura_por_m": h * k, "gsd_por_m": k}


def altura_e_gsd(par):
    c = camara(par)
    if par.get("modo_altura") == "altura":
        H = float(par.get("altura") or 80)
    else:
        H = float(par.get("gsd_cm") or 2.5) / 100 / c["gsd_por_m"]
    return H, H * c["gsd_por_m"] * 100, c


# ---------------------------------------------------------------- geometria (OGR, no sistema do projeto)
def _poligono(pontos):
    from osgeo import ogr

    anel = ogr.Geometry(ogr.wkbLinearRing)
    for x, y in pontos:
        anel.AddPoint_2D(float(x), float(y))
    anel.AddPoint_2D(float(pontos[0][0]), float(pontos[0][1]))
    p = ogr.Geometry(ogr.wkbPolygon)
    p.AddGeometry(anel)
    return p if p.IsValid() else p.Buffer(0)


def _ponto(x, y):
    from osgeo import ogr

    p = ogr.Geometry(ogr.wkbPoint)
    p.AddPoint_2D(float(x), float(y))
    return p


def _linha(pontos):
    from osgeo import ogr

    l = ogr.Geometry(ogr.wkbLineString)
    for x, y in pontos:
        l.AddPoint_2D(float(x), float(y))
    return l


def _segmentos(geom):
    """Lista de [(x, y), ...] das linhas de uma geometria OGR (linha ou multilinha)."""
    from osgeo import ogr

    if geom is None or geom.IsEmpty():
        return []
    t = ogr.GT_Flatten(geom.GetGeometryType())
    if t == ogr.wkbLineString:
        return [[geom.GetPoint_2D(i) for i in range(geom.GetPointCount())]]
    out = []
    for i in range(geom.GetGeometryCount()):
        out += _segmentos(geom.GetGeometryRef(i))
    return out


def direcao_automatica(pontos):
    """Ângulo (graus, a partir do Este) do lado maior do retângulo mínimo: menos linhas e voltas."""
    from osgeo import ogr

    casca = _poligono(pontos).ConvexHull()
    anel = casca.GetGeometryRef(0)
    pts = [anel.GetPoint_2D(i) for i in range(anel.GetPointCount())]
    melhor, ang = None, 0.0
    for i in range(len(pts) - 1):
        a = math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0])
        c, s = math.cos(-a), math.sin(-a)
        xs = [x * c - y * s for x, y in pts]
        ys = [x * s + y * c for x, y in pts]
        area = (max(xs) - min(xs)) * (max(ys) - min(ys))
        if melhor is None or area < melhor:
            melhor, ang = area, a
    return math.degrees(ang) % 180


def _amostrar(seg, passo):
    """Pontos ao longo de uma polilinha, de 'passo' em 'passo' metros, incluindo os dois extremos."""
    comp = [0.0]
    for (x0, y0), (x1, y1) in zip(seg, seg[1:]):
        comp.append(comp[-1] + math.hypot(x1 - x0, y1 - y0))
    L = comp[-1]
    if L < 1e-6:
        return [tuple(seg[0])]
    n = max(1, math.ceil(L / passo - 1e-9))
    out, j = [], 0
    for k in range(n + 1):
        s = L * k / n
        while j < len(comp) - 2 and comp[j + 1] < s:
            j += 1
        t = 0 if comp[j + 1] == comp[j] else (s - comp[j]) / (comp[j + 1] - comp[j])
        (x0, y0), (x1, y1) = seg[j], seg[j + 1]
        out.append((x0 + t * (x1 - x0), y0 + t * (y1 - y0)))
    return out


def linhas_area(pontos, angulo_graus, espacamento, margem):
    """Linhas paralelas a 'angulo' que cobrem a área alargada da margem, em zigue-zague."""
    from osgeo import ogr

    zona = _poligono(pontos).Buffer(margem, 4) if margem > 0 else _poligono(pontos)
    a = math.radians(angulo_graus)
    c, s = math.cos(a), math.sin(a)
    anel = zona.ConvexHull().GetGeometryRef(0)
    pts = [anel.GetPoint_2D(i) for i in range(anel.GetPointCount())]
    # coordenadas no referencial rodado: u ao longo das linhas, v através
    us = [x * c + y * s for x, y in pts]
    vs = [-x * s + y * c for x, y in pts]
    v0, v1 = min(vs), max(vs)
    n = max(1, math.ceil((v1 - v0) / espacamento))
    meio = (v0 + v1) / 2
    linhas = []
    for k in range(n):
        v = meio + (k - (n - 1) / 2) * espacamento
        p0 = (min(us) - 10) * c - v * s, (min(us) - 10) * s + v * c
        p1 = (max(us) + 10) * c - v * s, (max(us) + 10) * s + v * c
        for seg in _segmentos(_linha([p0, p1]).Intersection(zona)):
            linhas.append(seg)
    # ordem: por v e, dentro da mesma linha, pelos segmentos; sentidos alternados
    def chave(seg):
        x, y = seg[0]
        return round(-x * s + y * c, 3), x * c + y * s
    linhas.sort(key=chave)
    out = []
    for i, seg in enumerate(linhas):
        seg = sorted(seg, key=lambda p: p[0] * c + p[1] * s)
        out.append(seg if i % 2 == 0 else seg[::-1])
    return out


def _desvio(eixo, d):
    """Polilinha paralela ao eixo, a 'd' metros (positivo = à esquerda), com esquinas em bissetriz."""
    out = []
    n = len(eixo)
    for i in range(n):
        if i == 0:
            dx, dy = eixo[1][0] - eixo[0][0], eixo[1][1] - eixo[0][1]
            L = math.hypot(dx, dy) or 1
            nx, ny = -dy / L, dx / L
            f = 1.0
        elif i == n - 1:
            dx, dy = eixo[-1][0] - eixo[-2][0], eixo[-1][1] - eixo[-2][1]
            L = math.hypot(dx, dy) or 1
            nx, ny = -dy / L, dx / L
            f = 1.0
        else:
            ax, ay = eixo[i][0] - eixo[i - 1][0], eixo[i][1] - eixo[i - 1][1]
            bx, by = eixo[i + 1][0] - eixo[i][0], eixo[i + 1][1] - eixo[i][1]
            la, lb = math.hypot(ax, ay) or 1, math.hypot(bx, by) or 1
            n1 = (-ay / la, ax / la)
            n2 = (-by / lb, bx / lb)
            nx, ny = n1[0] + n2[0], n1[1] + n2[1]
            L = math.hypot(nx, ny) or 1
            nx, ny = nx / L, ny / L
            cosm = nx * n1[0] + ny * n1[1]
            f = 1 / max(cosm, 0.5)          # limitar o bico nas curvas muito fechadas
        out.append((eixo[i][0] + nx * d * f, eixo[i][1] + ny * d * f))
    return out


def linhas_corredor(eixo, largura, espacamento, margem, pegada_largura):
    """Linhas paralelas ao eixo do corredor, centradas, a cobrir a largura + margem."""
    cobrir = largura + 2 * margem
    n = max(1, math.ceil(max(cobrir - pegada_largura, 0) / espacamento) + 1)
    linhas = []
    for k in range(n):
        d = (k - (n - 1) / 2) * espacamento
        seg = _desvio(eixo, d)
        linhas.append(seg if k % 2 == 0 else seg[::-1])
    return linhas


# ---------------------------------------------------------------- partir um voo pelo tempo (Planeador de Voos)
def _tempos_linhas(r, par):
    """[(índice, passagem, segundos da linha, início, fim)] de um cálculo: voo ao longo da linha, paragens por foto e
    a volta no fim (em andamento). Sem a ida e volta desde a descolagem nem a subida."""
    paragem = float(par.get("paragem_s") or 3) if not r["andamento"] else 0.0
    fotos = {}
    for f in r["fotos_pos"]:
        fotos[f["linha"]] = fotos.get(f["linha"], 0) + 1
    out = []
    for i, l in enumerate(r["linhas"]):
        pts = l["pontos"]
        comp = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(pts, pts[1:]))
        t = comp / r["velocidade"] + fotos.get(i, 0) * paragem + (6 if r["andamento"] else 0)
        out.append((i, l["passagem"], t, pts[0], pts[-1]))
    return out


def tempo_sem_ida(plano, terreno=None):
    """Segundos de um plano sem a ida e volta desde a descolagem: linhas, passagens entre linhas, paragens e voltas."""
    r = calcular_com(plano, terreno)
    if not r["ok"]:
        return 0.0
    tl = _tempos_linhas(r, {**PADROES, **(plano.get("parametros") or {})})
    return sum(t for _, _, t, _, _ in tl) + sum(math.hypot(b[3][0] - a[4][0], b[3][1] - a[4][1]) / r["velocidade"]
                                                for a, b in zip(tl, tl[1:]))


def _agrupar_tempos(tempos, modo, valor):
    """Grupos de índices seguidos de 'tempos' (segundos de cada unidade, já com a passagem para ela): por minutos
    (termina na última unidade que cabe) ou por número (o maior grupo o mais pequeno possível). (grupos, aviso)."""
    n = len(tempos)
    if modo == "numero":
        k = int(valor)
        lo, hi = max(tempos), sum(tempos)
        for _ in range(60):                      # o menor limite com que o guloso dá k grupos ou menos
            meio = (lo + hi) / 2
            g, s = 1, 0.0
            for t in tempos:
                if s + t > meio and s > 0:
                    g, s = g + 1, t
                else:
                    s += t
            lo, hi = (lo, meio) if g <= k else (meio, hi)
        grupos, atual, s = [], [], 0.0
        for i, t in enumerate(tempos):
            faltam = k - len(grupos) - 1         # grupos ainda por abrir depois do atual
            if atual and (s + t > hi * (1 + 1e-9) or n - i == faltam):
                grupos.append(atual)
                atual, s = [], 0.0
            atual.append(i)
            s += t
            if n - i - 1 == k - len(grupos) - 1 and atual:     # cada unidade que resta tem de ser um grupo
                grupos.append(atual)
                atual, s = [], 0.0
        if atual:
            grupos.append(atual)
        return grupos, None
    lim = float(valor) * 60
    grupos, atual, s, aviso = [], [], 0.0, None
    for i, t in enumerate(tempos):
        if atual and s + t > lim:
            grupos.append(atual)
            atual, s = [], 0.0
        if t > lim:
            aviso = "Há linhas que sozinhas passam do tempo pedido: ficam cada uma numa parte."
        atual.append(i)
        s += t
    if atual:
        grupos.append(atual)
    return grupos, aviso


def _faixa_poligono(geo, ang_graus, v_lo, v_hi):
    """A parte da área entre v_lo e v_hi (coordenada através das linhas, no referencial rodado). (anel, aviso)."""
    a = math.radians(ang_graus)
    c, s = math.cos(a), math.sin(a)
    U = 1e6
    cantos = [(u, v) for u, v in ((-U, v_lo), (U, v_lo), (U, v_hi), (-U, v_hi))]
    faixa = _poligono([(u * c - v * s, u * s + v * c) for u, v in cantos])
    g = _poligono(geo).Intersection(faixa)
    if g is None or g.IsEmpty():
        return None, None
    aviso = None
    if g.GetGeometryCount() and g.GetGeometryRef(0).GetGeometryCount():          # multipolígono: fica o maior pedaço
        pedacos = [g.GetGeometryRef(i) for i in range(g.GetGeometryCount())]
        g = max(pedacos, key=lambda q: q.GetArea())
        aviso = "Uma das partes da área ficou em mais de um pedaço: fica só o maior."
    anel = g.GetGeometryRef(0)
    pts = [list(anel.GetPoint_2D(i)) for i in range(anel.GetPointCount())]
    if len(pts) > 3 and pts[0] == pts[-1]:
        pts = pts[:-1]
    return (pts if len(pts) >= 3 else None), aviso


def _troco_eixo(eixo, d0, d1):
    """O troço da polilinha entre as distâncias d0 e d1 (metros desde o início)."""
    out, acum = [], 0.0
    for a, b in zip(eixo, eixo[1:]):
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        ponto = lambda d: [a[0] + (b[0] - a[0]) * (d - acum) / L, a[1] + (b[1] - a[1]) * (d - acum) / L]   # noqa: E731
        if L > 0 and acum + L >= d0 and acum <= d1:
            if not out:
                out.append(ponto(max(d0, acum)))
            fim = ponto(min(d1, acum + L))
            if math.hypot(fim[0] - out[-1][0], fim[1] - out[-1][1]) > 1e-6:
                out.append(fim)
        acum += L
    return out


def partir_com(plano, modo, valor, terreno=None):
    """Parte um voo (área ou corredor) em partes por minutos (cada parte acaba na última linha de voo que cabe) ou
    por número de partes (tempos o mais parecidos possível). O tempo não conta a ida e volta desde a descolagem.
    Devolve {ok, avisos, partes: [{geometria, tipo, minutos, linhas_n}]}, no sistema métrico do plano."""
    par = {**PADROES, **(plano.get("parametros") or {})}
    tipo = "corredor" if plano.get("tipo") == "corredor" else "area"
    geo = [list(p[:2]) for p in plano.get("geometria") or []]
    try:
        valor = float(valor)
    except (TypeError, ValueError):
        valor = 0
    if modo not in ("minutos", "numero") or valor <= 0:
        return {"ok": False, "avisos": ["Indique os minutos por voo ou o número de partes."], "partes": []}
    r = calcular_com(plano, terreno)
    if not r["ok"]:
        return {"ok": False, "avisos": r["avisos"], "partes": []}
    tl = _tempos_linhas(r, par)
    principal = [x for x in tl if x[1] == "principal"]
    fator = sum(x[2] for x in tl) / max(1e-9, sum(x[2] for x in principal))   # a grelha cruzada pesa em cada parte
    avisos, partes = [], []
    if tipo == "area":
        ang = math.radians(r["direcao"])
        c, s = math.cos(ang), math.sin(ang)
        vde = lambda p: -p[0] * s + p[1] * c                                       # noqa: E731
        unidades = []                       # linhas da mesma faixa (área côncava) ficam juntas: [v, segundos, n, início, fim]
        for _, _, t, ini, fim in principal:
            v = round(vde(ini), 2)
            if unidades and abs(unidades[-1][0] - v) < 0.01:
                u = unidades[-1]
                u[1] += t + math.hypot(ini[0] - u[4][0], ini[1] - u[4][1]) / r["velocidade"]
                u[2] += 1
                u[4] = fim
            else:
                passagem = math.hypot(ini[0] - unidades[-1][4][0], ini[1] - unidades[-1][4][1]) / r["velocidade"] if unidades else 0
                unidades.append([v, t + passagem, 1, ini, fim])
        if modo == "numero" and not 2 <= int(valor) <= min(99, len(unidades)):
            return {"ok": False, "avisos": [f"Com estes parâmetros a área tem {len(unidades)} linhas de voo: "
                                             f"escolha entre 2 e {min(99, len(unidades))} partes."], "partes": []}
        grupos, aviso = _agrupar_tempos([u[1] * fator for u in unidades], modo, valor)
        if len(grupos) > 99:
            return {"ok": False, "avisos": [f"Dava {len(grupos)} partes: o máximo é 99. Aumente os minutos."], "partes": []}
        avisos += [aviso] if aviso else []
        vs = [u[0] for u in unidades]       # as faixas vêm por ordem crescente de v (linhas_area)
        for gi, g in enumerate(grupos):
            lo = -1e9 if gi == 0 else (vs[grupos[gi - 1][-1]] + vs[g[0]]) / 2
            hi = 1e9 if gi == len(grupos) - 1 else (vs[g[-1]] + vs[grupos[gi + 1][0]]) / 2
            anel, av = _faixa_poligono(geo, r["direcao"], lo, hi)
            if av and av not in avisos:
                avisos.append(av)
            if anel:
                partes.append({"geometria": [[round(x, 3), round(y, 3)] for x, y in anel], "tipo": "area",
                               "linhas_n": sum(unidades[i][2] for i in g)})
    else:
        comp = _linha(geo).Length()
        total = tempo_sem_ida(plano, terreno)
        if modo == "numero":
            k = int(valor)
            if not 2 <= k <= 99:
                return {"ok": False, "avisos": ["Escolha entre 2 e 99 partes."], "partes": []}
            cortes = [comp * i / k for i in range(k + 1)]
        else:
            lim = valor * 60
            passo = comp * lim / max(total, 1e-9)
            for _ in range(25):                 # as passagens entre linhas repetem-se em cada parte: encolher até caber
                n = max(1, math.ceil(comp / passo - 1e-9))
                if n > 99:
                    return {"ok": False, "avisos": [f"Dava {n} partes: o máximo é 99. Aumente os minutos."], "partes": []}
                cortes = [min(comp, passo * i) for i in range(n)] + [comp]
                maior = max(tempo_sem_ida({**plano, "geometria": _troco_eixo(geo, a, b)}, terreno)
                            for a, b in zip(cortes, cortes[1:]) if b - a > 1)
                if maior <= lim or passo < 20:
                    break
                passo *= 0.95
        for a, b in zip(cortes, cortes[1:]):
            if b - a > 1:
                partes.append({"geometria": [[round(x, 3), round(y, 3)] for x, y in _troco_eixo(geo, a, b)],
                               "tipo": "corredor", "linhas_n": len(principal)})
    for p in partes:                        # minutos do plano de cada parte (o que se vai voar), sem a ida e volta
        p["minutos"] = round(tempo_sem_ida({**plano, "tipo": p["tipo"], "geometria": p["geometria"]}, terreno) / 60, 1)
    if len(partes) < 2:
        avisos.append(idioma.t("Com estes valores o voo não se parte: cabe num só."))
    return {"ok": len(partes) >= 2, "avisos": avisos, "partes": partes}


# ---------------------------------------------------------------- terreno
class Terreno:
    """Cota do terreno a partir de uma superfície do projeto (vértices do TIN) ou dos pontos."""

    def __init__(self, pid, fonte):
        self.ok = False
        self.nome = ""
        pts = []
        if fonte and fonte.startswith("sup:"):
            sid = fonte[4:]
            arq = projeto_dados.arq_sup(pid, sid)
            d = ler_json(arq, {}) if arq else {}
            pts = [p[:3] for p in d.get("pontos", []) if len(p) >= 3]
            nomes = {s["id"]: s.get("nome", s["id"]) for s in projeto_dados.ler_indice_sups(pid).get("superficies", [])}
            self.nome = f"superfície {nomes.get(sid, sid)}"
        elif fonte == "pontos":
            pts = [(p["x"], p["y"], p["z"]) for p in projeto_dados.ler_pontos(pid)["pontos"]
                   if isinstance(p.get("z"), (int, float))]
            self.nome = "pontos do projeto"
        if len(pts) >= 3:
            import numpy as np
            from scipy.interpolate import LinearNDInterpolator, NearestNDInterpolator

            a = np.array(pts, float)
            self._lin = LinearNDInterpolator(a[:, :2], a[:, 2])
            self._viz = NearestNDInterpolator(a[:, :2], a[:, 2])
            self.ok = True

    @classmethod
    def vazio(cls):
        """Sem relevo: as alturas contam a partir da descolagem (o Planeador de Voos sem projeto ligado)."""
        return cls(None, "")

    def z(self, x, y):
        if not self.ok:
            return None
        v = float(self._lin(x, y))
        return v if math.isfinite(v) else float(self._viz(x, y))   # fora do TIN: o vértice mais próximo


# ---------------------------------------------------------------- o plano
def calcular(pid, plano):
    """Linhas, fotos, missões, estatísticas e avisos de um plano (sem gravar nada)."""
    par = {**PADROES, **(plano.get("parametros") or {})}
    return calcular_com(plano, Terreno(pid, par.get("terreno")))


def calcular_com(plano, terreno=None):
    """O mesmo que calcular(), com o terreno já escolhido (None = sem relevo). Não precisa de um projeto do
    Vértice: as coordenadas estão num sistema métrico qualquer (o Planeador de Voos escolhe-o)."""
    terreno = terreno or Terreno.vazio()
    par = {**PADROES, **(plano.get("parametros") or {})}
    geo = plano.get("geometria") or []
    tipo = plano.get("tipo", "area")
    avisos = []
    if (tipo == "area" and len(geo) < 3) or (tipo == "corredor" and len(geo) < 2):
        return {"ok": False, "avisos": ["Desenhe a área (3 ou mais vértices) ou o eixo do corredor (2 ou mais)."]}
    H, gsd_cm, cam = altura_e_gsd(par)
    larg = cam["largura_por_m"] * H            # pegada através da linha (lado maior da foto)
    comp = cam["altura_por_m"] * H             # pegada ao longo da linha
    esp_linhas = larg * (1 - float(par["lateral"]) / 100)
    esp_fotos = comp * (1 - float(par["frontal"]) / 100)
    margem = float(par.get("margem") or 0)
    drone = drone_de(par)

    passagens = []
    if tipo == "area":
        ang = float(par["direcao"]) if par.get("direcao") not in (None, "") else direcao_automatica(geo)
        passagens.append(("principal", linhas_area(geo, ang, esp_linhas, margem)))
        if par.get("cruzada"):
            passagens.append(("cruzada", linhas_area(geo, ang + 90, esp_linhas, margem)))
    else:
        ang = None
        passagens.append(("principal", linhas_corredor(geo, float(par.get("largura") or 40), esp_linhas, margem, larg)))

    descolagem = plano.get("descolagem") or None
    if not descolagem:
        descolagem = list(passagens[0][1][0][0]) if passagens and passagens[0][1] else list(geo[0])
    z0 = terreno.z(*descolagem) if terreno.ok else None
    if par.get("terreno") and not terreno.ok:
        avisos.append(idioma.t("A fonte de terreno escolhida não tem pontos suficientes: alturas sem relevo."))

    andamento = par.get("disparo") in ("andamento", "distancia")
    waypoints, fotos_todas, linhas_out = [], [], []

    def ponto(x, y, li, nome):
        zt = terreno.z(x, y) if terreno.ok else None
        rel = H + ((zt - z0) if (zt is not None and z0 is not None) else 0.0)
        return {"x": round(x, 3), "y": round(y, 3), "h": round(rel, 2), "linha": li, "passagem": nome,
                "z_terreno": round(zt, 2) if zt is not None else None}
    for nome, linhas in passagens:
        for seg in linhas:
            li = len(linhas_out)
            linhas_out.append({"passagem": nome, "pontos": [list(p) for p in seg]})
            fotos = [ponto(x, y, li, nome) for x, y in _amostrar(seg, esp_fotos)]
            fotos_todas += fotos
            if not andamento:
                waypoints += fotos                     # uma paragem por foto
            else:
                # só os vértices da linha; com relevo, um ponto a cada ~40 m para a altura acompanhar o terreno
                pts = []
                for (x0, y0), (x1, y1) in zip(seg, seg[1:]):
                    n = max(1, math.ceil(math.hypot(x1 - x0, y1 - y0) / 40)) if terreno.ok else 1
                    pts += [(x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n) for k in range(n)]
                pts.append(tuple(seg[-1]))
                waypoints += [ponto(x, y, li, nome) for x, y in pts]
    if not waypoints:
        return {"ok": False, "avisos": ["A área é pequena demais para estes parâmetros."]}

    # missões: até 200 waypoints e o tempo de uma bateria; corta de preferência no fim de uma linha
    vel = max(1.0, min(float(par.get("velocidade") or 8), drone["vel_max"]))
    paragem = float(par.get("paragem_s") or 3) if not andamento else 0.0
    res_atual = str(par.get("resolucao")) if str(par.get("resolucao")) in drone["resolucoes"] else next(iter(drone["resolucoes"]))
    intervalo = float(par.get("intervalo_s") or (drone.get("intervalo_s") or {}).get(res_atual) or 2)
    vel_pedida = vel
    if andamento:                       # a câmara não dispara mais depressa do que o seu intervalo mínimo
        vel = max(1.0, min(vel, esp_fotos / intervalo * 0.95))
    app_id = app_efetiva(par)
    app = APPS[app_id]
    limite = app["limite"]
    bat_s = drone["bateria_min"] * 60

    def tempo(wps):
        if not wps:
            return 0.0
        d = math.hypot(wps[0]["x"] - descolagem[0], wps[0]["y"] - descolagem[1]) * 2   # ida e volta
        d += sum(math.hypot(b["x"] - a["x"], b["y"] - a["y"]) for a, b in zip(wps, wps[1:]))
        subida = 2 * max(w["h"] for w in wps) / 4.0                                       # subir e descer a ~4 m/s
        voltas = len({w["linha"] for w in wps}) * 6 if andamento else 0                   # travar e virar no fim das linhas
        return d / vel + len(wps) * paragem + voltas + subida + 30

    missoes, atual = [], []
    por_linha = {}
    for w in waypoints:
        por_linha.setdefault(w["linha"], []).append(w)
    for li in sorted(por_linha):
        bloco = por_linha[li]
        while bloco:
            cabe = limite - len(atual)
            if len(bloco) <= cabe and tempo(atual + bloco) <= bat_s:
                atual += bloco
                bloco = []
            elif atual:
                missoes.append(atual)
                atual = []
            else:                                  # a linha sozinha não cabe: parte-se
                n = min(limite, len(bloco))
                while n > 2 and tempo(bloco[:n]) > bat_s:
                    n = int(n * 0.8)
                missoes.append(bloco[:n])
                bloco = bloco[n:]
    if atual:
        missoes.append(atual)

    zs = [w["h"] for w in waypoints]
    area_ha = _poligono(geo).GetArea() / 1e4 if tipo == "area" else None
    comp_eixo = _linha(geo).Length() if tipo == "corredor" else None
    if H > ALTURA_MAX_UE:
        avisos.append(idioma.t("Altura de {h} m acima do solo: o limite na categoria aberta da UE é 120 m.", h=idioma.num(H, 0)))
    if max(zs) > ALTURA_MAX_UE + 1:
        avisos.append(idioma.t("Com o relevo, há waypoints a {h} m acima da descolagem: confirme os limites legais e "
                               "a altura máxima configurada na DJI Fly.", h=idioma.num(max(zs), 0)))
    if min(zs) < 15:
        avisos.append(idioma.t("Há waypoints a só {h} m acima da descolagem: atenção a árvores, postes e linhas elétricas.", h=idioma.num(min(zs), 0)))
    if len(missoes) > 1:
        avisos.append(idioma.t("{n} missões (máximo {limite} waypoints por missão na {app} e o tempo de uma bateria): cada uma é um {formato}.",
                               n=len(missoes), limite=limite, app=app["nome"], formato=app["formato"].upper()) if app["formato"] else
                      idioma.t("{n} missões (máximo {limite} waypoints por missão na {app} e o tempo de uma bateria), pelo tempo de bateria.",
                               n=len(missoes), limite=limite, app=app["nome"]))
    gsd_m = gsd_cm / 100
    if andamento:
        if vel < vel_pedida - 0.05:
            avisos.append(idioma.t("Velocidade baixada de {de} para {v} m/s: com fotos a cada {e} m, a câmara precisa de {i} s entre "
                                   "fotos (intervalo mínimo). Fotos a 12 MP ou menos sobreposição frontal permitem ir mais depressa.",
                                   de=f"{vel_pedida:g}".replace(".", idioma.num(0.5, 1)[1]), v=idioma.num(vel, 1), e=idioma.num(esp_fotos, 1),
                                   i=f"{intervalo:g}".replace(".", idioma.num(0.5, 1)[1])))
        arrasto = vel * (1 / 1000) / gsd_m              # píxeis de arrasto a 1/1000 s
        if arrasto > 0.5:
            avisos.append(idioma.t("A {v} m/s, com 1/1000 s, a foto arrasta {px} px: use 1/1600 s ou mais rápido, ou baixe a velocidade.",
                                   v=idioma.num(vel, 1), px=idioma.num(arrasto, 1)))
        if app_id == "fly":
            avisos.append(idioma.t("DJI Fly: o disparo por distância numa missão ainda não está confirmado nos drones de consumo. Faça um voo "
                                   "curto de teste. Alternativa: na câmara, disparo temporizado a cada {s} s, a {v} m/s.",
                                   s=idioma.num(esp_fotos / vel, 1), v=idioma.num(vel, 1)))
    if par.get("exportar_para") and par.get("exportar_para") != app_id:
        avisos.append(idioma.t("A {pedida} precisa dos códigos do drone e da câmara, que este drone não tem: exporta-se para a {app}.",
                               pedida=APPS.get(par["exportar_para"], {}).get("nome", par["exportar_para"]), app=app["nome"]))
    if drone.get("nota"):
        avisos.append(drone["nota"])
    if not drone.get("mecanico") and not andamento:
        avisos.append(idioma.t("Obturador eletrónico: com fotos paradas (padrão) não há arrasto."))
    elif not drone.get("mecanico"):
        avisos.append(idioma.t("Obturador eletrónico em andamento: as fotos ficam ligeiramente deformadas; ligue a correção do obturador "
                               "eletrónico (rolling shutter) no processamento (ODM ou Metashape)."))

    return {
        "ok": True,
        "altura": round(H, 1), "gsd_cm": round(gsd_cm, 2), "pegada": [round(larg, 1), round(comp, 1)],
        "espacamento_linhas": round(esp_linhas, 1), "espacamento_fotos": round(esp_fotos, 1),
        "direcao": round(ang, 1) if ang is not None else None,
        "linhas": linhas_out, "waypoints": waypoints, "fotos_pos": fotos_todas, "descolagem": descolagem,
        "andamento": andamento, "intervalo_s": intervalo, "segundos_por_foto": round(esp_fotos / vel, 1),
        "z_descolagem": round(z0, 2) if z0 is not None else None, "terreno": terreno.nome if terreno.ok else "",
        "missoes": [{"inicio": waypoints.index(m[0]), "n": len(m), "minutos": round(tempo(m) / 60, 1),
                     "fotos": len(m) if not andamento else sum(1 for f in fotos_todas if f["linha"] in {w["linha"] for w in m}),
                     "distancia_m": round(sum(math.hypot(b["x"] - a["x"], b["y"] - a["y"]) for a, b in zip(m, m[1:])))}
                    for m in missoes],
        "fotos": len(fotos_todas), "waypoints_n": len(waypoints), "area_ha": round(area_ha, 2) if area_ha is not None else None,
        "comprimento_m": round(comp_eixo) if comp_eixo is not None else None,
        "minutos_total": round(sum(tempo(m) for m in missoes) / 60, 1),
        "altura_min": round(min(zs), 1), "altura_max": round(max(zs), 1),
        "velocidade": vel, "avisos": avisos,
        "camara": {"w": cam["w"], "h": cam["h"], "fov": cam["fov"]},
        "app": app_id, "app_nome": app["nome"], "formato": app["formato"],
    }


# ---------------------------------------------------------------- pontos de apoio sugeridos
def sugerir_gcps(pid, plano):
    """Distribuição sugerida dos pontos de apoio (PA) e de verificação (PV).

    Área: nos vértices da envolvente (recuados 10 m para dentro) e numa grelha interior com o
    espaçamento pedido; verificação nos sítios interiores mais longe dos de apoio.
    Corredor: aos pares, em ziguezague dos dois lados, de 'espaçamento' em 'espaçamento' metros, com
    os dois extremos; verificação no eixo, a meio entre apoios (um sim, um não)."""
    par = {**PADROES, **(plano.get("parametros") or {})}
    return sugerir_gcps_com(plano, Terreno(pid, par.get("terreno")))


def sugerir_gcps_com(plano, terreno=None):
    """O mesmo que sugerir_gcps(), com o terreno já escolhido (None = sem cota)."""
    terreno = terreno or Terreno.vazio()
    par = {**PADROES, **(plano.get("parametros") or {})}
    geo = plano.get("geometria") or []
    S = max(50.0, float(par.get("gcp_espaco") or 200))
    apoio, verif = [], []
    if plano.get("tipo") == "corredor" and len(geo) >= 2:
        L = _linha(geo).Length()
        meia = max(float(par.get("largura") or 40) / 2 - 5, 3)
        esq, dir_ = _linha(_desvio(geo, meia)), _linha(_desvio(geo, -meia))
        n = max(1, math.ceil(L / S))
        for k in range(n + 1):
            f = k / n
            lado = esq if k % 2 == 0 else dir_
            apoio.append(lado.Value(f * lado.Length()).GetPoint_2D() if hasattr(lado, "Value") else None)
            if k in (0, n):                              # extremos: os dois lados
                outro = dir_ if lado is esq else esq
                apoio.append(outro.Value(f * outro.Length()).GetPoint_2D())
            if k < n and k % 2 == 0:
                eixo = _linha(geo)
                verif.append(eixo.Value((k + 0.5) / n * eixo.Length()).GetPoint_2D())
    elif len(geo) >= 3:
        from osgeo import ogr

        pol = _poligono(geo)
        # em áreas pequenas o espaçamento encolhe: sempre os cantos e pelo menos um de verificação
        S = min(S, max(30.0, math.sqrt(pol.GetArea()) / 1.5))
        dentro = pol.Buffer(-10) if pol.Buffer(-10) and not pol.Buffer(-10).IsEmpty() else pol
        anel = dentro.ConvexHull().GetGeometryRef(0)
        for i in range(anel.GetPointCount() - 1):
            p = anel.GetPoint_2D(i)
            if all(math.hypot(p[0] - q[0], p[1] - q[1]) > S / 2 for q in apoio):
                apoio.append(p)
        xmin, xmax, ymin, ymax = pol.GetEnvelope()
        grelha = []
        y = ymin + S / 2
        while y < ymax:
            x = xmin + S / 2
            while x < xmax:
                pt = ogr.Geometry(ogr.wkbPoint)
                pt.AddPoint_2D(x, y)
                if dentro.Contains(pt):
                    grelha.append((x, y))
                x += S / 2
            y += S / 2
        if not grelha:                       # área pequena: o centro serve de candidato
            c = dentro.Centroid().GetPoint_2D()
            grelha = [c]
        for p in grelha:                     # interior: a S do que já existe
            if all(math.hypot(p[0] - q[0], p[1] - q[1]) >= S * 0.9 for q in apoio):
                apoio.append(p)
        nv = max(1 if len(apoio) <= 5 else 2, round(len(apoio) * 0.3))
        candidatos = [p for p in grelha if all(math.hypot(p[0] - q[0], p[1] - q[1]) >= S * 0.3 for q in apoio)]
        for _ in range(nv):                  # os mais afastados dos já escolhidos
            if not candidatos:
                break
            usados = apoio + verif
            p = max(candidatos, key=lambda c: min(math.hypot(c[0] - q[0], c[1] - q[1]) for q in usados))
            verif.append(p)
            candidatos.remove(p)
    out = []
    for papel, lista, pref in (("apoio", apoio, "PA"), ("verificacao", verif, "PV")):
        for i, p in enumerate([p for p in lista if p], 1):
            z = terreno.z(*p) if terreno.ok else None
            out.append({"nome": f"{pref}{i}", "x": round(p[0], 2), "y": round(p[1], 2),
                        "z": round(z, 2) if z is not None else None, "papel": papel})
    return out


# ---------------------------------------------------------------- KMZ da DJI Fly
def _wpml_cabecalho(drone, vel):
    carga = ""
    if drone.get("_pilot2"):
        carga = f"""
      <wpml:payloadInfo>
        <wpml:payloadEnumValue>{drone['payload']}</wpml:payloadEnumValue>
        <wpml:payloadPositionIndex>0</wpml:payloadPositionIndex>
      </wpml:payloadInfo>"""
    return f"""    <wpml:missionConfig>
      <wpml:flyToWaylineMode>safely</wpml:flyToWaylineMode>
      <wpml:finishAction>goHome</wpml:finishAction>
      <wpml:exitOnRCLost>executeLostAction</wpml:exitOnRCLost>
      <wpml:executeRCLostAction>goBack</wpml:executeRCLostAction>
      <wpml:globalTransitionalSpeed>{vel:g}</wpml:globalTransitionalSpeed>
      <wpml:droneInfo>
        <wpml:droneEnumValue>{drone['enum']}</wpml:droneEnumValue>
        <wpml:droneSubEnumValue>{drone['sub']}</wpml:droneSubEnumValue>
      </wpml:droneInfo>{carga}
    </wpml:missionConfig>"""


def _acao_gimbal(aid, pitch):
    return f"""          <wpml:action>
            <wpml:actionId>{aid}</wpml:actionId>
            <wpml:actionActuatorFunc>gimbalRotate</wpml:actionActuatorFunc>
            <wpml:actionActuatorFuncParam>
              <wpml:gimbalHeadingYawBase>aircraft</wpml:gimbalHeadingYawBase>
              <wpml:gimbalRotateMode>absoluteAngle</wpml:gimbalRotateMode>
              <wpml:gimbalPitchRotateEnable>1</wpml:gimbalPitchRotateEnable>
              <wpml:gimbalPitchRotateAngle>{pitch:g}</wpml:gimbalPitchRotateAngle>
              <wpml:gimbalRollRotateEnable>0</wpml:gimbalRollRotateEnable>
              <wpml:gimbalRollRotateAngle>0</wpml:gimbalRollRotateAngle>
              <wpml:gimbalYawRotateEnable>0</wpml:gimbalYawRotateEnable>
              <wpml:gimbalYawRotateAngle>0</wpml:gimbalYawRotateAngle>
              <wpml:gimbalRotateTimeEnable>0</wpml:gimbalRotateTimeEnable>
              <wpml:gimbalRotateTime>0</wpml:gimbalRotateTime>
              <wpml:payloadPositionIndex>0</wpml:payloadPositionIndex>
            </wpml:actionActuatorFuncParam>
          </wpml:action>"""


def _acao_foto(aid, sufixo, empresa=False):
    # DJI Pilot 2: escolher só a lente grande angular (senão o M4E também fotografa com as teleobjetivas)
    lente = """
              <wpml:payloadLensIndex>wide</wpml:payloadLensIndex>
              <wpml:useGlobalPayloadLensIndex>0</wpml:useGlobalPayloadLensIndex>""" if empresa else ""
    return f"""          <wpml:action>
            <wpml:actionId>{aid}</wpml:actionId>
            <wpml:actionActuatorFunc>takePhoto</wpml:actionActuatorFunc>
            <wpml:actionActuatorFuncParam>
              <wpml:fileSuffix>{sufixo}</wpml:fileSuffix>
              <wpml:payloadPositionIndex>0</wpml:payloadPositionIndex>{lente}
            </wpml:actionActuatorFuncParam>
          </wpml:action>"""


def kmz_dji(wps_lonlat, par, nome):
    """bytes do KMZ (wpmz/template.kml + wpmz/waylines.wpml): DJI Fly ou DJI Pilot 2, conforme o drone."""
    import io

    drone = drone_de(par)
    empresa = app_efetiva(par) == "pilot2"
    ns = "http://www.dji.com/wpmz/1.0.2" if empresa else "http://www.uav.com/wpmz/1.0.2"
    vel = float(par.get("_vel") or max(1.0, min(float(par.get("velocidade") or 8), drone["vel_max"])))
    pitch = float(par.get("pitch") or -90)
    parado = par.get("disparo") not in ("andamento", "distancia")
    linha_de = [w[3] if len(w) > 3 else 0 for w in wps_lonlat]
    wps_lonlat = [tuple(w[:3]) for w in wps_lonlat]
    # em andamento: o drone para (e vira) no princípio e no fim de cada linha e passa pelos pontos intermédios
    extremo = [i == 0 or i == len(linha_de) - 1 or linha_de[i - 1] != linha_de[i] or linha_de[i + 1] != linha_de[i]
               for i in range(len(linha_de))]
    t = int(time.time() * 1000)
    cab = _wpml_cabecalho({**drone, "_pilot2": empresa}, vel)
    ultimo = len(wps_lonlat) - 1
    GRUPOS = []
    for i in range(len(wps_lonlat)):
        acoes, aid = [], 0
        if i == 0:                               # gimbal na posição certa logo no primeiro ponto
            acoes.append(_acao_gimbal(aid, pitch))
            aid += 1
        if parado:
            acoes.append(_acao_foto(aid, f"{nome}_{i:03d}", empresa))
        grupo = ""
        if acoes:
            grupo = f"""
        <wpml:actionGroup>
          <wpml:actionGroupId>{i}</wpml:actionGroupId>
          <wpml:actionGroupStartIndex>{i}</wpml:actionGroupStartIndex>
          <wpml:actionGroupEndIndex>{i}</wpml:actionGroupEndIndex>
          <wpml:actionGroupMode>sequence</wpml:actionGroupMode>
          <wpml:actionTrigger>
            <wpml:actionTriggerType>reachPoint</wpml:actionTriggerType>
          </wpml:actionTrigger>
{chr(10).join(acoes)}
        </wpml:actionGroup>"""
        inicio_linha = i == 0 or linha_de[i - 1] != linha_de[i]
        if not parado and inicio_linha:        # disparo por distância ao longo desta linha (não nas viragens)
            fim = i
            while fim < ultimo and linha_de[fim + 1] == linha_de[i]:
                fim += 1
            grupo += f"""
        <wpml:actionGroup>
          <wpml:actionGroupId>{9000 + i}</wpml:actionGroupId>
          <wpml:actionGroupStartIndex>{i}</wpml:actionGroupStartIndex>
          <wpml:actionGroupEndIndex>{fim}</wpml:actionGroupEndIndex>
          <wpml:actionGroupMode>sequence</wpml:actionGroupMode>
          <wpml:actionTrigger>
            <wpml:actionTriggerType>multipleDistance</wpml:actionTriggerType>
            <wpml:actionTriggerParam>{float(par.get('_esp_fotos') or 10):.1f}</wpml:actionTriggerParam>
          </wpml:actionTrigger>
{_acao_foto(0, f"{nome}_l{linha_de[i]}", empresa)}
        </wpml:actionGroup>"""
        GRUPOS.append(grupo)
    template_pastas = ""
    if empresa:            # a DJI Pilot 2 lê o template.kml (a DJI Fly não): rota completa como modelo de waypoints
        pts = []
        for i, (lon, lat, h) in enumerate(wps_lonlat):
            pts.append(f"""      <Placemark>
        <Point>
          <coordinates>
            {lon:.13f},{lat:.13f}
          </coordinates>
        </Point>
        <wpml:index>{i}</wpml:index>
        <wpml:ellipsoidHeight>{h:.1f}</wpml:ellipsoidHeight>
        <wpml:height>{h:.1f}</wpml:height>
        <wpml:useGlobalHeight>0</wpml:useGlobalHeight>
        <wpml:useGlobalSpeed>1</wpml:useGlobalSpeed>
        <wpml:useGlobalHeadingParam>1</wpml:useGlobalHeadingParam>
        <wpml:useGlobalTurnParam>1</wpml:useGlobalTurnParam>
        <wpml:gimbalPitchAngle>{pitch:g}</wpml:gimbalPitchAngle>{GRUPOS[i]}
      </Placemark>""")
        template_pastas = f"""
    <Folder>
      <wpml:templateType>waypoint</wpml:templateType>
      <wpml:templateId>0</wpml:templateId>
      <wpml:waylineCoordinateSysParam>
        <wpml:coordinateMode>WGS84</wpml:coordinateMode>
        <wpml:heightMode>relativeToStartPoint</wpml:heightMode>
        <wpml:positioningType>GPS</wpml:positioningType>
      </wpml:waylineCoordinateSysParam>
      <wpml:autoFlightSpeed>{vel:g}</wpml:autoFlightSpeed>
      <wpml:globalHeight>{wps_lonlat[0][2]:.1f}</wpml:globalHeight>
      <wpml:caliFlightEnable>0</wpml:caliFlightEnable>
      <wpml:gimbalPitchMode>usePointSetting</wpml:gimbalPitchMode>
      <wpml:globalWaypointHeadingParam>
        <wpml:waypointHeadingMode>followWayline</wpml:waypointHeadingMode>
        <wpml:waypointHeadingAngle>0</wpml:waypointHeadingAngle>
        <wpml:waypointPoiPoint>0.000000,0.000000,0.000000</wpml:waypointPoiPoint>
        <wpml:waypointHeadingPathMode>followBadArc</wpml:waypointHeadingPathMode>
      </wpml:globalWaypointHeadingParam>
      <wpml:globalWaypointTurnMode>{"toPointAndStopWithDiscontinuityCurvature" if parado else "toPointAndPassWithContinuityCurvature"}</wpml:globalWaypointTurnMode>
      <wpml:globalUseStraightLine>{1 if parado else 0}</wpml:globalUseStraightLine>
{chr(10).join(pts)}
    </Folder>"""
    template = f"""<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:wpml="{ns}">
  <Document>
    <wpml:author>{"Vertice" if empresa else "fly"}</wpml:author>
    <wpml:createTime>{t}</wpml:createTime>
    <wpml:updateTime>{t}</wpml:updateTime>
{cab}{template_pastas}
  </Document>
</kml>
"""
    marcas = []
    for i, (lon, lat, h) in enumerate(wps_lonlat):
        grupo = GRUPOS[i]
        modo = ("toPointAndStopWithDiscontinuityCurvature" if parado or extremo[i]
                else "toPointAndPassWithContinuityCurvature")
        marcas.append(f"""      <Placemark>
        <Point>
          <coordinates>
            {lon:.13f},{lat:.13f}
          </coordinates>
        </Point>
        <wpml:index>{i}</wpml:index>
        <wpml:executeHeight>{h:.1f}</wpml:executeHeight>
        <wpml:waypointSpeed>{vel:g}</wpml:waypointSpeed>
        <wpml:waypointHeadingParam>
          <wpml:waypointHeadingMode>followWayline</wpml:waypointHeadingMode>
          <wpml:waypointHeadingAngle>0</wpml:waypointHeadingAngle>
          <wpml:waypointPoiPoint>0.000000,0.000000,0.000000</wpml:waypointPoiPoint>
          <wpml:waypointHeadingAngleEnable>0</wpml:waypointHeadingAngleEnable>
          <wpml:waypointHeadingPathMode>followBadArc</wpml:waypointHeadingPathMode>
          <wpml:waypointHeadingPoiIndex>0</wpml:waypointHeadingPoiIndex>
        </wpml:waypointHeadingParam>
        <wpml:waypointTurnParam>
          <wpml:waypointTurnMode>{modo}</wpml:waypointTurnMode>
          <wpml:waypointTurnDampingDist>0</wpml:waypointTurnDampingDist>
        </wpml:waypointTurnParam>
{"" if (parado or extremo[i]) else chr(10) + "        <wpml:useStraightLine>1</wpml:useStraightLine>"}{grupo}
        <wpml:waypointGimbalHeadingParam>
          <wpml:waypointGimbalPitchAngle>{pitch:g}</wpml:waypointGimbalPitchAngle>
          <wpml:waypointGimbalYawAngle>0</wpml:waypointGimbalYawAngle>
        </wpml:waypointGimbalHeadingParam>
      </Placemark>""")
    waylines = f"""<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:wpml="{ns}">
  <Document>
{cab}
    <Folder>
      <wpml:templateId>0</wpml:templateId>
      <wpml:executeHeightMode>relativeToStartPoint</wpml:executeHeightMode>
      <wpml:waylineId>0</wpml:waylineId>
      <wpml:distance>0</wpml:distance>
      <wpml:duration>0</wpml:duration>
      <wpml:autoFlightSpeed>{vel:g}</wpml:autoFlightSpeed>
{chr(10).join(marcas)}
    </Folder>
  </Document>
</kml>
"""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as z:     # sem compressão, como os da DJI Fly
        z.writestr("wpmz/template.kml", template)
        z.writestr("wpmz/waylines.wpml", waylines)
    return buf.getvalue()


LITCHI_CABECALHO = ("latitude,longitude,altitude(m),heading(deg),curvesize(m),rotationdir,gimbalmode,gimbalpitchangle," +
                    ",".join(f"actiontype{i},actionparam{i}" for i in range(1, 16)) +
                    ",altitudemode,speed(m/s),poi_latitude,poi_longitude,poi_altitude(m),poi_altitudemode,"
                    "photo_timeinterval,photo_distinterval")


def csv_litchi(wps_lonlat, par):
    """Missão para o Litchi (CSV do Mission Hub). Ações por waypoint: esperar 1 s (estabilizar) e
    tirar foto (tipos 0 e 1); gimbal fixo no ângulo pedido (gimbalmode 2); altitude relativa à
    descolagem (altitudemode 0); rumo = direção para o ponto seguinte."""
    vel = float(par.get("_vel") or max(1.0, min(float(par.get("velocidade") or 8), 15)))
    pitch = float(par.get("pitch") or -90)
    parado = par.get("disparo") not in ("andamento", "distancia")
    linha_de = [w[3] if len(w) > 3 else 0 for w in wps_lonlat]
    wps_lonlat = [tuple(w[:3]) for w in wps_lonlat]
    linhas = [LITCHI_CABECALHO]
    n = len(wps_lonlat)
    def rumo(p, q):            # graus a partir do Norte, de p para q
        dlon, dlat = q[0] - p[0], q[1] - p[1]
        return (math.degrees(math.atan2(dlon * math.cos(math.radians(p[1])), dlat)) + 360) % 360
    for i, (lon, lat, h) in enumerate(wps_lonlat):
        if n == 1:
            r = 0.0
        elif i < n - 1:
            r = rumo(wps_lonlat[i], wps_lonlat[i + 1])
        else:
            r = rumo(wps_lonlat[i - 1], wps_lonlat[i])
        acoes = [(0, 1000), (1, 0)] if parado else []
        acoes += [(-1, 0)] * (15 - len(acoes))
        # em andamento: fotos por distância do início ao fim de cada linha (-1 no fim desliga nas viragens)
        fim_linha = i == n - 1 or linha_de[i + 1] != linha_de[i]
        dist = "-1" if parado or fim_linha else f"{float(par.get('_esp_fotos') or 10):.1f}"
        linhas.append(",".join([f"{lat:.8f}", f"{lon:.8f}", f"{h:.1f}", f"{r:.0f}", "0.2", "0", "2", f"{pitch:g}"] +
                               [f"{t},{p}" for t, p in acoes] + ["0", f"{vel:g}", "0", "0", "0", "0", "-1", dist]))
    return "\n".join(linhas) + "\n"


def kml_conjunto(nome, area_ll, linhas_ll, gcps_ll, descolagem_ll, missoes_ll):
    """KML para o Google Earth: área, linhas por missão, descolagem e pontos de apoio."""
    from xml.sax.saxutils import escape

    cores = ["ff00c2f2", "ff4fc3f7", "ff7fd18b", "ffff8a65", "ffce93d8", "ffffd54f"]
    def coords(pts):
        return " ".join(f"{lon:.8f},{lat:.8f},0" for lon, lat in pts)
    partes = [f'<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>{escape(nome)}</name>']
    partes.append('<Style id="area"><LineStyle><color>ff00c2f2</color><width>2</width></LineStyle><PolyStyle><color>2200c2f2</color></PolyStyle></Style>')
    partes.append('<Style id="pa"><IconStyle><color>ff658aff</color><Icon><href>http://maps.google.com/mapfiles/kml/shapes/triangle.png</href></Icon></IconStyle></Style>')
    partes.append('<Style id="pv"><IconStyle><color>fff7c34f</color><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_square.png</href></Icon></IconStyle></Style>')
    if area_ll:
        partes.append(f'<Placemark><name>Área</name><styleUrl>#area</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>'
                      f'{coords(area_ll + area_ll[:1])}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>')
    for i, m in enumerate(missoes_ll):
        partes.append(f'<Placemark><name>Missão {i + 1}</name><Style><LineStyle><color>{cores[i % len(cores)]}</color><width>2</width>'
                      f'</LineStyle></Style><LineString><coordinates>{coords(m)}</coordinates></LineString></Placemark>')
    if descolagem_ll:
        partes.append(f'<Placemark><name>Descolagem</name><Point><coordinates>{coords([descolagem_ll])}</coordinates></Point></Placemark>')
    partes.append("<Folder><name>Pontos de apoio</name>")
    for g, (lon, lat) in gcps_ll:
        partes.append(f'<Placemark><name>{escape(g["nome"])}</name><styleUrl>#{"pa" if g["papel"] == "apoio" else "pv"}</styleUrl>'
                      f'<Point><coordinates>{lon:.8f},{lat:.8f},0</coordinates></Point></Placemark>')
    partes.append("</Folder></Document></kml>")
    return "".join(partes)


def dxf_plano(arq, plano, r, par):
    """DXF do plano nas coordenadas do projeto, para o ZWCAD / Civil 3D: área (ou faixa do corredor),
    linhas de voo (uma polilinha por missão), centros das fotos, descolagem e pontos de apoio."""
    import ezdxf

    doc = ezdxf.new("R2010")
    doc.header["$INSUNITS"] = 6                               # metros
    if "VERTICE" not in doc.styles:
        doc.styles.add("VERTICE", font="arial.ttf")
    cores = {"VOO_AREA": 2, "VOO_DESCOLAGEM": 7, "VOO_FOTOS": 8, "VOO_APOIO": 1, "VOO_VERIFICACAO": 5, "VOO_TEXTOS": 7}
    for nome, cor in cores.items():
        doc.layers.add(nome, color=cor)
    msp = doc.modelspace()
    geo = plano["geometria"]
    if plano.get("tipo") == "corredor":
        meia = float(par.get("largura") or 40) / 2
        msp.add_lwpolyline(geo, dxfattribs={"layer": "VOO_AREA"})
        faixa = _desvio(geo, meia) + _desvio(geo, -meia)[::-1]
        msp.add_lwpolyline(faixa, close=True, dxfattribs={"layer": "VOO_AREA", "linetype": "DASHED"} if "DASHED" in doc.linetypes
                           else {"layer": "VOO_AREA"})
    else:
        msp.add_lwpolyline(geo, close=True, dxfattribs={"layer": "VOO_AREA"})
    alt_txt = max(1.0, r["espacamento_fotos"] * 0.15)
    paleta = [4, 3, 6, 30, 140, 210, 90]
    for i, m in enumerate(r["missoes"]):
        camada = f"VOO_MISSAO_{i + 1}"
        doc.layers.add(camada, color=paleta[i % len(paleta)])
        wps = r["waypoints"][m["inicio"]:m["inicio"] + m["n"]]
        msp.add_lwpolyline([(w["x"], w["y"]) for w in wps], dxfattribs={"layer": camada})
        for w in wps:
            z = (w["z_terreno"] + par_altura(r, w)) if w.get("z_terreno") is not None else 0.0
            msp.add_point((w["x"], w["y"], z), dxfattribs={"layer": "VOO_FOTOS"})
    d = r["descolagem"]
    msp.add_circle((d[0], d[1]), alt_txt * 1.5, dxfattribs={"layer": "VOO_DESCOLAGEM"})
    msp.add_text("H", height=alt_txt * 1.5, dxfattribs={"layer": "VOO_DESCOLAGEM", "style": "VERTICE"}).set_placement(
        (d[0], d[1]), align=ezdxf.enums.TextEntityAlignment.MIDDLE_CENTER)
    for g in plano.get("gcps") or []:
        camada = "VOO_APOIO" if g["papel"] == "apoio" else "VOO_VERIFICACAO"
        z = g.get("z") or 0.0
        msp.add_point((g["x"], g["y"], z), dxfattribs={"layer": camada})
        msp.add_circle((g["x"], g["y"]), alt_txt * 0.8, dxfattribs={"layer": camada})
        msp.add_text(g["nome"], height=alt_txt, dxfattribs={"layer": "VOO_TEXTOS", "style": "VERTICE"}).set_placement(
            (g["x"] + alt_txt, g["y"] + alt_txt))
    doc.saveas(str(arq))


def par_altura(r, w):
    """Altura do drone acima do terreno nesse ponto (a do plano)."""
    return r["altura"]


def _nomes_planeador(base, k=None, n=None, ext=None, qual=None):
    """Nomes dos ficheiros do plano na pasta de um voo do Planeador de Voos."""
    if qual == "missao":
        return f"{base} - missão {k} de {n}.{ext}" if n > 1 else f"{base}.{ext}"
    return {"kml": f"{base} - plano.kml", "dxf": f"{base} - plano.dxf", "gcps": f"{base} - pontos de apoio.csv"}[qual]


def NOMES_FOTOGRAMETRIA(base, k=None, n=None, ext=None, qual=None):
    """Os nomes de sempre do Fotogrametria › Planear (não mudam)."""
    if qual == "missao":
        return f"{base}_missao{k}de{n}.{ext}" if n > 1 else f"{base}.{ext}"
    return {"kml": f"{base}.kml", "dxf": f"{base}.dxf", "gcps": f"{base}_pontos_apoio.csv"}[qual]


def exportar_ficheiros(plano, r, epsg, destino, base, nomes=None, limpar=None, caminho=None):
    """Escreve os ficheiros de um plano já calculado (r = calcular_com) em 'destino': uma missão por KMZ (ou CSV do
    Litchi), o KML de conjunto, o DXF e o CSV dos pontos de apoio. Coordenadas do plano no sistema 'epsg'.
    nomes(base, k, n, ext, qual) dá os nomes; limpar(destino) tira as missões antigas; caminho(Path) -> Path
    transforma cada caminho antes de escrever (caminhos longos no Windows). Devolve os nomes escritos."""
    nomes = nomes or _nomes_planeador
    caminho = caminho or (lambda q: q)
    destino = Path(destino)
    caminho(destino).mkdir(parents=True, exist_ok=True)
    if limpar:
        limpar(destino)
    par = {**PADROES, **(plano.get("parametros") or {}), "_esp_fotos": r["espacamento_fotos"], "_vel": r["velocidade"]}
    feitos, missoes_ll = [], []
    n = len(r["missoes"])
    for k, m in enumerate(r["missoes"], 1):
        wps = r["waypoints"][m["inicio"]:m["inicio"] + m["n"]]
        ll = para_wgs84(epsg, [(w["x"], w["y"]) for w in wps])
        missoes_ll.append(ll)
        pontos3 = [(lon, lat, w["h"], w["linha"]) for (lon, lat), w in zip(ll, wps)]
        if not r["formato"]:                  # só planear: sem ficheiro de voo
            continue
        ext = "csv" if r["formato"] == "csv" else "kmz"
        nome = nomes(base, k, n, ext, "missao")
        if ext == "csv":
            caminho(destino / nome).write_text(csv_litchi(pontos3, par), "utf-8")
        else:
            caminho(destino / nome).write_bytes(kmz_dji(pontos3, par, f"{slug(base)}_m{k}"))
        feitos.append(nome)
    gcps = plano.get("gcps") or []
    gcps_ll = list(zip(gcps, para_wgs84(epsg, [(g["x"], g["y"]) for g in gcps]))) if gcps else []
    area_ll = para_wgs84(epsg, plano["geometria"]) if plano.get("tipo") == "area" else None
    if plano.get("tipo") == "corredor":       # no KML do corredor, a faixa da largura pedida
        meia = float((plano.get("parametros") or {}).get("largura") or 40) / 2
        faixa = _desvio(plano["geometria"], meia) + _desvio(plano["geometria"], -meia)[::-1]
        area_ll = para_wgs84(epsg, faixa)
    desc_ll = para_wgs84(epsg, [r["descolagem"]])[0]
    nome = nomes(base, qual="kml")
    caminho(destino / nome).write_text(kml_conjunto(plano.get("nome") or base, area_ll, None, gcps_ll, desc_ll, missoes_ll), "utf-8")
    feitos.append(nome)
    nome = nomes(base, qual="dxf")
    dxf_plano(caminho(destino / nome), plano, r, par)
    feitos.append(nome)
    if gcps:
        linhas = ["Nome,E,N,Z,Papel"] + [f"{g['nome']},{g['x']:.3f},{g['y']:.3f},{'' if g.get('z') is None else format(g['z'], '.3f')},"
                                         f"{'Apoio' if g['papel'] == 'apoio' else 'Verificação'}" for g in gcps]
        nome = nomes(base, qual="gcps")
        caminho(destino / nome).write_text("\n".join(linhas) + "\n", "utf-8-sig")
        feitos.append(nome)
    return feitos


def exportar(pid, plano_id):
    plano = ler_plano(pid, plano_id)
    if not plano:
        return 404, {"erro": idioma.t("Plano não encontrado.")}
    r = calcular(pid, plano)
    if not r.get("ok"):
        return 400, {"erro": " ".join(r.get("avisos") or ["Plano incompleto."])}
    destino = pasta_saidas_plano(pid, plano_id)
    nm = slug(plano.get("nome") or plano_id)

    def limpar(d):
        for velho in list(d.glob("*.kmz")) + [f for f in d.glob("*.csv") if not f.name.endswith("_pontos_apoio.csv")]:
            velho.unlink()
    feitos = exportar_ficheiros(plano, r, epsg_projeto(pid), destino, nm, nomes=NOMES_FOTOGRAMETRIA, limpar=limpar)
    plano["exportado_em"] = agora()
    gravar_json(pasta_planos(pid) / f"{plano_id}.json", plano)
    return 200, {"ok": True, "pasta": str(destino), "ficheiros": feitos, "missoes": len(r["missoes"]), "app": r["app"], "app_nome": r["app_nome"],
                 "como": APPS[r["app"]]["como"]}


# ---------------------------------------------------------------- conversão para o mapa (fundo de satélite)
def referencia_geo(pid, x=None, y=None, lon=None, lat=None):
    """Polinómios (grau 3) entre o sistema do projeto e WGS84, válidos ±15 km à volta de um centro.
    O navegador usa-os para pôr os mosaicos do mapa de fundo no sítio (sem bibliotecas de projeções)."""
    import numpy as np

    epsg = epsg_projeto(pid)
    if x is None and lon is not None:
        x, y, _ = _transformador(4326, epsg).TransformPoint(float(lon), float(lat))
    if x is None:
        c = centro_projeto(pid)
        if not c:
            return 200, {"ok": False, "epsg": epsg}
        x, y = c
    ct = _transformador(epsg, 4326)
    g = np.linspace(-15000, 15000, 11)
    E, N = np.meshgrid(x + g, y + g)
    ll = np.array([ct.TransformPoint(float(e), float(n))[:2] for e, n in zip(E.ravel(), N.ravel())])
    lon0, lat0 = ll[:, 0].mean(), ll[:, 1].mean()

    def base(u, v):        # termos até ao grau 3, coordenadas normalizadas
        return np.stack([np.ones_like(u), u, v, u * u, u * v, v * v, u ** 3, u * u * v, u * v * v, v ** 3], 1)
    du, dv = (E.ravel() - x) / 10000, (N.ravel() - y) / 10000
    A = base(du, dv)
    c_lon = np.linalg.lstsq(A, ll[:, 0] - lon0, rcond=None)[0]
    c_lat = np.linalg.lstsq(A, ll[:, 1] - lat0, rcond=None)[0]
    dl, df = (ll[:, 0] - lon0) * 10, (ll[:, 1] - lat0) * 10
    B = base(dl, df)
    c_e = np.linalg.lstsq(B, E.ravel() - x, rcond=None)[0]
    c_n = np.linalg.lstsq(B, N.ravel() - y, rcond=None)[0]
    erro = float(np.abs(B @ c_e - (E.ravel() - x)).max())
    return 200, {"ok": True, "epsg": epsg, "x0": x, "y0": y, "lon0": lon0, "lat0": lat0,
                 "para_ll": [c_lon.tolist(), c_lat.tolist()], "para_xy": [c_e.tolist(), c_n.tolist()], "erro_m": round(erro, 4)}


def centro_projeto(pid):
    """Um sítio para centrar o mapa: planos, fotos dos voos ou pontos do projeto."""
    for p in listar(pid):
        if p.get("centro"):
            return p["centro"]
    base = projeto_dados.pasta(pid) / "fotogrametria"
    if base.is_dir():
        for d in base.iterdir():
            v = ler_json(d / "voo.json", None)
            if isinstance(v, dict):
                f = next((f for f in v.get("fotos", []) if "e" in f), None)
                if f:
                    return [f["e"], f["n"]]
    pts = projeto_dados.ler_pontos(pid)["pontos"]
    if pts:
        return [sum(p["x"] for p in pts) / len(pts), sum(p["y"] for p in pts) / len(pts)]
    return None


# ---------------------------------------------------------------- planos gravados
def ler_plano(pid, plano_id):
    if not projeto_dados.existe(pid) or not ID_PLANO.match(str(plano_id)):
        return None
    return ler_json(pasta_planos(pid) / f"{plano_id}.json", None)


def listar(pid):
    out = []
    base = pasta_planos(pid)
    if base.is_dir():
        for f in sorted(base.glob("*.json")):
            p = ler_json(f, None)
            if isinstance(p, dict):
                g = p.get("geometria") or []
                c = [sum(q[0] for q in g) / len(g), sum(q[1] for q in g) / len(g)] if g else None
                out.append({"id": f.stem, "nome": p.get("nome", f.stem), "tipo": p.get("tipo", "area"),
                            "centro": c, "atualizado_em": p.get("atualizado_em"), "exportado_em": p.get("exportado_em")})
    return sorted(out, key=lambda p: p.get("atualizado_em") or "", reverse=True)


def gravar(pedido):
    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    p = pedido.get("plano") or {}
    pid_plano = str(p.get("id") or "")
    if not ID_PLANO.match(pid_plano):
        base = slug(p.get("nome") or "plano")
        pid_plano, k = base, 2
        while (pasta_planos(pid) / f"{pid_plano}.json").exists():
            pid_plano, k = f"{base}_{k}", k + 1
    guardar = {"id": pid_plano, "nome": str(p.get("nome") or pid_plano)[:80], "tipo": "corredor" if p.get("tipo") == "corredor" else "area",
               "geometria": [[float(a), float(b)] for a, b in (p.get("geometria") or [])],
               "descolagem": [float(c) for c in p["descolagem"]] if p.get("descolagem") else None,
               "parametros": {k: v for k, v in (p.get("parametros") or {}).items() if k in PADROES},
               "gcps": [{"nome": str(g["nome"])[:20], "x": float(g["x"]), "y": float(g["y"]),
                         "z": float(g["z"]) if g.get("z") not in (None, "") else None,
                         "papel": "verificacao" if g.get("papel") == "verificacao" else "apoio"} for g in (p.get("gcps") or [])],
               "criado_em": p.get("criado_em") or agora(), "atualizado_em": agora(), "exportado_em": p.get("exportado_em")}
    gravar_json(pasta_planos(pid) / f"{pid_plano}.json", guardar)
    return 200, {"ok": True, "plano": guardar}


def apagar(pedido):
    pid, pl = str(pedido.get("projeto") or ""), str(pedido.get("plano") or "")
    if not ler_plano(pid, pl):
        return 404, {"erro": idioma.t("Plano não encontrado.")}
    (pasta_planos(pid) / f"{pl}.json").unlink()
    return 200, {"ok": True}


def fontes_terreno(pid):
    out = [{"id": "", "nome": "Sem relevo (terreno plano à altura da descolagem)"}]
    for s in projeto_dados.ler_indice_sups(pid).get("superficies", []):
        out.append({"id": "sup:" + s["id"], "nome": f"Superfície: {s.get('nome', s['id'])}"})
    if projeto_dados.ler_pontos(pid)["pontos"]:
        out.append({"id": "pontos", "nome": "Pontos do projeto"})
    return out


def abrir_pasta(pedido):
    import os

    pid, pl = str(pedido.get("projeto") or ""), str(pedido.get("plano") or "")
    if not ler_plano(pid, pl):
        return 404, {"erro": idioma.t("Plano não encontrado.")}
    d = pasta_saidas_plano(pid, pl)
    if not d or not d.is_dir():
        return 404, {"erro": idioma.t("Ainda não foi exportado.")}
    if os.name == "nt":
        os.startfile(d)
    return 200, {"ok": True, "pasta": str(d)}


# ---------------------------------------------------------------- importar geometria (CAD do projeto, KML/KMZ)
def linhas_cad(pid):
    """Linhas do CAD do projeto (Superfície > CAD), em 2D, com a cor da camada: para escolher a área ou o eixo."""
    des = projeto_dados.ler_obra(pid).get("desenho") or {}
    cores = {c.get("nome"): c.get("cor") for c in des.get("camadas") or [] if isinstance(c, dict)}
    out = []
    for l in des.get("linhas") or []:
        pts = [[round(float(q[0]), 3), round(float(q[1]), 3)] for q in (l.get("pts") or []) if len(q) >= 2]
        if len(pts) >= 2:
            out.append({"id": l.get("id"), "camada": l.get("camada") or "", "cor": cores.get(l.get("camada")) or "#e6e8ea",
                        "pts": pts, "fechada": bool(l.get("fechada"))})
    return out


def ler_kml(pedido):
    """Linhas e polígonos de um KML ou KMZ (Google Earth), passados para o sistema do projeto."""
    import base64
    import io
    import xml.etree.ElementTree as ET

    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    try:
        dados = base64.b64decode(pedido.get("conteudo") or "")
    except Exception:
        return 400, {"erro": idioma.t("O ficheiro não chegou inteiro.")}
    if dados[:2] == b"PK":                                   # KMZ: o KML está lá dentro
        try:
            z = zipfile.ZipFile(io.BytesIO(dados))
            nome = next((n for n in z.namelist() if n.lower().endswith(".kml")), None)
            dados = z.read(nome) if nome else b""
        except zipfile.BadZipFile:
            return 400, {"erro": idioma.t("O KMZ está danificado.")}
    try:
        raiz = ET.fromstring(dados)
    except ET.ParseError as e:
        return 400, {"erro": idioma.t("Não consegui ler o KML ({erro}).", erro=e)}
    ct = _transformador(4326, epsg_projeto(pid))
    out = []
    for marca in raiz.iter():
        if not marca.tag.endswith("Placemark"):
            continue
        nome = next((x.text for x in marca if x.tag.endswith("name") and x.text), "") or ""
        partes = []                                          # (anel ou linha, fechada)
        for pol in (e for e in marca.iter() if e.tag.endswith("Polygon")):
            for ext in (e for e in pol if e.tag.endswith("outerBoundaryIs")):     # buracos (innerBoundaryIs) ficam de fora
                anel = next((e for e in ext.iter() if e.tag.endswith("LinearRing")), None)
                if anel is not None:
                    partes.append((anel, True))
        partes += [(e, False) for e in marca.iter() if e.tag.endswith("LineString")]
        for el, fech in partes:
            coords = next((c.text for c in el if c.tag.endswith("coordinates") and c.text), "")
            pts = []
            for t in coords.split():
                v = t.split(",")
                if len(v) >= 2:
                    x, y, _ = ct.TransformPoint(float(v[0]), float(v[1]))
                    pts.append([round(x, 3), round(y, 3)])
            if fech and len(pts) > 3 and pts[0] == pts[-1]:
                pts.pop()
            if len(pts) >= 2:
                out.append({"id": f"kml{len(out)}", "camada": nome or "KML", "cor": "#80cbc4", "pts": pts, "fechada": fech})
    if not out:
        return 400, {"erro": idioma.t("O ficheiro não tem linhas nem polígonos.")}
    return 200, {"ok": True, "linhas": out}


# ---------------------------------------------------------------- pedidos HTTP
def drones_para_lista():
    """Os drones (de fábrica e os meus) como a página os quer."""
    return {k: {"nome": v["nome"], "app": v["app"], "fov_diag": v["fov_diag"],
                "resolucoes": v["resolucoes"], "mecanico": v.get("mecanico", False),
                "meu": bool(v.get("meu")), "pilot2": "payload" in v, "oculto": bool(v.get("oculto")),
                "bateria_min": v.get("bateria_min"), "sensor_mm": v.get("sensor_mm"),
                "intervalo_s": v.get("intervalo_s") or {"x": 2},
                "focal_mm": v.get("focal_mm")}
            for k, v in drones_todos().items()}


def tratar_get(caminho, q):
    pid = str(q.get("projeto") or "")
    if caminho == "/api/plano/lista":
        if not projeto_dados.existe(pid):
            return 404, {"erro": idioma.t("Projeto não encontrado.")}
        return 200, {"planos": listar(pid), "drones": drones_para_lista(),
                     "apps": APPS,
                     "padroes": PADROES, "terrenos": fontes_terreno(pid), "epsg": epsg_projeto(pid)}
    if caminho == "/api/plano/ler":
        p = ler_plano(pid, q.get("plano"))
        return (200, {"plano": p}) if p else (404, {"erro": idioma.t("Plano não encontrado.")})
    if caminho == "/api/plano/cad":
        if not projeto_dados.existe(pid):
            return 404, {"erro": idioma.t("Projeto não encontrado.")}
        return 200, {"linhas": linhas_cad(pid)}
    if caminho == "/api/plano/geo":
        if not projeto_dados.existe(pid):
            return 404, {"erro": idioma.t("Projeto não encontrado.")}
        f = lambda k: float(q[k]) if q.get(k) not in (None, "") else None
        return referencia_geo(pid, f("x"), f("y"), f("lon"), f("lat"))
    return 404, {"erro": idioma.t("Pedido desconhecido.")}


def tratar_post(caminho, pedido):
    pid = str(pedido.get("projeto") or "")
    if caminho == "/api/plano/calcular":
        if not projeto_dados.existe(pid):
            return 404, {"erro": idioma.t("Projeto não encontrado.")}
        try:
            return 200, calcular(pid, pedido.get("plano") or {})
        except (ValueError, TypeError, ZeroDivisionError) as e:
            return 400, {"erro": idioma.t("Parâmetros inválidos: {erro}", erro=e)}
    if caminho == "/api/plano/sugerir-gcps":
        if not projeto_dados.existe(pid):
            return 404, {"erro": idioma.t("Projeto não encontrado.")}
        return 200, {"gcps": sugerir_gcps(pid, pedido.get("plano") or {})}
    if caminho == "/api/plano/gravar":
        return gravar(pedido)
    if caminho == "/api/plano/apagar":
        return apagar(pedido)
    if caminho == "/api/plano/exportar":
        return exportar(pid, str(pedido.get("plano") or ""))
    if caminho == "/api/plano/abrir":
        return abrir_pasta(pedido)
    if caminho == "/api/plano/kml":
        return ler_kml(pedido)
    if caminho == "/api/plano/drone":
        return gravar_drone(pedido)
    if caminho == "/api/plano/drone/apagar":
        return apagar_drone(pedido)
    return 404, {"erro": idioma.t("Pedido desconhecido.")}
