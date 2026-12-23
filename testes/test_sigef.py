"""test_sigef.py — saídas do SIGEF (planilha ODS, memorial, planta DXF) num projeto de ensaio, numa cópia do programa.
Correr: python -m unittest discover -s testes -v   (ou python testes/correr.py)"""
import json
import os
import sys
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

AMB = None


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


def conteudo_ods(arq):
    with zipfile.ZipFile(arq) as z:
        return z.read("content.xml").decode("utf-8")


class Saidas(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pid = AMB.projeto_sigef("ensaio_sigef")
        cls.pid_atual = AMB.projeto_sigef("ensaio_atual", atual=True)

    def exportar(self, pid, **mais):
        import sigef_saidas
        cod, r = sigef_saidas.exportar({"projeto": pid, "pdf": False, "docx": False, **mais})
        self.assertEqual(cod, 200, r)
        return r

    def test_areas_no_sgl(self):
        import sigef_saidas
        _, parcelas, _ = sigef_saidas.preparar(self.pid)
        areas = {p["nome"]: p for p in parcelas}
        # no SGL a área fica perto da área UTM dividida pelo quadrado do fator de escala (~0,9997 aqui)
        for nome, utm in (("Gleba A", 8000.0), ("Gleba B", 4800.0)):
            a = areas[nome]["area"]
            self.assertTrue(abs(a / utm - 1) < 0.003, f"{nome}: {a} m² (UTM {utm})")

    def test_planilha_e_memoriais(self):
        r = self.exportar(self.pid)
        nomes = [Path(a).name for a in r["arquivos"]]
        self.assertIn("Fazenda_Ensaio_SIGEF.ods", nomes)
        self.assertEqual(sum(n.endswith("_memorial.html") for n in nomes), 2, nomes)
        xml = conteudo_ods(Path(r["pasta"]) / next(n for n in nomes if n.endswith(".ods")))
        for cod in ("TSTE-M-00001", "TSTE-M-00003", "TSTE-V-00001", "TSTE-P-00002"):
            self.assertIn(cod, xml)
        memorial = (Path(r["pasta"]) / next(n for n in nomes if "gleba_a" in n.lower() and n.endswith(".html"))).read_text("utf-8")
        self.assertIn("TSTE-M-00001", memorial)
        self.assertIn("Vizinho de Ensaio", memorial)

    def test_so_as_escolhidas(self):
        r = self.exportar(self.pid, parcelas=["p2"], memorial=False)
        nomes = [Path(a).name for a in r["arquivos"]]
        self.assertEqual(nomes, ["Fazenda_Ensaio_parcelas_2_SIGEF.ods"])
        xml = conteudo_ods(r["arquivos"][0])
        self.assertIn("TSTE-M-00003", xml)          # c só está na Gleba B

    def test_situacao_atual_fica_de_fora(self):
        r = self.exportar(self.pid_atual, memorial=False)
        nomes = [Path(a).name for a in r["arquivos"]]
        self.assertEqual(nomes, ["Fazenda_Ensaio_SIGEF.ods"], "«todas» = sem a situação atual, com o nome de sempre")
        self.assertNotIn("situação atual", conteudo_ods(r["arquivos"][0]))

    def test_planta_dxf(self):
        import ezdxf
        r = self.exportar(self.pid, ods=False, memorial=False, planta=True)
        dxfs = [a for a in r["arquivos"] if a.endswith(".dxf")]
        self.assertEqual(len(dxfs), 2, r)
        doc = ezdxf.readfile(dxfs[0])
        textos = " ".join(e.dxf.text for e in doc.modelspace().query("TEXT"))
        textos += " ".join(e.text for e in doc.modelspace().query("MTEXT"))
        self.assertIn("TSTE-M-00001", textos)
        self.assertGreater(len(doc.modelspace().query("LWPOLYLINE LINE")), 4)
        # todas numa só folha
        r = self.exportar(self.pid, ods=False, memorial=False, planta=True, juntar=True)
        self.assertEqual([Path(a).name for a in r["arquivos"] if a.endswith(".dxf")], ["Fazenda_Ensaio_conjunto_planta.dxf"])

    def test_credenciado_isolado(self):
        """Os testes nunca podem mexer nos contadores verdadeiros do credenciado."""
        import sigef
        self.assertTrue(str(sigef.ARQ_CRED).startswith(str(AMB.tmp)), sigef.ARQ_CRED)


class Obra(unittest.TestCase):
    """Gravar e ler a obra (OBRA_CHAVES) pela mesma função que a página usa."""

    def test_gravar_e_ler(self):
        import projeto_dados
        import topo_api
        pid = AMB.projeto("ensaio_obra")
        obra = {"desenho": {"linhas": [{"id": "l1", "camada": "0", "pts": [[331000, 7537800, 0], [331010, 7537800, 0]], "fechada": False}]},
                "estradas": [{"id": "e1", "nome": "Estrada de ensaio"}], "ajustes": {"lista": []}}
        sup = {"tipo": "consultop-superficie", "pontos": [[0, 0, 0], [1, 0, 0], [0, 1, 0]], "triangulos": [[0, 1, 2]], **obra}
        cod, r = topo_api.gravar_superficie({"projeto": pid, "dados": {**sup, "obra_carregada": True}})
        self.assertEqual(cod, 200, r)
        lida = projeto_dados.ler_obra(pid)
        for k, v in obra.items():
            self.assertEqual(lida.get(k), v, k)
        # todas as chaves que a página grava têm de estar em OBRA_CHAVES (senão perdem-se)
        for k in ("estradas", "rotundas", "ligacoes", "perfis", "desenho", "drenagem", "ajustes"):
            self.assertIn(k, projeto_dados.OBRA_CHAVES)

    def test_superficie_vazia_nao_apaga_a_obra(self):
        import projeto_dados
        import topo_api
        pid = AMB.projeto("ensaio_obra2")
        base = {"tipo": "consultop-superficie", "pontos": [], "triangulos": []}
        topo_api.gravar_superficie({"projeto": pid, "dados": {**base, "estradas": [{"id": "e1"}], "obra_carregada": True}})
        topo_api.gravar_superficie({"projeto": pid, "dados": {**base, "estradas": []}})      # página que não carregou a obra
        self.assertEqual(projeto_dados.ler_obra(pid).get("estradas"), [{"id": "e1"}])


class PontosDxf(unittest.TestCase):
    """DXF dos pontos: etiquetas em textos soltos (como sempre) ou como atributos de bloco (opção da Biblioteca)."""

    def _exportar(self, atributos):
        import tempfile
        import ezdxf
        import topo
        regras = topo.carregar_regras()
        regras["config"]["pontos_atributos"] = atributos
        pts = [topo.Ponto("101", 1000.0, 2000.0, 12.345, "TN terreno", "GNSS"), topo.Ponto("102", 1010.0, 2005.0, 13.0, "", "")]
        saida = Path(tempfile.mkdtemp()) / "pontos.dxf"
        topo.exportar_dxf(pts, saida, regras)
        return ezdxf.readfile(saida).modelspace()

    def test_textos_por_omissao(self):
        msp = self._exportar(False)
        self.assertEqual(len(msp.query("INSERT[name=='VERTICE_PONTO']")), 0)
        self.assertGreater(len(msp.query("TEXT")), 0)

    def test_atributos(self):
        msp = self._exportar(True)
        refs = msp.query("INSERT[name=='VERTICE_PONTO']")
        self.assertEqual(len(refs), 2)
        a = {x.dxf.tag: x for x in refs[0].attribs}
        self.assertEqual(set(a), {"NUMERO", "COTA", "CODIGO", "DESCRICAO", "ORIGEM"})
        self.assertEqual(a["NUMERO"].dxf.text, "101"); self.assertEqual(a["CODIGO"].dxf.text, "TN")
        self.assertTrue(a["COTA"].dxf.text.startswith("12.3"))
        self.assertTrue(a["ORIGEM"].is_invisible)                          # a origem não está nas etiquetas por omissão
        self.assertTrue(any(not x.is_invisible for x in a.values()))
        self.assertEqual(len(msp.query("TEXT")), 0)                       # sem textos soltos


class DesenhoDxf(unittest.TestCase):
    """DXF do desenho CAD: espessura das camadas (lineweight) e escala do tipo de linha nos tracejados."""

    def test_espessura_e_escala_do_tracejado(self):
        import ezdxf
        import geometria_dxf
        doc = ezdxf.new()
        des = {"camadas": [{"nome": "VEDACOES", "cor": "#81c784", "tipo": "tracejada", "espessura": 0.5}, {"nome": "MUROS", "cor": "#ffffff"}],
               "linhas": [{"camada": "VEDACOES", "pts": [[0, 0, 0], [10, 0, 0]]}, {"camada": "MUROS", "pts": [[0, 5, 0], [10, 5, 0]]}], "ltscale": 2}
        geometria_dxf.acrescentar_desenho(doc, des, 500)
        self.assertEqual(doc.layers.get("VEDACOES").dxf.lineweight, 50)
        self.assertLess(doc.layers.get("MUROS").dxf.lineweight, 0)              # sem espessura: "por omissão"
        e = [x for x in doc.modelspace() if x.dxf.layer == "VEDACOES"][0]
        self.assertAlmostEqual(e.dxf.ltscale, 1.0)                                # 2 × 500 / 1000
        doc2 = ezdxf.new()
        geometria_dxf.acrescentar_desenho(doc2, {**des, "ltscale": None}, 500)
        self.assertAlmostEqual([x for x in doc2.modelspace() if x.dxf.layer == "VEDACOES"][0].dxf.ltscale, 0.5)   # como antes


def pdf_minimo(arq, paginas=2):
    """Um PDF válido com `paginas` páginas A4 ao baixo (595×842 pt), cada uma com um retângulo preto."""
    objs = ["<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [%s] /Count %d >>" % (" ".join(f"{3 + 2 * i} 0 R" for i in range(paginas)), paginas)]
    for i in range(paginas):
        fluxo = b"4 w 100 100 395 642 re S"
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents {4 + 2 * i} 0 R >>")
        objs.append(f"<< /Length {len(fluxo)} >>\nstream\n{fluxo.decode()}\nendstream")
    saida, pos = bytearray(b"%PDF-1.4\n"), []
    for n, o in enumerate(objs, 1):
        pos.append(len(saida))
        saida += f"{n} 0 obj\n{o}\nendobj\n".encode()
    xref = len(saida)
    saida += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    saida += "".join(f"{p:010d} 00000 n \n" for p in pos).encode()
    saida += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    Path(arq).write_bytes(bytes(saida))


class Referencias(unittest.TestCase):
    """referencias.py: ficheiros em falta e PDF sem o pypdfium2 dão mensagens claras; com ele, o PDF vira imagem."""

    def test_pdf(self):
        try:
            import pypdfium2  # noqa: F401
        except ImportError:
            self.skipTest("sem o pypdfium2")
        import tempfile
        import referencias
        pid = AMB.projeto("ensaio_ref_pdf")
        pdf = Path(tempfile.mkdtemp()) / "planta.pdf"
        pdf_minimo(pdf)
        cod, r = referencias.ler({"projeto": pid, "caminho": str(pdf), "pagina": 1})
        self.assertEqual(cod, 200, r)
        self.assertEqual((r["tipo"], r["paginas"], r["pagina"], r["georef"]), ("pdf", 2, 1, None))
        self.assertAlmostEqual(r["altura"], 3508, delta=1)                     # 842 pt a 300 ppp
        self.assertAlmostEqual(r["mm_por_pixel"], 25.4 / 300, places=6)
        cod, png = referencias.imagem({"projeto": pid, "ficheiro": r["ficheiro"]})
        self.assertEqual(cod, 200); self.assertTrue(png.startswith(b"\x89PNG"))
        from osgeo import gdal
        ds = gdal.Open(str(AMB.pasta(pid) / "referencias" / r["ficheiro"]))
        banda = ds.GetRasterBand(1).ReadAsArray()
        self.assertEqual(banda[0, 0], 255)                                     # fundo branco
        self.assertLess(banda[ds.RasterYSize // 2, 100 * 300 // 72], 100)      # a borda do retângulo, a preto

    def test_mensagens(self):
        import tempfile
        import referencias
        pid = AMB.projeto("ensaio_ref_srv")
        cod, r = referencias.ler({"projeto": pid, "caminho": str(Path(tempfile.gettempdir()) / "nao_existe" / "x.dxf")})
        self.assertEqual(cod, 404); self.assertTrue(r.get("falta"))
        pdf = Path(tempfile.mkdtemp()) / "planta.pdf"
        pdf.write_bytes(b"%PDF-1.4\n%%EOF\n")
        cod, r = referencias.ler({"projeto": pid, "caminho": str(pdf)})
        try:
            import pypdfium2  # noqa: F401
            self.assertIn(cod, (200, 400, 500))                               # com o módulo, um PDF vazio pode falhar a ler
        except ImportError:
            self.assertEqual(cod, 400); self.assertIn("pypdfium2", r["erro"])


class Modulos(unittest.TestCase):
    """modulos.py: a escolha dos separadores (SIGEF, Layout, Fotogrametria, Voos) na pasta do utilizador."""

    def setUp(self):
        import modulos
        self.m = modulos
        modulos.ARQ.unlink(missing_ok=True)

    tearDown = setUp

    def test_sem_escolha(self):
        self.assertTrue(str(self.m.ARQ).startswith(str(AMB.tmp)), self.m.ARQ)        # nunca o %APPDATA% verdadeiro
        self.assertEqual(self.m.ler(), {"escolhido": False, "ligados": ["sigef", "layout", "fotogrametria", "voos", "gnss", "redes"]})
        self.m.ARQ.parent.mkdir(parents=True, exist_ok=True)
        self.m.ARQ.write_text("{estragado", "utf-8")
        self.assertFalse(self.m.ler()["escolhido"])

    def test_gravar(self):
        cod, r = self.m.tratar_post("/api/modulos", {"ligados": ["sigef", "fotogrametria", "xpto"]})
        self.assertEqual(cod, 200)
        self.assertEqual(r, {"escolhido": True, "ligados": ["sigef", "layout", "fotogrametria"]})   # o SIGEF puxa o Layout
        self.assertEqual(self.m.tratar_get("/api/modulos", {}), (200, r))
        _, r = self.m.tratar_post("/api/modulos", {"ligados": []})
        self.assertEqual(r, {"escolhido": True, "ligados": []})


class Kml(unittest.TestCase):
    """KML do projeto e do SIGEF: as parcelas vão, e um projeto vazio dá erro em vez de um ficheiro vazio."""

    def ler(self, arq):
        import xml.etree.ElementTree as ET
        return ET.parse(arq).getroot(), "{http://www.opengis.net/kml/2.2}"

    def test_parcelas(self):
        import kml
        pid = AMB.projeto_sigef("ensaio_kml", atual=True)
        cod, r = kml.exportar_projeto(pid, {"por_grupo": True})
        self.assertEqual((cod, r["contagem"]["parcelas"]), (200, 2))          # sem a situação atual
        raiz, ns = self.ler(Path(r["pasta"]) / r["arquivo"])
        self.assertEqual(len(raiz.findall(f".//{ns}Polygon")), 2)
        cod, r = kml.exportar_sigef({"projeto": pid, "parcelas": ["p1"]})
        self.assertEqual((cod, r["contagem"]["parcelas"]), (200, 1))
        raiz, ns = self.ler(r["arquivo"])
        anel = raiz.find(f".//{ns}Polygon//{ns}coordinates").text.split()
        self.assertEqual((len(anel), anel[0]), (5, anel[-1]))
        lon, lat, _ = map(float, anel[0].split(","))
        self.assertTrue(-47 < lon < -46 and -23 < lat < -22, (lon, lat))
        # Gleba A: a → b "Vizinho", b → e "Gleba B", e → f → a → b "Vizinho" (uma só linha seguida, de 3 lados)
        divs = [(p.find(f"{ns}name").text, len(p.find(f".//{ns}coordinates").text.split()))
                for p in raiz.iter(f"{ns}Placemark") if p.find(f"{ns}LineString") is not None]
        self.assertEqual(sorted(divs), [("Gleba B", 2), ("Vizinho de Ensaio", 4)])

    def test_desenho_do_gabinete(self):
        import ezdxf
        import kml
        pid = AMB.projeto("ensaio_kml_cad")
        doc = ezdxf.new()
        doc.modelspace().add_line((331000, 7537800), (331010, 7537800), dxfattribs={"layer": "REF"})
        dxf = AMB.tmp / "ref.dxf"
        doc.saveas(dxf)
        e, n = 331000.0, 7537800.0
        desenho = {"camadas": [{"nome": "MURO", "cor": "#ff0000"}, {"nome": "OCULTA", "cor": "#00ff00", "visivel": False}],
                   "linhas": [{"camada": "MURO", "pts": [[e, n, 0], [e + 10, n, 0], [e + 10, n + 10, 0]], "fechada": True, "hatch": {"padrao": "solido"}},
                              {"camada": "OCULTA", "pts": [[e, n, 0], [e + 10, n, 0]]}],
                   "textos": [{"camada": "MURO", "texto": "Casa & anexo", "pos": [e, n, 0]}],
                   "blocos": {"B": {"linhas": [{"camada": "MURO", "pts": [[0, 0, 0], [10, 0, 0]]}]}},
                   "insercoes": [{"bloco": "B", "pos": [e, n, 0], "rot": 90, "escala": 2}],
                   "parcelas": [{"nome": "P1", "cor": "#0000ff", "pts": [[e, n], [e + 5, n], [e, n + 5]], "pos": [e, n], "texto": ["P1", "12 m2"]}],
                   "referencias": [{"tipo": "dxf", "caminho": str(dxf), "nome": "ref.dxf", "visivel": True},
                                   {"tipo": "dxf", "caminho": "Z:/nao_existe.dxf", "nome": "perdido.dxf", "visivel": True}]}
        (AMB.pasta(pid) / "obra.json").write_text(json.dumps({"desenho": desenho}), "utf-8")
        cod, r = kml.exportar_projeto(pid, {})
        self.assertEqual((cod, r["contagem"]["desenho"], r["falhas"]), (200, 7, ["perdido.dxf"]))
        raiz, ns = self.ler(Path(r["pasta"]) / r["arquivo"])
        nomes = [f.find(f"{ns}name").text for f in raiz.iter(f"{ns}Folder")]
        self.assertEqual(nomes, ["Desenho", "MURO (3)", "OCULTA (1)", "PARCELAS (2)", "ref.dxf · REF (1)"])
        self.assertEqual(len(raiz.findall(f".//{ns}Polygon")), 1)
        self.assertEqual(len([v for v in raiz.iter(f"{ns}visibility") if v.text == "0"]), 2)      # a pasta e a linha
        # o bloco, rodado 90° e ao dobro: 20 m para norte
        muro = raiz.findall(f".//{ns}Folder/{ns}Folder")[0]
        a, b = [[float(v) for v in c.split(",")] for c in muro.findall(f"{ns}Placemark")[2].find(f".//{ns}coordinates").text.split()]
        self.assertAlmostEqual((b[1] - a[1]) * 110750, 20, delta=0.1)
        self.assertEqual(kml.exportar_projeto(pid, {"desenho": False})[0], 400)

    def test_vazio_sem_cota_e_sistema_errado(self):
        import kml
        pid = AMB.projeto("ensaio_kml_vazio")
        cod, r = kml.exportar_projeto(pid, {})
        self.assertEqual(cod, 400)
        self.assertIn("não tem", r["erro"])
        self.assertEqual(kml.exportar_sigef({"projeto": pid})[0], 400)
        ponto = {"num": 1, "x": 331000.0, "y": 7537800.0, "z": None, "desc": "sem cota"}
        texto, c = kml.gerar("x", 31983, [ponto], None, None, [], None)
        self.assertEqual(c["pontos"], 1)
        self.assertNotIn("Cota", texto)
        with self.assertRaises(RuntimeError):
            kml.gerar("x", 31983, [{**ponto, "x": 1e30, "y": 1e30}], None, None, [], None)


if __name__ == "__main__":
    unittest.main()


class MatriculaOcr(unittest.TestCase):
    """Restituir matrícula, fase 3 (matricula_ocr.py): linhas pelas caixas das palavras, PNG sem o PIL, pedidos inválidos."""

    def setUp(self):
        sys.path.insert(0, str(Path(AMB.app)))
        import matricula_ocr
        self.O = matricula_ocr

    def test_linhas_das_palavras(self):
        # duas linhas de uma tabela em 2 colunas, com as palavras fora de ordem
        pal = [["P31-P32", 900, 102, 80, 20], ["P01-P02", 100, 100, 80, 20], ["150°56'43\"", 200, 101, 90, 20],
               ["P02-P03", 100, 140, 80, 20], ["10,2956m", 300, 99, 70, 20], ["6,3246m", 300, 141, 70, 20]]
        self.assertEqual(self.O.linhas_das_palavras(pal), ["P01-P02 150°56'43\" 10,2956m   P31-P32", "P02-P03   6,3246m"])

    def test_png_cinzento(self):
        import tempfile, zlib, struct
        with tempfile.TemporaryDirectory() as d:
            arq = Path(d) / "t.png"
            self.O._png_cinzento(bytes(range(6)) + b"\0\0" + bytes(range(6, 12)) + b"\0\0", 6, 2, 8, str(arq))
            b = arq.read_bytes()
            self.assertEqual(b[:8], b"\x89PNG\r\n\x1a\n")
            w, h = struct.unpack(">II", b[16:24])
            self.assertEqual((w, h), (6, 2))
            i = b.index(b"IDAT")
            n = struct.unpack(">I", b[i - 4:i])[0]
            self.assertEqual(zlib.decompress(b[i + 4:i + 4 + n]), b"\0" + bytes(range(6)) + b"\0" + bytes(range(6, 12)))

    def test_pedidos_invalidos(self):
        import base64
        self.assertEqual(self.O.ocr_pedido({"nome": "a.pdf", "dados": ""})[0], 400)
        self.assertEqual(self.O.ocr_pedido({"nome": "a.docx", "dados": base64.b64encode(b"PK\3\4xxxx").decode()})[0], 400)
        c, r = self.O.ocr_pedido({"nome": "a.pdf", "dados": base64.b64encode(b"%PDF-1.4 estragado").decode()})
        self.assertEqual(c, 400)
        self.assertIn("erro", r)


def pdf_simples(linhas):
    """Um PDF de uma página A4 com linhas de texto em Helvetica 20 (feito à mão, sem bibliotecas)."""
    conteudo = "BT /F1 20 Tf 60 780 Td 28 TL " + " ".join("(" + t.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)") + ") Tj T*" for t in linhas) + " ET"
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            f"<< /Length {len(conteudo)} >>\nstream\n{conteudo}\nendstream"]
    out, pos = b"%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        pos.append(len(out))
        out += f"{i} 0 obj\n{o}\nendobj\n".encode("latin-1")
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode() + b"".join(f"{q:010d} 00000 n \n".encode() for q in pos)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return out


class OcrSemPdfium(unittest.TestCase):
    """O Python do instalador 0.8.3 não tem o pypdfium2: o PDF abre-se com o leitor do próprio Windows."""

    @unittest.skipUnless(os.name == "nt", "só no Windows")
    def test_pdf_pelo_windows(self):
        import base64
        import matricula_ocr
        dados = pdf_simples(["NOTA DEVOLUTIVA", "1) Apresentar a anuencia dos confrontantes.", "2) Juntar a ART."])
        guardado = sys.modules.get("pypdfium2")
        sys.modules["pypdfium2"] = None                       # import pypdfium2 → ImportError
        try:
            cod, r = matricula_ocr.ocr_pedido({"nome": "nota.pdf", "dados": base64.b64encode(dados).decode()})
        finally:
            if guardado is None:
                sys.modules.pop("pypdfium2", None)
            else:
                sys.modules["pypdfium2"] = guardado
        self.assertEqual(cod, 200, r)
        self.assertEqual(r["paginas"], 1)
        self.assertIn("DEVOLUTIVA", r["texto"].upper())
        self.assertIn("ART", r["texto"])


class NotasDevolutivas(unittest.TestCase):
    """Notas devolutivas (sigef_notas.py): guardar o original e gerar o ofício de resposta."""

    @classmethod
    def setUpClass(cls):
        cls.pid = AMB.projeto_sigef("ensaio_notas")
        arq = AMB.raiz / "projetos" / cls.pid / "sigef.json"
        sig = json.loads(arq.read_text("utf-8"))
        sig["notas"] = [{"id": "n1", "cartorio": "Registro de Imóveis de <Bueno> Brandão", "protocolo": "12.345", "data": "03/11/2026",
                         "exigencias": [
                             {"id": "e1", "n": "1", "texto": 'Apresentar a "anuência" dos confrontantes', "tipo": "anuencia", "estado": "feita",
                              "resposta": "Seguem as declarações & firmas.", "anexos": ["Declaração de Vizinho de Ensaio"]},
                             {"id": "e2", "n": "2", "texto": "Juntar a ART", "tipo": "art", "estado": "nao_aplica", "resposta": "", "anexos": []},
                             {"id": "e3", "n": "3", "texto": "Esclarecer a área", "tipo": "area", "estado": "aberta", "resposta": "", "anexos": ["ART 123"]}]}]
        arq.write_text(json.dumps(sig, ensure_ascii=False), "utf-8")

    def test_html_oficio(self):
        import sigef_notas
        imovel = {"denominacao": "Fazenda Ensaio", "matricula": "6.387", "municipios": "Bueno Brandão-MG"}
        nota = json.loads((AMB.raiz / "projetos" / self.pid / "sigef.json").read_text("utf-8"))["notas"][0]
        h = sigef_notas.html_oficio(imovel, nota, {}, "")              # sem perfil: sai na mesma
        self.assertIn("&lt;Bueno&gt;", h)
        self.assertIn("&quot;anuência&quot;", h)
        self.assertIn("declarações &amp; firmas", h)
        self.assertIn("12.345", h)
        self.assertIn("6.387", h)
        self.assertIn("Não se aplica", h)                              # a 2 com o estado
        self.assertIn("1. Declaração de Vizinho de Ensaio", h)          # anexos numerados, de todas as exigências
        self.assertIn("2. ART 123", h)
        self.assertNotIn("<script", h)

    def test_rota_oficio(self):
        import sigef_notas
        cod, r = sigef_notas.oficio({"projeto": self.pid, "nota": "n1", "pdf": False, "docx": False})
        self.assertEqual(cod, 200, r)
        html = [Path(a) for a in r["feitos"] if a.endswith(".html")]
        self.assertEqual(len(html), 1)
        self.assertIn("SIGEF", str(html[0].parent))
        self.assertIn("Fazenda Ensaio", html[0].read_text("utf-8"))
        self.assertEqual(sigef_notas.oficio({"projeto": self.pid, "nota": "nao_existe"})[0], 404)

    def test_arquivo(self):
        import base64
        import sigef_notas
        dados = base64.b64encode(b"%PDF-1.4 nota").decode()
        cod, r = sigef_notas.guardar_arquivo({"projeto": self.pid, "nota": "n1", "nome": "nota.pdf", "dados": dados})
        self.assertEqual(cod, 200, r)
        self.assertTrue((AMB.raiz / "projetos" / self.pid / "sigef_notas" / "n1.pdf").is_file())
        self.assertEqual(r["arquivo"], "n1.pdf")
        self.assertEqual(sigef_notas.guardar_arquivo({"projeto": self.pid, "nota": "../x", "nome": "a.pdf", "dados": dados})[0], 400)
        self.assertEqual(sigef_notas.guardar_arquivo({"projeto": self.pid, "nota": "n1", "nome": "a.exe", "dados": dados})[0], 400)


class SigRi(unittest.TestCase):
    """SIG-RI (Mapa do Registro de Imóveis, manual do profissional técnico v1.0 de 16/11/2026): só shapefile
    (.shp, .shx, .dbf, .prj com o mesmo nome, ou num .zip), SIRGAS 2000 em graus decimais; com a altitude (Z) quando
    todos os vértices a têm, para o Mapa calcular a área no SGL."""

    @classmethod
    def setUpClass(cls):
        cls.pid = AMB.projeto_sigef("ensaio_sigri")

    def test_shapefile_e_zip(self):
        import sigef_sigri
        from osgeo import ogr, osr
        cod, r = sigef_sigri.exportar({"projeto": self.pid})
        self.assertEqual(cod, 200, r)
        shps = [Path(a) for a in r["arquivos"] if a.endswith(".shp")]
        zips = [Path(a) for a in r["arquivos"] if a.endswith(".zip")]
        self.assertEqual(len(shps), 2)
        self.assertEqual(len(zips), 2)
        self.assertFalse([a for a in r["arquivos"] if a.endswith(".txt")])   # o texto lon/lat já não se aceita
        for z in zips:
            with zipfile.ZipFile(z) as zf:
                nomes = sorted(zf.namelist())
            base = z.stem
            self.assertEqual(nomes, sorted(f"{base}{x}" for x in (".dbf", ".prj", ".shp", ".shx")))
        ds = ogr.Open(str(shps[0]))
        lyr = ds.GetLayer()
        srs = lyr.GetSpatialRef()
        self.assertTrue(srs.IsGeographic())
        ref = osr.SpatialReference(); ref.ImportFromEPSG(4674)
        self.assertTrue(srs.IsSameGeogCS(ref), srs.ExportToWkt())
        self.assertIn("SIRGAS", Path(shps[0]).with_suffix(".prj").read_text())
        ft = lyr.GetNextFeature()
        g = ft.GetGeometryRef()
        self.assertTrue(g.Is3D())                                   # o ensaio tem altitudes em todos os vértices
        lon, lat, h = g.GetGeometryRef(0).GetPoint(0)
        self.assertTrue(-50 < lon < -40 and -30 < lat < -15, (lon, lat))   # graus decimais, não UTM
        self.assertGreater(h, 0)

    def test_sem_altitude_fica_2d(self):
        import sigef_sigri
        from osgeo import ogr
        pid = AMB.projeto_sigef("ensaio_sigri_2d")
        arq = AMB.raiz / "projetos" / pid / "sigef.json"
        sig = json.loads(arq.read_text("utf-8"))
        primeiro = next(iter(sig["vertices"]))
        sig["vertices"][primeiro]["h"] = None
        arq.write_text(json.dumps(sig, ensure_ascii=False), "utf-8")
        cod, r = sigef_sigri.exportar({"projeto": pid})
        self.assertEqual(cod, 200, r)
        self.assertTrue(any("altitude" in a for a in r["avisos"]), r["avisos"])
        dois_d = 0
        for a in r["arquivos"]:
            if a.endswith(".shp"):
                ds = ogr.Open(a)
                ft = ds.GetLayer().GetNextFeature()
                dois_d += not ft.GetGeometryRef().Is3D()
                ft = None
                ds = None
        self.assertGreaterEqual(dois_d, 1)
