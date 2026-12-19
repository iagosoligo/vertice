r"""sigef_planta.py — Planta do imóvel (SIGEF) em DXF à escala, para acabar no CAD (ZWCAD), e em PDF (sigef_planta_pdf.py).

Tudo no espaço do modelo, em coordenadas reais do projeto (UTM), com a folha (A3…A0, ao baixo) desenhada à volta na
escala escolhida: as medidas da folha estão em milímetros de papel e passam a metros com s = escala/1000; os textos e
os blocos crescem ou encolhem com a folha (k: A1 = 1).
Arrumação como a planta topográfica georreferenciada do escritório :
- zona do desenho: imóvel com fundo cinzento e uma camada por tipo de limite, vértices (M, P, V) e códigos sem se
  sobreporem, confrontantes por fora (nome, CPF, matrícula), tracejado de mudança de confrontação, caminhos de
  servidão a vermelho com os pontos E e o rótulo, quadrícula de coordenadas (E/N), rosa dos ventos, escala gráfica,
  nota técnica, e as tabelas (memorial descritivo do imóvel e de cada servidão: De, latitude, longitude, altitude,
  Para, azimute, distância, área SGL e perímetro) num canto onde não tapam o imóvel;
- coluna da direita: planta de situação (imagem de satélite da Esri com o contorno), confrontantes (declaração e
  assinaturas), título e folha, localização/origem/data/desenhista/escala/sistema/ART, responsável técnico
  (declaração e assinatura), proprietário(s), legenda (só o que aparece) e logotipo;
- margem esquerda: a empresa e a morada, ao alto.
Folha e escala automáticas (a menor folha onde a coluna e as tabelas cabem; a menor escala em que o imóvel não toca
nas tabelas nem na rosa dos ventos) ou as do imóvel (imovel.planta = {folha, escala, desenhista, nota, altura_cod, rotulo}).
"""
import math
import idioma
import re
import shutil
import struct
from datetime import date
from pathlib import Path

import ezdxf
from ezdxf.enums import TextEntityAlignment, MTextEntityAlignment

from sigef_saidas import MESES, _br, azimute_memorial, gms_memorial

FOLHAS = {"A3": (420, 297), "A2": (594, 420), "A1": (841, 594), "A0": (1189, 841)}
ESCALAS = [100, 200, 250, 500, 750, 1000, 1250, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 25000, 50000, 100000]
M_ESQ, M_DIR, M_CIMA, M_BAIXO = 25, 10, 10, 10          # margens (mm)
# tipo de limite → (cor ACI, tipo de linha, nome da camada)
LIMITES = {
    "LA1": (7, "CONTINUOUS", "CERCA"), "LA2": (8, "CONTINUOUS", "MURO"), "LA3": (30, "CONTINUOUS", "ESTRADA"),
    "LA4": (34, "DASHED", "VALA"), "LA5": (5, "CONTINUOUS", "CANAL"), "LA6": (1, "DASHED", "LINHA_IDEAL"),
    "LA7": (1, "CONTINUOUS", "ARTIFICIAL_NAO_TIPIFICADO"), "LN1": (4, "CONTINUOUS", "CURSO_DAGUA"),
    "LN2": (3, "DASHDOT", "CUMEADA"), "LN3": (3, "DASHED", "GROTA"), "LN4": (3, "DASHED2", "CRISTA"),
    "LN5": (3, "DOT", "PE_DE_ENCOSTA"), "LN6": (3, "CONTINUOUS", "NATURAL_NAO_TIPIFICADO"),
}


def _tamanho_imagem(arq):
    """(largura, altura) em píxeis de um PNG ou JPEG, ou None."""
    b = Path(arq).read_bytes()
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return struct.unpack(">II", b[16:24])
    if b[:2] == b"\xff\xd8":
        i = 2
        while i < len(b) - 9:
            if b[i] != 0xFF:
                i += 1
                continue
            m = b[i + 1]
            if m in (0xC0, 0xC1, 0xC2):
                h, w = struct.unpack(">HH", b[i + 5:i + 9])
                return w, h
            i += 2 + struct.unpack(">H", b[i + 2:i + 4])[0]
    return None


def _rotulo_curto(cod):
    """'USZZ-P-00181' → 'P-00181' (sem o código do credenciado; o quadro de coordenadas fica com o completo)."""
    m = re.match(r"^[A-Z0-9]{3,4}-([MPV]-\d+)$", str(cod or ""))
    return m.group(1) if m else cod


def _caixa_rotulo(x, y, dx, dy, d, w, h):
    """Caixa (x0, y0, x1, y1) de um texto w×h posto a d do ponto (x, y), na direção (dx, dy), e o alinhamento."""
    px, py = x + dx * d, y + dy * d
    if dx > 0.35:
        return (px, py - h / 2, px + w, py + h / 2), "ML", (px, py)
    if dx < -0.35:
        return (px - w, py - h / 2, px, py + h / 2), "MR", (px, py)
    if dy > 0:
        return (px - w / 2, py, px + w / 2, py + h), "BC", (px, py)
    return (px - w / 2, py - h, px + w / 2, py), "TC", (px, py)


def _corta(c, a, b):
    """O segmento a-b toca na caixa c?"""
    x0, y0, x1, y1 = c
    if max(a[0], b[0]) < x0 or min(a[0], b[0]) > x1 or max(a[1], b[1]) < y0 or min(a[1], b[1]) > y1:
        return False
    if x0 <= a[0] <= x1 and y0 <= a[1] <= y1 or x0 <= b[0] <= x1 and y0 <= b[1] <= y1:
        return True
    def cruza(p1, p2, p3, p4):
        d = lambda o, q, r: (q[0] - o[0]) * (r[1] - o[1]) - (q[1] - o[1]) * (r[0] - o[0])
        return d(p1, p2, p3) * d(p1, p2, p4) < 0 and d(p3, p4, p1) * d(p3, p4, p2) < 0
    cantos = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    return any(cruza(a, b, cantos[k], cantos[(k + 1) % 4]) for k in range(4))


def posicionar_rotulos(pts, textos, h, raio, ocupadas=None):
    """Rótulos dos vértices sem se sobreporem (tudo em metros do modelo).
    pts: [(x, y)] do polígono (sentido horário); textos: [str]; h: altura do texto; raio: do símbolo do vértice.
    Tenta a bissetriz para fora e depois outras direções, cada vez mais longe; não pode tocar noutro rótulo nem num
    símbolo, e evita as divisas. Devolve [(x, y, alinhamento, chamada|None)] e quantos ficaram apertados.
    ocupadas: caixas que já estão tomadas (os rótulos de outras parcelas da mesma folha)."""
    n = len(pts)
    segs = [(pts[i], pts[(i + 1) % n]) for i in range(n)]
    caixas, res, apertados = list(ocupadas or []), [], 0
    sobrepoe = lambda c, o: not (c[2] < o[0] or c[0] > o[2] or c[3] < o[1] or c[1] > o[3])
    folga = h * 0.25
    for i, (x, y) in enumerate(pts):
        a, b = pts[i - 1], pts[(i + 1) % n]
        la, lb = math.hypot(x - a[0], y - a[1]) or 1, math.hypot(b[0] - x, b[1] - y) or 1
        nx, ny = -(y - a[1]) / la - (b[1] - y) / lb, (x - a[0]) / la + (b[0] - x) / lb
        k = math.hypot(nx, ny)
        nx, ny = (nx / k, ny / k) if k > 1e-9 else ((b[1] - y) / lb * -1, (b[0] - x) / lb)
        base = math.atan2(ny, nx)
        w = len(textos[i]) * h * 0.62
        melhor = None
        for d in (raio + h * 0.6, raio + h * 1.6, raio + h * 3, raio + h * 4.8, raio + h * 7):
            for ang in (0, 25, -25, 50, -50, 75, -75, 105, -105, 135, -135, 180):
                t = base + math.radians(ang)
                dx, dy = math.cos(t), math.sin(t)
                c, al, ancora = _caixa_rotulo(x, y, dx, dy, d, w, h)
                cf = (c[0] - folga, c[1] - folga, c[2] + folga, c[3] + folga)
                if any(sobrepoe(cf, o) for o in caixas):
                    continue
                custo = abs(ang) / 30 + d / h
                if any(_corta(cf, sa, sb) for sa, sb in segs):
                    custo += 40
                if any(math.hypot(px - (c[0] + c[2]) / 2, py - (c[1] + c[3]) / 2) < raio + max(w, h) / 2 and (px, py) != (x, y)
                       and sobrepoe(cf, (px - raio, py - raio, px + raio, py + raio)) for px, py in pts):
                    continue
                if melhor is None or custo < melhor[0]:
                    melhor = (custo, c, al, ancora, d)
            if melhor and melhor[0] < 40:
                break                                       # nesta distância já há um sítio livre das divisas
        if melhor is None:                                  # nenhum sítio livre: fica na bissetriz (e conta)
            c, al, ancora = _caixa_rotulo(x, y, nx, ny, raio + h * 0.6, w, h)
            melhor = (99, c, al, ancora, raio + h * 0.6)
            apertados += 1
        _, c, al, ancora, d = melhor
        caixas.append(c)
        chamada = None
        if d > raio + h * 2:                                # longe do vértice: linha de chamada
            ux, uy = ancora[0] - x, ancora[1] - y
            L = math.hypot(ux, uy) or 1
            chamada = ((x + ux / L * raio * 1.1, y + uy / L * raio * 1.1), ancora)
        res.append((ancora[0], ancora[1], al, chamada))
    return res, apertados, caixas


def _fuso(epsg):
    from osgeo import osr

    s = osr.SpatialReference()
    s.ImportFromEPSG(int(epsg))
    return s.GetUTMZone(), s.GetName()


def _sobrepoe(a, b):
    return not (a[2] <= b[0] or a[0] >= b[2] or a[3] <= b[1] or a[1] >= b[3])


def _ponto_no_poligono(x, y, pol):
    c = False
    for i in range(len(pol)):
        (x1, y1), (x2, y2) = pol[i - 1], pol[i]
        if (y2 > y) != (y1 > y) and x < (x1 - x2) * (y - y2) / (y1 - y2) + x2:
            c = not c
    return c


def _caixa_toca_poligono(c, pol, folga=0.0):
    """A caixa c (alargada de folga) toca no polígono pol (vértices, lados ou dentro dele)?"""
    c = (c[0] - folga, c[1] - folga, c[2] + folga, c[3] + folga)
    if any(c[0] <= x <= c[2] and c[1] <= y <= c[3] for x, y in pol):
        return True
    if any(_corta(c, pol[i - 1], pol[i]) for i in range(len(pol))):
        return True
    return _ponto_no_poligono((c[0] + c[2]) / 2, (c[1] + c[3]) / 2, pol)


def _envolvente(pts):
    """Polígono convexo que envolve os pontos (para arrumar várias parcelas como se fossem uma)."""
    pts = sorted(set(pts))
    if len(pts) < 3:
        return pts
    cruz = lambda o, a, b: (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    baixo, cima = [], []
    for q in pts:
        while len(baixo) >= 2 and cruz(baixo[-2], baixo[-1], q) <= 0:
            baixo.pop()
        baixo.append(q)
    for q in reversed(pts):
        while len(cima) >= 2 and cruz(cima[-2], cima[-1], q) <= 0:
            cima.pop()
        cima.append(q)
    return baixo[:-1] + cima[:-1]


def _ponto_interior(pol):
    """Um ponto bem dentro do polígono (o mais longe das divisas numa grelha), para o nome da parcela."""
    xs, ys = [x for x, _ in pol], [y for _, y in pol]
    melhor, dm = ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2), -1
    for i in range(1, 24):
        for j in range(1, 24):
            x, y = min(xs) + (max(xs) - min(xs)) * i / 24, min(ys) + (max(ys) - min(ys)) * j / 24
            if not _ponto_no_poligono(x, y, pol):
                continue
            d = min(_dist_segmento((x, y), pol[q - 1], pol[q]) for q in range(len(pol)))
            if d > dm:
                melhor, dm = (x, y), d
    return melhor


def _dist_segmento(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / ((dx * dx + dy * dy) or 1)))
    return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)


def juntar_parcelas(ps):
    """Várias parcelas (de sigef_saidas.preparar) para uma só planta: o conjunto que gerar() desenha numa folha."""
    if len(ps) == 1:
        return ps[0]
    contam = [p for p in ps if not p.get("atual")] or ps             # a situação atual não soma (são as mesmas terras)
    return {"nome": f"{len(ps)} parcelas", "area": sum(p["area"] for p in contam),
            "perimetro": sum(p["perimetro"] for p in ps), "linhas": [l for p in ps for l in p["linhas"]],
            "id": None, "_partes": ps}


def _colunas_tabelas(tabs, alt_util, folga):
    """Tabelas [(w, h, item)] em colunas: as baixas empilham-se umas por cima das outras até alt_util.
    Devolve [(largura, altura, [(h, item)])]."""
    cols = []
    for w, h, item in tabs:
        if cols and cols[-1][1] + folga + h <= alt_util:
            c = cols[-1]
            cols[-1] = (max(c[0], w), c[1] + folga + h, c[2] + [(h, item)])
        else:
            cols.append((w, h, [(h, item)]))
    return cols


# colunas das tabelas de coordenadas (como no modelo): (título, largura em mm na A1)
COLS_TAB = [("De", 22), ("Latitude", 29), ("Longitude", 29), ("Altitude", 16), ("Para", 22), ("Azim. 3ªEd.", 17), ("Dist. 3ªEd.", 21)]
RECORTE = 0.15        # folga à volta do imóvel na planta de situação (fração das dimensões dele)


def _medidas_quadro(n, k):
    """Largura e altura (mm) do quadro de áreas de n parcelas."""
    return 134 * k, (n + 3) * 4.3 * k


def _tabela_medidas(ls, k):
    """Altura e largura (mm) de uma tabela de coordenadas com estas linhas, na escala da folha k."""
    lin = 4.3 * k
    larg = sum(w for _, w in COLS_TAB) * k
    return larg, (len(ls) + 5) * lin, lin


def _rosa_dos_ventos(linha, solido, texto, cx, cy, r, lay):
    """Rosa dos ventos de 8 pontas (as 4 principais metade cheia, metade vazia), como a do modelo."""
    import math as m
    def ponta(ang, comp, meia):
        a = m.radians(ang)
        topo = (cx + comp * m.sin(a), cy + comp * m.cos(a))
        esq = (cx + meia * m.sin(a - m.pi / 2), cy + meia * m.cos(a - m.pi / 2))
        dir_ = (cx + meia * m.sin(a + m.pi / 2), cy + meia * m.cos(a + m.pi / 2))
        return topo, esq, dir_
    for ang in (45, 135, 225, 315):                      # secundárias, mais curtas
        t, e, d = ponta(ang, r * 0.62, r * 0.11)
        linha([(cx, cy), e, t, d], lay, True)
        solido([(cx, cy), t, d], lay)
    for ang in (0, 90, 180, 270):
        t, e, d = ponta(ang, r, r * 0.15)
        linha([(cx, cy), e, t, d], lay, True)
        solido([(cx, cy), t, e if ang in (0, 180) else d], lay)
    for ang, letra in ((0, "N"), (90, "E"), (180, "S"), (270, "W")):
        a = m.radians(ang)
        texto(letra, cx + (r + 4) * m.sin(a), cy + (r + 4) * m.cos(a), 3.2, lay, TextEntityAlignment.MIDDLE_CENTER, estilo="VERTICE_N")


def _passo_redondo(v):
    pot = 10 ** math.floor(math.log10(max(v, 1e-9)))
    for f in (1, 2, 2.5, 5, 10):
        if f * pot >= v:
            return f * pot
    return 10 * pot


def _mosaicos_situacao(lat_lon, caixa_mm, pasta, nome):
    """Planta de situação: mosaicos da Esri (World Imagery) à volta do imóvel, numa grelha que cabe na caixa
    (largura × altura em mm). Devolve ([(arquivo, x_mm, y_mm, larg_mm, alt_mm)], mercator→mm) ou ([], None)."""
    import urllib.request
    lats = [a for a, _ in lat_lon]; lons = [b for _, b in lat_lon]
    def merc(lat, lon, z):
        n = 2 ** z
        x = (lon + 180) / 360 * n * 256
        r = math.radians(lat)
        y = (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n * 256
        return x, y
    bw, bh = caixa_mm
    cols, linhas = (4, 3) if bw >= bh else (3, 4)
    z = 19
    while z > 3:
        x0, y0 = merc(max(lats), min(lons), z); x1, y1 = merc(min(lats), max(lons), z)
        # cabe com folga numa grelha com menos um mosaico (o centro arredonda ao mosaico: até meio para cada lado)
        if (x1 - x0) * (1 + 2 * RECORTE) <= (cols - 1) * 256 and (y1 - y0) * (1 + 2 * RECORTE) <= (linhas - 1) * 256:
            break
        z -= 1
    xc, yc = (x0 + x1) / 2, (y0 + y1) / 2
    tx0 = int(math.floor(xc / 256 - cols / 2 + 0.5)); ty0 = int(math.floor(yc / 256 - linhas / 2 + 0.5))
    lado = min(bw / cols, bh / linhas)                     # mm por mosaico
    ox_mm, oy_mm = (bw - lado * cols) / 2, (bh - lado * linhas) / 2
    pasta.mkdir(parents=True, exist_ok=True)
    feitos = []
    try:
        for i in range(cols):
            for j in range(linhas):
                tx, ty = tx0 + i, ty0 + j
                arq = pasta / f"{nome}_{z}_{tx}_{ty}.jpg"
                if not arq.is_file():
                    url = f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{ty}/{tx}"
                    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Vertice"}), timeout=15) as r:
                        arq.write_bytes(r.read())
                # (x, y) em mm dentro da caixa, com y para cima (o mosaico j=0 fica em cima)
                feitos.append((arq, ox_mm + i * lado, oy_mm + (linhas - 1 - j) * lado, lado, lado))
    except Exception:
        return [], None
    def para_mm(lat, lon):
        x, y = merc(lat, lon, z)
        return ox_mm + (x / 256 - tx0) * lado, oy_mm + (linhas - (y / 256 - ty0)) * lado
    return feitos, para_mm


TEXTO_CONFRONTANTES = ("Concordamos com as medidas apresentadas nesta planta e no memorial descritivo, no tocante aos espaços em que o "
                       "referido imóvel faz confrontação com o imóvel de nossa propriedade. Estamos cientes de que, nos termos do § 10 "
                       "do artigo 213 da LRP, nossa anuência supre a participação do cônjuge e de eventuais outros condôminos "
                       "titulares de nosso imóvel.")
TEXTO_RT = ("Atesto, sob as penas da lei, que efetuei pessoalmente o levantamento da área e que os valores corretos dos azimutes e "
            "distâncias e a identificação das confrontações são os apresentados nesta planta e no memorial descritivo da propriedade.")
TEXTO_DONO = ("Atesto, sob as penas da lei, serem verdadeiras todas as informações apresentadas nesta planta e no memorial "
              "descritivo da propriedade.")
NOTA_TECNICA = "NOTA TÉCNICA: A medição respeitou plenamente as divisas com as áreas e faixas de domínio de imóveis públicos."
K_FOLHA = {"A3": 0.75, "A2": 0.87, "A1": 1.0, "A0": 1.15}
ESCALAS_FINAS = [100, 125, 150, 200, 250, 300, 400, 500, 600, 750, 800, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 2750,
                 3000, 3500, 4000, 4500, 5000, 6000, 7500, 8000, 10000, 12500, 15000, 17500, 20000, 25000, 30000, 40000,
                 50000, 75000, 100000]
NOME_VERTICE = {"M": "Marco", "P": "Ponto de divisa não materializado", "V": "Vértice virtual"}


def _coluna(k, n_conf, n_donos, n_leg):
    """Alturas (mm) dos blocos da coluna da direita."""
    larg = 170 * k
    sit = 9 * k + (larg - 8 * k) * 2 / 3 + 4 * k
    conf = 24 * k + math.ceil(max(n_conf, 1) / 2) * 20 * k
    tit, info = 16 * k, 44 * k
    rt = 46 * k
    dono = 22 * k + math.ceil(max(n_donos, 1) / 2) * 20 * k
    leg = 12 * k + math.ceil(max(n_leg, 1) / 4) * 26 * k
    return larg, [("situacao", sit), ("confrontantes", conf), ("titulo", tit), ("info", info), ("rt", rt),
                  ("dono", dono), ("legenda", leg)]


def _arrumar(pol_m, folha, escala_fixa, tabelas, k, n_conf, n_donos, n_leg):
    """Escolhe a escala e onde ficam o polígono, as tabelas e a rosa dos ventos na zona do desenho.
    pol_m: polígono em metros (relativo ao centro); tabelas: [(largura, altura)] em mm, lado a lado.
    Devolve dict ou None (não cabe nesta folha)."""
    W, H = FOLHAS[folha]
    larg_col, blocos = _coluna(k, n_conf, n_donos, n_leg)
    if sum(h for _, h in blocos) + 26 * k > H - M_CIMA - M_BAIXO:
        return None
    area = (M_ESQ + 2, M_BAIXO + 10 * k, W - M_DIR - larg_col - 4, H - M_CIMA - 2)
    aw, ah = area[2] - area[0], area[3] - area[1]
    tw = sum(w for w, _ in tabelas) + 3 * k * max(len(tabelas) - 1, 0)
    th = max((h for _, h in tabelas), default=0)
    if tw > aw * 0.75 or th > ah - 6:
        return None
    rosa = 34 * k
    folga = 24 * k                                          # códigos e confrontantes à volta do polígono
    escalas = [escala_fixa] if escala_fixa else ESCALAS_FINAS
    for esc in escalas:
        s = esc / 1000.0
        pol = [(x / s, y / s) for x, y in pol_m]          # mm, relativo ao centro do polígono
        bx0, by0 = min(x for x, _ in pol), min(y for _, y in pol)
        bx1, by1 = max(x for x, _ in pol), max(y for _, y in pol)
        if bx1 - bx0 + 2 * folga > aw or by1 - by0 + 2 * folga > ah:
            if escala_fixa:
                return {"area": area, "escala": esc, "centro": ((area[0] + area[2]) / 2, (area[1] + area[3]) / 2),
                        "tabelas": (area[2] - tw - 2, area[1] + 2), "rosa": (area[0] + rosa / 2 + 4, area[3] - rosa / 2 - 6),
                        "larg_col": larg_col, "blocos": blocos, "apertado": True}
            continue
        # cantos para as tabelas (em baixo à direita primeiro, como no modelo) e sítios para o polígono
        cantos = [(area[2] - tw - 2, area[1] + 2), (area[0] + 2, area[1] + 2), (area[2] - tw - 2, area[3] - th - 2), (area[0] + 2, area[3] - th - 2)]
        for tx, ty in cantos:
            rect_t = (tx, ty, tx + tw, ty + th)
            rosa_c = (area[0] + rosa / 2 + 4, area[3] - rosa / 2 - 6) if ty < area[1] + ah / 2 or tx > area[0] + aw / 2 else (area[2] - rosa / 2 - 4, area[3] - rosa / 2 - 6)
            rect_r = (rosa_c[0] - rosa / 2, rosa_c[1] - rosa / 2, rosa_c[0] + rosa / 2, rosa_c[1] + rosa / 2)
            # o centro do polígono: ao meio, ou encostado ao lado contrário ao das tabelas
            xs = [(area[0] + area[2]) / 2, area[0] + folga - bx0, area[2] - folga - bx1]
            ys = [(area[1] + area[3]) / 2, area[1] + folga - by0, area[3] - folga - by1]
            for cx in xs:
                for cy in ys:
                    if cx + bx0 - folga < area[0] - 0.01 or cx + bx1 + folga > area[2] + 0.01 or cy + by0 - folga < area[1] - 0.01 or cy + by1 + folga > area[3] + 0.01:
                        continue
                    pp = [(cx + x, cy + y) for x, y in pol]
                    if _caixa_toca_poligono(rect_t, pp, folga * 0.8) or _caixa_toca_poligono(rect_r, pp, folga * 0.5):
                        continue
                    return {"area": area, "escala": esc, "centro": (cx, cy), "tabelas": (tx, ty), "rosa": rosa_c,
                            "larg_col": larg_col, "blocos": blocos}
    return None


def gerar(pid, imovel, p, destino, varias=False, pdf=True, servidoes=None):
    import perfil
    import sigef

    destino = Path(destino)
    dados_perfil = perfil.ler()
    emp, prof = dados_perfil.get("empresa") or {}, dados_perfil.get("profissional") or {}
    partes_im = p.get("_partes") or [p]                     # várias parcelas numa folha (juntar_parcelas)
    juntas = len(partes_im) > 1
    # situação atual (a parcela de antes de um desmembramento) com as partes: desenham-se as partes (o contorno é o
    # mesmo); a situação atual fica com o seu quadro de coordenadas e no quadro de áreas
    atual_im = [q for q in partes_im if q.get("atual")] if juntas else []
    desenho_im = [q for q in partes_im if not q.get("atual")] or partes_im
    ls, n = p["linhas"], len(p["linhas"])
    servidoes = servidoes or []
    cfg = imovel.get("planta") if isinstance(imovel.get("planta"), dict) else {}
    from sigef_saidas import outros_proprietarios
    donos = [x.strip() for x in [imovel.get("nome") or ""] + outros_proprietarios(imovel) if x.strip()]
    confs, vistos = [], set()
    for l in ls:
        c = l["conf"]
        if c and (c.get("cpf") or c.get("matricula")) and c.get("id") not in vistos:
            vistos.add(c.get("id")); confs.append(c)
    # legenda: só o que aparece
    tipos = [t for t in ("M", "P", "V") if any(l["tipo"] == t for l in ls)]
    limites = [lim for lim in dict.fromkeys(l["limite"] for l in ls) if lim in LIMITES]
    chave = lambda l: (l["conf"] or {}).get("id") or (l["conf"] or {}).get("descritivo")
    mudancas_de = lambda ls_: [i for i in range(len(ls_)) if chave(ls_[i]) != chave(ls_[i - 1]) and (ls_[i]["conf"] or ls_[i - 1]["conf"])]
    tem_mudancas = any(mudancas_de(pp["linhas"]) for pp in desenho_im)
    legenda = ([("vertice", t) for t in tipos] + ([("mudanca", None)] if tem_mudancas else []) + [("limite", lim) for lim in limites]
               + ([("servidao", None)] if servidoes else []))

    # ---------------------------------------------------------------- folha, escala e arrumação
    xs, ys = [l["e"] for l in ls], [l["n"] for l in ls]
    cx_m, cy_m = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
    pol_m = [(l["e"] - cx_m, l["n"] - cy_m) for l in ls]
    if juntas:
        pol_m = _envolvente(pol_m)
    try:
        esc_fixa = int(str(cfg.get("escala") or 0).split(":")[-1].replace(".", "") or 0)
    except ValueError:
        esc_fixa = 0
    folhas = [cfg["folha"]] if cfg.get("folha") in FOLHAS else list(FOLHAS)
    avisos, arr, folha, k, partes = [], None, folhas[-1], 1.0, []
    for f in folhas:
        k = K_FOLHA[f]
        _, alt_tab, lin = _tabela_medidas(ls, k)
        # a tabela do imóvel parte-se em colunas se for mais alta do que a zona do desenho
        alt_util = FOLHAS[f][1] - M_CIMA - M_BAIXO - 16 * k
        npart = max(1, math.ceil(alt_tab / max(alt_util, 1)))
        por = math.ceil(n / npart)
        partes = [ls[i:i + por] for i in range(0, n, por)]
        tabs = [(_tabela_medidas(sv["linhas"], k)[0], _tabela_medidas(sv["linhas"], k)[1]) for sv in servidoes]
        tabs += [(_tabela_medidas(pt, k)[0], _tabela_medidas(pt, k)[1]) for pt in partes]
        if juntas:                                          # uma tabela por parcela (partida se for alta) e o quadro de áreas
            itens = [(*_tabela_medidas(sv["linhas"], k)[:2], ("sv", sv)) for sv in servidoes]
            for pp in partes_im:
                lp = pp["linhas"]
                np_ = max(1, math.ceil(_tabela_medidas(lp, k)[1] / max(alt_util, 1)))
                por_ = math.ceil(len(lp) / np_)
                for q, i0 in enumerate(range(0, len(lp), por_)):
                    itens.append((*_tabela_medidas(lp[i0:i0 + por_], k)[:2], ("parcela", pp, lp[i0:i0 + por_], q, np_)))
            itens.append((*_medidas_quadro(len(partes_im), k), ("quadro",)))
            colunas_t = _colunas_tabelas(itens, alt_util, 6 * k)
            tabs = [(w, h) for w, h, _ in colunas_t]
        arr = _arrumar(pol_m, f, esc_fixa, tabs, k, len(confs), len(donos), len(legenda))
        folha = f
        if arr:
            break
    if not arr:
        avisos.append(idioma.t("{nome}: a planta não cabe arrumada na folha {folha}; acerte no CAD (ou escolha outra folha/escala).", nome=p['nome'], folha=folha))
        k = K_FOLHA[folha]
        larg_col, blocos = _coluna(k, len(confs), len(donos), len(legenda))
        W_, H_ = FOLHAS[folha]
        area_ = (M_ESQ + 2, M_BAIXO + 10 * k, W_ - M_DIR - larg_col - 4, H_ - M_CIMA - 2)
        esc = esc_fixa or ESCALAS_FINAS[-1]
        arr = {"area": area_, "escala": esc, "centro": ((area_[0] + area_[2]) / 2, (area_[1] + area_[3]) / 2),
               "tabelas": (area_[0] + 2, area_[1] + 2), "rosa": (area_[0] + 22 * k, area_[3] - 22 * k), "larg_col": larg_col, "blocos": blocos}
    elif arr.get("apertado"):
        avisos.append(idioma.t("{nome}: na escala 1:{escala} o imóvel não cabe folgado na folha {folha}.", nome=p['nome'], escala=arr['escala'], folha=folha))
    escala = arr["escala"]
    s = escala / 1000.0
    W, H = FOLHAS[folha]
    area = arr["area"]
    ax, ay = arr["centro"]
    P = lambda x, y: (cx_m + (x - ax) * s, cy_m + (y - ay) * s)               # papel (mm) → modelo (m)
    para_papel = lambda x, y: (ax + (x - cx_m) / s, ay + (y - cy_m) / s)

    doc = ezdxf.new("R2010", setup=True)
    doc.units = ezdxf.units.M
    doc.header["$LTSCALE"] = s * 2
    if "VERTICE" not in doc.styles:
        doc.styles.add("VERTICE", font="arial.ttf")
    if "VERTICE_N" not in doc.styles:
        doc.styles.add("VERTICE_N", font="arialbd.ttf")          # negrito (títulos)
    msp = doc.modelspace()

    def camada(nome, cor=7, tipo="CONTINUOUS"):
        if nome not in doc.layers:
            doc.layers.add(nome, color=cor, linetype=tipo if tipo in doc.linetypes else "CONTINUOUS")
        return nome

    def texto(t, x, y, h, lay, alinha=TextEntityAlignment.LEFT, rot=0.0, largura=None, estilo="VERTICE"):
        if t is None or t == "":
            return
        t = str(t)
        e = msp.add_text(t, height=h * s, rotation=rot, dxfattribs={"layer": lay, "style": estilo})
        if largura and len(t) * h * 0.62 > largura:
            e.dxf.width = max(0.45, largura / (len(t) * h * 0.62))
        e.set_placement(P(x, y), align=alinha)

    def paragrafo(t, x, y, h, largura, lay, alinha=MTextEntityAlignment.TOP_LEFT):
        m = msp.add_mtext(str(t), dxfattribs={"layer": lay, "style": "VERTICE", "char_height": h * s, "width": largura * s})
        m.set_location(P(x, y), attachment_point=alinha)

    def linha(pts, lay, fechada=False):
        msp.add_lwpolyline([P(*q) for q in pts], close=fechada, dxfattribs={"layer": lay})

    def caixa(x0, y0, x1, y1, lay):
        linha([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], lay, True)

    def solido(pts, lay, modelo=False, cor=256, transp=None):
        h = msp.add_hatch(color=cor, dxfattribs={"layer": lay})
        h.paths.add_polyline_path(pts if modelo else [P(*q) for q in pts], is_closed=True)
        if transp is not None:
            h.transparency = transp
        return h

    C = TextEntityAlignment
    L_MOLD, L_TXT, L_TAB, L_CAR, L_GRADE = (camada("PLANTA_MOLDURA", 7), camada("PLANTA_TEXTO", 7), camada("PLANTA_TABELA", 7),
                                            camada("PLANTA_CARIMBO", 7), camada("PLANTA_QUADRICULA", 8))
    larg_col = arr["larg_col"]
    xc0, xc1 = W - M_DIR - larg_col, W - M_DIR
    # ---------------------------------------------------------------- folha
    caixa(0, 0, W, H, L_MOLD)
    caixa(M_ESQ, M_BAIXO, xc0 - 2, H - M_CIMA, L_MOLD)

    # ---------------------------------------------------------------- tabelas (dentro da zona do desenho)
    tx, ty = arr["tabelas"]
    _, _, lin = _tabela_medidas(ls, k)
    obst = []                                               # retângulos (mm) que a quadrícula não atravessa

    def tabela(x0, y0, titulo, linhas_t, area_m2, perim, rural=True):
        larg, alt, lin_ = _tabela_medidas(linhas_t, k)
        y1 = y0 + alt
        caixa(x0 - 1.2 * k, y0 - 1.2 * k, x0 + larg + 1.2 * k, y1 + 1.2 * k, L_TAB)
        caixa(x0, y0, x0 + larg, y1, L_TAB)
        yt = y1 - 2 * lin_
        h_tit = min(4.2 * k, (larg - 4) / (max(len(titulo), 1) * 0.66))   # títulos compridos (nome da parcela) encolhem
        texto(titulo, x0 + larg / 2, yt + lin_, h_tit, L_TAB, C.MIDDLE_CENTER, largura=larg - 4, estilo="VERTICE_N")
        linha([(x0, yt), (x0 + larg, yt)], L_TAB)
        xx = [x0]
        for _, w in COLS_TAB:
            xx.append(xx[-1] + w * k)
        texto_h = 2.25 * k
        yh = yt - lin_
        for c_, (rot, w) in enumerate(COLS_TAB):
            texto(rot, xx[c_] + w * k / 2, yh + lin_ / 2, texto_h, L_TAB, C.MIDDLE_CENTER, largura=w * k - 1)
        linha([(x0, yh), (x0 + larg, yh)], L_TAB)
        nl = len(linhas_t)
        y_fim = yh - nl * lin_
        for c_ in range(1, len(COLS_TAB)):
            linha([(xx[c_], yt), (xx[c_], y_fim)], L_TAB)
        for i_, l in enumerate(linhas_t):
            yl = yh - (i_ + 0.5) * lin_
            b = l["_para"]
            vals = [l["codigo"], gms_memorial(l["lat"]).replace(",", "."), gms_memorial(l["lon"]).replace(",", "."),
                    f"{l['h']:.2f}", b, azimute_memorial(l["az"]), f"{l['dist']:.2f} m"]
            for c_, v in enumerate(vals):
                w = COLS_TAB[c_][1] * k
                if c_ == 6:
                    texto(v, xx[c_ + 1] - 1.2 * k, yl, texto_h, L_TAB, C.MIDDLE_RIGHT, largura=w - 2)
                else:
                    texto(v, xx[c_] + w / 2, yl, texto_h, L_TAB, C.MIDDLE_CENTER, largura=w - 1.5)
            linha([(x0, yh - (i_ + 1) * lin_), (x0 + larg, yh - (i_ + 1) * lin_)], L_TAB)
        area_txt = f"Área (SGL): {_br(area_m2 / 10000, 4)} ha" if rural else f"Área (SGL): {_br(area_m2, 2)} m²"
        texto(area_txt, x0 + larg / 2, y_fim - 0.5 * lin_, 2.7 * k, L_TAB, C.MIDDLE_CENTER, estilo="VERTICE_N")
        linha([(x0, y_fim - lin_), (x0 + larg, y_fim - lin_)], L_TAB)
        texto(f"Perímetro (Cart.): {_br(perim, 2)} m", x0 + larg / 2, y_fim - 1.5 * lin_, 2.7 * k, L_TAB, C.MIDDLE_CENTER, estilo="VERTICE_N")
        obst.append((x0 - 2 * k, y0 - 2 * k, x0 + larg + 2 * k, y1 + 2 * k))
        return larg

    def quadro_areas(x0, y0, rural=True):
        """Quadro com a área e o perímetro de cada parcela da folha e o total."""
        larg, alt = _medidas_quadro(len(partes_im), k)
        lin_ = 4.3 * k
        y1 = y0 + alt
        caixa(x0 - 1.2 * k, y0 - 1.2 * k, x0 + larg + 1.2 * k, y1 + 1.2 * k, L_TAB)
        caixa(x0, y0, x0 + larg, y1, L_TAB)
        tit_q = "QUADRO DE ÁREAS" + (" – SITUAÇÃO ATUAL × PRETENDIDA" if atual_im else "")
        texto(tit_q, x0 + larg / 2, y1 - lin_, min(4.2 * k, (larg - 4) / (len(tit_q) * 0.8)), L_TAB, C.MIDDLE_CENTER, estilo="VERTICE_N")
        cols = [(x0, 84 * k, "Parcela"), (x0 + 84 * k, 26 * k, "Área (SGL)"), (x0 + 110 * k, 24 * k, "Perímetro")]
        yh = y1 - 2 * lin_
        linha([(x0, yh), (x0 + larg, yh)], L_TAB)
        fmt = (lambda a: f"{_br(a / 10000, 4)} ha") if rural else (lambda a: f"{_br(a, 2)} m²")
        filas = [(pp["nome"], fmt(pp["area"]), f"{_br(pp['perimetro'], 2)} m") for pp in partes_im]
        filas.append(("TOTAL" + (" (situação pretendida)" if atual_im else ""), fmt(sum(pp["area"] for pp in desenho_im)), ""))
        for c_, (xc, w, rot) in enumerate(cols):
            texto(rot, xc + w / 2, yh - lin_ / 2, 2.25 * k, L_TAB, C.MIDDLE_CENTER, largura=w - 1)
            if c_:
                linha([(xc, yh), (xc, y0)], L_TAB)
        for i_, fila in enumerate(filas):
            yl = yh - (i_ + 1.5) * lin_
            linha([(x0, yh - (i_ + 1) * lin_), (x0 + larg, yh - (i_ + 1) * lin_)], L_TAB)
            for c_, (xc, w, _) in enumerate(cols):
                if c_ == 0:
                    texto(fila[0], xc + 1.2 * k, yl, min(2.25 * k, (w - 2.4 * k) / (max(len(fila[0]), 1) * 0.6)), L_TAB, C.MIDDLE_LEFT, largura=w - 2.4 * k,
                          estilo="VERTICE_N" if i_ == len(filas) - 1 else "VERTICE")
                else:
                    texto(fila[c_], xc + w - 1.2 * k, yl, 2.25 * k, L_TAB, C.MIDDLE_RIGHT, largura=w - 2 * k,
                          estilo="VERTICE_N" if i_ == len(filas) - 1 else "VERTICE")
        obst.append((x0 - 2 * k, y0 - 2 * k, x0 + larg + 2 * k, y1 + 2 * k))

    def com_para(linhas_t, todas):
        m_ = len(todas)
        idx = {id(l): i for i, l in enumerate(todas)}
        return [{**l, "_para": todas[(idx[id(l)] + 1) % m_]["codigo"]} for l in linhas_t]

    rural = ((imovel.get("doc") or {}).get("tipo_imovel") or "Rural").lower().startswith("r")
    xt = tx
    for sv in servidoes:
        xt += tabela(xt, ty, "SERVIDÃO DE PASSAGEM" if len(servidoes) == 1 else sv["nome"].upper(), com_para(sv["linhas"], sv["linhas"]),
                     sv["area"], sv["perimetro"], rural) + 3 * k
    if not juntas:
        for i_, pt in enumerate(partes):
            tit = "MEMORIAL DESCRITIVO" + (f" ({i_ + 1}/{len(partes)})" if len(partes) > 1 else "")
            xt += tabela(xt, ty, tit, com_para(pt, ls), p["area"], p["perimetro"], rural) + 3 * k
    else:
        xt = tx
        for w_col, _, itens_col in colunas_t:
            yt_ = ty
            for h_it, it in itens_col:
                if it[0] == "sv":
                    sv = it[1]
                    tabela(xt, yt_, "SERVIDÃO DE PASSAGEM" if len(servidoes) == 1 else sv["nome"].upper(), com_para(sv["linhas"], sv["linhas"]),
                           sv["area"], sv["perimetro"], rural)
                elif it[0] == "parcela":
                    _, pp, lp, q, np_ = it
                    tabela(xt, yt_, pp["nome"].upper() + (f" ({q + 1}/{np_})" if np_ > 1 else ""), com_para(lp, pp["linhas"]),
                           pp["area"], pp["perimetro"], rural)
                else:
                    quadro_areas(xt, yt_, rural)
                yt_ += h_it + 6 * k
            xt += w_col + 3 * k

    # ---------------------------------------------------------------- quadrícula de coordenadas
    passo = _passo_redondo(100 * k * s)
    a0m, a1m = P(area[0], area[1]), P(area[2], area[3])

    def troços(fixo, ini, fim, vertical):
        """Partes da linha (em mm) que não atravessam as tabelas."""
        cortes = sorted(((o[1], o[3]) if vertical else (o[0], o[2])) for o in obst
                        if ((o[0] <= fixo <= o[2]) if vertical else (o[1] <= fixo <= o[3])))
        res, pos = [], ini
        for a, b in cortes:
            if a > pos:
                res.append((pos, min(a, fim)))
            pos = max(pos, b)
        if pos < fim:
            res.append((pos, fim))
        return res

    e = math.ceil(a0m[0] / passo) * passo
    while e < a1m[0]:
        xm = para_papel(e, cy_m)[0]
        for a, b in troços(xm, area[1], area[3], True):
            linha([(xm, a), (xm, b)], L_GRADE)
        if not any(o[0] <= xm <= o[2] and o[1] <= area[1] + 20 * k for o in obst):
            texto(f"E {_br(e, 3 if passo < 1 else 0)} m", xm - 1.2 * k, area[1] + 2 * k, 1.8 * k, L_GRADE, C.BOTTOM_LEFT, rot=90)
        e += passo
    nn = math.ceil(a0m[1] / passo) * passo
    while nn < a1m[1]:
        ym = para_papel(cx_m, nn)[1]
        for a, b in troços(ym, area[0], area[2], False):
            linha([(a, ym), (b, ym)], L_GRADE)
        if not any(o[1] <= ym <= o[3] and o[0] <= area[0] + 30 * k for o in obst):
            texto(f"N {_br(nn, 3 if passo < 1 else 0)} m", area[0] + 2 * k, ym + 1.2 * k, 1.8 * k, L_GRADE, C.BOTTOM_LEFT)
        nn += passo

    # ---------------------------------------------------------------- imóvel (em coordenadas reais)
    sem_lim = camada("SIGEF_LIMITE_SEM_TIPO", 1)
    lados_feitos = set()                                    # divisas comuns a duas parcelas da folha: uma vez só
    for pp in desenho_im:
        ls, n = pp["linhas"], len(pp["linhas"])
        solido([(l["e"], l["n"]) for l in ls], camada("SIGEF_AREA_FUNDO", 9), modelo=True)
        for i, l in enumerate(ls):
            b = ls[(i + 1) % n]
            par_ = tuple(sorted(((round(l["e"], 3), round(l["n"], 3)), (round(b["e"], 3), round(b["n"], 3)))))
            if par_ in lados_feitos:
                continue
            lados_feitos.add(par_)
            cor, tipo, nome = LIMITES.get(l["limite"], (None, None, None))
            lay = camada(f"SIGEF_{l['limite']}_{nome}", 7, tipo) if nome else sem_lim
            msp.add_line((l["e"], l["n"]), (b["e"], b["n"]), dxfattribs={"layer": lay})
    ls, n = p["linhas"], len(p["linhas"])
    # servidões: faixa vermelha, pontos E e o rótulo com linha de chamada
    L_SV, L_SVF, L_SVP = camada("SIGEF_SERVIDAO", 1), camada("SIGEF_SERVIDAO_FUNDO", 1), camada("SIGEF_SERVIDAO_PONTOS", 7)
    r = 1.1 * s
    try:
        h_cod = min(max(float(str(cfg.get("altura_cod") or 1.5).replace(",", ".")), 0.8), 4.0)
    except ValueError:
        h_cod = 1.5
    ALINHA = {"ML": C.MIDDLE_LEFT, "MR": C.MIDDLE_RIGHT, "BC": C.BOTTOM_CENTER, "TC": C.TOP_CENTER}
    caixas_sv = []
    for sv in servidoes:
        anel = [(l["e"], l["n"]) for l in sv["linhas"]]
        solido(anel, L_SVF, modelo=True, cor=1, transp=0.45)
        msp.add_lwpolyline(anel, close=True, dxfattribs={"layer": L_SV})
        rots, _, cx_sv = posicionar_rotulos(anel, [l["codigo"] for l in sv["linhas"]], h_cod * s, r * 0.8)
        caixas_sv += cx_sv
        for (x, y), (tx_, ty_, al, cham), l in zip(anel, rots, sv["linhas"]):
            msp.add_circle((x, y), r * 0.8, dxfattribs={"layer": L_SVP})
            e_ = msp.add_text(l["codigo"], height=h_cod * s, dxfattribs={"layer": L_SVP, "style": "VERTICE"})
            e_.set_placement((tx_, ty_), align=ALINHA[al])
            if cham:
                msp.add_line(cham[0], cham[1], dxfattribs={"layer": L_SVP})
        # rótulo: no meio do lado mais comprido, para o lado do centro do imóvel, sublinhado e com chamada
        m_ = len(anel)
        i_l = max(range(m_), key=lambda i: math.dist(anel[i], anel[(i + 1) % m_]))
        a_, b_ = anel[i_l], anel[(i_l + 1) % m_]
        mx, my = (a_[0] + b_[0]) / 2, (a_[1] + b_[1]) / 2
        dx, dy = b_[0] - a_[0], b_[1] - a_[1]; L_ = math.hypot(dx, dy) or 1
        nx, ny = -dy / L_, dx / L_
        if (cx_m - mx) * nx + (cy_m - my) * ny < 0:
            nx, ny = -nx, -ny
        px, py = mx + nx * 14 * k * s, my + ny * 14 * k * s
        txt = "SERVIDÃO DE PASSAGEM" if len(servidoes) == 1 else sv["nome"].upper()
        larg_t = len(txt) * 2.6 * k * 0.62 * s
        dir_ = 1 if nx >= 0 else -1
        msp.add_line((mx, my), (px, py), dxfattribs={"layer": L_SV})
        msp.add_line((px, py), (px + dir_ * larg_t, py), dxfattribs={"layer": L_SVP})
        e_ = msp.add_text(txt, height=2.6 * k * s, dxfattribs={"layer": L_SVP, "style": "VERTICE"})
        e_.set_placement((px + dir_ * larg_t / 2, py + 0.8 * k * s), align=C.BOTTOM_CENTER)
    # vértices e códigos
    L_VM, L_VP, L_VV, L_COD = camada("SIGEF_VERTICE_M", 7), camada("SIGEF_VERTICE_P", 7), camada("SIGEF_VERTICE_V", 7), camada("SIGEF_CODIGOS", 7)
    L_CHAM = camada("SIGEF_CODIGOS_CHAMADA", 8)
    curto = cfg.get("rotulo") == "curto"
    caixas_cod, vert_feitos, apertados_t = [], set(), 0
    for pp in desenho_im:
        ls, n = pp["linhas"], len(pp["linhas"])
        textos = [(_rotulo_curto(l["codigo"]) if curto else l["codigo"]) or "(sem código)" for l in ls]
        rotulos, apertados, caixas_cod = posicionar_rotulos([(l["e"], l["n"]) for l in ls], textos, h_cod * s, r, ocupadas=caixas_cod)
        apertados_t += apertados
        for i, l in enumerate(ls):
            x, y = l["e"], l["n"]
            if (round(x, 3), round(y, 3)) in vert_feitos:
                continue
            vert_feitos.add((round(x, 3), round(y, 3)))
            if l["tipo"] == "V":
                msp.add_lwpolyline([(x, y + r * 1.2), (x + r * 1.1, y - r * 0.7), (x - r * 1.1, y - r * 0.7)], close=True, dxfattribs={"layer": L_VV})
            else:
                msp.add_circle((x, y), r, dxfattribs={"layer": L_VM if l["tipo"] == "M" else L_VP})
                if l["tipo"] == "M":
                    h = msp.add_hatch(color=256, dxfattribs={"layer": L_VM})
                    h.paths.add_edge_path().add_arc((x, y), r, 0, 360)
            tx_, ty_, al, chamada = rotulos[i]
            e_ = msp.add_text(textos[i], height=h_cod * s, dxfattribs={"layer": L_COD, "style": "VERTICE"})
            e_.set_placement((tx_, ty_), align=ALINHA[al])
            if chamada:
                msp.add_line(chamada[0], chamada[1], dxfattribs={"layer": L_CHAM})
    if apertados_t:
        avisos.append(idioma.t("{n} código(s) de vértice sem sítio livre na planta (sobrepostos): reduza a altura do texto, use o rótulo curto ou uma escala maior.", n=apertados_t))
    # mudança de confrontação: tracejado para fora, na bissetriz
    L_MUD = camada("PLANTA_MUDANCA_CONF", 7, "DASHED")
    # confrontantes: nome, CPF e matrícula, por fora (afastam-se até não taparem códigos)
    L_CONF = camada("SIGEF_CONFRONTANTES", 7)
    todas_caixas = caixas_cod + caixas_sv
    vert_de = [{(round(l["e"], 3), round(l["n"], 3)) for l in q["linhas"]} for q in desenho_im]
    comum = lambda jp, a, b: juntas and any(q != jp and (round(a["e"], 3), round(a["n"], 3)) in cv and (round(b["e"], 3), round(b["n"], 3)) in cv
                                            for q, cv in enumerate(vert_de))   # divisa entre duas parcelas da folha
    for jp, pp in enumerate(desenho_im):
        ls, n = pp["linhas"], len(pp["linhas"])
        mudancas = mudancas_de(ls)
        for i in mudancas:
            a_, v_, b_ = ls[i - 1], ls[i], ls[(i + 1) % n]
            la = math.hypot(v_["e"] - a_["e"], v_["n"] - a_["n"]) or 1; lb = math.hypot(b_["e"] - v_["e"], b_["n"] - v_["n"]) or 1
            nx = -(v_["n"] - a_["n"]) / la - (b_["n"] - v_["n"]) / lb
            ny = (v_["e"] - a_["e"]) / la + (b_["e"] - v_["e"]) / lb
            kk = math.hypot(nx, ny) or 1
            nx, ny = nx / kk, ny / kk
            msp.add_line((v_["e"] + nx * 3 * s, v_["n"] + ny * 3 * s), (v_["e"] + nx * 26 * k * s, v_["n"] + ny * 26 * k * s), dxfattribs={"layer": L_MUD})
        ini = next((i for i in range(n) if chave(ls[i]) != chave(ls[i - 1])), 0)
        i = 0
        while i < n:
            c0 = chave(ls[(ini + i) % n]); j = i
            while j < n and chave(ls[(ini + j) % n]) == c0:
                j += 1
            c = ls[(ini + i) % n]["conf"]
            if c:
                m = (i + j - 1) // 2
                a_, b_ = ls[(ini + m) % n], ls[(ini + m + 1) % n]
                if comum(jp, a_, b_):
                    i = j
                    continue
                par = (j - i) % 2 == 0
                mx, my = (b_["e"], b_["n"]) if par else ((a_["e"] + b_["e"]) / 2, (a_["n"] + b_["n"]) / 2)
                dx, dy = b_["e"] - a_["e"], b_["n"] - a_["n"]; L_ = math.hypot(dx, dy) or 1
                nx, ny = -dy / L_, dx / L_
                linhas_c = [c.get("descritivo") or ""] + ([f"CPF {c['cpf']}"] if c.get("cpf") else []) + ([f"Matrícula {c['matricula']}"] if c.get("matricula") else [])
                at = (MTextEntityAlignment.MIDDLE_LEFT if nx > 0.35 else MTextEntityAlignment.MIDDLE_RIGHT if nx < -0.35
                      else MTextEntityAlignment.BOTTOM_CENTER if ny > 0 else MTextEntityAlignment.TOP_CENTER)
                hc = 2.5 * k * s
                mt = msp.add_mtext("\\P".join(linhas_c), dxfattribs={"layer": L_CONF, "style": "VERTICE", "char_height": hc})
                larg = max(len(t) for t in linhas_c) * hc * 0.6; alt = len(linhas_c) * hc * 1.45
                dist = 12 * k * s
                for _ in range(15):
                    px, py = mx + nx * dist, my + ny * dist
                    bx0 = px if nx > 0.35 else px - larg if nx < -0.35 else px - larg / 2
                    by0 = py - alt / 2 if abs(nx) > 0.35 else py if ny > 0 else py - alt
                    cx0 = (bx0, by0, bx0 + larg, by0 + alt)
                    if not any(not (cx0[2] < o[0] or cx0[0] > o[2] or cx0[3] < o[1] or cx0[1] > o[3]) for o in todas_caixas):
                        break
                    dist += 2 * s
                mt.set_location((px, py), attachment_point=at)
                if juntas:
                    todas_caixas.append(cx0)
            i = j
    ls, n = p["linhas"], len(p["linhas"])
    if juntas:                                              # o nome e a área de cada parcela, por dentro
        L_NOMES = camada("SIGEF_PARCELAS_NOMES", 7)
        for pp in desenho_im:
            xi, yi = _ponto_interior([(l["e"], l["n"]) for l in pp["linhas"]])
            area_t = f"{_br(pp['area'] / 10000, 4)} ha" if rural else f"{_br(pp['area'], 2)} m²"
            mt = msp.add_mtext(pp["nome"] + "\\P" + area_t, dxfattribs={"layer": L_NOMES, "style": "VERTICE", "char_height": 3 * k * s,
                                                                         "width": 55 * k * s})
            mt.set_location((xi, yi), attachment_point=MTextEntityAlignment.MIDDLE_CENTER)

    # ---------------------------------------------------------------- rosa dos ventos, escala gráfica, textos da margem
    L_N = camada("PLANTA_NORTE", 7)
    rx, ry = arr["rosa"]
    _rosa_dos_ventos(linha, solido, texto, rx, ry, 13 * k, L_N)
    # escala gráfica: 5 partes alternadas, em baixo à esquerda
    comp_m = _passo_redondo(90 * k * s)
    comp_mm = comp_m / s
    xb, yb = area[0] + 4 * k, M_BAIXO + 5 * k
    L_ESC = camada("PLANTA_ESCALA", 7)
    for q in range(5):
        x0q, x1q = xb + q * comp_mm / 5, xb + (q + 1) * comp_mm / 5
        caixa(x0q, yb, x1q, yb + 1.4 * k, L_ESC); caixa(x0q, yb + 1.4 * k, x1q, yb + 2.8 * k, L_ESC)
        solido([(x0q, yb + (0 if q % 2 else 1.4 * k)), (x1q, yb + (0 if q % 2 else 1.4 * k)), (x1q, yb + (1.4 * k if q % 2 else 2.8 * k)), (x0q, yb + (1.4 * k if q % 2 else 2.8 * k))], L_ESC)
    for q, v in ((0, 0), (2, comp_m * 2 / 5), (5, comp_m)):
        texto(f"{_br(v, 0 if v >= 10 else 1)}{' m' if q == 5 else ''}", xb + q * comp_mm / 5, yb + 3.6 * k, 1.8 * k, L_ESC, C.BOTTOM_CENTER if q else C.BOTTOM_LEFT)
    W_mm, H_mm = FOLHAS[folha]
    texto(f"{folha} = ( {W_mm} X {H_mm} mm )", xb, M_BAIXO + 1.5 * k, 1.5 * k, L_TXT)
    nota = (cfg.get("nota") or "").strip() or NOTA_TECNICA
    if nota == "-":
        nota = ""
    elif not nota.upper().startswith("NOTA"):
        nota = "NOTA TÉCNICA: " + nota
    if nota:
        texto(nota, (area[0] + area[2]) / 2 + 40 * k, M_BAIXO + 3 * k, 2.2 * k, L_TXT, C.MIDDLE_CENTER, largura=area[2] - area[0] - 140 * k)
    margem = " - ".join(x for x in [emp.get("nome"), *(emp.get("endereco") or "").splitlines()] if x and x.strip())
    if margem:
        texto(margem, M_ESQ - 5, (M_BAIXO + H - M_CIMA) / 2, 2.4 * k, L_TXT, C.MIDDLE_CENTER, rot=90, largura=H - 40)

    # ---------------------------------------------------------------- coluna da direita
    blocos = dict(arr["blocos"])
    y = H - M_CIMA
    pad = 3 * k
    # planta de situação
    hs = blocos["situacao"]
    caixa(xc0, y - hs, xc1, y, L_CAR)
    texto("PLANTA DE SITUAÇÃO", (xc0 + xc1) / 2, y - 5 * k, 3 * k, L_CAR, C.MIDDLE_CENTER, estilo="VERTICE_N")
    bw = larg_col - 8 * k; bh = bw * 2 / 3
    bx0, by0 = xc0 + 4 * k, y - 9 * k - bh
    caixa(bx0, by0, bx0 + bw, by0 + bh, L_CAR)
    mos, para_mm = _mosaicos_situacao([(l["lat"], l["lon"]) for l in ls], (bw, bh), destino.parent / f"{destino.stem}_situacao", "m")
    if mos:
        L_SIT = camada("PLANTA_SITUACAO", 7)
        for arq, xm_, ym_, wm_, hm_ in mos:
            d_ = doc.add_image_def(filename=str(arq), size_in_pixel=(256, 256))
            msp.add_image(d_, insert=P(bx0 + xm_, by0 + ym_), size_in_units=(wm_ * s, hm_ * s), dxfattribs={"layer": L_SIT})
        L_SITI = camada("PLANTA_SITUACAO_IMOVEL", 2)
        for pp in desenho_im:
            linha([(bx0 + a_, by0 + b_) for a_, b_ in (para_mm(l["lat"], l["lon"]) for l in pp["linhas"])], L_SITI, True)
    else:
        texto("Sem imagem (precisa de internet)", bx0 + bw / 2, by0 + bh / 2, 2.2 * k, L_CAR, C.MIDDLE_CENTER)
    y -= hs
    # confrontantes (texto e assinaturas)
    hc_ = blocos["confrontantes"]
    caixa(xc0, y - hc_, xc1, y, L_CAR)
    texto("CONFRONTANTES:", xc0 + pad, y - 3.5 * k, 2 * k, L_CAR)
    paragrafo(TEXTO_CONFRONTANTES, xc0 + pad + 1.5 * k, y - 5.5 * k, 1.7 * k, larg_col - 2 * pad - 2 * k, L_CAR)

    def assinaturas(pessoas, ytopo, duas=True):
        w = (larg_col - 2 * pad) / (2 if duas else 1)
        for q, (nome, sub) in enumerate(pessoas):
            col, lin_q = (q % 2, q // 2) if duas else (0, q)
            xm = xc0 + pad + col * w + w / 2
            yl = ytopo - 12 * k - lin_q * 20 * k
            linha([(xm - w / 2 + 3 * k, yl), (xm + w / 2 - 3 * k, yl)], L_CAR)
            texto(nome, xm, yl - 2.6 * k, 2.1 * k, L_CAR, C.MIDDLE_CENTER, largura=w - 6 * k)
            for z_, t_ in enumerate([x for x in (sub if isinstance(sub, list) else [sub]) if x]):
                texto(t_, xm, yl - 5.6 * k - z_ * 3 * k, 1.9 * k, L_CAR, C.MIDDLE_CENTER, largura=w - 6 * k)
    assinaturas([(c.get("descritivo") or "", [c.get("cpf") and f"CPF {c['cpf']}", c.get("matricula") and f"Matrícula {c['matricula']}"]) for c in confs],
                y - 14 * k)
    y -= hc_ + 2 * k
    # título e folha
    ht = blocos["titulo"]
    caixa(xc0, y - ht, xc1 - 24 * k, y, L_CAR)
    texto("PLANTA TOPOGRÁFICA GEORREFERENCIADA", (xc0 + xc1 - 24 * k) / 2, y - ht / 2, 4.6 * k, L_CAR, C.MIDDLE_CENTER, largura=larg_col - 30 * k, estilo="VERTICE_N")
    caixa(xc1 - 22 * k, y - ht, xc1, y, L_CAR)
    texto("Folha:", xc1 - 21 * k, y - 4 * k, 2 * k, L_CAR)
    texto(cfg.get("folha_txt") or "ÚNICA", xc1 - 11 * k, y - ht + 4 * k, 3.6 * k, L_CAR, C.MIDDLE_CENTER)
    y -= ht + 2 * k
    # localização, origem, data, desenhista, escala, sistema
    hi = blocos["info"]
    caixa(xc0, y - hi, xc1, y, L_CAR)
    municipios = ", ".join(re.sub(r"\s*-\s*([A-Z]{2})$", r" - \1", m_.strip()) for m_ in (imovel.get("municipios") or "").replace("\n", ";").split(";") if m_.strip())
    hoje = date.today()
    fuso, nome_src = _fuso(sigef._epsg(pid))
    sistema = f"SIRGAS 2000 / UTM {abs(fuso)}{'S' if fuso < 0 else 'N'} (MC {(-183 + 6 * abs(fuso))}°)" if fuso else nome_src
    campos_info = [("LOCALIZAÇÃO:", municipios, "ORIGEM:", f"Mat.: {imovel.get('matricula') or ''}"),
                   ("DATA:", f"{hoje:%d/%m/%Y}", "ÁREA (SGL):", f"{_br(p['area'] / 10000, 4)} ha" if rural else f"{_br(p['area'], 2)} m²"),
                   ("DESENHISTA/PROJETISTA:", (cfg.get("desenhista") or prof.get("nome") or "").upper(), "ESCALA:", f"1 / {escala}"),
                   ("SISTEMA DE COORDENADAS:", sistema, "ART:", imovel.get("art") or "")]
    for q, (r1, v1, r2, v2) in enumerate(campos_info):
        yy = y - 3.5 * k - q * 10.5 * k
        texto(r1, xc0 + pad, yy, 1.7 * k, L_CAR); texto(v1, xc0 + pad + 2.5 * k, yy - 4.2 * k, 2.4 * k, L_CAR, largura=larg_col * 0.62)
        texto(r2, xc0 + larg_col * 0.7, yy, 1.7 * k, L_CAR); texto(v2, xc0 + larg_col * 0.7 + 2.5 * k, yy - 4.2 * k, 2.4 * k, L_CAR, largura=larg_col * 0.28)
    y -= hi
    # responsável técnico
    hr = blocos["rt"]
    caixa(xc0, y - hr, xc1, y, L_CAR)
    texto("RESPONSÁVEL TÉCNICO:", xc0 + pad, y - 3.5 * k, 1.7 * k, L_CAR)
    paragrafo(TEXTO_RT, xc0 + pad + 1.5 * k, y - 5.2 * k, 1.6 * k, larg_col - 2 * pad - 2 * k, L_CAR)
    assinaturas([(prof.get("nome") or "Responsável técnico", [prof.get("registro"), (prof.get("titulo") or "").upper()])], y - hr + 26 * k, duas=False)
    y -= hr + 2 * k
    # proprietário(s)
    hd = blocos["dono"]
    caixa(xc0, y - hd, xc1, y, L_CAR)
    texto("PROPRIETÁRIO:" if len(donos) <= 1 else "PROPRIETÁRIOS:", xc0 + pad, y - 3.5 * k, 1.7 * k, L_CAR)
    paragrafo(TEXTO_DONO, xc0 + pad + 1.5 * k, y - 5.2 * k, 1.6 * k, larg_col - 2 * pad - 2 * k, L_CAR)
    assinaturas([(d_, [f"CPF: {imovel.get('cpf')}" if q == 0 and imovel.get("cpf") else ""]) for q, d_ in enumerate(donos)],
                y - 10 * k, duas=len(donos) > 1)
    y -= hd + 2 * k
    # legenda
    hl = blocos["legenda"]
    caixa(xc0, y - hl, xc1, y, L_CAR)
    texto("LEGENDA", (xc0 + xc1) / 2, y - 5 * k, 3.4 * k, L_CAR, C.MIDDLE_CENTER, estilo="VERTICE_N")
    linha([(xc0, y - 9 * k), (xc1, y - 9 * k)], L_CAR)
    cw = (larg_col - 2 * pad) / 4
    for q, (tipo_, val) in enumerate(legenda):
        cx_, cy_ = xc0 + pad + (q % 4) * cw, y - 12 * k - (q // 4) * 26 * k
        caixa(cx_ + 1 * k, cy_ - 22 * k, cx_ + cw - 1 * k, cy_, L_CAR)
        mid = (cx_ + cx_ + cw) / 2
        if tipo_ == "vertice":
            rotulo = NOME_VERTICE[val]
            linha([(cx_ + 4 * k, cy_ - 17 * k), (mid - 1.4 * k, cy_ - 13.5 * k)], L_CAR); linha([(mid + 1.4 * k, cy_ - 13.5 * k), (cx_ + cw - 4 * k, cy_ - 17 * k)], L_CAR)
            if val == "V":
                linha([(mid, cy_ - 11.8 * k), (mid + 1.5 * k, cy_ - 14.4 * k), (mid - 1.5 * k, cy_ - 14.4 * k)], L_CAR, True)
            else:
                msp.add_circle(P(mid, cy_ - 13.3 * k), 1.4 * k * s, dxfattribs={"layer": L_CAR})
                if val == "M":
                    hh = msp.add_hatch(color=256, dxfattribs={"layer": L_CAR})
                    hh.paths.add_edge_path().add_arc(P(mid, cy_ - 13.3 * k), 1.4 * k * s, 0, 360)
        elif tipo_ == "mudanca":
            rotulo = "Mudança de confrontação"
            msp.add_line(P(cx_ + 3 * k, cy_ - 14 * k), P(cx_ + cw - 3 * k, cy_ - 14 * k), dxfattribs={"layer": L_MUD})
        elif tipo_ == "limite":
            _, tipo_l, nome_l = LIMITES[val]
            rotulo = f"{nome_l.replace('_', ' ').capitalize()} ({val})"
            msp.add_line(P(cx_ + 3 * k, cy_ - 14 * k), P(cx_ + cw - 3 * k, cy_ - 14 * k), dxfattribs={"layer": f"SIGEF_{val}_{nome_l}"})
        else:
            rotulo = "Servidão de passagem"
            pts_ = [(cx_ + 3 * k, cy_ - 12.5 * k), (cx_ + cw - 3 * k, cy_ - 12.5 * k), (cx_ + cw - 3 * k, cy_ - 15.5 * k), (cx_ + 3 * k, cy_ - 15.5 * k)]
            solido(pts_, L_SVF, cor=1, transp=0.45); linha(pts_, L_SV, True)
        paragrafo(rotulo, mid, cy_ - 1.5 * k, 1.7 * k, cw - 4 * k, L_CAR, MTextEntityAlignment.TOP_CENTER)
    y -= hl + 2 * k
    # logotipo (no que sobra)
    caixa(xc0, M_BAIXO, xc1, y, L_CAR)
    logo = perfil.arq_logo()
    tam = _tamanho_imagem(logo) if logo and logo.suffix.lower() in (".png", ".jpg", ".jpeg") else None
    livre_h = y - M_BAIXO - 6 * k
    if tam and livre_h > 8:
        copia = destino.with_name("logo" + logo.suffix.lower())
        try:
            shutil.copyfile(logo, copia)
            larg_l = min(larg_col - 16 * k, livre_h * tam[0] / tam[1]); alt_l = larg_l * tam[1] / tam[0]
            d_ = doc.add_image_def(filename=str(copia), size_in_pixel=tam)
            msp.add_image(d_, insert=P((xc0 + xc1) / 2 - larg_l / 2, M_BAIXO + (y - M_BAIXO - alt_l) / 2), size_in_units=(larg_l * s, alt_l * s), dxfattribs={"layer": L_CAR})
        except OSError:
            pass
    elif emp.get("nome") and livre_h > 6:
        texto(emp.get("nome"), (xc0 + xc1) / 2, (y + M_BAIXO) / 2, 4.5 * k, L_CAR, C.MIDDLE_CENTER, largura=larg_col - 10 * k)

    tmp = destino.with_name(destino.stem + "_tmp.dxf")
    doc.saveas(tmp)
    tmp.replace(destino)
    info = {"folha": folha, "escala": escala, "avisos": avisos,
            "_folha": (doc, W, H, para_papel, s)}             # para o layout editável (sigef_planta_pdf.elementos_da_folha)
    if pdf:
        import sigef_planta_pdf

        arq_pdf = destino.with_suffix(".pdf")
        erro = sigef_planta_pdf.gravar_pdf(doc, W, H, para_papel, s, arq_pdf, f"Planta – {imovel.get('denominacao') or p['nome']}",
                                           perfil.logo_data_url())
        if erro:
            avisos.append(idioma.t("PDF da planta de {nome}: {erro} (ficou o DXF).", nome=p['nome'], erro=erro))
        else:
            info["pdf"] = str(arq_pdf)
    return info
