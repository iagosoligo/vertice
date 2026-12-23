r"""gnss_preparar.py — Prepara o separador GNSS num computador (uma vez; precisa de internet).

A página do GNSS prepara sozinha o que faltar, ao abrir (preparar_falta, /api/gnss/preparar). À mão:
    python gnss_preparar.py --falta       (só o que falta; o montar_portatil.bat corre-o antes de copiar)

    python gnss_preparar.py --tudo        (ou --rtklib, --crx2rnx, --antex, --rbmc, --vemos, --geoide)

- RTKLIB-EX (rtklibexplorer, licença BSD-2): rnx2rtkp.exe e convbin.exe (e as DLL ao lado) → app\gnss_bin\
- RNXCMP da GSI (crx2rnx, para os RINEX Hatanaka .crx)                                    → app\gnss_bin\
- ANTEX do IGS (igs20.atx, modelos das antenas)                                            → cache do GNSS
- Lista da RBMC com as coordenadas oficiais (descritivos do IBGE)                         → app\gnss_dados\rbmc.json
- Modelos de geoide do IBGE e da DGT (geoide.py)                                          → app\gnss_dados\geoide\
A lista da ReNEP já vem com o programa (gnss_renep.json). O gnss_bin e o gnss_dados ficam fora do git; o portátil
e o instalador copiam a pasta app inteira, por isso levam-nos se já estiverem preparados.
"""
import argparse
import os
import shutil
import sys
import tempfile
import threading
import urllib.request
import zipfile
from pathlib import Path

import geoide
import gnss_descargas
import gnss_estacoes
import gnss_vemos
import idioma

PASTA_BIN = Path(__file__).resolve().parent / "gnss_bin"
URL_RTKLIB = "https://github.com/rtklibexplorer/RTKLIB/releases/download/v2.5.1/RTKLIB_EX_2.5.1.zip"
URL_RNXCMP = "https://terras.gsi.go.jp/ja/crx2rnx/RNXCMP_4.2.0_Windows_mingw_64bit.zip"
EXES_RTKLIB = ("rnx2rtkp.exe", "convbin.exe")
# o que cada ferramenta precisa: chave de ferramentas() → passo
PASSO_DE = {"rnx2rtkp": "rtklib", "crx2rnx": "crx2rnx", "antex": "antex", "rbmc": "rbmc", "vemos": "vemos", "geoide": "geoide"}
_TRINCO = threading.Lock()


def ferramentas():
    antex = gnss_descargas.PASTA_CACHE / "antex" / "igs20.atx"
    return {"rnx2rtkp": (PASTA_BIN / "rnx2rtkp.exe").is_file(), "convbin": (PASTA_BIN / "convbin.exe").is_file(),
            "crx2rnx": (PASTA_BIN / "crx2rnx.exe").is_file(), "antex": antex.is_file(),
            "rbmc": gnss_estacoes.ARQ_RBMC.is_file(), "renep": gnss_estacoes.ARQ_RENEP.is_file(),
            "vemos": gnss_vemos.ARQ_VEMOS.is_file(), "geoide": geoide.pronto()}


def _copiar(z, membro, nome):
    PASTA_BIN.mkdir(parents=True, exist_ok=True)
    parcial = PASTA_BIN / (nome + ".parcial")            # um .exe cortado a meio não pode parecer pronto
    with z.open(membro) as o, parcial.open("wb") as d:
        shutil.copyfileobj(o, d)
    parcial.replace(PASTA_BIN / nome)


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


def _antex():
    r = gnss_descargas.descarregar([gnss_descargas.ficheiro_antex()])[0]
    if r["estado"] != "ok":
        raise OSError(r["erro"])
    return r["ficheiro"]


def _rbmc():
    r = gnss_estacoes.atualizar_rbmc()
    if not r["ok"]:
        raise OSError(idioma.t("não veio nenhuma estação do IBGE"))
    return r


PASSOS = {"rtklib": lambda: ", ".join(extrair_rtklib(_baixar_zip(URL_RTKLIB))),
          "crx2rnx": lambda: ", ".join(extrair_crx2rnx(_baixar_zip(URL_RNXCMP))),
          "antex": _antex, "rbmc": _rbmc, "vemos": descarregar_vemos,
          "geoide": lambda: ", ".join(geoide.preparar(m).name for m in geoide.FONTES)}


def em_falta():
    f = ferramentas()
    return [k for k in PASSO_DE if not f[k]]


def preparar_falta():
    """Descarrega só o que falta. Um passo que falha não para os outros. Dois pedidos ao mesmo tempo: o segundo espera e já
    encontra tudo feito. Devolve {falta: [...], erros: {chave: razão}}."""
    erros = {}
    if os.environ.get("VERTICE_SEM_PREPARAR"):           # os testes não vão à internet
        return {"falta": em_falta(), "erros": erros}
    with _TRINCO:
        for k in em_falta():
            try:
                PASSOS[PASSO_DE[k]]()
            except Exception as e:  # noqa: BLE001 — sem rede, 404, zip estragado: fica a razão
                erros[k] = str(getattr(e, "reason", None) or e)
        return {"falta": em_falta(), "erros": erros}


def main(argv=None):
    ap = argparse.ArgumentParser(description="Prepara o separador GNSS do Vértice.")
    for o in ("rtklib", "crx2rnx", "antex", "rbmc", "vemos", "geoide", "tudo", "falta"):
        ap.add_argument("--" + o, action="store_true")
    a = ap.parse_args(argv)
    if a.falta:
        r = preparar_falta()
        for k, e in r["erros"].items():
            print(f"ERRO em {k}: {e}")
        print("Estado:", ferramentas())
        return 1 if r["falta"] else 0
    if not any((a.rtklib, a.crx2rnx, a.antex, a.rbmc, a.vemos, a.geoide, a.tudo)):
        ap.print_help()
        return 1
    erros = 0
    for nome, fazer in PASSOS.items():
        if a.tudo or getattr(a, nome):
            try:
                print(f"{nome}:", fazer())
            except Exception as e:  # noqa: BLE001
                erros += 1
                print(f"ERRO em {nome}: {e}")
    print("Estado:", ferramentas())
    return 1 if erros else 0


if __name__ == "__main__":
    sys.exit(main())
