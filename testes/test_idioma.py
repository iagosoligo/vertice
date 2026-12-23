"""test_idioma.py — idiomas da interface: tradução pela frase, números, PK/estacas, datas e escolha do idioma.

Os casos de t/num/pk/data estão em dados_idioma/casos.json e são os mesmos do idioma.test.js (JS e Python têm de
dar o mesmo). A pasta do utilizador é sempre temporária (VERTICE_PERFIL_PASTA).
"""
import datetime
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

AQUI = Path(__file__).resolve().parent
APP = AQUI.parent / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

import idioma  # noqa: E402

CASOS = json.loads((AQUI / "dados_idioma" / "casos.json").read_text("utf-8"))


class _PastaIsolada(unittest.TestCase):
    """Pasta do utilizador e pasta dos dicionários temporárias; repõe tudo no fim."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="vertice_idioma_"))
        self.utilizador = self.tmp / "Vertice"
        self.dics = self.tmp / "idiomas"
        self.dics.mkdir()
        for nome, d in CASOS["dicionarios"].items():
            (self.dics / f"{nome}.json").write_text(json.dumps(d, ensure_ascii=False), "utf-8")
        self._env = os.environ.get("VERTICE_PERFIL_PASTA")
        os.environ["VERTICE_PERFIL_PASTA"] = str(self.utilizador)
        self._dics = idioma.PASTA_IDIOMAS
        idioma.PASTA_IDIOMAS = self.dics
        self._windows = idioma._idioma_windows
        idioma._limpar_memoria()

    def tearDown(self):
        idioma.PASTA_IDIOMAS = self._dics
        idioma._idioma_windows = self._windows
        if self._env is None:
            os.environ.pop("VERTICE_PERFIL_PASTA", None)
        else:
            os.environ["VERTICE_PERFIL_PASTA"] = self._env
        idioma._limpar_memoria()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def usar(self, cod):
        self.utilizador.mkdir(parents=True, exist_ok=True)
        idioma.escolher(cod)


class Casos(_PastaIsolada):
    def test_casos_t(self):
        for c in CASOS["t"]:
            self.usar(c["idioma"])
            with self.subTest(c=c):
                self.assertEqual(idioma.t(c["frase"], **c.get("valores", {})), c["esperado"])

    def test_casos_num(self):
        for c in CASOS["num"]:
            with self.subTest(c=c):
                self.assertEqual(idioma.num(c["v"], c["casas"], idioma=c["idioma"]), c["esperado"])

    def test_casos_pk(self):
        for c in CASOS["pk"]:
            with self.subTest(c=c):
                self.assertEqual(idioma.pk(c["d"], idioma=c["idioma"]), c["esperado"])

    def test_casos_data(self):
        for c in CASOS["data"]:
            with self.subTest(c=c):
                d = datetime.date.fromisoformat(c["data"])
                self.assertEqual(idioma.data(d, idioma=c["idioma"]), c["esperado"])

    def test_casos_data_hora(self):
        for c in CASOS["dataHora"]:
            with self.subTest(c=c):
                d = datetime.datetime.fromisoformat(c["data"])
                self.assertEqual(idioma.data_hora(d, idioma=c["idioma"]), c["esperado"])

    def test_num_usa_o_idioma_escolhido(self):
        self.usar("en")
        self.assertEqual(idioma.num(2.5, 1), "2.5")
        self.usar("pt-PT")
        self.assertEqual(idioma.num(2.5, 1), "2,5")


class Escolha(_PastaIsolada):
    def test_omissao_instalacao_existente(self):
        """Quem já usa o Vértice (com o Windows em pt-BR, como o Iago) continua em pt-PT."""
        self.utilizador.mkdir(parents=True)
        (self.utilizador / "perfil.json").write_text("{}", "utf-8")
        idioma._idioma_windows = lambda: "pt-BR"
        self.assertEqual(idioma.atual(), "pt-PT")
        gravado = json.loads((self.utilizador / "idioma.json").read_text("utf-8"))
        self.assertEqual(gravado["idioma"], "pt-PT")

    def test_omissao_instalacao_nova(self):
        (self.utilizador / "navegador").mkdir(parents=True)        # a janela cria-a antes de tudo
        idioma._idioma_windows = lambda: "pt-BR"
        self.assertEqual(idioma.atual(), "pt-BR")

    def test_omissao_instalacao_nova_com_ligacao_ia(self):
        """Ao arrancar, o servidor grava ia_ligacao.json antes de qualquer página pedir o idioma."""
        (self.utilizador / "navegador").mkdir(parents=True)
        (self.utilizador / "ia_ligacao.json").write_text('{"porta": 8000}', "utf-8")
        idioma._idioma_windows = lambda: "pt-BR"
        self.assertEqual(idioma.atual(), "pt-BR")

    def test_omissao_windows_noutro_idioma(self):
        idioma._idioma_windows = lambda: "de"
        self.assertEqual(idioma.atual(), "pt-PT")

    def test_omissao_windows_ingles_e_espanhol(self):
        for win, esperado in (("en-GB", "en"), ("es-MX", "es"), ("pt-PT", "pt-PT"), (None, "pt-PT")):
            shutil.rmtree(self.utilizador, ignore_errors=True)
            idioma._limpar_memoria()
            idioma._idioma_windows = lambda w=win: w
            with self.subTest(win=win):
                self.assertEqual(idioma.atual(), esperado)

    def test_escolher_grava(self):
        idioma._idioma_windows = lambda: None
        self.assertEqual(idioma.escolher("es"), "es")
        self.assertEqual(idioma.atual(), "es")
        self.assertEqual(json.loads((self.utilizador / "idioma.json").read_text("utf-8")), {"idioma": "es"})

    def test_escolher_invalido(self):
        with self.assertRaises(ValueError):
            idioma.escolher("xx")

    def test_dicionario_estragado(self):
        (self.dics / "en.json").write_text("{ isto não é JSON", "utf-8")
        self.usar("en")
        self.assertEqual(idioma.t("Gravar a obra"), "Gravar a obra")
        self.assertEqual(idioma.dicionario("en"), {})


SEPARADORES_FEITOS = ["inicio", "sigef", "gabinete", "gnss", "redes", "voos",
                      "projeto", "visualizador", "registo", "fotogrametria", "biblioteca", "layout"]          # cresce a cada passo da tradução (o extrator diz que ficheiros são de cada um)


class Extrator(unittest.TestCase):
    def test_extrai_js_py_html(self):
        import idioma_extrair as X
        tmp = Path(tempfile.mkdtemp(prefix="vertice_extrair_"))
        try:
            (tmp / "a.js").write_text("x = t(\"A\"); y = IDIOMA.t('B|ctx'); z = t(`C`); w = t(`D ${x}`); q = foo(\"N\"); ut(\"M\");", "utf-8")
            (tmp / "b.py").write_text("erro = idioma.t(\"P {n}\", n=2)\nt('Q')\n", "utf-8")
            (tmp / "c.html").write_text(
                "<html><head><style>.x{}</style></head><body><p>  E\n F </p><button title=\"G\">✕</button>"
                "<span translate=\"no\">H <b>I</b></span><input type=\"button\" value=\"J\"><input value=\"K\">"
                "<script>alert(t(\"L\")); var s = \"nada\";</script><p>12,5</p><textarea>T</textarea></body></html>", "utf-8")
            self.assertEqual(X.frases(tmp / "a.js"), {"A", "B|ctx", "C"})
            self.assertEqual(X.frases(tmp / "b.py"), {"P {n}", "Q"})
            self.assertEqual(X.frases(tmp / "c.html"), {"E F", "G", "J", "L"})
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_dicionarios_validos(self):
        for arq in sorted((APP / "idiomas").glob("*.json")):
            with self.subTest(arq.name):
                d = json.loads(arq.read_text("utf-8"))
                self.assertIsInstance(d, dict)
                self.assertTrue(all(isinstance(k, str) and isinstance(v, str) for k, v in d.items()))
        self.assertEqual(sorted(a.stem for a in (APP / "idiomas").glob("*.json")), ["en", "es", "pt-BR"])

    def test_marcadores_iguais(self):
        import re
        # o mesmo conjunto de marcadores: um pode repetir-se numa língua e não noutra ("de {esp} em {esp} m" = "every {esp} m")
        marc = lambda s: sorted(set(re.findall(r"\{[^{}]+\}", s)))   # noqa: E731
        for arq in sorted((APP / "idiomas").glob("*.json")):
            for k, v in json.loads(arq.read_text("utf-8")).items():
                if v.strip():
                    with self.subTest(idioma=arq.stem, frase=k):
                        self.assertEqual(marc(v), marc(k.rsplit("|", 1)[0] if "|" in k else k))

    def test_separadores_feitos_traduzidos(self):
        import idioma_extrair as X
        rel = X.relatorio(SEPARADORES_FEITOS)
        for cod, r in rel.items():
            for orfa in r["orfas"][:10]:
                print(f"   (aviso) tradução {cod} já não usada: {orfa}")
            with self.subTest(idioma=cod):
                self.assertEqual(r["falta"][:20], [], f"{len(r['falta'])} frases sem tradução em {cod}")

    def test_barra_so_para_o_contexto(self):
        """Um "|" numa frase separa o contexto: o resto da frase seria cortado. Um "|" que faça parte do texto
        (|w|, |Δi|, “|”) vai como valor de um marcador."""
        import idioma_extrair as X
        for frase in sorted(set().union(*X._precisas(SEPARADORES_FEITOS).values())):
            if "|" in frase:
                with self.subTest(frase=frase[:60]):
                    self.assertRegex(frase.rsplit("|", 1)[1], r"^[a-zà-ú ]+$")


class FicheirosProduzidos(unittest.TestCase):
    """Os DXF e os relatórios saem no idioma escolhido; os números dos DXF ficam sempre com ponto."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="vertice_ficheiros_"))
        self._env = os.environ.get("VERTICE_PERFIL_PASTA")
        os.environ["VERTICE_PERFIL_PASTA"] = str(self.tmp / "Vertice")
        (self.tmp / "Vertice").mkdir()
        idioma._limpar_memoria()

    def tearDown(self):
        if self._env is None:
            os.environ.pop("VERTICE_PERFIL_PASTA", None)
        else:
            os.environ["VERTICE_PERFIL_PASTA"] = self._env
        idioma._limpar_memoria()
        shutil.rmtree(self.tmp, ignore_errors=True)

    @staticmethod
    def _textos(arq):
        import ezdxf
        return [e.dxf.text for e in ezdxf.readfile(arq).modelspace() if e.dxftype() == "TEXT"]

    def _perfil(self, cod):
        import perfis_dxf
        idioma.escolher(cod)
        P = {"nome": "P1", "comprimento": 100, "serieAtual": [[0, 10.0], [50, 12.0], [100, 11.0]],
             "linha": [[0, 0], [100, 0]],
             "transversais": [{"pk": 50, "linha": [[50, -10], [50, 10]], "esq": 10, "dir": 10, "serieAtual": [[-10, 11], [0, 12], [10, 11.5]],
                               "serieRef": [[-10, 11.5], [10, 11.5]]}]}
        r = perfis_dxf.exportar(P, self.tmp / cod, "base", {})
        return self._textos(self.tmp / cod / r["arquivos"][0])

    def test_perfil_dxf(self):
        pt = self._perfil("pt-PT")
        self.assertIn("PERFIL LONGITUDINAL — P1", pt)
        self.assertIn("Distâncias à origem", pt)
        en = self._perfil("en")
        self.assertIn("LONGITUDINAL PROFILE — P1", en)
        self.assertIn("Distances from origin", en)
        self.assertIn("Chainage 0+050.00", en)
        self.assertTrue(any("Length 100.00 m" in s for s in en), en)    # números com ponto
        self.assertFalse([s for s in en if "Perfil" in s or "Cotas" in s], en)

    def test_transversais_dxf_seguem_a_pagina(self):
        """As áreas das transversais no DXF são as da página (com o sentido escolhido), não um cálculo à parte."""
        import perfis_dxf
        idioma.escolher("pt-PT")
        t = {"pk": 0, "linha": [[0, -10], [0, 10]], "esq": 10, "dir": 10, "serieAtual": [[0, 12], [20, 12]], "serieRef": [[0, 10], [20, 10]]}
        for areas, texto in ((None, "Corte 40.00 m² · Aterro 0.00 m²"), ({"corte": 0, "aterro": 40}, "Corte 0.00 m² · Aterro 40.00 m²")):
            P = {"nome": "P1", "comprimento": 100, "serieAtual": [[0, 12], [100, 12]], "linha": [[0, 0], [100, 0]], "transversais": [{**t, "areasRef": areas}]}
            pasta = self.tmp / ("a" if areas else "b")
            r = perfis_dxf.exportar(P, pasta, "base", {})
            self.assertIn(texto, [s for arq in r["arquivos"] for s in self._textos(pasta / arq)])

    def test_rotunda_dxf(self):
        import rotunda_dxf
        R = {"nome": "", "centro": [0, 0], "Re": 20, "Ri": 12, "Rg": 8, "arcos": [{"a0": 0, "a1": 300}], "ramos": []}
        for cod, nome in (("pt-PT", "Rotunda"), ("es", "Glorieta")):
            idioma.escolher(cod)
            r = rotunda_dxf.exportar(R, self.tmp / cod, "base", {})
            self.assertIn(nome, self._textos(self.tmp / cod / r["arquivo"]))

    def test_relatorio_da_comparacao(self):
        import landxml_cmp
        pontos = [{"num": str(i), "x": float(i), "y": 1.0, "z": 10.05 * i / i, "desc": "TN"} for i in range(1, 5)]
        pontos.append({"num": "99", "x": 500.0, "y": 500.0, "z": 3.0, "desc": "X"})
        sup = {"pontos": [[1, -1, -1, 10.0], [2, 20, -1, 10.0], [3, 20, 5, 10.0], [4, -1, 5, 10.0]],
               "triangulos": [[0, 1, 2], [0, 2, 3]]}
        r = landxml_cmp.comparar(pontos, sup, 0.1)
        idioma.escolher("en")
        landxml_cmp.gravar_relatorio(r, self.tmp / "en", "base", {"projeto": "P", "grupo": "G", "superficie": "S"}, {})
        html = next((self.tmp / "en").glob("*.html")).read_text("utf-8")
        self.assertIn('lang="en"', html.replace("'", '"'))
        self.assertIn("Off the surface", html)
        self.assertNotIn("Fora da superfície", html)
        csv_en = next((self.tmp / "en").glob("*.csv")).read_bytes()
        linhas = csv_en.decode("utf-8-sig").splitlines()
        self.assertIn("1;1.000;1.000;10.050;10.000;+0.050;dentro;;TN", linhas)   # ficheiro de troca: ponto decimal
        idioma.escolher("es")
        landxml_cmp.gravar_relatorio(r, self.tmp / "es", "base", {"projeto": "P", "grupo": "G", "superficie": "S"}, {})
        self.assertIn("0,050", next((self.tmp / "es").glob("*.html")).read_text("utf-8"))   # no relatório, vírgula
        self.assertEqual(next((self.tmp / "es").glob("*.csv")).read_bytes(), csv_en)       # o CSV não muda com o idioma


class Rotas(unittest.TestCase):
    """O servidor (numa cópia do programa) entrega o idioma e o dicionário às páginas e grava a escolha."""

    @classmethod
    def setUpClass(cls):
        sys.path.insert(0, str(AQUI))
        import ambiente
        cls.amb = ambiente.Ambiente()
        cls.url = cls.amb.iniciar_servidor()

    @classmethod
    def tearDownClass(cls):
        cls.amb.fechar()

    def pedir(self, caminho, corpo=None):
        import urllib.error
        import urllib.request
        dados = json.dumps(corpo).encode() if corpo is not None else None
        req = urllib.request.Request(self.url + caminho, data=dados, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, r.headers, r.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read().decode("utf-8")

    def tearDown(self):
        self.pedir("/api/idioma", {"idioma": "pt-PT"})

    def test_erros_do_servidor_respondem_json(self):
        """As mensagens de erro do do_GET/do_POST passam por idioma.t(): têm de responder, não rebentar."""
        for caminho, corpo, esperado in (("/api/topo/nao-existe", None, (404, "Pedido desconhecido.")),
                                         ("/api/projetos/nao-existe/copias", None, (404, "Projeto não encontrado.")),
                                         ("/api/projetos/nao-existe/nada", {}, (404, "Pedido desconhecido.")),
                                         ("/api/projetos/importar", {}, (400, "Escolha pelo menos um projeto."))):
            with self.subTest(caminho):
                cod, _, txt = self.pedir(caminho, corpo)
                self.assertEqual((cod, json.loads(txt).get("erro")), esperado)

    def test_servidor_aguenta_rajada_de_ligacoes(self):
        """As páginas pedem dezenas de scripts de uma vez: com a fila de 5 do Python, o Windows recusava ligações e
        um script às vezes não carregava (apareceu com os dois scripts do idioma no <head> do Registo)."""
        self.assertGreaterEqual(type(self.amb.servidor).request_queue_size, 64)

    def test_rota_script(self):
        cod, cab, corpo = self.pedir("/api/idioma.js")
        self.assertEqual(cod, 200)
        self.assertIn("javascript", cab["Content-Type"])
        self.assertIn("no-store", cab.get("Cache-Control", ""))
        self.assertTrue(corpo.startswith('window.IDIOMA_ATUAL="pt-PT";window.IDIOMA_DIC={'), corpo[:80])

    def test_rota_escolher(self):
        cod, _, corpo = self.pedir("/api/idioma", {"idioma": "en"})
        self.assertEqual((cod, json.loads(corpo)), (200, {"ok": True, "idioma": "en"}))
        cod, _, corpo = self.pedir("/api/idioma")
        info = json.loads(corpo)
        self.assertEqual(info["idioma"], "en")
        self.assertEqual([i["id"] for i in info["idiomas"]], ["pt-PT", "pt-BR", "en", "es"])
        self.assertIn('window.IDIOMA_ATUAL="en"', self.pedir("/api/idioma.js")[2])
        cod, _, corpo = self.pedir("/api/idioma", {"idioma": "xx"})
        self.assertEqual(cod, 400)
        self.assertIn("erro", json.loads(corpo))

    def test_rota_com_dicionario_estragado(self):
        arq = self.amb.app / "idiomas" / "en.json"
        arq.parent.mkdir(exist_ok=True)
        antes = arq.read_text("utf-8") if arq.exists() else None
        try:
            arq.write_text("{ estragado", "utf-8")
            self.pedir("/api/idioma", {"idioma": "en"})
            cod, _, corpo = self.pedir("/api/idioma.js")
            self.assertEqual(cod, 200)
            self.assertIn("window.IDIOMA_DIC={}", corpo)
        finally:
            if antes is None:
                arq.unlink()
            else:
                arq.write_text(antes, "utf-8")


if __name__ == "__main__":
    unittest.main()
