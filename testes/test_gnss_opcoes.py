"""test_gnss_opcoes.py — Separador GNSS: opções de processamento por sessão (gnss_opcoes.py), verificação dos dados
(gnss_verificar.py: antena parada ou não, períodos parados, falhas) e convergência do PPP. Numa cópia do programa
(ambiente.py), sem internet. A verificação com dados reais usa testes/dados_gnss/ e salta se faltar o rnx2rtkp.
Correr: python testes/correr.py"""
import math
import sys
import unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

AMB = None
DADOS = Path(__file__).resolve().parent / "dados_gnss"
XYZ = (4918536.0, -791212.0, 3969763.0)        # ~38,7° N, 9,1° W


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


def _serie(passos, desloca=lambda i: (0.0, 0.0), ns=8, t0=datetime(2026, 11, 12, 10), passo_s=10):
    """Série de posições [(t, xyz, ns)] com ruído de ±0,5 m e o deslocamento (E, N) em metros que se pedir."""
    import gnss_coord as C
    lat, lon, _ = C.ecef_para_geod(*XYZ)
    la, lo = math.radians(lat), math.radians(lon)
    out = []
    for i in range(passos):
        de, dn = desloca(i)
        e = de + 0.5 * math.sin(i * 1.7)
        n = dn + 0.5 * math.cos(i * 2.3)
        dx = -math.sin(lo) * e - math.sin(la) * math.cos(lo) * n
        dy = math.cos(lo) * e - math.sin(la) * math.sin(lo) * n
        dz = math.cos(la) * n
        out.append((t0 + timedelta(seconds=i * passo_s), [XYZ[0] + dx, XYZ[1] + dy, XYZ[2] + dz],
                    ns(i) if callable(ns) else ns))
    return out


class GnssOpcoes(unittest.TestCase):
    """gnss_opcoes.py: validar, as regras do Automático, janela e alturas."""

    def setUp(self):
        import gnss_opcoes
        self.O = gnss_opcoes

    def test_padrao_e_automatico(self):
        o = self.O.normalizar({})
        self.assertEqual(o, self.O.PADRAO)
        self.assertTrue(self.O.automatico(o))
        self.assertFalse(self.O.automatico(self.O.normalizar({"elmask": 20})))
        self.assertEqual(self.O.navsys(o), 1)                                     # só GPS
        self.assertEqual(self.O.navsys(self.O.normalizar({"sistemas": ["G", "R", "E", "C"]})), 45)

    def test_juntar_com_as_atuais(self):
        o = self.O.normalizar({"elmask": 20}, {"ionosfera": "dual-freq"})
        self.assertEqual((o["elmask"], o["ionosfera"]), (20, "dual-freq"))
        self.assertEqual(self.O.normalizar({"elmask": ""}, o)["elmask"], "auto")
        self.assertEqual(self.O.normalizar({"sistemas": "auto"}, {"sistemas": ["G"]})["sistemas"], "auto")
        self.assertEqual(self.O.normalizar({"inicio": "2026-11-12T10:00:00.250"})["inicio"], "2026-11-12T10:00:00")

    def test_invalidos(self):
        for mal in ({"elmask": 75}, {"elmask": "x"}, {"intervalo": -1}, {"ratio": 0.5}, {"pco": 2},
                    {"ionosfera": "x"}, {"altura_ref": "x"}, {"sistemas": []}, {"sistemas": ["X"]},
                    {"inicio": "ontem"}, {"inicio": "2026-11-12T11:00:00", "fim": "2026-11-12T10:00:00"}):
            with self.assertRaises(self.O.ErroOpcoes, msg=mal):
                self.O.normalizar(mal)

    def test_vetor_automatico(self):
        o = self.O.normalizar({})
        curto = self.O.vetor(o, 4.2, 7200, 1)
        self.assertEqual((curto["ionoopt"], curto["tropopt"], curto["curto"]), ("brdc", "saas", True))
        longo = self.O.vetor(o, 48.0, 7200, 1)
        self.assertEqual((longo["ionoopt"], longo["tropopt"], longo["curto"]), ("est-stec", "est-ztd", False))
        self.assertEqual((longo["armode"], longo["elmask"], longo["navsys"], longo["intervalo"]), ("fix-and-hold", 15.0, 1, 30.0))
        self.assertEqual(self.O.vetor(o, 48.0, 1200, 1)["intervalo"], 5.0)        # 20 min: 5 s
        self.assertIsNone(self.O.vetor(o, 48.0, 600, 1)["intervalo"])             # 10 min: todos os dados
        self.assertIsNone(self.O.vetor(o, 48.0, 7200, 30)["intervalo"])           # dados já a 30 s
        escolhido = self.O.vetor(self.O.normalizar({"ionosfera": "dual-freq", "troposfera": "saas", "intervalo": 15,
                                                    "ambiguidades": "off", "ratio": 2.5}), 48.0, 7200, 1)
        self.assertEqual((escolhido["ionoopt"], escolhido["tropopt"], escolhido["intervalo"], escolhido["armode"],
                          escolhido["ratio"]), ("dual-freq", "saas", 15.0, "off", 2.5))

    def test_ppp(self):
        p = self.O.ppp(self.O.normalizar({}), 7200, 1)
        self.assertEqual((p["elmask"], p["navsys"], p["intervalo"]), (10.0, 1, 30.0))
        self.assertEqual(self.O.ppp(self.O.normalizar({"elmask": 7, "intervalo": 5}), 7200, 1)["elmask"], 7.0)

    def test_janela(self):
        a, b = datetime(2026, 11, 12, 10), datetime(2026, 11, 12, 12)
        self.assertEqual(self.O.janela(self.O.normalizar({}), a, b), (a, b))
        o = self.O.normalizar({"inicio": "2026-11-12T09:00:00", "fim": "2026-11-12T11:00:00"})
        self.assertEqual(self.O.janela(o, a, b), (a, datetime(2026, 11, 12, 11)))  # cortada à sessão
        with self.assertRaises(ValueError):
            self.O.janela(self.O.normalizar({"inicio": "2026-11-12T13:00:00"}), a, b)

    def test_alturas(self):
        o = self.O.normalizar
        h, ant, _ = self.O.altura(o({}), 1.5, "TRM57971.00     NONE", True)
        self.assertEqual((h, ant), (1.5, "TRM57971.00     NONE"))
        h, ant, txt = self.O.altura(o({"altura_ref": "centro"}), 1.5, "TRM57971.00     NONE", True)
        self.assertEqual((h, ant), (1.5, ""))
        self.assertIn("centro de fase", txt)
        h, _, _ = self.O.altura(o({"altura_ref": "inclinada", "raio": 0.0785, "borda": 0.035}), 1.6, "X", True)
        self.assertAlmostEqual(h, math.sqrt(1.6 ** 2 - 0.0785 ** 2) - 0.035, places=9)
        with self.assertRaises(ValueError):
            self.O.altura(o({"altura_ref": "inclinada"}), 1.6, "X", True)          # falta o raio
        with self.assertRaises(ValueError):
            self.O.altura(o({"altura_ref": "inclinada", "raio": 0.2}), 0.1, "X", True)
        h, ant, _ = self.O.altura(o({"pco": 0.065}), 1.5, "AT100", False)        # fora do ANTEX: PCO à mão
        self.assertAlmostEqual(h, 1.565, places=9)
        self.assertEqual(ant, "")
        self.assertEqual(self.O.altura(o({"pco": 0.065}), 1.5, "AT100", True)[0], 1.5)   # no ANTEX: ignora o PCO


class GnssAnalisar(unittest.TestCase):
    """gnss_verificar.analisar com séries inventadas."""

    def setUp(self):
        import gnss_verificar
        self.V = gnss_verificar

    def test_parada(self):
        v = self.V.analisar(_serie(360), 10)
        self.assertFalse(v["movimento"])
        self.assertEqual(len(v["periodos"]), 1)
        self.assertAlmostEqual(v["periodos"][0]["duracao_s"], 3600, delta=10)
        self.assertEqual((v["lacunas"], v["avisos"]), ([], []))
        self.assertLess(v["dispersao_h_m"], 1)
        self.assertEqual(len(v["serie"]), 360)

    def test_mexeu_se(self):
        # parada 20 min, a andar 10 min, parada 30 min a 80 m
        def desloca(i):
            return (0.0, 0.0) if i < 120 else ((i - 120) * 80 / 60, 0.0) if i < 180 else (80.0, 0.0)
        v = self.V.analisar(_serie(360, desloca), 10)
        self.assertTrue(v["movimento"])
        self.assertEqual(len(v["periodos"]), 2)
        principal = [p for p in v["periodos"] if p["principal"]][0]
        self.assertEqual(principal["inicio"][11:16], "10:30")
        self.assertAlmostEqual(max(p["dist_m"] for p in v["periodos"]), 80, delta=2)
        self.assertTrue(any("mexeu-se" in a for a in v["avisos"]))

    def test_lacunas_e_satelites(self):
        s = _serie(360, ns=lambda i: 4 if i == 50 else 9)
        s = s[:100] + s[160:]                                                     # 10 min sem dados
        v = self.V.analisar(s, 10)
        self.assertEqual(len(v["lacunas"]), 1)
        self.assertEqual(v["ns_min"], 4)
        self.assertEqual(len(v["avisos"]), 2)

    def test_poucas(self):
        with self.assertRaises(ValueError):
            self.V.analisar(_serie(5), 10)

    def test_real(self):
        """A estação IGP0 (Lisboa), parada: a verificação não pode dar movimento."""
        import gnss_rinex
        import gnss_rtklib as R
        real = Path(__file__).resolve().parents[1] / "app" / "gnss_bin" / "rnx2rtkp.exe"
        if not real.is_file():
            self.skipTest("falta o rnx2rtkp (python gnss_preparar.py --rtklib)")
        antes, R.RNX2RTKP = R.RNX2RTKP, real
        self.addCleanup(setattr, R, "RNX2RTKP", antes)
        rov = DADOS / "igp0316j_30s.rnx.gz"
        cab = gnss_rinex.ler_cabecalho(rov)
        sessao = {"ficheiro": rov.name, "cabecalho": cab,
                  "descargas": [{"tipo": "efemerides", "estado": "ok", "ficheiro": str(DADOS / n)}
                                for n in ("igp0316j.26n.gz", "igp0316j.26l.gz")]}
        v = self.V.verificar(sessao, DADOS)
        self.assertFalse(v["movimento"], v["avisos"])
        self.assertEqual(v["lacunas"], [])
        self.assertGreater(v["n"], 50)
        self.assertLess(v["dispersao_h_m"], 5)
        self.assertGreaterEqual(v["ns_min"], 5)
        self.assertIn("feita", v)


class GnssConvergencia(unittest.TestCase):

    def test_convergencia(self):
        import gnss_ppp
        t0 = datetime(2026, 11, 12, 10)
        # afasta-se 2 m no início e aproxima-se do final como 2/(1+t·20) m (abaixo de 10 cm a partir de ~0,95 h)
        serie = []
        import gnss_coord as C
        lat, lon, _ = C.ecef_para_geod(*XYZ)
        lo = math.radians(lon)
        for i in range(720):
            h = i * 10 / 3600
            e = 2 / (1 + h * 20)
            serie.append((t0 + timedelta(seconds=i * 10), [XYZ[0] - math.sin(lo) * e, XYZ[1] + math.cos(lo) * e, XYZ[2]]))
        pts, conv = gnss_ppp.convergencia(serie, list(XYZ), t0)
        self.assertLessEqual(len(pts), 300)
        self.assertAlmostEqual(pts[0][1], 2.0, places=3)
        self.assertAlmostEqual(conv, 0.95, delta=0.01)
        self.assertEqual(gnss_ppp.convergencia([], list(XYZ), t0), ([], None))


if __name__ == "__main__":
    unittest.main()
