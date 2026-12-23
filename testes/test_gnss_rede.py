"""test_gnss_rede.py — Separador GNSS: ajuste em rede de várias bases (gnss_rede.py), sem RTKLIB.
Correr: python testes/correr.py"""
import json
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

AMB = None
XYZ0 = [4115014.0, -4550641.0, -1741444.0]


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


def bases_ensaio(erros=((0, 0, 0), (0.05, 0, 0)), horas=((10, 12), (10, 12))):
    """Bases a 3 km umas das outras (E), cada uma com dois vetores longos e a triangulação deslocada de `erros` (ENU).
    Devolve (sessões, {id: xyz verdadeira})."""
    import gnss_ajuste
    import gnss_coord
    lat, lon, _ = gnss_coord.ecef_para_geod(*XYZ0)
    r = gnss_ajuste._rotacao(lat, lon)
    ss, certo = [], {}
    for i, (er, (a, b)) in enumerate(zip(erros, horas)):
        x = np.array(XYZ0) + r.T @ np.array([3000.0 * i, 0, 0])
        k = "abcdef"[i]
        certo[k] = x
        y = x + r.T @ np.array(er, float)
        la, lo, h = gnss_coord.ecef_para_geod(*y)
        e, n = gnss_coord.projetar(la, lo, 31983)
        ss.append({"id": k, "nome": f"Base {k}", "ficheiro": f"brutos/{k}.rnx",
                   "cabecalho": {"inicio": f"2026-11-12T{a:02d}:00:00", "fim": f"2026-11-12T{b:02d}:00:00"},
                   "base": {"processada": "p1", "referencial": "SIRGAS2000 (2000,4)", "vemos": "VEMOS2022", "epsg": 31983,
                            "epoca": 2026.86, "velocidade_ponto": [0.0128, -0.0038], "xyz": [float(v) for v in y], "lat": la,
                            "lon": lo, "h": h, "e": e, "n": n, "sigma_enu": [0.01, 0.01, 0.02],
                            "vetores": [{"codigo": c, "ok": True, "q": 1, "dist_km": 60, "sigma_enu": [0.002, 0.002, 0.005]} for c in ("E1", "E2")],
                            "ajuste": {"residuos": [{"codigo": c, "enu": [0.001 * s, 0, 0]} for c, s in (("E1", 1), ("E2", -1))]}}})
    return ss, certo


def rover_falso(certo, q=1):
    """No lugar de gnss_rover.processar: o vetor verdadeiro entre as duas bases."""
    def f(rover, base, pasta):
        assert base["coord_rovers"] == "triangulacao" and rover["papel"] == "rover"
        return {"dxyz": [float(v) for v in certo[rover["id"]] - certo[base["id"]]], "cov": (np.eye(3) * 4e-6).tolist(),
                "q": q, "ratio": 20.0, "solucao": "fase"}
    return f


class Rede(unittest.TestCase):
    def setUp(self):
        import gnss_rede
        self.G = gnss_rede
        orig = gnss_rede.gnss_rover.processar
        self.addCleanup(setattr, gnss_rede.gnss_rover, "processar", orig)

    def _calc(self, ss, certo, q=1):
        self.G.gnss_rover.processar = rover_falso(certo, q)
        return self.G.calcular(ss, [s["id"] for s in ss], ".")

    def test_pares_e_arvore(self):
        ss, _ = bases_ensaio(((0, 0, 0),) * 4, ((10, 12), (10, 12), (11, 13), (15, 17)))
        p = self.G.pares(ss)
        self.assertEqual([(x["a"], x["b"], x["comum_s"]) for x in p], [("a", "b", 7200), ("b", "c", 3600), ("a", "c", 3600)])
        self.assertEqual([(x["a"], x["b"]) for x in self.G.arvore(p)], [("a", "b"), ("b", "c")])      # sem fechar o triângulo
        ss[0]["papel"] = "rover"
        self.assertEqual(len(self.G.pares(ss)), 1)

    def test_coerencia(self):
        """5 cm de desencontro entre as triangulações: a rede reparte-o e as bases ficam coerentes a poucos milímetros."""
        ss, certo = bases_ensaio()
        r = self._calc(ss, certo)
        self.assertAlmostEqual(r["vetores"][0]["desencontro"][0], 0.05, delta=0.002)
        x = {b["id"]: np.array(b["xyz"]) for b in r["bases"]}
        self.assertLess(np.linalg.norm((x["b"] - x["a"]) - (certo["b"] - certo["a"])), 0.004)
        self.assertAlmostEqual(r["bases"][0]["delta"]["e"], 0.025, delta=0.003)
        self.assertAlmostEqual(r["bases"][1]["delta"]["e"], -0.025, delta=0.003)
        self.assertEqual(r["gl"], 9)
        self.assertLess(r["chi2"]["valor"], r["chi2"]["sup"])
        self.assertGreater(self._calc(*bases_ensaio(((0, 0, 0), (0.5, 0, 0))))["sigma0"], 3)          # base errada: denuncia-se

    def test_sem_precisao_otimista(self):
        """Bases simultâneas com as mesmas estações: juntar bases não melhora a precisão absoluta."""
        s2 = self._calc(*bases_ensaio(((0, 0, 0),) * 2))["bases"][0]["sigma_enu"][0]
        s4 = self._calc(*bases_ensaio(((0, 0, 0),) * 4, ((10, 12),) * 4))["bases"][0]["sigma_enu"][0]
        so = (0.002 ** 2 + (0.005 + 0.2e-6 * 60000) ** 2) ** 0.5 / 2 ** 0.5
        self.assertGreater(s2, 0.95 * so)
        self.assertGreater(s4, 0.95 * so)

    def test_base_fraca_pesa_menos(self):
        """A triangulação de b não passa no próprio teste (σ₀ 5): a rede corrige b e quase não mexe em a."""
        ss, certo = bases_ensaio(((0, 0, 0), (0.2, 0, 0)))
        ss[1]["base"]["ajuste"].update(sigma0=5.0, chi2={"valor": 75.0, "inf": 0.2, "sup": 9.3})
        u = self._calc(ss, certo)
        self.assertEqual([b["fraca"] for b in u["bases"]], [False, True])
        self.assertLess(abs(u["bases"][0]["delta"]["e"]), 0.01)
        self.assertAlmostEqual(u["bases"][1]["delta"]["e"], -0.19, delta=0.01)

    def test_base_conhecida(self):
        """a fixa na coordenada certa, com a triangulação errada: a não mexe, b sai dela, as oficiais só conferem."""
        import gnss_rover
        ss, certo = bases_ensaio(((0.3, 0, 0), (0.2, 0, 0)))
        lat, lon, h = gnss_rover.gnss_coord.ecef_para_geod(*certo["a"])
        e, n = gnss_rover.gnss_coord.projetar(lat, lon, 31983)
        ss[0]["fixa"], ss[0]["coord_rovers"] = gnss_rover.fixa(ss[0], e, n, h), "fixa"
        self.assertAlmostEqual(gnss_rover.conferir_fixa(ss[0])["planta"], 0.3, delta=0.002)

        def falso(rover, base, pasta):
            self.assertEqual(base["coord_rovers"], "fixa")
            self.assertNotIn("orig", base)
            return {"dxyz": list(certo["b"] - certo["a"]), "cov": (np.eye(3) * 4e-6).tolist(), "q": 1, "ratio": 9.0, "solucao": "fase"}
        self.G.gnss_rover.processar = falso
        u = self.G.calcular(ss, ["a", "b"], ".")
        a, b = u["bases"]
        self.assertTrue(np.allclose(a["xyz"], certo["a"], atol=1e-4) and np.allclose(b["xyz"], certo["b"], atol=1e-3))
        self.assertEqual((a["fixa"], b["fixa"], u["gl"], u["sigma0"], [x["usado"] for x in u["longos"]]), (True, False, 0, None, [False] * 2))
        self.assertAlmostEqual(b["delta"]["e"], -0.2, delta=0.002)
        d = {"sessoes": ss, "rede": u}
        self.assertFalse(self.G.para_pagina(d)["ultima"]["caduca"])
        self.G.aceitar(ss, u)
        self.assertEqual([s["coord_rovers"] for s in ss], ["fixa", "rede"])
        self.assertFalse(self.G.para_pagina(d)["ultima"]["caduca"])
        ss[0]["fixa"] = gnss_rover.fixa(ss[0], e + 1, n, h)
        self.G.fixa_mudou(ss)
        self.assertTrue(self.G.para_pagina(d)["ultima"]["caduca"])
        self.assertEqual(gnss_rover.coordenada_base(ss[1])["fonte"], "triangulacao")
        ss[1]["fixa"], ss[1]["coord_rovers"] = ss[0]["fixa"], "fixa"
        with self.assertRaises(ValueError):
            self.G.calcular(ss, ["a", "b"], ".")                            # todas conhecidas: nada para ajustar

    def test_rota_da_conhecida(self):
        """Escrever a coordenada numa base por processar: fica em uso, os rovers seguem-na e o relatório abre."""
        import gnss
        import projeto_dados
        import test_gnss
        test_gnss._rbmc_ensaio()
        pid = AMB.projeto("ensaio_conhecida", epsg=31983)
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        arq.parent.mkdir(parents=True, exist_ok=True)
        ss, certo = bases_ensaio()
        a, r = ss
        b0 = a.pop("base")
        a["cabecalho"].update(lat=b0["lat"], lon=b0["lon"], h=b0["h"])
        r.update(papel="rover", base_id="a", rover={"dxyz": list(certo["b"] - certo["a"]), "cov": (np.eye(3) * 1e-6).tolist(), "q": 1})
        r.pop("base")
        arq.write_text(json.dumps({"versao": 1, "sessoes": ss}), "utf-8")
        p = lambda f: gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": "a", "fixa": f})  # noqa: E731
        ver = lambda: gnss.tratar_get("/api/gnss/estado", {"projeto": pid})[1]  # noqa: E731
        self.assertEqual(ver()["sistemas"]["a"], [31983, "SIRGAS2000 (2000,4)"])
        self.assertIsNone(ver()["sessoes"][1]["ponto"])
        for mau in ({"e": "x", "n": 1, "z": 2}, {"e": 1, "n": 2}, {"e": float("nan"), "n": 1, "z": 2}):
            self.assertEqual(p(mau)[0], 400)
        cod, x = p({"e": b0["e"], "n": b0["n"], "z": 1100.0, "nota": "<monografia>"})
        self.assertEqual((cod, x["sessao"]["coord_base_rovers"]["fonte"], x["sessao"]["fixa_dif"]["contra"]), (200, "fixa", "cabecalho"))
        d = ver()
        self.assertAlmostEqual(d["sessoes"][1]["ponto"]["e"] - b0["e"], 3000, delta=5)
        self.assertEqual([(q["solucao"], q["metodo"], len(q["avisos"])) for q in d["pontos"] if q["origem"] == "base"], [("fixa", "PG1", 1)])
        cod, x = gnss.tratar_post("/api/gnss/relatorio", {"projeto": pid, "id": "a", "abrir": False})
        self.assertEqual(cod, 200, x)
        self.assertIn("&lt;monografia&gt;", Path(x["ficheiro"]).read_text("utf-8"))
        orig = gnss.gnss_descargas.descarregar
        self.addCleanup(setattr, gnss.gnss_descargas, "descarregar", orig)
        gnss.gnss_descargas.descarregar = lambda itens, **k: [dict(i, estado="ok", ficheiro="x") for i in itens]
        s = ver()["sessoes"][0]
        gnss._efemerides_da_fixa(s)
        self.assertEqual({i["tipo"] for i in s["descargas"]}, {"efemerides", "antex"})
        self.assertEqual(p(None)[1]["sessao"]["coord_rovers"], "auto")
        self.assertIsNone(ver()["sessoes"][1]["ponto"])

    def test_conhecida_com_altitude(self):
        import gnss_rover
        import geoide
        orig = geoide.ondulacoes
        self.addCleanup(setattr, geoide, "ondulacoes", orig)
        ss, _ = bases_ensaio()
        geoide.ondulacoes = lambda la, lo, m=None: [{"n": -12.5, "modelo": "M", "datum": "D", "sigma": None}]
        f = gnss_rover.fixa(ss[0], ss[0]["base"]["e"], ss[0]["base"]["n"], 1100.0, "H")
        self.assertEqual((f["h"], f["z"], f["geoide"]["n"]), (1087.5, 1100.0, -12.5))
        geoide.ondulacoes = lambda la, lo, m=None: [None]
        with self.assertRaises(ValueError):
            gnss_rover.fixa(ss[0], ss[0]["base"]["e"], ss[0]["base"]["n"], 1100.0, "H")

    def test_recusas(self):
        ss, certo = bases_ensaio()
        for f in (lambda: self.G.calcular(ss, ["a"], "."), lambda: self._calc(ss, certo, q=2),
                  lambda: self._calc(*bases_ensaio(horas=((10, 12), (14, 16))))):
            with self.assertRaises(ValueError):
                f()
        ss[1]["base"]["epsg"] = 31982
        with self.assertRaises(ValueError):
            self._calc(ss, certo)

    def _dois_dias(self, erro=(0.04, 0, 0.1)):
        """O mesmo marco em dois dias (a, b): b no sítio de a, com a triangulação deslocada de `erro`."""
        ss, certo = bases_ensaio(((0, 0, 0), (-3000 + erro[0], erro[1], erro[2])), ((10, 12), (14, 16)))
        return ss, certo

    def test_mesmo_ponto(self):
        ss, certo = self._dois_dias()
        r = self.G.reocupacoes(ss)
        self.assertEqual([(x["a"], x["b"]) for x in r], [("a", "b")])
        with self.assertRaises(ValueError):
            self.G.calcular(ss, ["a", "b"], ".")                            # sem dizer que é o mesmo, nada as liga
        u = self.G.calcular(ss, ["a", "b"], ".", [["b", "a"]])
        self.assertEqual(u["bases"][0]["xyz"], u["bases"][1]["xyz"])
        self.assertAlmostEqual(u["reocupacoes"][0]["dif"][0], 0.04, delta=0.002)
        self.assertAlmostEqual(u["bases"][0]["delta"]["h"], 0.05, delta=0.003)
        so = (0.002 ** 2 + (0.005 + 0.2e-6 * 60000) ** 2) ** 0.5 / 2 ** 0.5
        self.assertLess(self.G.calcular(self._dois_dias((0, 0, 0))[0], ["a", "b"], ".", [["a", "b"]])["bases"][0]["sigma_enu"][0], 0.75 * so)
        self.assertEqual(self.G.reocupacoes(bases_ensaio(((0, 0, 0), (-3000, 0, 0)))[0]), [])           # simultâneas: não

    def test_mesmo_ponto_com_vetores(self):
        """a–b no primeiro dia; c, no segundo, é o mesmo marco que b: três sessões, dois pontos."""
        ss, certo = bases_ensaio(((0, 0, 0), (0, 0, 0), (-3000, 0, 0)), ((10, 12), (10, 12), (15, 17)))
        self.G.gnss_rover.processar = rover_falso(certo)
        u = self.G.calcular(ss, ["a", "b", "c"], ".", [["b", "c"]])
        self.assertEqual((len(u["bases"]), len(u["vetores"]), u["gl"], u["fora"]), (3, 1, 15, []))
        self.assertEqual(u["bases"][1]["xyz"], u["bases"][2]["xyz"])
        self.assertEqual(self.G.calcular(ss, ["a", "b", "c"], ".")["fora"], ["Base c"])

    def test_relatorio(self):
        import gnss
        import projeto_dados
        pid = AMB.projeto("ensaio_rede_rel", epsg=31983)
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        arq.parent.mkdir(parents=True, exist_ok=True)
        ss, _ = self._dois_dias((0.6, 0, 0))
        ss[0]["nome"] = "<Marco>"
        arq.write_text(json.dumps({"versao": 1, "sessoes": ss}), "utf-8")
        pedir = lambda acao, **k: gnss.tratar_post("/api/gnss/rede", {"projeto": pid, "acao": acao, "abrir": False, **k})  # noqa: E731
        self.assertEqual(pedir("relatorio")[0], 400)
        self.assertEqual(pedir("ajustar", ids=["a", "b"], mesmos=[["a", "b"]])[0], 200)
        texto = lambda: Path(pedir("relatorio")[1]["ficheiro"]).read_text("utf-8")  # noqa: E731
        h = texto()
        for x in ("&lt;Marco&gt;", "os vetores não concordam", "é só uma proposta", "Mesmo ponto em dias diferentes", "60,0"):
            self.assertIn(x, h)
        self.assertNotIn("Vetores entre bases</h2>", h)
        pedir("aceitar")
        self.assertIn("sim, aceites", texto())

    def test_rota_aceitar_e_anular(self):
        import gnss
        import projeto_dados
        pid = AMB.projeto("ensaio_rede", epsg=31983)
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        arq.parent.mkdir(parents=True, exist_ok=True)
        ss, certo = bases_ensaio()
        ss[0]["coord_rovers"] = "ppp"
        arq.write_text(json.dumps({"versao": 1, "sessoes": ss}), "utf-8")
        self.G.gnss_rover.processar = rover_falso(certo)
        ler = lambda: json.loads(arq.read_text("utf-8"))  # noqa: E731
        pedir = lambda acao, **k: gnss.tratar_post("/api/gnss/rede", {"projeto": pid, "acao": acao, **k})  # noqa: E731
        self.assertEqual(pedir("aceitar")[0], 400)
        self.assertEqual(pedir("x")[0], 400)
        cod, r = pedir("ajustar", ids=["a", "b"])
        self.assertEqual(cod, 200, r)
        self.assertEqual(ler()["sessoes"], ss)                              # só proposta: as bases não mudam
        self.assertFalse(r["rede"]["aceite"])
        cod, r = pedir("aceitar")
        cb = r["sessoes"][1]["coord_base_rovers"]
        self.assertEqual((cod, cb["fonte"], cb["e"]), (200, "rede", r["rede"]["ultima"]["bases"][1]["e"]))
        d = ler()
        self.assertEqual(d["sessoes"][1]["base"], ss[1]["base"])            # a triangulação fica como estava
        pedir("aceitar")                                                    # duas vezes não perde a escolha de antes
        d = ler()
        d["sessoes"][1]["base"]["processada"] = "p2"                        # reprocessada: a rede caduca
        arq.write_text(json.dumps(d), "utf-8")
        self.assertEqual(self.G.gnss_rover.coordenada_base(d["sessoes"][1])["fonte"], "triangulacao")
        self.assertEqual(pedir("aceitar")[0], 400)
        self.assertTrue(gnss.tratar_get("/api/gnss/estado", {"projeto": pid})[1]["rede"]["ultima"]["caduca"])
        cod, r = pedir("anular")
        self.assertEqual([s["coord_rovers"] for s in ler()["sessoes"]], ["ppp", "auto"])
        self.assertFalse(r["rede"]["aceite"] or any("rede" in s for s in ler()["sessoes"]))


if __name__ == "__main__":
    unittest.main()
