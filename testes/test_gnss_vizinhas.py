"""test_gnss_vizinhas.py — Separador GNSS: a correção do PPP pelas estações RBMC vizinhas (gnss_vizinhas.py) e as
efemérides transmitidas incompletas (gnss_descargas), sem RTKLIB nem internet.
Correr: python testes/correr.py"""
import gzip
import os
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

AMB = None
INI, FIM = datetime(2026, 11, 12, 10), datetime(2026, 11, 12, 14)


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


class Vizinhas(unittest.TestCase):
    """Estações inventadas: o "PPP" de cada uma sai da coordenada oficial com um desvio E/N/h conhecido."""

    def setUp(self):
        import gnss_ajuste
        import gnss_coord as C
        import gnss_estacoes
        import gnss_referenciais
        import gnss_vizinhas as V
        self.V, self.C, self.rot = V, C, gnss_ajuste._rotacao
        self.orig = (gnss_estacoes.estacoes, V.ppp_do_dia, gnss_referenciais.para_sirgas2000)
        self.desvios = {"AAAA": (0.01, 0.03, 0.02), "BBBB": (0.01, 0.05, -0.02), "CCCC": (0.0, 0.0, 0.0)}
        self.lista = []
        for cod, lat in (("AAAA", -22.5), ("BBBB", -23.0), ("CCCC", -30.0)):
            x = C.geod_para_ecef(lat, -47.0, 600.0)
            self.lista.append({"codigo": cod, "lat": lat, "lon": -47.0, "x": x[0], "y": x[1], "z": x[2]})
        gnss_estacoes.estacoes = lambda rede=None: self.lista

        def ppp(est, dia, *_):
            self.dia = dia
            if self.desvios[est["codigo"]] is None:
                raise ValueError("404")
            of = np.array([est["x"], est["y"], est["z"]])
            return list(of - self.rot(est["lat"], est["lon"]).T @ np.array(self.desvios[est["codigo"]])), 2026.86
        V.ppp_do_dia = ppp
        gnss_referenciais.para_sirgas2000 = lambda xyz, t, grelha=None, modelo=None: {"xyz": xyz}
        self.ponto = C.geod_para_ecef(-22.0, -47.0, 700.0)

    def tearDown(self):
        import gnss_estacoes
        import gnss_referenciais
        gnss_estacoes.estacoes, self.V.ppp_do_dia, gnss_referenciais.para_sirgas2000 = self.orig

    def _corrigir(self, sessao=None):
        return self.V.corrigir(sessao or {}, self.ponto, INI, FIM, None, [], [], [], None, None)

    def test_media_pesada(self):
        r = self._corrigir()
        self.assertEqual([e["codigo"] for e in r["estacoes"]], ["AAAA", "BBBB"])     # a CCCC está a mais de 500 km
        self.assertAlmostEqual(r["e"], 0.01, places=6)
        self.assertAlmostEqual(r["n"], (0.03 / 1 + 0.05 / 2) / 1.5, places=4)        # a segunda está ao dobro da distância
        enu = self.rot(-22.0, -47.0) @ (np.array(r["xyz"]) - np.array(self.ponto))
        self.assertAlmostEqual(enu[1], r["n"], places=6)
        self.assertAlmostEqual(enu[2], 0.0, places=6)                                 # a altura não se corrige
        self.assertEqual(self.dia, datetime(2026, 11, 12))
        self.assertGreaterEqual(r["sigma_e"], 0.01)

    def test_marcadas_e_falhas(self):
        r = self._corrigir({"estacoes": [{"rede": "RBMC", "codigo": "BBBB"}]})
        self.assertEqual([e["codigo"] for e in r["estacoes"]], ["BBBB"])
        self.desvios["AAAA"] = None
        r = self._corrigir()
        self.assertEqual(r["estacoes"][0]["erro"], "404")
        self.assertAlmostEqual(r["n"], 0.05, places=6)
        self.desvios["BBBB"] = (0.0, 0.40, 0.0)                                       # antena trocada, sismo...
        r = self._corrigir()
        self.assertIsNone(r["xyz"])
        self.assertIn("grande demais", r["estacoes"][1]["erro"])

    def test_opcao(self):
        import gnss_opcoes as O
        self.assertTrue(O.normalizar({}, {"elmask": 10})["vizinhas"])                 # sessões antigas: ligada
        self.assertFalse(O.normalizar({"vizinhas": False})["vizinhas"])


class Efemerides(unittest.TestCase):
    def _nav(self, horas, nome="BRDC00WRD_S_20263160000_01D_MN.rnx.gz"):
        p = Path(tempfile.mkdtemp(dir=AMB.tmp)) / nome
        with gzip.open(p, "wt") as f:
            f.write("".join(f"G{k + 1:02d} 2026 11 12 {h:02d} 00 00 1.0\n" for k, h in enumerate(horas)))
        return p

    def test_cobertura(self):
        import gnss_descargas as D
        a, b = datetime(2026, 11, 12, 0), datetime(2026, 11, 12, 23, 59)
        self.assertIsNone(D.falta_efemerides([self._nav(range(2, 24, 2))], a, b))
        cobre = D.falta_efemerides([self._nav(range(2, 19, 2))], a, b)
        self.assertEqual(cobre[1], datetime(2026, 11, 12, 20))
        self.assertIsNone(D.falta_efemerides([self._nav(range(2, 19, 2))], a, datetime(2026, 11, 12, 19)))
        self.assertIsNone(D.falta_efemerides([self._nav([])], a, b))                  # sem blocos que se reconheçam

    def test_finais_sairam(self):
        """Só pergunta (HEAD); um 404 não se repete durante horas; sem rede não conclui nada."""
        import io
        import urllib.error
        from datetime import timedelta, timezone
        import gnss_descargas as D
        D._finais_vistas.clear()
        prod = [{"nome": "IGS0OPSRAP_20263160000_01D_15M_ORB.SP3.gz"}, {"nome": "IGS0OPSRAP_20263160000_01D_05M_CLK.CLK.gz"}]
        pedidos, modo = [], {"m": "404"}

        def abrir(req, timeout=None):
            self.assertEqual(req.get_method(), "HEAD")
            pedidos.append(req.full_url)
            if modo["m"] == "404":
                raise urllib.error.HTTPError(req.full_url, 404, "x", {}, None)
            if modo["m"] == "rede":
                raise OSError("sem rede")
            return io.BytesIO(b"")
        t = datetime(2026, 12, 22, 12, tzinfo=timezone.utc)
        self.assertFalse(D.finais_sairam(prod, abrir, t))
        self.assertFalse(D.finais_sairam(prod, abrir, t + timedelta(hours=1)))
        self.assertEqual(len(pedidos), 1)
        modo["m"] = "rede"
        self.assertFalse(D.finais_sairam(prod, abrir, t + timedelta(hours=7)))
        modo["m"] = "ok"
        self.assertTrue(D.finais_sairam(prod, abrir, t + timedelta(hours=7)))
        self.assertTrue(pedidos[-1].endswith("/products/2444/IGS0OPSFIN_20263160000_01D_30S_CLK.CLK.gz"), pedidos[-1])
        self.assertFalse(D.finais_sairam([{"nome": "IGS0OPSFIN_20263160000_01D_15M_ORB.SP3.gz"}], abrir, t))
        D._finais_vistas.clear()

    def test_dia_incompleto_volta_a_pedir(self):
        """O BRDC guardado antes de o dia acabar renova-se; sem rede, serve o que há. O de um dia fechado não se pede."""
        import io
        import gnss_descargas as D
        it = D.ficheiros_efemerides(INI, FIM)[0]
        destino = D.PASTA_CACHE / it["pasta"] / it["nome"]
        destino.parent.mkdir(parents=True, exist_ok=True)
        pedidos = []

        def abrir(url, timeout=None):
            pedidos.append(url)
            return io.BytesIO(b"novo")

        def sem_rede(url, timeout=None):
            raise OSError("sem rede")
        durante, depois = datetime(2026, 11, 12, 15).timestamp(), datetime(2026, 11, 14).timestamp()
        destino.write_bytes(b"velho")
        os.utime(destino, (depois, depois))
        self.assertEqual(D.descarregar([dict(it)], abrir)[0]["estado"], "ok")
        self.assertEqual(pedidos, [])
        os.utime(destino, (durante, durante))
        self.assertEqual(D.descarregar([dict(it)], sem_rede)[0]["estado"], "ok")
        self.assertEqual(destino.read_bytes(), b"velho")
        D.descarregar([dict(it)], abrir)
        self.assertEqual(destino.read_bytes(), b"novo")


if __name__ == "__main__":
    unittest.main()
