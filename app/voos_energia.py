"""voos_energia.py — linhas elétricas do OpenStreetMap para o Planeador de Voos.

Descarregam-se do Overpass (linhas `power=line|minor_line`, torres e postes) para a zona de cada bloco do projeto e
gravam-se num ficheiro da pasta do projeto (`linhas_eletricas_osm.json`): o mapa e os avisos dos voos funcionam
depois sem internet (no campo) e o ficheiro é partilhado com o projeto (NAS). Só se volta a descarregar a pedido.
Pedidos: GET /api/voos/energia?pasta= e POST /api/voos/energia/descarregar {pasta} (encaminhados pelo voos.py).
"""
import json
import math
import os
import urllib.parse
import urllib.request
from pathlib import Path
import idioma

NOME_ARQ = "linhas_eletricas_osm.json"
FONTE = "OpenStreetMap (ODbL)"
SERVIDORES = ("https://overpass-api.de/api/interpreter",
              "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
              "https://overpass.kumi.systems/api/interpreter")
CONSULTA = ('[out:json][timeout:180];(way["power"~"^(line|minor_line)$"]({s},{o},{n},{e});'
            'node["power"~"^(tower|pole)$"]({s},{o},{n},{e}););out geom tags;')


def classe_linha(tags):
    """(classe, kV) pela tensão máxima: MAT ≥150 kV, AT ≥45 kV, MT ≥1 kV, BT abaixo; sem tensão: line → AT, minor_line → MT."""
    vs = []
    for x in str(tags.get("voltage") or "").split(";"):
        try:
            vs.append(float(x.strip()))
        except ValueError:
            pass
    if not vs:
        return ("AT" if tags.get("power") == "line" else "MT"), None
    kv = max(vs) / 1000
    kv = int(kv) if kv == int(kv) else kv
    return ("MAT" if kv >= 150 else "AT" if kv >= 45 else "MT" if kv >= 1 else "BT"), kv


def converter_overpass(elementos):
    """Elementos do Overpass → {linhas, apoios} (cabos enterrados de fora; repetidos uma vez só)."""
    linhas, apoios, vistos = [], [], set()
    for x in elementos:
        t = x.get("tags") or {}
        chave = (x.get("type"), x.get("id"))
        if chave in vistos:
            continue
        vistos.add(chave)
        if x.get("type") == "way" and t.get("power") in ("line", "minor_line") and len(x.get("geometry") or []) >= 2:
            classe, kv = classe_linha(t)
            linhas.append({"id": x["id"], "classe": classe, "kv": kv, "nome": t.get("name", ""), "operador": t.get("operator", ""),
                           "ref": t.get("ref", ""), "coords": [[round(p["lon"], 7), round(p["lat"], 7)] for p in x["geometry"]]})
        elif x.get("type") == "node" and t.get("power") in ("tower", "pole"):
            apoios.append({"tipo": "torre" if t["power"] == "tower" else "poste", "lon": round(x["lon"], 7),
                           "lat": round(x["lat"], 7), "altura": t.get("height", "")})
    return {"linhas": linhas, "apoios": apoios}


def _caixa(pts, margem_m):
    o, s = min(p[0] for p in pts), min(p[1] for p in pts)
    e, n = max(p[0] for p in pts), max(p[1] for p in pts)
    my = margem_m / 110574
    mx = margem_m / (111320 * max(0.2, math.cos(math.radians((s + n) / 2))))
    return [round(o - mx, 6), round(s - my, 6), round(e + mx, 6), round(n + my, 6)]


def _formas(bloco):
    return [v.get("linha") or [] for v in bloco.get("voos") or []] + [q.get("coords") or [] for q in bloco.get("pedidos") or []]


def caixas_projeto(projeto, margem_m=1000):
    """Uma caixa [o, s, e, n] por bloco com geometria (eixos, áreas e pedidos), com a margem em metros."""
    return [_caixa(pts, margem_m) for b in projeto.get("blocos") or []
            if (pts := [p for f in _formas(b) for p in f])]


def caixas_voos(projeto, margem_m=1000):
    """Uma caixa por voo (ou pedido), com a margem: só se guarda o que cai numa delas."""
    return [_caixa(f, margem_m) for b in projeto.get("blocos") or [] for f in _formas(b) if f]


def _toca(c, caixas):
    return any(c[0] <= k[2] and c[2] >= k[0] and c[1] <= k[3] and c[3] >= k[1] for k in caixas)


def filtrar_perto(dados, caixas):
    """Tira as linhas e os apoios longe de todos os voos (a caixa de um bloco comprido apanha muito terreno)."""
    def caixa_linha(co):
        return [min(p[0] for p in co), min(p[1] for p in co), max(p[0] for p in co), max(p[1] for p in co)]
    dados["linhas"] = [li for li in dados["linhas"] if _toca(caixa_linha(li["coords"]), caixas)]
    dados["apoios"] = [a for a in dados["apoios"] if _toca([a["lon"], a["lat"], a["lon"], a["lat"]], caixas)]
    return dados


def perguntar_overpass(caixa):
    """Os elementos da caixa, do primeiro servidor que responder (o Overpass falha muitas vezes: 502, 504, HTML)."""
    o, s, e, n = caixa
    dados = urllib.parse.urlencode({"data": CONSULTA.format(o=o, s=s, e=e, n=n)}).encode()
    falhas = []
    for url in SERVIDORES:
        try:
            pedido = urllib.request.Request(url, data=dados, headers={"User-Agent": "Vertice-Planeador-de-Voos"})
            with urllib.request.urlopen(pedido, timeout=200) as r:
                return json.loads(r.read())["elements"]
        except Exception as ex:                       # noqa: BLE001 (rede, HTTP, JSON inválido: tenta o seguinte)
            falhas.append(f"{urllib.parse.urlparse(url).netloc}: {ex}")
    raise OSError("; ".join(falhas))


def descarregar(pasta, perguntar=None):
    """Descarrega as linhas da zona dos voos e grava o ficheiro na pasta do projeto (o antigo fica se falhar)."""
    import voos

    cod, r = voos.ler_projeto(pasta)
    if cod != 200:
        return cod, r
    caixas = caixas_projeto(r["projeto"])
    if not caixas:
        return 400, {"erro": idioma.t("O projeto ainda não tem voos nem pedidos desenhados: não há zona para descarregar.")}
    perguntar = perguntar or perguntar_overpass
    elementos = []
    try:
        for c in caixas:
            elementos += perguntar(c)
    except Exception as ex:                           # noqa: BLE001
        return 502, {"erro": idioma.t("O OpenStreetMap (Overpass) não respondeu; o ficheiro anterior ficou como estava. Tente mais tarde. ({ex})", ex=ex)}
    dados = {"tipo": "vertice_voos_energia", "versao": 1, "data": voos.agora(), "fonte": FONTE, "caixas": caixas,
             **filtrar_perto(converter_overpass(elementos), caixas_voos(r["projeto"]))}
    try:
        arq = Path(r["pasta"]) / NOME_ARQ                 # compacto (pode ter milhares de postes); temporário + troca
        tmp = arq.with_name(arq.name + ".tmp")
        tmp.write_text(json.dumps(dados, ensure_ascii=False, separators=(",", ":")), "utf-8")
        os.replace(tmp, arq)
    except OSError as ex:
        return 500, {"erro": idioma.t("Não consegui guardar o ficheiro das linhas elétricas: {ex}", ex=ex)}
    return 200, {"ok": True, "n_linhas": len(dados["linhas"]), "n_apoios": len(dados["apoios"]), "data": dados["data"]}


def ler(pasta):
    """O ficheiro das linhas do projeto, ou {existe: false}."""
    import voos

    arq = Path(str(pasta or "")) / NOME_ARQ
    d = voos.ler_json(arq) if str(pasta or "").strip() and arq.is_file() else None
    if not isinstance(d, dict) or d.get("tipo") != "vertice_voos_energia":
        return 200, {"existe": False}
    return 200, {"existe": True, **d}
