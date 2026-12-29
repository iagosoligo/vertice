"""Planta para o CAD a partir do corte da nuvem (planta_nuvem.py) e deteção de paredes (paredes_nuvem.py)."""
import json
import math
import tempfile
import unittest
from pathlib import Path

import numpy as np

import ambiente

AMB = None


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


E0, N0, ANG = -39500.0, 168000.0, math.radians(7)
# sala de 10 × 6 m por dentro, com paredes de 25 cm e uma porta de 0,90 m na parede de baixo (de x = 4 a 4,9)
DENTRO = [(0, 0), (10, 0), (10, 6), (0, 6)]
FORA = [(-.25, -.25), (10.25, -.25), (10.25, 6.25), (-.25, 6.25)]


def no_sitio(p):
    p = np.atleast_2d(np.asarray(p, float))
    c, s = math.cos(ANG), math.sin(ANG)
    return np.column_stack([E0 + p[:, 0] * c - p[:, 1] * s, N0 + p[:, 0] * s + p[:, 1] * c])


def edificio(ruido=0.005, z0=100.0, chao=False):
    """Pontos (x, y, z) das paredes dos 0 aos 2,5 m, com ruído, uma mesa (tampo a 1,10 m) e, se pedido, o chão."""
    rng = np.random.default_rng(3)
    P = []
    for anel in (DENTRO, FORA):
        for a, b in zip(anel, anel[1:] + anel[:1]):
            a, b = np.array(a, float), np.array(b, float)
            L = np.hypot(*(b - a))
            n = int(L * 2.5 * 4000)
            p = a + (b - a) * rng.random((n, 1)) + rng.normal(0, ruido, (n, 2))
            if a[1] == b[1] and a[1] <= 0:
                p = p[(p[:, 0] < 4) | (p[:, 0] > 4.9)]
            P.append(np.column_stack([p, rng.uniform(0, 2.5, len(p))]))
    mesa = np.column_stack([rng.uniform(6, 7.6, 20000), rng.uniform(2, 2.8, 20000), 1.10 + rng.normal(0, .002, 20000)])
    P.append(mesa)
    if chao:
        P.append(np.column_stack([rng.uniform(-3, 13, 60000), rng.uniform(-3, 9, 60000), rng.normal(0, .004, 60000)]))
    P = np.vstack(P)
    return np.column_stack([no_sitio(P[:, :2]), P[:, 2] + z0])


def dist_segmentos(p, segs):
    d = []
    for a, b in segs:
        a, b = np.asarray(a), np.asarray(b)
        t = np.clip(np.dot(p - a, b - a) / np.dot(b - a, b - a), 0, 1)
        d.append(np.hypot(*(p - a - t * (b - a))))
    return min(d)


class Paredes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import paredes_nuvem
        cls.PN = paredes_nuvem
        P = edificio()
        cls.P = P[(P[:, 2] >= 101.0) & (P[:, 2] <= 101.2)]
        cls.r = paredes_nuvem.detetar(*cls.P.T)

    def test_cantos_e_porta(self):
        r = self.r
        verdade = [no_sitio(a)[0] for a in DENTRO + FORA]
        vert = np.array([q for l in r["linhas"] for q in l["pts"]])
        for c in verdade:                                    # os 8 cantos, a menos de 5 mm
            self.assertLess(np.hypot(*(vert - c).T).min(), 0.005)
        segs = [(no_sitio(a)[0], no_sitio(b)[0]) for an in (DENTRO, FORA) for a, b in zip(an, an[1:] + an[:1])]
        for q in vert:                                       # nenhum vértice fora das paredes: a mesa não se desenha
            self.assertLess(dist_segmentos(q, segs), 0.02, q)
        total = 2 * 16 + 2 * 17 - 2 * 0.9                    # a porta fica aberta nas duas faces
        self.assertAlmostEqual(r["comprimento"], total, delta=0.15)
        self.assertLess(r["rms"], 0.008)
        self.assertEqual(len(r["linhas"]), 2)
        self.assertFalse(any(l["fechada"] for l in r["linhas"]))

    def test_nao_endireita_o_que_e_torto(self):
        """Uma parede de 10 m rodada 2° em relação às outras fica como é."""
        rng = np.random.default_rng(1)
        t = rng.random(20000) * 10
        a = math.radians(2)
        torta = np.column_stack([t * math.cos(a), 5 + t * math.sin(a)])
        base = np.vstack([np.column_stack([t, 0 * t]), np.column_stack([0 * t, t * .4]), torta]) + rng.normal(0, .003, (60000, 2))
        r = self.PN.detetar(base[:, 0], base[:, 1])
        angs = [math.degrees(math.atan2(*(np.subtract(q, p))[::-1])) % 180 for l in r["linhas"] for p, q in zip(l["pts"], l["pts"][1:])]
        self.assertTrue(any(abs(x - 2) < 0.1 for x in angs), angs)

    def test_vazio_e_ruido(self):
        self.assertEqual(self.PN.detetar([], [])["linhas"], [])
        self.assertEqual(self.PN.detetar([1.0] * 50, [2.0] * 50)["linhas"], [])
        rng = np.random.default_rng(5)
        self.assertEqual(self.PN.detetar(rng.random(3000) * 10, rng.random(3000) * 10)["linhas"], [])


def gravar_nuvem(nome, P, cls=None):
    import pdal
    import projeto_dados
    a = np.zeros(len(P), dtype=[("X", "f8"), ("Y", "f8"), ("Z", "f8"), ("Classification", "u1")])
    a["X"], a["Y"], a["Z"] = P.T
    a["Classification"] = 1 if cls is None else cls
    arq = projeto_dados.resolver_dado(nome)
    arq.parent.mkdir(parents=True, exist_ok=True)
    pdal.Pipeline(json.dumps([{"type": "writers.copc", "filename": str(arq), "scale_x": .001, "scale_y": .001, "scale_z": .001}]),
                  arrays=[a]).execute()
    return arq


class Planta(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import planta_nuvem
        import projeto_dados
        cls.M, cls.D = planta_nuvem, projeto_dados.dados_multi
        P = edificio(chao=True)
        cls.nuvem = gravar_nuvem("ensaio_planta.copc.laz", P, np.where(P[:, 2] < 100.05, 2, 1)).name
        cls.pid = AMB.projeto("ensaio_planta", epsg=3763, nuvens=[cls.nuvem])
        cls.centro = no_sitio((5, 3))[0]

    def pedir(self, **k):
        return self.M.gerar(self.D, {"projeto": self.pid, "nuvens": [self.nuvem], "centro": list(self.centro), "lado": 16,
                                     "modo": "cota", "de": 101.0, "ate": 101.2, "pixel": 0.02, "cor": "pb", **k})

    def test_imagem_e_dxf(self):
        import ezdxf
        from osgeo import gdal
        c, r = self.pedir(nome="Piso 0")
        self.assertEqual(c, 200, r)
        p = Path(r["pasta"])
        self.assertEqual(p.parent, AMB.pasta(self.pid) / "saidas" / "plantas")
        ds = gdal.Open(str(p / r["imagem"]))
        gt, im = ds.GetGeoTransform(), ds.ReadAsArray()
        self.assertEqual(ds.GetSpatialRef().GetAuthorityCode(None), "3763")
        self.assertAlmostEqual(gt[1], 0.02)
        # um canto do edifício está a preto no píxel certo e o meio da sala está branco
        def pixel(q):
            return int((gt[3] - q[1]) / 0.02), int((q[0] - gt[0]) / 0.02)
        i, j = pixel(no_sitio((0, 3))[0])
        self.assertLess(im[i - 1:i + 2, j - 1:j + 2].min(), 60)
        i, j = pixel(no_sitio((3, 3))[0])
        self.assertEqual(im[i - 3:i + 4, j - 3:j + 4].min(), 255)
        tfw = [float(v) for v in (p / "Piso_0.tfw").read_text().split()]
        self.assertAlmostEqual(tfw[4], gt[0] + 0.01, places=4)             # o .tfw é ao centro do píxel
        self.assertAlmostEqual(tfw[5], gt[3] - 0.01, places=4)
        d = ezdxf.readfile(p / r["dxf"])
        self.assertEqual(d.header["$INSUNITS"], 6)
        self.assertEqual(len(d.audit().errors), 0)
        img = d.modelspace().query("IMAGE")
        self.assertEqual(len(img), 1)
        self.assertAlmostEqual(img[0].dxf.insert.x, gt[0], places=4)
        self.assertAlmostEqual(img[0].dxf.insert.y + im.shape[0] * 0.02, gt[3], places=4)
        self.assertAlmostEqual(img[0].dxf.u_pixel.x, 0.02)
        self.assertEqual(d.objects.query("IMAGEDEF")[0].dxf.filename, "Piso_0.tif")     # ao lado do DXF: a pasta pode mudar de sítio
        self.assertEqual(len(d.modelspace().query("LWPOLYLINE[layer=='PAREDES']")), r["paredes"])
        self.assertEqual(r["paredes"], 2)
        # o mesmo nome outra vez: não grava por cima
        c, r2 = self.pedir(nome="Piso 0", paredes=False)
        self.assertEqual((c, r2["nome"], r2["paredes"]), (200, "Piso_0_2", 0))
        # no Gabinete
        lista = self.M.listar({"projeto": self.pid})[1]["plantas"]
        self.assertIn("Piso_0", [x["nome"] for x in lista])
        c, l = self.M.linhas_dxf({"projeto": self.pid, "nome": "Piso_0"})
        self.assertEqual((c, len(l["linhas"]), l["camadas"][0]["nome"]), (200, 2, "PAREDES"))
        self.assertEqual(self.M.linhas_dxf({"projeto": self.pid, "nome": "../.."})[0], 404)

    def test_blocos(self):
        """Uma imagem grande sai em blocos que juntos dão a mesma imagem."""
        from osgeo import gdal
        c, um = self.pedir(nome="inteira", paredes=False)
        antes, self.M.BLOCO = self.M.BLOCO, 300
        try:
            c, r = self.pedir(nome="partida", paredes=False)
        finally:
            self.M.BLOCO = antes
        self.assertEqual(c, 200, r)
        self.assertGreater(r["imagens"], 4)
        self.assertTrue(r["imagem"].endswith(".vrt"))
        a = gdal.Open(str(Path(um["pasta"]) / um["imagem"]))
        b = gdal.Open(str(Path(r["pasta"]) / r["imagem"]))
        ga, gb = a.GetGeoTransform(), b.GetGeoTransform()
        i, j = round((ga[3] - gb[3]) / .02), round((gb[0] - ga[0]) / .02)      # os blocos vazios não se gravam
        A = a.ReadAsArray()[i:i + b.RasterYSize, j:j + b.RasterXSize] < 255
        self.assertGreater((A == (b.ReadAsArray() < 255)).mean(), 0.9999)

    def test_parede_nao_passa_para_a_outra_face(self):
        """A face de dentro acaba no canto: não salta os 25 cm até à face de fora da parede que a cruza."""
        c, r = self.pedir(ate=101.5, pixel=.05, nome="faces")
        self.assertEqual((c, r["paredes"]), (200, 2), r)
        self.assertAlmostEqual(r["comprimento"], 64.2, delta=0.1)

    def test_acima_do_terreno_e_cores(self):
        c, r = self.pedir(modo="terreno", de=1.0, ate=1.2, cor="altura", nome="terreno")
        self.assertEqual((c, r["paredes"]), (200, 2), r)
        c, r = self.pedir(cor="rgb", caixa=[self.centro[0] - 9, self.centro[1] - 9, self.centro[0], self.centro[1] + 9], nome="metade")
        self.assertEqual(c, 200, r)
        self.assertAlmostEqual(r["largura"], 400, delta=2)

    def test_erros(self):
        antes = sorted(x.name for x in (AMB.pasta(self.pid) / "saidas" / "plantas").glob("*"))
        self.assertEqual(self.pedir(de=120, ate=121, nome="vazia")[0], 400)      # sem pontos: não fica pasta nenhuma
        self.assertEqual(self.pedir(de=102, ate=101)[0], 400)
        self.assertEqual(self.pedir(de="nan")[0], 400)
        self.assertEqual(self.pedir(nuvens=["nao_ha.copc.laz"])[0], 400)
        self.assertEqual(self.pedir(lado=150, pixel=0.003)[0], 400)              # 50 000 px de lado
        self.assertEqual(sorted(x.name for x in (AMB.pasta(self.pid) / "saidas" / "plantas").glob("*")), antes)


def fachada():
    """Fachada de 10 × 5 m com uma janela sem pontos (x 2 a 3,2; cota 101 a 102), uma porta recuada 20 cm (x 6 a 7; até
    102,1) e uma árvore atrás. Vista de baixo do edifício (o A à esquerda)."""
    rng = np.random.default_rng(8)
    p = np.column_stack([rng.random(400000) * 10, np.zeros(400000), 100 + rng.random(400000) * 5])
    x, z = p[:, 0], p[:, 2]
    p = p[~((x > 2) & (x < 3.2) & (z > 101) & (z < 102))]
    porta = (p[:, 0] > 6) & (p[:, 0] < 7) & (p[:, 2] < 102.1)
    p[porta, 1] = 0.2
    p += rng.normal(0, .003, p.shape)
    dentro = np.column_stack([rng.random(20000) * 10, rng.uniform(.5, .9, 20000), 100 + rng.random(20000) * 5])
    p = np.vstack([p, dentro])
    return np.column_stack([no_sitio(p[:, :2]), p[:, 2]])


class FachadaECorte(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import planta_nuvem
        import projeto_dados
        cls.M, cls.D = planta_nuvem, projeto_dados.dados_multi
        cls.fach = gravar_nuvem("ensaio_fachada.copc.laz", fachada()).name
        cls.casa = gravar_nuvem("ensaio_casa.copc.laz", edificio(chao=True)).name
        cls.pid = AMB.projeto("ensaio_fachada", epsg=3763, nuvens=[cls.fach, cls.casa])

    def pedir(self, a, b, **k):
        return self.M.gerar_vertical(self.D, {"projeto": self.pid, "nuvens": [self.fach], "a": no_sitio(a)[0].tolist(), "b": no_sitio(b)[0].tolist(),
                                              "largura": 2, "tipo": "fachada", "cor": "altura", "pixel": .02, **k})

    def test_fachada(self):
        import ezdxf
        from osgeo import gdal
        c, r = self.pedir((0, 0), (10, 0))
        self.assertEqual(c, 200, r)
        ds = gdal.Open(str(Path(r["pasta"]) / r["imagem"]))
        gt = ds.GetGeoTransform()
        im = ds.ReadAsArray()
        cor = lambda u, z: im[:, int((gt[3] - z) / .02), int((u - gt[0]) / .02)].astype(int)
        self.assertGreater(cor(6.5, 101)[0], cor(5, 101)[0] + 15)            # a porta, mais funda, tem outro tom
        # o que está atrás da parede não aparece; na janela vê-se o interior ou nada
        self.assertLess(abs(im[0][:, 200:280].astype(int) - cor(5, 103)[0])[20:200].max(), 15)
        vert = np.array([q for l in r["linhas"] for q in l["pts"]])
        for q in ((2, 101), (3.2, 101), (3.2, 102), (2, 102), (6, 102.1), (7, 102.1)):      # janela e porta a menos de 2 cm
            self.assertLess(np.hypot(*(vert - q).T).min(), 0.02, q)
        d = ezdxf.readfile(Path(r["pasta"]) / r["dxf"])
        self.assertEqual(len(d.audit().errors), 0)
        self.assertEqual({e.dxf.layer for e in d.modelspace()}, {"NUVEM_IMAGEM", "FACHADA", "NUVEM_NOTA"})
        self.assertAlmostEqual(d.modelspace().query("IMAGE")[0].dxf.insert.y, gt[3] - ds.RasterYSize * .02, places=4)   # Y é a cota
        # do outro lado, A e B trocados: a janela fica espelhada
        c, r = self.pedir((10, 0), (0, 0), largura=.6)
        vert = np.array([q for l in r["linhas"] for q in l["pts"]])
        self.assertLess(np.hypot(*(vert - (8, 101)).T).min(), 0.02)

    def test_porta_em_arco(self):
        """Porta de 1,2 m com o topo em meia volta (raio 0,6 m, nascença à cota 102)."""
        import paredes_nuvem as pn
        rng = np.random.default_rng(9)
        u, v = rng.random(300000) * 6, 100 + rng.random(300000) * 5
        m = ((np.abs(u - 3) < .6) & (v < 102)) | (np.hypot(u - 3, v - 102) < .6)
        r = pn.detetar(*pn.arestas(u[~m], v[~m], np.zeros((~m).sum())), so_principais=True, raio_min=self.M.RAIO_VERTICAL)
        arcos = [l["arco"] for l in r["linhas"] if "arco" in l]
        self.assertEqual(len(arcos), 1)
        self.assertLess(abs(arcos[0]["r"] - .6), .015)
        self.assertLess(np.hypot(arcos[0]["c"][0] - 3, arcos[0]["c"][1] - 102), .02)

    def test_corte(self):
        """Corte pelo meio da sala: as duas paredes (duas faces cada) e o chão, à cota certa."""
        c, r = self.pedir((5.5, -3), (5.5, 9), nuvens=[self.casa], largura=.2, tipo="corte", cor="pb", nome="corte AA")
        self.assertEqual((c, r["nome"], r["tipo"]), (200, "corte_AA", "corte"), r)
        segs = [(p, q) for l in r["linhas"] for p, q in zip(l["pts"], l["pts"][1:])]
        for u in (2.75, 3.0, 9.0, 9.25):
            self.assertTrue(any(abs(p[0] - u) < .01 and abs(q[0] - u) < .01 and abs(p[1] - q[1]) > 2 for p, q in segs), u)
        self.assertTrue(any(abs(p[1] - 100) < .01 and abs(q[1] - 100) < .01 for p, q in segs))
        c, l = self.M.linhas_dxf({"projeto": self.pid, "nome": "corte_AA"})
        self.assertEqual((c, len(l["linhas"])), (200, r["paredes"]))

    def test_caixa_e_erros(self):
        c, r = self.pedir((0, 0), (10, 0), caixa=[1, 100.5, 4, 102.5], cor="intensidade", linhas=False)
        self.assertEqual((c, r["paredes"]), (200, 0), r)
        self.assertAlmostEqual(r["largura"], 150, delta=1)
        self.assertAlmostEqual(r["altura"], 100, delta=2)
        self.assertEqual(self.pedir((0, 0), (0.1, 0))[0], 400)
        self.assertEqual(self.pedir((0, 0), (200, 0))[0], 400)
        self.assertEqual(self.pedir((0, 50), (10, 50))[0], 400)
        self.assertEqual(self.pedir((0, 0), (10, 0), caixa=[1, 300, 4, 302])[0], 400)
        self.assertEqual(self.pedir((0, 0), (10, 0), pixel="x")[0], 400)


class ArcosEPilares(unittest.TestCase):
    """Pilares e curvas saem como círculos e arcos; os cantos retos nunca."""

    @staticmethod
    def linha(a, b, rng):
        a, b = np.array(a, float), np.array(b, float)
        return a + (b - a) * rng.random(int(np.hypot(*(b - a)) * 1500))[:, None]

    @staticmethod
    def arco(c, r, g0, g1, rng):
        g = np.radians(g0 + (g1 - g0) * rng.random(int(r * np.radians(g1 - g0) * 1500)))
        return np.column_stack([c[0] + r * np.cos(g), c[1] + r * np.sin(g)])

    def detetar(self, *partes, rng):
        import paredes_nuvem
        p = np.vstack(partes)
        return paredes_nuvem.detetar(*(p + rng.normal(0, .004, p.shape)).T)

    def test_pilares(self):
        rng = np.random.default_rng(3)
        caixa = [self.linha(a, b, rng) for a, b in (((0, 0), (8, 0)), ((8, 0), (8, 6)), ((8, 6), (0, 6)), ((0, 6), (0, 0)))]
        r = self.detetar(*caixa, self.arco((2, 3), .2, 0, 360, rng), self.arco((4, 3), .30, 20, 250, rng), self.arco((6, 3), .06, 0, 360, rng), rng=rng)
        arcos = sorted((l["arco"] for l in r["linhas"] if "arco" in l), key=lambda a: a["c"][0])
        self.assertEqual(r["arcos"], 3)
        for a, (x, raio) in zip(arcos, ((2, .2), (4, .30), (6, .06))):
            self.assertLess(np.hypot(a["c"][0] - x, a["c"][1] - 3), .005)
            self.assertLess(abs(a["r"] - raio), .004)
            self.assertTrue(a["inteiro"])                        # visto só em parte (230°), é o mesmo pilar
        self.assertEqual([len(l["pts"]) for l in r["linhas"] if "arco" not in l], [4])

    def test_paredes_curvas(self):
        rng = np.random.default_rng(4)
        # canto redondo de 1 m de raio e, noutro sítio, uma parede curva de 8 m de raio
        r = self.detetar(self.linha((0, 0), (4, 0), rng), self.arco((4, 1), 1, 270, 360, rng), self.linha((5, 1), (5, 5), rng),
                         self.arco((0, 20), 8, 200, 260, rng), rng=rng)
        arcos = sorted((l["arco"] for l in r["linhas"] if "arco" in l), key=lambda a: a["r"])
        self.assertEqual(len(arcos), 2)
        self.assertLess(abs(arcos[0]["r"] - 1), .03)
        self.assertLess(np.hypot(arcos[0]["c"][0] - 4, arcos[0]["c"][1] - 1), .04)
        self.assertLess(abs(arcos[1]["r"] - 8), .05)
        self.assertFalse(any(a["inteiro"] for a in arcos))

    def test_cantos_retos_nao_sao_arcos(self):
        rng = np.random.default_rng(5)
        partes = []
        for k, lado in enumerate((.2, .3, .4, .6, 1.0)):         # pilares quadrados
            x = 2 * k
            c = [(x, 0), (x + lado, 0), (x + lado, lado), (x, lado)]
            partes += [self.linha(c[i], c[(i + 1) % 4], rng) for i in range(4)]
        self.assertEqual(self.detetar(*partes, rng=rng)["arcos"], 0)
        import paredes_nuvem
        p = edificio()
        self.assertEqual(paredes_nuvem.detetar(p[:, 0], p[:, 1], p[:, 2])["arcos"], 0)

    def test_dxf(self):
        import ezdxf
        import planta_nuvem
        with tempfile.TemporaryDirectory() as t:
            f = Path(t) / "a.dxf"
            planta_nuvem._gravar_dxf(f, [], [{"pts": [[0, 0], [1, 0]], "fechada": False},
                                             {"pts": [], "fechada": True, "arco": {"c": [2, 3], "r": .2, "a0": 0, "a1": 0, "inteiro": True}},
                                             {"pts": [], "fechada": False, "arco": {"c": [4, 3], "r": 1, "a0": 270, "a1": 0, "inteiro": False}}], .01)
            d = ezdxf.readfile(f)
            self.assertEqual(len(d.audit().errors), 0)
            self.assertEqual(sorted(e.dxftype() for e in d.modelspace()), ["ARC", "CIRCLE", "LWPOLYLINE"])
            import base64
            import dxf_importar
            c, r = dxf_importar.ler({"conteudo": base64.b64encode(f.read_bytes()).decode()})      # e entram no Gabinete
            self.assertEqual((c, len(r["linhas"]), sum(l["fechada"] for l in r["linhas"])), (200, 3, 1), r)
            arc = d.modelspace().query("ARC")[0]
            self.assertLess(np.hypot(arc.start_point.x - 4, arc.start_point.y - 2), 1e-6)


if __name__ == "__main__":
    unittest.main()
