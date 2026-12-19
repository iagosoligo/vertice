"""redes_monografias.py — Monografias dos vértices (separador Redes, etapa 2): uma página A4 por vértice com a
identificação, o PK, as coordenadas e σ, a localização em ortofoto, duas fotografias e o bloco de ajustamento.
Dados das páginas a partir das redes ajustadas (redes.json), PK pelo eixo de uma estrada da obra, fotografias por
nome numa pasta (A01.jpg, A01-2.jpg), fotografias reduzidas e ortofoto (mosaicos da Esri, com cache) e o HTML.
O PDF faz-se no redes.py com o voos_relatorio.html_para_pdf."""
import math
import re
from pathlib import Path

import idioma
from idioma import t


def nt(frase):
    return frase                      # só marca a frase para o extrator; traduz-se ao mostrar

LONGE_EIXO = 200.0          # m: mais longe do que isto, o PK não se mostra (seria enganador)
EXT_FOTO = (".jpg", ".jpeg", ".png")
NOTA = nt("O ajustamento da rede de vértices foi executado pelo Método dos Mínimos Quadrados - MMQ, com base numa "
        "poligonal de itinerário com dupla medição (levantamento e contralevantamento). Cada bloco, com cerca de 1 km, "
        "foi ajustado com 3 vértices fixos no início e 3 vértices fixos no fim.")


# ---------------------------------------------------------------------------------------------- PK
def pk_txt(pk):
    m = int(round(pk))
    return f"{m // 1000}+{m % 1000:03d}"


def _pk_num(txt):
    s = re.fullmatch(r"\s*(-?\d+)\s*\+\s*(\d+(?:[.,]\d+)?)\s*", str(txt or ""))
    return int(s.group(1)) * 1000 + float(s.group(2).replace(",", ".")) if s else None


def eixos(pid):
    """Eixos das estradas da obra: [{id, nome, pk0, pts: [[x, y, d]]}] (d acumulado ao longo do eixo denso)."""
    import projeto_dados
    out = []
    for i, e in enumerate(projeto_dados.ler_obra(pid).get("estradas") or []):
        linha = [p for p in (e.get("linha") or []) if isinstance(p, (list, tuple)) and len(p) >= 2]
        if len(linha) < 2:
            continue
        pts, d = [], 0.0
        for k, (x, y) in enumerate((float(p[0]), float(p[1])) for p in linha):
            if k:
                d += math.hypot(x - pts[-1][0], y - pts[-1][1])
            pts.append([x, y, d])
        out.append({"id": str(e.get("id") or i), "nome": e.get("nome") or f"Estrada {i + 1}",
                    "pk0": float(e.get("pk0") or 0), "pts": pts})
    return out


def estacionar(eixo, e, n):
    """(PK, afastamento) do ponto ao eixo; afastamento negativo à esquerda do sentido do eixo."""
    melhor = None
    pts = eixo["pts"]
    for a, b in zip(pts[:-1], pts[1:]):
        vx, vy = b[0] - a[0], b[1] - a[1]
        l2 = max(vx * vx + vy * vy, 1e-12)
        t = min(max(((e - a[0]) * vx + (n - a[1]) * vy) / l2, 0.0), 1.0)
        px, py = a[0] + t * vx, a[1] + t * vy
        dist = math.hypot(e - px, n - py)
        if melhor is None or dist < melhor[0] - 1e-9:
            lado = vx * (n - a[1]) - vy * (e - a[0])
            melhor = (dist, a[2] + t * (b[2] - a[2]), -dist if lado > 0 else dist)
    return melhor[1] + float(eixo.get("pk0") or 0), melhor[2]


# ---------------------------------------------------------------------------------------------- fotografias
def fotos(pasta, nome):
    """Fotografias do vértice na pasta: <nome>.ext e <nome>-2.ext (sem distinguir maiúsculas), no máximo 2."""
    if not pasta:
        return []
    p = Path(pasta)
    try:
        if not p.is_dir():
            return []
        por_nome = {f.name.lower(): f for f in p.iterdir() if f.is_file() and f.suffix.lower() in EXT_FOTO}
    except OSError:
        return []
    out = []
    for base in (str(nome), f"{nome}-2"):
        for ext in EXT_FOTO:
            f = por_nome.get((base + ext).lower())
            if f:
                out.append(str(f))
                break
    return out[:2]


# ---------------------------------------------------------------------------------------------- vértices
def vertices(redes, config, eixo):
    """Páginas do caderno: [{nome, rede_id, rede_nome, controle, e, n, h, se, sn, sh, pk, fotos}] e avisos."""
    config = config or {}
    escolhidas = config.get("redes")
    tirar = {str(x) for x in config.get("tirar") or []}
    pk_mao = {str(k): str(v) for k, v in (config.get("pk_mao") or {}).items() if str(v).strip()}
    fotos_mao = config.get("fotos_mao") or {}
    avisos, por_nome, ordem = [], {}, 0
    lista = [r for r in redes if escolhidas is None or r.get("id") in escolhidas]
    if escolhidas is not None:
        lista.sort(key=lambda r: escolhidas.index(r.get("id")))
    for r in lista:
        aj = r.get("ajuste")
        if not aj or not (aj.get("planimetria") or {}).get("pontos"):
            avisos.append(t("A rede {nome} ainda não está ajustada: fica fora do caderno.", nome=r.get('nome')))
            continue
        dados = {str(p.get("nome")): p for p in r.get("pontos") or []}
        alt = {str(p["nome"]): p for p in (aj.get("altimetria") or {}).get("pontos") or []}
        for p in aj["planimetria"]["pontos"]:
            nome = str(p["nome"])
            if nome in tirar:
                continue
            controle = p.get("estado") in ("fixo", "ponderado")
            if not controle and not p.get("verificado", True):
                continue                                # irradiação sem verificação
            orig = dados.get(nome, {})
            a = alt.get(nome, {})
            fixo = p.get("estado") == "fixo"
            pag = {"nome": nome, "rede_id": r.get("id"), "rede_nome": r.get("nome"), "controle": controle,
                   "e": p["e"], "n": p["n"], "h": a.get("h", orig.get("h")),
                   "se": orig.get("se") if fixo else p.get("se"), "sn": orig.get("sn") if fixo else p.get("sn"),
                   "sh": orig.get("sh") if fixo or a.get("sh") is None else a.get("sh"), "pk": None, "fotos": [],
                   "_fixo": fixo, "_ordem": ordem}
            ordem += 1
            antiga = por_nome.get(nome)
            if antiga is None or (antiga["_fixo"] and not fixo):
                if antiga is not None:
                    pag["_ordem"] = antiga["_ordem"]
                por_nome[nome] = pag
    pags = list(por_nome.values())
    for pag in pags:
        nome = pag["nome"]
        if nome in pk_mao:
            pag["pk"] = pk_mao[nome]
        elif eixo:
            pk, af = estacionar(eixo, pag["e"], pag["n"])
            if abs(af) > LONGE_EIXO:
                avisos.append(t("O vértice {nome} fica a {dist} m do eixo {eixo}: sem PK.", nome=nome, dist=f"{abs(af):.0f}", eixo=eixo.get('nome')))
            else:
                pag["pk"] = pk_txt(pk)
        mao = [f for f in (fotos_mao.get(nome) or []) if f]
        pag["fotos"] = (mao + [f for f in fotos(config.get("pasta_fotos"), nome) if f not in mao])[:2]
    pags.sort(key=lambda p: (_pk_num(p["pk"]) is None, _pk_num(p["pk"]) or 0, p["_ordem"]))
    for p in pags:
        del p["_fixo"], p["_ordem"]
    return pags, avisos


# ---------------------------------------------------------------------------------------------- imagens
def _gdal():
    from osgeo import gdal
    gdal.UseExceptions()
    return gdal


def _gravar_jpeg(arr, destino, qualidade=80):
    """arr (bandas, linhas, colunas) uint8 → JPEG."""
    gdal = _gdal()
    nb, alt, larg = arr.shape
    mem = gdal.GetDriverByName("MEM").Create("", larg, alt, nb, gdal.GDT_Byte)
    for b in range(nb):
        mem.GetRasterBand(b + 1).WriteArray(arr[b])
    Path(destino).parent.mkdir(parents=True, exist_ok=True)
    gdal.GetDriverByName("JPEG").CreateCopy(str(destino), mem, options=[f"QUALITY={qualidade}"])


def reduzir_foto(origem, destino, lado=1600):
    """Fotografia reduzida (lado maior `lado`, sem aumentar), direita pela orientação EXIF, em JPEG qualidade 80."""
    import numpy as np
    try:
        gdal = _gdal()
        g = gdal.Open(str(origem))
        orient = str(g.GetMetadataItem("EXIF_Orientation") or "1").strip()
        larg, alt = g.RasterXSize, g.RasterYSize
        f = min(1.0, lado / max(larg, alt))
        opc = {"format": "MEM", "width": max(1, round(larg * f)), "height": max(1, round(alt * f)), "resampleAlg": "average"}
        b1 = g.GetRasterBand(1)
        if g.RasterCount == 1 and b1.GetColorTable() is not None:
            opc["rgbExpand"] = "rgb"
        r = gdal.Translate("", g, **opc)
        arr = r.ReadAsArray()
        g = r = None
        if arr.ndim == 2:
            arr = arr[None]
        arr = arr[:3] if arr.shape[0] >= 3 else arr[:1]
        if arr.dtype != np.uint8:
            arr = np.clip(arr, 0, 255).astype(np.uint8)
        k = {"3": 2, "6": -1, "8": 1}.get(orient, 0)
        if k:
            arr = np.ascontiguousarray(np.rot90(arr, k=k, axes=(1, 2)))
        _gravar_jpeg(arr, destino)
        return True
    except Exception:
        return False


def _buscar_url(url):
    import urllib.request
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Vertice"}), timeout=15) as r:
        return r.read()


def ortofoto(e, n, epsg, pasta_cache, lado_m=250.0, buscar=None, saida_px=800, aspeto=1.0):
    """Ortofoto (Esri World Imagery) com `lado_m` de largura e `lado_m / aspeto` de altura à volta do vértice, gravada em JPEG na pasta_cache.
    Devolve (ficheiro, (fx, fy)) com a posição do vértice em fração da imagem, ou (None, None) sem rede/sem EPSG."""
    import numpy as np
    if not epsg:
        return None, None
    try:
        from osgeo import osr
        gdal = _gdal()
        a, b = osr.SpatialReference(), osr.SpatialReference()
        a.ImportFromEPSG(int(epsg))
        b.ImportFromEPSG(4326)
        for s in (a, b):
            s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        lon, lat, _ = osr.CoordinateTransformation(a, b).TransformPoint(float(e), float(n))
        buscar = buscar or _buscar_url
        grelha = 5
        z = 19
        while z > 10 and lado_m / (156543.03392 * math.cos(math.radians(lat)) / 2 ** z) > (grelha - 1) * 256:
            z -= 1
        lado_px = lado_m / (156543.03392 * math.cos(math.radians(lat)) / 2 ** z)
        nz = 2 ** z
        x = (lon + 180) / 360 * nz * 256
        y = (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * nz * 256
        tx0, ty0 = int(x // 256) - grelha // 2, int(y // 256) - grelha // 2
        cache = Path(pasta_cache)
        (cache / "mosaicos").mkdir(parents=True, exist_ok=True)
        tela = np.zeros((3, grelha * 256, grelha * 256), np.uint8)
        for i in range(grelha):
            for j in range(grelha):
                tx, ty = tx0 + i, ty0 + j
                arq = cache / "mosaicos" / f"{z}_{tx}_{ty}.jpg"
                if not arq.is_file():
                    dados = buscar(f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{ty}/{tx}")
                    arq.write_bytes(dados)
                g = gdal.Open(str(arq))
                m = g.ReadAsArray()
                g = None
                m = m[None] if m.ndim == 2 else m
                tela[:, j * 256:(j + 1) * 256, i * 256:(i + 1) * 256] = (m[:3] if m.shape[0] >= 3 else np.repeat(m[:1], 3, 0))[:, :256, :256]
        cx, cy = x - tx0 * 256, y - ty0 * 256
        mw = int(round(lado_px / 2))
        mh = max(1, int(round(lado_px / aspeto / 2)))
        x0, y0 = int(round(cx)) - mw, int(round(cy)) - mh
        corte = np.ascontiguousarray(tela[:, y0:y0 + 2 * mh, x0:x0 + 2 * mw])
        mem = gdal.GetDriverByName("MEM").Create("", corte.shape[2], corte.shape[1], 3, gdal.GDT_Byte)
        for k in range(3):
            mem.GetRasterBand(k + 1).WriteArray(corte[k])
        r = gdal.Translate("", mem, format="MEM", width=saida_px, height=max(1, round(saida_px / aspeto)),
                          resampleAlg="cubic")
        destino = cache / f"orto_{z}_{int(round(x))}_{int(round(y))}_{int(lado_m)}_{aspeto:g}.jpg"
        _gravar_jpeg(r.ReadAsArray(), destino, 85)
        return str(destino), ((cx - x0) / (2 * mw), (cy - y0) / (2 * mh))
    except Exception:
        return None, None


# ---------------------------------------------------------------------------------------------- HTML
CSS = """
@page { size: A4; margin: 12mm 12mm 10mm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Arial, sans-serif; font-size: 10pt; color: #111; margin: 0; }
.mono { page-break-after: always; height: 270mm; overflow: hidden; display: flex; flex-direction: column; gap: 3mm; }
.mono:last-child { page-break-after: auto; }
.cab { display: flex; align-items: center; gap: 6mm; border-bottom: 1.5px solid #333; padding-bottom: 2mm; }
.cab img { max-height: 15mm; max-width: 45mm; object-fit: contain; }
.cab .tit { flex: 1; text-align: right; font-size: 10pt; font-weight: 600; }
.quadro { border: 1px solid #555; }
.quadro > h3 { margin: 0; padding: 1mm 2.5mm; font-size: 9.5pt; background: #e8ecef; border-bottom: 1px solid #555; }
.quadro .corpo { padding: 2mm 2.5mm; }
.linha { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm; }
.ident { font-size: 15pt; font-weight: 700; }
.pk { font-size: 11pt; margin-top: 1mm; }
.coord { font-family: Consolas, "Courier New", monospace; font-size: 10pt; line-height: 1.45; }
.sist { font-weight: 600; margin-bottom: 1mm; }
.img { position: relative; height: 52mm; background: #f2f2f2; display: flex; align-items: center; justify-content: center; overflow: hidden; }
.img img { width: 100%; height: 100%; object-fit: contain; }
.img.orto { height: auto; aspect-ratio: 3.5; }
.img.orto img { object-fit: fill; }
.img .ponto { position: absolute; width: 9px; height: 9px; margin: -4.5px 0 0 -4.5px; border-radius: 50%; background: #e00000; border: 1.5px solid #fff; }
.img svg.seta { position: absolute; width: 60px; height: 60px; margin: -60px 0 0 0; overflow: visible; }
.img .vazio { color: #888; font-style: italic; }
.esq { height: 38mm; display: flex; align-items: center; justify-content: center; overflow: hidden; }
.esq svg { max-height: 36mm; width: auto; max-width: 100%; }
.esq + .cit, .esq .cit { display: none; }
.nota { font-size: 8.5pt; text-align: justify; padding: 1.5mm 2.5mm 2mm; }
.rodape { margin-top: auto; text-align: right; font-size: 8.5pt; color: #555; }
"""


def _e(t):
    import html as _h
    return _h.escape(str(t if t is not None else ""), quote=True)


def _m(v):
    return "—" if v is None else f"{float(v):.4f}"


def _imagem(uri, texto):
    return f"<div class='img'><img src='{_e(uri)}'></div>" if uri else f"<div class='img'><span class='vazio'>{texto}</span></div>"


def _orto(uri, marca):
    if not uri:
        return _imagem(None, t("sem ortofoto"))
    fx, fy = (marca or (0.5, 0.5))
    pos = f"left:{fx * 100:.1f}%;top:{fy * 100:.1f}%"
    # seta de 60 px a apontar ao vértice (canto inferior esquerdo da caixa = vértice), com contorno branco
    seta = (f"<svg class='seta' style='{pos}' viewBox='0 0 60 60'>"
            "<line x1='56' y1='4' x2='10' y2='50' stroke='#fff' stroke-width='5'/>"
            "<line x1='56' y1='4' x2='10' y2='50' stroke='#e00000' stroke-width='2.5'/>"
            "<polygon points='6,54 9,40 20,51' fill='#e00000' stroke='#fff' stroke-width='1'/></svg>")
    return f"<div class='img orto'><img src='{_e(uri)}'><div class='ponto' style='{pos}'></div>{seta}</div>"


def html(paginas, config, imagens):
    """HTML A4 do caderno: uma <section class='mono'> por vértice."""
    config = config or {}
    imagens = imagens or {}
    titulo = config.get("titulo") or t("Relatório de Vértices Topográficos")
    logos = "".join(f"<img src='{_e(u)}'>" for u in (config.get("logos") or [])[:3])
    sistema = config.get("sistema") or ""
    nota = config.get("nota") or t(NOTA)
    total = len(paginas)
    out = []
    for i, p in enumerate(paginas, 1):
        im = imagens.get(p["nome"], {})
        fs = (im.get("fotos") or [])[:2]
        fs += [None] * (2 - len(fs))
        nome = _e(p["nome"]) + (" " + t("(Controle)") if p.get("controle") else "")
        out.append(f"""<section class='mono'>
<div class='cab'>{logos}<div class='tit'>{_e(titulo)}</div></div>
<div class='linha'>
 <div class='quadro'><h3>{t("Identificação do Vértice")}</h3><div class='corpo'><div class='ident'>{nome}</div>
  {"<div class='pk'>" + t("PK {pk}", pk=_e(p['pk'])) + "</div>" if p.get('pk') else ""}</div></div>
 <div class='quadro'><h3>{t("Coordenadas e σ (m)")}</h3><div class='corpo coord'><div class='sist'>{_e(sistema)}</div>
  M: {_m(p.get('e'))} m<br>P: {_m(p.get('n'))} m<br>h: {_m(p.get('h'))} m<br>
  σM: {_m(p.get('se'))} m<br>σP: {_m(p.get('sn'))} m<br>σh: {_m(p.get('sh'))} m</div></div>
</div>
<div class='quadro'><h3>{t("Localização")}</h3>{_orto(im.get('orto'), im.get('marca'))}</div>
<div class='quadro'><h3>{t("Identificação")}</h3><div class='linha' style='padding:2mm'>{_imagem(fs[0], t("sem fotografia"))}{_imagem(fs[1], t("sem fotografia"))}</div></div>
<div class='quadro'><h3>{t("Bloco de Ajustamento – {rede}", rede=_e(p.get('rede_nome')))}</h3><div class='esq'>{im.get('esquema') or ""}</div>
 <div class='nota'>{_e(nota)}</div></div>
<div class='rodape'>{i} / {total}</div>
</section>""")
    return (f"<!DOCTYPE html><html lang='{idioma.lang_html()}'><head><meta charset='utf-8'><title>{_e(titulo)}</title>"
            f"<style>{CSS}</style></head><body>{''.join(out)}</body></html>")
