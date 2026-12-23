"""test_gnss_sugestoes.py — Separador GNSS: cortes de satélites sugeridos pelos resíduos (gnss_sugestoes.py), sem RTKLIB.
Correr: python testes/correr.py"""
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

AMB = None
INI, FIM = datetime(2026, 11, 12, 10), datetime(2026, 11, 12, 11)
SATS = [f"G{k:02d}" for k in range(1, 10)]


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


def _stat(fase_ma=(), saltos=(), sats=SATS):
    """.stat de uma hora a 30 s. fase_ma/saltos: {(sat, minuto inicial, minuto final)}."""
    seg0 = (INI - datetime(1980, 1, 6)).total_seconds()
    linhas = ["$POS,2444,1,1,0,0,0,0,0,0\n"]
    for k in range(120):
        s, tow = divmod(seg0 + 30 * k, 604800)
        for i, sat in enumerate(sats):
            na = lambda l: any(a == sat and x <= k / 2 < y for a, x, y in l)  # noqa: E731,B023
            r = (0.040 if na(fase_ma) else 0.002 + 0.0002 * i) * (1 if k % 2 else -1)
            sl = 1 if na(saltos) and k % 4 == 0 else 0
            for fr in (1, 2):
                linhas.append(f"$SAT,{int(s)},{tow:.3f},{sat},{fr},100.0,45.0,0.5000,{r:.4f},1,40,3,{sl},9,0,0,0,0,0,0\n")
    p = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "vetor.pos.stat"
    p.write_text("".join(linhas), "ascii")
    return p


class Sugestoes(unittest.TestCase):
    def setUp(self):
        import gnss_sugestoes as G
        self.G = G

    def _sug(self, *stats):
        return self.G.sugerir([self.G.resumir_stat(s) for s in stats], INI, FIM)

    def test_limpo_e_sem_ficheiro(self):
        self.assertEqual(self._sug(_stat(), _stat()), [])
        self.assertEqual(self.G.resumir_stat("nao_existe.stat"), {})
        self.assertEqual(self.G.sugerir([{}, None], INI, FIM), [])

    def test_periodos(self):
        mau = [("G03", 20, 40)]
        r = self._sug(_stat(mau, [("G07", 0, 60)]), _stat(mau, [("G07", 0, 60)]))
        self.assertEqual({(c["sat"], c["inicio"], c["fim"]) for c in r},
                         {("G03", (INI + timedelta(minutes=20)).isoformat(), (INI + timedelta(minutes=40)).isoformat()),
                          ("G07", None, None)})
        self.assertEqual({c["sat"]: c["razoes"] for c in r}, {"G03": ["fase"], "G07": ["saltos"]})

    def test_so_num_vetor_e_da_estacao(self):
        self.assertEqual(self._sug(_stat([("G03", 20, 40)]), _stat()), [])

    def test_nao_esvazia_o_ceu(self):
        """Com 7 satélites, só um se pode tirar em cada bloco."""
        mau = [("G01", 0, 60), ("G02", 0, 60)]
        self.assertEqual(len({c["sat"] for c in self._sug(_stat(mau, sats=SATS[:7]))}), 1)

    def _base(self, disc, q=(1, 1)):
        return {"epsg": 1, "e": 0.0, "n": 0.0, "h": 0.0, "vetores": [{"ok": True, "q": x, "ratio": 5} for x in q],
                "ajuste": {"residuos": [{"enu": [disc, 0, 0]}, {"enu": [-disc / 2, 0, 0]}]}}

    def test_problema_e_comparar(self):
        G, b = self.G, self._base
        self.assertFalse(G.ha_problema(G.estado(b(0.05))))
        self.assertTrue(G.ha_problema(G.estado(b(0.10))))
        self.assertTrue(G.ha_problema(G.estado(b(0.01, (1, 2)))))
        um = b(0.10, (2,))
        um["ajuste"]["residuos"] = um["ajuste"]["residuos"][:1]
        self.assertFalse(G.ha_problema(G.estado(um)))                       # um só vetor: não há com que conferir
        self.assertTrue(G.comparar(b(0.20), b(0.10))["melhor"])
        self.assertFalse(G.comparar(b(0.20), b(0.16))["melhor"])
        self.assertFalse(G.comparar(b(0.20), b(0.05, (1, 2)))["melhor"])    # perdeu um vetor fixo
        self.assertFalse(G.comparar(b(0.11, (1, 2)), b(0.19))["melhor"])    # fixou mais, mas discordam mais

    def test_rota_ensaio(self):
        """O ensaio junta os cortes aos que já há, não grava nada e recusa se as opções mudaram."""
        import gnss
        import gnss_opcoes
        import projeto_dados
        pid = AMB.projeto("ensaio_cortes", epsg=31983)
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        arq.parent.mkdir(parents=True, exist_ok=True)
        ja = {"sat": "G01", "inicio": None, "fim": None}
        o = gnss_opcoes.normalizar({"cortes": [ja]})
        base = dict(self._base(0.2), opcoes_sessao=o, sugestoes=[{"sat": "G03", "inicio": None, "fim": None, "razoes": ["fase"]}])
        d = {"versao": 1, "sessoes": [{"id": "a", "nome": "A", "cabecalho": {}, "opcoes": o, "base": base}]}
        arq.write_text(json.dumps(d), "utf-8")
        antes, vistos = arq.read_bytes(), []

        def falso(sessao, pasta, epsg=None):
            vistos.append([c["sat"] for c in sessao["opcoes"]["cortes"]])
            return self._base(0.05)
        orig, gnss.gnss_base.processar = gnss.gnss_base.processar, falso
        self.addCleanup(setattr, gnss.gnss_base, "processar", orig)
        pedir = lambda: gnss.tratar_post("/api/gnss/ensaiar_cortes", {"projeto": pid, "id": "a"})  # noqa: E731
        cod, r = pedir()
        self.assertEqual((cod, r["ensaio"]["melhor"], vistos), (200, True, [["G01", "G03"]]))
        self.assertEqual(arq.read_bytes(), antes)
        d2 = json.loads(json.dumps(d))
        d2["sessoes"][0]["opcoes"]["elmask"] = 20
        arq.write_text(json.dumps(d2), "utf-8")
        self.assertEqual(pedir()[0], 400)
        d2["sessoes"][0]["base"]["sugestoes"] = []
        arq.write_text(json.dumps(d2), "utf-8")
        self.assertEqual(pedir()[0], 400)


if __name__ == "__main__":
    unittest.main()
