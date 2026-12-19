"""test_voos.py — Planeador de Voos: o motor do plano sem projeto (voo_plano.py) e o plano de cada voo (voos.py),
numa cópia do programa (ambiente.py). Correr: python testes/correr.py"""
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


# um corredor de 600 m em PT-TM06, perto de Braga
PLANO_CORREDOR = {"tipo": "corredor", "geometria": [[-24000.0, 209000.0], [-23400.0, 209000.0]],
                  "parametros": {"drone": "mini4pro", "gsd_cm": 2.0, "largura": 60}}


class PlanoSemProjeto(unittest.TestCase):
    """voo_plano.py: calcular, sugerir pontos de apoio e exportar sem um projeto do Vértice."""

    def test_calcular_com(self):
        import voo_plano as VP
        r = VP.calcular_com(PLANO_CORREDOR, VP.Terreno.vazio())
        self.assertTrue(r["ok"], r.get("avisos"))
        self.assertGreater(r["fotos"], 0)
        self.assertGreaterEqual(len(r["missoes"]), 1)
        self.assertEqual(r["terreno"], "")
        self.assertEqual(VP.calcular_com(PLANO_CORREDOR, None)["fotos"], r["fotos"])     # None = sem relevo

    def test_sugerir_gcps_com(self):
        import voo_plano as VP
        g = VP.sugerir_gcps_com(PLANO_CORREDOR, None)
        self.assertTrue(any(p["papel"] == "apoio" for p in g))
        self.assertTrue(all(p["z"] is None for p in g))

    def test_exportar_ficheiros(self):
        import voo_plano as VP
        plano = {**PLANO_CORREDOR, "gcps": [{"nome": "PA1", "x": -23900.0, "y": 209010.0, "z": None, "papel": "apoio"}]}
        r = VP.calcular_com(plano, None)
        with tempfile.TemporaryDirectory() as tmp:
            nomes = VP.exportar_ficheiros(plano, r, 3763, Path(tmp), "01.01_X - Voo")
            self.assertIn("01.01_X - Voo - plano.kml", nomes)
            self.assertIn("01.01_X - Voo - plano.dxf", nomes)
            self.assertIn("01.01_X - Voo - pontos de apoio.csv", nomes)
            self.assertTrue(any(n.endswith(".kmz") for n in nomes), nomes)
            for n in nomes:
                self.assertTrue((Path(tmp) / n).is_file(), n)

    def test_fotogrametria_igual(self):
        """O Planear da Fotogrametria continua a exportar com os nomes de sempre."""
        import voo_plano as VP
        pid = AMB.projeto("ensaio_plano", epsg=3763)
        cod, r = VP.gravar({"projeto": pid, "plano": {**PLANO_CORREDOR, "nome": "Linha A"}})
        self.assertEqual(cod, 200)
        cod, e = VP.exportar(pid, r["plano"]["id"])
        self.assertEqual(cod, 200, e)
        self.assertEqual(sorted(e["ficheiros"]), ["linha_a.dxf", "linha_a.kml", "linha_a.kmz"])
        self.assertEqual(e["missoes"], 1)


AREA_600x300 = {"tipo": "area", "geometria": [[-24000.0, 209000.0], [-23400.0, 209000.0], [-23400.0, 209300.0], [-24000.0, 209300.0]],
                "parametros": {"drone": "mini4pro", "gsd_cm": 2.0, "direcao": 0}}
EIXO_2KM = {"tipo": "corredor", "geometria": [[-24000.0, 209000.0], [-23000.0, 209000.0], [-22000.0, 209300.0]],
            "parametros": {"drone": "mini4pro", "gsd_cm": 2.0, "largura": 60}}


class PartirMotor(unittest.TestCase):
    """voo_plano.partir_com: partir um voo pelo tempo (por minutos ou por número de partes)."""

    def area(self, anel):
        import voo_plano as VP
        return VP._poligono(anel).GetArea()

    def test_area_minutos(self):
        import voo_plano as VP
        total = VP.tempo_sem_ida(AREA_600x300) / 60
        r = VP.partir_com(AREA_600x300, "minutos", total / 2)
        self.assertTrue(r["ok"], r["avisos"])
        self.assertIn(len(r["partes"]), (2, 3))
        for p in r["partes"]:
            self.assertEqual(p["tipo"], "area")
            self.assertLessEqual(p["minutos"], total / 2 * 1.15)
        soma = sum(self.area(p["geometria"]) for p in r["partes"])
        self.assertAlmostEqual(soma, 600 * 300, delta=600 * 300 * 0.01)

    def test_area_numero(self):
        import voo_plano as VP
        r = VP.partir_com(AREA_600x300, "numero", 3)
        self.assertTrue(r["ok"], r["avisos"])
        self.assertEqual(len(r["partes"]), 3)
        m = [p["minutos"] for p in r["partes"]]
        uma = VP.tempo_sem_ida(AREA_600x300) / 60 / max(1, sum(p["linhas_n"] for p in r["partes"]))
        self.assertLess(max(m) - min(m), 2.5 * uma + 0.2)

    def test_corredor(self):
        import voo_plano as VP
        r = VP.partir_com(EIXO_2KM, "numero", 2)
        self.assertTrue(r["ok"], r["avisos"])
        a, b = r["partes"]
        self.assertEqual(a["tipo"], "corredor")
        self.assertEqual([round(c, 3) for c in a["geometria"][0]], EIXO_2KM["geometria"][0])
        self.assertEqual([round(c, 3) for c in b["geometria"][-1]], EIXO_2KM["geometria"][-1])
        self.assertEqual([round(c, 3) for c in a["geometria"][-1]], [round(c, 3) for c in b["geometria"][0]])
        r = VP.partir_com(EIXO_2KM, "minutos", VP.tempo_sem_ida(EIXO_2KM) / 60 / 3)
        self.assertTrue(r["ok"], r["avisos"])
        self.assertGreaterEqual(len(r["partes"]), 3)

    def test_linha_grande(self):
        import voo_plano as VP
        r = VP.partir_com(AREA_600x300, "minutos", 0.1)
        self.assertTrue(r["ok"], r["avisos"])
        self.assertEqual(len(r["partes"]), sum(p["linhas_n"] for p in r["partes"]))
        self.assertTrue(any("passa" in a for a in r["avisos"]))

    def test_area_em_u(self):
        """Uma área em U cortada pelas duas pernas: a parte de cima fica só com o pedaço maior, com aviso."""
        import voo_plano as VP
        x0, y0 = -24000.0, 209000.0
        u = {"tipo": "area", "parametros": {"drone": "mini4pro", "gsd_cm": 2.0, "direcao": 0},
             "geometria": [[x0, y0], [x0 + 600, y0], [x0 + 600, y0 + 400], [x0 + 400, y0 + 400], [x0 + 400, y0 + 150],
                           [x0 + 180, y0 + 150], [x0 + 180, y0 + 400], [x0, y0 + 400]]}
        r = VP.partir_com(u, "numero", 2)
        self.assertTrue(r["ok"], r["avisos"])
        self.assertTrue(any("mais de um pedaço" in a for a in r["avisos"]), r["avisos"])
        for p in r["partes"]:
            self.assertGreaterEqual(len(p["geometria"]), 3)
            self.assertGreater(self.area(p["geometria"]), 0)

    def test_numero_demais(self):
        import voo_plano as VP
        r = VP.partir_com(AREA_600x300, "numero", 99)
        self.assertFalse(r["ok"])
        self.assertTrue(r["avisos"])


class VoosCaminhos(unittest.TestCase):
    """voos.py: caminhos com mais de 260 caracteres (o Windows sem a opção dos caminhos longos)."""

    def test_prefixo(self):
        import voos
        longo = Path("C:/" + "a" * 250 + "/x.csv")
        self.assertTrue(str(voos.caminho_longo_voos(longo)).startswith("\\\\?\\C:\\"))
        curto = Path("C:/pasta/x.csv")
        self.assertEqual(voos.caminho_longo_voos(curto), curto)
        rede = voos.caminho_longo_voos(Path("\\\\nas\\partilha\\" + "b" * 250 + "\\x.csv"))
        self.assertTrue(str(rede).startswith("\\\\?\\UNC\\nas\\partilha\\"), rede)
        ja = Path("\\\\?\\C:\\" + "c" * 250)
        self.assertEqual(voos.caminho_longo_voos(ja), ja)

    def test_escrever_longo(self):
        import voos
        with tempfile.TemporaryDirectory() as tmp:
            pasta = Path(tmp) / ("p" * 120) / ("q" * 120)
            voos.caminho_longo_voos(pasta).mkdir(parents=True)
            arq = pasta / ("r" * 40 + " - coordenadas.csv")
            self.assertGreater(len(str(arq)), 270)
            voos._escrever(arq, "a;b\n")
            self.assertEqual(voos.caminho_longo_voos(arq).read_text("utf-8"), "a;b\n")
            voos._apagar_gerados(pasta, [arq.name])
            self.assertFalse(voos.caminho_longo_voos(arq).exists())


EIXO_BRAGA = [[-8.4300, 41.5500], [-8.4250, 41.5520], [-8.4200, 41.5530]]


def projeto_v1(pasta_mae, eixo=EIXO_BRAGA):
    """Projeto de voos como os de hoje (versão 1): um bloco com um voo de corredor."""
    import voos
    cod, r = voos.criar_projeto({"nome": "Ensaio voos", "codigo": "TST", "pasta_mae": str(pasta_mae)})
    assert cod == 200, r
    p = r["projeto"]
    p["blocos"] = [{"id": "b1", "numero": 1, "nome": "Braga", "pedidos": [],
                    "voos": [{"id": "v1", "numero": 1, "distrito": "Braga", "concelho": "Braga", "descricao": "Ensaio",
                              "estado": "planeado", "notas": "", "linha": eixo}]}]
    return Path(r["pasta"]), p


class VoosPlano(unittest.TestCase):
    """voos.py: o plano de cada voo (dados v2, sistema automático ou do projeto ligado, calcular, exportar)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.mae = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_v1_igual(self):
        import voos
        pasta, p = projeto_v1(self.mae)
        n = voos.normalizar(p)
        self.assertEqual(n["versao"], 2)
        self.assertIsNone(n["ligacao"]); self.assertIsNone(n["sistema"])
        self.assertIsNone(n["blocos"][0]["voos"][0]["plano"])
        cod, r = voos.gravar_projeto({"pasta": str(pasta), "projeto": p})
        self.assertEqual(cod, 200, r)
        ficheiros = sorted(str(f.relative_to(pasta)).replace("\\", "/") for f in pasta.rglob("*") if f.is_file() and "_copias" not in f.parts)
        nv = "01.01_TST - Braga - Braga - Ensaio"
        self.assertEqual(ficheiros, sorted(["Autorizações por concelho.csv", "vertice_voos.json",
                                            "01 - Braga/01 - Braga - autorizações.csv", "01 - Braga/01 - Braga - conjunto.kml",
                                            f"01 - Braga/{nv}/{nv}.kml", f"01 - Braga/{nv}/{nv} - coordenadas.csv"]))

    def test_epsg_auto(self):
        import voos
        self.assertEqual(voos.epsg_auto_voos(-8.42, 41.55), 3763)       # Braga
        self.assertEqual(voos.epsg_auto_voos(-16.91, 32.65), 32628)     # Funchal
        self.assertEqual(voos.epsg_auto_voos(-25.67, 37.74), 32626)     # Ponta Delgada
        self.assertEqual(voos.epsg_auto_voos(-3.70, 40.42), 32630)      # Madrid
        self.assertEqual(voos.epsg_auto_voos(-46.63, -23.55), 32723)    # São Paulo

    def test_calcular_voo(self):
        import voos
        _, p = projeto_v1(self.mae)
        cod, r = voos.tratar_post("/api/voos/plano/calcular", {"projeto": p, "voo": "v1"})
        self.assertEqual(cod, 200, r)
        self.assertTrue(r["ok"], r.get("avisos"))
        self.assertEqual(r["epsg"], 3763)
        self.assertGreater(len(r["linhas_ll"]), 0)
        self.assertEqual(len(r["fotos_ll"]), r["fotos"])
        f = r["fotos_ll"][0]
        self.assertLess(min(voos.distancia_m(f, q) for q in EIXO_BRAGA + [[-8.4275, 41.5510]]), 400)
        self.assertEqual(len(r["faixa_ll"]) >= 4, True)
        cod, g = voos.tratar_post("/api/voos/plano/gcps", {"projeto": p, "voo": "v1"})
        self.assertEqual(cod, 200, g)
        self.assertTrue(all(-9 < q["lon"] < -8 and 41 < q["lat"] < 42 for q in g["gcps"]))

    def test_ligado_inexistente(self):
        import voos
        _, p = projeto_v1(self.mae)
        p["ligacao"] = {"projeto": "nao_existe"}
        cod, r = voos.tratar_post("/api/voos/plano/calcular", {"projeto": p, "voo": "v1"})
        self.assertEqual(cod, 200, r)
        self.assertTrue(r["ok"])
        self.assertTrue(any("não foi encontrado" in a for a in r["avisos"]), r["avisos"])

    def test_ligado_usa_sistema_do_projeto(self):
        import voos
        pid = AMB.projeto("ensaio_ligado_utm", epsg=32629)
        _, p = projeto_v1(self.mae)
        p["ligacao"] = {"projeto": pid}
        cod, r = voos.tratar_post("/api/voos/plano/calcular", {"projeto": p, "voo": "v1"})
        self.assertEqual(r["epsg"], 32629)

    def test_exportar_e_renomear(self):
        import voos
        pasta, p = projeto_v1(self.mae)
        p["blocos"][0]["voos"][0]["plano"] = {"parametros": {"drone": "mini4pro", "gsd_cm": 2.0}, "descolagem": None,
                                              "gcps": [{"nome": "PA1", "lon": -8.428, "lat": 41.5505, "z": None, "papel": "apoio"}]}
        cod, r = voos.gravar_projeto({"pasta": str(pasta), "projeto": p})
        self.assertEqual(cod, 200, r)
        self.assertEqual(r["projeto"]["blocos"][0]["voos"][0]["plano"]["parametros"]["gsd_cm"], 2.0)
        cod, e = voos.tratar_post("/api/voos/plano/exportar", {"pasta": str(pasta), "voo": "v1"})
        self.assertEqual(cod, 200, e)
        nv = "01.01_TST - Braga - Braga - Ensaio"
        pv = pasta / "01 - Braga" / nv
        for n in (f"{nv} - plano.kml", f"{nv} - plano.dxf", f"{nv} - pontos de apoio.csv", f"{nv}.kmz"):
            self.assertTrue((pv / n).is_file(), n)
        p2 = r["projeto"]
        p2["blocos"][0]["voos"][0]["descricao"] = "Outro"
        cod, r = voos.gravar_projeto({"pasta": str(pasta), "projeto": p2})
        self.assertEqual(cod, 200, r)
        nv2 = "01.01_TST - Braga - Braga - Outro"
        pv2 = pasta / "01 - Braga" / nv2
        self.assertTrue((pv2 / f"{nv2} - plano.kml").is_file())
        self.assertTrue((pv2 / f"{nv2}.kmz").is_file())
        self.assertFalse(any(f.name.startswith(nv + " ") or f.name.startswith(nv + ".") for f in pv2.iterdir()))
        # apagar o voo: os ficheiros do plano também são gerados, por isso a pasta vai-se
        p3 = r["projeto"]
        p3["blocos"][0]["voos"] = []
        cod, r = voos.gravar_projeto({"pasta": str(pasta), "projeto": p3})
        self.assertEqual(cod, 200, r)
        self.assertFalse(pv2.exists(), list(pv2.iterdir()) if pv2.exists() else None)


def quadrado(lon0, lat0, lado_m):
    """Quadrado (anel sem repetir o 1.º) com o canto em lon0, lat0."""
    import math
    dl = lado_m / (111320 * math.cos(math.radians(lat0)))
    df = lado_m / 110950
    return [[lon0, lat0], [lon0 + dl, lat0], [lon0 + dl, lat0 + df], [lon0, lat0 + df]]


def projeto_area(pasta_mae, anel, corredor=True):
    import voos
    _, p = projeto_v1(pasta_mae)
    area = {"id": "a1", "numero": 2, "distrito": "Braga", "concelho": "Braga", "descricao": "Área", "estado": "planeado",
            "notas": "", "tipo": "area", "linha": anel}
    p["blocos"][0]["voos"] = (p["blocos"][0]["voos"] if corredor else []) + [area]
    return p


class VoosArea(unittest.TestCase):
    """voos.py: voos em área (localizar, KML, autorizações, plano)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.mae = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_normalizar(self):
        import voos
        anel = quadrado(-8.43, 41.55, 200)
        p = voos.normalizar(projeto_area(self.mae, anel + [anel[0]]))
        a = p["blocos"][0]["voos"][1]
        self.assertEqual(a["tipo"], "area")
        self.assertEqual(len(a["linha"]), 4)                     # sem repetir o 1.º
        self.assertEqual(p["blocos"][0]["voos"][0]["tipo"], "corredor")

    def test_localizar_area(self):
        import voos
        loc = voos.localizar(quadrado(-8.43, 41.55, 200), 50, tipo="area")
        self.assertEqual(loc["tipo"], "area")
        self.assertTrue(35000 < loc["area_m2"] < 45000, loc["area_m2"])
        self.assertAlmostEqual(loc["perimetro_m"], 800, delta=40)
        self.assertEqual(len(loc["tm06"]), 4)

    def test_degenerada(self):
        import voos
        linha = [[-8.43, 41.55], [-8.42, 41.55], [-8.41, 41.55]]
        loc = voos.localizar(linha, 50, tipo="area")
        self.assertEqual(loc["area_m2"], 0)
        p = projeto_area(self.mae, linha, corredor=False)
        cod, r = voos.tratar_post("/api/voos/plano/calcular", {"projeto": p, "voo": "a1"})
        self.assertEqual(cod, 200, r)
        self.assertFalse(r["ok"])
        self.assertTrue(r["avisos"])

    def test_kml_area(self):
        import voos
        anel = quadrado(-8.43, 41.55, 200)
        k = voos.kml_voo("A", anel, tipo="area")
        self.assertIn("<Polygon>", k)
        coords = k.split("<coordinates>")[1].split("</coordinates>")[0].split()
        self.assertEqual(coords[0], coords[-1])
        self.assertEqual(len(coords), 5)

    def test_autorizacoes(self):
        import voos
        pasta, p0 = projeto_v1(self.mae)
        cod, r = voos.gravar_projeto({"pasta": str(pasta), "projeto": p0})
        sem = (pasta / "01 - Braga" / "01 - Braga - autorizações.csv").read_text("utf-8-sig")
        self.assertNotIn("Área no concelho", sem)
        p = voos.ler_projeto(pasta)[1]["projeto"]
        p["blocos"][0]["voos"].append({"id": "a1", "numero": 2, "distrito": "Braga", "concelho": "Braga", "descricao": "Área",
                                       "estado": "planeado", "notas": "", "tipo": "area", "linha": quadrado(-8.43, 41.55, 200)})
        cod, r = voos.gravar_projeto({"pasta": str(pasta), "projeto": p})
        self.assertEqual(cod, 200, r)
        com = (pasta / "01 - Braga" / "01 - Braga - autorizações.csv").read_text("utf-8-sig")
        self.assertIn("Área no concelho (ha)", com.splitlines()[0])
        nv = "01.02_TST - Braga - Braga - Área"
        self.assertIn("<Polygon>", (pasta / "01 - Braga" / nv / f"{nv}.kml").read_text("utf-8"))

    def test_plano_area(self):
        import voos
        import math
        lon0, lat0 = -8.43, 41.55
        dl, df = 300 / (111320 * math.cos(math.radians(lat0))), 200 / 110950
        anel = [[lon0, lat0], [lon0 + dl, lat0], [lon0 + dl, lat0 + df], [lon0, lat0 + df]]
        p = projeto_area(self.mae, anel, corredor=False)
        cod, r = voos.tratar_post("/api/voos/plano/calcular", {"projeto": p, "voo": "a1"})
        self.assertTrue(r["ok"], r.get("avisos"))
        self.assertAlmostEqual(r["area_ha"], 6, delta=0.3)
        self.assertGreater(len(r["linhas"]), 1)
        self.assertGreaterEqual(len(r["faixa_ll"]), 4)

    def test_relatorio(self):
        import voos
        import voos_relatorio
        anel = quadrado(-8.43, 41.55, 200)
        p = voos.normalizar(projeto_area(self.mae, anel))
        b = p["blocos"][0]
        b["pedidos"] = [{"id": "p1", "nome": "Dentro", "origem": "", "tipo": "ponto", "coords": [[-8.429, 41.551]]},
                        {"id": "p2", "nome": "Longe", "origem": "", "tipo": "ponto", "coords": [[-8.30, 41.60]]}]
        html = voos_relatorio.html_relatorio(p, b, None)
        self.assertIn("Perímetro", html)
        self.assertIn(" ha", html)
        self.assertIn("1 de 2", html)                            # o pedido dentro da área está coberto
        folha_area = html.split("Área</h2>")[1]                 # a folha do voo em área não tem Início/Fim
        self.assertNotIn("<dt>Início", folha_area)
        self.assertIn("<dt>Início", html.split("Área</h2>")[0])

    def test_dois_concelhos(self):
        import shutil
        import voos
        caop = ambiente.REPO / "app" / "voos_dados" / "caop.gpkg"
        if not caop.is_file():
            self.skipTest("sem a CAOP (voos_preparar.py)")
        (AMB.app / "voos_dados").mkdir(exist_ok=True)
        shutil.copy2(caop, AMB.app / "voos_dados" / "caop.gpkg")
        try:
            from osgeo import ogr
            fonte = ogr.Open(str(caop))
            cam = fonte.GetLayerByName("municipios")
            cam.SetAttributeFilter("nome = 'Braga'")
            feicao = next(iter(cam))
            g = feicao.GetGeometryRef().Clone()
            while g.GetGeometryCount():
                g = g.GetGeometryRef(0)
            lon, lat = g.GetPoint_2D(0)                         # um vértice do limite de Braga
            loc = voos.localizar(quadrado(lon - 0.003, lat - 0.002, 500), 10, tipo="area")
            self.assertGreaterEqual(len(loc["concelhos"]), 2, loc["concelhos"])
            self.assertTrue(all(c["area_m2"] > 0 for c in loc["concelhos"]))
            self.assertAlmostEqual(sum(c["area_m2"] for c in loc["concelhos"]), loc["area_m2"], delta=loc["area_m2"] * 0.02)
        finally:
            (AMB.app / "voos_dados" / "caop.gpkg").unlink(missing_ok=True)


class VoosPartes(unittest.TestCase):
    """voos.py: partir um voo (rota), as partes nos dados e nas subpastas, e o plano de uma parte."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.mae = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def com_partes(self):
        import voos
        p = projeto_area(self.mae, quadrado(-8.43, 41.55, 400))
        pasta = self.mae / "Ensaio voos"
        cod, r = voos.tratar_post("/api/voos/partir", {"projeto": p, "voo": "a1", "modo": "numero", "valor": 2})
        self.assertEqual(cod, 200, r)
        self.assertTrue(r["ok"], r["avisos"])
        area = p["blocos"][0]["voos"][1]
        area["partes"] = {"modo": "numero", "valor": 2, "assinatura": "x", "lista": [
            {"id": f"p{k}", "numero": k, "linha": q["linha"], "tipo": q["tipo"], "minutos": q["minutos"],
             "linhas_n": q["linhas_n"], "estado": "planeado"} for k, q in enumerate(r["partes"], 1)]}
        return pasta, p, r

    def test_rota(self):
        _, _, r = self.com_partes()
        self.assertEqual(len(r["partes"]), 2)
        lon, lat = r["partes"][0]["linha"][0]
        self.assertTrue(-8.5 < lon < -8.4 and 41.5 < lat < 41.6, (lon, lat))

    def test_nome(self):
        import voos
        _, p, _ = self.com_partes()
        b = p["blocos"][0]
        self.assertEqual(voos.nome_parte_voos(p, b, b["voos"][1], {"numero": 1}), "01.02.01_TST - Braga - Braga - Área - Parte 01")

    def test_pastas(self):
        import voos
        pasta, p, _ = self.com_partes()
        import copy
        sem = copy.deepcopy(p)
        del sem["blocos"][0]["voos"][1]["partes"]
        self.assertNotIn("partes", voos.normalizar(sem)["blocos"][0]["voos"][1])               # sem partes, o JSON fica como hoje
        cod, r = voos.gravar_projeto({"pasta": str(pasta), "projeto": p})
        self.assertEqual(cod, 200, r)
        nv = "01.02_TST - Braga - Braga - Área"
        for k in (1, 2):
            n = f"01.02.0{k}_TST - Braga - Braga - Área - Parte 0{k}"
            self.assertTrue((pasta / "01 - Braga" / nv / n / f"{n}.kml").is_file())
            self.assertTrue((pasta / "01 - Braga" / nv / n / f"{n} - coordenadas.csv").is_file())
        aut = (pasta / "01 - Braga" / "01 - Braga - autorizações.csv").read_text("utf-8-sig")
        self.assertNotIn("Parte", aut)
        # exportar o plano de uma parte: vai para a subpasta
        cod, e = voos.tratar_post("/api/voos/plano/exportar", {"pasta": str(pasta), "voo": "p1"})
        self.assertEqual(cod, 200, e)
        self.assertIn("Parte 01", e["pasta"])
        self.assertTrue(any(f.endswith(" - plano.kml") for f in e["ficheiros"]))
        # mudar o número do voo: as subpastas acompanham
        p = voos.ler_projeto(pasta)[1]["projeto"]
        self.assertEqual(len(p["blocos"][0]["voos"][1]["partes"]["lista"]), 2)
        p["blocos"][0]["voos"][1]["numero"] = 5
        cod, r = voos.gravar_projeto({"pasta": str(pasta), "projeto": p})
        self.assertEqual(cod, 200, r)
        nv5 = "01.05_TST - Braga - Braga - Área"
        subs = sorted(d.name for d in (pasta / "01 - Braga" / nv5).iterdir() if d.is_dir())
        self.assertEqual(subs, ["01.05.01_TST - Braga - Braga - Área - Parte 01", "01.05.02_TST - Braga - Braga - Área - Parte 02"])
        self.assertTrue(any(f.name.endswith(" - plano.kml") for f in (pasta / "01 - Braga" / nv5 / subs[0]).iterdir()))
        # apagar o voo: vão-se as subpastas (só tinham ficheiros do Vértice)
        p = voos.ler_projeto(pasta)[1]["projeto"]
        p["blocos"][0]["voos"] = p["blocos"][0]["voos"][:1]
        cod, r = voos.gravar_projeto({"pasta": str(pasta), "projeto": p})
        self.assertEqual(cod, 200, r)
        self.assertFalse((pasta / "01 - Braga" / nv5).exists())

    def test_relatorio(self):
        import voos
        import voos_relatorio
        _, p, _ = self.com_partes()
        p = voos.normalizar(p)
        html = voos_relatorio.html_relatorio(p, p["blocos"][0], None)
        self.assertIn("Partes (2)", html)
        self.assertIn("01.02.02", html)
        b = p["blocos"][0]
        del b["voos"][1]["partes"]
        self.assertNotIn("Partes (", voos_relatorio.html_relatorio(p, b, None))

    def test_desfazer_partes(self):
        import voos
        pasta, p, _ = self.com_partes()
        voos.gravar_projeto({"pasta": str(pasta), "projeto": p})
        p = voos.ler_projeto(pasta)[1]["projeto"]
        del p["blocos"][0]["voos"][1]["partes"]
        cod, r = voos.gravar_projeto({"pasta": str(pasta), "projeto": p})
        self.assertEqual(cod, 200, r)
        nv = "01.02_TST - Braga - Braga - Área"
        self.assertEqual([d for d in (pasta / "01 - Braga" / nv).iterdir() if d.is_dir()], [])


KML_FORMAS = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<Placemark><name>Parcela</name><Polygon><outerBoundaryIs><LinearRing><coordinates>
-8.430,41.550 -8.426,41.550 -8.426,41.553 -8.430,41.553 -8.430,41.550</coordinates></LinearRing></outerBoundaryIs>
<innerBoundaryIs><LinearRing><coordinates>-8.429,41.551 -8.428,41.551 -8.428,41.552 -8.429,41.551</coordinates></LinearRing></innerBoundaryIs>
</Polygon></Placemark>
<Placemark><name>Estrada</name><LineString><coordinates>-8.43,41.55 -8.42,41.553</coordinates></LineString></Placemark>
<Placemark><name>Poste</name><Point><coordinates>-8.43,41.55</coordinates></Point></Placemark>
</Document></kml>"""


class VoosFormas(unittest.TestCase):
    """Voos a partir de um ficheiro (KML, DXF...) ou do CAD do projeto ligado: as linhas fechadas dão áreas."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(dir=AMB.tmp))

    def dxf(self):
        import ezdxf
        doc = ezdxf.new()
        msp = doc.modelspace()
        msp.add_lwpolyline([(-24000, 209000), (-23800, 209000), (-23800, 209150), (-24000, 209150)], close=True,
                           dxfattribs={"layer": "LIMITE"})
        msp.add_lwpolyline([(-24000, 208900), (-23500, 208950)], dxfattribs={"layer": "EIXO"})
        caminho = self.dir / "formas.dxf"
        doc.saveas(caminho)
        return caminho

    def test_kml(self):
        import voos
        caminho = self.dir / "formas.kml"
        caminho.write_text(KML_FORMAS, "utf-8")
        cod, r = voos.formas_de_ficheiro_voos(caminho, {})
        self.assertEqual(cod, 200, r)
        tipos = sorted((f["tipo"], f["nome"]) for f in r["formas"])
        self.assertEqual(tipos, [("area", "Parcela"), ("corredor", "Estrada")])    # o furo e o ponto ficam de fora
        area = next(f for f in r["formas"] if f["tipo"] == "area")
        self.assertEqual(len(area["linha"]), 4)                                     # sem o ponto de fecho
        # a importação de pedidos continua igual (pontos e linhas, sem chaves novas)
        cod, p = voos.importar_pedidos({"pasta": str(voos.criar_projeto({"nome": "F", "codigo": "F", "pasta_mae": str(self.dir)})[1]["pasta"]),
                                        "ficheiro": str(caminho)})
        self.assertEqual(cod, 200, p)
        self.assertTrue(all(set(f) == {"nome", "tipo", "coords", "pasta"} for f in p["feicoes"]))

    def test_dxf(self):
        import voos
        caminho = self.dxf()
        cod, r = voos.formas_de_ficheiro_voos(caminho, {"sistema": 3763})
        self.assertEqual(cod, 200, r)
        area = next(f for f in r["formas"] if f["tipo"] == "area")
        self.assertEqual(len(area["linha"]), 4)
        lon, lat = area["linha"][0]
        self.assertTrue(-8.5 < lon < -8.3 and 41.5 < lat < 41.6, (lon, lat))         # em Braga
        self.assertEqual(sum(f["tipo"] == "corredor" for f in r["formas"]), 1)
        cod, r = voos.formas_de_ficheiro_voos(caminho, {})
        self.assertEqual(cod, 409)
        self.assertIn("sistema do DXF", r["erro"])

    def test_cad(self):
        import json
        import voos
        cod, r = voos.formas_do_cad_voos({})
        self.assertEqual(cod, 409)
        pid = AMB.projeto("ensaio_voos_cad", epsg=3763)
        obra = {"desenho": {"camadas": [{"nome": "LIMITE", "cor": "#ff0000"}], "linhas": [
            {"id": "l1", "camada": "LIMITE", "fechada": True, "pts": [[-24000, 209000], [-23800, 209000], [-23800, 209150]]},
            {"id": "l2", "camada": "EIXO", "pts": [[-24000, 208900], [-23500, 208950]]}]}}
        (AMB.raiz / "projetos" / pid / "obra.json").write_text(json.dumps(obra), "utf-8")
        cod, r = voos.formas_do_cad_voos({"ligacao": {"projeto": pid}})
        self.assertEqual(cod, 200, r)
        self.assertEqual(sorted(f["tipo"] for f in r["formas"]), ["area", "corredor"])
        self.assertTrue(all(-9 < f["linha"][0][0] < -8 for f in r["formas"]))


def projeto_com_planos(pid):
    """Projeto do Vértice (PT-TM06) com dois planos da Fotogrametria: uma área e um corredor."""
    import voo_plano
    AMB.projeto(pid, epsg=3763)
    area = {"nome": "Pedreira", "tipo": "area", "geometria": [[-24000, 209000], [-23800, 209000], [-23800, 209150], [-24000, 209150]],
            "descolagem": [-23950, 208990], "parametros": {"drone": "mini4pro", "gsd_cm": 2.5, "cruzada": True},
            "gcps": [{"nome": "PA1", "x": -23990, "y": 209010, "z": 120.5, "papel": "apoio"},
                     {"nome": "PV1", "x": -23810, "y": 209140, "z": None, "papel": "verificacao"}]}
    corr = {"nome": "Estrada", "tipo": "corredor", "geometria": [[-24000, 208900], [-23500, 208950]], "parametros": {"largura": 60}}
    for p in (area, corr):
        cod, r = voo_plano.gravar({"projeto": pid, "plano": p})
        assert cod == 200, r
    return pid


class VoosImportarPlanos(unittest.TestCase):
    """Os planos do Fotogrametria › Planear passam para voos do Planeador (os originais ficam iguais)."""

    def test_rota(self):
        import voo_plano
        import voos
        pid = projeto_com_planos("ensaio_voos_planos")
        antes = {f.name: f.read_bytes() for f in voo_plano.pasta_planos(pid).glob("*.json")}
        cod, r = voos.tratar_get("/api/voos/planos-fotogrametria", {"projeto": pid})
        self.assertEqual(cod, 200, r)
        self.assertEqual(r["epsg"], 3763)
        por_nome = {v["nome"]: v for v in r["voos"]}
        self.assertEqual(por_nome["Pedreira"]["tipo"], "area")
        self.assertEqual(por_nome["Estrada"]["tipo"], "corredor")
        lon, lat = por_nome["Pedreira"]["linha"][0]
        self.assertTrue(-8.5 < lon < -8.3 and 41.5 < lat < 41.6, (lon, lat))
        pl = por_nome["Pedreira"]["plano"]
        self.assertEqual(pl["parametros"]["gsd_cm"], 2.5)
        self.assertEqual([g["nome"] for g in pl["gcps"]], ["PA1", "PV1"])
        self.assertEqual(pl["gcps"][1]["papel"], "verificacao")
        self.assertTrue(-8.5 < pl["gcps"][0]["lon"] < -8.3 and -8.5 < pl["descolagem"][0] < -8.3)
        self.assertEqual(antes, {f.name: f.read_bytes() for f in voo_plano.pasta_planos(pid).glob("*.json")})
        # o voo importado (com o plano) passa pelo normalizar
        proj = voos.normalizar({"nome": "X", "blocos": [{"id": "b", "numero": 1, "nome": "I", "pedidos": [], "voos": [
            {"id": "a", "numero": 1, **{k: por_nome["Pedreira"][k] for k in ("tipo", "linha", "plano")}}]}]})
        self.assertEqual(proj["blocos"][0]["voos"][0]["plano"]["gcps"][0]["nome"], "PA1")
        cod, r = voos.tratar_get("/api/voos/planos-fotogrametria", {"projeto": "nao_existe"})
        self.assertEqual(cod, 404)


if __name__ == "__main__":
    unittest.main(verbosity=2)


# ---------------------------------------------------------------- zonas UAS por país (voos_zonas.py)
def _ponto_em(zona, lon, lat):
    from osgeo import ogr
    pol = ogr.Geometry(ogr.wkbPolygon)
    for anel in zona["aneis"]:
        a = ogr.Geometry(ogr.wkbLinearRing)
        for x, y in anel:
            a.AddPoint_2D(x, y)
        a.CloseRings()
        pol.AddGeometry(a)
    p = ogr.Geometry(ogr.wkbPoint)
    p.AddPoint_2D(lon, lat)
    return pol.Contains(p)


def _desvio(lon, lat, de_m, dn_m):
    import math
    return lon + de_m / (111320 * math.cos(math.radians(lat))), lat + dn_m / 110540


# um aeródromo fictício no Brasil (perto de Brasília) com uma pista E-O de 2 km
AD_LON, AD_LAT = -47.90, -15.80
PISTA = [[*_desvio(AD_LON, AD_LAT, -1000, -20)], [*_desvio(AD_LON, AD_LAT, 1000, -20)], [*_desvio(AD_LON, AD_LAT, 1000, 20)],
         [*_desvio(AD_LON, AD_LAT, -1000, 20)], [*_desvio(AD_LON, AD_LAT, -1000, -20)]]
DADOS_BR = {"formato": "vertice-decea", "descricao": "ensaio", "aerodromos": [
    {"codigo": "SXXX", "nome": "Ensaio", "tipo": "AD", "lon": AD_LON, "lat": AD_LAT, "cidade": "", "uf": "DF", "pistas": [PISTA]},
    {"codigo": "SYYY", "nome": "Heliponto", "tipo": "HP", "lon": -47.70, "lat": -15.80, "cidade": "", "uf": "DF", "pistas": []},
    {"codigo": "SZZZ", "nome": "Sem pista", "tipo": "AD", "lon": -47.50, "lat": -15.80, "cidade": "", "uf": "DF", "pistas": []}],
    "zonas": []}


class VoosZonasPais(unittest.TestCase):
    """voos_zonas.py: leitores ED-269 e ED-318, FRZ da ICA 100-40 (Brasil), zonas por país e por caixa."""

    def setUp(self):
        import voos_zonas
        self.tmp = tempfile.TemporaryDirectory()
        self.Z = voos_zonas
        self.antes = voos_zonas.PASTA_DADOS
        voos_zonas.PASTA_DADOS = Path(self.tmp.name)
        voos_zonas._MEM.clear()

    def tearDown(self):
        self.Z.PASTA_DADOS = self.antes
        self.Z._MEM.clear()
        self.tmp.cleanup()

    def test_ed269(self):
        dados = {"description": "ensaio", "features": [{"identifier": "Z1", "name": "Zona", "restriction": "PROHIBITED",
                 "geometry": [{"uomDimensions": "FT", "lowerLimit": 100, "upperLimit": 400, "lowerVerticalReference": "AGL",
                               "upperVerticalReference": "AGL", "horizontalProjection": {"type": "Circle", "center": [-8.4, 41.5], "radius": 500}}]}]}
        lista, ads, titulo = self.Z.ler_dados(dados)
        self.assertEqual((len(lista), ads, titulo), (1, [], "ensaio"))
        self.assertEqual(lista[0]["restricao_txt"], "Proibido")
        self.assertAlmostEqual(lista[0]["inferior_m"], 30.5, places=1)

    def test_ed318(self):
        dados = {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {
            "identifier": "ES1", "name": "Zona ES", "restriction": "REQ_AUTHORIZATION", "reason": ["AIR_TRAFFIC"],
            "layer": {"upper": 120, "upperReference": "AGL", "lower": 0, "lowerReference": "AGL", "uom": "m"}},
            "geometry": {"type": "MultiPolygon", "coordinates": [
                [[[-3.7, 40.4], [-3.6, 40.4], [-3.6, 40.5], [-3.7, 40.4]]], [[[-3.5, 40.4], [-3.4, 40.4], [-3.4, 40.5], [-3.5, 40.4]]]]}}]}
        lista, _, _ = self.Z.ler_dados(dados)
        self.assertEqual(len(lista), 2)
        self.assertEqual(lista[0]["restricao"], "REQ_AUTHORISATION")
        self.assertEqual((lista[0]["inferior"], lista[0]["superior"], lista[0]["inferior_m"]), (0, 120, 0.0))
        self.assertEqual(lista[1]["razao"], "Tráfego aéreo")

    def test_frz_heliponto_e_sem_pista(self):
        import math
        frz = self.Z.frz_aerodromo(DADOS_BR["aerodromos"][1])
        self.assertEqual([z["inferior"] for z in frz], [0, 100, 200, 300])
        self.assertTrue(_ponto_em(frz[0], -47.70, -15.80))
        lon, lat = _desvio(-47.70, -15.80, 2000, 0)                  # a 2 km: anel B (100 ft)
        self.assertEqual([z["inferior"] for z in frz if _ponto_em(z, lon, lat)], [100])
        from osgeo import ogr  # noqa: F401
        sem = self.Z.frz_aerodromo(DADOS_BR["aerodromos"][2])
        self.assertEqual(len(sem), 4)
        self.assertTrue(all(z["aproximada"] for z in sem))
        self.assertIn("SARPAS", sem[0]["nota"])
        self.assertTrue(math.isclose(frz[0]["inferior_m"], 0.0))

    def test_frz_aeroporto(self):
        frz = self.Z.frz_aerodromo(DADOS_BR["aerodromos"][0])
        self.assertEqual(len(frz), 4 + 2 * 4)                         # ZEA A–D e os cones (F–I) nas duas cabeceiras
        em = lambda de, dn: sorted(z["nome"].split("—")[1].split(":")[0].strip() for z in frz if _ponto_em(z, *_desvio(AD_LON, AD_LAT, de, dn)))  # noqa: E731
        self.assertEqual(em(0, 3000), ["ZEA D"])                     # 3 km a norte do meio da pista
        self.assertEqual(em(0, 1500), ["ZEA A"])
        self.assertEqual(em(3500, 0), ["ZAD F", "ZEA C"])             # 2,5 km para lá da cabeceira, no eixo
        self.assertEqual(em(6000, 0), ["ZAD H"])
        self.assertEqual(em(7800, 0), [])                            # a 6,5 km do vértice do cone

    def test_zonas_por_caixa(self):
        import json
        self.Z.instalar("BR", json.dumps(DADOS_BR).encode("utf-8"))
        perto = self.Z.zonas("BR", (-47.95, -15.85, -47.85, -15.75))
        self.assertTrue(perto and all(z["codigo"] == "SXXX" for z in perto))
        self.assertEqual(self.Z.zonas("BR", (-55, -20, -45, -10)), [])   # caixa larga: sem FRZ
        self.assertTrue(self.Z.frz_omitidas("BR", (-55, -20, -45, -10)))
        e = self.Z.estado("BR")
        self.assertEqual((e["existe"], e["aerodromos"], e["fonte"]["formato"]), (True, 3, "decea"))

    def test_espaco_br(self):
        camadas = {"CTR": {"features": [{"properties": {"ident": "SBXX", "nam": "Ensaio", "lowerlimi1": 0, "upperlimit": 3500,
                                                        "uplimituni": "FT", "codedistv1": "SFC", "codedistve": "MSL"},
                                         "geometry": {"type": "Polygon", "coordinates": [[[-48, -16], [-47, -16], [-47, -15], [-48, -16]]]}}]},
                   "P": {"features": [{"properties": {"id": "SBP1", "nome": "Proibida", "lowerlimit": 0, "upperlimit": 1500, "uom_llimit": "FT"},
                                       "geometry": {"type": "Polygon", "coordinates": [[[-48, -16], [-47.5, -16], [-47.5, -15.5], [-48, -16]]]}}]}}
        zs = self.Z.zonas_espaco_br(camadas)
        self.assertEqual(sorted(z["restricao"] for z in zs), ["PROHIBITED", "REQ_AUTHORISATION"])
        self.assertTrue(all("SARPAS" in z["nota"] for z in zs))

    def test_sem_endereco(self):
        cod, r = self.Z.atualizar("DE")
        self.assertEqual(cod, 400)
        self.assertIn("importe", r["erro"].lower())

    def test_localizar_brasil(self):
        import json
        import voos
        self.Z.instalar("BR", json.dumps(DADOS_BR).encode("utf-8"))
        eixo = [list(_desvio(AD_LON, AD_LAT, 0, 2500)), list(_desvio(AD_LON, AD_LAT, 0, 3200))]
        loc = voos.localizar(eixo, 20, "corredor", "BR")
        self.assertEqual(loc["sistema"], "UTM 23S")
        self.assertEqual(loc["concelhos"], [])
        self.assertAlmostEqual(loc["comprimento_m"], 700, delta=5)
        self.assertEqual(sorted(z["inferior"] for z in loc["zonas"]), [200, 300])
        self.assertIn("E (UTM 23S)", voos.csv_coordenadas("x", eixo, loc["tm06"], loc["sistema"]))

    def test_pais_no_projeto(self):
        import voos
        self.assertNotIn("pais", voos.normalizar({"nome": "a", "pais": "PT"}))
        self.assertEqual(voos.normalizar({"nome": "a", "pais": "br"})["pais"], "BR")
        self.assertNotIn("pais", voos.normalizar({"nome": "a", "pais": "Brasil"}))

    def test_altura_do_voo(self):
        Z = self.Z
        self.assertIsNone(Z.altura_do_voo({"linha": []}))
        self.assertEqual(Z.altura_do_voo({"plano": {"parametros": {"altura": 80}}}), 80.0)
        frz_b = {"inferior": 100, "uom": "FT", "inferior_m": 30.5, "ref_inf": "AGL"}
        self.assertTrue(Z.voo_na_zona(frz_b, 80))
        self.assertFalse(Z.voo_na_zona(frz_b, 25))
        self.assertTrue(Z.voo_na_zona({"inferior": 0, "uom": "M", "inferior_m": 0}, 25))
        self.assertIsNone(Z.voo_na_zona({"inferior": 1000, "uom": "FT", "ref_inf": "AMSL"}, 80))   # depende do terreno
        self.assertIsNone(Z.voo_na_zona(frz_b, None))

    def test_relatorio_brasil(self):
        import json
        import voos
        import voos_relatorio
        self.Z.instalar("BR", json.dumps(DADOS_BR).encode("utf-8"))
        eixo = [list(_desvio(AD_LON, AD_LAT, 0, 2500)), list(_desvio(AD_LON, AD_LAT, 0, 3200))]
        voo = {"id": "v1", "numero": 1, "tipo": "corredor", "distrito": "", "concelho": "", "descricao": "Ensaio",
               "estado": "planeado", "notas": "", "linha": eixo, "plano": {"parametros": {"altura": 80}}}
        projeto = voos.normalizar({"nome": "BR", "pais": "BR", "blocos": [{"id": "b1", "numero": 1, "nome": "DF", "voos": [voo]}]})
        projeto["blocos"][0]["voos"][0]["plano"] = voo["plano"]
        html = voos_relatorio.html_relatorio(projeto, projeto["blocos"][0], {})
        self.assertIn("A 80 m de altura o voo passa o limite de 1 zona(s)", html)   # ZEA C (61 m); a D (91 m) fica por cima
        self.assertIn("por baixo", html)
        self.assertIn("E (UTM 23S)", html)
        self.assertIn("<th>A 80 m</th>", html)
        self.assertIn("SARPAS", html)
        self.assertNotIn("CAOP", html)


def _quadrado(o, s, e, n):
    return {"type": "Polygon", "coordinates": [[[o, s], [e, s], [e, n], [o, n], [o, s]]]}


# malha de ensaio do IBGE: Brasília (DF) a norte de -16,0 e Valparaíso de Goiás (GO) a sul
MALHA_BR = {
    "municipios": {"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"codarea": "5300108"}, "geometry": _quadrado(-48.1, -16.0, -47.8, -15.7)},
        {"type": "Feature", "properties": {"codarea": "5221858"}, "geometry": _quadrado(-48.1, -16.3, -47.8, -16.0)}]},
    "ufs": {"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"codarea": "53"}, "geometry": _quadrado(-48.1, -16.0, -47.8, -15.7)},
        {"type": "Feature", "properties": {"codarea": "52"}, "geometry": _quadrado(-48.1, -16.3, -47.8, -16.0)}]},
    "nomes": [{"id": 5300108, "nome": "Brasília", "microrregiao": {"mesorregiao": {"UF": {"sigla": "DF"}}}},
              {"id": 5221858, "nome": "Valparaíso de Goiás", "microrregiao": None,
               "regiao-imediata": {"regiao-intermediaria": {"UF": {"sigla": "GO"}}}}],
    "estados": [{"id": 53, "sigla": "DF", "nome": "Distrito Federal"}, {"id": 52, "sigla": "GO", "nome": "Goiás"}],
}


class VoosLimitesBrasil(unittest.TestCase):
    """voos_limites.py: municípios do IBGE no Brasil (no lugar dos concelhos), sem mudar Portugal."""

    def setUp(self):
        import voos_limites
        self.tmp = tempfile.TemporaryDirectory()
        self.L = voos_limites
        self.antes = voos_limites.PASTA_DADOS
        voos_limites.PASTA_DADOS = Path(self.tmp.name)
        m = MALHA_BR
        voos_limites.gravar_br(m["municipios"], m["ufs"], m["nomes"], m["estados"])

    def tearDown(self):
        self.L.PASTA_DADOS = self.antes
        self.tmp.cleanup()

    def test_gravar_e_estado(self):
        import voos
        e = voos.estado_limites_voos("BR")
        self.assertTrue(e["existe"])
        self.assertIn("IBGE", e["edicao"])
        self.assertFalse(e["freguesias"])
        cod, r = voos.ler_caop({"pais": "BR", "nivel": "municipios", "bbox": "-48,-16.2,-47.9,-15.8"})
        self.assertEqual(sorted((f["nome"], f["distrito"]) for f in r["feicoes"]), [("Brasília", "DF"), ("Valparaíso de Goiás", "GO")])
        self.assertEqual(voos.ler_caop({"pais": "BR", "nivel": "freguesias", "bbox": "-48,-16.2,-47.9,-15.8"})[1]["feicoes"], [])
        ufs = voos.ler_caop({"pais": "BR", "nivel": "distritos", "bbox": "-48,-16.2,-47.9,-15.8"})[1]["feicoes"]
        self.assertEqual(sorted(f["codigo"] for f in ufs), ["DF", "GO"])
        self.assertTrue(voos.ler_caop({"pais": "ES", "nivel": "municipios", "bbox": "0,0,1,1"})[1].get("falta"))

    def test_corredor_e_area(self):
        import voos
        r = voos.localizar([[-47.95, -15.95], [-47.95, -16.05]], 50, "corredor", "BR")
        self.assertEqual([(c["concelho"], c["distrito"], c["freguesias"]) for c in r["concelhos"]],
                         [("Brasília", "DF", []), ("Valparaíso de Goiás", "GO", [])])
        self.assertAlmostEqual(r["concelhos"][0]["metros"], 5540, delta=60)
        self.assertEqual(r["inicio"], {"distrito": "DF", "concelho": "Brasília", "freguesia": ""})
        self.assertEqual(r["fim"]["concelho"], "Valparaíso de Goiás")
        # eixo só em Brasília, a 30 m da divisa: o corredor de 50 m toca em Valparaíso
        p = _desvio(-47.95, -16.0, 0, 30)
        r = voos.localizar([[p[0] - 0.01, p[1]], [p[0] + 0.01, p[1]]], 50, "corredor", "BR")
        self.assertEqual([c["concelho"] for c in r["concelhos"]], ["Brasília"])
        self.assertEqual(r["concelhos_corredor"], [{"distrito": "GO", "concelho": "Valparaíso de Goiás"}])
        a = voos.localizar([[-47.96, -15.99], [-47.94, -15.99], [-47.94, -16.02], [-47.96, -16.02], [-47.96, -15.99]], 20, "area", "BR")
        self.assertEqual([c["concelho"] for c in a["concelhos"]], ["Valparaíso de Goiás", "Brasília"])

    def test_relatorio_e_rotas(self):
        import voos
        import voos_relatorio
        voo = {"id": "v1", "numero": 1, "tipo": "corredor", "distrito": "", "concelho": "", "descricao": "Ensaio",
               "estado": "planeado", "notas": "", "linha": [[-47.95, -15.95], [-47.95, -16.05]]}
        projeto = voos.normalizar({"nome": "BR", "pais": "BR", "blocos": [{"id": "b1", "numero": 1, "nome": "DF", "voos": [voo]}]})
        html = voos_relatorio.html_relatorio(projeto, projeto["blocos"][0], {})
        self.assertIn("<h2>Municípios</h2>", html)
        self.assertIn("<th>UF</th><th>Município</th>", html)
        self.assertIn("Passa por 2 municípios.", html)
        self.assertIn("2</b><span>município(s)", html)
        self.assertIn("Brasília (DF)", html)
        self.assertNotIn("autorização por concelho", html)
        self.assertNotIn("Concelhos", html)
        self.assertEqual(voos.tratar_post("/api/voos/limites/atualizar", {"pais": "PT"})[0], 400)
        cod, r = voos.tratar_get("/api/voos/estado", {"pais": "BR"})
        self.assertTrue(r["caop"]["existe"])
        self.assertTrue(r["caop"]["pode_descarregar"])


# resposta do Overpass (out geom tags) com uma linha de 400 kV a cruzar o EIXO_BRAGA, um cabo enterrado e uma torre
OVERPASS_FALSO = [
    {"type": "way", "id": 11, "tags": {"power": "line", "voltage": "220000;400000", "name": "Ensaio", "operator": "REN"},
     "geometry": [{"lon": -8.4260, "lat": 41.5450}, {"lon": -8.4260, "lat": 41.5600}]},
    {"type": "way", "id": 12, "tags": {"power": "cable", "voltage": "15000"},
     "geometry": [{"lon": -8.43, "lat": 41.55}, {"lon": -8.42, "lat": 41.55}]},
    {"type": "node", "id": 21, "lon": -8.4260, "lat": 41.5450, "tags": {"power": "tower", "height": "45"}},
]


class LinhasEletricas(unittest.TestCase):
    """voos_energia.py: linhas elétricas do OSM guardadas na pasta do projeto."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.mae = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def gravado(self):
        import voos
        pasta, p = projeto_v1(self.mae)
        cod, r = voos.gravar_projeto({"pasta": str(pasta), "projeto": p})
        self.assertEqual(cod, 200, r)
        return pasta

    def test_classes(self):
        import voos_energia as VE
        self.assertEqual(VE.classe_linha({"power": "line", "voltage": "220000;400000"}), ("MAT", 400))
        self.assertEqual(VE.classe_linha({"power": "line", "voltage": "60000"}), ("AT", 60))
        self.assertEqual(VE.classe_linha({"power": "minor_line", "voltage": "15000"}), ("MT", 15))
        self.assertEqual(VE.classe_linha({"power": "minor_line", "voltage": "400"}), ("BT", 0.4))
        self.assertEqual(VE.classe_linha({"power": "line"}), ("AT", None))
        self.assertEqual(VE.classe_linha({"power": "minor_line", "voltage": "medium"}), ("MT", None))

    def test_converter(self):
        import voos_energia as VE
        r = VE.converter_overpass(OVERPASS_FALSO + OVERPASS_FALSO)        # repetidos (blocos vizinhos) uma vez só
        self.assertEqual(len(r["linhas"]), 1)                             # o cabo enterrado fica de fora
        li = r["linhas"][0]
        self.assertEqual((li["id"], li["classe"], li["kv"], li["nome"], li["operador"]), (11, "MAT", 400, "Ensaio", "REN"))
        self.assertEqual(li["coords"][0], [-8.426, 41.545])
        self.assertEqual(r["apoios"], [{"tipo": "torre", "lon": -8.426, "lat": 41.545, "altura": "45"}])

    def test_descarregar_grava(self):
        import voos_energia as VE
        pasta = self.gravado()
        caixas = []
        cod, r = VE.descarregar(str(pasta), perguntar=lambda c: caixas.append(c) or OVERPASS_FALSO)
        self.assertEqual(cod, 200, r)
        self.assertEqual((r["n_linhas"], r["n_apoios"]), (1, 1))
        self.assertEqual(len(caixas), 1)
        o, s, e, n = caixas[0]                                            # o eixo com ~1 km de margem
        self.assertTrue(o < -8.4300 - 0.01 and e > -8.4200 + 0.01 and s < 41.5500 - 0.008 and n > 41.5530 + 0.008)
        self.assertTrue((pasta / VE.NOME_ARQ).is_file())
        cod, f = VE.ler(str(pasta))
        self.assertEqual(f["tipo"], "vertice_voos_energia")
        self.assertEqual(f["linhas"][0]["classe"], "MAT")
        import voos
        self.assertEqual(voos.tratar_get("/api/voos/energia", {"pasta": str(pasta)})[1]["linhas"][0]["id"], 11)

    def test_so_perto_dos_voos(self):
        """Num bloco comprido, o que está na caixa do bloco mas longe de todos os voos fica de fora."""
        import voos
        import voos_energia as VE
        pasta, p = projeto_v1(self.mae)
        p["blocos"][0]["voos"].append({"id": "v9", "numero": 9, "distrito": "", "concelho": "", "descricao": "Longe",
                                       "estado": "planeado", "notas": "", "linha": [[-8.30, 41.45], [-8.29, 41.45]]})
        voos.gravar_projeto({"pasta": str(pasta), "projeto": p})
        longe = [{"type": "way", "id": 99, "tags": {"power": "minor_line"},                 # a meio, entre os dois voos
                  "geometry": [{"lon": -8.36, "lat": 41.50}, {"lon": -8.35, "lat": 41.50}]},
                 {"type": "node", "id": 98, "lon": -8.36, "lat": 41.50, "tags": {"power": "pole"}}]
        cod, r = VE.descarregar(str(pasta), perguntar=lambda c: OVERPASS_FALSO + longe)
        self.assertEqual((r["n_linhas"], r["n_apoios"]), (1, 1))
        self.assertNotIn("\n", (pasta / VE.NOME_ARQ).read_text("utf-8").strip())     # JSON compacto

    def test_falha_mantem_ficheiro(self):
        import voos_energia as VE
        pasta = self.gravado()
        VE.descarregar(str(pasta), perguntar=lambda c: OVERPASS_FALSO)
        antes = (pasta / VE.NOME_ARQ).read_bytes()

        def falha(c):
            raise OSError("502 Bad Gateway")
        cod, r = VE.descarregar(str(pasta), perguntar=falha)
        self.assertEqual(cod, 502)
        self.assertIn("OpenStreetMap", r["erro"])
        self.assertEqual((pasta / VE.NOME_ARQ).read_bytes(), antes)

    def test_sem_voos(self):
        import voos
        import voos_energia as VE
        pasta, p = projeto_v1(self.mae, eixo=[])
        voos.gravar_projeto({"pasta": str(pasta), "projeto": p})
        chamado = []
        cod, r = VE.descarregar(str(pasta), perguntar=lambda c: chamado.append(c) or [])
        self.assertEqual(cod, 400)
        self.assertEqual(chamado, [])
        self.assertEqual(VE.ler(str(pasta)), (200, {"existe": False}))

class VoosExecutadas(unittest.TestCase):
    """voos.py: linhas executadas de cada bloco (o que já se voou), desenhadas à mão."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.mae = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_normalizar(self):
        import voos
        _, p = projeto_v1(self.mae)
        self.assertNotIn("executadas", voos.normalizar(p)["blocos"][0])          # sem linhas, o JSON fica como hoje
        p["blocos"][0]["executadas"] = [
            {"id": "e1", "nome": "Manhã", "data": "2026-12-17", "linha": [[-8.43, 41.55], [-8.42, 41.551]]},
            {"id": "e2", "linha": [[-8.43, 41.55]]},                              # um só ponto: não é linha
            {"nome": "sem id", "data": "17/12", "linha": [[-8.43, 41.55], [-8.42, 41.55]]}]
        b = voos.normalizar(p)["blocos"][0]
        self.assertEqual([e["nome"] for e in b["executadas"]], ["Manhã", "sem id"])
        self.assertEqual(b["executadas"][0]["data"], "2026-12-17")
        self.assertEqual(b["executadas"][1]["data"], "")                          # data fora do formato AAAA-MM-DD
        self.assertTrue(b["executadas"][1]["id"])
