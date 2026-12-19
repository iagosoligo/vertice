"""test_gnss_satelites.py — Separador GNSS: o mapa satélites × tempo (gnss_satelites.py) e os cortes de satélites
(gnss_opcoes.cortes → gnss_rtklib.juntar_rinex), com RINEX inventados; a rota /api/gnss/satelites e a cache.
Correr: python testes/correr.py"""
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402
import test_gnss  # noqa: E402

AMB = None


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()
    test_gnss.AMB = AMB


def tearDownModule():
    AMB.fechar()


def _f(v, lli=" "):
    return f"{v:14.3f}{lli} "


def rinex(minutos=10, salto_em=None, lli_em=None):
    """RINEX 3 de 10 s: G01 (sinal 45) o tempo todo, G02 (sinal 25) só na primeira metade; L2 de G01 salta 1 ciclo
    em `salto_em` (índice da época) e o LLI de G01 fica a 1 em `lli_em`."""
    cab = test_gnss._cab
    t = cab("     3.04           OBSERVATION DATA    M", "RINEX VERSION / TYPE") + cab("ROV1", "MARKER NAME")
    t += cab("G    4 C1C L1C L2W S1C", "SYS / # / OBS TYPES")
    t += cab("  2026    11    12    10     0    0.0000000     GPS", "TIME OF FIRST OBS") + cab("", "END OF HEADER")
    n = minutos * 6
    t0 = datetime(2026, 11, 12, 10)
    for i in range(n + 1):
        h = t0 + timedelta(seconds=10 * i)
        sats = ["G01"] + (["G02"] if i <= n // 2 else [])
        t += f"> {h:%Y %m %d %H %M} {h.second:2d}.0000000  0 {len(sats):2d}\n"
        for s in sats:
            l2 = 81000000.0 + (1.0 if (s == "G01" and salto_em is not None and i >= salto_em) else 0.0)
            snr = 45.0 if s == "G01" else 25.0
            lli = "1" if (s == "G01" and i == lli_em) else " "
            t += (s + _f(20000000.0) + _f(105000000.0, lli) + _f(l2) + _f(snr)).rstrip() + "\n"
    return t


class GnssMapaSatelites(unittest.TestCase):
    def _mapa(self, texto):
        import gnss_satelites as S
        p = Path(tempfile.mkdtemp(dir=AMB.tmp))
        f = p / "rov.rnx"
        f.write_text(texto, "ascii")
        return S.mapa(f, p, datetime(2026, 11, 12, 10), datetime(2026, 11, 12, 10, 10))

    def test_sinal_e_presenca(self):
        m = self._mapa(rinex())
        self.assertEqual(list(m["sats"]), ["G01", "G02"])
        self.assertEqual(m["passo_s"], 2.0)                    # 600 s em ≤ 360 colunas
        g1, g2 = m["sats"]["G01"]["snr"], m["sats"]["G02"]["snr"]
        self.assertEqual({v for v in g1 if v is not None}, {45})
        self.assertEqual(g2[0], 25)
        self.assertIsNone(g2[-1])                              # G02 só na primeira metade
        self.assertEqual(m["sats"]["G01"]["saltos"], [])
        self.assertEqual(m["n_epocas"], 61)

    def test_saltos(self):
        m = self._mapa(rinex(salto_em=30))                     # 1 ciclo em L2: 0,24 m na combinação livre
        self.assertEqual(m["sats"]["G01"]["saltos"], [150])     # época 30 = 300 s = coluna 150
        m = self._mapa(rinex(lli_em=12))
        self.assertEqual(m["sats"]["G01"]["saltos"], [60])

    def test_rinex2(self):
        import gnss_satelites as S
        p = Path(tempfile.mkdtemp(dir=AMB.tmp))
        f = p / "v2.obs"
        f.write_text(test_gnss._rinex2(), "ascii")
        with self.assertRaises(ValueError):
            S.mapa(f, p, datetime(2026, 11, 12, 23), datetime(2026, 11, 13))


class GnssCortes(unittest.TestCase):
    def test_opcoes(self):
        import gnss_opcoes as O
        o = O.normalizar({"cortes": [{"sat": "g05", "inicio": "2026-11-12T10:01:00", "fim": "2026-11-12T10:02:00"},
                                     {"sat": "E11"}]})
        self.assertEqual(o["cortes"][0], {"sat": "E11", "inicio": None, "fim": None})
        self.assertEqual(o["cortes"][1]["sat"], "G05")
        self.assertFalse(O.automatico(o))
        self.assertEqual(O.vetor(o, 5, 600)["cortes"], o["cortes"])
        self.assertEqual(O.ppp(o, 600)["cortes"], o["cortes"])
        self.assertTrue(O.automatico(O.normalizar({"cortes": []}, o)))
        for mau in ([{"sat": "X1"}], [{"sat": "G01", "inicio": "2026-11-12T10:02:00", "fim": "2026-11-12T10:01:00"}], "G01"):
            with self.subTest(mau=mau), self.assertRaises(O.ErroOpcoes):
                O.normalizar({"cortes": mau})

    def test_juntar_rinex_corta(self):
        import gnss_rtklib as R
        p = Path(tempfile.mkdtemp(dir=AMB.tmp))
        f = p / "rov.rnx"
        f.write_text(rinex(), "ascii")
        out = R.juntar_rinex([f], p / "cortado.rnx", cortes=[
            {"sat": "G01", "inicio": "2026-11-12T10:02:00", "fim": "2026-11-12T10:03:00"},
            {"sat": "G02", "inicio": None, "fim": None}])
        texto = out.read_text("ascii")
        self.assertNotIn("G02", texto.split("END OF HEADER")[1])
        epocas = texto.split("END OF HEADER")[1].split(">")[1:]
        com_g01 = [e for e in epocas if "G01" in e]
        self.assertEqual(len(epocas), 61)
        self.assertEqual(len(com_g01), 61 - 7)                 # 10:02:00 a 10:03:00 inclusive (7 épocas)
        vazia = next(e for e in epocas if "G01" not in e)
        self.assertIn("  0", vazia.splitlines()[0][30:36])     # a contagem de satélites da época acerta-se

    def test_processar_vetor_usa_os_cortes(self):
        import gnss_rtklib as R
        p = Path(tempfile.mkdtemp(dir=AMB.tmp))
        rov, bas = p / "rov.rnx", p / "bas.rnx"
        rov.write_text(rinex(), "ascii")
        bas.write_text(rinex(), "ascii")
        vistos = {}

        def falso(args, pasta):
            vistos["rover"] = (Path(pasta) / "rover.rnx").read_text("ascii")
            vistos["base"] = (Path(pasta) / "base.rnx").read_text("ascii")
            return 0
        antes = R.correr
        R.correr = falso
        try:
            trab = p / "trab"
            trab.mkdir()
            R.processar_vetor(rov, [bas], [], (1, 2, 3), "", 1.0, p / "x.atx", datetime(2026, 11, 12, 10),
                              datetime(2026, 11, 12, 10, 10), trab,
                              {"cortes": [{"sat": "G02", "inicio": None, "fim": None}], "cortes_base": []})
        finally:
            R.correr = antes
        self.assertNotIn("G02", vistos["rover"].split("END OF HEADER")[1])
        self.assertIn("G02", vistos["base"].split("END OF HEADER")[1])


class GnssSatelitesRota(unittest.TestCase):
    def test_rota_e_cache(self):
        import gnss
        import projeto_dados
        pid = AMB.projeto("ensaio_satelites", epsg=31983)
        f = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "rov.rnx"
        f.write_text(rinex(), "ascii")
        cod, r = gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(f)})
        self.assertEqual(cod, 200, r)
        sid = r["sessao"]["id"]
        cod, r = gnss.tratar_post("/api/gnss/satelites", {"projeto": pid, "id": sid})
        self.assertEqual(cod, 200, r)
        self.assertEqual(list(r["mapa"]["sats"]), ["G01", "G02"])
        cache = projeto_dados.pasta(pid) / "gnss" / "satelites" / f"{sid}.json"
        self.assertTrue(cache.is_file())
        m = json.loads(cache.read_text("utf-8"))
        m["marca"] = 1
        cache.write_text(json.dumps(m), "utf-8")
        self.assertEqual(gnss.tratar_post("/api/gnss/satelites", {"projeto": pid, "id": sid})[1]["mapa"].get("marca"), 1)
        self.assertEqual(gnss.tratar_post("/api/gnss/satelites", {"projeto": pid, "id": "x"})[0], 404)
        cod, r = gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": sid, "opcoes": {"cortes": [{"sat": "G02"}]}})
        self.assertEqual((cod, r["sessao"]["opcoes"]["cortes"][0]["sat"]), (200, "G02"))
        gnss.tratar_post("/api/gnss/apagar", {"projeto": pid, "id": sid})
        self.assertFalse(cache.exists())


if __name__ == "__main__":
    unittest.main()
