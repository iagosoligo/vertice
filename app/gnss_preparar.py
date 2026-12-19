r"""gnss_preparar.py — Prepara o separador GNSS num computador (corre-se uma vez; precisa de internet).

    python gnss_preparar.py --tudo        (ou --rtklib, --crx2rnx, --antex, --rbmc, --vemos)

- RTKLIB-EX (rtklibexplorer, licença BSD-2): rnx2rtkp.exe e convbin.exe (e as DLL ao lado) → app\gnss_bin\
- RNXCMP da GSI (crx2rnx, para os RINEX Hatanaka .crx)                                    → app\gnss_bin\
- ANTEX do IGS (igs20.atx, modelos das antenas)                                            → cache do GNSS
- Lista da RBMC com as coordenadas oficiais (descritivos do IBGE)                         → app\gnss_dados\rbmc.json
A lista da ReNEP já vem com o programa (gnss_renep.json). O gnss_bin e o gnss_dados ficam fora do git; o portátil
e o instalador copiam a pasta app inteira, por isso levam-nos se já estiverem preparados.
"""
import argparse
import shutil
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

import gnss_descargas
import gnss_estacoes
import gnss_vemos

PASTA_BIN = Path(__file__).resolve().parent / "gnss_bin"
URL_RTKLIB = "https://github.com/rtklibexplorer/RTKLIB/releases/download/v2.5.1/RTKLIB_EX_2.5.1.zip"
URL_RNXCMP = "https://terras.gsi.go.jp/ja/crx2rnx/RNXCMP_4.2.0_Windows_mingw_64bit.zip"
EXES_RTKLIB = ("rnx2rtkp.exe", "convbin.exe")


def ferramentas():
    antex = gnss_descargas.PASTA_CACHE / "antex" / "igs20.atx"
    return {"rnx2rtkp": (PASTA_BIN / "rnx2rtkp.exe").is_file(), "convbin": (PASTA_BIN / "convbin.exe").is_file(),
            "crx2rnx": (PASTA_BIN / "crx2rnx.exe").is_file(), "antex": antex.is_file(),
            "rbmc": gnss_estacoes.ARQ_RBMC.is_file(), "renep": gnss_estacoes.ARQ_RENEP.is_file(),
            "vemos": gnss_vemos.ARQ_VEMOS.is_file()}


def _copiar(z, membro, nome):
    PASTA_BIN.mkdir(parents=True, exist_ok=True)
    with z.open(membro) as o, (PASTA_BIN / nome).open("wb") as d:
        shutil.copyfileobj(o, d)


def extrair_rtklib(zip_path):
    """Copia rnx2rtkp.exe, convbin.exe e as DLL da mesma pasta (em qualquer subpasta do zip)."""
    copiados = []
    with zipfile.ZipFile(zip_path) as z:
        nomes = [m for m in z.namelist() if not m.endswith("/")]
        pastas = {m.rsplit("/", 1)[0] if "/" in m else "" for m in nomes if m.rsplit("/", 1)[-1].lower() in EXES_RTKLIB}
        for m in nomes:
            base = m.rsplit("/", 1)[-1]
            pasta = m.rsplit("/", 1)[0] if "/" in m else ""
            if base.lower() in EXES_RTKLIB or (pasta in pastas and base.lower().endswith(".dll")):
                _copiar(z, m, base.lower())
                copiados.append(base.lower())
    if not any(c in copiados for c in EXES_RTKLIB):
        raise ValueError("O zip do RTKLIB-EX não tem o rnx2rtkp.exe.")
    return copiados


def extrair_crx2rnx(zip_path):
    copiados = []
    with zipfile.ZipFile(zip_path) as z:
        for m in z.namelist():
            base = m.rsplit("/", 1)[-1]
            if base.lower() == "crx2rnx.exe":
                _copiar(z, m, "crx2rnx.exe")
                copiados.append("crx2rnx.exe")
                break
    if not copiados:
        raise ValueError("O zip do RNXCMP não tem o CRX2RNX.exe.")
    return copiados


def _baixar_zip(url):
    tmp = Path(tempfile.mkdtemp(prefix="vertice_gnss_"))
    destino = tmp / url.rsplit("/", 1)[-1]
    print("A descarregar", url)
    with urllib.request.urlopen(url, timeout=120) as r, destino.open("wb") as f:
        shutil.copyfileobj(r, f)
    return destino


def descarregar_vemos(abrir_url=urllib.request.urlopen):
    """O modelo de velocidades VEMOS2022 do SIRGAS → app/gnss_dados/VEMOS2022.TXT."""
    arq = gnss_vemos.ARQ_VEMOS
    arq.parent.mkdir(parents=True, exist_ok=True)
    with abrir_url(gnss_vemos.URL_VEMOS, timeout=60) as r:
        dados = r.read()
    parcial = arq.with_name(arq.name + ".parcial")
    parcial.write_bytes(dados)
    parcial.replace(arq)
    return arq


def main(argv=None):
    ap = argparse.ArgumentParser(description="Prepara o separador GNSS do Vértice.")
    for o in ("rtklib", "crx2rnx", "antex", "rbmc", "vemos", "tudo"):
        ap.add_argument("--" + o, action="store_true")
    a = ap.parse_args(argv)
    if not any((a.rtklib, a.crx2rnx, a.antex, a.rbmc, a.vemos, a.tudo)):
        ap.print_help()
        return 1
    erros = 0
    passos = [("rtklib", lambda: print("RTKLIB-EX:", ", ".join(extrair_rtklib(_baixar_zip(URL_RTKLIB))))),
              ("crx2rnx", lambda: print("RNXCMP:", ", ".join(extrair_crx2rnx(_baixar_zip(URL_RNXCMP))))),
              ("antex", lambda: print("ANTEX:", gnss_descargas.descarregar([gnss_descargas.ficheiro_antex()])[0])),
              ("rbmc", lambda: print("RBMC:", gnss_estacoes.atualizar_rbmc())),
              ("vemos", lambda: print("VEMOS:", descarregar_vemos()))]
    for nome, fazer in passos:
        if a.tudo or getattr(a, nome):
            try:
                fazer()
            except Exception as e:  # noqa: BLE001
                erros += 1
                print(f"ERRO em {nome}: {e}")
    print("Estado:", ferramentas())
    return 1 if erros else 0


if __name__ == "__main__":
    sys.exit(main())
