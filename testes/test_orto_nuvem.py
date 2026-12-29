"""Ortofoto da nuvem com realce (orto_nuvem.py) e linhas do terreno (linhas_terreno.py), num terreno inventado."""
import json
import math
import time
import unittest

import numpy as np
from scipy import ndimage as ndi

import ambiente

AMB = None
E0, N0 = -39500.0, 168000.0
LADO = 40.0
# no terreno (x, y locais): lancil de 12 cm em y = 8; muro de 1 m em x = 30 (y > 12); talude 1:1,5 de 1,2 m entre x = 3 e 4,8 (y > 12)
Y_LANCIL, X_MURO, TALUDE = 8.0, 30.0, (3.0, 4.8)
CASA = (12.0, 20.0, 22.0, 28.0)              # x0, y0, x1, y1: telhado de duas águas, beirado a 3 m
ARVORE = (20.0, 35.0, 2.5)


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


def chao(x, y):
    z = 50 + .01 * x + np.where(y > Y_LANCIL, .12, 0)
    cima = y > 12
    z = z + np.where(cima & (x > X_MURO), 1.0, 0)
    return z + np.where(cima, 1.2 * np.clip((TALUDE[1] - x) / (TALUDE[1] - TALUDE[0]), 0, 1), 0)


def terreno(dens=400, ruido=.006, semente=4):
    """x, y, z, classe, rgb."""
    rng = np.random.default_rng(semente)
    n = int(dens * LADO * LADO)
    x, y = rng.uniform(0, LADO, (2, n))
    z, c = chao(x, y) + rng.normal(0, ruido, n), np.full(n, 2, np.uint8)
    cor = np.where((y < Y_LANCIL)[:, None], [90, 90, 95], [90, 140, 60]).astype(np.uint16)
    casa = (x > CASA[0]) & (x < CASA[2]) & (y > CASA[1]) & (y < CASA[3])
    z[casa] = 53.5 + .4 * (4 - np.abs(y[casa] - 24)) + rng.normal(0, ruido, casa.sum())
    c[casa], cor[casa] = 1, [200, 90, 60]
    m = int(dens * 30)
    a, r = rng.uniform(0, 2 * math.pi, m), ARVORE[2] * np.sqrt(rng.random(m))
    X, Y = ARVORE[0] + r * np.cos(a), ARVORE[1] + r * np.sin(a)
    Z = chao(X, Y) + 2.5 + rng.uniform(0, 3, m) * (1 - r / ARVORE[2] * .6)
    P = np.column_stack([np.r_[x, X] + E0, np.r_[y, Y] + N0, np.r_[z, Z]])
    return P, np.r_[c, np.full(m, 5, np.uint8)], np.vstack([cor, np.tile([30, 90, 30], (m, 1))]).astype(np.uint16) * 256


def gravar(nome, P, cls, cor=None):
    import pdal
    import projeto_dados
    dt = [("X", "f8"), ("Y", "f8"), ("Z", "f8"), ("Classification", "u1")] + ([(k, "u2") for k in ("Red", "Green", "Blue")] if cor is not None else [])
    a = np.zeros(len(P), dtype=dt)
    a["X"], a["Y"], a["Z"], a["Classification"] = *P.T, cls
    if cor is not None:
        a["Red"], a["Green"], a["Blue"] = cor.T
    arq = projeto_dados.resolver_dado(nome)
    arq.parent.mkdir(parents=True, exist_ok=True)
    pdal.Pipeline(json.dumps([{"type": "writers.copc", "filename": str(arq), "scale_x": .001, "scale_y": .001, "scale_z": .001}]), arrays=[a]).execute()
    return arq


def ao_longo(linhas, tipo, eixo, valor, folga=.5):
    """Os pontos, a cada 10 cm, das linhas do tipo que andam junto a x (eixo 0) ou y (eixo 1) = valor."""
    Q = []
    for l in linhas:
        if l["tipo"] != tipo:
            continue
        p = np.array(l["pts"]) - [E0, N0, 0]
        for a, b in zip(p, p[1:]):
            n = int(np.hypot(*(b - a)[:2]) / .1) + 1
            Q.append(a + (b - a) * np.linspace(0, 1, n, endpoint=False)[:, None])
    Q = np.vstack(Q) if Q else np.zeros((0, 3))
    return Q[np.abs(Q[:, eixo] - valor) < folga]


def correr(m, pedido, prazo=90):
    """Gera e espera; devolve o estado final."""
    cod, r = m.tratar("/api/ortonuvem/gerar", pedido)
    if cod != 200:
        return cod, r
    fim = time.time() + prazo
    while time.time() < fim:
        e = m.estado(pedido)[1]
        if e.get("estado") != "a_gerar":
            return 200, e
        time.sleep(.1)
    raise AssertionError("não acabou")


class OrtoNuvem(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import orto_nuvem
        import planta_nuvem
        cls.m, cls.pn = orto_nuvem, planta_nuvem
        cls.arq = gravar("ensaio_onuvem.copc.laz", *terreno())
        cls.pid = AMB.projeto("ensaio_onuvem", epsg=3763, nuvens=[cls.arq.name])
        cls.zona = [[E0 + 1, N0 + 1], [E0 + 39, N0 + 1], [E0 + 39, N0 + 39], [E0 + 1, N0 + 39]]
        cls.base = {"projeto": cls.pid, "nuvens": [cls.arq.name], "zona": cls.zona, "pixel": .05}
        cls.tudo = correr(cls.m, {**cls.base, "nome": "tudo", "arestas": True, "edificios": True, "minimo": 2})[1]
        if cls.tudo.get("estado") != "feito":
            raise AssertionError(cls.tudo)
        cls.linhas = cls.do_dxf(cls.tudo)

    @classmethod
    def do_dxf(cls, r):
        import ezdxf
        from pathlib import Path
        tipo = {v[0]: k for k, v in cls.m.CAMADAS.items()}
        doc = ezdxf.readfile(Path(r["pasta"]) / r["dxf"])
        cls.doc = doc
        return [{"tipo": tipo[e.dxf.layer], "pts": [tuple(v.dxf.location) for v in e.vertices], "fechada": e.is_closed}
                for e in doc.modelspace().query("POLYLINE")]

    def imagem(self, r):
        from osgeo import gdal
        d = gdal.Open(r["caminho"])
        gt, a = d.GetGeoTransform(), d.ReadAsArray().astype(int)
        return a, lambda x, y: a[:, int((gt[3] - (y + N0)) / -gt[5]), int((x + E0 - gt[0]) / gt[1])]

    def test_lancil(self):
        """As duas arestas do lancil: contínuas, a menos de 5 cm do sítio, e com a cota de cima e a de baixo."""
        for tipo, dz in (("cima", .12), ("baixo", 0)):
            q = ao_longo(self.linhas, tipo, 1, Y_LANCIL)
            q = q[(q[:, 0] > 2) & (q[:, 0] < 38)]
            self.assertGreater(len(np.unique(np.floor(q[:, 0]))), 34, tipo)
            self.assertLess(np.percentile(np.abs(q[:, 1] - Y_LANCIL), 90), .06, tipo)
            self.assertLess(np.percentile(np.abs(q[:, 2] - (50 + .01 * q[:, 0] + dz)), 95), .01, tipo)

    def test_o_que_e_direito_fica_direito(self):
        """O lancil não ondula; numa linha com ruído, a reta endireita, o canto fica no sítio e a curva não se corta."""
        import linhas_terreno as lt
        q = ao_longo(self.linhas, "cima", 1, Y_LANCIL)
        q = q[(q[:, 0] > 2) & (q[:, 0] < 38), 1]
        self.assertLess(np.percentile(q, 97) - np.percentile(q, 3), .02)
        cel, rng = .1, np.random.default_rng(2)
        s = np.arange(0, 8, cel)
        L = np.vstack([np.column_stack([s, 0 * s]), np.column_stack([8 + 0 * s, s])])
        torta = L + ndi.gaussian_filter1d(rng.normal(0, .15, L.shape), 3, axis=0)
        r = lt.endireitar_linha(np.column_stack([torta / cel, 0 * L[:, 0]]), cel)[:, :2] * cel
        dist = lambda p: np.minimum(np.abs(p[:, 1]) + 9 * (p[:, 0] > 8.2), np.abs(p[:, 0] - 8) + 9 * (p[:, 1] < -.2))
        self.assertLess(dist(r).max(), .06)
        self.assertLess(np.hypot(r[:, 0] - 8, r[:, 1]).min(), .08)
        a = np.linspace(0, math.pi, 95)                       # meia volta com 3 m de raio
        c = lt.endireitar_linha(np.column_stack([30 * np.cos(a), 30 * np.sin(a), 0 * a]), cel)
        self.assertLess(np.abs(np.hypot(c[:, 0], c[:, 1]) - 30).max() * cel, .16)

    def test_muro_e_talude(self):
        for tipo, x, z in (("cima", X_MURO, 51.42), ("baixo", X_MURO, 50.42), ("cima", TALUDE[0], 51.35), ("baixo", TALUDE[1], 50.168)):
            q = ao_longo(self.linhas, tipo, 0, x)
            q = q[(q[:, 1] > 14) & (q[:, 1] < 37)]
            self.assertGreater(len(np.unique(np.floor(q[:, 1]))), 20, (tipo, x))
            self.assertLess(abs(np.median(q[:, 0]) - x), .05, (tipo, x))
            self.assertLess(abs(np.median(q[:, 2]) - z), .03, (tipo, x))

    def test_edificio(self):
        """Um só edifício, fechado, com 4 cantos a menos de 10 cm e a cota do chão; a árvore não é edifício."""
        ed = [l for l in self.linhas if l["tipo"] == "edificios"]
        self.assertEqual(len(ed), 1)
        self.assertTrue(ed[0]["fechada"])
        p = np.array(ed[0]["pts"]) - [E0, N0, 0]
        self.assertEqual(len(p), 4)
        for x in CASA[::2]:
            for y in CASA[1::2]:
                self.assertLess(np.hypot(p[:, 0] - x, p[:, 1] - y).min(), .10)
        self.assertLess(np.abs(p[:, 2] - 50.29).max(), .15)

    def test_nada_fora_da_zona_nem_inventado(self):
        P = np.vstack([np.array(l["pts"]) for l in self.linhas]) - [E0, N0, 0]
        self.assertGreater(P[:, :2].min(), .8)
        self.assertLess(P[:, :2].max(), 39.2)
        # longe de tudo (chão liso) não há linhas
        self.assertFalse(((P[:, 0] > 7) & (P[:, 0] < 28) & (P[:, 1] > 1.5) & (P[:, 1] < 7)).any())

    def test_imagem(self):
        """Cores e sítio; o realce escurece o lancil e, sem realce, a imagem fica como a nuvem."""
        a, cor = self.imagem(self.tudo)
        self.assertEqual(a.shape, (3, 760, 760))
        np.testing.assert_allclose(cor(17, 22), [200, 90, 60], atol=60)
        r = correr(self.m, {**self.base, "nome": "limpa", "realce": "nao"})[1]
        self.assertEqual(r["paredes"], 0)
        b, limpa = self.imagem(r)
        for x, y, c in ((20, 5, [90, 90, 95]), (8, 15, [90, 140, 60]), (17, 22, [200, 90, 60])):
            np.testing.assert_allclose(limpa(x, y), c, atol=2)
        faixa = lambda im: im[:, 620 - 5:620 + 5, 200:600].sum(0).min(0).mean()      # y = 8 está na linha 620
        self.assertLess(faixa(a), .8 * faixa(b))
        self.assertGreater((b < 255).all(0).mean(), .995)                            # sem buracos
        img = self.doc.modelspace().query("IMAGE").first
        self.assertAlmostEqual(img.dxf.insert.x, E0 + 1, places=6)
        self.assertAlmostEqual(img.dxf.insert.y, N0 + 1, places=6)

    def test_densidade_vertical(self):
        """A parede de 3 m debaixo do telhado sai escura, o murete de 1 m a meio, o chão e o telhado claros; e o tom não
        depende de quantos pontos lá caíram."""
        rng = np.random.default_rng(8)
        P, c, _ = terreno(1000)

        def face(x, y0, y1, alto, dens):
            n = int((y1 - y0) * alto * dens)
            y = rng.uniform(y0, y1, n)
            return np.column_stack([rng.normal(x, .003, n) + E0, y + N0, 50.29 + rng.uniform(0, alto, n)])
        extra = [face(14.025, 21, 27, 3, 6000), face(18.025, 21, 27, 3, 24000), face(25.025, 21, 27, 1, 6000)]
        Q = np.vstack([P, *extra])
        arq = gravar("ensaio_onuvem_dens.copc.laz", Q, np.r_[c, np.ones(len(Q) - len(P), np.uint8)])
        pid = AMB.projeto("ensaio_onuvem_dens", nuvens=[arq.name])
        r = correr(self.m, {**self.base, "projeto": pid, "nuvens": [arq.name], "nome": "d", "fundo": "densidade", "realce": "forte"})[1]
        self.assertEqual((r["estado"], r["cor"], r["realce"], r["aviso"]), ("feito", "densidade", "nao", ""), r)
        _, cor = self.imagem(r)
        tom = lambda x: np.median([cor(x, y)[0] for y in np.arange(22, 26, .05)])
        self.assertLess(tom(14.025), 40)
        self.assertLess(abs(tom(14.025) - tom(18.025)), 25)
        self.assertGreater(tom(16), 190)                      # o telhado e o chão por baixo dele
        self.assertTrue(60 < tom(25.025) < 140, tom(25.025))
        self.assertGreater(tom(27), 190)

    def test_paredes_da_densidade(self):
        """Paredes de 3 m debaixo de um telhado e um pilar com ruído saem em linhas no sítio, com a cota do chão; o murete
        de 1 m só com a altura mínima em baixo, e a beira do telhado e o chão não são paredes."""
        from pathlib import Path
        import ezdxf
        rng = np.random.default_rng(9)
        P, c, _ = terreno(600)

        def face(a, b, alto, ruido=.004):
            a, b = np.array(a), np.array(b)
            n = int(np.hypot(*(b - a)) * alto * 8000)
            q = a + (b - a) * rng.random(n)[:, None] + rng.normal(0, ruido, (n, 2))
            return np.column_stack([q + [E0, N0], 50.2 + rng.uniform(0, alto, n)])
        v = [(27.0, 24.0), (28.0, 24.0), (28.0, 25.0), (27.0, 25.0)]
        extra = [face((14, 21), (14, 27), 3), face((14, 27), (20, 27), 3), face((30, 14), (30, 19), 1)]
        extra += [face(v[i], v[(i + 1) % 4], 4, .015) for i in range(4)]
        Q = np.vstack([P, *extra])
        arq = gravar("ensaio_onuvem_par.copc.laz", Q, np.r_[c, np.ones(len(Q) - len(P), np.uint8)])
        pid = AMB.projeto("ensaio_onuvem_par", nuvens=[arq.name])
        pedido = {**self.base, "projeto": pid, "nuvens": [arq.name], "fundo": "densidade", "arestas": False, "edificios": False, "paredes": True}

        def paredes(**mais):
            r = correr(self.m, {**pedido, **mais})[1]
            self.assertEqual((r["estado"], r["aviso"]), ("feito", ""), r)
            doc = ezdxf.readfile(str(Path(r["pasta"]) / (r["nome"] + ".dxf")))
            L = [(np.array([list(q.dxf.location) for q in l.vertices]) - [E0, N0, 0], l.is_closed) for l in doc.modelspace().query("POLYLINE")]
            self.assertEqual(r["linhas"]["paredes"], len(L))
            self.assertEqual({l.dxf.layer for l in doc.modelspace().query("POLYLINE")}, {"NUVEM_PAREDES"})
            return L
        perto = lambda L, x, y: min(np.hypot(p[:, 0] - x, p[:, 1] - y).min() for p, _ in L)
        L = paredes(nome="p", altura=1.5)
        for x, y in ((14, 21), (14, 27), (20, 27), *v):
            self.assertLess(perto(L, x, y), .06, (x, y, L))
        self.assertGreater(perto(L, 30, 14), 1)
        self.assertEqual(len(L), 2, L)
        self.assertEqual(sum(f for _, f in L), 1)             # o pilar fecha
        for p, _ in L:
            self.assertLess(np.abs(p[:, 2] - chao(p[:, 0], p[:, 1])).max(), .4)
        self.assertLess(perto(paredes(nome="q", altura=.7), 30, 14), .06)
        antes, self.m.MAX_PAREDES = self.m.MAX_PAREDES, 200          # por partes, cosidas: as mesmas paredes
        try:
            M = paredes(nome="r", altura=1.5)
        finally:
            self.m.MAX_PAREDES = antes
        self.assertEqual((len(M), sum(f for _, f in M)), (2, 1), M)
        for x, y in ((14, 21), (14, 27), (20, 27), *v):
            self.assertLess(perto(M, x, y), .1, (x, y, M))

    def test_edificio_encosta_ao_beirado(self):
        """Com a máscara 60 cm por dentro (como na nuvem de drone) e uma reentrância, o contorno volta à beira, sem nós."""
        import linhas_terreno as lt
        cel, H = .1, 300
        T = np.full((H, H), 10.0)
        T[50:250, 50:250] = 14
        T[50:130, 150:250] = 10
        G = np.where(T > 12, np.nan, 10.0)
        M = ndi.binary_erosion(T > 12, np.ones((13, 13)))
        (p, fechada), = lt.edificios(T, G, cel, mascara=M)
        self.assertTrue(fechada)
        self.assertEqual(len(p), 6)
        for x, y in ((49.5, 49.5), (149.5, 49.5), (149.5, 129.5), (249.5, 129.5), (249.5, 249.5), (49.5, 249.5)):
            self.assertLess(np.hypot(p[:, 0] - x, p[:, 1] - y).min() * cel, .1, (x, y))

    def test_so_o_chao_e_poligono(self):
        """Só o chão: o edifício fica em branco. Num polígono, fora dele também."""
        tri = [[E0 + 5, N0 + 14], [E0 + 28, N0 + 14], [E0 + 28, N0 + 37]]
        r = correr(self.m, {**self.base, "nome": "chao", "zona": tri, "so_chao": True, "arestas": True})[1]
        self.assertEqual(r["estado"], "feito", r)
        _, cor = self.imagem(r)
        self.assertEqual(cor(20, 23).tolist(), [255] * 3)          # dentro do edifício
        self.assertEqual(cor(8, 30).tolist(), [255] * 3)           # fora do triângulo
        self.assertLess(cor(25, 18).max(), 200)

    def test_blocos_iguais_a_uma_so(self):
        """Partida em blocos e quadrados, a imagem é a mesma."""
        from osgeo import gdal
        antes = self.m.BLOCO, self.m.QUADRADO
        self.m.BLOCO, self.m.QUADRADO = 300, 170
        try:
            r = correr(self.m, {**self.base, "nome": "blocos"})[1]
        finally:
            self.m.BLOCO, self.m.QUADRADO = antes
        self.assertEqual(r["imagens"], 9)
        a, b = (gdal.Open(v["caminho"]).ReadAsArray().astype(int) for v in (r, self.tudo))
        self.assertEqual(a.shape, b.shape)
        self.assertLess((np.abs(a - b) > 3).mean(), .002)

    def test_ladrilhos_iguais_a_uma_so(self):
        """Uma zona grande vai por ladrilhos: a imagem com realce, as arestas e o edifício saem como se fosse de uma vez."""
        from osgeo import gdal
        antes = self.m.MAX_CELULAS, self.m.LADRILHO
        self.m.MAX_CELULAS, self.m.LADRILHO = 100_000, 200
        try:
            r = correr(self.m, {**self.base, "nome": "ladrilhos", "arestas": True, "edificios": True, "minimo": 2})[1]
        finally:
            self.m.MAX_CELULAS, self.m.LADRILHO = antes
        self.assertEqual(r["estado"], "feito", r)
        self.assertEqual(r["linhas"], self.tudo["linhas"])
        a, b = (gdal.Open(v["caminho"]).ReadAsArray().astype(int) for v in (r, self.tudo))
        self.assertLess((np.abs(a - b) > 10).mean(), .01)

        def comprimentos(v):
            import ezdxf
            doc = ezdxf.readfile(v["caminho"].rsplit(".", 1)[0] + ".dxf")
            return sorted(float(np.hypot(*np.diff(np.array([list(q.dxf.location)[:2] for q in l.vertices]), axis=0).T).sum())
                          for l in doc.modelspace().query("POLYLINE") if l.dxf.layer.startswith("NUVEM_ARESTA"))
        for x, y in zip(comprimentos(r), comprimentos(self.tudo)):
            self.assertLess(abs(x - y), .5)

    def test_cortar_e_coser(self):
        """Uma linha cortada por ladrilhos volta a ser uma; as que só se cruzam na junta não se pegam."""
        import linhas_terreno as lt
        n = np.linspace(0, 30, 61)
        L = [(np.column_stack([n, 5 + .1 * n, 50 + n / 10]), False), (np.array([[9, 1, 0], [21, 1, 0], [21, 9, 0], [9, 9, 0.]]), True),
             (np.array([[2, 2, 0], [4, 2, 0], [4, 4, 0.]]), True)]
        pecas = []
        for x in (0, 10, 20):
            for p, f in L:
                pecas += [("a", *c) for c in lt.cortar_caixa(p, f, (x, 0, x + 10, 10))]
        self.assertEqual(len(pecas), 3 + 4 + 1)
        r = sorted(lt.coser(pecas, .1), key=lambda q: -len(q[1]))
        self.assertEqual(sorted(f for _, _, f in r), [False, True, True])
        aberta = next(p for _, p, f in r if not f)
        self.assertEqual(len(aberta), 2)                      # direita: sem vértices nas juntas
        self.assertAlmostEqual(abs(aberta[0][2] - aberta[-1][2]), 3, places=6)
        cruz = [("a", np.array([[0, 0, 0], [10, 0, 0.]]), False, False, True), ("a", np.array([[10, 0, 0], [10, 9, 0.]]), False, True, False)]
        self.assertEqual(len(lt.coser(cruz, .1)), 2)

    def test_pixel_abaixo_de_1_cm(self):
        """5 mm: a imagem sai com esse píxel e com o aviso de que é mais fina do que a nuvem."""
        from osgeo import gdal
        x, y = self.zona[0]
        r = correr(self.m, {**self.base, "nome": "fina", "pixel": .005, "zona": [[x, y], [x + 6, y], [x + 6, y + 4], [x, y + 4]]})[1]
        self.assertEqual(r["estado"], "feito", r)
        self.assertEqual((r["pixel"], r["largura"], r["altura"]), (.005, 1200, 800))
        self.assertAlmostEqual(gdal.Open(r["caminho"]).GetGeoTransform()[1], .005, places=9)
        self.assertIn("não traz mais detalhe", r["aviso"])

    def test_apagar_os_ficheiros(self):
        """Só vai o que o Vértice gravou; o que o utilizador lá pôs fica, e um ficheiro preso deixa a planta na lista."""
        from pathlib import Path
        import planta_nuvem as pn
        r = correr(self.m, {**self.base, "nome": "para_apagar"})[1]
        pasta, ped = Path(r["pasta"]), {"projeto": self.base["projeto"], "nome": "para_apagar"}
        na_lista = lambda: [p for p in pn.listar(ped)[1]["plantas"] if p["nome"] == "para_apagar"]
        self.assertGreater(na_lista()[0]["mb"], 0)
        (pasta / "meu.dwg").write_text("x"); (pasta / "para_apagar_final.dxf").write_text("x")
        idos, antes = [], pn._reciclar                       # não encher a Reciclagem a sério
        try:
            pn._reciclar = lambda fs: None                    # nada saiu: como com os ficheiros abertos noutro programa
            self.assertEqual(pn.apagar(ped)[0], 409)
            self.assertEqual(len(na_lista()), 1)
            pn._reciclar = lambda fs: [(idos.append(f.name), f.unlink()) for f in fs]
            self.assertEqual(pn.apagar(ped), (200, {"ok": True, "outros": True}))
        finally:
            pn._reciclar = antes
        self.assertEqual(sorted(f.name for f in pasta.iterdir()), ["meu.dwg", "para_apagar_final.dxf"])
        self.assertEqual(sorted(idos), ["para_apagar.dxf", "para_apagar.tfw", "para_apagar.tif", "planta.json"])
        self.assertEqual(na_lista(), [])
        self.assertEqual(pn.apagar(ped)[0], 404)
        self.assertEqual(pn.apagar({**ped, "nome": "../.."})[0], 404)

    def test_sem_classes_e_sem_cor(self):
        P, c, _ = terreno(150)
        arq = gravar("ensaio_onuvem_crua.copc.laz", P, np.ones_like(c))
        pid = AMB.projeto("ensaio_onuvem_crua", nuvens=[arq.name])
        r = correr(self.m, {**self.base, "projeto": pid, "nuvens": [arq.name], "pixel": 0, "arestas": True})[1]
        self.assertEqual(r["estado"], "feito", r)
        self.assertEqual(r["cor"], "relevo")
        self.assertIn("não tem cor", r["aviso"])
        self.assertIn("classificado", r["aviso"])
        self.assertEqual(r["pixel"], .10)
        self.assertGreaterEqual(r["linhas"]["cima"], 1)

    def test_lista_e_importacao(self):
        """Aparece nas plantas da nuvem, e as linhas entram pela importação de DXF com a cota."""
        import dxf_importar  # noqa: F401
        l = {p["nome"]: p for p in self.pn.listar({"projeto": self.pid})[1]["plantas"]}
        self.assertEqual(l["tudo"]["tipo"], "terreno")
        r = self.pn.linhas_dxf({"projeto": self.pid, "nome": "tudo"})[1]
        self.assertEqual({c["nome"] for c in r["camadas"] if c["linhas"]}, {v[0] for k, v in self.m.CAMADAS.items() if k != "paredes"})      # aqui não se pediram
        self.assertTrue(all(49 < q[2] < 53 for v in r["linhas"] for q in v["pts"]))

    def test_erros_nao_deixam_pastas(self):
        raiz = self.pn._pasta_plantas(self.pid)
        antes = sorted(p.name for p in raiz.iterdir())
        longe = [[x + 5000, y] for x, y in self.zona]
        self.assertIn("Não há pontos", correr(self.m, {**self.base, "zona": longe})[1]["erro"])
        for mau, cod in (({"projeto": "nao_existe"}, 404), ({"nuvens": []}, 400), ({"nuvens": ["../x.copc.laz"]}, 400), ({"zona": [[0, 0]]}, 400),
                         ({"zona": [[0, 0], [float("nan"), 1], [1, 1]]}, 400), ({"zona": [[0, 0], [.5, 0], [.5, 9]]}, 400)):
            self.assertEqual(correr(self.m, {**self.base, **mau})[0], cod, mau)
        maximo, self.m.MAX_TOTAL = self.m.MAX_TOTAL, 1000
        try:
            self.assertIn("grande demais", correr(self.m, self.base)[1]["erro"])
        finally:
            self.m.MAX_TOTAL = maximo
        self.assertEqual(self.m.tratar("/api/ortonuvem/nada", {})[0], 404)
        # cancelar a meio
        self.m.gerar({**self.base, "nome": "cancelada", "pixel": .01})
        self.assertEqual(self.m.gerar(self.base)[0], 409)
        self.m.cancelar(self.base)
        for _ in range(300):
            if self.m.estado(self.base)[1]["estado"] != "a_gerar":
                break
            time.sleep(.1)
        self.assertEqual(self.m.estado(self.base)[1]["estado"], "cancelado")
        self.assertEqual(sorted(p.name for p in raiz.iterdir()), antes)


if __name__ == "__main__":
    unittest.main()
