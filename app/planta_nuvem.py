"""planta_nuvem.py — Planta para o CAD a partir do corte horizontal da nuvem (janela Corte horizontal → Planta para o CAD).

De uma fatia da nuvem saem, para <saídas do projeto>/plantas/<nome>/:
  - a imagem à escala: GeoTIFF com .tfw, em blocos de 8000 px no máximo (nunca BigTIFF); com vários, um .vrt que os junta;
  - <nome>.dxf: as imagens no sítio e as paredes (paredes_nuvem.py) em polilinhas (círculos e arcos nos pilares e curvas), na camada PAREDES;
  - planta.json: a ficha, para o Gabinete a encontrar (painel Referências → Plantas da nuvem).
As coordenadas são as da nuvem (as do projeto), em metros.

Da janela do Perfil saem, do mesmo modo, a fachada (vista de frente, com as arestas dos vãos) e o corte vertical (o que
a fatia atravessa). Ficam deitados no plano: X é a distância desde A e Y é a cota.
"""
from __future__ import annotations

import base64
import json
import math
import os
import re
import shutil
import threading
import time
from pathlib import Path

import numpy as np

import horizontal
import idioma
import projeto_dados

BLOCO = 8000                       # px de lado, no máximo, de cada imagem
PIXEIS = (0.003, 0.10)             # limites do píxel (m)
MAX_BLOCOS = 36
RES_PAREDES = 0.01
CORES = ("pb", "rgb", "altura", "intensidade")
COMPRIMENTO_MAX = 150.0
RAIO_VERTICAL = 0.25                        # m: nas fachadas e cortes, os círculos mais pequenos são ruído dos vidros
CEL_FRENTE, FOLGA_FRENTE = 0.03, 0.06      # m: na fachada só conta a superfície mais próxima de quem olha
CAMADAS = {"planta": ("PAREDES", 1), "corte": ("CORTE", 1), "fachada": ("FACHADA", 1)}
TRAVA = threading.Lock()


def _pasta_plantas(pid: str) -> Path:
    base = projeto_dados.pasta_saidas(pid) if pid and projeto_dados.existe(pid) else projeto_dados.SAIDAS
    return Path(base) / "plantas"


def _nome_limpo(nome) -> str:
    return re.sub(r"[^\w.,-]+", "_", str(nome or "").strip()).strip("_.")[:60]


def _epsg(pid: str):
    try:
        return int(json.loads(Path(projeto_dados.arq(pid, "projeto")).read_text(encoding="utf-8")).get("epsg") or 0) or None
    except Exception:  # noqa: BLE001
        return None


class Fatia:
    """Os pontos da nuvem entre duas alturas, lidos por caixas."""

    def __init__(self, arquivos, zona, modo, de, ate):
        self.arquivos, self.modo, self.de, self.ate = arquivos, modo, de, ate
        self.T = None
        if modo == "terreno":
            m = horizontal.MARGEM
            self.T = horizontal.terreno(arquivos, zona[0] - m, zona[1] - m, zona[2] + m, zona[3] + m)
            if self.T is None:
                raise ValueError(idioma.t("Não há pontos nesta zona para calcular o terreno."))

    def _faixa(self, cx):
        if self.T is None:
            return self.de, self.ate
        T, c = self.T, horizontal.CELULA
        i0, j0 = max(int((cx[0] - T["x0"]) / c) - 1, 0), max(int((cx[1] - T["y0"]) / c) - 1, 0)
        sub = T["P"][j0:int((cx[3] - T["y0"]) / c) + 2, i0:int((cx[2] - T["x0"]) / c) + 2]
        if not sub.size or not np.isfinite(sub).any():
            sub = T["P"]
        return float(np.nanmin(sub)) + self.de, float(np.nanmax(sub)) + self.ate

    def ler(self, cx, resolucao, com_cor=False):
        """(x, y, h, rgb ou None): h é a altura dentro da fatia (cota ou acima do terreno)."""
        import afinar

        z0, z1 = self._faixa(cx)
        X, Y, H, C = [], [], [], []
        for arq in self.arquivos:
            a = horizontal.ler(arq, (*cx, z0, z1), resolucao)
            if a is None or not len(a):
                continue
            x, y, z = (np.asarray(a[k], np.float64) for k in ("X", "Y", "Z"))
            if self.T is not None:
                T = self.T
                z = z - afinar.interpolar(T["P"], x, y, horizontal.CELULA, T["x0"], T["y0"], T["W"], T["H"])
            m = (z >= self.de) & (z <= self.ate) & (x >= cx[0]) & (x < cx[2]) & (y > cx[1]) & (y <= cx[3]) & (a["Classification"] != 7)
            if not m.any():
                continue
            X.append(x[m]); Y.append(y[m]); H.append(z[m])
            if com_cor:
                if "Red" in a.dtype.names and a["Red"].max() > 0:
                    c = np.column_stack([a[k][m] for k in ("Red", "Green", "Blue")]).astype(np.uint32)
                    C.append((c >> 8 if c.max() > 255 else c).astype(np.uint8))
                else:
                    C.append(np.full((int(m.sum()), 3), 120, np.uint8))
        if not X:
            return None
        return np.concatenate(X), np.concatenate(Y), np.concatenate(H), np.concatenate(C) if com_cor else None


class Vertical:
    """Os pontos de uma faixa ao longo de A→B, no plano: u desde A, v = cota, prof a crescer para longe de quem olha.
    Quem olha está à direita de A→B, como na janela do Perfil (A fica à esquerda)."""

    def __init__(self, arquivos, a, b, largura, frente):
        self.arquivos, self.largura, self.frente = arquivos, largura, frente
        self.a = np.array(a, float)
        d = np.array(b, float) - self.a
        self.L = float(np.hypot(*d))
        self.u = d / self.L
        self.n = np.array([-self.u[1], self.u[0]])
        self.tons = None

    def ler(self, cx, resolucao, com_cor=False):
        import pdal

        h = self.largura / 2
        q = [self.a + self.u * s + self.n * o for s, o in ((cx[0], h), (cx[2], h), (cx[2], -h), (cx[0], -h))]
        wkt = "POLYGON((" + ", ".join(f"{x:.3f} {y:.3f}" for x, y in q + q[:1]) + "))"
        U, V, D, C = [], [], [], []
        for arq in self.arquivos:
            p = pdal.Pipeline(json.dumps([{"type": "readers.copc", "filename": str(arq), "polygon": wkt, "resolution": resolucao}]))
            dims = ["X", "Y", "Z", "Classification"] + {"rgb": ["Red", "Green", "Blue"], "intensidade": ["Intensity"]}.get(com_cor, [])
            try:
                n = p.execute(allowed_dims=dims)
            except TypeError:
                n = p.execute()
            if not n:
                continue
            a = p.arrays[0]
            x, y, v = a["X"] - self.a[0], a["Y"] - self.a[1], np.asarray(a["Z"], np.float64)
            u, o = x * self.u[0] + y * self.u[1], x * self.n[0] + y * self.n[1]
            m = (a["Classification"] != 7) & (u >= cx[0]) & (u < cx[2]) & (v > cx[1]) & (v <= cx[3])
            if not m.any():
                continue
            U.append(u[m]); V.append(v[m]); D.append(o[m])
            if com_cor:
                C.append(self._cor(a, m, com_cor))
        if not U:
            return None
        u, v, d = np.concatenate(U), np.concatenate(V), np.concatenate(D)
        c = np.concatenate(C) if com_cor else None
        if self.frente:
            i, j = ((v - v.min()) / CEL_FRENTE).astype(np.int64), ((u - u.min()) / CEL_FRENTE).astype(np.int64)
            k = i * (int(j.max()) + 1) + j
            perto = np.full(int(k.max()) + 1, np.inf)
            np.minimum.at(perto, k, d)
            m = d <= perto[k] + FOLGA_FRENTE
            u, v, d, c = u[m], v[m], d[m], c[m] if com_cor else None
        return u, v, d, c

    def _cor(self, a, m, cor):
        if cor == "intensidade" and "Intensity" in a.dtype.names:
            i = a["Intensity"][m].astype(np.float64)
            if self.tons is None:                    # os mesmos tons em todos os blocos
                p = np.percentile(i, [2, 98])
                self.tons = (float(p[0]), max(float(p[1]), float(p[0]) + 1))
            g = np.clip((i - self.tons[0]) / (self.tons[1] - self.tons[0]), 0, 1) * 235
            return np.repeat(g.astype(np.uint8)[:, None], 3, 1)
        if cor == "rgb" and "Red" in a.dtype.names and a["Red"].max() > 0:
            c = np.column_stack([a[k][m] for k in ("Red", "Green", "Blue")]).astype(np.uint32)
            return (c >> 8 if c.max() > 255 else c).astype(np.uint8)
        return np.full((int(m.sum()), 3), 120, np.uint8)

    def cotas(self):
        """De que cota a que cota há pontos (sem os muito isolados)."""
        r = self.ler((0, -1e5, self.L, 1e5), 0.10)
        if r is None:
            return None
        z0, z1 = np.percentile(r[1], [0.02, 99.98])
        return float(z0) - 0.1, float(z1) + 0.1


def _tapar(im, cheio):
    """Os píxeis vazios com 3 ou mais vizinhos cheios ficam com a média deles (tira o tracejado entre pontos)."""
    from scipy import ndimage as ndi

    k = np.ones((3, 3), np.float32)
    n = ndi.convolve(cheio.astype(np.float32), k, mode="constant")
    novo = ~cheio & (n >= 3)
    for b in im:
        s = ndi.convolve(np.where(cheio, b, 0).astype(np.float32), k, mode="constant")
        b[novo] = np.round(s[novo] / n[novo]).astype(np.uint8)


def desenhar(pts, x0, y1, W, H, pixel, cor, de, ate):
    """Imagem (bandas, H, W) em 8 bits, fundo branco. pb: mais escuro onde há mais pontos."""
    x, y, h, rgb = pts
    k = np.clip(((y1 - y) / pixel).astype(np.int64), 0, H - 1) * W + np.clip(((x - x0) / pixel).astype(np.int64), 0, W - 1)
    n = np.bincount(k, minlength=W * H)
    cheio = n > 0
    if cor == "pb":
        ref = max(float(np.percentile(n[cheio], 75)), 1.0)
        tinta = np.clip(np.log1p(n[cheio]) / math.log1p(ref), 0.45, 1.0)
        im = np.full((1, W * H), 255, np.uint8)
        im[0, cheio] = np.round(255 * (1 - tinta)).astype(np.uint8)
        return im.reshape(1, H, W)
    if cor == "altura":            # azul (baixo) → laranja (alto)
        t = np.clip((h - de) / max(ate - de, 1e-6), 0, 1)
        rgb = np.column_stack([20 + 210 * t, 60 + 30 * t, 200 - 200 * t])
    im = np.full((3, W * H), 255, np.uint8)
    for b in range(3):
        im[b, cheio] = np.round(np.bincount(k, rgb[:, b].astype(np.float64), minlength=W * H)[cheio] / n[cheio]).astype(np.uint8)
    im = im.reshape(3, H, W)
    _tapar(im, cheio.reshape(H, W))
    return im


def _gravar_tif(destino: Path, im, x0, y1, pixel, epsg):
    from osgeo import gdal, osr

    gdal.UseExceptions()
    nb, H, W = im.shape
    mem = gdal.GetDriverByName("MEM").Create("", W, H, nb, gdal.GDT_Byte)
    mem.SetGeoTransform((x0, pixel, 0, y1, 0, -pixel))
    if epsg:
        s = osr.SpatialReference()
        s.ImportFromEPSG(epsg)
        mem.SetSpatialRef(s)
    for b in range(nb):
        mem.GetRasterBand(b + 1).WriteArray(im[b])
    # LZW em tiras: o que o Civil 3D e o ZWCAD abrem sem extras
    gdal.GetDriverByName("GTiff").CreateCopy(str(destino), mem, options=["COMPRESS=LZW", "TFW=YES", "BIGTIFF=NO"])


def _gravar_dxf(destino: Path, imagens, linhas, pixel, camada=("PAREDES", 1), nota=""):
    import ezdxf

    doc = ezdxf.new("R2010", setup=True)
    doc.units = ezdxf.units.M
    doc.layers.add("NUVEM_IMAGEM", color=8)
    doc.layers.add(camada[0], color=camada[1])
    msp = doc.modelspace()
    for nome, W, H, x0, y1 in imagens:             # primeiro as imagens: ficam por baixo
        d = doc.add_image_def(filename=nome, size_in_pixel=(W, H))
        msp.add_image(d, insert=(x0, y1 - H * pixel), size_in_units=(W * pixel, H * pixel), dxfattribs={"layer": "NUVEM_IMAGEM"})
    for l in linhas:
        at, a = {"layer": camada[0]}, l.get("arco")
        if a and a["inteiro"]:
            msp.add_circle(a["c"], a["r"], dxfattribs=at)
        elif a:
            msp.add_arc(a["c"], a["r"], a["a0"], a["a1"], dxfattribs=at)
        else:
            msp.add_lwpolyline(l["pts"], close=l["fechada"], dxfattribs=at)
    if imagens:
        x = [i[3] for i in imagens] + [i[3] + i[1] * pixel for i in imagens]
        y = [i[4] for i in imagens] + [i[4] - i[2] * pixel for i in imagens]
        if nota:
            doc.layers.add("NUVEM_NOTA", color=8)
            doc.styles.add("VERTICE", font="arial.ttf")
            msp.add_text(nota, height=0.15, dxfattribs={"layer": "NUVEM_NOTA", "style": "VERTICE", "insert": (min(x), min(y) - 0.4)})
        doc.set_modelspace_vport(height=(max(y) - min(y)) * 1.05, center=((min(x) + max(x)) / 2, (min(y) + max(y)) / 2))
    doc.saveas(destino)


def _numeros(pedido):
    cx, cy = (float(v) for v in pedido["centro"][:2])
    h = min(max(float(pedido.get("lado", 30)), 5), 150) / 2
    zona = [cx - h, cy - h, cx + h, cy + h]
    caixa = list(zona)
    if pedido.get("caixa"):
        c = [float(v) for v in pedido["caixa"][:4]]
        caixa = [max(min(c[0], c[2]), zona[0]), max(min(c[1], c[3]), zona[1]), min(max(c[0], c[2]), zona[2]), min(max(c[1], c[3]), zona[3])]
    de, ate, pixel = float(pedido["de"]), float(pedido["ate"]), float(pedido.get("pixel") or 0.01)
    if not all(math.isfinite(v) for v in (*zona, *caixa, de, ate, pixel)):
        raise ValueError
    return zona, caixa, de, ate, min(max(pixel, PIXEIS[0]), PIXEIS[1])


def gerar(dados, pedido: dict) -> tuple[int, dict]:
    """{projeto?, nome?, nuvens, centro, lado, caixa?, modo, de, ate, pixel, cor, paredes, minimo?} → ficha da planta."""
    pid = str(pedido.get("projeto") or "")
    nuvens = [Path(str(n)).name for n in pedido.get("nuvens") or []]
    arquivos = [dados / n for n in nuvens if n.endswith(".copc.laz") and (dados / n).is_file()]
    if not arquivos:
        return 400, {"erro": idioma.t("Nenhuma camada ligada.")}
    try:
        zona, cx, de, ate, pixel = _numeros(pedido)
        minimo = min(max(float(pedido.get("minimo") or 0.4), 0.1), 5.0)
    except (KeyError, TypeError, ValueError):
        return 400, {"erro": idioma.t("Pedido inválido.")}
    if ate <= de:
        return 400, {"erro": idioma.t("O topo do corte tem de estar acima da base.")}
    if cx[2] - cx[0] < 0.5 or cx[3] - cx[1] < 0.5:
        return 400, {"erro": idioma.t("A caixa está fora da zona.")}
    modo = "terreno" if pedido.get("modo") == "terreno" else "cota"
    cor = pedido.get("cor") if pedido.get("cor") in CORES[:3] else "pb"
    ficha = {"tipo": "planta", "modo": modo, "de": de, "ate": ate}

    def linhas(fatia):
        import paredes_nuvem
        pts = fatia.ler(tuple(cx), RES_PAREDES)
        return paredes_nuvem.detetar(pts[0], pts[1], pts[2], minimo=minimo) if pts else None

    return _fazer(pid, pedido, lambda: Fatia(arquivos, zona, modo, de, ate), cx, pixel, cor, (de, ate), f"planta_{de:.2f}_{ate:.2f}",
                  linhas if pedido.get("paredes", True) else None, ficha, _epsg(pid) if pid else None)


def gerar_vertical(dados, pedido: dict) -> tuple[int, dict]:
    """{projeto?, nome?, nuvens, a: [x, y], b: [x, y], largura, tipo: "fachada" | "corte", caixa? [u0, z0, u1, z1], pixel, cor,
    linhas, minimo?} → ficha. A vista é a da janela do Perfil: A à esquerda."""
    pid = str(pedido.get("projeto") or "")
    nuvens = [Path(str(n)).name for n in pedido.get("nuvens") or []]
    arquivos = [dados / n for n in nuvens if n.endswith(".copc.laz") and (dados / n).is_file()]
    if not arquivos:
        return 400, {"erro": idioma.t("Nenhuma camada ligada.")}
    try:
        a, b = ([float(v) for v in pedido[k][:2]] for k in ("a", "b"))
        largura = min(max(float(pedido.get("largura") or 0.5), 0.02), 20.0)
        pixel = min(max(float(pedido.get("pixel") or 0.01), PIXEIS[0]), PIXEIS[1])
        minimo = min(max(float(pedido.get("minimo") or 0.4), 0.1), 5.0)
        caixa = [float(v) for v in pedido["caixa"][:4]] if pedido.get("caixa") else None
        if not all(math.isfinite(v) for v in (*a, *b, largura, pixel, minimo, *(caixa or []))):
            raise ValueError
    except (KeyError, TypeError, ValueError):
        return 400, {"erro": idioma.t("Pedido inválido.")}
    tipo = "corte" if pedido.get("tipo") == "corte" else "fachada"
    cor = pedido.get("cor") if pedido.get("cor") in CORES else "pb"
    L = math.dist(a, b)
    if L < 0.3:
        return 400, {"erro": idioma.t("O perfil tem de ter pelo menos 30 cm.")}
    if L > COMPRIMENTO_MAX:
        return 400, {"erro": idioma.t("O perfil é comprido demais para uma imagem: o máximo são {n} m.", n=int(COMPRIMENTO_MAX))}
    fonte = Vertical(arquivos, a, b, largura, tipo == "fachada")
    try:
        z = fonte.cotas()
    except Exception as e:  # noqa: BLE001
        return 500, {"erro": idioma.t("Não foi possível ler o corte: {erro}", erro=e)}
    if z is None:
        return 400, {"erro": idioma.t("Não há pontos da nuvem neste corte.")}
    cx = [0.0, z[0], L, z[1]]
    if caixa:
        cx = [max(min(caixa[0], caixa[2]), 0.0), max(min(caixa[1], caixa[3]), z[0]), min(max(caixa[0], caixa[2]), L), min(max(caixa[1], caixa[3]), z[1])]
        if cx[2] - cx[0] < 0.1 or cx[3] - cx[1] < 0.1:
            return 400, {"erro": idioma.t("Não há pontos da nuvem neste corte.")}

    def linhas(fonte):
        import paredes_nuvem as pn
        pts = fonte.ler(tuple(cx), RES_PAREDES if cx[2] - cx[0] <= 60 else 2 * RES_PAREDES)
        if not pts:
            return None
        if tipo == "corte":
            return pn.detetar(pts[0], pts[1], pts[2], minimo=minimo, raio_min=RAIO_VERTICAL)
        return pn.detetar(*pn.arestas(pts[0], pts[1], pts[2]), minimo=minimo, so_principais=True, raio_min=RAIO_VERTICAL)

    nota = idioma.t("X = distância desde A; Y = cota. A ({xa}; {ya}), B ({xb}; {yb}), largura {largura} m.",
                    xa=f"{a[0]:.3f}", ya=f"{a[1]:.3f}", xb=f"{b[0]:.3f}", yb=f"{b[1]:.3f}", largura=f"{largura:g}")
    ficha = {"tipo": tipo, "a": a, "b": b, "profundidade": largura, "de": round(cx[1], 2), "ate": round(cx[3], 2)}
    return _fazer(pid, pedido, lambda: fonte, cx, pixel, cor, (-largura / 2, largura / 2), tipo, linhas if pedido.get("linhas", True) else None, ficha, None, nota)


def _fazer(pid, pedido, abrir, cx, pixel, cor, escala, nome_base, fazer_linhas, ficha, epsg, nota="") -> tuple[int, dict]:
    """O que é comum às três: a imagem em blocos, as linhas, o DXF e a ficha. cx: a caixa no plano da imagem."""
    # a origem fica num múltiplo do píxel: duas plantas da mesma obra ficam com os píxeis alinhados
    x0, y1 = math.floor(cx[0] / pixel) * pixel, math.ceil(cx[3] / pixel) * pixel
    W, H = max(1, math.ceil((cx[2] - x0) / pixel - 1e-6)), max(1, math.ceil((y1 - cx[1]) / pixel - 1e-6))
    nx, ny = math.ceil(W / BLOCO), math.ceil(H / BLOCO)
    if nx * ny > MAX_BLOCOS:
        return 400, {"erro": idioma.t("A imagem ficava grande demais. Escolha um píxel maior ou uma zona mais pequena.")}
    if not TRAVA.acquire(blocking=False):
        return 409, {"erro": idioma.t("Já há uma planta a ser gerada. Espere que acabe.")}
    pasta = None
    try:
        t0 = time.perf_counter()
        fatia = abrir()
        raiz = _pasta_plantas(pid)
        base = _nome_limpo(pedido.get("nome")) or nome_base
        nome, k = base, 2
        while (raiz / nome).exists():               # nunca por cima de uma planta que já existe
            nome, k = f"{base}_{k}", k + 1
        pasta = raiz / nome
        pasta.mkdir(parents=True)
        imagens = []
        for j in range(ny):
            for i in range(nx):
                w, h = min(BLOCO, W - i * BLOCO), min(BLOCO, H - j * BLOCO)
                bx, by = x0 + i * BLOCO * pixel, y1 - j * BLOCO * pixel
                pts = fatia.ler((bx, by - h * pixel, bx + w * pixel, by), pixel, cor if cor in ("rgb", "intensidade") else False)
                if pts is None:
                    continue
                fich = f"{nome}.tif" if nx * ny == 1 else f"{nome}_{j + 1}_{i + 1}.tif"
                _gravar_tif(pasta / fich, desenhar(pts, bx, by, w, h, pixel, cor, *escala), bx, by, pixel, epsg)
                imagens.append((fich, w, h, bx, by))
        if not imagens:
            shutil.rmtree(pasta, ignore_errors=True)
            return 400, {"erro": idioma.t("Não há pontos da nuvem neste corte.")}
        imagem = imagens[0][0]
        if len(imagens) > 1:
            from osgeo import gdal
            imagem = f"{nome}.vrt"
            vrt = gdal.BuildVRT(str(pasta / imagem), [str(pasta / i[0]) for i in imagens], VRTNodata=255, srcNodata=255)
            vrt.FlushCache()
            vrt = None
        paredes, aviso = {"linhas": []}, ""
        if fazer_linhas:
            import paredes_nuvem
            try:
                paredes = fazer_linhas(fatia) or paredes
            except paredes_nuvem.MuitosPontos:
                aviso = idioma.t("A zona tem pontos a mais para desenhar as paredes: escolha uma zona mais pequena. A imagem ficou feita.")
        dxf = f"{nome}.dxf"
        _gravar_dxf(pasta / dxf, imagens, paredes["linhas"], pixel, CAMADAS[ficha["tipo"]], nota)
        ficha = {**ficha, "nome": nome, "imagem": imagem, "imagens": len(imagens), "dxf": dxf, "pixel": pixel, "cor": cor,
                 "largura": W, "altura": H, "nuvens": [a.name for a in fatia.arquivos], "paredes": len(paredes["linhas"]), "arcos": paredes.get("arcos") or 0,
                 "comprimento": round(paredes.get("comprimento") or 0, 2), "rms": paredes.get("rms"),
                 "criada": time.strftime("%Y-%m-%dT%H:%M")}
        (pasta / "planta.json").write_text(json.dumps(ficha, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"Planta da nuvem {nome}: {W}×{H} px, {len(imagens)} imagem(ns), {len(paredes['linhas'])} linhas, {time.perf_counter() - t0:.1f} s", flush=True)
        return 200, {"ok": True, **ficha, "pasta": str(pasta), "linhas": paredes["linhas"], "aviso": aviso}
    except ValueError as e:
        if pasta:
            shutil.rmtree(pasta, ignore_errors=True)
        return 400, {"erro": str(e)}
    except Exception as e:  # noqa: BLE001
        if pasta:
            shutil.rmtree(pasta, ignore_errors=True)
        return 500, {"erro": idioma.t("Não foi possível gerar a planta: {erro}", erro=e)}
    finally:
        TRAVA.release()


# ---------------------------------------------------------------- pedidos do Gabinete
def listar(pedido: dict) -> tuple[int, dict]:
    raiz, lista = _pasta_plantas(str(pedido.get("projeto") or "")), []
    for f in raiz.glob("*/planta.json"):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
            mb = sum(a.stat().st_size for a in _ficheiros(f.parent, d)) / 1e6
            lista.append({**d, "nome": f.parent.name, "caminho": str(f.parent / Path(d["imagem"]).name), "mb": round(mb, 1)})
        except Exception:  # noqa: BLE001
            continue
    lista.sort(key=lambda d: str(d.get("criada")), reverse=True)
    return 200, {"plantas": lista}


def _ficha(pedido):
    p = _pasta_plantas(str(pedido.get("projeto") or "")) / (_nome_limpo(pedido.get("nome")) or "-")
    return p if (p / "planta.json").is_file() else None


def _ficheiros(pasta: Path, ficha: dict) -> list[Path]:
    """Só o que o Vértice gravou nesta pasta: o que o utilizador lá tenha posto (um DWG, por exemplo) fica de fora."""
    nome = re.escape(str(ficha.get("nome") or pasta.name))
    dele = re.compile(rf"(?:{nome}\.dxf|{nome}\.vrt|{nome}(?:_\d+_\d+)?\.(?:tif|tfw))(?:\.ovr|\.aux\.xml)?|planta\.json", re.I)
    return [a for a in pasta.iterdir() if a.is_file() and dele.fullmatch(a.name)]


def _reciclar(ficheiros) -> None:
    """Manda para a Reciclagem do Windows (numa drive de rede, que não a tem, o Windows apaga de vez)."""
    import ctypes
    from ctypes import wintypes as w

    class Op(ctypes.Structure):
        _fields_ = [("hwnd", w.HWND), ("wFunc", w.UINT), ("pFrom", w.LPCWSTR), ("pTo", w.LPCWSTR), ("fFlags", ctypes.c_ushort),
                    ("fAnyOperationsAborted", w.BOOL), ("hNameMappings", ctypes.c_void_p), ("lpszProgressTitle", w.LPCWSTR)]
    lista = ctypes.create_unicode_buffer("\0".join(str(f) for f in ficheiros) + "\0")     # acaba em dois nulos
    # apagar (3): com Reciclagem, sem perguntar outra vez, sem janelas
    op = Op(None, 3, ctypes.cast(lista, w.LPCWSTR), None, 0x40 | 0x10 | 0x4 | 0x400, False, None, None)
    ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))


def apagar(pedido: dict) -> tuple[int, dict]:
    """Os ficheiros de uma planta ou ortofoto feita da nuvem. A ficha é a última: se algum estiver aberto, continua na lista."""
    p = _ficha(pedido)
    if not p:
        return 404, {"erro": idioma.t("Não encontrei essa planta.")}
    d = json.loads((p / "planta.json").read_text(encoding="utf-8"))
    fs = [f for f in _ficheiros(p, d) if f.name.lower() != "planta.json"]
    if fs:
        _reciclar(fs)
    presos = [f.name for f in fs if f.exists()]
    if presos:
        return 409, {"erro": idioma.t("Não foi possível apagar {nome}: deve estar aberto noutro programa. Feche-o e tente de novo.", nome=presos[0])}
    _reciclar([p / "planta.json"])
    outros = any(p.iterdir())
    if not outros:
        p.rmdir()
    return 200, {"ok": True, "outros": outros}


def linhas_dxf(pedido: dict) -> tuple[int, dict]:
    """As paredes de uma planta, no formato da importação de DXF do CAD."""
    import dxf_importar

    p = _ficha(pedido)
    if not p:
        return 404, {"erro": idioma.t("Não encontrei essa planta.")}
    d = json.loads((p / "planta.json").read_text(encoding="utf-8"))
    return dxf_importar.ler({"conteudo": base64.b64encode((p / Path(d["dxf"]).name).read_bytes()).decode("ascii")})


def abrir_pasta(pedido: dict) -> tuple[int, dict]:
    p = _ficha(pedido)
    if not p:
        return 404, {"erro": idioma.t("Não encontrei essa planta.")}
    os.startfile(str(p))       # noqa: S606 — a pedido do utilizador
    return 200, {"ok": True}


def tratar(dados, caminho: str, pedido: dict) -> tuple[int, dict]:
    acao = caminho.rsplit("/", 1)[-1]
    if acao == "gerar":
        return gerar(dados, pedido)
    if acao == "vertical":
        return gerar_vertical(dados, pedido)
    f = {"lista": listar, "linhas": linhas_dxf, "pasta": abrir_pasta, "apagar": apagar}.get(acao)
    return f(pedido) if f else (404, {"erro": idioma.t("Pedido inválido.")})
