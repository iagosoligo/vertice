"""test_gnss_base.py — Separador GNSS, fase 2a (base por triangulação): velocidades do VEMOS e épocas, vetores do
RTKLIB, ajuste MMQ, processar a base no servidor e relatório. Numa cópia do programa (ambiente.py), sem internet.
O teste do vetor real usa os dados de ensaio da ReNEP em testes/dados_gnss/ e salta se faltar o rnx2rtkp.
Correr: python testes/correr.py"""
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402
import test_gnss  # noqa: E402
from test_gnss import _Resposta  # noqa: E402

AMB = None
DADOS = Path(__file__).resolve().parent / "dados_gnss"


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()
    test_gnss.AMB = AMB


def tearDownModule():
    AMB.fechar()


GRELHA = """VEMOS de ensaio
Reference Frame: ITRF2020
Column 1 Latitude [dec degrees]

 -15.0   -48.0    0.0128   -0.0038   0.0003   0.0000
 -15.0   -47.0    0.0128   -0.0040   0.0003   0.0000
 -16.0   -48.0    0.0126   -0.0038   0.0003   0.0000
 -16.0   -47.0    0.0126   -0.0040   0.0003   0.0000
 -20.0   -40.0    0.0100   -0.0020   0.0003   0.0000
"""


def _grelha(texto=GRELHA):
    import gnss_vemos as V
    p = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "VEMOS.TXT"
    p.write_text(texto, "latin-1")
    return V.ler_vemos(p)


class GnssVemos(unittest.TestCase):
    """gnss_vemos.py: velocidades do VEMOS (grelha de 1°) e épocas."""

    def test_bilinear(self):
        import gnss_vemos as V
        vn, ve = V.velocidade(-15.5, -47.5, _grelha())
        self.assertAlmostEqual(vn, 0.0127, places=7)
        self.assertAlmostEqual(ve, -0.0039, places=7)

    def test_canto_em_falta(self):
        import gnss_vemos as V
        g = _grelha(GRELHA.replace(" -16.0   -47.0    0.0126   -0.0040   0.0003   0.0000\n", ""))
        vn, ve = V.velocidade(-15.5, -47.5, g)
        self.assertAlmostEqual(vn, 0.012733, places=5)

    def test_fora_da_grelha(self):
        import gnss_vemos as V
        with self.assertRaisesRegex(ValueError, "fora do VEMOS"):
            V.velocidade(-30.0, -10.0, _grelha())

    def test_ecef(self):
        import gnss_vemos as V
        v = V.velocidade_ecef(0, 0, 0.01, 0.02)
        for a, b in zip(v, (0, 0.02, 0.01)):
            self.assertAlmostEqual(a, b, places=9)

    def test_epoca(self):
        import gnss_vemos as V
        self.assertAlmostEqual(V.epoca_decimal(datetime(2026, 11, 12, 9, 30)), 2026.86410, places=5)
        self.assertAlmostEqual(V.epoca_decimal(datetime(2000, 5, 27)), 2000.4, places=2)

    def test_levar(self):
        import gnss_vemos as V
        for a, b in zip(V.levar((1, 2, 3), (0.01, 0, -0.02), 2000.4, 2026.4), (1.26, 2, 2.48)):
            self.assertAlmostEqual(a, b, places=9)

    def test_vemos2009(self):
        """O VEMOS2009 (4 colunas) descarrega-se na primeira vez e escolhe-se nas opções; o Automático é o VEMOS2022."""
        import gnss_opcoes as O
        import gnss_vemos as V
        antes = V.ARQ_VEMOS2009
        V.ARQ_VEMOS2009 = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "VEMOS2009.TXT"
        grelha = "VEMOS2009 de ensaio\n" + "".join(f"{a:6.1f} {o:7.1f}  0.0115  -0.0033\n" for a in (-23, -22) for o in (-47, -46))
        pedidos = []
        def abrir(url, timeout=None):
            pedidos.append(url)
            return _Resposta(grelha.encode("latin-1"))
        try:
            arq = V.arquivo("VEMOS2009", abrir_url=abrir)
            self.assertEqual((arq, pedidos), (V.ARQ_VEMOS2009, [V.URL_VEMOS2009]))
            V.arquivo("VEMOS2009", abrir_url=abrir)
            self.assertEqual(len(pedidos), 1)                       # já não descarrega outra vez
            vn, ve = V.velocidade(-22.48, -46.32, modelo="VEMOS2009")
            self.assertAlmostEqual(vn, 0.0115, places=7)
            self.assertAlmostEqual(ve, -0.0033, places=7)
        finally:
            V.ARQ_VEMOS2009 = antes
        self.assertEqual(V.arquivo(None), V.ARQ_VEMOS)
        self.assertIn("Drewes", V.citacao("VEMOS2009"))
        o = O.normalizar({"velocidades": "VEMOS2009"})
        self.assertEqual(O.modelo_velocidades(o), "VEMOS2009")
        self.assertFalse(O.automatico(o))
        self.assertEqual(O.modelo_velocidades(O.normalizar({})), "VEMOS2022")
        with self.assertRaises(O.ErroOpcoes):
            O.normalizar({"velocidades": "VEMOS1999"})

    def test_preparar_vemos(self):
        import gnss_preparar as P
        import gnss_vemos as V
        antes = V.ARQ_VEMOS
        V.ARQ_VEMOS = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "VEMOS2022.TXT"
        try:
            self.assertFalse(P.ferramentas()["vemos"])
            arq = P.descarregar_vemos(abrir_url=lambda url, timeout=None: _Resposta(GRELHA.encode("latin-1")))
            self.assertEqual(arq, V.ARQ_VEMOS)
            self.assertTrue(P.ferramentas()["vemos"])
            self.assertAlmostEqual(V.velocidade(-15.5, -47.5, V.ler_vemos(arq))[0], 0.0127, places=7)
        finally:
            V.ARQ_VEMOS = antes


def _pasta():
    return Path(tempfile.mkdtemp(dir=AMB.tmp))


EVENTO = ">                              4  1\n                                                            COMMENT\n"


def _grava(pasta, nome, texto):
    p = pasta / nome
    p.write_text(texto, "ascii", newline="\n")
    return p


POS_REAL = ("2026/11/12 09:00:00.000   4902454.9490   -783441.9831   3990951.8726   1  17   0.0008   0.0004   0.0007"
            "  -0.0004  -0.0003   0.0006   0.00    8.2\n")
CAB_POS = "% program   : RTKLIB ver.EX 2.5.1\n%  GPST  x-ecef(m)  y-ecef(m)  z-ecef(m)   Q  ns\n"


def _correr_falso(conteudo):
    """Troca o rnx2rtkp: escreve o .pos pedido (-o) com o conteúdo dado."""
    def correr(args, pasta):
        Path(args[args.index("-o") + 1]).write_text(conteudo, "ascii")
        correr.args = args
        return 0
    return correr


class GnssRtklib(unittest.TestCase):
    """gnss_rtklib.py: juntar e cortar RINEX, o .conf, ler o .pos e um vetor real (ARRD contra IGP0)."""

    def setUp(self):
        import gnss_rtklib as R
        self.R = R
        self.correr = R.correr

    def tearDown(self):
        self.R.correr = self.correr

    def test_juntar_horas(self):
        import gnss_rinex
        p = _pasta()
        a = test_gnss._rinex3(epocas=("10 00  0.0000000", "10 00 15.0000000", "10 00 30.0000000"))
        a = a.replace("> 2026 11 12 10 00 15", EVENTO + "> 2026 11 12 10 00 15")
        b = test_gnss._rinex3(epocas=("10 00 30.0000000", "10 00 45.0000000"))
        r = self.R.juntar_rinex([_grava(p, "a.26o", a), _grava(p, "b.26o", b)], p / "j.rnx")
        c = gnss_rinex.ler_cabecalho(r)
        self.assertEqual((c["inicio"], c["fim"], c["n_epocas"]), ("2026-11-12T10:00:00", "2026-11-12T10:00:45", 4))
        self.assertNotIn("COMMENT", r.read_text("ascii").split("END OF HEADER")[1])

    def test_juntar_dois_dias(self):
        import gnss_rinex
        p = _pasta()
        a = test_gnss._rinex3(epocas=[f"23 {m:02d}  0.0000000" for m in range(50, 60)])
        b = test_gnss._rinex3(epocas=[f"00 {m:02d}  0.0000000" for m in range(0, 11)], dia="2026 11 13")
        r = self.R.juntar_rinex([_grava(p, "a.26o", a), _grava(p, "b.26o", b)], p / "j.rnx",
                                inicio=datetime(2026, 11, 12, 23, 55), fim=datetime(2026, 11, 13, 0, 5))
        c = gnss_rinex.ler_cabecalho(r)
        self.assertEqual((c["inicio"], c["fim"], c["n_epocas"]), ("2026-11-12T23:55:00", "2026-11-13T00:05:00", 11))

    def test_juntar_reduz(self):
        p = _pasta()
        a = test_gnss._rinex3(epocas=("10 00  0.0000000", "10 00 15.0000000", "10 00 30.0000000", "10 00 45.0000000",
                                      "10 01  0.0000000"))
        r = self.R.juntar_rinex([_grava(p, "a.26o", a)], p / "j.rnx", intervalo=30, sistemas="G")
        corpo = r.read_text("ascii").split("END OF HEADER\n")[1].splitlines()
        epocas = [l for l in corpo if l.startswith(">")]
        self.assertEqual([l[13:29] for l in epocas], ["10 00  0.0000000", "10 00 30.0000000", "10 01  0.0000000"])
        self.assertTrue(all(l[32:35] == "  1" for l in epocas))
        self.assertFalse([l for l in corpo if l.startswith("R")])
        self.assertNotIn("R    2 C1C L1C", r.read_text("ascii"))

    def test_juntar_tipos_diferentes(self):
        """As horas da ReNEP mudam os tipos (BeiDou com 8 ou 12): junta-se a união, por sistema, e remapeia-se."""
        p = _pasta()
        a = test_gnss._rinex3()
        b = test_gnss._rinex3(epocas=("10 00 45.0000000",)).replace("R    2 C1C L1C", "R    4 C1C L1C C2C L2C").replace(
            "R03  21000000.000   112000000.000", "R03  21000000.000   112000000.000   21000002.000    87000000.000")
        c = test_gnss._rinex3(epocas=("10 01  0.0000000",)).replace("R    2 C1C L1C", "R    2 L1C C1C").replace(
            "R03  21000000.000   112000000.000", "R03 112000000.000    21000000.000")
        r = self.R.juntar_rinex([_grava(p, n, x) for n, x in (("a.26o", a), ("b.26o", b), ("c.26o", c))], p / "j.rnx")
        cab, corpo = r.read_text("ascii").split("END OF HEADER")
        self.assertIn("R    4 C1C L1C C2C L2C", cab)
        self.assertIn("G    4 C1C L1C C2W L2W", cab)
        rs = [l.rstrip() for l in corpo.splitlines() if l.startswith("R03")]
        self.assertEqual(rs, ["R03  21000000.000   112000000.000"] * 3 +
                         ["R03  21000000.000   112000000.000   21000002.000    87000000.000",
                          "R03  21000000.000   112000000.000"])
        gs = {l for l in corpo.splitlines() if l.startswith("G01")}
        self.assertEqual(gs, {"G01  20000000.000   105000000.000   20000001.000    81000000.000"})
        so_g = self.R.juntar_rinex([p / "a.26o", p / "b.26o"], p / "g.rnx", sistemas="G").read_text("ascii")
        self.assertNotIn("R    ", so_g.split("END OF HEADER")[0])
        self.assertFalse([l for l in so_g.splitlines() if l.startswith("R03")])

    def test_juntar_tipos_continuacao(self):
        """Mais de 13 tipos na união: o cabeçalho de saída parte a lista em linhas de continuação."""
        p = _pasta()
        novos = [f"C{i}X" for i in range(1, 10)] + [f"L{i}X" for i in range(1, 10)]
        cab_b = (("R   18 " + " ".join(novos[:13])).ljust(60) + "SYS / # / OBS TYPES" + "\n" +
                 ("      " + "".join(" " + x for x in novos[13:])).ljust(60) + "SYS / # / OBS TYPES")
        b = test_gnss._rinex3(epocas=("10 00 45.0000000",))
        b = b.replace(("R    2 C1C L1C").ljust(60) + "SYS / # / OBS TYPES", cab_b).replace(
            "R03  21000000.000   112000000.000", "R03")
        r = self.R.juntar_rinex([_grava(p, "a.26o", test_gnss._rinex3()), _grava(p, "b.26o", b)], p / "j.rnx")
        linhas = [l for l in r.read_text("ascii").splitlines() if l.endswith("SYS / # / OBS TYPES")]
        self.assertTrue(linhas[1].startswith("R   20 C1C L1C C1X"), linhas)
        self.assertTrue(linhas[2].startswith("       "), linhas)
        self.assertTrue(all(len(l) == 79 for l in linhas), linhas)

    def test_conf(self):
        c = self.R.escrever_conf((4919032.1862, -793055.3628, 3968746.4403), "TWIVP6050_CONE  NONE", 1.5, "x.atx")
        for linha in ("pos1-posmode       =static", "pos1-elmask        =15", "ant1-anttype       =TWIVP6050_CONE  NONE",
                      "ant1-antdelu       =1.5000", "ant2-anttype       =*", "ant2-pos1          =4919032.1862",
                      "out-solformat      =xyz", "out-solstatic      =single"):
            self.assertIn(linha + "\n", c)

    def test_ler_pos(self):
        p = _grava(_pasta(), "v.pos", CAB_POS + POS_REAL)
        r = self.R.ler_pos(p)
        self.assertEqual((r["q"], r["ns"], r["ratio"]), (1, 17, 8.2))
        self.assertAlmostEqual(r["xyz"][0], 4902454.9490, places=4)
        self.assertAlmostEqual(r["cov"][0][0], 6.4e-7, places=12)
        self.assertAlmostEqual(r["cov"][0][1], -1.6e-7, places=12)
        self.assertAlmostEqual(r["cov"][1][0], -1.6e-7, places=12)

    def _vetor(self, antex_texto="TRM57971.00     NONE                                        TYPE / SERIAL NO\n"):
        p = _pasta()
        rov = _grava(p, "rov.26o", test_gnss._rinex3())
        bas = _grava(p, "bas.26o", test_gnss._rinex3())
        nav = _grava(p, "nav.26n", "nav\n")
        atx = _grava(p, "x.atx", antex_texto)
        trab = p / "trabalho"
        trab.mkdir()
        return self.R.processar_vetor(rov, [bas], [nav], (1.0, 2.0, 3.0), "TRM57971.00     NONE", 1.5, atx,
                                      datetime(2026, 11, 12, 10), datetime(2026, 11, 12, 10, 1), trab)

    def test_pos_vazio(self):
        self.R.correr = _correr_falso(CAB_POS)
        r = self._vetor()
        self.assertFalse(r["ok"])
        self.assertIn("sem solução", r["erro"])

    def test_vetor_ok_falso(self):
        self.R.correr = _correr_falso(CAB_POS + POS_REAL)
        r = self._vetor()
        self.assertTrue(r["ok"])
        self.assertEqual(r["q"], 1)
        self.assertEqual(r["avisos"], [])
        a = self.R.correr.args
        self.assertIn("-ts", a)
        self.assertIn("-te", a)

    def test_antena_fora_do_antex(self):
        self.R.correr = _correr_falso(CAB_POS + POS_REAL)
        r = self._vetor("LEIAS10         NONE                                        TYPE / SERIAL NO\n")
        self.assertTrue(r["ok"])
        self.assertTrue(any("não está no ANTEX" in a for a in r["avisos"]), r["avisos"])

    def test_conf_ppp(self):
        c = self.R.escrever_conf_ppp("TWIVP6050_CONE  NONE", 0.0, "x.atx")
        for linha in ("pos1-posmode       =ppp-static", "pos1-tidecorr      =1", "pos1-sateph        =precise",
                      "pos1-ionoopt       =dual-freq", "pos1-tropopt       =est-ztdgrad", "pos1-navsys        =1",
                      "pos1-elmask        =10", "pos2-armode        =off", "out-solformat      =xyz",
                      "out-solstatic      =all", "file-satantfile    =x.atx", "ant1-anttype       =TWIVP6050_CONE  NONE"):
            self.assertIn(linha + "\n", c)

    def test_ppp_falso(self):
        p = _pasta()
        self.R.correr = _correr_falso(CAB_POS + POS_REAL.replace("   1  17", "   6  17"))
        sp3, clk = _grava(p, "o.sp3", "sp3"), _grava(p, "o.clk", "clk")
        r = self.R.processar_ppp(_grava(p, "r.26o", test_gnss._rinex3()), [_grava(p, "n.26n", "nav")], [sp3], [clk],
                                 "TRM57971.00     NONE", 1.5, DADOS / "antenas.atx.gz", datetime(2026, 11, 12, 10),
                                 datetime(2026, 11, 12, 10, 0, 30), p)
        self.assertTrue(r["ok"], r)
        a = [str(x) for x in self.R.correr.args]
        self.assertIn("-ts", a)
        self.assertTrue(a[-2].endswith("o.sp3") and a[-1].endswith("o.clk"), a)
        rov = Path(a[a.index("-o") + 2]).read_text("ascii")
        self.assertNotIn("R    2", rov)                  # só GPS
        self.R.correr = _correr_falso(CAB_POS + POS_REAL)    # q 1 não é PPP
        r = self.R.processar_ppp(p / "r.26o", [p / "n.26n"], [sp3], [clk], "", 0, DADOS / "antenas.atx.gz",
                                 datetime(2026, 11, 12, 10), datetime(2026, 11, 12, 10, 0, 30), p)
        self.assertFalse(r["ok"])
        self.assertIn("PPP", r["erro"])

    def test_ppp_real(self):
        """Uma hora da IGP0 (30 s, GPS) com o SP3 e o CLK rápidos: PPP flutuante a decímetros do de 11 h."""
        import gzip
        import math
        import gnss_rinex
        real = Path(__file__).resolve().parents[1] / "app" / "gnss_bin" / "rnx2rtkp.exe"
        if not real.is_file():
            self.skipTest("falta o rnx2rtkp (python gnss_preparar.py --rtklib)")
        antes, self.R.RNX2RTKP = self.R.RNX2RTKP, real
        self.addCleanup(setattr, self.R, "RNX2RTKP", antes)
        trab = _pasta()
        atx = trab / "antenas.atx"
        atx.write_bytes(gzip.decompress((DADOS / "antenas.atx.gz").read_bytes()))
        rov = DADOS / "igp0316j_30s.rnx.gz"
        r = self.R.processar_ppp(rov, [DADOS / "igp0316j.26n.gz"], [DADOS / "igs0rap316_orb.sp3.gz"],
                                 [DADOS / "igs0rap316_clk_0811.clk.gz"], gnss_rinex.ler_cabecalho(rov)["antena"], 0.0, atx,
                                 datetime(2026, 11, 12, 9), datetime(2026, 11, 12, 9, 59, 30), trab)
        self.assertTrue(r["ok"], r)
        self.assertEqual(r["q"], 6)
        self.assertLess(math.dist(r["xyz"], PPP_IGP0), 0.5)

    def test_vetor_real(self):
        import json
        import gnss_coord as C
        import gnss_rinex
        real = Path(__file__).resolve().parents[1] / "app" / "gnss_bin" / "rnx2rtkp.exe"   # a cópia não leva o gnss_bin
        if not real.is_file():
            self.skipTest("falta o rnx2rtkp (python gnss_preparar.py --rtklib)")
        antes, self.R.RNX2RTKP = self.R.RNX2RTKP, real
        self.addCleanup(setattr, self.R, "RNX2RTKP", antes)
        renep = {e["codigo"]: e for e in json.loads((Path(C.__file__).parent / "gnss_renep.json").read_text("utf-8"))["estacoes"]}
        rov, bas = DADOS / "arrd316j_30s.rnx.gz", DADOS / "igp0316j_30s.rnx.gz"
        cab = gnss_rinex.ler_cabecalho(rov)
        igp0 = renep["IGP0"]
        trab = _pasta()
        import gzip
        atx = trab / "antenas.atx"
        atx.write_bytes(gzip.decompress((DADOS / "antenas.atx.gz").read_bytes()))
        r = self.R.processar_vetor(rov, [bas], [DADOS / "igp0316j.26n.gz", DADOS / "igp0316j.26l.gz"],
                                   (igp0["x"], igp0["y"], igp0["z"]), cab["antena"], 0.0, atx,
                                   datetime(2026, 11, 12, 9), datetime(2026, 11, 12, 9, 59, 30), trab)
        self.assertTrue(r["ok"], r)
        self.assertEqual(r["q"], 1)
        a = renep["ARRD"]
        lat, lon, _ = C.ecef_para_geod(a["x"], a["y"], a["z"])
        import math
        la, lo = math.radians(lat), math.radians(lon)
        d = [r["xyz"][i] - (a["x"], a["y"], a["z"])[i] for i in range(3)]
        e = -math.sin(lo) * d[0] + math.cos(lo) * d[1]
        n = -math.sin(la) * math.cos(lo) * d[0] - math.sin(la) * math.sin(lo) * d[1] + math.cos(la) * d[2]
        self.assertLess(math.hypot(e, n), 0.02, (e, n))   # a 5 s fica a 1 mm; reduzido a 30 s, ~1 cm


X0 = (4919032.0, -793055.0, 3968746.0)


def _obs(codigo, d=(0, 0, 0), s=0.001):
    return {"codigo": codigo, "xyz": [a + b for a, b in zip(X0, d)], "cov": [[s * s, 0, 0], [0, s * s, 0], [0, 0, s * s]]}


class GnssAjuste(unittest.TestCase):
    """gnss_ajuste.py: média pesada dos vetores (MMQ), σ₀, teste χ² e a estação que puxa."""

    def test_tres_coerentes(self):
        import gnss_ajuste as A
        r = A.ajustar([_obs("A", (0.001, 0, 0)), _obs("B", (0, -0.001, 0)), _obs("C", (0, 0, 0.001))])
        for a, b in zip(r["xyz"], X0):
            self.assertLess(abs(a - b), 0.001)
        self.assertEqual((r["n"], r["gl"]), (3, 6))
        self.assertTrue(r["redundancia"])
        self.assertFalse(any(x["puxa"] for x in r["residuos"]))
        self.assertTrue(r["chi2"]["passa"])

    def test_uma_puxa(self):
        import gnss_ajuste as A
        r = A.ajustar([_obs("A", (0.001, 0, 0)), _obs("B", (0, -0.001, 0)), _obs("C", (0, 0, 0.001)),
                       _obs("D", (0.05, 0, 0))])
        self.assertEqual([x["codigo"] for x in r["residuos"] if x["puxa"]], ["D"])
        self.assertFalse(r["chi2"]["passa"])

    def test_duas_nao_se_sabe(self):
        import gnss_ajuste as A
        r = A.ajustar([_obs("A"), _obs("B", (0.05, 0, 0))])
        self.assertEqual([x["puxa"] for x in r["residuos"]], [True, True])
        self.assertIn("duas", r["nota"])

    def test_uma_so(self):
        import gnss_ajuste as A
        o = _obs("A", s=0.002)
        r = A.ajustar([o])
        self.assertEqual(r["xyz"], o["xyz"])
        self.assertEqual((r["gl"], r["sigma0"], r["chi2"], r["redundancia"]), (0, None, None, False))
        self.assertEqual(r["cov"], o["cov"])
        self.assertIsNone(r["residuos"][0]["w"])

    def test_pesos(self):
        import gnss_ajuste as A
        r = A.ajustar([_obs("A", s=0.001), _obs("B", (0.02, 0, 0), s=0.002)])
        self.assertAlmostEqual(r["xyz"][0] - X0[0], 0.004, places=4)

    def test_escala(self):
        import gnss_ajuste as A
        r = A.ajustar([_obs("A", (0.005, 0, 0)), _obs("B", (-0.005, 0, 0)), _obs("C")])
        self.assertAlmostEqual(r["sigma0"] ** 2, 50 / 6, places=6)
        self.assertAlmostEqual(r["cov"][0][0], 1e-6 / 3 * 50 / 6, places=12)


VEMOS_REAL = Path(__file__).resolve().parents[1] / "app" / "gnss_dados" / "VEMOS2022.TXT"
PPP_IGP0 = [4919031.758, -793054.6963, 3968746.8781]          # ensaio de 2026-12-10, 11 h, sem marés
PPP_BRAZ = [4115014.073, -4550641.6916, -1741443.7006]       # ensaio de 2026-12-10, 24 h (ITRF2020, 2026,865)
BRAZ_OFICIAL = [4115014.0848, -4550641.5491, -1741444.019]   # SIRGAS2000 2000,4 (IBGE)


class GnssReferenciais(unittest.TestCase):
    """gnss_referenciais.py: Helmert de 14 parâmetros (ITRF2020 → ITRF2000 / ETRF2000), conferidas com o PROJ."""

    def _proj(self, destino, xyz, t):
        try:
            from osgeo import osr
        except ImportError:
            self.skipTest("sem o osr")
        osr.UseExceptions()
        s, d = osr.SpatialReference(), osr.SpatialReference()
        s.ImportFromEPSG(9988)
        d.ImportFromEPSG(destino)
        return osr.CoordinateTransformation(s, d).TransformPoint(*xyz, t)[:3]

    def test_etrf2000_proj(self):
        import gnss_referenciais as G
        y = G.para_etrf2000(PPP_IGP0, 2026.865)
        for a, b in zip(y, self._proj(7930, PPP_IGP0, 2026.865)):
            self.assertAlmostEqual(a, b, delta=1e-4)
        self.assertEqual(G.ITRF2020_ETRF2000["epsg"], 10586)

    def test_itrf2000_proj(self):
        import gnss_referenciais as G
        y = G.helmert(PPP_BRAZ, G.ITRF2020_ITRF2000, 2000.4)
        for a, b in zip(y, self._proj(4919, PPP_BRAZ, 2000.4)):
            self.assertAlmostEqual(a, b, delta=1e-4)

    def test_sirgas_braz(self):
        import gnss_referenciais as G
        import gnss_vemos
        import numpy as np
        if not VEMOS_REAL.is_file():
            self.skipTest("sem o VEMOS2022 (gnss_preparar.py --vemos)")
        import gnss_coord
        r = G.para_sirgas2000(PPP_BRAZ, 2026.865, gnss_vemos.ler_vemos(VEMOS_REAL))
        lat, lon, _ = gnss_coord.ecef_para_geod(*BRAZ_OFICIAL)
        import gnss_ajuste
        enu = gnss_ajuste._rotacao(lat, lon) @ (np.array(r["xyz"]) - BRAZ_OFICIAL)
        self.assertLess(float(np.hypot(enu[0], enu[1])), 0.02, enu)
        self.assertLess(abs(float(enu[2])), 0.03, enu)
        self.assertAlmostEqual(r["velocidade"][0], 0.0128, delta=1e-3)

    def test_regiao(self):
        import gnss_referenciais as G
        self.assertEqual(G.regiao(-15.95, -47.88), "Brasil")
        self.assertEqual(G.regiao(-3.85, -32.42), "Brasil")           # Fernando de Noronha
        self.assertEqual(G.regiao(38.73, -9.16), "Portugal")
        with self.assertRaisesRegex(ValueError, "PTRA08"):
            G.regiao(32.65, -16.91)
        with self.assertRaisesRegex(ValueError, "PTRA08"):
            G.regiao(38.66, -27.22)
        with self.assertRaisesRegex(ValueError, "só converte"):
            G.regiao(48.85, 2.35)


class GnssProjetar(unittest.TestCase):
    """gnss_coord.py: projeção de saída (PT-TM06, UTM do SIRGAS2000) e qual usar."""

    def test_ptm06(self):
        import json
        import gnss_coord as C
        casc = next(e for e in json.loads((Path(C.__file__).parent / "gnss_renep.json").read_text("utf-8"))["estacoes"]
                    if e["codigo"] == "CASC")
        e, n = C.projetar(casc["lat"], casc["lon"], 3763)
        self.assertAlmostEqual(e, casc["planas"]["e"], delta=0.01)
        self.assertAlmostEqual(n, casc["planas"]["n"], delta=0.01)

    def test_epsg_saida(self):
        import gnss_coord as C
        self.assertEqual(C.epsg_saida(-15.9, -47.9, "RBMC"), 31983)
        self.assertEqual(C.epsg_saida(2.8, -60.7, "RBMC"), 31974)
        self.assertEqual(C.epsg_saida(38.7, -9.4, "ReNEP"), 3763)
        self.assertEqual(C.epsg_saida(-15.9, -47.9, "RBMC", 31982), 31982)
        self.assertEqual(C.epsg_saida(-15.9, -47.9, "RBMC", 4326), 31983)

    def test_epsg_ilhas(self):
        import gnss_coord as C
        self.assertEqual(C.epsg_saida(32.65, -16.9, "ReNEP", 3763, "ITRF93 (PTRA08)"), 5016)     # Madeira
        self.assertEqual(C.epsg_saida(38.7, -27.2, "ReNEP", None, "ITRF93 (PTRA08)"), 5015)     # Terceira
        self.assertEqual(C.epsg_saida(39.4, -31.1, "ReNEP", None, "ITRF93 (PTRA08)"), 5014)     # Flores
        self.assertEqual(C.epsg_saida(38.7, -9.4, "ReNEP", 5016, "ETRS89"), 3763)


def _grelha_ampla():
    linhas = [f"{la:6.1f} {lo:7.1f} {0.0120 + 0.0001 * (la + 20):9.4f} {-0.0040 + 0.0001 * (lo + 50):9.4f}   0.0003   0.0000"
              for la in range(-21, -12) for lo in range(-51, -44)]
    return "VEMOS de ensaio\n\n" + "\n".join(linhas) + "\n"


class GnssProcessar(unittest.TestCase):
    """gnss_base.py e a rota /api/gnss/processar, com o rnx2rtkp trocado por um falso (sem RTKLIB nem internet)."""

    DESVIO = (0.3, -0.2, 0.1)      # posição "verdadeira" à época = cabeçalho + DESVIO

    def setUp(self):
        import gnss_descargas as D
        import gnss_rtklib as R
        import gnss_vemos as V
        test_gnss._rbmc_ensaio()
        V.ARQ_VEMOS.parent.mkdir(parents=True, exist_ok=True)
        V.ARQ_VEMOS.write_text(_grelha_ampla(), "latin-1")
        V._memoria.clear()
        (D.PASTA_CACHE / "antex").mkdir(parents=True, exist_ok=True)
        (D.PASTA_CACHE / "antex" / "igs20.atx").write_text(
            "TRM57971.00     NONE                                        TYPE / SERIAL NO\n", "ascii")
        self.R, self.correr_orig = R, R.correr
        self.chamadas = []
        self.confs = []
        self.sem_solucao = set()
        self.movimento = False

        def falso(args, pasta):
            conf = Path(args[args.index("-k") + 1]).read_text("ascii")
            if "pos1-posmode       =single" in conf:            # a verificação (posição simples ao longo da sessão)
                Path(args[args.index("-o") + 1]).write_text(CAB_POS + _spp_serie(self.verdade, self.movimento), "ascii")
                return 0
            self.confs.append(conf)
            bx = float(conf.split("ant2-pos1          =")[1].split()[0])
            self.chamadas.append(bx)
            pos = Path(args[args.index("-o") + 1])
            if len(self.chamadas) in self.sem_solucao:
                pos.write_text(CAB_POS, "ascii")
                return 0
            d = 0.001 if len(self.chamadas) % 2 else -0.001
            x, y, z = (a + b for a, b in zip(self.verdade, self.DESVIO))
            pos.write_text(CAB_POS + f"2026/11/12 10:00:00.000 {x + d:.4f} {y:.4f} {z:.4f}   1  10   0.0010   0.0010"
                                     "   0.0010   0.0000   0.0000   0.0000   0.00    9.9\n", "ascii")
            return 0
        R.correr = falso

    def tearDown(self):
        self.R.correr = self.correr_orig

    def _sessao(self, nome, rede, codigos, latlon, epsg=31983):
        import json
        import gnss
        import gnss_coord as C
        import projeto_dados
        pid = AMB.projeto(nome, epsg=epsg)
        pasta = projeto_dados.pasta(pid) / "gnss"
        self.verdade = C.geod_para_ecef(latlon[0], latlon[1], 800.0)
        p = _pasta()
        rov = _grava(p, "base.26o", test_gnss._rinex3(xyz=self.verdade))
        s = gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(rov)})[1]["sessao"]
        gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": s["id"],
                                              "estacoes": [{"rede": rede, "codigo": c} for c in codigos]})
        nav = _grava(p, "brdc.rnx", "nav\n")
        import gnss_descargas as D
        desc = [{"tipo": "estacao", "rede": rede, "codigo": c, "nome": f"{c}.rnx", "estado": "ok",
                 "ficheiro": str(_grava(p, f"{c}.rnx", test_gnss._rinex3()))} for c in codigos]
        desc += [{"tipo": "efemerides", "nome": "brdc.rnx", "estado": "ok", "ficheiro": str(nav)},
                 {"tipo": "antex", "nome": "igs20.atx", "estado": "ok", "ficheiro": str(D.PASTA_CACHE / "antex" / "igs20.atx")}]
        d = json.loads((pasta / "gnss.json").read_text("utf-8"))
        d["sessoes"][0]["descargas"] = desc
        (pasta / "gnss.json").write_text(json.dumps(d), "utf-8")
        return pid, s["id"], pasta

    def _processar(self, pid, sid):
        import gnss
        return gnss.tratar_post("/api/gnss/processar", {"projeto": pid, "id": sid})

    def test_processar_rbmc(self):
        import gnss_coord as C
        import gnss_vemos as V
        pid, sid, _ = self._sessao("ensaio_gnss_proc_rbmc", "RBMC", ["BRAZ", "XXXX"], (-16.4, -47.5))
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 200, r)
        b = r["sessao"]["base"]
        self.assertEqual(b["referencial"], "SIRGAS2000 (2000,4)")
        self.assertEqual(b["vemos"], "VEMOS2022")
        self.assertEqual([v["ok"] for v in b["vetores"]], [True, True])
        self.assertEqual(b["ajuste"]["gl"], 3)
        self.assertEqual(b["epsg"], 31983)
        self.assertGreater(b["delta"]["horizontal"], 0.1)
        t = V.epoca_decimal(datetime(2026, 11, 12, 10, 0, 15))
        self.assertAlmostEqual(b["epoca"], t, places=6)
        xt = [a + d for a, d in zip(self.verdade, self.DESVIO)]
        lat, lon, _ = C.ecef_para_geod(*xt)
        esperado = V.levar(xt, V.velocidade_ecef(lat, lon, *V.velocidade(lat, lon)), t, 2000.4)
        for a, e in zip(b["xyz"], esperado):        # ±1 mm nos vetores falsos, pesados pela distância
            self.assertAlmostEqual(a, e, delta=1e-3)
        braz = b["vetores"][0]
        self.assertEqual(braz["codigo"], "BRAZ")
        self.assertAlmostEqual(self.chamadas[0], braz["estacao_xyz_epoca"][0], places=3)   # o .conf leva-a à época
        self.assertNotAlmostEqual(braz["estacao_xyz_epoca"][0], test_gnss.BRAZ[0], places=2)   # levada à época

    def test_processar_renep(self):
        pid, sid, _ = self._sessao("ensaio_gnss_proc_renep", "ReNEP", ["CASC", "IGP0"], (38.75, -9.3), epsg=3763)
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 200, r)
        b = r["sessao"]["base"]
        self.assertEqual((b["referencial"], b["vemos"], b["epsg"]), ("ETRS89", None, 3763))
        for a, e in zip(b["xyz"], (a + d for a, d in zip(self.verdade, self.DESVIO))):
            self.assertAlmostEqual(a, e, delta=1e-4)

    def test_processar_madeira(self):
        pid, sid, _ = self._sessao("ensaio_gnss_proc_madeira", "ReNEP", ["FUNC"], (32.66, -16.92), epsg=3763)
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 200, r)
        b = r["sessao"]["base"]
        self.assertEqual((b["referencial"], b["epsg"]), ("ITRF93 (PTRA08)", 5016))

    def test_continente_e_ilhas(self):
        pid, sid, _ = self._sessao("ensaio_gnss_proc_ilhas", "ReNEP", ["CASC", "FUNC"], (38.75, -9.3), epsg=3763)
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 400)
        self.assertIn("misturar", r["erro"])

    def test_comparacao_depois(self):
        """Triangulação processada depois do PPP: a comparação "triangulação − PPP" atualiza-se."""
        import json
        pid, sid, pasta = self._sessao("ensaio_gnss_ppp_depois", "RBMC", ["BRAZ", "XXXX"], (-16.4, -47.5))
        d = json.loads((pasta / "gnss.json").read_text("utf-8"))
        q = _ppp_inventado()
        q.update(comparacao=None, e=191000.0, n=8235000.0, h=1000.0)
        d["sessoes"][0]["ppp"] = q
        (pasta / "gnss.json").write_text(json.dumps(d), "utf-8")
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 200, r)
        b, c = r["sessao"]["base"], r["sessao"]["ppp"]["comparacao"]
        self.assertIsNotNone(c)
        self.assertAlmostEqual(c["e"], b["e"] - 191000.0, places=6)
        self.assertAlmostEqual(c["h"], b["h"] - 1000.0, places=6)

    def test_redes_misturadas(self):
        import gnss
        pid, sid, _ = self._sessao("ensaio_gnss_proc_mist", "RBMC", ["BRAZ"], (-16.4, -47.5))
        gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": sid, "estacoes": [
            {"rede": "RBMC", "codigo": "BRAZ"}, {"rede": "ReNEP", "codigo": "CASC"}]})
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 400)
        self.assertIn("misturar", r["erro"])

    def test_estacao_sem_descarga(self):
        import json
        pid, sid, pasta = self._sessao("ensaio_gnss_proc_desc", "RBMC", ["BRAZ", "XXXX"], (-16.4, -47.5))
        d = json.loads((pasta / "gnss.json").read_text("utf-8"))
        d["sessoes"][0]["descargas"][1].update(estado="erro", erro="404")
        (pasta / "gnss.json").write_text(json.dumps(d), "utf-8")
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 400)
        self.assertIn("XXXX.rnx", r["erro"])

    def test_rbmc_fora_vemos(self):
        import gnss_vemos as V
        pid, sid, _ = self._sessao("ensaio_gnss_proc_vemos", "RBMC", ["BRAZ", "XXXX"], (-15.5, -47.5))
        V.ARQ_VEMOS.write_text(GRELHA, "latin-1")
        V._memoria.clear()
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 400)
        self.assertIn("fora do VEMOS", r["erro"])
        self.assertIn("XXXX", r["erro"])

    def test_um_vetor_falha(self):
        self.sem_solucao = {2}
        pid, sid, _ = self._sessao("ensaio_gnss_proc_falha", "RBMC", ["BRAZ", "XXXX"], (-16.4, -47.5))
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 200, r)
        b = r["sessao"]["base"]
        self.assertEqual([v["ok"] for v in b["vetores"]], [True, False])
        self.assertEqual(b["ajuste"]["n"], 1)

    def test_nenhum_vetor(self):
        self.sem_solucao = {1, 2}
        pid, sid, _ = self._sessao("ensaio_gnss_proc_nenhum", "RBMC", ["BRAZ", "XXXX"], (-16.4, -47.5))
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 400)
        self.assertIn("nenhum vetor", r["erro"].lower())

    def test_antes_do_utilizador(self):
        import gnss
        pid, sid, _ = self._sessao("ensaio_gnss_proc_antes", "RBMC", ["BRAZ", "XXXX"], (-16.4, -47.5))
        cod, r = gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": sid, "antes": {"e": 200000, "n": 8200000, "h": 790}})
        self.assertEqual(cod, 200, r)
        b = self._processar(pid, sid)[1]["sessao"]["base"]
        self.assertEqual(b["antes"]["origem"], "utilizador")
        self.assertAlmostEqual(b["delta"]["e"], b["e"] - 200000, places=6)
        self.assertAlmostEqual(b["delta"]["h"], b["h"] - 790, places=6)
        gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": sid, "antes": None})
        b = self._processar(pid, sid)[1]["sessao"]["base"]
        self.assertEqual(b["antes"]["origem"], "cabecalho")
        self.assertEqual(gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": sid, "antes": {"e": "x"}})[0], 400)


    # ---- verificação, opções da sessão e IBGE-PPP
    def test_verificar_e_movimento(self):
        import gnss
        self.movimento = True
        pid, sid, _ = self._sessao("ensaio_gnss_mov", "RBMC", ["BRAZ", "XXXX"], (-16.4, -47.5))
        cod, r = gnss.tratar_post("/api/gnss/verificar", {"projeto": pid, "id": sid})
        self.assertEqual(cod, 200, r)
        v = r["sessao"]["verificacao"]
        self.assertTrue(v["movimento"])
        self.assertEqual(len(v["periodos"]), 2)
        self.assertTrue(any("mexeu-se" in a for a in v["avisos"]))
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 400)
        self.assertIn("mexeu-se", r["erro"])
        self.assertEqual(self.confs, [])                           # nem chegou a calcular vetores
        cod, r = gnss.tratar_post("/api/gnss/ppp", {"projeto": pid, "id": sid})
        self.assertEqual(cod, 400)
        self.assertIn("mexeu-se", r["erro"])
        # com um período escolhido calcula-se; com "calcular mesmo assim" também
        p = v["periodos"][0]
        gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": sid, "opcoes": {"inicio": "2026-11-12T10:00:00",
                                                                                 "fim": "2026-11-12T10:00:15"}})
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 200, r)
        self.assertEqual(r["sessao"]["base"]["janela"]["duracao_s"], 15)
        gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": sid, "opcoes": {"inicio": None, "fim": None,
                                                                                 "ignorar_movimento": True}})
        self.assertEqual(self._processar(pid, sid)[0], 200)
        self.assertIn("duracao_s", p)

    def test_verificacao_automatica_parada(self):
        pid, sid, _ = self._sessao("ensaio_gnss_parada", "RBMC", ["BRAZ", "XXXX"], (-16.4, -47.5))
        cod, r = self._processar(pid, sid)                         # verifica sozinha antes de calcular
        self.assertEqual(cod, 200, r)
        self.assertFalse(r["sessao"]["verificacao"]["movimento"])

    def test_automatico_longo_e_opcoes(self):
        import gnss
        pid, sid, _ = self._sessao("ensaio_gnss_opcoes", "RBMC", ["BRAZ", "XXXX"], (-16.4, -47.5))
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 200, r)
        b = r["sessao"]["base"]
        self.assertGreater(b["vetores"][0]["dist_km"], 10)
        self.assertEqual(b["vetores"][0]["opcoes"]["ionoopt"], "est-stec")        # longo: ionosfera estimada
        self.assertIn("pos1-ionoopt       =est-stec\n", self.confs[0])
        self.assertIn("pos1-tropopt       =est-ztd\n", self.confs[0])
        self.assertIn("pos1-navsys        =1\n", self.confs[0])                   # só GPS
        self.confs.clear()
        cod, r = gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": sid, "opcoes": {
            "sistemas": ["G", "E"], "ionosfera": "dual-freq", "troposfera": "saas", "elmask": 20, "ambiguidades": "off"}})
        self.assertEqual(cod, 200, r)
        cod, r = self._processar(pid, sid)
        self.assertEqual(cod, 200, r)
        for linha in ("pos1-navsys        =9", "pos1-ionoopt       =dual-freq", "pos1-tropopt       =saas",
                      "pos1-elmask        =20", "pos2-armode        =off"):
            self.assertIn(linha + "\n", self.confs[0])
        b = r["sessao"]["base"]
        self.assertTrue(any("além do GPS" in a for a in b["avisos"]), b["avisos"])
        self.assertEqual(b["opcoes_sessao"]["sistemas"], ["G", "E"])
        # altura ao centro de fase: sem antena no .conf
        gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": sid, "opcoes": None})
        gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": sid, "opcoes": {"altura_ref": "centro"}})
        self.confs.clear()
        b = self._processar(pid, sid)[1]["sessao"]["base"]
        self.assertIn("ant1-anttype       =\n", self.confs[0])
        self.assertIn("centro de fase", b["altura_explicacao"])

    def test_opcoes_e_ibge_invalidos(self):
        import gnss
        pid, sid, _ = self._sessao("ensaio_gnss_opcoes_mal", "RBMC", ["BRAZ"], (-16.4, -47.5))
        post = lambda c: gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": sid, **c})  # noqa: E731
        self.assertEqual(post({"opcoes": {"ionosfera": "magia"}})[0], 400)
        self.assertEqual(post({"opcoes": {"elmask": 90}})[0], 400)
        self.assertEqual(post({"opcoes": {"sistemas": []}})[0], 400)
        cod, r = post({"opcoes": {"inicio": "2026-11-12T11:00:00", "fim": "2026-11-12T10:00:00"}})
        self.assertEqual(cod, 400)
        self.assertIn("antes do fim", r["erro"])
        cod, r = post({"opcoes": {"intervalo": 5, "elmask": ""}})
        self.assertEqual(cod, 200, r)
        self.assertEqual((r["sessao"]["opcoes"]["intervalo"], r["sessao"]["opcoes"]["elmask"]), (5, "auto"))
        cod, r = post({"opcoes": None})
        import gnss_opcoes
        self.assertEqual(r["sessao"]["opcoes"], gnss_opcoes.PADRAO)
        cod, r = post({"ibge": {"e": 191000.1, "n": 8235000.2, "h": 1000.3}})
        self.assertEqual(r["sessao"]["ibge"], {"e": 191000.1, "n": 8235000.2, "h": 1000.3})
        self.assertEqual(post({"ibge": {"e": "x"}})[0], 400)
        self.assertNotIn("ibge", post({"ibge": None})[1]["sessao"])


def _spp_serie(xyz, movimento):
    """Posições simples de 10 em 10 s durante 20 min: paradas (±0,5 m) ou com a antena levada 60 m a meio."""
    import math
    import gnss_coord as C
    lat, lon, _ = C.ecef_para_geod(*xyz)
    la, lo = math.radians(lat), math.radians(lon)
    linhas = []
    for i in range(120):
        e = 0.5 * math.sin(i * 1.7) + (60.0 if movimento and i >= 60 else 0.0)
        n = 0.5 * math.cos(i * 2.3)
        dx = -math.sin(lo) * e - math.sin(la) * math.cos(lo) * n
        dy = math.cos(lo) * e - math.sin(la) * math.sin(lo) * n
        dz = math.cos(la) * n
        seg = i * 10
        linhas.append(f"2026/11/12 10:{seg // 60:02d}:{seg % 60:02d}.000 {xyz[0] + dx:.4f} {xyz[1] + dy:.4f} {xyz[2] + dz:.4f}"
                      "   5   8   1.0000   1.0000   1.0000   0.0000   0.0000   0.0000   0.00    0.0\n")
    return "".join(linhas)


def _base_inventada(n=2, rede="RBMC"):
    import gnss_coord as C
    lat, lon, h = C.ecef_para_geod(*test_gnss.BRAZ)
    vet = [{"codigo": "BRAZ", "rede": rede, "dist_km": 12.3, "ok": True, "q": 1, "ratio": 9.9, "ns": 14,
            "sigma_enu": [0.002, 0.003, 0.008], "estacao_xyz": list(test_gnss.BRAZ), "estacao_xyz_epoca": list(test_gnss.BRAZ),
            "velocidade": [0.0128, -0.0038], "avisos": []},
           {"codigo": "XXXX", "rede": rede, "dist_km": 300.1, "ok": True, "q": 2, "ratio": 1.2, "ns": 9,
            "sigma_enu": [0.05, 0.06, 0.1], "estacao_xyz": list(test_gnss.BRAZ), "estacao_xyz_epoca": list(test_gnss.BRAZ),
            "velocidade": [0.0127, -0.0039], "avisos": ["Solução flutuante (ambiguidades não fixadas): precisão de decímetros."]}][:n]
    res = [{"codigo": v["codigo"], "enu": [0.001, -0.002, 0.003], "w": None if n == 1 else [0.5, -0.7, 1.1], "puxa": False}
           for v in vet]
    aj = {"xyz": list(test_gnss.BRAZ), "cov": [[1e-6, 0, 0], [0, 1e-6, 0], [0, 0, 1e-6]], "n": n, "gl": 3 * (n - 1),
          "sigma0": None if n == 1 else 1.234, "chi2": None if n == 1 else {"valor": 4.5, "inf": 0.2, "sup": 9.3, "passa": True},
          "redundancia": n > 1, "residuos": res, "nota": None}
    return {"processada": "2026-12-10T10:00:00", "rede": rede, "referencial": "SIRGAS2000 (2000,4)", "epoca": 2026.86410,
            "vemos": "VEMOS2022", "velocidade_ponto": [0.0128, -0.0038], "opcoes": {"elmask": 15, "navsys": 13,
            "frequencia": "l1+l2", "armode": "fix-and-hold", "ratio": 3.0}, "altura_antena": 1.5, "antena": "TRM57971.00     NONE",
            "vetores": vet, "ajuste": aj, "xyz": list(test_gnss.BRAZ), "lat": lat, "lon": lon, "h": h,
            "sigma_enu": [0.004, 0.005, 0.012], "epsg": 31983, "e": 191234.5678, "n": 8235678.1234,
            "antes": {"e": 191234.0, "n": 8235678.0, "h": 1105.5, "origem": "cabecalho"},
            "delta": {"e": 0.5678, "n": 0.1234, "h": 0.52, "horizontal": 0.581}, "avisos": ["XXXX: Solução flutuante"]}


class GnssRelatorio(unittest.TestCase):
    """gnss_relatorio.py e a rota /api/gnss/relatorio."""

    def _sessao(self, base):
        return {"id": "abc", "nome": "Base da obra", "ficheiro": "brutos/base.26o",
                "cabecalho": {"marcador": "BASE01", "recetor": "TRIMBLE R10", "antena": "TRM57971.00     NONE",
                              "inicio": "2026-11-12T10:00:00", "fim": "2026-11-12T12:00:00", "intervalo": 15.0,
                              "n_epocas": 481, "sistemas": ["G", "R"], "versao": 3.04}, "base": base}

    def test_html_rbmc(self):
        import gnss_coord as C
        from html import escape
        import gnss_relatorio as REL
        b = _base_inventada()
        h = REL.html(self._sessao(b), "Obra de ensaio")
        for s in ("Base da obra", "Obra de ensaio", "SIRGAS2000 (2000,4)", "2026,86", "VEMOS2022", "Sánchez", "BRAZ",
                  "XXXX", "flutuante", "σ₀", "χ²", escape(C.gms(b["lat"])), "191 234,568", "8 235 678,123",
                  "Antes", "Depois", "Δ horizontal", "TRIMBLE R10", "31983"):
            self.assertIn(s, h, s)
        for mau in ("None", "nan"):
            self.assertNotIn(mau, h)

    def test_html_uma_estacao(self):
        import gnss_relatorio as REL
        h = REL.html(self._sessao(_base_inventada(n=1)), "P")
        self.assertIn("sem redundância", h)
        self.assertNotIn("None", h)

    def test_rota(self):
        import json
        import gnss
        import projeto_dados
        pid = AMB.projeto("ensaio_gnss_relatorio", epsg=31983)
        pasta = projeto_dados.pasta(pid) / "gnss"
        pasta.mkdir(parents=True, exist_ok=True)
        s = self._sessao(_base_inventada())
        sem = dict(self._sessao(None), id="def")
        sem.pop("base")
        (pasta / "gnss.json").write_text(json.dumps({"versao": 1, "sessoes": [s, sem]}), "utf-8")
        cod, r = gnss.tratar_post("/api/gnss/relatorio", {"projeto": pid, "id": "abc", "abrir": False})
        self.assertEqual(cod, 200, r)
        self.assertTrue(Path(r["ficheiro"]).is_file())
        self.assertEqual(Path(r["ficheiro"]).parent, pasta / "relatorios")
        self.assertEqual(gnss.tratar_post("/api/gnss/relatorio", {"projeto": pid, "id": "def", "abrir": False})[0], 400)



class GnssPpp(unittest.TestCase):
    """gnss_ppp.py e as rotas /api/gnss/ppp e /api/gnss/ibge_ppp, com o rnx2rtkp e a rede trocados por falsos."""

    def setUp(self):
        import io
        import gnss_descargas as D
        import gnss_ppp
        import gnss_rtklib as R
        import gnss_vemos as V
        test_gnss._rbmc_ensaio()
        V.ARQ_VEMOS.parent.mkdir(parents=True, exist_ok=True)
        V.ARQ_VEMOS.write_text(_grelha_ampla(), "latin-1")
        V._memoria.clear()
        for x in list((D.PASTA_CACHE / "efemerides").glob("IGS0OPS*")) if (D.PASTA_CACHE / "efemerides").is_dir() else []:
            x.unlink()
        self.R, self.P, self.correr_orig, self.abrir_orig = R, gnss_ppp, R.correr, gnss_ppp.ABRIR_URL
        self.sem_rede = False
        self.pedidos = []

        def abrir(url, timeout=None):
            nome = url.rsplit("/", 1)[-1]
            self.pedidos.append(nome)
            if self.sem_rede or nome.startswith("IGS0OPSFIN"):
                raise OSError("404")
            if nome == "igs20.atx":
                return io.BytesIO(b"TRM57971.00     NONE                                        TYPE / SERIAL NO\n")
            import gzip
            dados = b"produto\n"
            return io.BytesIO(gzip.compress(dados) if nome.endswith(".gz") else dados)
        gnss_ppp.ABRIR_URL = abrir

        def falso(args, pasta):
            self.args = [str(a) for a in args]
            x, y, z = self.verdade
            Path(args[args.index("-o") + 1]).write_text(
                CAB_POS + f"2026/11/12 10:00:00.000 {x:.4f} {y:.4f} {z:.4f}   6   9   0.0100   0.0100   0.0100"
                          "   0.0000   0.0000   0.0000   0.00    0.0\n", "ascii")
            return 0
        R.correr = falso

    def tearDown(self):
        self.R.correr = self.correr_orig
        self.P.ABRIR_URL = self.abrir_orig

    def _sessao(self, nome, latlon, epsg):
        import gnss
        import gnss_coord as C
        import projeto_dados
        pid = AMB.projeto(nome, epsg=epsg)
        self.verdade = C.geod_para_ecef(latlon[0], latlon[1], 800.0)
        rov = _grava(_pasta(), "base.26o", test_gnss._rinex3(xyz=self.verdade))
        s = gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(rov)})[1]["sessao"]
        return pid, s["id"], projeto_dados.pasta(pid) / "gnss"

    def _ppp(self, pid, sid):
        import gnss
        return gnss.tratar_post("/api/gnss/ppp", {"projeto": pid, "id": sid})

    def test_ppp_brasil(self):
        import json
        pid, sid, pasta = self._sessao("ensaio_gnss_ppp_br", (-16.4, -47.5), 31983)
        cod, r = self._ppp(pid, sid)
        self.assertEqual(cod, 200, r)
        p = r["sessao"]["ppp"]
        self.assertEqual((p["metodo"], p["regiao"], p["referencial"], p["epsg"]), ("PPP", "Brasil", "SIRGAS2000 (2000,4)", 31983))
        self.assertEqual(p["vemos"], "VEMOS2022")
        self.assertEqual(len(p["velocidade_ponto"]), 2)
        self.assertEqual(p["transformacao"]["nome"], "ITRF2020 → ITRF2000 (IERS)")
        self.assertEqual({x["qualidade"] for x in p["produtos"]}, {"rápido"})
        self.assertTrue(any("4 h" in a for a in p["avisos"]), p["avisos"])
        self.assertTrue(any("rápidos" in a for a in p["avisos"]), p["avisos"])
        self.assertIn("IGS0OPSRAP_20263160000_01D_15M_ORB.SP3", " ".join(self.args))
        self.assertIn("-ts", self.args)
        self.assertGreater(p["delta"]["horizontal"], 0.1)         # 26 anos de placa sul-americana
        self.assertEqual(json.loads((pasta / "gnss.json").read_text("utf-8"))["sessoes"][0]["ppp"]["epsg"], 31983)

    def test_ppp_portugal(self):
        pid, sid, _ = self._sessao("ensaio_gnss_ppp_pt", (38.75, -9.3), 3763)
        cod, r = self._ppp(pid, sid)
        self.assertEqual(cod, 200, r)
        p = r["sessao"]["ppp"]
        self.assertEqual((p["regiao"], p["referencial"], p["epsg"], p["vemos"]), ("Portugal", "ETRS89 (ETRF2000)", 3763, None))
        self.assertEqual(p["transformacao"]["epsg"], 10586)
        self.assertTrue(any("ReNEP" in a for a in p["avisos"]), p["avisos"])

    def test_ppp_ilhas(self):
        pid, sid, _ = self._sessao("ensaio_gnss_ppp_ilhas", (32.65, -16.91), 3763)
        cod, r = self._ppp(pid, sid)
        self.assertEqual(cod, 400)
        self.assertIn("PTRA08", r["erro"])
        self.assertEqual(self.pedidos, [])                       # recusa antes de descarregar

    def test_ppp_sem_produtos(self):
        pid, sid, _ = self._sessao("ensaio_gnss_ppp_sem", (-16.4, -47.5), 31983)
        self.sem_rede = True
        cod, r = self._ppp(pid, sid)
        self.assertEqual(cod, 400)
        self.assertIn("ainda não saíram", r["erro"])

    def test_ppp_comparacao(self):
        import json
        pid, sid, pasta = self._sessao("ensaio_gnss_ppp_cmp", (-16.4, -47.5), 31983)
        cod, r = self._ppp(pid, sid)
        p = r["sessao"]["ppp"]
        self.assertIsNone(p["comparacao"])
        d = json.loads((pasta / "gnss.json").read_text("utf-8"))
        d["sessoes"][0]["base"] = {"epsg": 31983, "e": p["e"] + 0.03, "n": p["n"] - 0.04, "h": p["h"] + 0.05}
        (pasta / "gnss.json").write_text(json.dumps(d), "utf-8")
        cod, r = self._ppp(pid, sid)
        c = r["sessao"]["ppp"]["comparacao"]
        self.assertAlmostEqual(c["e"], 0.03, places=6)
        self.assertAlmostEqual(c["n"], -0.04, places=6)
        self.assertAlmostEqual(c["h"], 0.05, places=6)
        self.assertAlmostEqual(c["horizontal"], 0.05, places=6)

    def test_ibge_ppp_rota(self):
        import os
        import subprocess
        import gnss
        pid, sid, pasta = self._sessao("ensaio_gnss_ibge", (-16.4, -47.5), 31983)
        abertos, chamadas = [], []
        o1, o2 = getattr(os, "startfile", None), subprocess.Popen
        os.startfile, subprocess.Popen = abertos.append, lambda a, **k: chamadas.append(a)
        try:
            cod, r = gnss.tratar_post("/api/gnss/ibge_ppp", {"projeto": pid, "id": sid})
        finally:
            os.startfile, subprocess.Popen = o1, o2
        self.assertEqual(cod, 200, r)
        self.assertEqual(abertos, [gnss.URL_IBGE_PPP])
        self.assertTrue(chamadas and chamadas[0][0] == "explorer" and chamadas[0][1].startswith("/select,"), chamadas)


def _ppp_inventado():
    import gnss_coord as C
    lat, lon, h = C.ecef_para_geod(*test_gnss.BRAZ)
    return {"processada": "2026-12-10T11:00:00", "metodo": "PPP", "regiao": "Brasil", "referencial": "SIRGAS2000 (2000,4)",
            "epoca": 2026.8641, "duracao_h": 2.0,
            "produtos": [{"nome": "IGS0OPSRAP_20263160000_01D_15M_ORB.SP3.gz", "qualidade": "rápido", "url": "https://x/a"},
                         {"nome": "IGS0OPSRAP_20263160000_01D_05M_CLK.CLK.gz", "qualidade": "rápido", "url": "https://x/b"}],
            "opcoes": {"elmask": 10, "navsys": 1, "frequencia": "l1+l2", "intervalo": 30},
            "antena": "TRM57971.00     NONE", "altura_antena": 1.5,
            "transformacao": {"nome": "ITRF2020 → ITRF2000 (IERS)", "epsg": None,
                              "parametros": {"T": [-0.2, 0.8, -34.2], "dT": [0.1, 0.0, -1.7], "R": [0, 0, 0], "dR": [0, 0, 0],
                                             "D": 2.25, "dD": 0.11, "epoca": 2015.0}},
            "vemos": "VEMOS2022", "velocidade_ponto": [0.0128, -0.0038], "xyz_itrf2020": list(test_gnss.BRAZ),
            "xyz": list(test_gnss.BRAZ), "lat": lat, "lon": lon, "h": h, "sigma_enu": [0.01, 0.012, 0.02], "q": 6, "ns": 9,
            "epsg": 31983, "e": 191234.5378, "n": 8235678.1634,
            "antes": {"e": 191234.0, "n": 8235678.0, "h": 1105.5, "origem": "cabecalho"},
            "delta": {"e": 0.5378, "n": 0.1634, "h": 0.5, "horizontal": 0.562},
            "comparacao": {"e": 0.03, "n": -0.04, "h": 0.02, "horizontal": 0.05},
            "avisos": ["Sessão de 2.0 h: o PPP do RTKLIB não fixa ambiguidades e precisa de 4 h ou mais"]}


class GnssRelatorioPpp(unittest.TestCase):
    """Relatório com o PPP: só PPP, ou triangulação e PPP com a diferença entre os dois."""

    def _sessao(self, base, ppp):
        s = {"id": "abc", "nome": "Base da obra", "ficheiro": "brutos/base.26o",
             "cabecalho": {"marcador": "BASE01", "recetor": "TRIMBLE R10", "antena": "TRM57971.00     NONE",
                           "inicio": "2026-11-12T10:00:00", "fim": "2026-11-12T12:00:00", "intervalo": 15.0,
                           "n_epocas": 481, "sistemas": ["G", "R"], "versao": 3.04}}
        if base:
            s["base"] = base
        if ppp:
            s["ppp"] = ppp
        return s

    def test_relatorio_ppp(self):
        import gnss_relatorio as REL
        h = REL.html(self._sessao(None, _ppp_inventado()), "Obra")
        for x in ("PPP", "ITRF2020", "ITRF2000", "IGS0OPSRAP_20263160000_01D_15M_ORB.SP3.gz", "rápido", "não fixa ambiguidades",
                  "-34,2", "2,25", "VEMOS2022", "191 234,538", "Antes", "Δ horizontal", "TRIMBLE R10"):
            self.assertIn(x, h, x)
        self.assertNotIn("Ajuste pelos mínimos quadrados", h)
        self.assertNotIn("Triangulação − PPP", h)
        for mau in ("None", "nan"):
            self.assertNotIn(mau, h)

    def test_relatorio_os_dois(self):
        import gnss_relatorio as REL
        h = REL.html(self._sessao(_base_inventada(), _ppp_inventado()), "Obra")
        for x in ("Ajuste pelos mínimos quadrados", "PPP", "Triangulação − PPP", "0,050"):
            self.assertIn(x, h, x)
        self.assertNotIn("None", h)

    def test_rota_so_ppp(self):
        import json
        import gnss
        import projeto_dados
        pid = AMB.projeto("ensaio_gnss_relatorio_ppp", epsg=31983)
        pasta = projeto_dados.pasta(pid) / "gnss"
        pasta.mkdir(parents=True, exist_ok=True)
        (pasta / "gnss.json").write_text(json.dumps({"versao": 1, "sessoes": [self._sessao(None, _ppp_inventado())]}), "utf-8")
        cod, r = gnss.tratar_post("/api/gnss/relatorio", {"projeto": pid, "id": "abc", "abrir": False})
        self.assertEqual(cod, 200, r)
        self.assertIn("PPP", Path(r["ficheiro"]).read_text("utf-8"))



if __name__ == "__main__":
    unittest.main()
