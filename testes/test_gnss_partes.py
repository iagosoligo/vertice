"""test_gnss_partes.py — Separador GNSS: o controlo por partes (gnss_partes.py, rota /api/gnss/partes, relatório) e a
bancada de validação (gnss_bancada.py), com o processamento trocado por um inventado.
Correr: python testes/correr.py"""
import json
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402
import test_gnss  # noqa: E402
import test_gnss_base  # noqa: E402

AMB = None
T0 = datetime(2026, 11, 12, 10)


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()
    test_gnss.AMB = test_gnss_base.AMB = AMB


def tearDownModule():
    AMB.fechar()


def _resultado(horas=3, **mais):
    b = test_gnss_base._base_inventada()
    b["janela"] = {"inicio": T0.isoformat(), "fim": (T0 + timedelta(hours=horas)).isoformat(), "duracao_s": horas * 3600}
    b.update(opcoes_sessao={"elmask": 20}, altura_antena=1.234, **mais)
    return b


class Partes(unittest.TestCase):
    def setUp(self):
        import gnss_base
        self.G, self.orig = gnss_base, gnss_base.processar
        self.pedidos, self.tranca = [], threading.Lock()
        self.desvios = {10: (0.01, 0.0, 0.02), 11: (-0.02, 0.04, 0.0), 12: (0.0, 0.0, -0.03)}
        self.falham = set()

        def falso(s, pasta, epsg=None):
            o = s["opcoes"]
            with self.tranca:
                self.pedidos.append(s)
            h = datetime.fromisoformat(o["inicio"]).hour
            if h in self.falham:
                raise ValueError("Nenhum vetor teve solução")
            b = _resultado()
            de, dn, dh = self.desvios[h]
            return dict(b, e=b["e"] + de, n=b["n"] + dn, h=b["h"] + dh)
        gnss_base.processar = falso

    def tearDown(self):
        self.G.processar = self.orig

    def test_dividir(self):
        import gnss_partes as P
        p = P.dividir(T0, T0 + timedelta(hours=3), 1200)
        self.assertEqual([(a.hour, b.hour) for a, b in p], [(10, 11), (11, 12), (12, 13)])
        self.assertEqual(len(P.dividir(T0, T0 + timedelta(minutes=50), 1200)), 2)
        self.assertEqual(P.dividir(T0, T0 + timedelta(minutes=39), 1200), [])

    def test_calcular(self):
        import gnss_partes as P
        s = {"base": _resultado(), "opcoes": {"elmask": 5}, "altura_antena": 9.9, "estacoes": [], "verificacao": {"movimento": True}}
        r = P.calcular(s, ".", "base")
        self.assertEqual([round(p["e"], 6) for p in r["partes"]], [0.01, -0.02, 0.0])     # por ordem, contra o resultado
        self.assertAlmostEqual(r["planta"], 0.05, places=6)                                # 3-4-5 entre a 1.ª e a 2.ª
        self.assertAlmostEqual(r["altura"], 0.05, places=6)
        for q in self.pedidos:                    # com as opções, a altura e as estações do resultado, não as de agora
            self.assertEqual((q["opcoes"]["elmask"], q["altura_antena"]), (20, 1.234))
            self.assertTrue(q["estacoes"])
        self.assertEqual(s["opcoes"], {"elmask": 5})                                       # a sessão não muda

    def test_parte_sem_solucao(self):
        import gnss_partes as P
        self.falham = {11}
        r = P.calcular({"base": _resultado()}, ".", "base")
        self.assertIn("Nenhum vetor", r["partes"][1]["erro"])
        self.assertAlmostEqual(r["planta"], 0.01, places=6)
        self.falham = {10, 11}
        self.assertIsNone(P.calcular({"base": _resultado()}, ".", "base")["planta"])

    def test_curta_ou_sem_resultado(self):
        import gnss_partes as P
        with self.assertRaisesRegex(ValueError, "40 min"):
            P.calcular({"base": _resultado(horas=0.5)}, ".", "base")
        with self.assertRaisesRegex(ValueError, "sessão inteira"):
            P.calcular({}, ".", "ppp")

    def test_rota_e_relatorio(self):
        import gnss
        import projeto_dados
        pid = AMB.projeto("ensaio_gnss_partes", epsg=31983)
        rinex = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "base.rnx"
        rinex.write_text(test_gnss._rinex3(), "ascii")
        s = gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(rinex)})[1]["sessao"]
        pedido = {"projeto": pid, "id": s["id"], "metodo": "base"}
        self.assertEqual(gnss.tratar_post("/api/gnss/partes", pedido)[0], 400)             # ainda sem resultado
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        d = json.loads(arq.read_text("utf-8"))
        d["sessoes"][0]["base"] = _resultado()
        arq.write_text(json.dumps(d), "utf-8")
        cod, r = gnss.tratar_post("/api/gnss/partes", pedido)
        self.assertEqual(cod, 200, r)
        gravada = json.loads(arq.read_text("utf-8"))["sessoes"][0]
        self.assertAlmostEqual(gravada["base"]["partes"]["planta"], 0.05, places=6)
        import gnss_relatorio
        h = gnss_relatorio.html(gravada, "Obra")
        self.assertIn("até 5,0 cm em planta e 5,0 cm em altura", h)
        self.assertNotIn("None", h)


class Bancada(unittest.TestCase):
    def test_janelas(self):
        import gnss_bancada as B
        dia = datetime(2026, 11, 12)
        j = list(B.janelas(dia, 4, 4))
        self.assertEqual(len(j), 4)
        self.assertTrue(all(a[1] <= b[0] for a, b in zip(j, j[1:])))                       # sem sobreposição
        self.assertTrue(all(a.date() == b.date() == dia.date() for a, b in j))             # sempre no mesmo dia
        self.assertEqual(len(list(B.janelas(dia, 24, 4))), 1)

    def test_resumo(self):
        import gnss_bancada as B
        l = [{"metodo": "ppp", "horas": 1, "planta": p, "h": h} for p, h in ((0.1, -0.5), (0.3, 0.1), (None, None))]
        (m, h, n, falhas, p1, p2, h1, h2), = B.resumo(l)
        self.assertEqual((n, falhas, p2, h2), (2, 1, 0.3, 0.5))
        self.assertAlmostEqual(p1, 0.2)
        self.assertAlmostEqual(h1, 0.3)

    def test_versao_nao_deixa_lixo(self):
        """A versão lê-se do cabeçalho (o do Hatanaka está em claro), sem descomprimir para a pasta do ficheiro."""
        import gnss_rtklib as R
        p = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "x.crx"
        cab = test_gnss._cab
        p.write_text(cab("3.0                 COMPACT RINEX FORMAT", "CRINEX VERS   / TYPE")
                     + cab("     3.04           OBSERVATION DATA    M", "RINEX VERSION / TYPE") + cab("", "END OF HEADER"), "ascii")
        self.assertEqual(R._versao(p), 3.04)
        self.assertEqual([f.name for f in p.parent.iterdir()], ["x.crx"])


if __name__ == "__main__":
    unittest.main()
