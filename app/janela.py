"""
janela.py — Abre o Vértice numa janela própria do Windows.

Prepara o ambiente do Python (bibliotecas do PDAL, dados de projeções), arranca o
servidor numa porta livre e mostra o programa numa janela nativa, com o motor do
Edge (WebView2), sem barra de endereço. Fechar a janela desliga tudo.

Uso: pythonw.exe app\\janela.py          (sem consola; é o que os atalhos usam)
     python app\\janela.py --debug       (com consola e ferramentas de programador, F12)
     ... janela.py --gpu-integrada          (não pede a placa gráfica dedicada; poupa bateria)
"""

import os
import sys
import threading
import time
from pathlib import Path

NOME = "Vértice"
PASTA_APP = Path(__file__).resolve().parent
ICONE = PASTA_APP / "vertice.ico"
DEBUG = "--debug" in sys.argv
GPU_INTEGRADA = "--gpu-integrada" in sys.argv or (os.environ.get("VERTICE_GPU") or os.environ.get("CONSULTOP_GPU", "")).lower() == "integrada"
OPCAO_GPU = "--force_high_performance_gpu"   # opção do Chromium: em portáteis com duas placas, usa a dedicada


# ---------- Registo (sem consola, os erros vão para um arquivo) ----------
if not DEBUG and (sys.stdout is None or Path(sys.executable).name.lower() == "pythonw.exe"):
    registo = open(PASTA_APP / "registo.txt", "a", encoding="utf-8", buffering=1)
    sys.stdout = sys.stderr = registo
print(f"\n--- {time.strftime('%Y-%m-%d %H:%M:%S')} {NOME} a arrancar ---")


# ---------- Ambiente do Python (o que o "conda activate" faria) ----------
def preparar_ambiente():
    prefixo = Path(sys.prefix)
    pastas = [prefixo, prefixo / "Library" / "mingw-w64" / "bin", prefixo / "Library" / "usr" / "bin",
              prefixo / "Library" / "bin", prefixo / "Scripts", prefixo / "bin"]
    existentes = [str(p) for p in pastas if p.is_dir()]
    os.environ["PATH"] = os.pathsep.join(existentes + [os.environ.get("PATH", "")])
    for p in existentes:
        try:
            os.add_dll_directory(p)
        except (AttributeError, OSError):
            pass
    proj = prefixo / "Library" / "share" / "proj"
    if proj.is_dir():
        os.environ.setdefault("PROJ_DATA", str(proj))
        os.environ.setdefault("PROJ_LIB", str(proj))
    gdal = prefixo / "Library" / "share" / "gdal"
    if gdal.is_dir():
        os.environ.setdefault("GDAL_DATA", str(gdal))
    os.environ.setdefault("CONDA_PREFIX", str(prefixo))


def nao_preparado():
    """Cópia portátil ainda não preparada neste computador? A preparação (conda-unpack)
    tem de correr com o Python parado, por isso é feita pelo .bat ou pelo instalador."""
    prefixo = Path(sys.prefix)
    return (prefixo / "Scripts" / "conda-unpack.exe").exists() and not (prefixo / ".preparado").exists()


# ---------- Ícone da janela (Windows) ----------
def aplicar_icone(titulo):
    if os.name != "nt" or not ICONE.exists():
        return
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    user32.FindWindowW.restype = wintypes.HWND
    user32.LoadImageW.restype = wintypes.HANDLE
    user32.LoadImageW.argtypes = [wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT,
                                  ctypes.c_int, ctypes.c_int, wintypes.UINT]
    user32.SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    for _ in range(40):  # a janela pode demorar um pouco a existir
        hwnd = user32.FindWindowW(None, titulo)
        if hwnd:
            break
        time.sleep(0.1)
    else:
        return
    IMAGE_ICON, LR_LOADFROMFILE, WM_SETICON = 1, 0x10, 0x80
    for tipo, tamanho in ((0, 16), (1, 32)):  # ICON_SMALL, ICON_BIG
        h = user32.LoadImageW(None, str(ICONE), IMAGE_ICON, tamanho, tamanho, LR_LOADFROMFILE)
        if h:
            user32.SendMessageW(hwnd, WM_SETICON, tipo, h)


# ---------- Placa gráfica dedicada ----------
def pedir_gpu_dedicada():
    """O visualizador 3D (Potree, WebGL) corre no motor do Edge (WebView2), que por defeito fica na
    placa integrada. Pede-se a dedicada por dois caminhos, para valer qualquer que seja a versão:
    a variável de ambiente oficial do WebView2 e as opções que o próprio pywebview passa ao motor."""
    if GPU_INTEGRADA:
        print("Placa gráfica: a integrada (pedido com --gpu-integrada).")
        return
    atual = os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "")
    if OPCAO_GPU not in atual:
        # leva também a opção que o pywebview usa, caso a variável substitua as dele
        os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = " ".join(
            v for v in (atual, "--disable-features=ElasticOverscroll", OPCAO_GPU) if v)


def acrescentar_opcao_pywebview():
    """Nas versões do pywebview que montam as opções numa função, junta-lhes a da placa dedicada."""
    if GPU_INTEGRADA:
        return
    try:
        from webview.platforms import webview2core
        classe = webview2core.WebView2Core
        original = classe._build_browser_args
        if getattr(original, "_consultop", False):
            return

        def com_gpu(self):
            args = original(self)
            return args if OPCAO_GPU in args else f"{args} {OPCAO_GPU}"
        com_gpu._consultop = True
        classe._build_browser_args = com_gpu
    except Exception:
        pass   # versão antiga do pywebview: fica só a variável de ambiente


LER_PLACA_JS = """(() => { try {
  const c = document.createElement('canvas'), gl = c.getContext('webgl2') || c.getContext('webgl');
  if (!gl) return 'sem WebGL';
  const e = gl.getExtension('WEBGL_debug_renderer_info');
  return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
} catch (err) { return 'desconhecida: ' + err; } })()"""


def registar_placa(janela):
    """Escreve no registo a placa que o WebGL está mesmo a usar (para confirmar a dedicada)."""
    for _ in range(10):
        time.sleep(2)
        try:
            placa = janela.evaluate_js(LER_PLACA_JS)
            if placa:
                print(f"Placa gráfica do visualizador: {placa}")
                return
        except Exception:
            pass


ESPERA = """<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;height:100vh;display:flex;align-items:center;
justify-content:center;background:#1c2126;color:#e6e8ea;font:15px 'Segoe UI',Arial,sans-serif">
<div style="text-align:center"><svg width="72" height="72" style="display:block;margin:0 auto 12px" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" role="img" aria-label="Vértice"><rect x="140" y="273.0" width="744" height="30" rx="15.0" fill="#f2c200"/><polygon points="190.5,288.0 309.5,288.0 512.0,619.2 714.5,288.0 833.5,288.0 512.0,758.4" fill="#f2c200"/><circle cx="512" cy="730" r="82" fill="#f2c200"/></svg><p style="font-size:24px;font-weight:600;margin:0 0 2px">Vértice</p><p style="color:#f2c200;font-style:italic;margin:0 0 12px">o ponto onde tudo começa</p>
<p id="m" style="color:#9aa3ab;margin:0">A arrancar...</p></div></body></html>"""


def main():
    preparar_ambiente()
    pedir_gpu_dedicada()
    if os.name == "nt":
        try:  # a barra de tarefas mostra o ícone desta janela e não o do Python
            import ctypes
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("Vertice.App")
        except Exception:
            pass

    import webview

    acrescentar_opcao_pywebview()
    if hasattr(webview, "settings"):
        webview.settings["ALLOW_DOWNLOADS"] = True  # para a exportação dos CSV
    janela = webview.create_window(NOME, html=ESPERA, width=1400, height=900, min_size=(900, 600))
    estado = {"servidor": None}

    def ao_fechar():
        """Com a fila de processamento a correr, pergunta antes de fechar (fechar pára a fila)."""
        try:
            import fila
            n = fila.pendentes()
        except Exception:
            return True
        if not n or os.name != "nt":
            return True
        import ctypes
        texto = (f"A fila de processamento ainda tem {n} nuvem(ns) por fazer.\n\nSe fechar o Vértice, a fila pára "
                 "(a que está a meio recomeça do princípio quando o abrir de novo).\n\nFechar mesmo assim?")
        # MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2 | MB_TOPMOST → 6 = Sim
        return ctypes.windll.user32.MessageBoxW(None, texto, NOME, 0x4 | 0x30 | 0x100 | 0x40000) == 6

    try:
        janela.events.closing += ao_fechar
    except Exception:
        pass   # versão antiga do pywebview: fecha sem perguntar

    def arrancar():
        try:
            if nao_preparado():
                print("Aviso: Python portátil ainda não preparado; abra pelo 'Vertice.bat'.")
            sys.path.insert(0, str(PASTA_APP))
            import servidor

            srv, porta = servidor.criar_servidor()
            estado["servidor"] = srv
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            print(f"Servidor em http://localhost:{porta}/")
            janela.load_url(f"http://localhost:{porta}/")
            aplicar_icone(NOME)
            threading.Thread(target=registar_placa, args=(janela,), daemon=True).start()
        except Exception as e:  # mostrar o erro na própria janela
            print("Erro ao arrancar:", repr(e))
            texto = str(e).replace("\\", "/").replace("'", " ")
            janela.evaluate_js(f"document.getElementById('m').textContent='Erro ao arrancar: {texto}'")

    # sem modo privado: as sessões (ex.: login gov.br e consulta no SIGEF) e as preferências das páginas ficam
    # guardadas de um arranque para o outro, numa pasta do utilizador (não vai no instalador)
    pasta_navegador = Path(os.environ.get("APPDATA") or Path.home()) / "Vertice" / "navegador"
    try:
        pasta_navegador.mkdir(parents=True, exist_ok=True)
        webview.start(arrancar, debug=DEBUG, private_mode=False, storage_path=str(pasta_navegador))
    except TypeError:          # pywebview antigo, sem estas opções
        webview.start(arrancar, debug=DEBUG)

    if estado["servidor"]:
        estado["servidor"].shutdown()
    print("Programa fechado.")


if __name__ == "__main__":
    main()
