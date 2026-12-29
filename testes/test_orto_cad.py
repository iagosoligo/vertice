"""Ortofoto para o CAD (orto_cad.py): blocos JPEG + DXF e um só GeoTIFF, no sítio e sem tocar no original."""
import hashlib
import json
import time
import unittest
from pathlib import Path

import numpy as np

import ambiente

AMB = None
E0, N1, PX = -39500.0, 168300.0, 0.05


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


def imagem(W=1300, H=900):
    """Fundo cinzento, com um quadrado vermelho de 20 px de canto em (400, 300)."""
    im = np.full((3, H, W), 120, np.uint8)
    im[:, 300:320, 400:420] = np.array([230, 20, 20], np.uint8)[:, None, None]
    return im


def gravar(nome, im, alfa=None, vazio=None, gt=None, tipo=None, opcoes=("COMPRESS=LZW",)):
    from osgeo import gdal, osr
    gdal.UseExceptions()
    f = AMB.tmp / nome
    nb = len(im) + (alfa is not None)
    ds = gdal.GetDriverByName("GTiff").Create(str(f), im.shape[2], im.shape[1], nb, tipo or gdal.GDT_Byte,
                                              [*opcoes, *(["ALPHA=YES"] if alfa is not None else [])])
    ds.SetGeoTransform(gt or (E0, PX, 0, N1, 0, -PX))
    s = osr.SpatialReference(); s.ImportFromEPSG(3763); ds.SetSpatialRef(s)
    for b in range(len(im)):
        ds.GetRasterBand(b + 1).WriteArray(im[b])
        if vazio is not None:
            ds.GetRasterBand(b + 1).SetNoDataValue(vazio)
    if alfa is not None:
        ds.GetRasterBand(nb).WriteArray(alfa)
    ds = None
    return f


class OrtoCad(unittest.TestCase):
    n = 0

    def setUp(self):
        import orto_cad
        self.m = orto_cad
        self.bloco = orto_cad.BLOCO
        orto_cad.BLOCO = 500

    def tearDown(self):
        self.m.BLOCO = self.bloco

    def projeto(self, f):
        import topo_api
        OrtoCad.n += 1
        pid = AMB.projeto(f"ensaio_orto_{OrtoCad.n}", epsg=3763)
        cod, r = topo_api.definir_ortofoto(topo_api.contexto({"projeto": pid}), str(f))
        self.assertEqual(cod, 200, r)
        return pid

    def fazer(self, pid, **p):
        cod, r = self.m.gerar({"projeto": pid, **p})
        self.assertEqual(cod, 200, r)
        for _ in range(600):
            r = self.m.estado({"projeto": pid})[1]
            if r["estado"] != "a_gerar":
                return r
            time.sleep(0.05)
        self.fail("não acabou")

    def abrir(self, f):
        from osgeo import gdal
        ds = gdal.Open(str(f))
        return ds.ReadAsArray(), ds.GetGeoTransform(), ds

    def quadrado(self, pasta, folga=1.0):
        """Os limites do quadrado vermelho, em coordenadas, juntando as imagens da pasta."""
        xs, ys = [], []
        for f in [*pasta.glob("*.jpg"), *pasta.glob("*.tif")]:
            a, g, _ = self.abrir(f)
            j, i = np.nonzero((a[0].astype(int) - a[1]) > 100)
            if len(i):
                xs += [g[0] + i.min() * g[1], g[0] + (i.max() + 1) * g[1]]; ys += [g[3] + j.min() * g[5], g[3] + (j.max() + 1) * g[5]]
        for v, certo in zip((min(xs), max(xs), min(ys), max(ys)), (E0 + 20, E0 + 21, N1 - 16, N1 - 15)):
            self.assertAlmostEqual(v, certo, delta=folga * PX + 1e-6)

    def test_blocos(self):
        import ezdxf
        alfa = np.full((900, 1300), 255, np.uint8)
        alfa[:, 1000:] = 0                       # os blocos da direita não têm nada
        alfa[:100, :100] = 0
        f = gravar("orto a.tif", imagem(), alfa=alfa)
        antes = hashlib.md5(f.read_bytes()).hexdigest()
        pid = self.projeto(f)
        r = self.fazer(pid)
        self.assertEqual((r["estado"], r["imagens"], r["nome"], r["abrir"]), ("feito", 4, "orto_a", "orto_a.dxf"), r)
        p = Path(r["pasta"])
        self.assertEqual(p.parent.name, "ortofotos_cad")
        self.quadrado(p)
        a, g, _ = self.abrir(p / "orto_a_L01_C01.jpg")
        self.assertGreater(a[:, :90, :90].min(), 245)                     # fora da zona voada: branco
        self.assertAlmostEqual(a[:, 200:250, 200:250].mean(), 120, delta=2)
        self.assertEqual([round(v, 4) for v in (g[0], g[3])], [E0, N1])
        d = ezdxf.readfile(p / "orto_a.dxf")
        self.assertEqual(len(d.audit().errors), 0)
        ims = d.modelspace().query("IMAGE")
        self.assertEqual(len(ims), 4)
        for e in ims:                             # o DXF e o .jgw dizem o mesmo sítio
            nome = e.image_def.dxf.filename
            a, g, _ = self.abrir(p / nome)
            h, w = a.shape[1:]
            self.assertLess(abs(e.dxf.insert.x - g[0]) + abs(e.dxf.insert.y - (g[3] + h * g[5])), 1e-3)
            self.assertAlmostEqual(e.dxf.u_pixel.magnitude * w, w * PX, delta=1e-6)
        self.assertEqual(hashlib.md5(f.read_bytes()).hexdigest(), antes)
        r2 = self.fazer(pid)                      # nunca por cima
        self.assertEqual(r2["nome"], "orto_a_2")

    def test_ficheiro(self):
        pid = self.projeto(gravar("orto_f.tif", imagem()))
        r = self.fazer(pid, modo="ficheiro")
        self.assertEqual((r["estado"], r["abrir"]), ("feito", "orto_f.tif"), r)
        t = Path(r["pasta"]) / "orto_f.tif"
        self.assertEqual(t.read_bytes()[:4], b"II*\0")                    # TIFF clássico
        self.assertTrue(t.with_suffix(".tfw").is_file())
        _, _, ds = self.abrir(t)
        self.assertEqual(ds.GetSpatialRef().GetAuthorityCode(None), "3763")
        ds = None
        self.quadrado(t.parent)

    def test_mais_de_4_gb(self):
        pid = self.projeto(gravar("orto_g.tif", imagem()))
        antes, self.m.LIMITE_TIF = self.m.LIMITE_TIF, 1000
        try:
            r = self.fazer(pid, modo="ficheiro")
        finally:
            self.m.LIMITE_TIF = antes
        self.assertEqual(r["estado"], "erro")
        self.assertIn("4 GB", r["erro"])
        self.assertEqual(list((AMB.raiz).rglob("ortofotos_cad/orto_g*")), [])

    def test_resolucao_e_zona(self):
        pid = self.projeto(gravar("orto_r.tif", imagem()))
        r = self.fazer(pid, modo="ficheiro", pixel=0.10)
        self.assertEqual((r["largura"], r["altura"], round(r["pixel"], 6)), (650, 450, 0.10))
        self.quadrado(Path(r["pasta"]), 2)
        r = self.fazer(pid, modo="ficheiro", caixa=[E0 + 15.02, N1 - 20, E0 + 25, N1 - 10], nome="zona")
        self.assertEqual((r["nome"], r["largura"], r["altura"]), ("zona", 200, 200), r)
        self.quadrado(Path(r["pasta"]))
        r = self.fazer(pid, pixel=0.07, caixa=[E0 + 15, N1 - 20, E0 + 25, N1 - 10])      # não é múltiplo do píxel
        self.assertEqual((r["largura"], r["altura"]), (142, 142))
        self.quadrado(Path(r["pasta"]), 2)
        r = self.fazer(pid, caixa=[E0 - 100, N1, E0 - 50, N1 + 50])
        self.assertEqual(r["estado"], "erro")
        self.assertIn("zona à vista", r["erro"])

    def test_formatos_de_origem(self):
        # cinzento
        r = self.fazer(self.projeto(gravar("cinza.tif", np.full((1, 300, 300), 77, np.uint8))))
        a, _, _ = self.abrir(Path(r["pasta"]) / "cinza.jpg")
        self.assertEqual(a.shape[0], 3); self.assertAlmostEqual(a.mean(), 77, delta=1)
        # sem dados = 0: um vermelho puro (verde e azul a 0) não desaparece
        im = np.zeros((3, 300, 300), np.uint8)
        im[0, :, :150] = 250
        r = self.fazer(self.projeto(gravar("vazio.tif", im, vazio=0)))
        a, _, _ = self.abrir(Path(r["pasta"]) / "vazio.jpg")
        self.assertGreater(a[:, :, 180:].min(), 240)
        self.assertGreater(a[0, :, :120].min(), 240); self.assertLess(a[1, :, :120].max(), 15)
        # rodada 10°: endireita-se, o quadrado fica no sítio e os cantos ficam brancos
        c, s = np.cos(np.radians(10)), np.sin(np.radians(10))
        r = self.fazer(self.projeto(gravar("rodada.tif", imagem(), gt=(E0, PX * c, PX * s, N1, PX * s, -PX * c))), modo="ficheiro")
        a, g, _ = self.abrir(Path(r["pasta"]) / "rodada.tif")
        j, i = np.nonzero((a[0].astype(int) - a[1]) > 100)
        self.assertAlmostEqual(g[0] + (i.mean() + .5) * g[1], E0 + (410 * c + 310 * s) * PX, delta=PX)
        self.assertAlmostEqual(g[3] + (j.mean() + .5) * g[5], N1 + (410 * s - 310 * c) * PX, delta=PX)
        self.assertGreater(a[:, :20, :20].min(), 240)
        # 16 bits: recusa com explicação
        from osgeo import gdal
        r = self.fazer(self.projeto(gravar("16.tif", np.full((3, 100, 100), 3000, np.uint16), tipo=gdal.GDT_UInt16)))
        self.assertIn("8 bits", r["erro"])

    def test_paleta(self):
        from osgeo import gdal
        f = gravar("paleta.tif", np.full((1, 200, 200), 1, np.uint8), opcoes=("PHOTOMETRIC=PALETTE",))
        ds = gdal.Open(str(f), gdal.GA_Update)
        t = gdal.ColorTable(); t.SetColorEntry(0, (0, 0, 0)); t.SetColorEntry(1, (10, 200, 30))
        ds.GetRasterBand(1).SetColorTable(t); ds = None
        r = self.fazer(self.projeto(f))
        a, _, _ = self.abrir(Path(r["pasta"]) / "paleta.jpg")
        for b, v in enumerate((10, 200, 30)):
            self.assertAlmostEqual(a[b].mean(), v, delta=4)

    def test_cancelar(self):
        pid = self.projeto(gravar("orto_c.tif", imagem()))
        antes, chamadas = self.m._avancar, []

        def avancar(t, feito):
            chamadas.append(feito)
            if len(chamadas) == 3:
                self.m.cancelar({"projeto": pid})
            antes(t, feito)
        self.m._avancar = avancar
        try:
            r = self.fazer(pid)
        finally:
            self.m._avancar = antes
        self.assertEqual(r["estado"], "cancelado")
        self.assertEqual(list(AMB.raiz.rglob("ortofotos_cad/orto_c*")), [])

    def test_so_na_nuvem(self):
        """Uma ortofoto que está só na nuvem não se lê sem o utilizador dizer que sim."""
        pid = self.projeto(gravar("orto_n.tif", imagem(200, 200)))
        antes, self.m.so_na_nuvem = self.m.so_na_nuvem, lambda c: True
        try:
            self.assertTrue(self.m.info({"projeto": pid})[1]["so_na_nuvem"])
            cod, r = self.m.gerar({"projeto": pid})
            self.assertEqual((cod, r["so_na_nuvem"]), (409, True))
            self.assertEqual(self.fazer(pid, descarregar=True)["estado"], "feito")
        finally:
            self.m.so_na_nuvem = antes
        self.assertFalse(self.m.info({"projeto": pid})[1]["so_na_nuvem"])

    def test_pedidos_errados(self):
        pid = AMB.projeto("ensaio_orto_sem", epsg=3763)
        self.assertEqual(self.m.info({"projeto": pid})[0], 404)
        self.assertEqual(self.m.gerar({"projeto": pid})[0], 404)
        self.assertEqual(self.m.gerar({"projeto": "nao_ha"})[0], 404)
        self.assertEqual(self.m.abrir_pasta({"projeto": pid, "nome": "../../x"})[0], 404)
        pid = self.projeto(gravar("orto_e.tif", imagem(100, 100)))
        for p in ({"pixel": "x"}, {"pixel": float("nan")}, {"pixel": -1}, {"caixa": [1, 2, 3]}, {"caixa": "abcd"}):
            self.assertEqual(self.m.gerar({"projeto": pid, **p})[0], 400, p)
        self.assertEqual(self.m.tratar("/api/ortocad/nada", {})[0], 404)


if __name__ == "__main__":
    unittest.main()
