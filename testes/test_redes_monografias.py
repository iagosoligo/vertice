"""test_redes_monografias.py — Separador Redes, etapa 2: monografias dos vértices (redes_monografias.py e as rotas
/api/redes/monografias*). Numa cópia do programa (ambiente.py); sem internet (a ortofoto usa um `buscar` falso) e sem
o Edge (o PDF é falso). Correr: python testes/correr.py"""
import copy
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

AMB = None


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


def _rede_ajustada(nome="Bloco 1", rid="r1", irradiacao=False):
    """A rede de ensaio do test_redes, ajustada; com irradiacao=True leva P9 visado de uma só estação."""
    import redes_ajuste
    import test_redes as T
    rede = T._rede_ensaio()
    if irradiacao:                                  # P9 só para esta leitura: o VERDADE é partilhado com o test_redes
        T.VERDADE["P9"] = (1150.0, 1300.0, 55.0)
        try:
            rede["estacoes"][0]["leituras"].append(T._leitura("S1", "P9", T.OMEGAS["S1"]))
        finally:
            del T.VERDADE["P9"]
    rede["id"], rede["nome"] = rid, nome
    rede["ajuste"] = redes_ajuste.ajustar(rede, None)
    return rede


def _jpeg(caminho, larg, alt, orientacao=None):
    """JPEG de ensaio feito com o gdal (com EXIF_Orientation se pedido)."""
    import numpy as np
    from osgeo import gdal
    gdal.UseExceptions()
    mem = gdal.GetDriverByName("MEM").Create("", larg, alt, 3, gdal.GDT_Byte)
    for b in range(3):
        mem.GetRasterBand(b + 1).WriteArray((np.arange(larg)[None, :] % 256 * np.ones((alt, 1))).astype("uint8"))
    if orientacao:
        mem.SetMetadataItem("EXIF_Orientation", str(orientacao))
    gdal.GetDriverByName("JPEG").CreateCopy(str(caminho), mem, options=["QUALITY=90"] + (["EXIF_THUMBNAIL=NO"] if orientacao else []))
    return caminho


class MonoDados(unittest.TestCase):
    def test_pk_txt(self):
        import redes_monografias as M
        self.assertEqual(M.pk_txt(225.4), "0+225")
        self.assertEqual(M.pk_txt(1234.6), "1+235")
        self.assertEqual(M.pk_txt(0), "0+000")
        self.assertEqual(M.pk_txt(999.7), "1+000")

    def test_estacionar(self):
        import redes_monografias as M
        eixo = {"id": "e", "nome": "Eixo", "pk0": 1000.0, "pts": [[0, 0, 0], [50, 0, 50], [100, 0, 100]]}
        pk, af = M.estacionar(eixo, 30, 5)
        self.assertAlmostEqual(pk, 1030.0)
        self.assertAlmostEqual(af, -5.0)                 # à esquerda do sentido do eixo
        pk, af = M.estacionar(eixo, 70, -3)
        self.assertAlmostEqual(pk, 1070.0)
        self.assertAlmostEqual(af, 3.0)

    def test_fotos(self):
        import redes_monografias as M
        with tempfile.TemporaryDirectory() as tmp:
            for n in ("A01.JPEG", "a01-2.jpg", "A010.jpg", "B01.png", "A01-3.jpg"):
                (Path(tmp) / n).write_bytes(b"x")
            f = [Path(x).name for x in M.fotos(tmp, "A01")]
            self.assertEqual(f, ["A01.JPEG", "a01-2.jpg"])
            self.assertEqual([Path(x).name for x in M.fotos(tmp, "b01")], ["B01.png"])
            self.assertEqual(M.fotos(tmp, "z88/2"), [])          # nome impróprio para ficheiro: não rebenta
        self.assertEqual(M.fotos(None, "A01"), [])
        self.assertEqual(M.fotos("C:/nao/existe", "A01"), [])

    def test_vertices(self):
        import redes_monografias as M
        rede = _rede_ajustada(irradiacao=True)
        pags, avisos = M.vertices([rede], {"redes": ["r1"]}, None)
        nomes = [p["nome"] for p in pags]
        self.assertNotIn("P9", nomes)                   # irradiação sem verificação fica de fora
        self.assertEqual(set(nomes), {"A", "B", "C", "S1", "S2", "S3", "S4", "P1", "P2", "P3", "P4", "P5"})   # P6 e P9: irradiações
        a = next(p for p in pags if p["nome"] == "A")
        self.assertTrue(a["controle"])
        self.assertEqual((a["se"], a["sn"], a["sh"]), (0.02, 0.02, 0.03))   # fixo: σ do ponto
        self.assertAlmostEqual(a["e"], 1000.0)
        s1 = next(p for p in pags if p["nome"] == "S1")
        self.assertFalse(s1["controle"])
        aj = next(p for p in rede["ajuste"]["planimetria"]["pontos"] if p["nome"] == "S1")
        self.assertEqual(s1["se"], aj["se"])
        self.assertAlmostEqual(s1["h"], 52.0, places=3)
        self.assertIsNone(s1["pk"])
        self.assertEqual((s1["rede_id"], s1["rede_nome"]), ("r1", "Bloco 1"))
        # tirar e PK escrito à mão
        pags, _ = M.vertices([rede], {"redes": ["r1"], "tirar": ["P1"], "pk_mao": {"S2": "0+225"}}, None)
        self.assertNotIn("P1", [p["nome"] for p in pags])
        self.assertEqual(next(p for p in pags if p["nome"] == "S2")["pk"], "0+225")

    def test_vertices_eixo_e_ordem(self):
        import redes_monografias as M
        rede = _rede_ajustada()
        eixo = {"id": "e", "nome": "Eixo", "pk0": 0.0, "pts": [[1000, 1100, 0], [1600, 1100, 600]]}
        pags, avisos = M.vertices([rede], {"redes": ["r1"], "pk_mao": {"S1": "9+999"}}, eixo)
        self.assertEqual(next(p for p in pags if p["nome"] == "P1")["pk"], "0+200")
        self.assertEqual(next(p for p in pags if p["nome"] == "S1")["pk"], "9+999")     # à mão ganha
        # C (1300,1500) fica a 400 m do eixo: sem PK e com aviso
        self.assertIsNone(next(p for p in pags if p["nome"] == "C")["pk"])
        self.assertTrue(any("C" in a and "eixo" in a for a in avisos))
        self.assertEqual(pags[0]["nome"], "A")          # ordenadas pelo PK (A está no PK 0+000)

    def test_varias_redes(self):
        import redes_monografias as M
        r1 = _rede_ajustada("Bloco 1", "r1")
        r2 = copy.deepcopy(_rede_ajustada("Bloco 2", "r2"))
        # no bloco 2 o S1 passa a fixo: a página do S1 fica com o bloco 1, onde foi ajustado
        for p in r2["ajuste"]["planimetria"]["pontos"]:
            if p["nome"] == "S1":
                p["estado"] = "fixo"
        sem = {"id": "r3", "nome": "Bloco 3", "pontos": [], "estacoes": []}
        pags, avisos = M.vertices([r2, r1, sem], {"redes": ["r2", "r1", "r3"]}, None)
        self.assertEqual(sum(1 for p in pags if p["nome"] == "S1"), 1)
        self.assertEqual(next(p for p in pags if p["nome"] == "S1")["rede_id"], "r1")
        self.assertEqual(sum(1 for p in pags if p["nome"] == "S2"), 1)
        self.assertTrue(any("Bloco 3" in a for a in avisos))
        # só as redes escolhidas
        pags, _ = M.vertices([r1, r2], {"redes": ["r2"]}, None)
        self.assertEqual({p["rede_id"] for p in pags}, {"r2"})


class MonoImagens(unittest.TestCase):
    def test_reduzir_foto(self):
        from osgeo import gdal
        import redes_monografias as M
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            o = _jpeg(t / "a.jpg", 3000, 2000)
            self.assertTrue(M.reduzir_foto(str(o), t / "r.jpg"))
            g = gdal.Open(str(t / "r.jpg"))
            self.assertEqual((g.RasterXSize, g.RasterYSize), (1600, 1067))
            g = None
            o = _jpeg(t / "b.jpg", 3000, 2000, orientacao=6)
            self.assertEqual(gdal.Open(str(o)).GetMetadataItem("EXIF_Orientation"), "6")
            self.assertTrue(M.reduzir_foto(str(o), t / "r6.jpg"))
            g = gdal.Open(str(t / "r6.jpg"))
            self.assertEqual((g.RasterXSize, g.RasterYSize), (1067, 1600))      # rodada para ficar direita
            g = None
            pequena = _jpeg(t / "c.jpg", 800, 600)
            self.assertTrue(M.reduzir_foto(str(pequena), t / "rc.jpg"))
            self.assertEqual(gdal.Open(str(t / "rc.jpg")).RasterXSize, 800)      # não aumenta
            (t / "x.jpg").write_text("não é imagem")
            self.assertFalse(M.reduzir_foto(str(t / "x.jpg"), t / "rx.jpg"))
            self.assertFalse(M.reduzir_foto(str(t / "falta.jpg"), t / "rf.jpg"))

    def test_ortofoto(self):
        from osgeo import gdal
        import redes_monografias as M
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            mosaico = _jpeg(t / "m.jpg", 256, 256).read_bytes()
            pedidos = []

            def buscar(url):
                pedidos.append(url)
                return mosaico
            arq, marca = M.ortofoto(-52582.09, 219113.20, 3763, t / "cache", buscar=buscar)
            self.assertTrue(arq and Path(arq).is_file())
            self.assertTrue(all("World_Imagery" in u for u in pedidos))
            self.assertAlmostEqual(marca[0], 0.5, delta=0.02)
            self.assertAlmostEqual(marca[1], 0.5, delta=0.02)
            g = gdal.Open(str(arq))
            self.assertEqual(g.RasterXSize, g.RasterYSize)                      # quadrada
            g = None
            arq2, marca2 = M.ortofoto(-52582.09, 219113.20, 3763, t / "cache", buscar=buscar, aspeto=2.5)
            g = gdal.Open(str(arq2))
            self.assertAlmostEqual(g.RasterXSize / g.RasterYSize, 2.5, delta=0.02)   # retângulo do quadro
            g = None
            self.assertAlmostEqual(marca2[0], 0.5, delta=0.02)
            self.assertAlmostEqual(marca2[1], 0.5, delta=0.02)
            n = len(pedidos)
            M.ortofoto(-52582.09, 219113.20, 3763, t / "cache", buscar=buscar)
            self.assertEqual(len(pedidos), n)                                    # tudo da cache

            def falha(url):
                raise OSError("sem rede")
            self.assertEqual(M.ortofoto(-50000.0, 210000.0, 3763, t / "cache2", buscar=falha), (None, None))
            self.assertEqual(M.ortofoto(-50000.0, 210000.0, None, t / "cache3", buscar=buscar), (None, None))


class MonoHtml(unittest.TestCase):
    def _paginas(self):
        base = {"rede_id": "r1", "rede_nome": "Bloco 1", "fotos": []}
        return [dict(base, nome="A01", controle=True, e=-52582.0944, n=219113.1996, h=36.331, se=0.0059, sn=0.0058,
                     sh=0.0132, pk="0+000"),
                dict(base, nome="Z03", controle=False, e=-52375.9287, n=219332.7994, h=None, se=0.0045, sn=0.0065,
                     sh=None, pk="0+225")]

    def test_html(self):
        import redes_monografias as M
        cfg = {"titulo": "Relatório <A28>", "sistema": "PT-TM06 – ETRS89", "nota": M.NOTA, "logos": ["file:///l1.png"]}
        imgs = {"A01": {"orto": "file:///o.jpg", "marca": (0.5, 0.5), "fotos": ["file:///f1.jpg", "file:///f2.jpg"],
                        "esquema": "<svg id='esq'></svg>"}}
        h = M.html(self._paginas(), cfg, imgs)
        self.assertEqual(h.count("class='mono'"), 2)
        self.assertIn("A01 (Controle)", h)
        self.assertNotIn("Z03 (Controle)", h)
        self.assertIn("PK 0+225", h)
        self.assertIn("M: -52582.0944 m", h)
        self.assertIn("σh: 0.0132 m", h)
        self.assertIn("h: — ", h)                        # sem cota
        self.assertIn("PT-TM06 – ETRS89", h)
        self.assertIn("Relatório &lt;A28&gt;", h)
        self.assertIn("1 / 2", h)
        self.assertIn("2 / 2", h)
        self.assertIn("sem fotografia", h)              # o Z03 não tem
        self.assertIn("sem ortofoto", h)
        self.assertIn("Bloco de Ajustamento – Bloco 1", h)
        self.assertIn("Mínimos Quadrados", h)
        self.assertIn("file:///f2.jpg", h)
        self.assertIn("file:///l1.png", h)
        self.assertIn("<svg id='esq'>", h)
        self.assertIn("left:50.0%;top:50.0%", h)              # marca em HTML, sem deformar

    def test_esquema_destaque(self):
        import redes_relatorio
        rede = _rede_ajustada()
        sem = redes_relatorio._esquema(rede, rede["ajuste"])
        com = redes_relatorio._esquema(rede, rede["ajuste"], destaque="S2")
        self.assertNotIn("class='destaque'", sem)
        self.assertEqual(com.count("class='destaque'"), 1)


class MonoServidor(unittest.TestCase):
    def setUp(self):
        import redes_monografias as M
        import voos_relatorio
        self._buscar, self._pdf = M._buscar_url, voos_relatorio.html_para_pdf
        mosaico = _jpeg(Path(tempfile.mkdtemp()) / "m.jpg", 256, 256).read_bytes()
        M._buscar_url = lambda url: mosaico

        def pdf_falso(arq_html, arq_pdf):
            Path(arq_pdf).write_bytes(b"%PDF-1.4 falso " + Path(arq_html).read_bytes()[:50])
            return ""
        voos_relatorio.html_para_pdf = pdf_falso

    def tearDown(self):
        import redes_monografias as M
        import voos_relatorio
        M._buscar_url, voos_relatorio.html_para_pdf = self._buscar, self._pdf

    def _projeto(self, nome, ajustar=True):
        import redes
        import test_redes as T
        pid = AMB.projeto(nome, epsg=3763)
        rede = T._rede_ensaio()
        for p in rede["pontos"]:              # perto de Viana do Castelo, para a ortofoto
            p["e"] -= 53000
            p["n"] += 218000
        cod, r = redes.tratar_post("/api/redes/rede", {"projeto": pid, "rede": rede})
        self.assertEqual(cod, 200, r)
        if ajustar:
            cod, r2 = redes.tratar_post("/api/redes/ajustar", {"projeto": pid, "id": r["rede"]["id"]})
            self.assertEqual(cod, 200, r2)
        return pid, r["rede"]["id"]

    def test_estado_e_config(self):
        import json
        import projeto_dados
        import redes
        pid, rid = self._projeto("ensaio_mono_estado")
        cod, r = redes.tratar_get("/api/redes/monografias", {"projeto": pid})
        self.assertEqual(cod, 200, r)
        self.assertTrue(r["config"]["titulo"].startswith("Relatório de Vértices Topográficos"))
        self.assertEqual(r["config"]["sistema"], "PT-TM06 – ETRS89")
        self.assertIn("Mínimos Quadrados", r["config"]["nota"])
        self.assertIn("S1", [v["nome"] for v in r["vertices"]])
        self.assertEqual(r["eixos"], [])
        cfg = dict(r["config"], titulo="Caderno A28", tirar=["P1"], pk_mao={"S1": "0+100"})
        cod, r = redes.tratar_post("/api/redes/monografias_config", {"projeto": pid, "config": cfg})
        self.assertEqual(cod, 200, r)
        d = json.loads((projeto_dados.pasta(pid) / "redes" / "redes.json").read_text("utf-8"))
        self.assertEqual(d["monografias"]["titulo"], "Caderno A28")
        self.assertEqual(len(d["redes"]), 1)                       # as redes ficam
        cod, r = redes.tratar_get("/api/redes/monografias", {"projeto": pid})
        self.assertNotIn("P1", [v["nome"] for v in r["vertices"]])
        self.assertEqual(next(v for v in r["vertices"] if v["nome"] == "S1")["pk"], "0+100")
        cod, r = redes.tratar_post("/api/redes/monografias_config", {"projeto": pid, "config": dict(cfg, logos=["a", "b", "c", "d"])})
        self.assertEqual(cod, 400)
        cod, r = redes.tratar_post("/api/redes/monografias_config", {"projeto": pid, "config": dict(cfg, titulo=5)})
        self.assertEqual(cod, 400)

    def test_logo_pasta_e_gerar(self):
        import projeto_dados
        import redes
        pid, rid = self._projeto("ensaio_mono_gerar")
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            logo = _jpeg(t / "logo.jpg", 300, 100)
            antes = logo.read_bytes()
            cod, r = redes.tratar_post("/api/redes/monografias_logo", {"projeto": pid, "caminho": str(logo)})
            self.assertEqual(cod, 200, r)
            self.assertEqual(logo.read_bytes(), antes)                 # o original fica intacto
            copia = Path(r["config"]["logos"][0])
            self.assertTrue(copia.is_file())
            self.assertIn("monografias", str(copia))
            fotos = t / "fotos"
            fotos.mkdir()
            _jpeg(fotos / "S1.jpg", 3000, 2000)
            _jpeg(fotos / "S1-2.JPG", 2000, 3000)
            cod, r = redes.tratar_post("/api/redes/monografias_pasta", {"projeto": pid, "caminho": str(fotos)})
            self.assertEqual(cod, 200, r)
            cod, r = redes.tratar_get("/api/redes/monografias", {"projeto": pid})
            self.assertEqual(next(v for v in r["vertices"] if v["nome"] == "S1")["fotos"], 2)
            cod, r = redes.tratar_post("/api/redes/monografias_gerar", {"projeto": pid, "abrir": False})
            self.assertEqual(cod, 200, r)
            self.assertTrue(r["ficheiro"].endswith(".pdf"))
            self.assertTrue(Path(r["ficheiro"]).is_file())
            self.assertEqual(r["paginas"], len([v for v in redes.tratar_get("/api/redes/monografias", {"projeto": pid})[1]["vertices"]]))
            mono = projeto_dados.pasta(pid) / "redes" / "monografias"
            self.assertEqual(len(list((mono / "fotos").glob("*.jpg"))), 2)
            html = next(mono.glob("*.html")).read_text("utf-8")
            self.assertIn("S1", html)
            self.assertIn("class='destaque'", html)
            self.assertTrue(any("fotografia" in a for a in r["avisos"]))          # os outros vértices não têm
            self.assertEqual(sorted(p.name for p in fotos.iterdir()), ["S1-2.JPG", "S1.jpg"])   # pasta do cliente intacta

    def test_sem_ajuste(self):
        import redes
        pid, rid = self._projeto("ensaio_mono_sem", ajustar=False)
        cod, r = redes.tratar_post("/api/redes/monografias_gerar", {"projeto": pid, "abrir": False})
        self.assertEqual(cod, 400)
        self.assertEqual(r["erro"], "Não há vértices: ajuste uma rede primeiro.")
        cod, r = redes.tratar_get("/api/redes/monografias", {"projeto": "nao_existe"})
        self.assertEqual(cod, 404)


if __name__ == "__main__":
    unittest.main()
