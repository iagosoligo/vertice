"""Testes dos formatos de nuvens (nuvem_formatos.py) e do processar.py com eles e sem classificar: E57, PLY, PCD e
texto (XYZ/TXT/CSV) feitos pelo próprio PDAL, numa pasta temporária."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

AMB = None


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


def pontos(n=3000, cor8=True):
    rng = np.random.default_rng(7)
    a = np.zeros(n, dtype=[("X", "f8"), ("Y", "f8"), ("Z", "f8"), ("Intensity", "u2"), ("Red", "u2"), ("Green", "u2"),
                           ("Blue", "u2")])
    a["X"] = -24000 + rng.random(n) * 40
    a["Y"] = 209000 + rng.random(n) * 40
    a["Z"] = 50 + rng.random(n) * 0.2
    a["Intensity"] = rng.integers(100, 60000, n)
    m = 255 if cor8 else 65535
    a["Red"], a["Green"], a["Blue"] = rng.integers(0, m + 1, n), m, 0
    return a


def gravar(a, destino, escritor):
    import pdal
    pdal.Pipeline(json.dumps({"pipeline": [{"type": escritor, "filename": str(destino)}]}), arrays=[a]).execute()


def ler(caminho):
    import pdal
    p = pdal.Pipeline(json.dumps({"pipeline": [str(caminho)]}))
    p.execute()
    return p.arrays[0], p.metadata


class Formatos(unittest.TestCase):
    def setUp(self):
        import nuvem_formatos
        self.F = nuvem_formatos
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_aceites(self):
        for n in ("a.las", "A.LAZ", "b.e57", "c.ptx", "d.pts", "e.ply", "f.pcd", "g.xyz", "h.txt", "i.csv"):
            self.assertTrue(self.F.aceite(n), n)
        self.assertFalse(self.F.aceite("x.dxf"))
        self.assertFalse(self.F.precisa_conversao("a.laz"))
        self.assertTrue(self.F.precisa_conversao("b.E57"))

    def test_e57_ply_pcd(self):
        a = pontos()
        for ext, esc in ((".e57", "writers.e57"), (".ply", "writers.ply"), (".pcd", "writers.pcd")):
            ent, sai = self.d / f"n{ext}", self.d / f"n{ext}.laz"
            gravar(a, ent, esc)
            n = self.F.converter_para_laz(ent, sai, 3763, avisar=lambda *_: None)
            self.assertEqual(n, len(a), ext)
            b, meta = ler(sai)
            self.assertAlmostEqual(float(b["X"].min()), float(a["X"].min()), delta=0.05)   # o PLY/PCD de ensaio vão em texto e o E57 em float32
            self.assertGreater(int(b["Green"].max()), 255, f"{ext}: cores de 8 bits passam a 16")
            self.assertIn("3763", json.dumps(meta), f"{ext}: sistema de coordenadas gravado")

    def test_cores_de_16_bits_ficam(self):
        a = pontos(cor8=False)
        gravar(a, self.d / "n.ply", "writers.ply")
        self.F.converter_para_laz(self.d / "n.ply", self.d / "n.laz", None, avisar=lambda *_: None)
        b, _ = ler(self.d / "n.laz")
        self.assertEqual(int(b["Green"].max()), 65535)

    def test_texto_sem_cabecalho(self):
        a = pontos(500)
        casos = {"n3.xyz": ("%.3f %.3f %.3f", ["X", "Y", "Z"], " "),
                 "n4.txt": ("%.3f\t%.3f\t%.3f\t%d", ["X", "Y", "Z", "Intensity"], "\t"),
                 "n6.csv": ("%.3f,%.3f,%.3f,%d,%d,%d", ["X", "Y", "Z", "Red", "Green", "Blue"], ","),
                 "n7.txt": ("%.3f;%.3f;%.3f;%d;%d;%d;%d", ["X", "Y", "Z", "Intensity", "Red", "Green", "Blue"], ";")}
        for nome, (fmt, cols, sep) in casos.items():
            np.savetxt(self.d / nome, np.c_[tuple(a[c] for c in cols)], fmt=fmt)
            self.assertEqual(self.F.leitor_texto(self.d / nome)["separator"], sep, nome)
            n = self.F.converter_para_laz(self.d / nome, self.d / f"{nome}.laz", 3763, avisar=lambda *_: None)
            self.assertEqual(n, 500, nome)
            b, _ = ler(self.d / f"{nome}.laz")
            self.assertAlmostEqual(float(b["Z"].max()), float(a["Z"].max()), places=2, msg=nome)
            if "Red" in cols:
                self.assertGreater(int(b["Green"].max()), 255, nome)

    def test_texto_com_cabecalho_e_total(self):
        a = pontos(200)
        linhas = ["200", "//X,Y,Z,R,G,B"] + [f"{p['X']:.3f},{p['Y']:.3f},{p['Z']:.3f},{p['Red']},{p['Green']},{p['Blue']}" for p in a]
        (self.d / "h.csv").write_text("\n".join(linhas), "utf-8")
        op = self.F.leitor_texto(self.d / "h.csv")
        self.assertEqual(op["header"], "X,Y,Z,Red,Green,Blue")
        self.assertEqual(op["skip"], 2)
        self.assertEqual(self.F.converter_para_laz(self.d / "h.csv", self.d / "h.laz", None, avisar=lambda *_: None), 200)

    def test_texto_que_nao_se_percebe(self):
        (self.d / "c5.xyz").write_text("1 2 3 4 5\n6 7 8 9 10\n", "utf-8")
        with self.assertRaisesRegex(ValueError, "5 colunas"):
            self.F.leitor_texto(self.d / "c5.xyz")
        (self.d / "v.csv").write_text("1,5;2,5;3,5\n", "utf-8")
        with self.assertRaisesRegex(ValueError, "vírgula decimal"):
            self.F.leitor_texto(self.d / "v.csv")
        (self.d / "s.csv").write_text("a,b,c\n1,2,3\n", "utf-8")
        with self.assertRaisesRegex(ValueError, "X, Y e Z"):
            self.F.leitor_texto(self.d / "s.csv")
        (self.d / "vazio.xyz").write_text("\n\n", "utf-8")
        with self.assertRaisesRegex(ValueError, "vazio"):
            self.F.leitor_texto(self.d / "vazio.xyz")


class ProcessarFormatos(unittest.TestCase):
    """O processar.py a correr de verdade (subprocesso) com um E57 e com a opção de não classificar."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def correr(self, entrada, *extra):
        r = subprocess.run([sys.executable, "-u", str(AMB.raiz / "app" / "processar.py"), str(entrada), "--tipo", "tls",
                            "--nome", "ensaio", "--pasta", str(self.d / "saida"), *extra],
                           capture_output=True, text=True, encoding="utf-8", errors="replace")
        self.assertEqual(r.returncode, 0, r.stdout[-2000:] + r.stderr[-2000:])
        return r.stdout

    def test_e57_classificado(self):
        gravar(pontos(), self.d / "n.e57", "writers.e57")
        out = self.correr(self.d / "n.e57")
        self.assertIn("Conversão", out)
        b, _ = ler(self.d / "saida" / "ensaio.copc.laz")
        self.assertEqual(len(b), 3000)
        self.assertIn(2, set(np.unique(b["Classification"])))                     # há solo
        self.assertEqual([f.name for f in (self.d / "saida").iterdir() if "a_converter" in f.name], [])
        ficha = json.loads((self.d / "saida" / "ensaio.json").read_text("utf-8"))
        self.assertTrue(ficha["origem"].endswith("n.e57"))
        self.assertTrue(ficha["classificada"])

    def test_sem_classificar(self):
        a = pontos()
        gravar(a, self.d / "n.las", "writers.las")
        out = self.correr(self.d / "n.las", "--sem-classificar")
        self.assertIn("sem classificar", out)
        b, _ = ler(self.d / "saida" / "ensaio.copc.laz")
        self.assertEqual(len(b), 3000)                                             # nem o ruído sai
        self.assertNotIn(2, set(np.unique(b["Classification"])))
        self.assertFalse(json.loads((self.d / "saida" / "ensaio.json").read_text("utf-8"))["classificada"])


    def test_sem_classificar_com_untwine(self):
        import processar
        if not processar.caminho_untwine():
            self.skipTest("sem o untwine")
        gravar(pontos(), self.d / "n.ply", "writers.ply")
        out = self.correr(self.d / "n.ply", "--sem-classificar", "--untwine")
        self.assertIn("untwine", out)
        b, _ = ler(self.d / "saida" / "ensaio.copc.laz")
        self.assertEqual(len(b), 3000)
        self.assertEqual([f.name for f in (self.d / "saida").iterdir()], ["ensaio.copc.laz", "ensaio.json"])

if __name__ == "__main__":
    unittest.main()
