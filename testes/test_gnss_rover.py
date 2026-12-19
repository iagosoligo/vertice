"""test_gnss_rover.py — Separador GNSS, fase 3: pontos do rover contra a base do utilizador (gnss_rover.py), as rotas
(importar vários, papel, coord_rovers, /api/gnss/rover), a confirmação pelo DGPS, o sinal médio, a verificação com
ruído e o relatório. Numa cópia do programa (ambiente.py), com o rnx2rtkp trocado por um falso; o vetor zero real usa
os dados da ReNEP em testes/dados_gnss/ e salta se faltar o rnx2rtkp.
Correr: python testes/correr.py"""
import json
import math
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402
import test_gnss  # noqa: E402

AMB = None
DADOS = Path(__file__).resolve().parent / "dados_gnss"
CAB_POS = "% program   : RTKLIB ver.EX 2.5.1\n%  GPST  x-ecef(m)  y-ecef(m)  z-ecef(m)   Q  ns\n"


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()
    test_gnss.AMB = AMB


def tearDownModule():
    AMB.fechar()


def _pasta():
    return Path(tempfile.mkdtemp(dir=AMB.tmp))


def _grava(pasta, nome, texto):
    p = pasta / nome
    p.write_text(texto, "ascii", newline="\n")
    return p


def _epocas(h0, m0, m1, passo_s=30):
    out = []
    for s in range(m0 * 60, m1 * 60 + 1, passo_s):
        out.append(f"{h0:02d} {s // 60:02d} {s % 60:2d}.0000000")
    return tuple(out)


def _enu(xyz, ref):
    import gnss_coord as C
    lat, lon, _ = C.ecef_para_geod(*ref)
    la, lo = math.radians(lat), math.radians(lon)
    d = [a - b for a, b in zip(xyz, ref)]
    e = -math.sin(lo) * d[0] + math.cos(lo) * d[1]
    n = -math.sin(la) * math.cos(lo) * d[0] - math.sin(la) * math.sin(lo) * d[1] + math.cos(la) * d[2]
    u = math.cos(la) * math.cos(lo) * d[0] + math.cos(la) * math.sin(lo) * d[1] + math.sin(la) * d[2]
    return e, n, u


def _mais_enu(ref, e, n, u):
    import gnss_coord as C
    lat, lon, h = C.ecef_para_geod(*ref)
    la, lo = math.radians(lat), math.radians(lon)
    dx = -math.sin(lo) * e - math.sin(la) * math.cos(lo) * n + math.cos(la) * math.cos(lo) * u
    dy = math.cos(lo) * e - math.sin(la) * math.sin(lo) * n + math.cos(la) * math.sin(lo) * u
    dz = math.cos(la) * n + math.sin(la) * u
    return (ref[0] + dx, ref[1] + dy, ref[2] + dz)


class GnssSugerir(unittest.TestCase):
    """gnss_rover.sugerir_base: um ficheiro dentro da janela de uma base, perto e mais curto, é rover dela."""

    def _cab(self, ini, fim, lat=-22.45, lon=-46.82):
        return {"inicio": ini, "fim": fim, "lat": lat, "lon": lon}

    def test_sugerir(self):
        import gnss_rover as G
        base = {"id": "b1", "cabecalho": self._cab("2024-06-04T12:00:00", "2024-06-04T18:00:00")}
        self.assertEqual(G.sugerir_base(self._cab("2024-06-04T13:00:00", "2024-06-04T13:10:00", -22.451), [base]), "b1")
        self.assertIsNone(G.sugerir_base(self._cab("2024-06-04T11:00:00", "2024-06-04T13:10:00"), [base]))   # fora
        self.assertIsNone(G.sugerir_base(self._cab("2024-06-04T13:00:00", "2024-06-04T13:10:00", -23.5), [base]))  # longe
        self.assertIsNone(G.sugerir_base(self._cab("2024-06-04T12:00:00", "2024-06-04T17:00:00"), [base]))  # longa
        rover = dict(base, id="r1", papel="rover")
        self.assertIsNone(G.sugerir_base(self._cab("2024-06-04T13:00:00", "2024-06-04T13:10:00"), [rover]))


class GnssRoverRotas(unittest.TestCase):
    """As rotas com o rnx2rtkp falso: estático = verdade + DESVIO_FASE; DGPS = verdade + DESVIO_DGPS (±0,5 m)."""

    def setUp(self):
        import gnss_coord as C
        import gnss_descargas as D
        import gnss_rtklib as R
        (D.PASTA_CACHE / "antex").mkdir(parents=True, exist_ok=True)
        (D.PASTA_CACHE / "antex" / "igs20.atx").write_text(
            "TRM57971.00     NONE                                        TYPE / SERIAL NO\n", "ascii")
        self.R, self.correr_orig = R, R.correr
        self.base_xyz = C.geod_para_ecef(-22.45, -46.82, 670.0)
        self.verdade = _mais_enu(self.base_xyz, 300.0, -400.0, -40.0)
        self.desvio_fase = (0.0, 0.0, 0.0)
        self.confs = []

        def falso(args, pasta):
            conf = Path(args[args.index("-k") + 1]).read_text("ascii")
            pos = Path(args[args.index("-o") + 1])
            if "pos1-posmode       =single" in conf:            # verificação
                pos.write_text(CAB_POS + "".join(
                    f"2024/06/04 13:{i // 6:02d}:{(i % 6) * 10:02d}.000 {self.verdade[0] + 0.3 * math.sin(i):.4f} "
                    f"{self.verdade[1]:.4f} {self.verdade[2]:.4f}   5   8\n" for i in range(60)), "ascii")
                return 0
            self.confs.append(conf)
            if "pos1-posmode       =dgps" in conf:
                pos.write_text(CAB_POS + "".join(
                    f"2024/06/04 13:01:{i:02d}.000 {self.verdade[0] + 0.5 * math.sin(i):.4f} {self.verdade[1]:.4f} "
                    f"{self.verdade[2] + 0.5 * math.cos(i):.4f}   4   8\n" for i in range(30)), "ascii")
                return 0
            x, y, z = _mais_enu(self.verdade, *self.desvio_fase)
            pos.write_text(CAB_POS + f"2024/06/04 13:05:00.000 {x:.4f} {y:.4f} {z:.4f}   1   8   0.0020   0.0020   0.0040"
                                     "   0.0000   0.0000   0.0000   0.00    7.5\n", "ascii")
            return 0
        R.correr = falso

    def tearDown(self):
        self.R.correr = self.correr_orig

    def _projeto(self, nome, com_base=True):
        """Projeto com a base (30 min) e o rover (10 min dentro) importados no mesmo lote; a base com uma coordenada."""
        import gnss
        import gnss_coord as C
        import projeto_dados
        pid = AMB.projeto(nome, epsg=31983)
        pasta = projeto_dados.pasta(pid) / "gnss"
        p = _pasta()
        rov = _grava(p, "a_rover.24o", test_gnss._rinex3(xyz=self.verdade, epocas=_epocas(13, 0, 10), dia="2024 06 04")
                     .replace("10     0    0.0000000", "13     0    0.0000000"))
        bas = _grava(p, "b_base.24o", test_gnss._rinex3(xyz=self.base_xyz, epocas=_epocas(12, 50, 59) + _epocas(13, 0, 59),
                                                          dia="2024 06 04").replace("10     0    0.0000000", "12    50    0.0000000"))
        cod, r = gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminhos": [str(rov), str(bas)]})
        self.assertEqual(cod, 200, r)
        por_nome = {s["ficheiro"].split("/")[-1]: s for s in r["sessoes"]}
        base, rover = por_nome["b_base.24o"], por_nome["a_rover.24o"]
        self.assertNotEqual(rover["nome"], base["nome"])          # o marcador repetido passa ao nome do ficheiro
        d = json.loads((pasta / "gnss.json").read_text("utf-8"))
        b = next(s for s in d["sessoes"] if s["id"] == base["id"])
        nav = _grava(p, "brdc.rnx", "nav\n")
        b["descargas"] = [{"tipo": "efemerides", "nome": "brdc.rnx", "estado": "ok", "ficheiro": str(nav)}]
        if com_base:
            lat, lon, h = C.ecef_para_geod(*self.base_xyz)
            e, n = C.projetar(lat, lon, 31983)
            b["base"] = {"xyz": list(self.base_xyz), "lat": lat, "lon": lon, "h": h, "e": e, "n": n, "epsg": 31983,
                         "referencial": "SIRGAS2000 (2000,4)", "sigma_enu": [0.003, 0.003, 0.006]}
        (pasta / "gnss.json").write_text(json.dumps(d), "utf-8")
        return pid, base["id"], rover["id"], rover

    def test_importar_lote_e_papel(self):
        pid, bid, rid, rover = self._projeto("rover_lote")
        self.assertEqual(rover.get("papel"), "rover")
        self.assertEqual(rover.get("base_id"), bid)
        self.assertEqual(rover.get("estacoes"), [])

    def test_processar_rover(self):
        import gnss
        pid, bid, rid, _ = self._projeto("rover_ok")
        cod, r = gnss.tratar_post("/api/gnss/rover", {"projeto": pid, "id": rid})
        self.assertEqual(cod, 200, r)
        s = r["sessao"]
        self.assertEqual(s["rover"]["solucao"], "fase")
        self.assertEqual(s["rover"]["q"], 1)
        self.assertTrue(s.get("verificacao"))                     # verificado com as efemérides da base
        e, n, u = _enu(s["ponto"]["xyz"], self.verdade)
        self.assertLess(math.hypot(e, n, u), 1e-3)
        self.assertAlmostEqual(s["rover"]["comprimento_m"], math.dist(self.verdade, self.base_xyz), places=2)
        self.assertGreater(s["ponto"]["sigma_enu"][0], s["ponto"]["sigma_vetor_enu"][0])   # soma a σ da base
        conf = next(c for c in self.confs if "=static" in c)
        self.assertIn("ant2-anttype       =TRM57971.00     NONE", conf)
        self.assertIn("ant2-antdelu       =1.5000", conf)              # a altura da base
        self.assertIn("ant1-antdelu       =1.5000", conf)              # a do rover
        # na base: a coordenada que os rovers usam
        cod, est = gnss.tratar_get("/api/gnss/estado", {"projeto": pid})
        b = next(x for x in est["sessoes"] if x["id"] == bid)
        self.assertEqual(b["coord_base_rovers"]["fonte"], "triangulacao")

    def test_mudar_coordenada_da_base(self):
        import gnss
        pid, bid, rid, _ = self._projeto("rover_ibge")
        gnss.tratar_post("/api/gnss/rover", {"projeto": pid, "base_id": bid})
        est = gnss.tratar_get("/api/gnss/estado", {"projeto": pid})[1]
        b = next(x for x in est["sessoes"] if x["id"] == bid)
        e0 = next(x for x in est["sessoes"] if x["id"] == rid)["ponto"]["e"]
        bb = b["base"]
        gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": bid, "ibge": {"e": bb["e"] + 1.0, "n": bb["n"], "h": bb["h"]}})
        est = gnss.tratar_get("/api/gnss/estado", {"projeto": pid})[1]
        p = next(x for x in est["sessoes"] if x["id"] == rid)["ponto"]
        self.assertEqual(p["fonte"], "ibge")                           # o Automático prefere o IBGE-PPP
        self.assertAlmostEqual(p["e"] - e0, 1.0, places=3)
        self.assertIsNone(p["sigma_base_enu"])
        gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": bid, "coord_rovers": "triangulacao"})
        est = gnss.tratar_get("/api/gnss/estado", {"projeto": pid})[1]
        self.assertAlmostEqual(next(x for x in est["sessoes"] if x["id"] == rid)["ponto"]["e"], e0, places=4)
        cod, r = gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": bid, "coord_rovers": "xpto"})
        self.assertEqual(cod, 400)

    def test_fase_incoerente_fica_dgps(self):
        import gnss
        pid, bid, rid, _ = self._projeto("rover_dgps")
        self.desvio_fase = (12.0, 0.0, -40.0)                          # "fixa" errada, como debaixo de árvores
        cod, r = gnss.tratar_post("/api/gnss/rover", {"projeto": pid, "id": rid})
        self.assertEqual(cod, 200, r)
        rv = r["sessao"]["rover"]
        self.assertEqual(rv["solucao"], "dgps")
        self.assertEqual(rv["q"], 4)
        self.assertTrue(any("código diferencial" in a for a in rv["avisos"]))
        e, n, u = _enu(r["sessao"]["ponto"]["xyz"], self.verdade)
        self.assertLess(math.hypot(e, n), 0.5)
        self.assertGreater(r["sessao"]["ponto"]["sigma_enu"][0], 0.1)  # precisão de decímetros a metros

    def test_erros(self):
        import gnss
        pid, bid, rid, _ = self._projeto("rover_erros", com_base=False)
        cod, r = gnss.tratar_post("/api/gnss/rover", {"projeto": pid, "id": rid})
        self.assertEqual(cod, 400)
        self.assertIn("ainda não tem coordenada", r["erro"])
        self.assertEqual(gnss.tratar_post("/api/gnss/rover", {"projeto": pid, "id": bid})[0], 400)
        self.assertEqual(gnss.tratar_post("/api/gnss/processar", {"projeto": pid, "id": rid})[0], 400)
        self.assertEqual(gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": rid, "papel": "x"})[0], 400)
        cod, r = gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": bid, "papel": "rover"})
        self.assertEqual(cod, 400)                                     # é a base de um rover
        cod, r = gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": rid, "papel": "base"})
        self.assertEqual(cod, 200)
        self.assertNotIn("papel", r["sessao"])
        self.assertIn("coord_base_rovers", r["sessao"])

    def test_relatorio_com_pontos(self):
        import gnss
        import gnss_relatorio
        pid, bid, rid, _ = self._projeto("rover_relatorio")
        gnss.tratar_post("/api/gnss/rover", {"projeto": pid, "base_id": bid})
        d = json.loads((Path(AMB.pasta(pid)) / "gnss" / "gnss.json").read_text("utf-8"))
        b = next(s for s in d["sessoes"] if s["id"] == bid)
        import test_gnss_base
        coord = {k: b["base"][k] for k in ("xyz", "lat", "lon", "h", "e", "n", "epsg", "sigma_enu")}
        b["base"] = dict(test_gnss_base._base_inventada(1), **coord)
        (Path(AMB.pasta(pid)) / "gnss" / "gnss.json").write_text(json.dumps(d), "utf-8")
        cod, r = gnss.tratar_post("/api/gnss/relatorio", {"projeto": pid, "id": rid, "abrir": False})   # o do rover = o da base
        self.assertEqual(cod, 200, r)
        html = Path(r["ficheiro"]).read_text("utf-8")
        self.assertIn("Pontos levantados com o rover", html)
        self.assertIn("triangulação", html)
        self.assertIsNotNone(gnss_relatorio)


class GnssSinal(unittest.TestCase):
    """gnss_rtklib: sinal médio do GPS L1 e o resumo do DGPS."""

    def test_snr(self):
        import gnss_rtklib as R
        t = test_gnss._rinex3().replace("G    4 C1C L1C C2W L2W", "G    3 C1C L1C S1C    ")
        t = t.replace("G01  20000000.000   105000000.000   20000001.000    81000000.000",
                      "G01  20000000.000   105000000.000          33.000 ")
        p = _grava(_pasta(), "snr.rnx", t)
        self.assertAlmostEqual(R.snr_medio(p), 33.0)
        self.assertIsNone(R.snr_medio(_grava(_pasta(), "sem.rnx", test_gnss._rinex3())))

    def test_resumo_dgps(self):
        import gnss_rtklib as R
        x0 = test_gnss.BRAZ
        serie = [(datetime(2024, 6, 4, 13, 0, i), [x0[0] + (i % 3 - 1), x0[1], x0[2]], 4, 8) for i in range(9)]
        r = R.resumo_dgps(serie)
        self.assertEqual(r["n"], 9)
        for a, b in zip(r["xyz"], x0):
            self.assertAlmostEqual(a, b, places=6)                      # a mediana
        self.assertAlmostEqual(math.hypot(*r["disp_enu"]), math.sqrt(2 / 3), places=6)
        self.assertIsNone(R.resumo_dgps(serie[:2]))


class GnssVerificarRuido(unittest.TestCase):
    """gnss_verificar.analisar: com ±15 m de ruído (sinal fraco) parado não é movimento; andar 200 m continua a ser."""

    def _serie(self, ruido, salto=0.0):
        import gnss_coord as C
        x0 = C.geod_para_ecef(-22.45, -46.82, 650.0)
        out = []
        for i in range(600):                                         # 10 min de 1 em 1 s
            e = ruido * math.sin(i * 1.7) + (salto if i >= 300 else 0.0)
            n = ruido * math.cos(i * 2.3)
            out.append((datetime(2024, 6, 4, 13, i // 60, i % 60), _mais_enu(x0, e, n, 0.0), 7))
        return out

    def test_ruido_parado(self):
        import gnss_verificar as V
        r = V.analisar(self._serie(12.0), 1.0)
        self.assertFalse(r["movimento"])
        self.assertTrue(any("muito ruído" in a for a in r["avisos"]))
        self.assertGreater(r["limite_movimento_m"], 5.0)

    def test_ruido_e_andou(self):
        import gnss_verificar as V
        self.assertTrue(V.analisar(self._serie(12.0, salto=200.0), 1.0)["movimento"])

    def test_limpo_igual(self):
        import gnss_verificar as V
        r = V.analisar(self._serie(0.5), 1.0)
        self.assertFalse(r["movimento"])
        self.assertEqual(r["limite_movimento_m"], V.SALTO_MAX_M)
        self.assertTrue(V.analisar(self._serie(0.5, salto=20.0), 1.0)["movimento"])


class GnssVetorZero(unittest.TestCase):
    """Vetor real (RTKLIB) da IGP0 contra ela própria com alturas diferentes: a diferença tem de ser só a das alturas,
    com a antena e a altura da base dadas à mão (ant2), como num rover contra a base do utilizador."""

    def test_vetor_zero(self):
        import gzip
        import gnss_rinex
        import gnss_rtklib as R
        real = Path(__file__).resolve().parents[1] / "app" / "gnss_bin" / "rnx2rtkp.exe"
        if not real.is_file():
            self.skipTest("falta o rnx2rtkp (python gnss_preparar.py --rtklib)")
        antes, R.RNX2RTKP = R.RNX2RTKP, real
        self.addCleanup(setattr, R, "RNX2RTKP", antes)
        obs = DADOS / "igp0316j_30s.rnx.gz"
        cab = gnss_rinex.ler_cabecalho(obs)
        trab = _pasta()
        atx = trab / "antenas.atx"
        atx.write_bytes(gzip.decompress((DADOS / "antenas.atx.gz").read_bytes()))
        base = gnss_rinex.ler_cabecalho(obs)
        import gnss_coord as C
        bxyz = C.geod_para_ecef(base["lat"], base["lon"], base["h"])
        r = R.processar_vetor(obs, [obs], [DADOS / "igp0316j.26n.gz", DADOS / "igp0316j.26l.gz"], bxyz, cab["antena"],
                              0.5, atx, datetime(2026, 11, 12, 9), datetime(2026, 11, 12, 9, 20), trab,
                              {"antena_base": cab["antena"], "altura_base": 0.2}, diagnostico=True)
        self.assertTrue(r["ok"], r)
        e, n, u = _enu(r["xyz"], bxyz)
        self.assertLess(math.hypot(e, n), 0.005, (e, n))
        self.assertAlmostEqual(u, 0.2 - 0.5, delta=0.005)
        self.assertIsNotNone(r["dgps"])
        self.assertGreater(r["snr"]["rover"] or 0, 0)


if __name__ == "__main__":
    unittest.main()
