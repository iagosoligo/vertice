"""test_geoide.py — A altitude pelo geoide (geoide.py) com grelhas inventadas, e a sua entrada nas saídas do GNSS.
Com as grelhas oficiais preparadas (gnss_preparar.py --geoide), confere também Portugal com a tabela da ReNEP.
Correr: python testes/correr.py"""
import io
import json
import sys
import tempfile
import unittest
import zipfile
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


def _zip(**ficheiros):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        for n, t in ficheiros.items():
            z.writestr(n + ".txt", t)
    return b.getvalue()


def _grade(f, lon0=300.0, lat0=-10.0, nl=60, nc=60, passo=0.25):
    """Como as do IBGE: lon 0–360, de norte para sul."""
    return "".join(f"{lon0 + j * passo:.7f} {lat0 + i * passo:.7f} {f(lat0 + i * passo, lon0 + j * passo - 360):.4f}\n"
                   for i in range(nl - 1, -1, -1) for j in range(nc))


class Geoide(unittest.TestCase):
    def setUp(self):
        import geoide as G
        self.G, self.orig = G, G.PASTA
        G.PASTA = Path(tempfile.mkdtemp(dir=AMB.tmp))
        G._memoria.clear()

        def ler(url):
            if "poligono" in url:
                return _zip(polig_SANTANA="-56 -1\n-56 1\n-54 1\n-54 -1\n-56 -1\n")
            v = 100.0 if "SANTANA" in url else 0.0
            v += 1.0 if "2020" in url else 0.0
            return _zip(fator=_grade(lambda la, lo: v + 2 * la + lo), incerteza=_grade(lambda la, lo: 0.06))
        self.ler = ler
        G.preparar("hgeoHNOR2025", ler)

    def tearDown(self):
        self.G.PASTA = self.orig
        self.G._memoria.clear()

    def test_ondulacao(self):
        r = self.G.ondulacoes([-5.13, 0.4, 0.4, 38.7], [-50.37, -55.1, -50.1, -9.1])
        self.assertAlmostEqual(r[0]["n"], 2 * -5.13 - 50.37, places=3)
        self.assertEqual((r[0]["datum"], r[0]["modelo"]), ("Imbituba", "hgeoHNOR2025"))
        self.assertEqual(r[1]["datum"], "Santana")                       # dentro do polígono do Amapá
        self.assertAlmostEqual(r[1]["n"], 100 + 0.8 - 55.1, places=3)
        self.assertEqual(r[2]["datum"], "Imbituba")
        self.assertIsNone(r[3])                                          # Portugal, sem a grelha preparada

    def test_altitude_e_sigma(self):
        a, b = self.G.altitudes([(-5.0, -50.0, 640.0, 0.08), (-5.0, -50.0, 640.0, None)])
        self.assertAlmostEqual(a["H"], 700.0, places=3)
        self.assertAlmostEqual(a["sigma"], 0.10, places=4)
        self.assertIsNone(b["sigma"])
        self.assertEqual(self.G.altitudes([(-33.0, -50.0, 1.0, None)]), [None])     # no Brasil mas fora da grelha
        self.assertEqual(self.G.altitudes([(-5.0, -50.0, 1.0, None)], "hgeoHNOR2020"), [None])   # não está preparado

    def test_grelha_estragada(self):
        with self.assertRaises(ValueError):
            self.G.ler_grade("300 5 1\n301 5 1\n302 5 1\n303 5 1\n300 4 1\n")

    def test_saidas(self):
        """CSV com as duas alturas; TXT e pontos com a escolhida; sem altitude em todos, não mistura."""
        import gnss
        import gnss_coord
        import projeto_dados
        pid = AMB.projeto("ensaio_geoide", epsg=31982)
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        arq.parent.mkdir(parents=True, exist_ok=True)

        def base(nome, lat, lon, h=640.0):
            e, n = gnss_coord.projetar(lat, lon, 31982)
            return {"id": nome, "nome": nome, "cabecalho": {},
                    "ppp": {"xyz": list(gnss_coord.geod_para_ecef(lat, lon, h)), "lat": lat, "lon": lon, "h": h, "e": e,
                            "n": n, "epsg": 31982, "referencial": "SIRGAS2000", "sigma_enu": [0.01, 0.01, 0.08]}}
        d = {"versao": 1, "sessoes": [base("B1", -5.0, -50.0)]}
        arq.write_text(json.dumps(d), "utf-8")
        pedir = lambda acao: gnss.tratar_post("/api/gnss/saidas", {"projeto": pid, "acao": acao})  # noqa: E731
        z_txt = lambda: float(Path(pedir("txt")[1]["ficheiro"]).read_text("utf-8").split()[3])     # noqa: E731
        lin = Path(pedir("csv")[1]["ficheiro"]).read_text("utf-8").splitlines()[1].split(",")
        self.assertEqual((lin[3], lin[-4:]), ("640.000", ["700.000", "0.1000", "-60.000", "hgeoHNOR2025"]))
        self.assertEqual(z_txt(), 640.0)                                  # por omissão continua a elipsoidal
        est = gnss.tratar_get("/api/gnss/estado", {"projeto": pid})[1]
        self.assertAlmostEqual(est["sessoes"][0]["ppp"]["altitude"]["H"], 700.0, places=3)
        self.assertEqual(est["altitudes"], {"modelo": "auto", "cota": "h"})
        self.assertNotIn("altitude", arq.read_text("utf-8"))              # calcula-se ao mostrar, não se grava
        cod, r = gnss.tratar_post("/api/gnss/altitudes", {"projeto": pid, "cota": "H"})
        self.assertEqual((cod, r["altitudes"]["cota"]), (200, "H"))
        self.assertEqual(z_txt(), 700.0)
        self.assertEqual(pedir("pontos")[0], 200)
        self.assertAlmostEqual(projeto_dados.ler_pontos(pid)["pontos"][0]["z"], 700.0, places=3)
        self.assertEqual(gnss.tratar_post("/api/gnss/altitudes", {"projeto": pid, "modelo": "xpto"})[0], 400)
        d = json.loads(arq.read_text("utf-8"))
        d["sessoes"].append(base("B2", -33.0, -50.0))
        arq.write_text(json.dumps(d), "utf-8")
        cod, r = pedir("txt")
        self.assertEqual(cod, 400)
        self.assertIn("B2", r["erro"])
        self.assertEqual(pedir("csv")[0], 200)


class Oficiais(unittest.TestCase):
    def test_portugal_renep(self):
        import geoide as G
        real = Path(__file__).resolve().parents[1] / "app" / "gnss_dados" / "geoide"
        if not (real / "GeodPT08.npz").is_file():
            self.skipTest("grelhas do geoide por preparar")
        orig, G.PASTA = G.PASTA, real                                     # só leitura
        self.addCleanup(setattr, G, "PASTA", orig)
        import gnss_estacoes
        ests = [e for e in json.loads(gnss_estacoes.ARQ_RENEP.read_text("utf-8"))["estacoes"]
                if e["referencial"] == "ETRS89" and e.get("alt_ort") is not None]
        a = G.altitudes([(e["lat"], e["lon"], e["h"], None) for e in ests])
        dif = np.array([x["H"] - e["alt_ort"] for x, e in zip(a, ests)])
        self.assertGreater(len(dif), 30)
        self.assertLess(abs(np.median(dif)), 0.005)
        self.assertGreater(np.mean(np.abs(dif) < 0.04), 0.7)


if __name__ == "__main__":
    unittest.main()
