"""test_gnss.py — Separador GNSS: coordenadas e tempo, leitor de RINEX, estações RBMC/ReNEP, descargas, preparação e
servidor, numa cópia do programa (ambiente.py). Sem internet: os RINEX são gerados aqui e as descargas usam file://.
Correr: python testes/correr.py"""
import sys
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

AMB = None


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


BRAZ = (4115014.0848, -4550641.5491, -1741444.0190)   # descritivo do IBGE, SIRGAS2000 época 2000.4


class GnssCoord(unittest.TestCase):
    """gnss_coord.py: geodésicas ↔ cartesianas (GRS80), distâncias e tempo GPS."""

    def test_braz_geod(self):
        import gnss_coord as C
        lat, lon, h = C.ecef_para_geod(*BRAZ)
        self.assertEqual(C.gms(lat), "-15°56'50,91123\"")
        self.assertEqual(C.gms(lon), "-47°52'40,32834\"")
        self.assertAlmostEqual(h, 1106.020, places=3)

    def test_ida_e_volta(self):
        import gnss_coord as C
        x, y, z = C.geod_para_ecef(*C.ecef_para_geod(*BRAZ))
        for a, b in zip((x, y, z), BRAZ):
            self.assertAlmostEqual(a, b, places=4)

    def test_tempo(self):
        import gnss_coord as C
        self.assertEqual(C.dia_do_ano(datetime(2026, 11, 12, 10, 0)), 316)
        self.assertEqual(C.semana_gps(datetime(2026, 11, 12)), 2444)

    def test_distancia(self):   # Brasília (BRAZ) – Goiânia (aprox. -16,68 -49,26): ~ 170 km
        import gnss_coord as C
        self.assertAlmostEqual(C.distancia_km(-15.9475, -47.8779, -16.68, -49.26), 170, delta=10)


def _cab(texto, etiqueta):
    return texto.ljust(60)[:60] + etiqueta + "\n"


def _rinex3(xyz=BRAZ, epocas=("10 00  0.0000000", "10 00 15.0000000", "10 00 30.0000000"), dia="2026 11 12",
            ultima=None, crinex=False):
    """RINEX 3.04 de observações mínimo (2 satélites GPS por época)."""
    t = ""
    if crinex:
        t += _cab("3.0                 COMPACT RINEX FORMAT", "CRINEX VERS   / TYPE")
        t += _cab("RNX2CRX ver.4.1.0                       12-Nov-26 10:00", "CRINEX PROG / DATE")
    t += _cab("     3.04           OBSERVATION DATA    M", "RINEX VERSION / TYPE")
    t += _cab("BASE01", "MARKER NAME")
    t += _cab("1234                TRIMBLE R10         5.50", "REC # / TYPE / VERS")
    t += _cab("5678                TRM57971.00     NONE", "ANT # / TYPE")
    t += _cab("".join(f"{v:14.4f}" for v in xyz), "APPROX POSITION XYZ")
    t += _cab(f"{1.5:14.4f}{0:14.4f}{0:14.4f}", "ANTENNA: DELTA H/E/N")
    t += _cab("G    4 C1C L1C C2W L2W", "SYS / # / OBS TYPES")
    t += _cab("R    2 C1C L1C", "SYS / # / OBS TYPES")
    a, m, d = dia.split()
    t += _cab(f"  {a}    {m}    {d}    10     0    0.0000000     GPS", "TIME OF FIRST OBS")
    if ultima:
        t += _cab(f"  {a}    {m}    {d}    {ultima}     GPS", "TIME OF LAST OBS")
    t += _cab("", "END OF HEADER")
    if crinex:
        return t
    for e in epocas:
        t += f"> {dia} {e}  0  2\n"
        t += "G01  20000000.000   105000000.000   20000001.000    81000000.000\n"
        t += "R03  21000000.000   112000000.000\n"
    return t


def _rinex2(n_sat=14):
    """RINEX 2.11 com anos de 2 dígitos e uma época com mais de 12 satélites (linha de continuação)."""
    t = _cab("     2.11           OBSERVATION DATA    G (GPS)", "RINEX VERSION / TYPE")
    t += _cab("VERT", "MARKER NAME")
    t += _cab("".join(f"{v:14.4f}" for v in BRAZ), "APPROX POSITION XYZ")
    t += _cab(f"{2.0:14.4f}{0:14.4f}{0:14.4f}", "ANTENNA: DELTA H/E/N")
    t += _cab("     6    C1    L1    L2    P2    S1    S2", "# / TYPES OF OBSERV")
    t += _cab("  2026    11    12    23    59   30.0000000     GPS", "TIME OF FIRST OBS")
    t += _cab("", "END OF HEADER")
    sats = "".join(f"G{i:02d}" for i in range(1, n_sat + 1))
    for hh, mm, ss in ((23, 59, 30.0), (23, 59, 45.0), (0, 0, 0.0)):
        dd = 12 if hh == 23 else 13
        linha = f" 26 11 {dd:2d} {hh:2d} {mm:2d} {ss:10.7f}  0{n_sat:3d}{sats[:36]}"
        t += linha + "\n"
        resto = sats[36:]
        while resto:
            t += " " * 32 + resto[:36] + "\n"
            resto = resto[36:]
        for _ in range(n_sat):                  # 6 observações → 2 linhas por satélite (5 por linha)
            t += "  20000000.123 7 105000000.123 7  81000000.123 7  20000001.123 7        45.000  \n"
            t += "        40.000  \n"
    return t


class GnssRinex(unittest.TestCase):
    """gnss_rinex.py: cabeçalho, início/fim, épocas, intervalo, sistemas; .gz, .zip e Hatanaka."""

    def setUp(self):
        import tempfile
        self.pasta = Path(tempfile.mkdtemp(dir=AMB.raiz if hasattr(AMB, "raiz") else None))

    def _grava(self, nome, texto):
        p = self.pasta / nome
        p.write_text(texto, "ascii")
        return p

    def test_rinex3_basico(self):
        import gnss_rinex as R
        c = R.ler_cabecalho(self._grava("base.rnx", _rinex3()))
        self.assertEqual(c["versao"], 3.04)
        self.assertEqual(c["marcador"], "BASE01")
        self.assertEqual(c["recetor"], "TRIMBLE R10")
        self.assertEqual(c["antena"], "TRM57971.00     NONE")
        self.assertEqual(c["altura_antena"], 1.5)
        self.assertEqual(c["inicio"], "2026-11-12T10:00:00")
        self.assertEqual(c["fim"], "2026-11-12T10:00:30")
        self.assertEqual(c["n_epocas"], 3)
        self.assertEqual(c["intervalo"], 15)
        self.assertEqual(c["sistemas"], ["G", "R"])
        self.assertAlmostEqual(c["lat"], -15.9475, places=3)
        self.assertEqual(c["avisos"], [])

    def test_rinex3_acontecimento_sem_data(self):   # como nos horários da ReNEP: flag 4 com a data em branco
        import gnss_rinex as R
        t = _rinex3()
        bloco = ">                              4  2\n" + _cab("    47", "# OF SATELLITES") + _cab("SPIDER", "COMMENT")
        t = t.replace("> 2026 11 12 10 00 15", bloco + "> 2026 11 12 10 00 15", 1)
        c = R.ler_cabecalho(self._grava("evento.rnx", t))
        self.assertEqual((c["n_epocas"], c["fim"]), (3, "2026-11-12T10:00:30"))

    def test_rinex2_anos_2_digitos_e_continuacao(self):
        import gnss_rinex as R
        c = R.ler_cabecalho(self._grava("vert3160.26o", _rinex2()))
        self.assertEqual(c["versao"], 2.11)
        self.assertEqual(c["n_epocas"], 3)
        self.assertEqual(c["inicio"], "2026-11-12T23:59:30")
        self.assertEqual(c["fim"], "2026-11-13T00:00:00")
        self.assertEqual(c["intervalo"], 15)
        self.assertEqual(c["altura_antena"], 2.0)
        self.assertEqual(c["sistemas"], ["G"])

    def test_sem_posicao(self):
        import gnss_rinex as R
        c = R.ler_cabecalho(self._grava("sem.rnx", _rinex3(xyz=(0.0, 0.0, 0.0))))
        self.assertIsNone(c["xyz"])
        self.assertIsNone(c["lat"])
        self.assertTrue(any("sem posição aproximada" in a for a in c["avisos"]))

    def test_gz_e_zip(self):
        import gzip
        import zipfile
        import gnss_rinex as R
        texto = _rinex3()
        simples = R.ler_cabecalho(self._grava("base.rnx", texto))
        gz = self.pasta / "base.rnx.gz"
        gz.write_bytes(gzip.compress(texto.encode("ascii")))
        zp = self.pasta / "base.zip"
        with zipfile.ZipFile(zp, "w") as z:
            z.writestr("leiame.txt", "nada")
            z.writestr("base3160.26o", texto)
        for p in (gz, zp):
            c = R.ler_cabecalho(p)
            for k in ("inicio", "fim", "n_epocas", "intervalo", "xyz", "marcador"):
                self.assertEqual(c[k], simples[k], (p.name, k))

    def test_le_em_fluxo(self):   # um dia a 1 s tem centenas de MB: nunca ler o ficheiro inteiro de uma vez
        import gzip
        import zipfile
        from unittest import mock
        import gnss_rinex as R
        texto = _rinex3()
        gz = self.pasta / "fluxo.rnx.gz"
        gz.write_bytes(gzip.compress(texto.encode("ascii")))
        zp = self.pasta / "fluxo.zip"
        with zipfile.ZipFile(zp, "w") as z:
            z.writestr("fluxo.rnx", texto)
        planos = self._grava("fluxo.rnx", texto)

        def proibido(*a, **k):
            raise AssertionError("leu o ficheiro inteiro de uma vez")
        with mock.patch.object(Path, "read_bytes", proibido), mock.patch.object(zipfile.ZipFile, "read", proibido), \
                mock.patch.object(gzip, "decompress", proibido):
            for p in (planos, gz, zp):
                self.assertEqual(R.ler_cabecalho(p)["n_epocas"], 3, p.name)

    def test_crx_sem_ferramenta(self):
        import gnss_rinex as R
        orig = R.CRX2RNX
        R.CRX2RNX = self.pasta / "nao_existe.exe"
        try:
            c = R.ler_cabecalho(self._grava("base.crx", _rinex3(crinex=True)))
            self.assertEqual(c["inicio"], "2026-11-12T10:00:00")
            self.assertIsNone(c["fim"])
            self.assertTrue(any("Hatanaka" in a for a in c["avisos"]))
            c = R.ler_cabecalho(self._grava("base2.crx", _rinex3(crinex=True, ultima="12    30   0.0000000")))
            self.assertEqual(c["fim"], "2026-11-12T12:30:00")
        finally:
            R.CRX2RNX = orig


def _pdf_descritivo(codigo="BRAZ", com_coord=True):
    """PDF mínimo como os descritivos do IBGE (FPDF: stream Flate com "(texto) Tj"), em latin-1."""
    import zlib
    t = ["RBMC - Rede Brasileira de Monitoramento Contínuo dos Sistemas GNSS", "Relatório de Informação de Estação",
         f"{codigo} - Brasília", "Nome da Estação:", "BRASÍLIA", "Ident. da Estação:", codigo,
         "Cidade:", "Brasília", "Estado:", "Distrito Federal"]
    if com_coord:
        t += ["3. Coordenadas oficiais", "3.1. SIRGAS2000 (Época 2000.4)", "Coordenadas Geodésicas",
              "Latitude:", "- 15°  56' 50,91123\"", "Sigma:", "0,001 m",
              "Longitude:", "- 47°  52' 40,32834\"", "Sigma:", "0,001 m",
              "Alt. Elip.:", "1.106,020 m", "Sigma:", "0,001 m", "Coordenadas Cartesianas",
              "X:", "4.115.014,0848 m", "Sigma:", "0,001 m", "Y:", "-4.550.641,5491 m", "Sigma:", "0,001 m",
              "Z:", "-1.741.444,0190 m", "Sigma:", "0,001 m"]
    t += ["4.2. Antena", "4.2.1   ", "Tipo de Antena", "- LEICA AR10 (773758)", "Número de Série", "- 25347037 ",
          "Altura da Antena (m)", "- 0,0080 (distância vertical do topo do dispositivo de centragem forçada à base da antena)",
          "4.2.2   ", "Tipo de Antena", "- ZEPHYR GNSS GEODETIC II (TRM57971.00)"]
    corpo = "\n".join("(" + s.replace("(", "\\(").replace(")", "\\)") + ") Tj" for s in t).encode("latin-1")
    z = zlib.compress(corpo)
    return b"%PDF-1.3\n4 0 obj\n<</Filter /FlateDecode /Length " + str(len(z)).encode() + b">>\nstream\n" + z + \
        b"\nendstream\nendobj\n%%EOF\n"


class _Resposta:
    def __init__(self, dados):
        self.dados = dados

    def read(self):
        return self.dados

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def _rbmc_ensaio():
    """rbmc.json de ensaio na cópia: BRAZ (verdadeira) e XXXX inventada a ~300 km."""
    import json
    import gnss_estacoes as ES
    import gnss_coord as C
    lat, lon, h = C.ecef_para_geod(*BRAZ)
    x2, y2, z2 = C.geod_para_ecef(lat - 2.7, lon, 800)
    ES.PASTA_DADOS.mkdir(parents=True, exist_ok=True)
    ES.ARQ_RBMC.write_text(json.dumps({"atualizado": "2026-12-09", "estacoes": [
        {"codigo": "BRAZ", "nome": "BRASÍLIA", "cidade": "Brasília", "uf": "DF", "x": BRAZ[0], "y": BRAZ[1], "z": BRAZ[2],
         "lat": lat, "lon": lon, "h": h, "antena": "LEICA AR10", "altura_antena": 0.008, "referencial": "SIRGAS2000",
         "epoca": 2000.4},
        {"codigo": "XXXX", "nome": "LONGE", "cidade": "", "uf": "GO", "x": x2, "y": y2, "z": z2, "lat": lat - 2.7,
         "lon": lon, "h": 800, "antena": "", "altura_antena": 0, "referencial": "SIRGAS2000", "epoca": 2000.4}]}), "utf-8")


class GnssEstacoes(unittest.TestCase):
    """gnss_estacoes.py: descritivos da RBMC, lista da ReNEP e as estações mais próximas."""

    def test_descritivo(self):
        import gnss_estacoes as ES
        e = ES.ler_descritivo_rbmc(_pdf_descritivo())
        self.assertEqual(e["codigo"], "BRAZ")
        self.assertEqual(e["nome"], "BRASÍLIA")
        self.assertEqual(e["uf"], "DF")
        self.assertEqual(e["x"], 4115014.0848)
        self.assertEqual(e["z"], -1741444.0190)
        self.assertAlmostEqual(e["lat"], -15.947475, places=5)
        self.assertAlmostEqual(e["h"], 1106.020, places=3)
        self.assertEqual(e["antena"], "LEICA AR10")
        self.assertEqual(e["altura_antena"], 0.008)
        self.assertEqual((e["referencial"], e["epoca"]), ("SIRGAS2000", 2000.4))

    def test_descritivo_sem_coord(self):
        import gnss_estacoes as ES
        with self.assertRaises(ValueError):
            ES.ler_descritivo_rbmc(_pdf_descritivo(com_coord=False))

    def test_atualizar_rbmc_falsa(self):
        import json
        import gnss_estacoes as ES
        listagem = b'<a href="Descritivo_BRAZ.pdf">x</a> <a href="Descritivo_XXXX.pdf">y</a> <a href="?C=N">z</a>'
        pedidos = []

        def abrir(url, timeout=None):
            pedidos.append(url)
            if url.endswith("/relatorio/"):
                return _Resposta(listagem)
            if url.endswith("Descritivo_BRAZ.pdf"):
                return _Resposta(_pdf_descritivo())
            return _Resposta(b"%PDF estragado")
        antes = ES.ARQ_RBMC.read_bytes() if ES.ARQ_RBMC.exists() else None
        try:
            r = ES.atualizar_rbmc(abrir)
            self.assertEqual((r["ok"], r["n"], r["falhas"]), (True, 1, ["XXXX"]))
            d = json.loads(ES.ARQ_RBMC.read_text("utf-8"))
            self.assertEqual([e["codigo"] for e in d["estacoes"]], ["BRAZ"])
            self.assertEqual(len(pedidos), 3)
        finally:
            if antes is not None:
                ES.ARQ_RBMC.write_bytes(antes)

    def test_proximas(self):
        import gnss_estacoes as ES
        _rbmc_ensaio()
        p = ES.proximas(-15.90, -47.80)
        self.assertEqual(p[0]["codigo"], "BRAZ")
        self.assertEqual(p[0]["rede"], "RBMC")
        self.assertLess(p[0]["dist_km"], 30)
        viana = ES.proximas(41.6932, -8.8329)
        self.assertTrue(viana)
        self.assertTrue(all(e["rede"] == "ReNEP" for e in viana))
        self.assertLess(viana[0]["dist_km"], 60)
        self.assertEqual(ES.proximas(None, None), [])

    def test_renep_json(self):
        import gnss_coord as C
        import gnss_estacoes as ES
        est = ES.estacoes("ReNEP")
        self.assertGreaterEqual(len(est), 40)
        self.assertIn("BEJ_", [e["codigo"] for e in est])
        for e in est:
            self.assertTrue(32 <= e["lat"] <= 43 and -32 <= e["lon"] <= -6, e["codigo"])
            lat, lon, h = C.ecef_para_geod(e["x"], e["y"], e["z"])
            self.assertLess(abs(lat - e["lat"]) * 3600, 0.001, e["codigo"])
            self.assertLess(abs(lon - e["lon"]) * 3600, 0.001, e["codigo"])
            self.assertLess(abs(h - e["h"]), 0.001, e["codigo"])


class GnssDescargas(unittest.TestCase):
    """gnss_descargas.py: que ficheiros cobrem a sessão (RBMC diários, ReNEP horários, efemérides), cache e erros."""

    def test_rbmc_um_dia(self):
        import gnss_descargas as D
        f = D.ficheiros_estacao("RBMC", "BRAZ", datetime(2026, 11, 12, 10), datetime(2026, 11, 12, 12))
        self.assertEqual([x["url"] for x in f], ["https://servicodados.ibge.gov.br/api/v1/rbmc/dados/rinex3/braz/2026/316"])
        self.assertEqual(f[0]["cobre"], "2026-316")

    def test_renep_horas(self):
        import gnss_descargas as D
        f = D.ficheiros_estacao("ReNEP", "CASC", datetime(2026, 11, 12, 10, 5), datetime(2026, 11, 12, 11, 50))
        self.assertEqual([x["nome"] for x in f], ["casc316j.zip", "casc316k.zip", "casc316l.zip"])
        self.assertEqual(f[0]["url"], "ftp://ftp.dgterritorio.pt/ReNEP/CASC/2026/11/12/casc316j.zip")

    def test_meia_noite(self):
        import gnss_descargas as D
        a, b = datetime(2026, 11, 12, 23, 20), datetime(2026, 11, 13, 0, 40)
        f = D.ficheiros_estacao("ReNEP", "CASC", a, b)
        self.assertEqual([x["nome"] for x in f], ["casc316x.zip", "casc317a.zip"])
        self.assertEqual(f[1]["url"], "ftp://ftp.dgterritorio.pt/ReNEP/CASC/2026/11/13/casc317a.zip")
        self.assertEqual([x["cobre"] for x in D.ficheiros_estacao("RBMC", "BRAZ", a, b)], ["2026-316", "2026-317"])
        self.assertEqual(len(D.ficheiros_efemerides(a, b)), 2)

    def test_estacao_com_traco(self):   # confirmado no FTP em 2026-12-09: BEJ_/2026/11/12/bej_316a.zip
        import gnss_descargas as D
        f = D.ficheiros_estacao("ReNEP", "BEJ_", datetime(2026, 11, 12, 0, 20), datetime(2026, 11, 12, 0, 40))
        self.assertEqual(f[0]["url"], "ftp://ftp.dgterritorio.pt/ReNEP/BEJ_/2026/11/12/bej_316a.zip")

    def test_brdc(self):
        import gnss_descargas as D
        t = datetime(2026, 11, 12, 10)
        self.assertEqual(D.ficheiros_efemerides(t, t)[0]["url"],
                         "https://igs.bkg.bund.de/root_ftp/IGS/BRDC/2026/316/BRDC00WRD_S_20263160000_01D_MN.rnx.gz")
        urls = [x["url"] for x in D.ficheiros_efemerides(t, t, tipo="precisas")]
        self.assertIn("https://igs.bkg.bund.de/root_ftp/IGS/products/2444/IGS0OPSFIN_20263160000_01D_15M_ORB.SP3.gz", urls)
        self.assertIn("https://igs.bkg.bund.de/root_ftp/IGS/products/2444/IGS0OPSFIN_20263160000_01D_30S_CLK.CLK.gz", urls)
        self.assertEqual(D.ficheiro_antex()["url"], "https://files.igs.org/pub/station/general/igs20.atx")

    def test_descarregar_cache_e_erro(self):
        import gnss_descargas as D
        import tempfile
        orig = D.PASTA_CACHE
        D.PASTA_CACHE = Path(tempfile.mkdtemp(dir=AMB.tmp))
        try:
            fonte = D.PASTA_CACHE / "fonte.txt"
            fonte.write_text("dados", "ascii")
            itens = [{"url": fonte.as_uri(), "nome": "a.txt", "tipo": "ensaio"},
                     {"url": (D.PASTA_CACHE / "nao_ha.txt").as_uri(), "nome": "b.txt", "tipo": "ensaio"}]
            r = D.descarregar([dict(i) for i in itens])
            self.assertEqual([x["estado"] for x in r], ["ok", "erro"])
            self.assertTrue(Path(r[0]["ficheiro"]).read_text("ascii") == "dados")
            self.assertTrue(r[1]["erro"])
            pedidos = []
            import urllib.request

            def contar(url, timeout=None):
                pedidos.append(url)
                return urllib.request.urlopen(url, timeout=timeout)
            r2 = D.descarregar([dict(i) for i in itens], abrir_url=contar)
            self.assertEqual(pedidos, [itens[1]["url"]])
            self.assertEqual(r2[0]["estado"], "ok")
            self.assertFalse(list(D.PASTA_CACHE.rglob("*.parcial")))
        finally:
            D.PASTA_CACHE = orig


class GnssPrecisas(unittest.TestCase):
    """Produtos precisos do IGS: o final se existir, senão o rápido, cada um guardado com o seu nome."""

    def setUp(self):
        import gnss_descargas as D
        import tempfile
        self.D, self.orig = D, D.PASTA_CACHE
        D.PASTA_CACHE = Path(tempfile.mkdtemp(dir=AMB.tmp))

    def tearDown(self):
        self.D.PASTA_CACHE = self.orig

    def _rede(self, respondem):
        import io
        pedidos = []

        def abrir(url, timeout=None):
            pedidos.append(url.rsplit("/", 1)[-1])
            if url.rsplit("/", 1)[-1] in respondem:
                return io.BytesIO(b"produto")
            raise OSError("404")
        abrir.pedidos = pedidos
        return abrir

    def test_precisas_nomes(self):
        D = self.D
        f = D.ficheiros_precisas(datetime(2026, 11, 12, 9), datetime(2026, 11, 12, 10))
        self.assertEqual([x["produto"] for x in f], ["orbitas", "relogios"])
        self.assertEqual([c["nome"] for c in f[0]["candidatos"]],
                         ["IGS0OPSFIN_20263160000_01D_15M_ORB.SP3.gz", "IGS0OPSRAP_20263160000_01D_15M_ORB.SP3.gz"])
        self.assertEqual([c["nome"] for c in f[1]["candidatos"]],
                         ["IGS0OPSFIN_20263160000_01D_30S_CLK.CLK.gz", "IGS0OPSRAP_20263160000_01D_05M_CLK.CLK.gz"])
        self.assertEqual([c["qualidade"] for c in f[1]["candidatos"]], ["final", "rápido"])
        self.assertEqual(f[0]["candidatos"][1]["url"],
                         "https://igs.bkg.bund.de/root_ftp/IGS/products/2444/IGS0OPSRAP_20263160000_01D_15M_ORB.SP3.gz")
        self.assertEqual(len(D.ficheiros_precisas(datetime(2026, 11, 12, 23, 30), datetime(2026, 11, 13, 0, 30))), 4)

    def test_precisas_final_primeiro(self):
        D = self.D
        abrir = self._rede({"IGS0OPSRAP_20263160000_01D_15M_ORB.SP3.gz"})
        it = D.descarregar(D.ficheiros_precisas(datetime(2026, 11, 12, 9), datetime(2026, 11, 12, 10))[:1], abrir_url=abrir)[0]
        self.assertEqual((it["estado"], it["nome"], it["qualidade"]), ("ok", "IGS0OPSRAP_20263160000_01D_15M_ORB.SP3.gz", "rápido"))
        self.assertEqual(abrir.pedidos, ["IGS0OPSFIN_20263160000_01D_15M_ORB.SP3.gz", "IGS0OPSRAP_20263160000_01D_15M_ORB.SP3.gz"])
        self.assertTrue(Path(it["ficheiro"]).is_file())
        self.assertEqual(Path(it["ficheiro"]).name, it["nome"])

    def test_precisas_rapido_em_cache_final_novo(self):
        D = self.D
        (D.PASTA_CACHE / "efemerides").mkdir(parents=True)
        (D.PASTA_CACHE / "efemerides" / "IGS0OPSRAP_20263160000_01D_15M_ORB.SP3.gz").write_bytes(b"rapido")
        abrir = self._rede({"IGS0OPSFIN_20263160000_01D_15M_ORB.SP3.gz"})
        it = D.descarregar(D.ficheiros_precisas(datetime(2026, 11, 12, 9), datetime(2026, 11, 12, 10))[:1], abrir_url=abrir)[0]
        self.assertEqual((it["nome"], it["qualidade"]), ("IGS0OPSFIN_20263160000_01D_15M_ORB.SP3.gz", "final"))

    def test_precisas_sem_rede_cache(self):
        D = self.D
        (D.PASTA_CACHE / "efemerides").mkdir(parents=True)
        (D.PASTA_CACHE / "efemerides" / "IGS0OPSRAP_20263160000_01D_05M_CLK.CLK.gz").write_bytes(b"rapido")
        it = D.descarregar(D.ficheiros_precisas(datetime(2026, 11, 12, 9), datetime(2026, 11, 12, 10))[1:], abrir_url=self._rede(set()))[0]
        self.assertEqual((it["estado"], it["qualidade"]), ("ok", "rápido"))
        nada = D.descarregar(D.ficheiros_precisas(datetime(2026, 11, 13, 9), datetime(2026, 11, 13, 10))[:1], abrir_url=self._rede(set()))[0]
        self.assertEqual(nada["estado"], "erro")
        self.assertIn("IGS0OPSRAP_20263170000", nada["erro"])


class GnssPreparar(unittest.TestCase):
    """gnss_preparar.py: tirar os executáveis do RTKLIB-EX e do RNXCMP dos zips, e saber o que falta."""

    def _zip(self, nome, membros):
        import tempfile
        import zipfile
        p = Path(tempfile.mkdtemp(dir=AMB.tmp)) / nome
        with zipfile.ZipFile(p, "w") as z:
            for m in membros:
                z.writestr(m, b"MZ ensaio")
        return p

    def test_extrair_rtklib(self):
        import shutil
        import gnss_preparar as P
        shutil.rmtree(P.PASTA_BIN, ignore_errors=True)
        z = self._zip("RTKLIB_EX_2.5.1.zip", ["RTKLIB_EX_2.5.1/bin/rnx2rtkp.exe", "RTKLIB_EX_2.5.1/bin/convbin.exe",
                                             "RTKLIB_EX_2.5.1/bin/x.dll", "RTKLIB_EX_2.5.1/bin/rtkpost.exe",
                                             "RTKLIB_EX_2.5.1/doc/manual.pdf"])
        try:
            self.assertEqual(sorted(P.extrair_rtklib(z)), ["convbin.exe", "rnx2rtkp.exe", "x.dll"])
            self.assertEqual(sorted(p.name for p in P.PASTA_BIN.iterdir()), ["convbin.exe", "rnx2rtkp.exe", "x.dll"])
            f = P.ferramentas()
            self.assertTrue(f["rnx2rtkp"] and f["convbin"])
            self.assertFalse(f["crx2rnx"])
            P.extrair_crx2rnx(self._zip("RNXCMP.zip", ["RNXCMP_4.2.0_Windows_mingw_64bit/bin/CRX2RNX.exe",
                                                       "RNXCMP_4.2.0_Windows_mingw_64bit/bin/RNX2CRX.exe"]))
            self.assertTrue(P.ferramentas()["crx2rnx"])
            self.assertTrue((P.PASTA_BIN / "crx2rnx.exe").is_file())
        finally:
            shutil.rmtree(P.PASTA_BIN, ignore_errors=True)

    def test_preparar_so_o_que_falta(self):
        """Só corre os passos em falta; um que falha não para os outros; repetir faz só o que ficou por fazer."""
        import os
        import gnss_preparar as P
        orig = (P.ferramentas, P.PASSOS, os.environ.pop("VERTICE_SEM_PREPARAR", None))
        self.addCleanup(lambda: (setattr(P, "ferramentas", orig[0]), setattr(P, "PASSOS", orig[1]), os.environ.update(VERTICE_SEM_PREPARAR="1")))
        tem, feitos, rede = {"rnx2rtkp", "crx2rnx", "vemos"}, [], [False]

        def passo(k):
            def f():
                feitos.append(k)
                if k == "antex" and not rede[0]:
                    raise OSError("sem rede")
                tem.add(k)
            return f
        P.ferramentas = lambda: {k: k in tem for k in P.PASSO_DE}
        P.PASSOS = {v: passo(k) for k, v in P.PASSO_DE.items()}
        self.assertEqual(P.preparar_falta(), {"falta": ["antex"], "erros": {"antex": "sem rede"}})
        self.assertEqual(feitos, ["antex", "rbmc", "geoide"])
        rede[0] = True
        self.assertEqual(P.main(["--falta"]), 0)
        self.assertEqual(feitos[3:], ["antex"])

    def test_ferramentas_vazio(self):
        import shutil
        import gnss_preparar as P
        shutil.rmtree(P.PASTA_BIN, ignore_errors=True)
        f = P.ferramentas()
        for k in ("rnx2rtkp", "convbin", "crx2rnx", "antex"):
            self.assertFalse(f[k], k)
        self.assertTrue(f["renep"])          # a lista da ReNEP vem com o programa


class GnssServidor(unittest.TestCase):
    """gnss.py: importar um RINEX para o projeto, estado, sessão, descarregar (sem rede) e apagar."""

    def _rinex(self, nome="base.rnx", **kw):
        import tempfile
        p = Path(tempfile.mkdtemp(dir=AMB.tmp)) / nome
        p.write_text(_rinex3(**kw), "ascii")
        return p

    def _pid(self, nome):
        import projeto_dados
        pid = AMB.projeto(nome, epsg=31983)
        return pid, projeto_dados.pasta(pid) / "gnss"

    def test_importar_e_estado(self):
        import json
        import gnss
        _rbmc_ensaio()
        pid, pasta = self._pid("ensaio_gnss_importar")
        cod, r = gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(self._rinex())})
        self.assertEqual(cod, 200, r)
        s = r["sessao"]
        self.assertEqual(s["estacoes"][0], {"rede": "RBMC", "codigo": "BRAZ"})
        self.assertEqual(len(s["estacoes"]), 2)                 # só há 2 RBMC no ensaio e nenhuma ReNEP a < 500 km
        self.assertTrue((pasta / s["ficheiro"]).is_file())
        self.assertTrue(s["ficheiro"].startswith("brutos/"))
        d = json.loads((pasta / "gnss.json").read_text("utf-8"))
        self.assertEqual(len(d["sessoes"]), 1)
        cod, e = gnss.tratar_get("/api/gnss/estado", {"projeto": pid})
        self.assertEqual(cod, 200)
        self.assertEqual(e["sessoes"][0]["id"], s["id"])
        self.assertIn("rnx2rtkp", e["ferramentas"])
        self.assertEqual(e["sessoes"][0]["proximas"][0]["codigo"], "BRAZ")
        cod, r = gnss.tratar_post("/api/gnss/sessao", {"projeto": pid, "id": s["id"], "nome": "Base 1",
                                                       "estacoes": [{"rede": "RBMC", "codigo": "BRAZ"}],
                                                       "altura_antena": 1.62})
        self.assertEqual(cod, 200, r)
        s2 = gnss.tratar_get("/api/gnss/estado", {"projeto": pid})[1]["sessoes"][0]
        self.assertEqual((s2["nome"], s2["altura_antena"], len(s2["estacoes"])), ("Base 1", 1.62, 1))
        cod, p = gnss.tratar_get("/api/gnss/proximas", {"lat": "-15.9", "lon": "-47.8"})
        self.assertEqual(p["estacoes"][0]["codigo"], "BRAZ")

    def test_sem_posicao(self):
        import gnss
        pid, _ = self._pid("ensaio_gnss_sem_pos")
        cod, r = gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(self._rinex(xyz=(0.0, 0.0, 0.0)))})
        self.assertEqual(cod, 200, r)
        self.assertEqual(r["sessao"]["estacoes"], [])
        self.assertTrue(any("sem posição" in a for a in r["sessao"]["cabecalho"]["avisos"]))

    def test_descarregar_offline(self):
        import gnss
        import gnss_descargas as D
        _rbmc_ensaio()
        pid, _ = self._pid("ensaio_gnss_offline")
        s = gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(self._rinex())})[1]["sessao"]
        orig = D.descarregar

        def sem_rede(itens, abrir_url=None):
            def falha(url, timeout=None):
                raise OSError("sem internet")
            return orig(itens, abrir_url=falha)
        D.descarregar = sem_rede
        orig_cache = D.PASTA_CACHE
        import tempfile
        D.PASTA_CACHE = Path(tempfile.mkdtemp(dir=AMB.tmp))
        try:
            cod, r = gnss.tratar_post("/api/gnss/descarregar", {"projeto": pid, "id": s["id"]})
        finally:
            D.descarregar, D.PASTA_CACHE = orig, orig_cache
        self.assertEqual(cod, 200, r)
        tipos = {x["tipo"] for x in r["descargas"]}
        self.assertEqual(tipos, {"estacao", "efemerides", "antex"})
        self.assertTrue(all(x["estado"] == "erro" and "sem internet" in x["erro"] for x in r["descargas"]))
        s2 = gnss.tratar_get("/api/gnss/estado", {"projeto": pid})[1]["sessoes"][0]
        self.assertEqual(len(s2["descargas"]), len(r["descargas"]))

    def test_apagar(self):
        import gnss
        pid, pasta = self._pid("ensaio_gnss_apagar")
        s = gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(self._rinex())})[1]["sessao"]
        bruto = pasta / s["ficheiro"]
        self.assertTrue(bruto.is_file())
        cod, _ = gnss.tratar_post("/api/gnss/apagar", {"projeto": pid, "id": s["id"]})
        self.assertEqual(cod, 200)
        self.assertFalse(bruto.exists())
        self.assertEqual(gnss.tratar_get("/api/gnss/estado", {"projeto": pid})[1]["sessoes"], [])

    def test_erros(self):
        import gnss
        self.assertEqual(gnss.tratar_get("/api/gnss/estado", {"projeto": "nao_existe"})[0], 404)
        pid, _ = self._pid("ensaio_gnss_erros")
        cod, r = gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(AMB.tmp / "nao_ha.rnx")})
        self.assertEqual(cod, 400)
        self.assertIn("erro", r)


if __name__ == "__main__":
    unittest.main()
