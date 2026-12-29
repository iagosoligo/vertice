r"""correr.py — corre todos os testes do Vértice: geometria (node) e Python (SIGEF, obra, interface no browser).

    python testes\correr.py            tudo (uns 30 s)
    python testes\correr.py --rapido   sem os testes no browser

Tudo corre numa cópia temporária do programa (ver ambiente.py): os projetos e os contadores do SIGEF verdadeiros
nunca são tocados. Sai com código 0 se tudo passou."""
import os
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

AQUI = Path(__file__).resolve().parent


def node():
    for c in (shutil.which("node"), Path(sys.executable).parent / "node.exe", Path(sys.prefix) / "node.exe"):
        if c and Path(c).is_file():
            return str(c)
    return None


def main():
    rapido = "--rapido" in sys.argv
    import warnings
    warnings.filterwarnings("ignore", category=FutureWarning, module="osgeo")   # aviso do GDAL, não é nosso
    os.environ.setdefault("PYTHONIOENCODING", "utf-8")
    ok = True
    print("== Geometria (node --test)", flush=True)
    n = node()
    if not n:
        print("   node não encontrado: testes da geometria saltados.")
    else:
        ok &= subprocess.call([n, "--test", "--test-reporter=dot", str(AQUI / "geo.test.js"),
                                 str(AQUI / "idioma.test.js"), str(AQUI / "manual.test.js")]) == 0
    print("\n== Python (unittest)", flush=True)
    nomes = ["test_idioma", "test_sigef", "test_voos", "test_trajetoria", "test_gnss", "test_gnss_base", "test_gnss_opcoes", "test_gnss_rover", "test_gnss_rtk", "test_gnss_satelites", "test_gnss_partes", "test_gnss_vizinhas", "test_gnss_sugestoes", "test_gnss_rede", "test_geoide", "test_redes", "test_redes_monografias", "test_ia", "test_nuvem_formatos", "test_planta_nuvem", "test_pilhas", "test_orto_cad", "test_orto_nuvem", "test_perfis"] + ([] if rapido else ["test_interface"])
    sys.path.insert(0, str(AQUI))
    suite = unittest.defaultTestLoader.loadTestsFromNames(nomes)
    ok &= unittest.TextTestRunner(verbosity=1).run(suite).wasSuccessful()
    print("\nTUDO BEM." if ok else "\nHÁ TESTES A FALHAR (ver acima).")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
