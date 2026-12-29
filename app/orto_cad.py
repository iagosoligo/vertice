"""orto_cad.py — Ortofoto para o CAD (Gabinete: Referências → Para o CAD…).

Da ortofoto escolhida no Gabinete sai, para <saídas do projeto>/ortofotos_cad/<nome>/, uma cópia que o Civil 3D e o
ZWCAD abrem (não abrem BigTIFF, e o ECW não se pode gravar sem licença):
  - blocos: JPEG de 8000 px no máximo, cada um com .jgw, e um DXF que os põe no sítio (camada ORTOFOTO);
  - ficheiro: um só GeoTIFF com compressão JPEG e .tfw, sempre abaixo dos 4 GB (senão, pára e propõe os blocos).
As coordenadas são as da ortofoto (como aparece no Gabinete); fora da zona voada fica branco. O original só se lê.
"""
from __future__ import annotations

import math
import os
import re
import shutil
import threading
import time
from pathlib import Path

import numpy as np

import idioma
import topo_api

BLOCO = 8000                       # px de lado, no máximo, de cada JPEG
TIRA = 1024                        # linhas de cada vez no ficheiro único
MAX_BLOCOS = 400
LIMITE_TIF = 4_000_000_000         # bytes: acima disto só BigTIFF
QUALIDADE = 90
SO_NA_NUVEM = 0x400000 | 0x1000    # atributos do Windows: o conteúdo ainda não está no disco (Synology, OneDrive…)
TRAVA = threading.Lock()
TRABALHO: dict = {}


class Cancelado(Exception):
    pass


class GrandeDemais(Exception):
    pass


def _nome_limpo(nome) -> str:
    return re.sub(r"[^\w.,-]+", "_", str(nome or "").strip()).strip("_.")[:60]


def so_na_nuvem(caminho) -> bool:
    return bool(getattr(os.stat(caminho), "st_file_attributes", 0) & SO_NA_NUVEM)


def _origem(pedido):
    """(contexto, dados da ortofoto) sem abrir a imagem."""
    c = topo_api.contexto(pedido)
    return c, (topo_api._info_orto(c) if c else None)


class Fonte:
    """A ortofoto pronta a ler em RGB, na resolução e na zona pedidas; fora da zona voada vem branco."""

    def __init__(self, caminho, res=0.0, caixa=None):
        from osgeo import gdal

        gdal.UseExceptions()
        self.guardar = []                              # os VRT em memória só vivem enquanto os de baixo viverem
        ds = gdal.Open(str(caminho))
        if any(ds.GetRasterBand(b).DataType != gdal.GDT_Byte for b in range(1, min(ds.RasterCount, 3) + 1)):
            raise ValueError(idioma.t("A ortofoto não tem 8 bits por cor. Exporte-a em 8 bits (RGB) e escolha-a de novo."))
        if ds.GetRasterBand(1).GetColorTable() is not None:
            ds = self._vrt(gdal.Translate("", ds, format="VRT", rgbExpand="rgba"), ds)
        gt = ds.GetGeoTransform()
        if gt[2] or gt[4] or gt[5] > 0 or abs(gt[1] + gt[5]) > 1e-6 * abs(gt[1]):      # rodada ou com o píxel retangular
            ds = self._vrt(gdal.Warp("", ds, format="VRT", dstAlpha=not self._alfa(ds), resampleAlg="bilinear"), ds)
            gt = ds.GetGeoTransform()
            if abs(gt[1] + gt[5]) > 1e-6 * abs(gt[1]):
                p = min(gt[1], -gt[5])
                ds = self._vrt(gdal.Warp("", ds, format="VRT", xRes=p, yRes=p, resampleAlg="bilinear"), ds)
                gt = ds.GetGeoTransform()
        px, W, H = gt[1], ds.RasterXSize, ds.RasterYSize
        x0, y0, x1, y1 = 0, 0, W, H                    # a zona, em píxeis inteiros do original
        if caixa:
            x0, x1 = max(0, math.floor((caixa[0] - gt[0]) / px + 1e-6)), min(W, math.ceil((caixa[2] - gt[0]) / px - 1e-6))
            y0, y1 = max(0, math.floor((gt[3] - caixa[3]) / px + 1e-6)), min(H, math.ceil((gt[3] - caixa[1]) / px - 1e-6))
            if x1 <= x0 or y1 <= y0:
                raise ValueError(idioma.t("A ortofoto não aparece na zona à vista."))
        f = res / px if res > px * 1.001 else 1.0
        self.W, self.H = max(1, int((x1 - x0) / f + 1e-6)), max(1, int((y1 - y0) / f + 1e-6))
        if f > 1 or caixa:
            w, h = min(self.W * f, x1 - x0), min(self.H * f, y1 - y0)
            ds = self._vrt(gdal.Translate("", ds, format="VRT", srcWin=[x0, y0, w, h], width=self.W, height=self.H,
                                          resampleAlg="average" if f > 1 else "nearest"), ds)
        self.ds, self.pixel, self.x0, self.y1 = ds, px * f, gt[0] + x0 * px, gt[3] - y0 * px
        self.srs = ds.GetSpatialRef()
        cores = {ds.GetRasterBand(b).GetColorInterpretation(): b for b in range(1, ds.RasterCount + 1)}
        rgb = [cores.get(c) for c in (gdal.GCI_RedBand, gdal.GCI_GreenBand, gdal.GCI_BlueBand)]
        self.alfa = self._alfa(ds)
        n = ds.RasterCount - (1 if self.alfa else 0)
        self.bandas = rgb if all(rgb) else ([1, 2, 3] if n >= 3 else [1])
        b1 = ds.GetRasterBand(self.bandas[0])
        self.mascara = b1.GetMaskBand() if not self.alfa and b1.GetMaskFlags() == gdal.GMF_PER_DATASET else None
        self.vazio = [ds.GetRasterBand(b).GetNoDataValue() for b in self.bandas]

    def _vrt(self, novo, antigo):
        self.guardar.append(antigo)
        return novo

    @staticmethod
    def _alfa(ds):
        from osgeo import gdal
        return next((b for b in range(1, ds.RasterCount + 1) if ds.GetRasterBand(b).GetColorInterpretation() == gdal.GCI_AlphaBand), 0)

    def ler(self, x, y, w, h):
        """(3, h, w) em bytes, ou None se não houver nada voado neste retângulo."""
        im = np.stack([self.ds.GetRasterBand(b).ReadAsArray(x, y, w, h) for b in self.bandas])
        fora = None
        if self.alfa:
            fora = self.ds.GetRasterBand(self.alfa).ReadAsArray(x, y, w, h) < 128
        elif self.mascara is not None:
            fora = self.mascara.ReadAsArray(x, y, w, h) < 128
        elif all(v is not None for v in self.vazio):   # só é vazio quando as três cores o são (um vermelho puro não é)
            fora = np.all([im[k] == v for k, v in enumerate(self.vazio)], axis=0)
        if fora is not None:
            if fora.all():
                return None
            im[:, fora] = 255
        return im if len(im) == 3 else np.repeat(im, 3, axis=0)


def _avancar(t, feito):
    t["progresso"] = round(100 * feito)
    if t.get("cancelar"):
        raise Cancelado


def _blocos(fonte: Fonte, pasta: Path, nome: str, t: dict) -> dict:
    import ezdxf
    from osgeo import gdal

    r, nx, ny = fonte.pixel, math.ceil(fonte.W / BLOCO), math.ceil(fonte.H / BLOCO)
    if nx * ny > MAX_BLOCOS:
        raise ValueError(idioma.t("A ortofoto dava blocos a mais ({n}). Escolha uma resolução mais leve ou só a zona à vista.", n=nx * ny))
    doc = ezdxf.new("R2010")
    doc.units = ezdxf.units.M
    doc.layers.add("ORTOFOTO", color=8)
    msp, n = doc.modelspace(), 0
    for j in range(ny):
        for i in range(nx):
            _avancar(t, (j * nx + i) / (nx * ny))
            w, h = min(BLOCO, fonte.W - i * BLOCO), min(BLOCO, fonte.H - j * BLOCO)
            im = fonte.ler(i * BLOCO, j * BLOCO, w, h)
            if im is None:
                continue
            mem = gdal.GetDriverByName("MEM").Create("", w, h, 3, gdal.GDT_Byte)
            mem.WriteArray(im)
            fich = f"{nome}.jpg" if nx * ny == 1 else f"{nome}_L{j + 1:02d}_C{i + 1:02d}.jpg"
            gdal.GetDriverByName("JPEG").CreateCopy(str(pasta / fich), mem, options=[f"QUALITY={QUALIDADE}"])
            x, y = fonte.x0 + i * BLOCO * r, fonte.y1 - j * BLOCO * r            # canto de cima, à esquerda
            (pasta / fich).with_suffix(".jgw").write_text(f"{r:.10f}\n0\n0\n{-r:.10f}\n{x + r / 2:.5f}\n{y - r / 2:.5f}\n", "ascii")
            msp.add_image(doc.add_image_def(filename=fich, size_in_pixel=(w, h)), insert=(x, y - h * r),
                          size_in_units=(w * r, h * r), dxfattribs={"layer": "ORTOFOTO"})
            n += 1
    if not n:
        raise ValueError(idioma.t("A ortofoto não tem imagem nesta zona."))
    L, A = fonte.W * r, fonte.H * r
    doc.set_modelspace_vport(height=A * 1.05, center=(fonte.x0 + L / 2, fonte.y1 - A / 2))
    doc.saveas(pasta / f"{nome}.dxf")
    return {"abrir": f"{nome}.dxf", "imagens": n}


def _ficheiro(fonte: Fonte, pasta: Path, nome: str, t: dict) -> dict:
    from osgeo import gdal

    fich, tem = pasta / f"{nome}.tif", False
    ds = gdal.GetDriverByName("GTiff").Create(str(fich), fonte.W, fonte.H, 3, gdal.GDT_Byte, options=[
        "TILED=YES", "COMPRESS=JPEG", "PHOTOMETRIC=YCBCR", f"JPEG_QUALITY={QUALIDADE}", "BIGTIFF=NO", "TFW=YES"])
    try:
        ds.SetGeoTransform((fonte.x0, fonte.pixel, 0, fonte.y1, 0, -fonte.pixel))
        if fonte.srs:
            ds.SetSpatialRef(fonte.srs)
        for y in range(0, fonte.H, TIRA):
            _avancar(t, y / fonte.H)
            h = min(TIRA, fonte.H - y)
            im = fonte.ler(0, y, fonte.W, h)
            tem = tem or im is not None
            ds.WriteArray(im if im is not None else np.full((3, h, fonte.W), 255, np.uint8), 0, y)
            ds.FlushCache()
            if fich.stat().st_size > LIMITE_TIF:
                raise GrandeDemais
    except RuntimeError as e:
        if "TIFF file size exceeded" in str(e):
            raise GrandeDemais from e
        raise
    finally:
        ds = None
    if not tem:
        raise ValueError(idioma.t("A ortofoto não tem imagem nesta zona."))
    return {"abrir": fich.name, "imagens": 1}


def _correr(t, caminho, raiz, base, modo, res, caixa):
    pasta = None
    try:
        t0 = time.perf_counter()
        fonte = Fonte(caminho, res, caixa)
        raiz.mkdir(parents=True, exist_ok=True)
        # cada píxel ocupa, no pior caso medido, muito menos de 1 byte com esta compressão
        if shutil.disk_usage(raiz).free < fonte.W * fonte.H + 200e6:
            raise ValueError(idioma.t("Não há espaço livre no disco para a ortofoto."))
        nome, k = base, 2
        while (raiz / nome).exists():                  # nunca por cima de uma que já existe
            nome, k = f"{base}_{k}", k + 1
        (raiz / nome).mkdir()
        pasta = raiz / nome
        r = (_ficheiro if modo == "ficheiro" else _blocos)(fonte, pasta, nome, t)
        mb = sum(f.stat().st_size for f in pasta.iterdir()) / 1e6
        t.update(r, estado="feito", progresso=100, nome=nome, pasta=str(pasta), largura=fonte.W, altura=fonte.H,
                 pixel=fonte.pixel, mb=round(mb, 1))
        print(f"Ortofoto para o CAD {nome}: {fonte.W}×{fonte.H} px, {r['imagens']} imagem(ns), {mb:.0f} MB, {time.perf_counter() - t0:.1f} s", flush=True)
        return
    except Cancelado:
        t.update(estado="cancelado")
    except GrandeDemais:
        t.update(estado="erro", erro=idioma.t("Num só ficheiro, a ortofoto passava dos 4 GB, que o CAD não abre. Escolha os blocos JPEG ou uma resolução mais leve."))
    except ValueError as e:
        t.update(estado="erro", erro=str(e))
    except Exception as e:  # noqa: BLE001
        t.update(estado="erro", erro=idioma.t("Não foi possível preparar a ortofoto: {erro}", erro=e))
    fonte = None
    if pasta:                                          # só a pasta criada agora, que ficou a meio
        shutil.rmtree(pasta, ignore_errors=True)


def info(pedido) -> tuple[int, dict]:
    """O que o painel precisa antes de gerar; não abre a imagem (se estiver só na nuvem, abri-la descarregava-a)."""
    c, d = _origem(pedido)
    if not d:
        return 404, {"erro": idioma.t("Escolha primeiro a ortofoto.")}
    return 200, {"nome": Path(d["caminho"]).stem, "largura": d["largura"], "altura": d["altura"], "pixel": d["pixel_m"], "bloco": BLOCO,
                 "gb": round(os.path.getsize(d["caminho"]) / 1e9, 2), "so_na_nuvem": so_na_nuvem(d["caminho"])}


def gerar(pedido) -> tuple[int, dict]:
    """{projeto | nuvem, modo: "blocos" | "ficheiro", pixel? (m), caixa? [x0, y0, x1, y1], nome?, descarregar?} → começa."""
    global TRABALHO
    c, d = _origem(pedido)
    if not d:
        return 404, {"erro": idioma.t("Escolha primeiro a ortofoto.")}
    try:
        res = float(pedido.get("pixel") or 0)
        caixa = [float(v) for v in pedido["caixa"][:4]] if pedido.get("caixa") else None
        if not all(math.isfinite(v) for v in (res, *(caixa or []))) or not 0 <= res <= 10 or (caixa and len(caixa) != 4):
            raise ValueError
    except (TypeError, ValueError):
        return 400, {"erro": idioma.t("Pedido inválido.")}
    if caixa:
        caixa = [min(caixa[0], caixa[2]), min(caixa[1], caixa[3]), max(caixa[0], caixa[2]), max(caixa[1], caixa[3])]
    if so_na_nuvem(d["caminho"]) and not pedido.get("descarregar"):
        return 409, {"erro": idioma.t("A ortofoto está só na nuvem, não neste computador."), "so_na_nuvem": True}
    with TRAVA:
        if TRABALHO.get("estado") == "a_gerar":
            return 409, {"erro": idioma.t("Já há uma ortofoto a ser preparada. Espere que acabe.")}
        modo = "ficheiro" if pedido.get("modo") == "ficheiro" else "blocos"
        TRABALHO = t = {"id": time.time_ns() // 1000, "estado": "a_gerar", "progresso": 0, "modo": modo, "de": c["id"]}
    base = _nome_limpo(pedido.get("nome")) or _nome_limpo(Path(d["caminho"]).stem) or "ortofoto"
    threading.Thread(target=_correr, args=(t, d["caminho"], Path(c["pasta"]) / "ortofotos_cad", base, modo, res, caixa), daemon=True).start()
    return 200, {"ok": True, "id": t["id"]}


def estado(pedido) -> tuple[int, dict]:
    c = topo_api.contexto(pedido)
    return 200, dict(TRABALHO) if c and TRABALHO.get("de") == c["id"] else {}


def cancelar(pedido) -> tuple[int, dict]:
    c = topo_api.contexto(pedido)
    if c and TRABALHO.get("de") == c["id"]:
        TRABALHO["cancelar"] = True
    return 200, {"ok": True}


def abrir_pasta(pedido) -> tuple[int, dict]:
    c = topo_api.contexto(pedido)
    p = Path(c["pasta"]) / "ortofotos_cad" / (_nome_limpo(pedido.get("nome")) or "-") if c else None
    if not p or not p.is_dir():
        return 404, {"erro": idioma.t("Não encontrei essa pasta.")}
    os.startfile(str(p))       # noqa: S606 — a pedido do utilizador
    return 200, {"ok": True}


def tratar(caminho: str, pedido: dict) -> tuple[int, dict]:
    f = {"info": info, "gerar": gerar, "estado": estado, "cancelar": cancelar, "pasta": abrir_pasta}.get(caminho.rsplit("/", 1)[-1])
    return f(pedido) if f and isinstance(pedido, dict) else (404, {"erro": idioma.t("Pedido inválido.")})
