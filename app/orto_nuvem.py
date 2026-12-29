"""orto_nuvem.py — Ortofoto tirada da nuvem, com as linhas a sobressair (Gabinete: Referências → Da nuvem…).

De uma zona da nuvem vista de cima sai, para <saídas do projeto>/plantas/<nome>/:
  - a imagem à escala (cor real, cinzento, relevo ou densidade vertical), em GeoTIFF com .tfw e blocos de 8000 px no máximo; o realce, opcional,
    põe-lhe por cima o sombreado do relevo e um traço escuro nas arestas (lancis, muros, degraus, taludes, telhados);
  - <nome>.dxf: as imagens no sítio e, se pedidas, as linhas com cota (linhas_terreno.py), cada tipo na sua camada;
  - planta.json: a ficha, para o Gabinete a encontrar (Referências → Feitas da nuvem).
Faz-se em segundo plano, por quadrados, com progresso e cancelar. As nuvens só se leem.
"""
from __future__ import annotations

import json
import math
import shutil
import threading
import time
from pathlib import Path

import numpy as np

import horizontal
import idioma
import planta_nuvem
import projeto_dados

BLOCO = planta_nuvem.BLOCO
QUADRADO = 1000                         # píxeis (ou células) de lado lidos de cada vez
PIXEIS = (0.002, 0.50)
PASSOS = (0.02, 0.03, 0.05, 0.10, 0.20)      # os que o automático escolhe
MAX_CELULAS = 20_000_000               # as contas gastam uns 115 bytes por célula: 2,3 GB no máximo
MAX_TOTAL = 600_000_000                 # acima de MAX_CELULAS trabalha-se por ladrilhos; isto dá 1,2 × 1,2 km numa nuvem densa
LADRILHO = 2500                         # células de lado de cada ladrilho (125 m com células de 5 cm)
MAX_PAREDES = 400_000                   # pontos de parede vistos de cada vez pelo detetor
MAX_BLOCOS = 400
MARGEM = 5.0                            # m à volta da zona: as arestas não acabam no bordo da leitura
FUNDOS = ("cor", "cinza", "relevo", "densidade")
FATIA_Z, CHEIO = 0.10, 30               # densidade: fatias de 10 cm com pontos em cada píxel; com 30 (3 m) fica preto
REALCE = {"nao": (0, 0), "suave": (.55, .55), "forte": (1.0, .9)}      # (sombra, traço)
SENSIBILIDADE = {"fortes": 0.50, "normal": 0.35, "detalhe": 0.20}     # mudança de declive (m/m)
REF_TRACO = 0.50                        # a mudança de declive que já dá um traço cheio (um lancil anda perto disto)
TRACO = 0.06                            # m: largura do traço (nunca menos de 1,6 píxeis)
CAMADAS = {"cima": ("NUVEM_ARESTA_CIMA", 1), "baixo": ("NUVEM_ARESTA_BAIXO", 5), "edificios": ("NUVEM_EDIFICIOS", 30), "paredes": ("NUVEM_PAREDES", 6)}
TRAVA = threading.Lock()
TRABALHO: dict = {}


class Cancelado(Exception):
    pass


class Nuvens:
    """Os pontos de uma ou mais nuvens por caixas, sem o ruído (classe 7), com o que é chão marcado."""

    def __init__(self, arquivos):
        self.arquivos, self.solo, self.com_cor, self.div = arquivos, True, False, 1

    def ler(self, cx, resolucao=None):
        """(x, y, z, chão, rgb ou None)"""
        X, Y, Z, G, C = [], [], [], [], []
        for arq in self.arquivos:
            a = horizontal.ler(arq, cx, resolucao)
            if a is None or not len(a):
                continue
            a = a[(a["Classification"] != 7) & (a["X"] >= cx[0]) & (a["X"] < cx[2]) & (a["Y"] > cx[1]) & (a["Y"] <= cx[3])]
            if not len(a):
                continue
            X.append(a["X"]); Y.append(a["Y"]); Z.append(a["Z"]); G.append(a["Classification"] == 2)
            C.append(np.column_stack([a[k] for k in ("Red", "Green", "Blue")]) if "Red" in a.dtype.names else np.zeros((len(a), 3), np.uint16))
        if not X:
            return None
        x, y, z = (np.concatenate(v).astype(np.float64) for v in (X, Y, Z))
        g, c = np.concatenate(G), np.concatenate(C)
        if not self.solo:                                  # sem classes: chão é o que está rente à grelha do mais baixo
            import afinar
            m, q = horizontal.MARGEM, horizontal.CELULA
            T = horizontal.terreno(self.arquivos, cx[0] - m, cx[1] - m, cx[2] + m, cx[3] + m)
            if T is not None:
                g = np.abs(z - afinar.interpolar(T["P"], x, y, q, T["x0"], T["y0"], T["W"], T["H"])) < 0.15
        return x, y, z, g, c

    def medir(self, cx):
        """Espreita a zona em até 9 janelas de 4 m: distância entre pontos, se há chão classificado e se há cor."""
        tudo, chao, cheias, cheias_g, maior = 0, 0, 0, 0, 0
        for fy in (.5, .17, .83):
            for fx in (.5, .17, .83):
                x, y = cx[0] + fx * (cx[2] - cx[0]), cx[1] + fy * (cx[3] - cx[1])
                r = self.ler((x - 2, y - 2, x + 2, y + 2))
                if r is None:
                    continue
                k = lambda m: len(np.unique(np.floor(r[0][m] * 2).astype(np.int64) * 10_000_000 + np.floor(r[1][m] * 2).astype(np.int64))) / 4
                g = r[3]
                tudo, cheias = tudo + len(g), cheias + k(np.ones(len(g), bool))
                chao, cheias_g, maior = chao + int(g.sum()), cheias_g + k(g), max(maior, int(r[4].max()))
        if not tudo:                                       # janelas azaradas: a zona inteira, muito aligeirada
            r = self.ler(tuple(cx), max(cx[2] - cx[0], cx[3] - cx[1]) / 200)
            if r is None:
                raise ValueError(idioma.t("Não há pontos da nuvem nesta zona."))
            self.com_cor, self.div, self.solo = r[4].max() > 0, 256 if r[4].max() > 255 else 1, bool(r[3].any())
            return 0.10, 0.10
        self.com_cor, self.div, self.solo = maior > 0, 256 if maior > 255 else 1, chao >= 50
        d = math.sqrt(cheias / tudo)
        return d, math.sqrt(cheias_g / chao) if self.solo else d


def _quadrados(W, H, lado=QUADRADO):
    return [(i, j, min(lado, W - i), min(lado, H - j)) for j in range(0, H, lado) for i in range(0, W, lado)]


def grelhas(fonte, x0, y1, W, H, cel, passo):
    """(T, G): em cada célula, a cota mais alta e a mediana do chão (NaN onde não há pontos)."""
    T, G = np.full((H, W), np.nan, np.float32), np.full((H, W), np.nan, np.float32)
    q = _quadrados(W, H)
    for n, (i, j, w, h) in enumerate(q):
        passo(n / len(q))
        a, b = x0 + i * cel, y1 - j * cel
        r = fonte.ler((a, b - h * cel, a + w * cel, b), cel / 2)
        if r is None:
            continue
        x, y, z, g, _ = r
        k = np.clip(((b - y) / cel).astype(np.int64), 0, h - 1) * w + np.clip(((x - a) / cel).astype(np.int64), 0, w - 1)
        t = np.full(w * h, -np.inf)
        np.maximum.at(t, k, z)
        T[j:j + h, i:i + w] = np.where(np.isfinite(t), t, np.nan).reshape(h, w)
        if g.any():
            kg, zg = k[g], z[g]
            o = np.lexsort((zg, kg))
            kg, zg = kg[o], zg[o]
            u, s, c = np.unique(kg, return_index=True, return_counts=True)
            m = np.full(w * h, np.nan)
            m[u] = zg[s + c // 2]
            G[j:j + h, i:i + w] = m.reshape(h, w)
    return T, G


def _foto(fonte, a, b, w, h, px, folga, so_chao, cinza):
    """(3, h, w) em float e a máscara do que tem imagem: a cor do ponto mais alto, com as falhas pequenas tapadas."""
    from scipy import ndimage as ndi

    f = folga
    W, H, a, b = w + 2 * f, h + 2 * f, a - f * px, b + f * px
    r = fonte.ler((a, b - H * px, a + W * px, b), px)
    if r is not None and so_chao:
        r = tuple(v[r[3]] for v in r)
    if r is None or not len(r[0]):
        return None
    x, y, z, _, c = r
    k = np.clip(((b - y) / px).astype(np.int64), 0, H - 1) * W + np.clip(((x - a) / px).astype(np.int64), 0, W - 1)
    t = np.full(W * H, -np.inf)
    np.maximum.at(t, k, z)
    m = z >= t[k] - 0.05                                    # a média dos que estão à superfície tira o grão
    n = np.bincount(k[m], minlength=W * H)
    im = np.stack([np.bincount(k[m], c[m, q] / fonte.div, minlength=W * H) / np.maximum(n, 1) for q in range(3)]).reshape(3, H, W)
    falta = (n == 0).reshape(H, W)
    if falta.any():
        d, i = ndi.distance_transform_edt(falta, return_indices=True)
        novo = falta & (d <= f)
        im = im[:, i[0], i[1]]
        for q in range(3):
            im[q][novo] = ndi.uniform_filter(im[q], 3)[novo]
        falta &= ~novo
    if cinza:
        im[:] = .299 * im[0] + .587 * im[1] + .114 * im[2]
    s = slice(f, f + h), slice(f, f + w)
    return im[(slice(None), *s)], ~falta[s]


def _densidade(fonte, a, b, w, h, px):
    """(3, h, w) e a máscara: quanto mais altura com pontos há em cada píxel, mais escuro. Contam-se as fatias de 10 cm
    com pontos, e não os pontos, para uma parede não escurecer só por estar mais perto do scanner."""
    r = fonte.ler((a, b - h * px, a + w * px, b), px)
    if r is None:
        return None
    x, y, z = r[:3]
    k = np.clip(((b - y) / px).astype(np.int64), 0, h - 1) * w + np.clip(((x - a) / px).astype(np.int64), 0, w - 1)
    f = np.floor(z / FATIA_Z).astype(np.int64)
    f0 = int(f.min())
    m = int(f.max()) - f0 + 1
    n = np.bincount(np.unique(k * m + f - f0) // m, minlength=w * h).reshape(h, w)
    tom = 255 * (1 - np.clip(np.log1p(n) / math.log1p(CHEIO), 0, 1) ** 1.2)      # o chão e os telhados ficam claros
    return np.repeat(tom[None], 3, 0), n > 0


def _pontos_paredes(fonte, cx, dentro, cel, altura, passo):
    """Os pontos (x, y) do que sobe a pique: células com pontos em muitas fatias de altura e, dentro delas, só o eixo mais
    denso (uma parede com ruído, ou medida duas vezes, ocupa vários centímetros). Um ponto por quinto de célula."""
    from scipy import ndimage as ndi

    n, fino, minimo = QUADRADO // 2, cel / 5, max(4, int(round(.6 * altura / FATIA_Z)))
    lado, W, X, Y = n * cel, n + 4, [], []                  # 2 células de folga à volta: o eixo não muda nas juntas
    nx, ny = max(1, math.ceil((cx[2] - cx[0]) / lado)), max(1, math.ceil((cx[3] - cx[1]) / lado))
    for q in range(nx * ny):
        passo(q / (nx * ny))
        a, b = cx[0] + (q % nx) * lado - 2 * cel, cx[1] + (q // nx) * lado - 2 * cel
        r = fonte.ler((a, b, a + W * cel, b + W * cel), fino)
        if r is None:
            continue
        x, y, z = r[:3]
        i, j = (np.clip((v / fino).astype(np.int64), 0, 5 * W - 1) for v in (x - a, y - b))
        k, kf = (j // 5) * W + i // 5, j * 5 * W + i
        f = np.floor(z / FATIA_Z).astype(np.int64)
        f -= f.min()
        m = int(f.max()) + 1
        fatias = lambda k, tam: np.bincount(np.unique(k * m + f) // m, minlength=tam)
        lo, hi = np.full(W * W, np.inf), np.full(W * W, -np.inf)
        np.minimum.at(lo, k, z)
        np.maximum.at(hi, k, z)
        alto = (fatias(k, W * W) >= minimo) & (hi - lo >= altura)
        if not alto.any():
            continue
        D = ndi.gaussian_filter(fatias(kf, 25 * W * W).reshape(5 * W, 5 * W).astype(np.float32), 1.5)
        eixo = (D >= .75 * ndi.maximum_filter(D, 7)).ravel()
        s = alto[k] & eixo[kf] & (i >= 10) & (i < 5 * W - 10) & (j >= 10) & (j < 5 * W - 10)
        if not s.any():
            continue
        _, kf = np.unique(kf[s], return_inverse=True)
        c = np.bincount(kf)
        X.append(np.bincount(kf, x[s]) / c)
        Y.append(np.bincount(kf, y[s]) / c)
    if not X:
        return np.zeros(0), np.zeros(0)
    x, y = np.concatenate(X), np.concatenate(Y)
    m = dentro(x, y)
    return x[m], y[m]


def _paredes(fonte, cx, dentro, esp, altura, cota, passo):
    """As paredes em linhas (o detetor das plantas de edifícios), com a cota do chão ao pé."""
    import linhas_terreno as lt
    import paredes_nuvem

    cel = min(max(1.5 * esp, .05), .25)
    x, y = _pontos_paredes(fonte, cx, dentro, cel, altura, passo)
    k = 1.6 * cel / .05                                     # o detetor está afinado para pontos a 1 cm: muda-se a escala
    saida, pecas = [], []

    def ver(caixa, inteira):
        a, b, c, d = caixa
        m = (x >= a - 3) & (x < c + 3) & (y >= b - 3) & (y < d + 3)         # 3 m de folga à volta de cada parte
        if m.sum() > MAX_PAREDES and max(c - a, d - b) > 10:
            u, v = (a + c) / 2, (b + d) / 2
            for q in ((a, b, u, v), (u, b, c, v), (a, v, u, d), (u, v, c, d)):
                ver(q, False)
            return
        passo(1)
        if not m.any():
            return
        r = paredes_nuvem.detetar((x[m] - a) / k, (y[m] - b) / k, tol=.03, vao=max(.3, .5 / k), minimo=max(.6 / k, .4))
        for l in r["linhas"]:
            p, q = np.array(l["pts"], float) * k + [a, b], l.get("arco")
            if q:
                o = [q["c"][0] * k + a, q["c"][1] * k + b]
                if inteira or (a <= o[0] < c and b <= o[1] < d):            # um arco é de quem lhe tem o centro
                    z = float(cota(np.array([o[0]]), np.array([o[1]]))[0])
                    saida.append(("paredes", p, bool(l["fechada"]), {**q, "c": [*o, z], "r": q["r"] * k}))
            elif inteira:
                saida.append(("paredes", p, bool(l["fechada"]), None))
            else:
                pecas.extend(("paredes", *q) for q in lt.cortar_caixa(p, bool(l["fechada"]), caixa))
    ver(tuple(cx), True)
    com_z = lambda p: np.column_stack([p, np.zeros(len(p))]) if p.shape[1] == 2 else p
    for tipo, p, fecha in lt.coser([(t, com_z(p), f, c0, c1) for t, p, f, c0, c1 in pecas], .15):
        if fecha or np.hypot(*np.diff(p[:, :2], axis=0).T).sum() >= .5:
            saida.append((tipo, p[:, :2], fecha, None))
    return [{"tipo": tipo, "fechada": fecha, **({"arco": arco} if arco else {}),
             "pts": [tuple(round(float(v), 3) for v in q) for q in np.column_stack([p, cota(p[:, 0], p[:, 1])])]} for tipo, p, fecha, arco in saida]


def _dentro(zona):
    """x, y (m) → quem está dentro do polígono."""
    P = np.asarray(zona, float)

    def f(x, y):
        d = np.zeros(np.shape(x), bool)
        for (xa, ya), (xb, yb) in zip(P, np.roll(P, 1, axis=0)):
            if ya != yb:
                d ^= ((ya > y) != (yb > y)) & (x < (xb - xa) * (y - ya) / (yb - ya) + xa)
        return d
    return f


def _reduzidas(tif):
    """As versões reduzidas (.ovr ao lado), para o Gabinete mostrar depressa uma imagem grande a qualquer escala."""
    from osgeo import gdal

    ds = gdal.Open(str(tif))                                # só de leitura: não mexe no .tif, que vai para o CAD
    with gdal.config_options({"COMPRESS_OVERVIEW": "LZW"}):
        ds.BuildOverviews("AVERAGE", [2, 4, 8, 16])
    ds = None


def _dxf(destino, imagens, linhas, px):
    import ezdxf

    doc = ezdxf.new("R2010", setup=True)
    doc.units = ezdxf.units.M
    doc.layers.add("NUVEM_IMAGEM", color=8)
    msp = doc.modelspace()
    for nome, w, h, x0, y1 in imagens:                      # primeiro as imagens: ficam por baixo
        d = doc.add_image_def(filename=nome, size_in_pixel=(w, h))
        msp.add_image(d, insert=(x0, y1 - h * px), size_in_units=(w * px, h * px), dxfattribs={"layer": "NUVEM_IMAGEM"})
    for tipo in {l["tipo"] for l in linhas}:
        doc.layers.add(CAMADAS[tipo][0], color=CAMADAS[tipo][1])
    for l in linhas:
        at, a = {"layer": CAMADAS[l["tipo"]][0]}, l.get("arco")
        if a and a["inteiro"]:
            msp.add_circle(a["c"], a["r"], dxfattribs=at)
        elif a:
            msp.add_arc(a["c"], a["r"], a["a0"], a["a1"], dxfattribs=at)
        else:
            msp.add_polyline3d(l["pts"], close=l["fechada"], dxfattribs=at)
    x = [i[3] for i in imagens] + [i[3] + i[1] * px for i in imagens]
    y = [i[4] for i in imagens] + [i[4] - i[2] * px for i in imagens]
    doc.set_modelspace_vport(height=(max(y) - min(y)) * 1.05, center=((min(x) + max(x)) / 2, (min(y) + max(y)) / 2))
    doc.saveas(destino)


def _linhas(p, T, G, x0, y1, cel, sigma, dentro, parar):
    """As linhas em coordenadas do projeto: [{tipo, pts [(x, y, z)], fechada}]."""
    from scipy import ndimage as ndi
    import linhas_terreno as lt

    mx, my = lambda c: x0 + (c + .5) * cel, lambda l: y1 - (l + .5) * cel
    den = lambda c, l: dentro(mx(c), my(l))
    saida = []
    if p["edificios"]:
        F = lt.tapar(G)
        for q, fechada in lt.edificios(T, G, cel, den):
            z = ndi.map_coordinates(F, [q[:, 1], q[:, 0]], order=1, mode="nearest")      # com a cota do chão ao pé
            saida.append({"tipo": "edificios", "pts": np.column_stack([mx(q[:, 0]), my(q[:, 1]), z]), "fechada": fechada})
        parar()
    if p["arestas"]:
        for q, sn in lt.arestas(G, cel, sigma, SENSIBILIDADE[p["sensibilidade"]], p["minimo"], den, parar=parar):
            saida.append({"tipo": "cima" if sn < 0 else "baixo", "pts": np.column_stack([mx(q[:, 0]), my(q[:, 1]), q[:, 2]]), "fechada": False})
    for l in saida:
        l["pts"] = [tuple(round(float(v), 3) for v in q) for q in l["pts"]]
    return saida


def _realcar(D, cel, sigma, x0, y1, caixa=None, parar=None):
    """(sombra em 0–255, traços em metros [(pontos, força)]), os traços cortados pela caixa."""
    import linhas_terreno as lt

    S, L = lt.realce(D, cel, sigma, REF_TRACO, parar)
    saida = []
    for q, v in L:
        q = np.column_stack([x0 + (q[:, 0] + .5) * cel, y1 - (q[:, 1] + .5) * cel])
        saida += [(c[0], v) for c in lt.cortar_caixa(q, False, caixa)] if caixa else [(q, v)]
    return np.round(S * 255).astype(np.uint8), saida


def _terreno(fonte, p, x0, y1, w, h, cel, sigma, dentro, com_sombra, passo):
    """O que se tira do terreno: (T, G, célula deles, linhas, sombra ou None, traços). Numa zona grande vai por ladrilhos com
    folga: as arestas cosem-se nas juntas, e T e G saem aligeirados (chegam para os edifícios e para as cotas)."""
    import linhas_terreno as lt

    superficie = lambda T, G: lt.tapar(G if p["so_chao"] and not np.isnan(G).all() else np.where(np.isnan(T), G, T))
    if w * h <= MAX_CELULAS:
        T, G = grelhas(fonte, x0, y1, w, h, cel, lambda f: passo(.6 * f))
        S, L, linhas = None, [], []
        if not np.isnan(G).all():
            linhas = _linhas(p, T, G, x0, y1, cel, sigma, dentro, lambda: passo(.7))
        if com_sombra and not np.isnan(T).all():
            S, L = _realcar(superficie(T, G), cel, sigma, x0, y1, None, lambda: passo(.9))
        return T, G, cel, linhas, S, L
    k = math.ceil(math.sqrt(w * h / (MAX_CELULAS / 2)))
    lado, m = max(LADRILHO // k, 1) * k, math.ceil(MARGEM / cel)
    Tk, Gk = (np.full((math.ceil(h / k), math.ceil(w / k)), np.nan, np.float32) for _ in "TG")
    S, L, pecas = np.full((h, w), 128, np.uint8) if com_sombra else None, [], []
    curto = min(p["minimo"], 3.0)                           # o comprimento mínimo só se vê depois de cosidas

    def aligeirar(A):
        H, W = (math.ceil(v / k) * k for v in A.shape)
        B = np.pad(A, ((0, H - A.shape[0]), (0, W - A.shape[1])), constant_values=np.nan).reshape(H // k, k, W // k, k)
        n = (~np.isnan(B)).sum((1, 3))
        return np.where(n > 0, np.nansum(B, axis=(1, 3), dtype=np.float64) / np.maximum(n, 1), np.nan)
    q = _quadrados(w, h, lado)
    for n, (i, j, wc, hc) in enumerate(q):
        i0, j0 = max(i - m, 0), max(j - m, 0)
        i1, j1 = min(i + wc + m, w), min(j + hc + m, h)
        a, b = x0 + i0 * cel, y1 - j0 * cel
        aqui = lambda f: passo((n + f) / len(q))
        T, G = grelhas(fonte, a, b, i1 - i0, j1 - j0, cel, lambda f: aqui(.6 * f))
        if np.isnan(T).all():
            continue
        dele = np.s_[j - j0:j - j0 + hc, i - i0:i - i0 + wc]
        em_k = np.s_[j // k:j // k + math.ceil(hc / k), i // k:i // k + math.ceil(wc / k)]
        Tk[em_k], Gk[em_k] = aligeirar(T[dele]), aligeirar(G[dele])
        caixa = (x0 + i * cel, y1 - (j + hc) * cel, x0 + (i + wc) * cel, y1 - j * cel)
        if p["arestas"] and not np.isnan(G).all():
            for l in _linhas({**p, "edificios": False, "minimo": curto}, T, G, a, b, cel, sigma, dentro, lambda: aqui(.7)):
                pecas += [(l["tipo"], *c) for c in lt.cortar_caixa(np.array(l["pts"], float), False, caixa)]
        if com_sombra:
            s, tr = _realcar(superficie(T, G), cel, sigma, a, b, caixa, lambda: aqui(.9))
            S[j:j + hc, i:i + wc] = s[dele]
            L += tr
    linhas = []
    for tipo, pts, fecha in lt.coser(pecas, 3 * cel + .1):
        if np.hypot(*np.diff(pts[:, :2], axis=0).T).sum() >= p["minimo"]:
            linhas.append({"tipo": tipo, "pts": [tuple(round(float(v), 3) for v in q) for q in pts], "fechada": fecha})
    if p["edificios"] and not np.isnan(Gk).all():
        linhas += _linhas({**p, "arestas": False}, Tk, Gk, x0, y1, cel * k, sigma, dentro, lambda: passo(1))
    return Tk, Gk, cel * k, linhas, S, L


def _correr(t, p):
    from scipy import ndimage as ndi
    import linhas_terreno as lt

    pasta = None

    def fase(a, b):
        def passo(f):
            t["progresso"] = round(a + (b - a) * f)
            if t.get("cancelar"):
                raise Cancelado
        return passo
    try:
        t0 = time.perf_counter()
        fonte, dentro = Nuvens(p["arquivos"]), _dentro(p["zona"])
        P = np.asarray(p["zona"], float)
        cx = [*P.min(0), *P.max(0)]
        esp, esp_g = fonte.medir(cx)
        px = p["pixel"] or next((v for v in PASSOS if v >= esp * .9), PASSOS[-1])
        avisos, fundo = [], p["fundo"]
        if px < esp * .6:                                   # mais fino do que a nuvem: a imagem cresce e o detalhe não
            avisos.append(idioma.t("A nuvem tem aqui um ponto a cada {d} cm, em média: um píxel tão fino não traz mais detalhe.", d=idioma.num(esp * 100, 1)))
        if fundo in ("cor", "cinza") and not fonte.com_cor:
            fundo = "relevo"
            avisos.append(idioma.t("A nuvem não tem cor: a imagem saiu em relevo."))
        if not fonte.solo:
            avisos.append(idioma.t("A nuvem não tem o chão classificado: as linhas saem pior e os edifícios podem não sair. Convém classificá-la primeiro."))
        X0, Y1 = math.floor(cx[0] / px) * px, math.ceil(cx[3] / px) * px
        W, H = max(1, math.ceil((cx[2] - X0) / px - 1e-6)), max(1, math.ceil((Y1 - cx[1]) / px - 1e-6))
        nx, ny = math.ceil(W / BLOCO), math.ceil(H / BLOCO)
        if nx * ny > MAX_BLOCOS:
            raise ValueError(idioma.t("A imagem ficava grande demais. Escolha um píxel maior ou uma zona mais pequena."))
        sombra_k, traco_k = REALCE[p["realce"]]
        if fundo == "relevo":
            sombra_k = max(sombra_k, .55)
        if fundo == "densidade":                            # o realce é do que se vê de cima: tapava o que está por baixo
            sombra_k = traco_k = 0
        com_linhas, linhas, S, L = p["arestas"] or p["edificios"] or p["paredes"], [], None, None
        if com_linhas or sombra_k:
            cel = min(max(1.5 * esp_g, 0.05), 0.25)
            sigma = max(0.10, 2.2 * cel)
            x0, y1 = cx[0] - MARGEM, cx[3] + MARGEM
            w, h = math.ceil((cx[2] + MARGEM - x0) / cel), math.ceil((y1 - cx[1] + MARGEM) / cel)
            if w * h > MAX_TOTAL:
                lado = int(math.sqrt(MAX_TOTAL) * cel - 2 * MARGEM)
                raise ValueError(idioma.t("A zona é grande demais para o realce e as linhas desta nuvem: escolha até cerca de {n} × {n} m, ou desligue-os.", n=lado))
            T, G, cel_t, linhas, S, L = _terreno(fonte, p, x0, y1, w, h, cel, sigma, dentro, sombra_k > 0, fase(0, 50 if p["paredes"] else 60))
            if np.isnan(T).all():
                raise ValueError(idioma.t("Não há pontos da nuvem nesta zona."))
            if p["paredes"]:
                import paredes_nuvem
                F = lt.tapar(G) if not np.isnan(G).all() else lt.tapar(T)
                cota = lambda x, y: ndi.map_coordinates(F, [(y1 - y) / cel_t - .5, (x - x0) / cel_t - .5], order=1, mode="nearest")
                try:
                    linhas += _paredes(fonte, cx, dentro, esp, p["altura"], cota, fase(50, 60))
                except paredes_nuvem.MuitosPontos:
                    avisos.append(idioma.t("A zona tem paredes a mais para as desenhar: escolha uma zona mais pequena. O resto ficou feito."))
            T = G = None
            if L:                                           # a caixa de cada traço, para pintar só os que lá passam
                Lb = np.array([[*q.min(0), *q.max(0)] for q, _ in L])
        # a imagem
        passo = fase(60 if S is not None or com_linhas else 0, 100)
        raiz = planta_nuvem._pasta_plantas(p["projeto"])
        raiz.mkdir(parents=True, exist_ok=True)
        if shutil.disk_usage(raiz).free < 3 * W * H + 2e9:                  # no pior caso (sem comprimir nada), e 2 GB de folga
            raise ValueError(idioma.t("Não há espaço no disco para esta imagem: são precisos até {n} GB livres.", n=math.ceil((3 * W * H + 2e9) / 1e9)))
        base = planta_nuvem._nome_limpo(p["nome"]) or "ortofoto_nuvem"
        nome, k = base, 2
        while (raiz / nome).exists():                       # nunca por cima de uma que já existe
            nome, k = f"{base}_{k}", k + 1
        (raiz / nome).mkdir()
        pasta = raiz / nome
        folga = min(max(2, math.ceil(3 * esp / px)), 40)
        imagens, feitos, total = [], 0, len(_quadrados(W, H))
        for bj in range(ny):
            for bi in range(nx):
                w_, h_ = min(BLOCO, W - bi * BLOCO), min(BLOCO, H - bj * BLOCO)
                bx, by = X0 + bi * BLOCO * px, Y1 - bj * BLOCO * px
                im, algum = np.full((3, h_, w_), 255, np.uint8), False
                for i, j, w, h in _quadrados(w_, h_):
                    passo(min(feitos / total, 1))
                    feitos += 1
                    a, b = bx + i * px, by - j * px
                    r = _densidade(fonte, a, b, w, h, px) if fundo == "densidade" else _foto(fonte, a, b, w, h, px, folga, p["so_chao"], fundo == "cinza")
                    if r is None:
                        continue
                    f, ha = r
                    xs, ys = a + (np.arange(w) + .5) * px, b - (np.arange(h) + .5) * px
                    if len(P) != 4 or not p["retangulo"]:
                        ha = ha & dentro(*np.meshgrid(xs, ys))
                    if not ha.any():
                        continue
                    if fundo == "relevo":
                        f[:] = 235
                    if S is not None:
                        l, c = (y1 - ys) / cel - .5, (xs - x0) / cel - .5
                        l0, c0 = max(int(l[0]) - 1, 0), max(int(c[0]) - 1, 0)
                        s = ndi.map_coordinates(S[l0:int(l[-1]) + 3, c0:int(c[-1]) + 3], np.meshgrid(l - l0, c - c0, indexing="ij"), output=np.float32, order=1, mode="nearest") / 255
                        f = f * (1 + 1.1 * sombra_k * (s - .5))
                        if traco_k and L:
                            perto = np.flatnonzero((Lb[:, 0] < a + w * px + 1) & (Lb[:, 2] > a - 1) & (Lb[:, 1] < b + 1) & (Lb[:, 3] > b - h * px - 1))
                            q = [(np.column_stack([(v[:, 0] - a) / px - .5, (b - v[:, 1]) / px - .5]), k) for v, k in (L[n] for n in perto)]
                            f = f * (1 - traco_k * lt.pintar(q, w, h, max(1.6, TRACO / px)))
                    im[:, j:j + h, i:i + w] = np.where(ha, np.clip(np.round(f), 0, 254), 255).astype(np.uint8)
                    algum = True
                if algum:
                    fich = f"{nome}.tif" if nx * ny == 1 else f"{nome}_{bj + 1}_{bi + 1}.tif"
                    planta_nuvem._gravar_tif(pasta / fich, im, bx, by, px, p["epsg"])
                    if W * H > 5e7:
                        _reduzidas(pasta / fich)
                    imagens.append((fich, w_, h_, bx, by))
        if not imagens:
            raise ValueError(idioma.t("Não há pontos da nuvem nesta zona."))
        imagem = imagens[0][0]
        if len(imagens) > 1:
            from osgeo import gdal
            imagem = f"{nome}.vrt"
            vrt = gdal.BuildVRT(str(pasta / imagem), [str(pasta / i[0]) for i in imagens], VRTNodata=255, srcNodata=255)
            vrt.FlushCache()
            vrt = None
        _dxf(pasta / f"{nome}.dxf", imagens, linhas, px)
        n = {k: sum(l["tipo"] == k for l in linhas) for k in CAMADAS}
        ficha = {"tipo": "terreno", "nome": nome, "imagem": imagem, "imagens": len(imagens), "dxf": f"{nome}.dxf", "pixel": px, "cor": fundo,
                 "realce": "nao" if fundo == "densidade" else p["realce"], "largura": W, "altura": H, "nuvens": [a.name for a in p["arquivos"]], "linhas": n, "paredes": len(linhas),
                 "criada": time.strftime("%Y-%m-%dT%H:%M")}
        (pasta / "planta.json").write_text(json.dumps(ficha, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"Ortofoto da nuvem {nome}: {W}×{H} px, {len(imagens)} imagem(ns), {len(linhas)} linhas, {time.perf_counter() - t0:.1f} s", flush=True)
        t.update(ficha, progresso=100, caminho=str(pasta / imagem), pasta=str(pasta), aviso=" ".join(avisos), estado="feito")
        return
    except Cancelado:
        t.update(estado="cancelado")
    except ValueError as e:
        t.update(estado="erro", erro=str(e))
    except Exception as e:  # noqa: BLE001
        t.update(estado="erro", erro=idioma.t("Não foi possível gerar a ortofoto: {erro}", erro=e))
    if pasta:                                               # só a pasta criada agora, que ficou a meio
        shutil.rmtree(pasta, ignore_errors=True)


def _arquivos(nuvens):
    saida = []
    for n in nuvens or []:
        n = Path(str(n)).name
        f = projeto_dados.resolver_dado(n) if n.endswith(".copc.laz") else None
        if f and Path(f).is_file():
            saida.append(Path(f))
    return saida


def gerar(pedido) -> tuple[int, dict]:
    """{projeto, nome?, nuvens, zona [[x, y], …], pixel (0: automático), fundo, realce, so_chao, arestas, edificios, paredes, sensibilidade, minimo, altura}"""
    global TRABALHO
    pid = str(pedido.get("projeto") or "")
    if not pid or not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto ou nuvem não encontrado.")}
    arquivos = _arquivos(pedido.get("nuvens"))
    if not arquivos:
        return 400, {"erro": idioma.t("Escolha pelo menos uma nuvem.")}
    try:
        zona = [[float(v) for v in q[:2]] for q in pedido["zona"]]
        px, minimo, altura = (float(pedido.get(k) or v) for k, v in (("pixel", 0), ("minimo", 2), ("altura", 1.5)))
        if len(zona) < 3 or not all(math.isfinite(v) for q in zona for v in q) or not math.isfinite(px + minimo + altura):
            raise ValueError
    except (KeyError, TypeError, ValueError):
        return 400, {"erro": idioma.t("Pedido inválido.")}
    Z = np.array(zona)
    lx, ly = np.ptp(Z, axis=0)
    if min(lx, ly) < 1:
        return 400, {"erro": idioma.t("A zona é pequena demais.")}
    escolha = lambda k, opcoes, omissao: pedido.get(k) if pedido.get(k) in opcoes else omissao
    ret = len(zona) == 4 and all(min(abs(a[0] - b[0]), abs(a[1] - b[1])) < 1e-6 for a, b in zip(zona, zona[1:] + zona[:1]))
    p = {"projeto": pid, "nome": pedido.get("nome"), "arquivos": arquivos, "zona": zona, "retangulo": ret,
         "pixel": min(max(px, PIXEIS[0]), PIXEIS[1]) if px > 0 else 0, "fundo": escolha("fundo", FUNDOS, "cor"),
         "realce": escolha("realce", REALCE, "suave"), "so_chao": bool(pedido.get("so_chao")), "arestas": bool(pedido.get("arestas")),
         "edificios": bool(pedido.get("edificios")), "paredes": bool(pedido.get("paredes")), "altura": min(max(altura, .5), 10), "sensibilidade": escolha("sensibilidade", SENSIBILIDADE, "normal"),
         "minimo": min(max(minimo, .5), 50), "epsg": planta_nuvem._epsg(pid)}
    with TRAVA:
        if TRABALHO.get("estado") == "a_gerar":
            return 409, {"erro": idioma.t("Já há uma ortofoto a ser gerada. Espere que acabe.")}
        TRABALHO = t = {"id": time.time_ns() // 1000, "estado": "a_gerar", "progresso": 0, "de": pid}
    threading.Thread(target=_correr, args=(t, p), daemon=True).start()
    return 200, {"ok": True, "id": t["id"]}


def estado(pedido) -> tuple[int, dict]:
    return 200, dict(TRABALHO) if TRABALHO.get("de") == str(pedido.get("projeto") or "") else {}


def cancelar(pedido) -> tuple[int, dict]:
    if TRABALHO.get("de") == str(pedido.get("projeto") or ""):
        TRABALHO["cancelar"] = True
    return 200, {"ok": True}


def tratar(caminho: str, pedido: dict) -> tuple[int, dict]:
    f = {"gerar": gerar, "estado": estado, "cancelar": cancelar}.get(caminho.rsplit("/", 1)[-1])
    return f(pedido) if f and isinstance(pedido, dict) else (404, {"erro": idioma.t("Pedido inválido.")})
