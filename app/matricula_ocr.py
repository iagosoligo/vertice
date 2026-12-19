"""Restituir matrícula, fase 3: ler o texto de um PDF digitalizado ou de uma imagem com o reconhecimento de texto (OCR)
do próprio Windows (Windows.Media.Ocr, sem instalar nada), para depois o sigef_matricula.js o passar ao lerTexto.

PDF → páginas em PNG (pypdfium2, também os cifrados sem palavra-passe de abertura; sem ele, o leitor de PDF do próprio
Windows, Windows.Data.Pdf — o Python do instalador 0.8.3 não tem o pypdfium2) → PowerShell com o OCR do Windows →
palavras com a caixa de cada uma → linhas refeitas pela altura (as tabelas de várias colunas ficam numa linha só,
pela ordem da esquerda para a direita). Rota: POST /api/sigef/matricula/ocr {projeto?, nome, dados (base64)}.
"""
import base64
import json
import mimetypes
import os
import re
import subprocess
import struct
import tempfile
import zlib

MAX_BYTES = 60 * 1024 * 1024
MAX_PAGINAS = 30
DPI = 300
# as páginas com a tabela relêem-se nestas resoluções: os erros do OCR mudam de uma para outra e o sigef_matricula.js
# vota lado a lado (ensaio 6.387: 53 → 67 ângulos certos em 85, 76 → 83 distâncias)
DPI_VARIANTES = (225, 250, 275)
_RX_PAR = re.compile(r"\b[Pp]\s?[0-9OoIilLSsZB|]{1,3}\s*[-–.,:]\s*[Pp]\s?[0-9OoIilLSsZB|]{1,3}\b")

_PS = r"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Esperar($op, [Type]$t) { $k = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $k.Wait(-1) | Out-Null; $k.Result }
$lingua = $null
foreach ($l in @('pt-BR', 'pt-PT')) {
  if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported([Windows.Globalization.Language]::new($l))) { $lingua = $l; break } }
if ($lingua) { $motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($lingua)) }
else { $motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (-not $motor) { throw 'Este Windows não tem o reconhecimento de texto (OCR) instalado.' }
$saida = @()
foreach ($caminho in $args) {
  $f = Esperar ([Windows.Storage.StorageFile]::GetFileFromPathAsync($caminho)) ([Windows.Storage.StorageFile])
  $s = Esperar ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $d = Esperar ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($s)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $b = Esperar ($d.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $r = Esperar ($motor.RecognizeAsync($b)) ([Windows.Media.Ocr.OcrResult])
  $p = @()
  foreach ($ln in $r.Lines) { foreach ($w in $ln.Words) {
    $p += ,@($w.Text, [math]::Round($w.BoundingRect.X), [math]::Round($w.BoundingRect.Y), [math]::Round($w.BoundingRect.Width), [math]::Round($w.BoundingRect.Height)) } }
  $saida += ,@{ largura = $b.PixelWidth; altura = $b.PixelHeight; palavras = $p; angulo = $r.TextAngle }
  $s.Dispose()
}
[Console]::OutputEncoding = [Text.Encoding]::UTF8
ConvertTo-Json -Compress -Depth 5 @{ lingua = $lingua; paginas = $saida }
"""


_PS_PDF = r"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.FileRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$metodos = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$asTaskOp = ($metodos | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$asTaskAc = ($metodos | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function Desembrulhar($k) { try { $k.Wait(-1) | Out-Null } catch { $e = $k.Exception; while ($e.InnerException) { $e = $e.InnerException }; throw $e.Message } }
function Esperar($op, [Type]$t) { $k = $asTaskOp.MakeGenericMethod($t).Invoke($null, @($op)); Desembrulhar $k; $k.Result }
function EsperarAcao($ac) { $k = $asTaskAc.Invoke($null, @($ac)); Desembrulhar $k }
$pdfCaminho, $pasta, $dpi, $max, $quais = $args
$f = Esperar ([Windows.Storage.StorageFile]::GetFileFromPathAsync($pdfCaminho)) ([Windows.Storage.StorageFile])
$doc = Esperar ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($f)) ([Windows.Data.Pdf.PdfDocument])
$n = [int]$doc.PageCount
if ($n -gt [int]$max) { [Console]::OutputEncoding = [Text.Encoding]::UTF8; ConvertTo-Json -Compress @{ n = $n; ficheiros = @() }; exit 0 }
if ($quais -eq 'todas') { $ind = 0..($n - 1) } else { $ind = $quais.Split(',') | ForEach-Object { [int]$_ } }
$saida = @()
foreach ($i in $ind) {
  $pg = $doc.GetPage([uint32]$i)
  $k = [double]$dpi / 96.0
  $lado = [math]::Max($pg.Size.Width, $pg.Size.Height) * $k
  if ($lado -gt 9500) { $k = $k * 9500 / $lado }       # o OCR do Windows não aceita mais de 10000 px de lado
  $op = New-Object Windows.Data.Pdf.PdfPageRenderOptions
  $op.DestinationWidth = [uint32][math]::Round($pg.Size.Width * $k)
  $op.DestinationHeight = [uint32][math]::Round($pg.Size.Height * $k)
  $dest = Join-Path $pasta ('p{0:D3}_{1}.png' -f ($i + 1), $dpi)
  [IO.File]::WriteAllBytes($dest, [byte[]]@())         # o OpenAsync só abre ficheiros que já existem
  $s = Esperar ([Windows.Storage.Streams.FileRandomAccessStream]::OpenAsync($dest, [Windows.Storage.FileAccessMode]::ReadWrite)) ([Windows.Storage.Streams.IRandomAccessStream])
  EsperarAcao ($pg.RenderToStreamAsync($s, $op))
  $s.Dispose(); $pg.Dispose()
  $saida += $dest
}
[Console]::OutputEncoding = [Text.Encoding]::UTF8
ConvertTo-Json -Compress @{ n = $n; ficheiros = @($saida) }
"""


def _paginas_png_windows(caminho, pasta, dpi=DPI, so=None):
    """PDF → PNG por página com o leitor de PDF do Windows (Windows.Data.Pdf), quando não há o pypdfium2."""
    ps1 = os.path.join(pasta, "pdf.ps1")
    with open(ps1, "w", encoding="utf-8-sig") as f:
        f.write(_PS_PDF)
    quais = "todas" if so is None else ",".join(str(int(i)) for i in so)
    cp = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", ps1,
                         os.path.normpath(os.path.abspath(caminho)), os.path.normpath(os.path.abspath(pasta)), str(int(dpi)),
                         str(MAX_PAGINAS), quais],
                        capture_output=True, timeout=600, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    out = cp.stdout.decode("utf-8", "replace").strip()
    if cp.returncode != 0 or not out:
        err = cp.stderr.decode("oem" if os.name == "nt" else "utf-8", "replace").strip().splitlines()
        raise RuntimeError("O Windows não conseguiu abrir o PDF: " + (err[0] if err else "sem resposta")
                           + " (com palavra-passe ou estragado?)")
    r = json.loads(out)
    if r["n"] > MAX_PAGINAS:
        raise ValueError(f"O PDF tem {r['n']} páginas; o máximo é {MAX_PAGINAS}.")
    fs = r.get("ficheiros") or []
    return [fs] if isinstance(fs, str) else list(fs)


def _png_cinzento(buf, largura, altura, passo, dest):
    """Grava um PNG de 8 bits em tons de cinzento a partir do buffer do pypdfium2 (sem o PIL)."""
    mv = memoryview(buf)
    linhas = b"".join(b"\x00" + bytes(mv[y * passo:y * passo + largura]) for y in range(altura))
    def bloco(tipo, dados):
        return struct.pack(">I", len(dados)) + tipo + dados + struct.pack(">I", zlib.crc32(tipo + dados) & 0xFFFFFFFF)
    with open(dest, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + bloco(b"IHDR", struct.pack(">IIBBBBB", largura, altura, 8, 0, 0, 0, 0))
                + bloco(b"IDAT", zlib.compress(linhas, 6)) + bloco(b"IEND", b""))


def _paginas_png(caminho, pasta, dpi=DPI, so=None):
    """PDF → PNG por página (pypdfium2); devolve os caminhos. Imagens passam como estão. so: índices das páginas."""
    with open(caminho, "rb") as f:
        inicio = f.read(5)
    if inicio != b"%PDF-":
        return [caminho]
    try:
        import pypdfium2 as pdfium
    except ImportError:
        return _paginas_png_windows(caminho, pasta, dpi, so)
    pdf = pdfium.PdfDocument(caminho)
    try:
        if len(pdf) > MAX_PAGINAS:
            raise ValueError(f"O PDF tem {len(pdf)} páginas; o máximo é {MAX_PAGINAS}.")
        saida = []
        for i in (range(len(pdf)) if so is None else so):
            pg = pdf[i]
            w, h = pg.get_size()
            escala = min(dpi / 72, 9500 / max(w, h))        # o OCR do Windows não aceita mais de 10000 px de lado
            bm = pg.render(scale=escala, grayscale=True)
            dest = os.path.join(pasta, f"p{i + 1:03d}_{dpi}.png")
            _png_cinzento(bm.buffer, bm.width, bm.height, bm.stride, dest)
            bm.close()
            saida.append(dest)
        return saida
    finally:
        pdf.close()


def linhas_das_palavras(palavras):
    """[[texto, x, y, w, h], ...] → linhas de texto: agrupa pela altura do centro (tolerância ~ meia letra)."""
    pal = sorted(palavras, key=lambda p: p[2] + p[4] / 2)
    linhas = []
    for p in pal:
        cy, h = p[2] + p[4] / 2, max(p[4], 1)
        if linhas and abs(cy - linhas[-1]["cy"]) < 0.55 * max(h, linhas[-1]["h"]):
            ln = linhas[-1]
            ln["pal"].append(p)
            n = len(ln["pal"])
            ln["cy"] += (cy - ln["cy"]) / n
            ln["h"] += (h - ln["h"]) / n
        else:
            linhas.append({"cy": cy, "h": h, "pal": [p]})
    texto = []
    for ln in linhas:
        ps = sorted(ln["pal"], key=lambda p: p[1])
        partes, fim = [], None
        for p in ps:
            if fim is not None:
                partes.append("   " if p[1] - fim > 1.2 * ln["h"] else " ")   # espaço largo entre colunas
            partes.append(p[0])
            fim = p[1] + p[3]
        texto.append("".join(partes))
    return texto


def _ocr_imagens(imgs, pasta):
    """Corre o OCR do Windows nas imagens; devolve (lista de textos por imagem, língua)."""
    ps1 = os.path.join(pasta, "ocr.ps1")
    with open(ps1, "w", encoding="utf-8-sig") as f:
        f.write(_PS)
    imgs = [os.path.normpath(os.path.abspath(i)) for i in imgs]       # o StorageFile não aceita "/"
    cp = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", ps1, *imgs],
                        capture_output=True, timeout=900, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    out = cp.stdout.decode("utf-8", "replace").strip()
    if cp.returncode != 0 or not out:
        err = cp.stderr.decode("oem" if os.name == "nt" else "utf-8", "replace").strip().splitlines()
        raise RuntimeError("O reconhecimento de texto do Windows falhou: " + (err[0] if err else "sem resposta"))
    r = json.loads(out)
    pags = r.get("paginas") or []
    if isinstance(pags, dict):
        pags = [pags]
    textos, palavras = [], []
    for p in pags:
        pal = p.get("palavras") or []
        if pal and not isinstance(pal[0], list):       # uma palavra só: o ConvertTo-Json achata
            pal = [pal]
        textos.append("\n".join(linhas_das_palavras(pal)))
        palavras.append(pal)
    return textos, r.get("lingua"), palavras


def ocr_ficheiro(caminho, variantes=True):
    """Texto de um PDF ou de uma imagem: {"texto", "paginas", "lingua", "variantes": [texto das páginas da tabela
    noutras resoluções, ...]}."""
    with tempfile.TemporaryDirectory(prefix="vertice_ocr_") as pasta:
        imgs = _paginas_png(caminho, pasta)
        textos, lingua, palavras = _ocr_imagens(imgs, pasta)
        outras = []
        e_pdf = imgs and imgs[0] != caminho
        tabela = [i for i, t in enumerate(textos) if len(_RX_PAR.findall(t)) >= 3]
        if variantes and e_pdf and tabela:
            for dpi in DPI_VARIANTES:
                vs, _, _ = _ocr_imagens(_paginas_png(caminho, pasta, dpi, so=tabela), pasta)
                outras.append("\n".join(vs))
        figuras = _figuras(imgs, palavras, tabela, caminho, pasta, e_pdf)
    texto = "\n".join(f"--- página {i + 1} ---\n{t}" for i, t in enumerate(textos))
    return {"texto": texto, "paginas": len(textos), "lingua": lingua, "variantes": outras, "figuras": figuras}


_DIG = str.maketrans("OoQDIilL|!SsZzBG", "0000111111552286")
_RX_PALAVRA_PAR = re.compile(r"^[Pp]\s?([0-9OoIilLSsZB|]{1,3})[-–.,:]")
DPI_FIGURA = 150


def _figuras(imgs, palavras, tabela, caminho, pasta, e_pdf):
    """Para conferir à vista: as páginas da tabela (PNG a 150 ppp, em base64) e, por vértice de partida ("P01"), a caixa
    da linha da tabela na página [x, y, largura, altura] em píxeis da figura (até ao par seguinte na mesma linha)."""
    figs = []
    for i in tabela:
        if e_pdf:
            png = _paginas_png(caminho, pasta, DPI_FIGURA, so=[i])[0]
            k = DPI_FIGURA / DPI
        else:
            png, k = imgs[i], 1.0
        with open(png, "rb") as f:
            dados = base64.b64encode(f.read()).decode("ascii")
        pares = [(("P" + m.group(1).translate(_DIG)).upper(), w) for w in palavras[i] for m in [_RX_PALAVRA_PAR.match(str(w[0]))] if m]
        caixas = {}
        for de, w in pares:
            x, y, h = w[1], w[2], w[4]
            direita = [o[1] for _, o in pares if o[1] > x + w[3] and abs((o[2] + o[4] / 2) - (y + h / 2)) < h]
            x2 = min(direita) - 0.3 * h if direita else x + 40 * h
            caixas.setdefault(de, [round(x * k - 4), round((y - 0.4 * h) * k), round((x2 - x) * k + 8), round(1.8 * h * k)])
        tipo = "image/png" if e_pdf else (mimetypes.guess_type(png)[0] or "image/png")
        figs.append({"pagina": i + 1, "tipo": tipo, "png": dados, "caixas": caixas})
    return figs


def ocr_pedido(pedido):
    """Rota: {nome, dados (base64)} → texto lido."""
    try:
        dados = base64.b64decode(str(pedido.get("dados") or ""), validate=False)
    except (ValueError, TypeError):
        return 400, {"erro": "Ficheiro inválido."}
    if not dados or len(dados) > MAX_BYTES:
        return 400, {"erro": "Ficheiro vazio ou maior que 60 MB."}
    ext = os.path.splitext(str(pedido.get("nome") or ""))[1].lower()
    if dados[:5] != b"%PDF-" and ext not in (".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp"):
        return 400, {"erro": "Aceito PDF ou imagem (PNG, JPG, TIF, BMP)."}
    with tempfile.TemporaryDirectory(prefix="vertice_ocr_in_") as pasta:
        arq = os.path.join(pasta, "entrada" + (".pdf" if dados[:5] == b"%PDF-" else ext))
        with open(arq, "wb") as f:
            f.write(dados)
        try:
            return 200, ocr_ficheiro(arq)
        except (RuntimeError, ValueError) as e:
            return 400, {"erro": str(e)}
        except Exception as e:  # noqa: BLE001 — PDF estragado, palavra-passe, etc.
            return 400, {"erro": f"Não consegui ler o ficheiro: {e}"}


if __name__ == "__main__":       # python matricula_ocr.py ficheiro.pdf → texto
    import sys
    sys.stdout.reconfigure(encoding="utf-8")
    print(ocr_ficheiro(sys.argv[1])["texto"])
