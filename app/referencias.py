"""referencias.py — Referências do Gabinete (fase 4): imagens, PDF e DXF por baixo do desenho, ligados ao ficheiro original.

- Imagens (TIF, JPG, PNG, BMP, JP2, ECW se o GDAL o ler…): pré-visualização PNG (até 4096 px de lado) numa memória do
  projeto (`projetos/<id>/referencias/`). Se a imagem tiver georreferência (GeoTIFF ou .tfw/.jgw/.pgw) vem a transformação
  píxel → coordenadas; noutro sistema de coordenadas, é reprojetada para o EPSG do projeto. Sem georreferência, o
  Gabinete põe-na à vista e coloca-se por 2 pontos.
- PDF: a 1.ª página (ou a pedida) desenhada com o pypdfium2, se estiver instalado; coloca-se por 2 pontos.
- DXF: lido com o `dxf_importar` (linhas, círculos, arcos, textos…), guardado em memória pelo instante do ficheiro.
O Gabinete guarda o caminho do ficheiro (desenho.referencias): quando o ficheiro muda, a referência atualiza-se ao abrir
o projeto ou com "Recarregar".
"""
from __future__ import annotations

import base64
import hashlib
import json
import threading
import uuid
from pathlib import Path

import projeto_dados
import idioma

LADO_MAX = 4096
TIPOS_IMAGEM = (".tif", ".tiff", ".jpg", ".jpeg", ".png", ".bmp", ".jp2", ".ecw", ".gif", ".webp", ".vrt")
TRAVA_DIALOGO = threading.Lock()


def _gdal():
    try:
        from osgeo import gdal
        gdal.UseExceptions()
        return gdal
    except Exception:  # noqa: BLE001
        return None


def _pasta(pid: str) -> Path | None:
    p = projeto_dados.pasta(pid) if pid and projeto_dados.existe(pid) else None
    if not p:
        return None
    d = Path(p) / "referencias"
    d.mkdir(exist_ok=True)
    return d


def _chave(caminho: str) -> str:
    return hashlib.sha1(str(Path(caminho).resolve()).lower().encode("utf-8")).hexdigest()[:16]


def _epsg_projeto(pid: str):
    try:
        arq = projeto_dados.arq(pid, "projeto")
        return int(json.loads(Path(arq).read_text(encoding="utf-8")).get("epsg") or 0) or None
    except Exception:  # noqa: BLE001
        return None


def _tipo(caminho: str) -> str | None:
    ext = Path(caminho).suffix.lower()
    if ext == ".dxf":
        return "dxf"
    if ext == ".pdf":
        return "pdf"
    if ext in TIPOS_IMAGEM:
        return "imagem"
    return None


# ---------------------------------------------------------------- imagens
def _png_de_dataset(gdal, ds, destino: Path):
    """Grava o dataset (já reduzido) em PNG de 8 bits: RGB(A) ou cinzento."""
    n = ds.RasterCount
    interp = [ds.GetRasterBand(i + 1).GetColorInterpretation() for i in range(n)]
    if n == 1 and ds.GetRasterBand(1).GetColorTable() is not None:
        ds = gdal.Translate("", ds, format="MEM", rgbExpand="rgba")
        n, interp = 4, [gdal.GCI_RedBand, gdal.GCI_GreenBand, gdal.GCI_BlueBand, gdal.GCI_AlphaBand]
    bandas = [1, 2, 3] if n >= 3 else [1]
    if gdal.GCI_AlphaBand in interp:
        bandas.append(interp.index(gdal.GCI_AlphaBand) + 1)
    elif n == 4:
        bandas.append(4)
    opcoes = {"format": "PNG", "bandList": bandas}
    if ds.GetRasterBand(1).DataType != gdal.GDT_Byte:
        opcoes.update(outputType=gdal.GDT_Byte, scaleParams=[[]] * len(bandas))
    gdal.Translate(str(destino), ds, **opcoes)


def _preparar_imagem(pid: str, caminho: str, destino: Path) -> dict:
    gdal = _gdal()
    if not gdal:
        raise ValueError(idioma.t("O GDAL não está disponível neste computador."))
    try:
        ds = gdal.Open(caminho)
    except RuntimeError as e:
        raise ValueError(idioma.t("Não foi possível abrir a imagem: {erro}", erro=e)) from None
    gt = ds.GetGeoTransform(can_return_null=True)
    georef = bool(gt) and tuple(gt) != (0, 1, 0, 0, 0, 1)
    aviso = ""
    if georef:
        epsg = _epsg_projeto(pid)
        srs = ds.GetSpatialRef()
        if epsg and srs is not None:
            from osgeo import osr
            alvo = osr.SpatialReference()
            alvo.ImportFromEPSG(epsg)
            if not srs.IsSame(alvo):
                ds = gdal.Warp("", ds, format="MEM", dstSRS=f"EPSG:{epsg}", resampleAlg="bilinear", dstAlpha=True)
                gt = ds.GetGeoTransform()
                aviso = f"Reprojetada para EPSG:{epsg}."
    w, h = ds.RasterXSize, ds.RasterYSize
    f = max(1.0, max(w, h) / LADO_MAX)
    pw, ph = max(1, round(w / f)), max(1, round(h / f))
    red = gdal.Translate("", ds, format="MEM", width=pw, height=ph, resampleAlg="average" if f > 1 else "nearest")
    _png_de_dataset(gdal, red, destino)
    sx, sy = w / pw, h / ph
    return {"largura": pw, "altura": ph, "largura_original": w, "altura_original": h,
            "georef": [gt[0], gt[1] * sx, gt[2] * sy, gt[3], gt[4] * sx, gt[5] * sy] if georef else None, "aviso": aviso}


def _preparar_pdf(caminho: str, destino: Path, pagina: int = 0) -> dict:
    try:
        import pypdfium2 as pdfium
    except ImportError:
        raise ValueError(idioma.t("Para usar PDF como referência falta uma peça do Vértice (pypdfium2): volte a instalar o programa com o instalador. Em alternativa, exporte a página em PNG ou JPG.")) from None
    pdf = pdfium.PdfDocument(caminho)
    try:
        n = len(pdf)
        pg = pdf[max(0, min(n - 1, int(pagina or 0)))]
        larg_pt, alt_pt = pg.get_size()
        escala = min(LADO_MAX / max(larg_pt, alt_pt), 300 / 72)     # até 300 ppp, no máximo 4096 px
        arr = pg.render(scale=escala, rev_byteorder=True).to_numpy()     # RGB(A), sem precisar do PIL
        gdal = _gdal()
        if not gdal:
            raise ValueError(idioma.t("O GDAL não está disponível neste computador."))
        alt, larg = arr.shape[:2]
        nb = 1 if arr.ndim == 2 else arr.shape[2]
        mem = gdal.GetDriverByName("MEM").Create("", larg, alt, nb, gdal.GDT_Byte)
        for i in range(nb):
            mem.GetRasterBand(i + 1).WriteArray(arr if nb == 1 else arr[:, :, i])
        gdal.GetDriverByName("PNG").CreateCopy(str(destino), mem)
        # 1 pt = 0,3528 mm: a escala do papel ajuda a pôr o PDF à vista no tamanho certo (1:1000 por omissão)
        return {"largura": larg, "altura": alt, "paginas": n, "pagina": int(pagina or 0),
                "mm_por_pixel": (25.4 / 72) / escala, "georef": None, "aviso": ""}
    finally:
        pdf.close()


# ---------------------------------------------------------------- DXF
def _ler_dxf(caminho: str, cache: Path) -> dict:
    import dxf_importar
    mt = Path(caminho).stat().st_mtime
    if cache.is_file():
        try:
            d = json.loads(cache.read_text(encoding="utf-8"))
            if d.get("mtime") == mt:
                return d
        except Exception:  # noqa: BLE001
            pass
    codigo, r = dxf_importar.ler({"conteudo": base64.b64encode(Path(caminho).read_bytes()).decode("ascii")})
    if codigo != 200:
        raise ValueError(r.get("erro") or "Não consegui ler o DXF.")
    d = {"mtime": mt, "camadas": r.get("camadas") or [], "linhas": r.get("linhas") or [], "textos": r.get("textos") or [],
         "extensao": r.get("extensao"), "cortado": bool(r.get("cortado")), "aviso": r.get("aviso") or ""}
    cache.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    return d


# ---------------------------------------------------------------- pedidos
def ler(pedido: dict) -> tuple[int, dict]:
    """{projeto, caminho, pagina?} → a referência pronta: imagem/pdf (tamanho, georref., url) ou dxf (linhas, textos, camadas)."""
    pid = str(pedido.get("projeto") or "")
    caminho = str(pedido.get("caminho") or "")
    pasta = _pasta(pid)
    if not pasta:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    if not caminho or not Path(caminho).is_file():
        return 404, {"erro": idioma.t("O ficheiro não existe (ou não está acessível): {caminho}", caminho=caminho), "falta": True}
    tipo = _tipo(caminho)
    if not tipo:
        return 400, {"erro": idioma.t("Tipo de ficheiro não suportado (imagem, PDF ou DXF).")}
    caminho = str(Path(caminho).resolve())
    ch = _chave(caminho)
    mt = Path(caminho).stat().st_mtime
    base = {"ok": True, "tipo": tipo, "caminho": caminho, "nome": Path(caminho).name, "mtime": mt}
    try:
        if tipo == "dxf":
            return 200, {**base, **_ler_dxf(caminho, pasta / f"{ch}.json")}
        pagina = int(pedido.get("pagina") or 0)
        png = pasta / f"{ch}_{pagina}.png" if tipo == "pdf" else pasta / f"{ch}.png"
        meta = png.with_suffix(".json")
        info = None
        if png.is_file() and meta.is_file():
            try:
                info = json.loads(meta.read_text(encoding="utf-8"))
                if info.get("mtime") != mt:
                    info = None
            except Exception:  # noqa: BLE001
                info = None
        if info is None:
            tmp = png.with_name(f"{png.stem}_{uuid.uuid4().hex[:6]}.png")
            info = _preparar_pdf(caminho, tmp, pagina) if tipo == "pdf" else _preparar_imagem(pid, caminho, tmp)
            tmp.replace(png)
            for extra in png.parent.glob(f"{tmp.stem}*"):
                extra.unlink(missing_ok=True)   # o .aux.xml que o GDAL possa deixar
            info["mtime"] = mt
            meta.write_text(json.dumps(info), encoding="utf-8")
        return 200, {**base, **info, "ficheiro": png.name}
    except ValueError as e:
        return 400, {"erro": str(e)}
    except Exception as e:  # noqa: BLE001
        return 500, {"erro": idioma.t("Não consegui preparar a referência: {erro}", erro=e)}


def recorte(pedido: dict) -> tuple[int, dict]:
    """{projeto, caminho, janela: [x0, y0, x1, y1] em píxeis do ficheiro, largura, altura} → {img}: esse bocado com a
    resolução pedida. O Gabinete usa-o quando se aproxima mais do que o PNG reduzido dá."""
    caminho = str(pedido.get("caminho") or "")
    if not _pasta(str(pedido.get("projeto") or "")) or _tipo(caminho) != "imagem" or not Path(caminho).is_file():
        return 404, {"erro": idioma.t("O ficheiro não existe (ou não está acessível): {caminho}", caminho=caminho)}
    gdal = _gdal()
    try:
        ds = gdal.Open(caminho)
        x0, y0, x1, y1 = (int(v) for v in pedido["janela"])
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, ds.RasterXSize), min(y1, ds.RasterYSize)
        w, h = (max(1, min(int(pedido[k]), LADO_MAX)) for k in ("largura", "altura"))
        if x1 <= x0 or y1 <= y0 or ds.GetRasterBand(1).DataType != gdal.GDT_Byte:
            raise ValueError
        w, h = min(w, x1 - x0), min(h, y1 - y0)
        red = gdal.Translate("", ds, format="MEM", srcWin=[x0, y0, x1 - x0, y1 - y0], width=w, height=h, resampleAlg="average")
        nome = f"/vsimem/recorte_{uuid.uuid4().hex}"
        try:
            jpeg = red.RasterCount in (1, 3) and red.GetRasterBand(1).GetColorTable() is None
            if jpeg:
                gdal.Translate(nome, red, format="JPEG", creationOptions=["QUALITY=90"])
            else:
                _png_de_dataset(gdal, red, nome)
            f = gdal.VSIFOpenL(nome, "rb")
            dados = gdal.VSIFReadL(1, gdal.VSIStatL(nome).size, f)
            gdal.VSIFCloseL(f)
        finally:
            for n in (nome, nome + ".aux.xml"):
                if gdal.VSIStatL(n):
                    gdal.Unlink(n)
        return 200, {"janela": [x0, y0, x1, y1], "img": f"data:image/{'jpeg' if jpeg else 'png'};base64," + base64.b64encode(bytes(dados)).decode("ascii")}
    except Exception:  # noqa: BLE001 — sem o pormenor fica a imagem reduzida
        return 400, {"erro": idioma.t("Pedido inválido.")}


def imagem(q: dict) -> tuple[int, bytes | None]:
    """GET: o PNG preparado ({projeto, ficheiro})."""
    pasta = _pasta(str(q.get("projeto") or ""))
    nome = Path(str(q.get("ficheiro") or "")).name
    if not pasta or not nome.endswith(".png") or not (pasta / nome).is_file():
        return 404, None
    return 200, (pasta / nome).read_bytes()


def escolher(pedido: dict) -> tuple[int, dict]:
    """A janela do Windows para escolher o ficheiro; depois, como ler()."""
    pid = str(pedido.get("projeto") or "")
    if not _pasta(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    if not TRAVA_DIALOGO.acquire(blocking=False):
        return 409, {"erro": idioma.t("A janela de escolha já está aberta (veja a barra de tarefas).")}
    try:
        import tkinter as tk
        from tkinter import filedialog

        raiz = tk.Tk()
        raiz.withdraw()
        raiz.attributes("-topmost", True)
        imagens = " ".join(f"*{e}" for e in TIPOS_IMAGEM)
        caminho = filedialog.askopenfilename(
            parent=raiz, title="Escolher a referência (imagem, PDF ou DXF)",
            initialdir=str(pedido.get("pasta") or "") or str(Path.home()),
            filetypes=[("Imagens, PDF e DXF", f"{imagens} *.pdf *.dxf"), ("Imagens", imagens), ("PDF", "*.pdf"),
                       ("DXF", "*.dxf"), ("Todos os ficheiros", "*.*")])
        raiz.destroy()
    finally:
        TRAVA_DIALOGO.release()
    if not caminho:
        return 200, {"cancelado": True}
    return ler({**pedido, "caminho": caminho})
