"""test_gnss_rtk.py — Separador GNSS, fase 4: leitura dos CSV dos RTK (gnss_rtk.py), translação pela base corrigida,
as rotas (importar, alterar, apagar, relatório) e as saídas (gnss_saidas.py: CSV/TXT, pontos do projeto, SIGEF).
Numa cópia do programa (ambiente.py); a base "processada" escreve-se à mão no gnss.json.
Correr: python testes/correr.py"""
import json
import math
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

AMB = None
CAB = ("Nome,Código,Latitude Original,Longitude Original,Altitude Original,Latitude,Longitude,Altitude,Altura Antena,"
       "Norte,Este,Elevação,Solução,HRMS,VRMS,Data local,Hora local,Base ID,Base Latitude,Base Longitude,Base Altitude,"
       "Base North,Base East,Base Height\n")


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


def _gms(g, pos="N", neg="S"):
    s = "-" if g < 0 else ""
    a = abs(g)
    gr, mi = int(a), int((a - int(a)) * 60)
    se = (a - gr - mi / 60) * 3600
    return f"{s}{gr}°{mi:02d}'{se:.4f}\""


def _linha(nome, lat, lon, h, sol, base, base_id="1", hb=None):
    import gnss_coord as C
    e, n = C.projetar(lat, lon, 31983)
    be, bn = C.projetar(base[0], base[1], 31983)
    return (f"{nome},Cod,{_gms(lat)},{_gms(lon)},{h},{_gms(lat)},{_gms(lon)},{h},2.0,{n:.3f},{e:.3f},{h},{sol},0.010,0.020,"
            f"2024-05-28,10:00:00,{base_id},{_gms(base[0])},{_gms(base[1])},{(hb or base[2]) + 1.79:.3f},{bn:.3f},{be:.3f},"
            f"{hb or base[2]:.3f}\n")


class GnssLerCsv(unittest.TestCase):
    def test_angulo(self):
        import gnss_rtk as R
        self.assertAlmostEqual(R.angulo("-22°26'57.1055\""), -(22 + 26 / 60 + 57.1055 / 3600), places=9)
        self.assertAlmostEqual(R.angulo("22 26 57.1 S"), -(22 + 26 / 60 + 57.1 / 3600), places=9)
        self.assertAlmostEqual(R.angulo("-46.8204"), -46.8204)
        self.assertIsNone(R.angulo(""))

    def test_coletora_cp1252(self):
        import gnss_rtk as R
        base = (-22.4491957, -46.8204894, 672.27)
        t = CAB + _linha("base", -22.8163, -47.0627, 622.98, "FIXO", (-22.8163, -47.0627, 621.2), "0") \
            + _linha("pt1", -22.4490, -46.8225, 686.9, "FLUTUAR", base) + _linha("pt2", -22.4480, -46.8215, 680.1, "FIXO", base)
        pontos, avisos = R.ler_csv(t.encode("cp1252"))
        self.assertEqual(avisos, [])
        self.assertEqual([p["nome"] for p in pontos], ["base", "pt1", "pt2"])
        self.assertEqual(pontos[1]["solucao"], "flutuante")
        self.assertEqual(pontos[2]["solucao"], "fixo")
        self.assertAlmostEqual(pontos[1]["base"]["h"], 672.27)               # a do marco, não a do ARP
        self.assertAlmostEqual(pontos[1]["base"]["h_arp"], 674.06)
        g = R.agrupar(pontos)
        self.assertEqual([len(x["pontos"]) for x in g], [1, 2])

    def test_simples(self):
        import gnss_rtk as R
        p, _ = R.ler_csv(b"pt1,7516473.172,312857.273,649.041,\npt2,7516504.219,312841.147,657.122,\n")
        self.assertEqual(p[0]["n"], 7516473.172)
        self.assertEqual(p[0]["e"], 312857.273)
        self.assertIsNone(p[0]["base"])
        p, _ = R.ler_csv("pt1,-22°26'52.0478\",-46°49'06.8874\",649.04,\n".encode("utf-8"))
        self.assertAlmostEqual(p[0]["lat"], -(22 + 26 / 60 + 52.0478 / 3600))
        p, _ = R.ler_csv(b"P;N;E;Z\npt1;7516473,172;312857,273;649,041\n")    # ponto e vírgula, vírgula decimal
        self.assertEqual(p[0]["e"], 312857.273)

    def test_sem_colunas(self):
        import gnss_rtk as R
        p, a = R.ler_csv(b"Nome,Cor\npt1,azul\n")
        self.assertEqual(p, [])
        self.assertTrue(a)


class GnssRtkRotas(unittest.TestCase):
    BASE = (-22.4491953, -46.8204892, 672.212)      # a base "processada"

    def _projeto(self, nome):
        import gnss_coord as C
        import projeto_dados
        pid = AMB.projeto(nome, epsg=31983)
        pasta = projeto_dados.pasta(pid) / "gnss"
        pasta.mkdir(parents=True, exist_ok=True)
        lat, lon, h = self.BASE
        e, n = C.projetar(lat, lon, 31983)
        base = {"id": "b1", "nome": "A", "ficheiro": "brutos/b.24o", "cabecalho": {"lat": lat, "lon": lon},
                "estacoes": [], "descargas": [],
                "base": {"xyz": list(C.geod_para_ecef(lat, lon, h)), "lat": lat, "lon": lon, "h": h, "e": e, "n": n,
                         "epsg": 31983, "referencial": "SIRGAS2000", "sigma_enu": [0.003, 0.004, 0.012]}}
        (pasta / "gnss.json").write_text(json.dumps({"versao": 1, "sessoes": [base]}), "utf-8")
        # RTK com a base 3 cm a leste e 6 cm acima da corrigida
        import gnss_coord as C2
        be, bn = C2.projetar(lat, lon, 31983)
        blat, blon = C2.desprojetar(be - 0.03, bn, 31983)
        rtkb = (blat, blon, h + 0.06)
        t = CAB + _linha("base", -22.8163, -47.0627, 622.98, "FIXO", (-22.8163, -47.0627, 621.2), "0") \
            + _linha("pt1", -22.4490, -46.8225, 686.9, "FLUTUAR", rtkb) + _linha("pt2", -22.4480, -46.8215, 680.1, "FIXO", rtkb)
        csv = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "rtk.csv"
        csv.write_bytes(t.encode("cp1252"))
        return pid, pasta, csv

    def test_importar_e_transladar(self):
        import gnss
        import gnss_coord as C
        pid, pasta, csv = self._projeto("rtk_transladar")
        cod, r = gnss.tratar_post("/api/gnss/rtk/importar", {"projeto": pid, "caminhos": [str(csv)]})
        self.assertEqual(cod, 200, r)
        g0, g1 = r["rtk"][0]["grupos"]
        self.assertIsNone(g0["base_id"])                     # a estação a 47 km: sem translação
        self.assertIsNone(g0["delta"])
        self.assertEqual(g1["base_id"], "b1")
        self.assertAlmostEqual(g1["delta"]["e"], 0.03, delta=0.004)     # os GMS do CSV têm 4 casas (3 mm)
        self.assertAlmostEqual(g1["delta"]["n"], 0.0, delta=0.004)
        self.assertAlmostEqual(g1["delta"]["h"], -0.06, places=3)
        p = g1["pontos"][0]
        self.assertAlmostEqual(p["depois"]["e"] - p["antes"]["e"], g1["delta"]["e"], places=9)
        self.assertAlmostEqual(p["sigma"][0], math.hypot(0.01, 0.003), places=6)   # coletora ⊕ base
        self.assertTrue(p["avisos"])                          # flutuante
        self.assertTrue((pasta / r["rtk"][0]["ficheiro"]).is_file())    # a cópia do ficheiro
        # o estado traz os pontos finais: a base + 3 RTK
        cod, est = gnss.tratar_get("/api/gnss/estado", {"projeto": pid})
        self.assertEqual([x["origem"] for x in est["pontos"]], ["base", "rtk", "rtk", "rtk"])
        self.assertEqual(est["pontos"][0]["metodo"], "PG1")
        self.assertEqual(est["pontos"][2]["metodo"], "PG6")
        self.assertEqual(est["pontos"][1]["nome"], "base")
        self.assertIn("sem translação", est["pontos"][1]["avisos"])
        # IBGE-PPP escrito na base: os pontos acompanham, sem reimportar
        e, n = C.projetar(self.BASE[0], self.BASE[1], 31983)
        gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": "b1", "ibge": {"e": e + 0.5, "n": n, "h": self.BASE[2]}})
        est = gnss.tratar_get("/api/gnss/estado", {"projeto": pid})[1]
        self.assertAlmostEqual(est["rtk"][0]["grupos"][1]["delta"]["e"], 0.53, delta=0.004)
        self.assertEqual(est["pontos"][0]["metodo"], "PG9")

    def test_alterar_e_apagar(self):
        import gnss
        pid, pasta, csv = self._projeto("rtk_alterar")
        r = gnss.tratar_post("/api/gnss/rtk/importar", {"projeto": pid, "caminhos": [str(csv)]})[1]
        lid = r["rtk"][0]["id"]
        cod, r = gnss.tratar_post("/api/gnss/rtk/alterar", {"projeto": pid, "id": lid, "grupo": 1, "base_id": None})
        self.assertEqual(cod, 200)
        self.assertIsNone(r["rtk"][0]["grupos"][1]["delta"])          # escolhido "sem translação": não volta a ligar
        cod, r = gnss.tratar_post("/api/gnss/rtk/alterar", {"projeto": pid, "id": lid, "grupo": 0, "base_id": "b1"})
        self.assertIsNotNone(r["rtk"][0]["grupos"][0]["delta"])
        self.assertTrue(r["rtk"][0]["grupos"][0]["avisos"])           # Δ de 47 km
        self.assertEqual(gnss.tratar_post("/api/gnss/rtk/alterar", {"projeto": pid, "id": lid, "grupo": 9, "base_id": None})[0], 400)
        self.assertEqual(gnss.tratar_post("/api/gnss/rtk/alterar", {"projeto": pid, "id": lid, "grupo": 0, "base_id": "x"})[0], 400)
        self.assertEqual(gnss.tratar_post("/api/gnss/rtk/alterar", {"projeto": pid, "id": lid, "grupo": 0,
                                                                     "base_rtk": {"e": "a"}})[0], 400)
        cod, r = gnss.tratar_post("/api/gnss/rtk/relatorio", {"projeto": pid, "id": lid, "abrir": False})
        self.assertEqual(cod, 200, r)
        html = Path(r["ficheiro"]).read_text("utf-8")
        self.assertIn("Translação dos pontos RTK", html)
        self.assertIn("pt2", html)
        cod, r = gnss.tratar_post("/api/gnss/rtk/apagar", {"projeto": pid, "id": lid})
        self.assertEqual((cod, r["rtk"]), (200, []))
        self.assertEqual(gnss.tratar_post("/api/gnss/rtk/apagar", {"projeto": pid, "id": lid})[0], 404)

    def test_csv_simples_com_base_a_mao(self):
        import gnss
        import gnss_coord as C
        pid, pasta, _ = self._projeto("rtk_simples")
        e, n = C.projetar(self.BASE[0], self.BASE[1], 31983)
        csv = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "simples.csv"
        csv.write_text(f"p1,{n + 100:.3f},{e + 50:.3f},650.000,\n", "ascii")
        r = gnss.tratar_post("/api/gnss/rtk/importar", {"projeto": pid, "caminhos": [str(csv)]})[1]
        g = r["rtk"][0]["grupos"][0]
        self.assertIsNone(g["delta"])
        self.assertTrue(g["avisos"])
        cod, r = gnss.tratar_post("/api/gnss/rtk/alterar", {"projeto": pid, "id": r["rtk"][0]["id"], "grupo": 0,
                                                           "base_rtk": {"e": e - 0.1, "n": n, "h": 672.0}, "base_id": "b1"})
        g = r["rtk"][0]["grupos"][0]
        self.assertAlmostEqual(g["delta"]["e"], 0.1, places=4)
        self.assertAlmostEqual(g["pontos"][0]["depois"]["e"], e + 50.1, places=3)
        self.assertAlmostEqual(g["pontos"][0]["depois"]["h"], 650.212, places=3)

    def test_saidas(self):
        import gnss
        import projeto_dados
        pid, pasta, csv = self._projeto("rtk_saidas")
        self.assertEqual(gnss.tratar_post("/api/gnss/saidas", {"projeto": pid, "acao": "xpto"})[0], 400)
        gnss.tratar_post("/api/gnss/rtk/importar", {"projeto": pid, "caminhos": [str(csv)]})
        cod, r = gnss.tratar_post("/api/gnss/saidas", {"projeto": pid, "acao": "csv"})
        self.assertEqual((cod, r["n"]), (200, 4))
        linhas = Path(r["ficheiro"]).read_text("utf-8").splitlines()
        self.assertEqual(linhas[0], "Nome,E,N,h,sigma_E,sigma_N,sigma_h,Metodo,Origem,Solucao,Altitude,sigma_Altitude,Ondulacao,Geoide")
        self.assertIn(",PG6,rtk,fixo", linhas[-1])
        self.assertNotIn(";", "".join(linhas))
        r = gnss.tratar_post("/api/gnss/saidas", {"projeto": pid, "acao": "txt"})[1]
        self.assertEqual(len(Path(r["ficheiro"]).read_text("utf-8").split("\n")[0].split()), 5)
        # pontos do projeto: um ponto com o mesmo nome (de outra origem) fica de fora; reenviar substitui
        projeto_dados.adicionar_pontos(pid, [{"num": "pt1", "x": 1, "y": 2, "z": 3}])
        cod, r = gnss.tratar_post("/api/gnss/saidas", {"projeto": pid, "acao": "pontos"})
        self.assertEqual((cod, r["enviados"], r["repetidos"]), (200, 3, ["pt1"]))
        cod, r = gnss.tratar_post("/api/gnss/saidas", {"projeto": pid, "acao": "pontos"})
        self.assertEqual((r["enviados"], r["substituidos"]), (3, 3))
        pts = projeto_dados.ler_pontos(pid)["pontos"]
        self.assertEqual(len(pts), 4)
        self.assertEqual({p["fonte"] for p in pts if p["num"] != "pt1"}, {"csv:GNSS"})
        # SIGEF: sem sigef.json cria-o; junta-se aos sigmas que já lá estavam
        cod, r = gnss.tratar_post("/api/gnss/saidas", {"projeto": pid, "acao": "sigef"})
        self.assertEqual((cod, r["enviados"]), (200, 4))
        sig = json.loads((projeto_dados.pasta(pid) / "sigef.json").read_text("utf-8"))
        self.assertEqual(sig["sigmas_pontos"]["A"]["metodo"], "PG1")
        self.assertEqual(sig["sigmas_pontos"]["pt2"]["metodo"], "PG6")
        self.assertAlmostEqual(sig["sigmas_pontos"]["A"]["lat"], 0.004)        # σN → latitude
        self.assertAlmostEqual(sig["sigmas_pontos"]["A"]["lon"], 0.003)


if __name__ == "__main__":
    unittest.main()
