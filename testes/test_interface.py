"""test_interface.py — testes no browser (Playwright com o Edge do Windows), numa cópia do programa com servidor próprio.
Abre as páginas principais (sem erros de JavaScript) e faz os fluxos mais usados de ponta a ponta: desmembrar em várias
parcelas no Gabinete e no SIGEF, gravar e voltar a abrir.
Precisa de: pip install playwright (no ambiente nuvem). Sem ele, estes testes saltam-se."""
import json
import re  # noqa: F401
import sys
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

try:
    from playwright.sync_api import sync_playwright
except ImportError:                                   # pragma: no cover
    sync_playwright = None

AMB = URL = PW = NAV = None


def setUpModule():
    global AMB, URL, PW, NAV
    if not sync_playwright:
        raise unittest.SkipTest("Playwright não está instalado (pip install playwright).")
    AMB = ambiente.Ambiente()
    URL = AMB.iniciar_servidor()
    PW = sync_playwright().start()
    try:
        NAV = PW.chromium.launch(channel="msedge")
    except Exception:                                 # sem Edge: o Chromium do Playwright, se estiver instalado
        NAV = PW.chromium.launch()


def tearDownModule():
    if NAV:
        NAV.close()
    if PW:
        PW.stop()
    if AMB:
        AMB.fechar()


class Pagina:
    """Uma página com os erros de JavaScript apanhados."""

    def __init__(self, caminho):
        self.ctx = NAV.new_context(viewport={"width": 1500, "height": 850})
        self.pg = self.ctx.new_page()
        self.erros = []
        self.pg.on("pageerror", lambda e: self.erros.append(str(e)))
        self.pg.on("response", lambda r: r.status >= 500 and self.erros.append(f"{r.status} em {r.url}"))   # erros do servidor
        self.pg.on("dialog", lambda d: d.accept())
        self.pg.goto(URL + caminho)
        self.pg.wait_for_load_state("load")
        time.sleep(1)                                  # há páginas que vão buscar dados de vez em quando (sem "idle")

    def js(self, codigo, arg=None):
        return self.pg.evaluate(codigo, arg)

    def fechar(self):
        self.ctx.close()


def esperar(cond, tempo=10, msg="à espera"):
    fim = time.time() + tempo
    while time.time() < fim:
        v = cond()
        if v:
            return v
        time.sleep(0.2)
    raise AssertionError(msg)


class Paginas(unittest.TestCase):
    def test_abrem_sem_erros(self):
        pid = AMB.projeto_sigef("ensaio_paginas")
        for caminho in ("/app/inicio.html", f"/app/projeto.html?projeto={pid}", f"/app/topo.html?projeto={pid}",
                        f"/app/sigef.html?projeto={pid}", f"/app/layout.html?projeto={pid}", f"/app/regras.html?projeto={pid}",
                        "/app/voos.html", f"/app/registo.html?projeto={pid}", f"/app/gnss.html?projeto={pid}",
                        f"/app/redes.html?projeto={pid}"):
            with self.subTest(caminho):
                p = Pagina(caminho)
                time.sleep(0.5)
                self.assertEqual(p.erros, [], caminho)
                p.fechar()


def escolher_idioma(cod):
    req = urllib.request.Request(URL + "/api/idioma", data=json.dumps({"idioma": cod}).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read())


def _post(caminho, dados):
    req = urllib.request.Request(URL + caminho, data=json.dumps(dados).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read())


class InicioNuvens(unittest.TestCase):
    """Início › Processar nova nuvem: a opção de não classificar e os formatos novos na fila."""

    def test_classificar_opcional(self):
        import modulos
        if not modulos.ARQ.exists():                   # sem escolha dos módulos abre-se o diálogo da primeira vez
            modulos.gravar({"ligados": modulos.ler()["ligados"]})
            self.addCleanup(modulos.ARQ.unlink, missing_ok=True)
        p = Pagina("/app/inicio.html")
        try:
            p.pg.click("#abrir-painel")
            self.assertTrue(p.js("() => document.getElementById('classificar').checked"))
            self.assertFalse(p.js("() => document.getElementById('avancado').hidden"))
            self.assertIn("E57", p.js("() => document.getElementById('painel').textContent"))
            p.pg.click("#classificar")
            self.assertTrue(p.js("() => document.getElementById('avancado').hidden"))
            p.pg.click("#fechar-painel")
            p.pg.click("#abrir-painel")
            self.assertTrue(p.js("() => document.getElementById('classificar').checked"))   # volta ao normal
            self.assertEqual(p.erros, [])
        finally:
            p.fechar()

    def test_fila_aceita_e57_sem_classificar(self):
        import tempfile
        d = Path(tempfile.mkdtemp(dir=AMB.tmp))
        (d / "scan.e57").write_bytes(b"x")                                  # só a extensão conta para a fila
        (d / "desenho.dxf").write_bytes(b"x")
        _post("/api/fila/pausar", {"pausada": True})
        try:
            r = _post("/api/fila/juntar-varios", {"caminhos": [str(d / "scan.e57"), str(d / "desenho.dxf")], "tipo": "tls",
                                                  "classificar": False, "avancado": {}, "projeto": ""})
            self.assertEqual(r["juntos"], ["scan"])
            self.assertIn("formato que o Vértice não lê", r["recusados"][0])
            with urllib.request.urlopen(URL + "/api/fila", timeout=10) as resp:
                item = next(i for i in json.loads(resp.read())["itens"] if i["nome"] == "scan")
            self.assertFalse(item["pedido"]["classificar"])
            _post("/api/fila/tirar", {"id": item["id"]})
        finally:
            _post("/api/fila/pausar", {"pausada": False})


class IdiomaPaginas(unittest.TestCase):
    def tearDown(self):
        escolher_idioma("pt-PT")

    def test_pagina_em_ingles(self):
        en = json.loads((AMB.app / "idiomas" / "en.json").read_text("utf-8")) if (AMB.app / "idiomas" / "en.json").exists() else {}
        if not en.get("Nuvens e projetos"):
            self.skipTest("O Início ainda não está traduzido.")
        escolher_idioma("en")
        p = Pagina("/app/inicio.html")
        try:
            self.assertEqual(p.erros, [])
            self.assertEqual(p.js("document.documentElement.lang"), "en")
            self.assertEqual(p.js("document.querySelector('h1').textContent.trim()"), en["Nuvens e projetos"])
            self.assertEqual(p.js("IDIOMA.atual"), "en")
            # o texto dos scripts (já traduzido) não volta a ser trocado: o botão do novo projeto aparece uma vez traduzido
            self.assertEqual(p.js("document.getElementById('novo-projeto').textContent.trim()"), en["Novo projeto"])
        finally:
            p.fechar()

    def test_seletor_idioma(self):
        arq = AMB.tmp / "appdata" / "Vertice" / "idioma.json"
        p = Pagina("/app/inicio.html")
        try:
            self.assertEqual(p.js("document.getElementById('idioma-escolha').value"), "pt-PT")
            self.assertEqual(p.js("[...document.querySelectorAll('#idioma-escolha option')].map(o => o.textContent)"),
                             ["Português (Portugal)", "Português (Brasil)", "English", "Español"])
            p.pg.select_option("#idioma-escolha", "en")
            esperar(lambda: p.js("() => window.IDIOMA && IDIOMA.atual") == "en", msg="não mudou para inglês")
            self.assertEqual(json.loads(arq.read_text("utf-8"))["idioma"], "en")
            p.js("() => SOBRE.abrir()")
            esperar(lambda: p.js("() => document.getElementById('sobre-vertice').open"), msg="o Sobre não abriu")
            self.assertEqual(p.js("document.getElementById('sobre-idioma').value"), "en")
            p.pg.select_option("#sobre-idioma", "pt-PT")
            esperar(lambda: p.js("() => window.IDIOMA && IDIOMA.atual") == "pt-PT", msg="não voltou a pt-PT")
            self.assertEqual(p.erros, [])
        finally:
            p.fechar()

    def test_manual(self):
        import modulos
        if not modulos.ARQ.exists():                   # sem escolha dos módulos abre-se o diálogo da primeira vez, por cima de tudo
            modulos.gravar({"ligados": modulos.ler()["ligados"]})
            self.addCleanup(modulos.ARQ.unlink, missing_ok=True)
        for idioma, titulo in (("pt-PT", "Início"), ("en", "Home")):
            escolher_idioma(idioma)
            p = Pagina("/app/inicio.html")
            try:
                p.pg.click("#manual-abrir")
                p.pg.wait_for_url("**/app/manual.html**")
                esperar(lambda: p.js("() => !!document.querySelector('#manual-texto h1')"), msg="o capítulo não apareceu")
                self.assertEqual(p.js("document.querySelector('#manual-texto h1').textContent.trim()"), titulo)
                self.assertIn("inicio", p.js("document.querySelector('#manual-capitulos a[aria-current=page]').href"))
                self.assertFalse(p.js("!!document.getElementById('manual-nota-traducao')"), "o capítulo devia estar traduzido")
                p.pg.click("#manual-voltar")
                p.pg.wait_for_url("**/app/inicio.html**")
                self.assertEqual(p.erros, [])
            finally:
                p.fechar()

    def test_modulos_em_ingles(self):
        """A janela da primeira vez (escolha dos módulos) é o primeiro texto que um utilizador novo vê."""
        import modulos
        guardado = modulos.ARQ.read_bytes() if modulos.ARQ.exists() else None
        modulos.ARQ.unlink(missing_ok=True)
        escolher_idioma("en")
        p = Pagina("/app/inicio.html")
        try:
            esperar(lambda: p.js("() => !!document.getElementById('modulos-dlg')?.open"), msg="a janela dos módulos não abriu")
            texto = p.js("document.getElementById('modulos-dlg').innerText")
            self.assertIn("Welcome to Vértice", texto)
            self.assertIn("How to connect your AI", texto)
            self.assertNotIn("${", texto)
            self.assertNotIn("Bem-vindo", texto)
            self.assertEqual(p.erros, [])
        finally:
            p.fechar()
            if guardado is not None: modulos.ARQ.write_bytes(guardado)

    def test_sigef_em_ingles(self):
        """O SIGEF (origem em pt-BR) aparece em inglês: botões do HTML, texto dos scripts e a lista de campos do Python."""
        en = json.loads((AMB.app / "idiomas" / "en.json").read_text("utf-8"))
        pid = AMB.projeto_sigef("ensaio_sigef_en")
        escolher_idioma("en")
        p = Pagina(f"/app/sigef.html?projeto={pid}")
        try:
            esperar(lambda: p.js("() => !!document.getElementById('doc-gerar')"), msg="o SIGEF não acabou de abrir")
            self.assertEqual(p.js("document.getElementById('f-parcela').textContent.trim()"), en["＋ Nova parcela"])
            self.assertEqual(p.js("document.getElementById('doc-gerar').textContent.trim()"), en["Gerar documentos…"])
            texto = p.js("document.body.innerText")
            self.assertNotIn("Nova parcela", texto)
            self.assertNotIn("Confrontantes", texto)
            info = _post("/api/sigef/documentos/modelos", {"projeto": pid, "parcela": 0})
            self.assertEqual(info["campos"]["proprietario.nome"], en["Nome do proprietário (detentor)"])
            self.assertEqual(p.erros, [])
            p.pg.click("#manual-abrir")                       # o ? abre o capítulo do SIGEF, em inglês
            p.pg.wait_for_url("**/app/manual.html**")
            esperar(lambda: p.js("() => !!document.querySelector('#manual-texto h1')"), msg="o capítulo não apareceu")
            self.assertIn("sigef", p.js("document.querySelector('#manual-capitulos a[aria-current=page]').href"))
            self.assertIn("Before you start", p.js("document.getElementById('manual-texto').innerText"))
            self.assertFalse(p.js("!!document.getElementById('manual-nota-traducao')"))
        finally:
            p.fechar()

    def test_gabinete_em_ingles(self):
        """O Gabinete abre em inglês: grupos da navegação, painéis do HTML, texto dos scripts e o capítulo do manual."""
        en = json.loads((AMB.app / "idiomas" / "en.json").read_text("utf-8"))
        pid = AMB.projeto("ensaio_gabinete_en", epsg=3763)
        escolher_idioma("en")
        p = Pagina(f"/app/topo.html?projeto={pid}")
        try:
            esperar(lambda: p.js("() => !!window.CAD && !!window.IDIOMA"), msg="o Gabinete não acabou de abrir")
            self.assertEqual(p.js("IDIOMA.atual"), "en")
            texto = p.js("document.body.innerText")
            for frase in ("Terreno", "Superfícies", "Desenho"):
                self.assertIn(en[frase], texto)
            self.assertNotIn("Superfícies", texto)
            self.assertNotIn("${", texto)
            # uma mensagem dos scripts e um número formatado no idioma
            self.assertEqual(p.js("IDIOMA.t('Nada para desfazer.')"), en["Nada para desfazer."])
            self.assertEqual(p.js("IDIOMA.num(1234.5, 1)"), "1234.5")
            self.assertEqual(p.erros, [])
            p.pg.click("#manual-abrir")                       # o ? abre o capítulo do Gabinete, em inglês
            p.pg.wait_for_url("**/app/manual.html**")
            esperar(lambda: p.js("() => !!document.querySelector('#manual-texto h1')"), msg="o capítulo não apareceu")
            self.assertIn("gabinete", p.js("document.querySelector('#manual-capitulos a[aria-current=page]').href"))
            self.assertEqual(p.js("document.querySelector('#manual-texto h1').textContent.trim()"), "Office")
            self.assertFalse(p.js("!!document.getElementById('manual-nota-traducao')"))
        finally:
            p.fechar()

    def _pagina_em_ingles(self, url, ids, ausentes, capitulo, titulo):
        """Abre a página em inglês: textos do HTML pelos ids, frases pt-PT ausentes, e o ? abre o capítulo em inglês."""
        en = json.loads((AMB.app / "idiomas" / "en.json").read_text("utf-8"))
        escolher_idioma("en")
        p = Pagina(url)
        try:
            esperar(lambda: p.js("() => !!window.IDIOMA && !!document.getElementById('manual-abrir')"), msg="a página não acabou de abrir")
            for i, frase in ids.items():
                expr = i if "(" in i else f"document.getElementById('{i}').textContent.trim()"   # um id ou uma expressão
                self.assertEqual(p.js(expr), en[frase], i)
            texto = p.js("document.body.innerText")
            for frase in ausentes:
                self.assertNotIn(frase, texto)
            self.assertNotIn("${", texto)
            self.assertEqual(p.js("IDIOMA.num(1234.5, 1)"), "1234.5")
            self.assertEqual(p.erros, [])
            p.pg.click("#manual-abrir")
            p.pg.wait_for_url("**/app/manual.html**")
            esperar(lambda: p.js("() => !!document.querySelector('#manual-texto h1')"), msg="o capítulo não apareceu")
            self.assertIn(capitulo, p.js("document.querySelector('#manual-capitulos a[aria-current=page]').href"))
            self.assertEqual(p.js("document.querySelector('#manual-texto h1').textContent.trim()"), titulo)
            self.assertFalse(p.js("!!document.getElementById('manual-nota-traducao')"))
        finally:
            p.fechar()

    def test_gnss_em_ingles(self):
        pid = AMB.projeto("ensaio_gnss_en", epsg=3763)
        self._pagina_em_ingles(f"/app/gnss.html?projeto={pid}", {"btn-importar": "Importar RINEX…"},
                               ("Sessões GNSS", "Importar RINEX"), "gnss", "GNSS")

    def test_redes_em_ingles(self):
        pid = AMB.projeto("ensaio_redes_en", epsg=3763)
        self._pagina_em_ingles(f"/app/redes.html?projeto={pid}", {"btn-nova": "Nova rede"},
                               ("Nova rede", "Escolha uma rede"), "redes", "Networks")

    def test_voos_em_ingles(self):
        self._pagina_em_ingles("/app/voos.html", {"ver-tudo": "Ver tudo", "novo-escolher": "Escolher pasta…"},
                               ("Ver tudo", "Novo projeto"), "voos", "Flight Planner")

    def test_projeto_em_ingles(self):
        pid = AMB.projeto("ensaio_projeto_en", epsg=3763)
        self._pagina_em_ingles(f"/app/projeto.html?projeto={pid}", {"btn-acr-nuvem": "Acrescentar", "ir-visualizador": "Abrir no visualizador"},
                               ("Nuvens de pontos", "Abrir no visualizador"), "projeto", "Project")

    def test_visualizador_em_ingles(self):
        pid = AMB.projeto("ensaio_visualizador_en", epsg=3763)
        self._pagina_em_ingles(f"/app/visualizador.html?projeto={pid}", {"document.getElementById('vz-contexto').firstChild.textContent.trim()": "Visualizador",
                                "document.querySelector('[role=tabpanel][data-aba=camadas] .titulo-painel').textContent.trim()": "Camadas e vista"},
                               ("Camadas e vista", "Grupos de pontos"), "visualizador", "3D Viewer")

    def test_registo_em_ingles(self):
        pid = AMB.projeto("ensaio_registo_en", epsg=3763)
        self._pagina_em_ingles(f"/app/registo.html?projeto={pid}", {"document.getElementById('vz-contexto').firstChild.textContent.trim()": "Registo",
                                "document.querySelector('[role=tabpanel][data-aba=camadas] .titulo-painel').textContent.trim()": "Camadas e vista"},
                               ("Registo e georreferenciação", "Camadas e vista"), "registo", "Registration")

    def test_fotogrametria_em_ingles(self):
        pid = AMB.projeto("ensaio_foto_en", epsg=3763)
        self._pagina_em_ingles(f"/app/fotogrametria.html?projeto={pid}", {"mk-outro": "Ponto seguinte"},
                               ("Escolher a pasta das fotos", "Pontos de apoio"), "fotogrametria", "Photogrammetry")

    def test_biblioteca_em_ingles(self):
        self._pagina_em_ingles("/app/regras.html", {"btn-codigos": "Códigos de pontos", "btn-estilos": "Estilos"},
                               ("Códigos de pontos", "Camadas padrão"), "biblioteca", "Library")

    def test_layout_em_ingles(self):
        pid = AMB.projeto("ensaio_layout_en", epsg=3763)
        self._pagina_em_ingles(f"/app/layout.html?projeto={pid}", {"btn-gravar": "Guardar", "b-duplicar-lay": "Duplicar"},
                               ("Guardar", "Abrir pasta"), "layout", "Layout")

    def test_pagina_em_pt_pt_igual(self):
        p = Pagina("/app/inicio.html")
        try:
            self.assertEqual(p.erros, [])
            self.assertEqual(p.js("document.querySelector('h1').textContent.trim()"), "Nuvens e projetos")
            self.assertEqual(p.js("document.documentElement.lang"), "pt")
            self.assertEqual(p.js("IDIOMA.atual"), "pt-PT")
        finally:
            p.fechar()


class RedesPagina(unittest.TestCase):
    """Separador Redes (redes.html): a rede aparece, ajusta-se, muda-se um estado e cola-se uma leitura."""

    def test_redes(self):
        import redes
        import test_redes
        import projeto_dados
        pid = AMB.projeto("ensaio_redes_pagina", epsg=3763)
        cod, r = redes.tratar_post("/api/redes/rede", {"projeto": pid, "rede": test_redes._rede_ensaio()})
        self.assertEqual(cod, 200, r)
        arq = projeto_dados.pasta(pid) / "redes" / "redes.json"
        ler = lambda: json.loads(arq.read_text("utf-8"))["redes"][0]  # noqa: E731
        p = Pagina(f"/app/redes.html?projeto={pid}")
        esperar(lambda: "Ensaio" in p.js("() => document.getElementById('lista-redes').textContent"), msg="a rede não aparece")
        self.assertEqual(p.js("() => document.getElementById('aba-redes').getAttribute('aria-current')"), "page")
        p.js("() => document.getElementById('btn-ajustar').click()")
        esperar(lambda: "σ₀" in p.js("() => document.getElementById('painel').textContent"), msg="sem o resultado do ajuste")
        p.js("""() => { const s = document.querySelector('select[data-estado="A"]'); s.value = 'ponderado';
                s.dispatchEvent(new Event('change', { bubbles: true })); }""")
        esperar(lambda: next(q for q in ler()["pontos"] if q["nome"] == "A")["estado"] == "ponderado",
                msg="o estado do ponto não ficou gravado")
        p.js("""() => { const t = document.querySelector('table[data-leituras="S1"]'); const dt = new DataTransfer();
                dt.setData('text/plain', 'P9\t10.0000\t100.0000\t50.000'); const i = t.querySelector('input');
                i.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }""")
        esperar(lambda: any(l["ponto"] == "P9" and l["d"] == 50.0 and l["hz"] == 10.0
                            for l in next(e for e in ler()["estacoes"] if e["id"] == "S1")["leituras"]),
                msg="a leitura colada não ficou gravada")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_testar_fixos(self):
        """Testar fixos: o C com 10 cm de erro aparece marcado na tabela; a dica do prisma aparece nas suspeitas."""
        import redes
        import test_redes
        pid = AMB.projeto("ensaio_redes_fixos_pagina", epsg=3763)
        rede = test_redes._rede_ensaio(test_redes._visadas_p4(), conhecidos=("A", "B", "C", "S1"))
        next(q for q in rede["pontos"] if q["nome"] == "C")["e"] += 0.10
        test_redes._leit(rede, "S3", "P4")["hp"] = 2.0
        cod, r = redes.tratar_post("/api/redes/rede", {"projeto": pid, "rede": rede})
        redes.tratar_post("/api/redes/ajustar", {"projeto": pid, "id": r["rede"]["id"]})
        p = Pagina(f"/app/redes.html?projeto={pid}")
        esperar(lambda: "Ensaio" in p.js("() => document.getElementById('lista-redes').textContent"), msg="a rede não aparece")
        p.js("() => document.querySelector('#lista-redes [data-id], #lista-redes li, #lista-redes div')?.click()")
        esperar(lambda: p.js("() => !!document.getElementById('btn-fixos')"), msg="sem o botão Testar fixos")
        self.assertIn("fecha com prisma", p.js("() => document.getElementById('painel').textContent"))
        p.js("() => document.getElementById('btn-fixos').click()")
        esperar(lambda: p.js("() => !!document.getElementById('tabela-fixos')"), msg="sem a tabela do teste dos fixos")
        linhas = p.js("() => [...document.querySelectorAll('#tabela-fixos tr.mal td:first-child')].map(t => t.textContent)")
        self.assertEqual(linhas, ["C"])
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_comparar(self):
        """Comparar…: a tabela e o resumo aparecem (o ficheiro entra pelo caminho, sem a janela de escolher)."""
        import tempfile
        import redes
        import test_redes
        pid = AMB.projeto("ensaio_redes_comparar_pagina", epsg=3763)
        cod, r = redes.tratar_post("/api/redes/rede", {"projeto": pid, "rede": test_redes._rede_ensaio()})
        redes.tratar_post("/api/redes/ajustar", {"projeto": pid, "id": r["rede"]["id"]})
        f = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "entregues.txt"
        f.write_text("z1,1200.010,1050.000,51.000\nP3,1450.000,1050.000,54.000\n", "utf-8")
        p = Pagina(f"/app/redes.html?projeto={pid}")
        esperar(lambda: p.js("() => !!document.getElementById('btn-comparar')"), msg="sem o botão Comparar")
        p.js("""(c) => { const f0 = window.fetch; window.fetch = (u, o) => {
                  if (String(u).includes('/api/redes/comparar')) { const b = JSON.parse(o.body); b.caminho = c; o = Object.assign({}, o, { body: JSON.stringify(b) }); }
                  return f0(u, o); }; }""", str(f))
        p.js("() => document.getElementById('btn-comparar').click()")
        esperar(lambda: p.js("() => !!document.getElementById('tabela-comparar')"), msg="sem a tabela da comparação")
        texto = p.js("() => document.getElementById('painel').textContent")
        self.assertIn("pelo mais perto", texto)
        self.assertIn("2 ponto(s)", p.js("() => document.getElementById('comparar-resumo').textContent"))
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_monografias(self):
        import redes
        import test_redes
        import projeto_dados
        pid = AMB.projeto("ensaio_redes_mono_pagina", epsg=3763)
        cod, r = redes.tratar_post("/api/redes/rede", {"projeto": pid, "rede": test_redes._rede_ensaio()})
        redes.tratar_post("/api/redes/ajustar", {"projeto": pid, "id": r["rede"]["id"]})
        arq = projeto_dados.pasta(pid) / "redes" / "redes.json"
        p = Pagina(f"/app/redes.html?projeto={pid}")
        esperar(lambda: "Ensaio" in p.js("() => document.getElementById('lista-redes').textContent"), msg="a rede não aparece")
        p.js("() => document.getElementById('btn-monografias').click()")
        esperar(lambda: p.js("() => !!document.querySelector('#mono-vertices tr[data-v=\"S1\"]')"), msg="sem a lista dos vértices")
        self.assertIn("sem fotografias", p.js("() => document.getElementById('mono-vertices').textContent"))
        p.js("""() => { const i = document.querySelector('input[data-mono="titulo"]'); i.value = 'Caderno A28';
                i.dispatchEvent(new Event('input', { bubbles: true })); }""")
        esperar(lambda: json.loads(arq.read_text("utf-8")).get("monografias", {}).get("titulo") == "Caderno A28",
                msg="o título não ficou gravado")
        p.js("""() => { const c = document.querySelector('#mono-vertices tr[data-v="P1"] input[type=checkbox]'); c.checked = false;
                c.dispatchEvent(new Event('change', { bubbles: true })); }""")
        esperar(lambda: "P1" in json.loads(arq.read_text("utf-8"))["monografias"].get("tirar", []), msg="tirar não ficou gravado")
        self.assertEqual(p.erros, [])
        p.fechar()


class GnssPagina(unittest.TestCase):
    """Separador GNSS (gnss.html): sessão importada, cabeçalho, estações sugeridas e marcar/desmarcar; verificação,
    opções de processamento e IBGE-PPP. A verificação (rnx2rtkp + efemérides) troca-se por uma série inventada."""

    def setUp(self):
        import gnss
        import test_gnss_opcoes as TO
        self.movimento = False

        def falsa(sessao, pasta, abrir_url=None):
            mov = (lambda i: (0.0, 0.0) if i < 120 else (80.0, 0.0)) if self.movimento else (lambda i: (0.0, 0.0))
            r = gnss.gnss_verificar.analisar(TO._serie(360, mov), 10)
            r["feita"] = "2026-11-12T12:00:00"
            return r
        self.orig_verificar = gnss.gnss_verificar.verificar
        gnss.gnss_verificar.verificar = falsa

    def tearDown(self):
        import gnss
        gnss.gnss_verificar.verificar = self.orig_verificar

    def test_verificacao_opcoes(self):
        import tempfile
        import test_gnss
        import gnss
        import projeto_dados
        test_gnss._rbmc_ensaio()
        self.movimento = True
        pid = AMB.projeto("ensaio_gnss_opcoes_pagina", epsg=31983)
        rinex = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "base01.rnx"
        rinex.write_text(test_gnss._rinex3(), "ascii")
        gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(rinex)})
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        sessao = lambda: json.loads(arq.read_text("utf-8"))["sessoes"][0]  # noqa: E731
        p = Pagina(f"/app/gnss.html?projeto={pid}")
        esperar(lambda: p.js("() => !!document.getElementById('btn-verificar')"), msg="sem o botão Verificar")
        p.pg.click("#btn-verificar")
        painel = "() => document.getElementById('painel').textContent"
        esperar(lambda: "mexeu-se" in p.js(painel), msg="a verificação não aparece")
        self.assertTrue(p.js("() => !!document.querySelector('svg.grafico')"))
        self.assertEqual(p.js("() => document.querySelectorAll('[data-periodo]').length"), 2)
        self.assertIn("Automático", p.js("() => document.querySelector('#opcoes-det summary').textContent"))
        p.pg.click("[data-periodo]")
        esperar(lambda: (sessao().get("opcoes") or {}).get("inicio") == "2026-11-12T10:00:00", msg="o período não ficou como janela")
        esperar(lambda: p.js("() => document.getElementById('opcoes-det').open"), msg="as opções não abriram")
        self.assertIn("Personalizadas", p.js("() => document.querySelector('#opcoes-det summary').textContent"))
        p.pg.select_option("#op-ionosfera", "dual-freq")
        esperar(lambda: sessao()["opcoes"]["ionosfera"] == "dual-freq", msg="a ionosfera não ficou gravada")
        p.pg.click("#op-sis-auto")
        esperar(lambda: sessao()["opcoes"]["sistemas"] == ["G"], msg="as constelações não ficaram gravadas")
        p.pg.click("[data-sis=E]")
        esperar(lambda: sessao()["opcoes"]["sistemas"] == ["G", "E"], msg="o Galileo não ficou gravado")
        p.pg.click("#op-ignorar")
        esperar(lambda: sessao()["opcoes"]["ignorar_movimento"] is True, msg="o \"calcular mesmo assim\" não ficou gravado")
        p.pg.click("#op-repor")
        esperar(lambda: sessao()["opcoes"]["ionosfera"] == "auto" and sessao()["opcoes"]["inicio"] is None,
                msg="repor o automático não resultou")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_rovers(self):
        import gnss_coord as C
        import projeto_dados
        pid = AMB.projeto("ensaio_gnss_rovers", epsg=31983)
        pasta = projeto_dados.pasta(pid) / "gnss"
        pasta.mkdir(parents=True, exist_ok=True)
        bx = C.geod_para_ecef(-22.45, -46.82, 670.0)
        lat, lon, h = C.ecef_para_geod(*bx)
        e, n = C.projetar(lat, lon, 31983)
        cab = lambda ini, fim: {"inicio": ini, "fim": fim, "lat": lat, "lon": lon, "h": h, "marcador": "A"}  # noqa: E731
        base = {"id": "b1", "nome": "A", "ficheiro": "brutos/base.24o", "cabecalho": cab("2024-06-04T12:00:00", "2024-06-04T18:00:00"),
                "estacoes": [], "descargas": [], "base": {"xyz": list(bx), "lat": lat, "lon": lon, "h": h, "e": e, "n": n,
                "epsg": 31983, "referencial": "SIRGAS2000 (2000,4)", "sigma_enu": [0.003, 0.003, 0.006], "vetores": [],
                "ajuste": {"residuos": []}}}
        rover = {"id": "r1", "nome": "04061561", "ficheiro": "brutos/r.24o", "cabecalho": cab("2024-06-04T13:00:00", "2024-06-04T13:10:00"),
                 "papel": "rover", "base_id": "b1", "estacoes": [], "descargas": [],
                 "rover": {"dxyz": [100.0, 0.0, 0.0], "cov": [[1e-4, 0, 0], [0, 1e-4, 0], [0, 0, 1e-4]], "q": 1, "ratio": 8.0,
                           "ns": 9, "solucao": "fase", "comprimento_m": 100.0, "avisos": [], "opcoes": {},
                           "janela": {"inicio": "2024-06-04T13:00:00", "fim": "2024-06-04T13:10:00", "duracao_s": 600}}}
        arq = pasta / "gnss.json"
        arq.write_text(json.dumps({"versao": 1, "sessoes": [base, rover]}), "utf-8")
        sessoes = lambda: {s["id"]: s for s in json.loads(arq.read_text("utf-8"))["sessoes"]}  # noqa: E731
        p = Pagina(f"/app/gnss.html?projeto={pid}")
        painel = "() => document.getElementById('painel').textContent"
        esperar(lambda: "Pontos (rovers)" in p.js(painel), msg="sem a tabela dos pontos na base")
        self.assertTrue(p.js("() => !!document.querySelector('.sessao.rover')"))
        self.assertIn("04061561", p.js("() => document.getElementById('painel').querySelector('[data-ir]').textContent"))
        p.pg.select_option("#s-coord-rovers", "ppp")
        esperar(lambda: sessoes()["b1"].get("coord_rovers") == "ppp", msg="a escolha da coordenada não ficou gravada")
        esperar(lambda: "ainda não tem essa coordenada" in p.js(painel), msg="sem o aviso da coordenada em falta")
        p.pg.select_option("#s-coord-rovers", "auto")
        esperar(lambda: sessoes()["b1"].get("coord_rovers") == "auto", msg="o automático não ficou gravado")
        p.pg.click("[data-ir]")
        esperar(lambda: "Processar o rover" in p.js(painel), msg="o painel do rover não aparece")
        self.assertNotIn("Estações de referência", p.js(painel))
        self.assertIn("fixa", p.js(painel))
        p.pg.select_option("#s-papel", "base")
        esperar(lambda: "papel" not in sessoes()["r1"], msg="mudar o papel não ficou gravado")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_satelites_cortes(self):
        import tempfile
        import gnss
        import projeto_dados
        import test_gnss_satelites as TS
        pid = AMB.projeto("ensaio_gnss_satelites_pagina", epsg=31983)
        f = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "rov.rnx"
        f.write_text(TS.rinex(salto_em=30), "ascii")
        sid = gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(f)})[1]["sessao"]["id"]
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        cortes = lambda: (json.loads(arq.read_text("utf-8"))["sessoes"][0].get("opcoes") or {}).get("cortes") or []  # noqa: E731
        p = Pagina(f"/app/gnss.html?projeto={pid}")
        esperar(lambda: p.js("() => !!document.querySelector('#sat-grafico [data-sat=G02]')"), msg="o gráfico dos satélites não aparece")
        self.assertEqual(p.js("() => document.querySelectorAll('#sat-grafico line[stroke=\"#fff\"]').length"), 1)   # o salto
        p.pg.click("#sat-grafico [data-sat=G02]")
        esperar(lambda: cortes() == [{"sat": "G02", "inicio": None, "fim": None}], msg="tirar o G02 não ficou gravado")
        esperar(lambda: p.js("() => !!document.querySelector('#sat-grafico [data-corte]')"), msg="o corte não se desenha")
        caixa = p.js("() => { const r = document.getElementById('sat-grafico').getBoundingClientRect(); return [r.x, r.y, r.width]; }")
        k = caixa[2] / 340
        y = caixa[1] + (4 + 4) * k                            # linha do G01
        p.pg.mouse.move(caixa[0] + 100 * k, y)
        p.pg.mouse.down()
        p.pg.mouse.move(caixa[0] + 200 * k, y, steps=5)
        p.pg.mouse.up()
        esperar(lambda: len(cortes()) == 2, msg="arrastar não criou o corte")
        c = next(x for x in cortes() if x["sat"] == "G01")
        self.assertTrue(c["inicio"] < c["fim"])
        self.assertIn("2 cortes", p.js("() => document.getElementById('painel').textContent"))
        p.pg.click("#sat-limpar")
        esperar(lambda: cortes() == [], msg="tirar os cortes não resultou")
        p.pg.click("#sat-doca")                                # abrir em baixo, maior
        esperar(lambda: p.js("() => !!document.querySelector('#sat-doca-el:not([hidden]) #sat-grafico [data-sat=G02]')"), msg="a doca não abre")
        self.assertGreater(p.js("() => document.getElementById('sat-grafico').getBoundingClientRect().width"), 400)
        p.pg.click("#sat-doca-el [data-sat=G02]")
        esperar(lambda: cortes() == [{"sat": "G02", "inicio": None, "fim": None}], msg="cortar na doca não ficou gravado")
        esperar(lambda: p.js("() => !!document.querySelector('#sat-doca-el:not([hidden]) [data-corte]')"), msg="a doca não se redesenha")
        p.pg.click("#sat-doca-fechar")
        esperar(lambda: p.js("() => document.getElementById('sat-doca-el').hidden && !!document.querySelector('#painel #sat-grafico')"), msg="fechar a doca não volta ao painel")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_rtk_e_saidas(self):
        import projeto_dados
        import gnss
        import test_gnss_rtk as TR
        TR.AMB = AMB
        caso = TR.GnssRtkRotas()
        pid, pasta, csv = caso._projeto("ensaio_gnss_rtk_pagina")
        gnss.tratar_post("/api/gnss/rtk/importar", {"projeto": pid, "caminhos": [str(csv)]})
        p = Pagina(f"/app/gnss.html?projeto={pid}")
        painel = "() => document.getElementById('painel').textContent"
        esperar(lambda: "rtk.csv" in p.js("() => document.getElementById('lista-rtk').textContent"), msg="o levantamento RTK não aparece")
        p.pg.click("#lista-rtk .sessao")
        esperar(lambda: "Grupo 2" in p.js(painel), msg="o painel do RTK não aparece")
        self.assertIn("Sem translação", p.js(painel))                  # o grupo da estação a 47 km
        self.assertEqual(p.js("() => document.querySelectorAll('select[data-grupo]')[1].value"), "b1")
        p.pg.select_option("select[data-grupo='1']", "")
        esperar(lambda: p.js("() => (document.getElementById('painel').textContent.match(/Sem translação/g) || []).length") == 2,
                msg="escolher sem translação não resultou")
        p.pg.click("#btn-saidas")
        # o Z das saídas: muda, grava-se e volta à altura elipsoidal
        p.pg.select_option("#sai-cota", "H")
        esperar(lambda: json.loads((projeto_dados.pasta(pid) / "gnss" / "gnss.json").read_text("utf-8")).get("cota_saida") == "H", msg="não gravou a cota")
        self.assertEqual(p.js("() => document.getElementById('sai-cota').value"), "H")
        p.pg.select_option("#sai-cota", "h")
        esperar(lambda: json.loads((projeto_dados.pasta(pid) / "gnss" / "gnss.json").read_text("utf-8")).get("cota_saida") == "h", msg="não gravou a cota")
        esperar(lambda: "Pontos finais" in p.js(painel) and "PG6" in p.js(painel), msg="os pontos finais não aparecem")
        p.pg.click("#sai-pontos")
        esperar(lambda: "pontos enviados" in p.js("() => document.getElementById('avisos').textContent"), msg="o envio não avisou")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_gnss(self):
        import tempfile
        import test_gnss
        import gnss
        import projeto_dados
        test_gnss._rbmc_ensaio()
        pid = AMB.projeto("ensaio_gnss_pagina", epsg=31983)
        rinex = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "base01.rnx"
        rinex.write_text(test_gnss._rinex3(), "ascii")
        cod, r = gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(rinex)})
        self.assertEqual(cod, 200, r)
        p = Pagina(f"/app/gnss.html?projeto={pid}")
        esperar(lambda: "BASE01" in p.js("() => document.getElementById('lista-sessoes').textContent"), msg="a sessão não aparece")
        painel = "() => document.getElementById('painel').textContent"
        esperar(lambda: "BRAZ" in p.js(painel), msg="sem a estação sugerida")
        self.assertIn("-15°56'", p.js(painel))
        self.assertIn("TRIMBLE R10", p.js(painel))
        self.assertEqual(p.js("() => document.getElementById('aba-gnss').getAttribute('aria-current')"), "page")
        p.js("() => { const c = document.querySelector('input[data-est=\"RBMC:BRAZ\"]'); c.checked = false; c.dispatchEvent(new Event('change')); }")
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        esperar(lambda: [e["codigo"] for e in json.loads(arq.read_text("utf-8"))["sessoes"][0]["estacoes"]] == ["XXXX"],
                msg="desmarcar o BRAZ não ficou gravado")
        self.assertEqual(p.erros, [])
        p.fechar()


    def test_base(self):
        import tempfile
        import test_gnss
        import test_gnss_base
        import gnss
        import projeto_dados
        test_gnss._rbmc_ensaio()
        pid = AMB.projeto("ensaio_gnss_base_pagina", epsg=31983)
        rinex = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "base01.rnx"
        rinex.write_text(test_gnss._rinex3(), "ascii")
        s = gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(rinex)})[1]["sessao"]
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        d = json.loads(arq.read_text("utf-8"))
        d["sessoes"][0]["descargas"] = [{"tipo": "estacao", "rede": "RBMC", "codigo": "BRAZ", "nome": "braz.rnx.gz", "estado": "ok"},
                                        {"tipo": "efemerides", "nome": "BRDC.rnx.gz", "estado": "ok"}]
        arq.write_text(json.dumps(d), "utf-8")
        base = test_gnss_base._base_inventada()
        base["janela"] = {"inicio": "2026-11-12T10:00:00", "fim": "2026-11-12T12:00:00", "duracao_s": 7200}
        orig = gnss.gnss_base.processar
        gnss.gnss_base.processar = lambda sessao, pasta, epsg=None: base
        try:
            p = Pagina(f"/app/gnss.html?projeto={pid}")
            esperar(lambda: p.js("() => !!document.getElementById('btn-processar') && !document.getElementById('btn-processar').disabled"),
                    msg="sem o botão Processar a base")
            p.pg.click("#btn-processar")
            painel = "() => document.getElementById('painel').textContent"
            esperar(lambda: "σ₀" in p.js(painel), msg="o resultado não aparece")
            texto = p.js(painel)
            for x in ("BRAZ", "XXXX", "flutuante", "0,581", "191234,568"):
                self.assertIn(x, texto)
            self.assertTrue(p.js("() => !!document.getElementById('btn-relatorio')"))
            o_partes, pedidos = gnss.gnss_partes.calcular, []             # controlo por partes
            gnss.gnss_partes.calcular = lambda s, pasta, metodo, epsg=None: pedidos.append(metodo) or gnss.gnss_partes.resumir([
                {"inicio": "2026-11-12T10:00:00", "fim": "2026-11-12T11:00:00", "e": 0.03, "n": 0.0, "h": 0.01, "fixos": 1, "vetores": 2},
                {"inicio": "2026-11-12T11:00:00", "fim": "2026-11-12T12:00:00", "e": 0.0, "n": 0.04, "h": -0.01, "fixos": 2, "vetores": 2}])
            try:
                p.pg.click("[data-partes=base]")
                esperar(lambda: "até 5,0 cm em planta e 2,0 cm em altura" in p.js(painel), msg="o controlo por partes não aparece")
                self.assertIn("10:00–11:00", p.js(painel))
                self.assertEqual(pedidos, ["base"])
            finally:
                gnss.gnss_partes.calcular = o_partes
            for campo, valor in (("antes-e", "191234"), ("antes-n", "8235678"), ("antes-h", "1105.5")):
                p.pg.fill(f"#{campo}", valor)
                p.pg.dispatch_event(f"#{campo}", "change")
            esperar(lambda: json.loads(arq.read_text("utf-8"))["sessoes"][0].get("antes") == {"e": 191234.0, "n": 8235678.0, "h": 1105.5},
                    msg="a posição usada no campo não ficou gravada")
            self.assertEqual(p.erros, [])
            p.fechar()
        finally:
            gnss.gnss_base.processar = orig


    def test_preparar_sozinho(self):
        """Ao abrir, a página descarrega o que falta; se falhar mostra a razão e Tentar de novo; pronto, a faixa sai."""
        import gnss, threading
        P, tem, rede = gnss.gnss_preparar, {"rnx2rtkp", "crx2rnx", "rbmc", "vemos", "geoide", "convbin", "renep"}, [False]
        orig = (P.ferramentas, P.preparar_falta)
        self.addCleanup(lambda: (setattr(P, "ferramentas", orig[0]), setattr(P, "preparar_falta", orig[1])))
        P.ferramentas = lambda: {k: k in tem for k in ("rnx2rtkp", "convbin", "crx2rnx", "antex", "rbmc", "renep", "vemos", "geoide")}

        visto = threading.Event()   # a descarga simulada só acaba depois de se ver a faixa
        self.addCleanup(visto.set)

        def falso():
            visto.wait(30)
            if rede[0]:
                tem.add("antex")
            return {"falta": [] if rede[0] else ["antex"], "erros": {} if rede[0] else {"antex": "sem rede <b>"}}
        P.preparar_falta = falso
        pid = AMB.projeto("ensaio_gnss_preparar", epsg=31983)
        p = Pagina(f"/app/gnss.html?projeto={pid}")
        faixa = "() => { const f = document.getElementById('faixa-preparar'); return f.hidden ? '' : f.textContent; }"
        esperar(lambda: "A descarregar" in p.js(faixa), msg="não começou sozinha")
        visto.set()
        esperar(lambda: "sem rede <b>" in p.js(faixa), msg="não mostra a razão")
        self.assertIn("ANTEX", p.js(faixa))
        self.assertNotIn("RTKLIB", p.js(faixa))
        rede[0] = True
        p.pg.click("#btn-preparar")
        esperar(lambda: p.js(faixa) == "", msg="a faixa não saiu")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_coordenada_conhecida(self):
        """Escrever a coordenada da base sem processar nada: fixa-se, o rover segue-a e um engano grande avisa."""
        import numpy as np
        import projeto_dados
        import test_gnss
        import test_gnss_rede
        test_gnss._rbmc_ensaio()
        pid = AMB.projeto("ensaio_gnss_conhecida", epsg=31983)
        ss, certo = test_gnss_rede.bases_ensaio()
        b0 = ss[0].pop("base")
        ss[1].pop("base")
        ss[0]["cabecalho"].update(lat=b0["lat"], lon=b0["lon"], h=b0["h"])
        ss[1].update(papel="rover", base_id="a", rover={"dxyz": list(certo["b"] - certo["a"]), "cov": (np.eye(3) * 1e-6).tolist(), "q": 1,
                                                        "solucao": "fase", "ratio": 9.0, "comprimento_m": 3000.0, "ns": 9})
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        arq.parent.mkdir(parents=True, exist_ok=True)
        arq.write_text(json.dumps({"versao": 1, "sessoes": ss}), "utf-8")
        gravada = lambda: json.loads(arq.read_text("utf-8"))["sessoes"][0].get("fixa")  # noqa: E731
        p = Pagina(f"/app/gnss.html?projeto={pid}")
        bloco = "() => document.getElementById('bloco-fixa')?.textContent || ''"
        esperar(lambda: "EPSG 31983" in p.js(bloco), msg="não diz o sistema")
        p.pg.fill("#fixa-e", f"{b0['e'] + 5000:.3f}")
        p.pg.fill("#fixa-n", f"{b0['n']:.3f}")
        p.pg.fill("#fixa-z", f"{b0['h']:.3f}")
        p.pg.click("#btn-fixar")
        esperar(lambda: "Confira a coordenada" in p.js(bloco), msg="não avisou do engano de 5 km")
        p.pg.fill("#fixa-e", f"{b0['e']:.3f}")
        p.pg.click("#btn-fixar")
        esperar(lambda: gravada() and abs(gravada()["e"] - b0["e"]) < 0.002 and "Confira a coordenada" not in p.js(bloco), msg="não corrigiu")
        self.assertEqual(p.js("() => document.getElementById('s-coord-rovers').value"), "fixa")
        self.assertFalse(p.js("() => document.getElementById('btn-rovers').disabled"))
        p.pg.click("#btn-soltar")
        esperar(lambda: gravada() is None, msg="não soltou")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_rede_de_bases(self):
        """Ajustar em rede: mostra o antes e depois, só muda as bases ao aceitar e volta atrás."""
        import gnss_rede
        import projeto_dados
        import test_gnss_rede
        pid = AMB.projeto("ensaio_gnss_rede", epsg=31983)
        import test_gnss
        ss, certo = test_gnss_rede.bases_ensaio(((0, 0, 0), (0.5, 0, 0), (-3000, 0, 0)), ((10, 12), (10, 12), (15, 17)))
        for s in ss:
            s["base"]["rede"] = "RBMC"
            s["cabecalho"].update(lat=s["base"]["lat"], lon=s["base"]["lon"])
            for v in s["base"]["vetores"]:
                v["estacao_xyz"] = list(test_gnss.BRAZ)
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        arq.parent.mkdir(parents=True, exist_ok=True)
        arq.write_text(json.dumps({"versao": 1, "sessoes": ss}), "utf-8")
        usos = lambda: [s.get("coord_rovers") for s in json.loads(arq.read_text("utf-8"))["sessoes"]]  # noqa: E731
        orig, gnss_rede.gnss_rover.processar = gnss_rede.gnss_rover.processar, test_gnss_rede.rover_falso(certo)
        try:
            p = Pagina(f"/app/gnss.html?projeto={pid}")
            esperar(lambda: p.js("() => !document.getElementById('btn-rede').hidden"), msg="sem o botão da rede")
            p.pg.click("#btn-rede")
            p.pg.check("[data-mesmo='b|c']")
            p.pg.click("#btn-rede-ajustar")
            esperar(lambda: p.js("() => !!document.getElementById('rede-bases')"), msg="sem o resultado")
            self.assertTrue(p.js("() => !!document.getElementById('rede-mau')"))
            u = json.loads(arq.read_text("utf-8"))["rede"]
            self.assertEqual((len(u["bases"]), len(u["reocupacoes"]), u["bases"][1]["xyz"] == u["bases"][2]["xyz"]), (3, 1, True))
            self.assertTrue(p.js("() => !!document.getElementById('btn-rede-relatorio')"))
            self.assertEqual(usos(), [None] * 3)
            p.pg.click("#btn-rede-aceitar")
            esperar(lambda: usos() == ["rede"] * 3, msg="não aceitou")
            p.pg.click("#btn-rede-anular")
            esperar(lambda: usos() == ["auto"] * 3, msg="não voltou atrás")
            p.fechar()
        finally:
            gnss_rede.gnss_rover.processar = orig

    def test_satelites_suspeitos(self):
        """Os cortes sugeridos: experimenta (sem gravar), mostra a comparação e, ao aplicar, processa com eles."""
        import copy
        import tempfile
        import test_gnss
        import test_gnss_base
        import gnss
        import gnss_opcoes
        import projeto_dados
        test_gnss._rbmc_ensaio()
        pid = AMB.projeto("ensaio_gnss_suspeitos", epsg=31983)
        rinex = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "base01.rnx"
        rinex.write_text(test_gnss._rinex3(), "ascii")
        gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(rinex)})
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"

        def base(sessao, pasta=None, epsg=None):
            b = copy.deepcopy(test_gnss_base._base_inventada())
            o = gnss_opcoes.normalizar({}, sessao.get("opcoes"))
            limpo = bool(o["cortes"])
            b["opcoes_sessao"], b["processada"] = o, "2026-12-22T11:00:00" if limpo else "2026-12-22T10:00:00"
            for v, r in zip(b["vetores"], b["ajuste"]["residuos"]):
                v["q"], r["enu"] = 1, [0.02 if limpo else 0.2, 0, 0]
            b["n"] += 0.05 if limpo else 0
            b["sugestoes"] = [] if limpo else [{"sat": "G07", "inicio": None, "fim": None, "razoes": ["fase", "saltos"]}]
            return b
        d = json.loads(arq.read_text("utf-8"))
        d["sessoes"][0]["base"] = base(d["sessoes"][0])
        arq.write_text(json.dumps(d), "utf-8")
        orig, gnss.gnss_base.processar = gnss.gnss_base.processar, base
        try:
            p = Pagina(f"/app/gnss.html?projeto={pid}")
            bloco = "() => document.getElementById('sugestoes-cortes')?.textContent || ''"
            esperar(lambda: "G07" in p.js(bloco), msg="sem os satélites suspeitos")
            p.pg.click("#btn-ensaiar-cortes")
            esperar(lambda: "recomenda-se aplicar" in p.js(bloco), msg="sem a comparação")
            for x in ("20,0 cm", "2,0 cm", "0,0 / 5,0 / 0,0 cm"):
                self.assertIn(x, p.js(bloco))
            self.assertEqual(json.loads(arq.read_text("utf-8"))["sessoes"][0]["base"]["processada"], "2026-12-22T10:00:00")
            p.pg.click("#btn-aplicar-cortes")
            esperar(lambda: json.loads(arq.read_text("utf-8"))["sessoes"][0]["base"]["processada"] == "2026-12-22T11:00:00", msg="não aplicou")
            s = json.loads(arq.read_text("utf-8"))["sessoes"][0]
            self.assertEqual([c["sat"] for c in s["opcoes"]["cortes"]], ["G07"])
            esperar(lambda: p.js(bloco) == "", msg="o bloco não saiu")
            p.fechar()
        finally:
            gnss.gnss_base.processar = orig

    def test_orbitas_finais(self):
        """Um PPP com as rápidas avisa quando as finais saem; ao calcular de novo diz quanto mudou e o aviso sai."""
        import copy
        import tempfile
        import test_gnss
        import test_gnss_base
        import gnss
        import projeto_dados
        test_gnss._rbmc_ensaio()
        pid = AMB.projeto("ensaio_gnss_finais", epsg=31983)
        rinex = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "base01.rnx"
        rinex.write_text(test_gnss._rinex3(), "ascii")
        gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(rinex)})
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        d = json.loads(arq.read_text("utf-8"))
        d["sessoes"][0]["ppp"] = test_gnss_base._ppp_inventado()
        arq.write_text(json.dumps(d), "utf-8")

        def novo(sessao, pasta, epsg=None):
            q = copy.deepcopy(test_gnss_base._ppp_inventado())
            q["n"] += 0.012
            for x in q["produtos"]:
                x["qualidade"] = "final"
            return q
        orig, sairam = gnss.gnss_ppp.processar, gnss.gnss_descargas.finais_sairam
        gnss.gnss_ppp.processar, gnss.gnss_descargas.finais_sairam = novo, lambda produtos: True
        try:
            p = Pagina(f"/app/gnss.html?projeto={pid}")
            esperar(lambda: p.js("() => !!document.getElementById('btn-finais')"), msg="sem o aviso das finais")
            self.assertIn("órbitas finais disponíveis", p.js("() => document.getElementById('lista-sessoes').textContent"))
            p.pg.click("#btn-finais")
            esperar(lambda: "o PPP mudou 0,0 / 1,2 / 0,0 cm" in p.js("() => document.body.textContent"), msg="não diz quanto mudou")
            self.assertFalse(p.js("() => !!document.getElementById('btn-finais')"))
            self.assertNotIn("órbitas finais disponíveis", p.js("() => document.getElementById('lista-sessoes').textContent"))
            p.fechar()
        finally:
            gnss.gnss_ppp.processar, gnss.gnss_descargas.finais_sairam = orig, sairam

    def test_todas_e_tirar(self):
        """Processar todas as bases (uma falha e as outras seguem) e tirar a estação que puxa mal."""
        import copy
        import tempfile
        import test_gnss
        import test_gnss_base
        import gnss
        import projeto_dados
        test_gnss._rbmc_ensaio()
        pid = AMB.projeto("ensaio_gnss_todas", epsg=31983)
        pasta = Path(tempfile.mkdtemp(dir=AMB.tmp))
        for n in ("um", "dois"):
            (pasta / f"{n}.rnx").write_text(test_gnss._rinex3(), "ascii")
            gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(pasta / f"{n}.rnx")})
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        d = json.loads(arq.read_text("utf-8"))
        ests = [{"rede": "RBMC", "codigo": c} for c in ("BRAZ", "XXXX", "YYYY")]
        for s in d["sessoes"]:
            s["papel"] = None
            s["estacoes"] = ests
            s["descargas"] = [{"tipo": "estacao", "rede": "RBMC", "codigo": e["codigo"], "nome": "a", "estado": "ok"} for e in ests]
        arq.write_text(json.dumps(d), "utf-8")
        falha, chamadas = d["sessoes"][1]["id"], []

        def falso(sessao, pasta, epsg=None):
            chamadas.append(sessao["id"])
            if sessao["id"] == falha:
                raise ValueError("sem solução nenhuma")
            b = copy.deepcopy(test_gnss_base._base_inventada())
            v, r = b["vetores"][0], b["ajuste"]["residuos"][0]
            b["vetores"] = [dict(v, codigo=e["codigo"]) for e in sessao["estacoes"]]
            b["ajuste"]["residuos"] = [dict(r, codigo=e["codigo"], puxa=e["codigo"] == "YYYY") for e in sessao["estacoes"]]
            b["ajuste"]["nota"] = None
            b["processada"] = f"2026-12-22T10:00:{len(chamadas):02d}"
            if len(sessao["estacoes"]) == 2:
                b["e"] += 0.021
            return b
        orig, gnss.gnss_base.processar = gnss.gnss_base.processar, falso
        try:
            p = Pagina(f"/app/gnss.html?projeto={pid}")
            esperar(lambda: p.js("() => !document.getElementById('btn-todas').hidden"), msg="sem o botão Processar todas")
            p.pg.click("#btn-todas")
            esperar(lambda: "Bases processadas: 1 de 2" in p.js("() => document.body.textContent"), msg="não processou todas")
            self.assertEqual(len(chamadas), 2)
            p.pg.click(f".sessao[data-id='{d['sessoes'][0]['id']}']")
            esperar(lambda: p.js("() => !!document.querySelector('[data-tirar=YYYY]')"), msg="sem o botão Tirar")
            p.pg.click("[data-tirar=YYYY]")
            esperar(lambda: "Sem YYYY a base mudou 2,1 / 0,0 / 0,0 cm" in p.js("() => document.body.textContent"), msg="não diz quanto mudou")
            self.assertEqual([e["codigo"] for e in json.loads(arq.read_text("utf-8"))["sessoes"][0]["estacoes"]], ["BRAZ", "XXXX"])
            p.fechar()
        finally:
            gnss.gnss_base.processar = orig

    def test_ppp(self):
        import tempfile
        import test_gnss
        import test_gnss_base
        import gnss
        import projeto_dados
        test_gnss._rbmc_ensaio()
        pid = AMB.projeto("ensaio_gnss_ppp_pagina", epsg=31983)
        rinex = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "base01.rnx"
        rinex.write_text(test_gnss._rinex3(), "ascii")
        gnss.tratar_post("/api/gnss/importar", {"projeto": pid, "caminho": str(rinex)})
        arq = projeto_dados.pasta(pid) / "gnss" / "gnss.json"
        d = json.loads(arq.read_text("utf-8"))
        d["sessoes"][0]["base"] = test_gnss_base._base_inventada()
        arq.write_text(json.dumps(d), "utf-8")
        orig = gnss.gnss_ppp.processar
        gnss.gnss_ppp.processar = lambda sessao, pasta, epsg=None: test_gnss_base._ppp_inventado()
        try:
            p = Pagina(f"/app/gnss.html?projeto={pid}")
            esperar(lambda: p.js("() => !!document.getElementById('btn-ppp') && !document.getElementById('btn-ppp').disabled"),
                    msg="sem o botão PPP")
            self.assertTrue(p.js("() => !!document.getElementById('btn-ibge-ppp')"), "sem o atalho IBGE-PPP no Brasil")
            p.pg.click("#btn-ppp")
            painel = "() => document.getElementById('painel').textContent"
            esperar(lambda: "191234,538" in p.js(painel), msg="o resultado do PPP não aparece")
            texto = p.js(painel)
            for x in ("PPP", "SIRGAS2000", "rápido", "Triangulação − PPP", "0,050", "191234,568", "Comparação"):
                self.assertIn(x, texto)
            for campo, valor in (("ibge-e", "191234.55"), ("ibge-n", "8235678.11"), ("ibge-h", "1105.6")):
                p.pg.fill(f"#{campo}", valor)
                p.pg.dispatch_event(f"#{campo}", "change")
            esperar(lambda: json.loads(arq.read_text("utf-8"))["sessoes"][0].get("ibge") == {"e": 191234.55, "n": 8235678.11, "h": 1105.6},
                    msg="o IBGE-PPP não ficou gravado")
            esperar(lambda: "IBGE-PPP" in p.js("() => document.querySelector('#painel section:last-of-type table').textContent"),
                    msg="o IBGE-PPP não entra na comparação")
            self.assertTrue(p.js("() => !!document.getElementById('btn-relatorio')"))
            self.assertEqual(p.erros, [])
            p.fechar()
        finally:
            gnss.gnss_ppp.processar = orig


class RegistoPagina(unittest.TestCase):
    """Separador Registo (registo.html): o Registo que saiu do visualizador e a Trajetória SLAM."""

    def test_separadores(self):
        pid = AMB.projeto("ensaio_registo_pagina", epsg=3763)
        p = Pagina(f"/app/registo.html?projeto={pid}")
        esperar(lambda: p.js("() => !!document.querySelector('#vz-rail [data-aba=trajetoria]')"), msg="sem a barra lateral")
        vis = "(a) => { const b = document.querySelector(`#vz-rail [data-aba=${a}]`); return !!b && !b.hidden && b.offsetParent !== null; }"
        self.assertTrue(p.js(vis, "registo"))
        self.assertTrue(p.js(vis, "trajetoria"))
        self.assertFalse(p.js(vis, "pontos"))
        self.assertEqual(p.js("() => document.getElementById('aba-registo').getAttribute('aria-current')"), "page")
        esperar(lambda: p.js("() => !!document.getElementById('rg-bloco')"), msg="o Registo não apareceu")
        self.assertIn("Registo", p.js("() => document.getElementById('vz-contexto').textContent"))
        self.assertEqual(p.erros, [])
        p.fechar()
        v = Pagina(f"/app/visualizador.html?projeto={pid}")
        esperar(lambda: v.js("() => !!document.querySelector('#vz-rail [data-aba=camadas]')"), msg="sem a barra lateral")
        self.assertFalse(v.js("() => !!document.querySelector('#vz-rail [data-aba=registo]')"))
        esperar(lambda: v.js("() => !!document.querySelector('a[href*=\"registo.html\"]#vz-abrir-registo')"), msg="sem o link para o Registo")
        self.assertEqual(v.erros, [])
        v.fechar()

    def test_disposicao_e_cores(self):
        """Janela estreita: a barra lateral começa por baixo do cabeçalho (2 linhas); só o painel escolhido aparece;
        ◐ Cores por nuvem também na Trajetória."""
        p, pid, arq, obs = self._trajetoria("ensaio_tj_cores")
        p.pg.set_viewport_size({"width": 1024, "height": 768})
        time.sleep(0.5)
        cab, rail = p.js("() => [document.querySelector('header').getBoundingClientRect().bottom, document.getElementById('vz-rail').getBoundingClientRect().top]")
        self.assertGreaterEqual(rail + 1, cab)
        visiveis = p.js("() => [...document.querySelectorAll('#pk-painel > *')].filter((x) => x.getBoundingClientRect().height > 0).map((x) => x.id)")
        self.assertEqual(visiveis, ["painel-trajetoria"])
        p.pg.click("#tj-cores")
        self.assertTrue(p.js("() => REGISTO.nuvens().every((pc) => pc.material.activeAttributeName === 'color')"))
        self.assertIn("rg-ativo", p.js("() => document.getElementById('tj-cores').className"))
        p.pg.click("#tj-cores")
        self.assertNotIn("rg-ativo", p.js("() => document.getElementById('tj-cores').className"))
        self.assertEqual(p.erros, [])
        p.fechar()

    def _trajetoria(self, pid_nome):
        from test_trajetoria import nuvem_copc
        arq, xyz, t, obs, l1 = nuvem_copc(pid_nome + ".copc.laz")
        pid = AMB.projeto(pid_nome, epsg=3763, nuvens=[arq.name])
        p = Pagina(f"/app/registo.html?projeto={pid}")
        esperar(lambda: p.js("() => !!window.TRAJETORIA && !!window.REGISTO && REGISTO.nuvens().length > 0"), 40, "a nuvem não carregou")
        p.pg.click("#vz-rail [data-aba=trajetoria]")
        p.js("(n) => TRAJETORIA.leitura(n)", arq.name)
        esperar(lambda: p.js("() => TRAJETORIA.estado().nuvem"), msg="a leitura não ficou escolhida")
        return p, pid, arq, obs

    def _marcar_e_calcular(self, p, obs, tipo="tempo"):
        p.js("() => TRAJETORIA.preparar()")
        esperar(lambda: (p.js("() => TRAJETORIA.estado().duracao") or 0) > 0, 60, "a leitura não ficou preparada")
        est = {o["nome"]: o["absoluto"] for o in obs}
        p.js("(l) => TRAJETORIA.estacao(l)", [{"nome": n, "E": a[0], "N": a[1], "Z": a[2]} for n, a in est.items()])
        for o in obs:
            p.js("(o) => TRAJETORIA.marcarEm(o.local, o.nome, o.papel, o.t)", o)
        self.assertEqual(p.js("() => TRAJETORIA.estado().obs.length"), len(obs))
        p.pg.select_option("#tj-tipo", tipo)                   # o ensaio deriva no tempo (percurso aberto)
        p.pg.click("#tj-calcular")
        esperar(lambda: (p.js("() => TRAJETORIA.estado().modelo?.tipo") or "tempo") == tipo and p.js("() => !!TRAJETORIA.estado().modelo"), 60, "não calculou")

    def test_trajetoria(self):
        p, pid, arq, obs = self._trajetoria("ensaio_tj_ui")
        self.assertEqual(p.js("() => document.getElementById('tj-tipo').value"), "espaco")     # leitura nova: pelo espaço
        self.assertIn("não há outras nuvens", p.js("() => document.getElementById('tj-refs').textContent"))
        self._marcar_e_calcular(p, obs, "espaco")
        self.assertEqual(p.js("() => TRAJETORIA.estado().modelo.tipo"), "espaco")
        self.assertIn("Maior correção (deformação)", p.js("() => document.getElementById('tj-resultado').textContent"))
        p.pg.select_option("#tj-tipo", "tempo")
        p.js("() => TRAJETORIA.calcular()")
        esperar(lambda: p.js("() => TRAJETORIA.estado().modelo.tipo") is None, 30, "não calculou pelo tempo")
        self.assertLess(p.js("() => TRAJETORIA.estado().modelo.emq_verificacao"), 0.01)
        self.assertIn("EMQ", p.js("() => document.getElementById('tj-resultado').textContent"))
        self.assertTrue(p.js("() => !!document.querySelector('#tj-resultado svg')"))
        p.pg.keyboard.press("Control+z")
        self.assertEqual(p.js("() => TRAJETORIA.estado().obs.length"), len(obs) - 1)
        arq_j = AMB.pasta(pid) / "trajetorias.json"
        esperar(lambda: arq_j.is_file() and len(json.loads(arq_j.read_text("utf-8"))["leituras"][arq.name]["observacoes"]) == len(obs) - 1,
                msg="a mudança não ficou gravada")
        p.pg.reload()
        esperar(lambda: p.js("() => !!window.TRAJETORIA && REGISTO.nuvens().length > 0"), 40)
        p.js("(n) => TRAJETORIA.leitura(n)", arq.name)
        esperar(lambda: p.js("() => TRAJETORIA.estado().obs.length") == len(obs) - 1, msg="as observações não voltaram")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_matriz_registo(self):
        p, pid, arq, obs = self._trajetoria("ensaio_tj_matriz")
        r = p.js("(n) => { REGISTO.definirMatriz(n, [1,0,0,10, 0,1,0,0, 0,0,1,0, 0,0,0,1]); return TRAJETORIA.localDe(n, [110, 5, 1]); }", arq.name)
        for a, b in zip(r, [100, 5, 1]):
            self.assertAlmostEqual(a, b, places=3)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_passagens_fracas(self):
        """Observações antigas (sem n) revêem-se ao abrir a leitura; as de passagens fracas assinalam-se e tiram-se de uma vez."""
        p, pid, arq, obs = self._trajetoria("ensaio_tj_fracas")
        est = {o["nome"]: o["absoluto"] for o in obs}
        p.js("(l) => TRAJETORIA.estacao(l)", [{"nome": n, "E": a[0], "N": a[1], "Z": a[2]} for n, a in est.items()])
        boa = dict(next(o for o in obs if o["nome"] == "F"))
        boa["t"] = p.js("""async (a) => (await (await fetch('/api/trajetoria/passagens', {method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({projeto: a[0], nuvem: a[1], ponto: a[2]})})).json()).passagens[0].t""", [pid, arq.name, boa["local"]])
        p.js("(o) => TRAJETORIA.marcarEm(o.local, o.nome, o.papel, o.t)", boa)
        p.js("(o) => TRAJETORIA.marcarEm([o.local[0] + 500, o.local[1], o.local[2]], o.nome, o.papel, o.t + 3)", boa)   # sítio sem pontos
        time.sleep(1.5)                                                     # gravar (0,8 s)
        p.js("(n) => TRAJETORIA.leitura(n)", arq.name)
        esperar(lambda: p.js("() => !!document.getElementById('tj-tirar-fracas')"), 30, "as passagens fracas não foram assinaladas")
        o = p.js("() => TRAJETORIA.estado().obs")
        self.assertEqual([x["fraca"] for x in o], [False, True], o)
        self.assertGreater(o[0]["n"], 0)
        p.pg.click("#tj-tirar-fracas")
        self.assertEqual(len(p.js("() => TRAJETORIA.estado().obs")), 1)
        self.assertFalse(p.js("() => !!document.getElementById('tj-tirar-fracas')"))
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_mapa(self):
        """Janela do mapa: pontos da estação sobre o satélite (cor pelo papel), caminho depois de calcular, clicar escolhe o ponto."""
        p, pid, arq, obs = self._trajetoria("ensaio_tj_mapa")
        self._marcar_e_calcular(p, obs)
        p.pg.click("#tj-mapa")
        esperar(lambda: p.js("() => { const j = document.getElementById('tj-mapa-janela'); return !!j && !j.hidden; }"), msg="a janela não abriu")
        esperar(lambda: p.js("() => TRAJETORIA_MAPA.estado().geo"), 20, "sem a referência geográfica do projeto")
        e = p.js("() => TRAJETORIA_MAPA.estado()")
        papeis = {q["nome"]: q["papel"] for q in e["pontos"]}
        self.assertEqual(papeis["A1"], "apoio")
        self.assertEqual(papeis["V1"], "verificacao")
        self.assertEqual(set(papeis), {o["nome"] for o in obs})
        self.assertGreater(e["caminho"], 10)
        w, h = e["largura"], e["altura"]
        for q in e["pontos"]:
            self.assertTrue(0 <= q["sx"] <= w and 0 <= q["sy"] <= h, q)
        f = next(o for o in obs if o["nome"] == "F")
        p.js("(o) => TRAJETORIA.marcarEm(o.local, 'F')", f)
        esperar(lambda: p.js("() => !!document.querySelector('#tj-escolha [data-passagem=\"0\"]')"), msg="sem a escolha da passagem")
        p.pg.click('#tj-escolha [data-passagem="0"]')
        esperar(lambda: p.js("() => !!document.getElementById('tj-ponto')"), msg="sem a escolha do ponto")
        p.js("() => { document.getElementById('tj-ponto').value = 'A1'; }")
        q = next(q for q in p.js("() => TRAJETORIA_MAPA.estado().pontos") if q["nome"] == "F")
        caixa = p.pg.locator("#tj-mapa-tela").bounding_box()
        p.pg.mouse.click(caixa["x"] + q["sx"], caixa["y"] + q["sy"])
        self.assertEqual(p.js("() => document.getElementById('tj-ponto').value"), "F")
        p.pg.click("#tj-mapa-fechar")
        self.assertTrue(p.js("() => document.getElementById('tj-mapa-janela').hidden"))
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_aplicar(self):
        p, pid, arq, obs = self._trajetoria("ensaio_tj_aplicar")
        self._marcar_e_calcular(p, obs)
        p.pg.click("#tj-aplicar")
        esperar(lambda: "acrescentada" in (p.js("() => document.getElementById('tj-progresso').textContent") or ""), 120, "não aplicou")
        pj = json.loads((AMB.pasta(pid) / "projeto.json").read_text("utf-8"))
        self.assertIn("ensaio_tj_aplicar - corrigida.copc.laz", pj["nuvens"])
        self.assertTrue(p.js("() => !!document.getElementById('tj-relatorio')"))
        self.assertEqual(p.erros, [])
        p.fechar()


class IaPaginas(unittest.TestCase):
    """Ligação às IAs: as ações pedidas pela IA (POST /api/ia/executar, como o vertice_mcp.py) feitas na página aberta."""

    @classmethod
    def setUpClass(cls):
        import modulos
        modulos.gravar({"ligados": ["sigef", "layout", "ia"]})
        cls.pid = AMB.projeto_sigef("ensaio_ia_pag")
        pts = [{"num": str(100 + i), "x": 331000.0 + x, "y": 7537700.0 + y, "z": 850.0, "desc": ""}
               for i, (x, y) in enumerate([(0, 0), (50, 0), (50, 40), (0, 40)])]
        (AMB.pasta(cls.pid) / "pontos.json").write_text(json.dumps({"proximoNumero": 5, "pontos": pts}), "utf-8")

    @classmethod
    def tearDownClass(cls):
        import modulos
        modulos.ARQ.unlink(missing_ok=True)

    def ia(self, ferramenta, **args):
        import ia
        args.setdefault("projeto", self.pid)
        req = urllib.request.Request(URL.replace("localhost", "127.0.0.1") + "/api/ia/executar",
                                     data=json.dumps({"ferramenta": ferramenta, "args": args}).encode(),
                                     headers={"Content-Type": "application/json", "X-Vertice-Chave": ia.CHAVE})
        res = {}

        def correr():
            try:
                with urllib.request.urlopen(req, timeout=60) as r:
                    res["ok"] = json.loads(r.read())["resultado"]
            except urllib.error.HTTPError as e:
                res["erro"] = json.loads(e.read())["erro"]
        t = threading.Thread(target=correr, daemon=True)
        t.start()
        while t.is_alive():              # o Playwright só trata os diálogos (confirmações) enquanto é chamado
            self.p.pg.wait_for_timeout(100)
        if "erro" in res:
            raise AssertionError(res["erro"])
        return res["ok"]

    def test_sigef(self):
        p = self.p = Pagina(f"/app/sigef.html?projeto={self.pid}")
        try:
            r = self.ia("sigef_criar_parcela", nome="Lote IA", pontos=["100", "101", "102", "103"])
            c = r["criada"]
            self.assertEqual(len(c["vertices"]), 4)
            self.assertAlmostEqual(c["area_sgl_m2"], 2000, delta=5)
            self.assertEqual(p.js("() => SIGEF.estado().parcelas.length"), 3)
            r = self.ia("sigef_confrontante", parcela="lote ia", de="100", ate="102", descritivo="Estrada municipal", limite="la3")
            self.assertEqual((r["lados"], r["limite"]), (2, "LA3"))
            self.ia("sigef_vertices", parcela="Lote IA", metodo="PG6", sigma_lat=0.02, sigma_lon=0.02, sigma_h=0.04)
            self.ia("sigef_preencher_imovel", campos={"comarca": "Ouro Fino"})
            with self.assertRaises(AssertionError) as e:
                self.ia("sigef_preencher_imovel", campos={"inventado": "x"})
            self.assertIn("Campos desconhecidos", str(e.exception))
            r = self.ia("sigef_imovel")
            self.assertIn("página aberta", r["origem"])
            self.assertEqual(r["imovel"]["comarca"], "Ouro Fino")
            lote = [x for x in r["parcelas"] if x["nome"] == "Lote IA"][0]
            self.assertEqual([l["confrontante"] for l in lote["lados"]], ["Estrada municipal", "Estrada municipal", None, None])
            self.assertEqual({v["metodo"] for v in lote["vertices"]}, {"PG6"})
            # o indicador aparece e nada foi salvo (é o utilizador quem salva)
            esperar(lambda: p.js("() => document.getElementById('ia-indicador')?.style.display !== 'none'"), msg="indicador")
            sig = json.loads((AMB.pasta(self.pid) / "sigef.json").read_text("utf-8"))
            self.assertEqual(len(sig["parcelas"]), 2)
            # apagar pede confirmação (aceite aqui) e Ctrl+Z repõe
            self.assertEqual(self.ia("sigef_apagar_parcela", parcela="Lote IA"), {"apagada": "Lote IA"})
            self.assertEqual(p.js("() => SIGEF.estado().parcelas.length"), 2)
            p.pg.locator("body").click(position={"x": 5, "y": 5})
            p.pg.keyboard.press("Control+z")
            esperar(lambda: p.js("() => SIGEF.estado().parcelas.length") == 3, msg="desfazer")
            self.assertEqual(p.erros, [])
        finally:
            p.fechar()

    def test_gabinete(self):
        p = self.p = Pagina(f"/app/topo.html?projeto={self.pid}")
        try:
            esperar(lambda: p.js("() => !!window.GABINETE_IA"), msg="gabinete")
            r = self.ia("gabinete_criar_parcela", nome="Lote G", pontos=["100", "101", "102", "103"])
            self.assertAlmostEqual(r["criada"]["area_m2"], 2000, delta=0.01)
            self.assertAlmostEqual(r["criada"]["vertices"][0][0], 331000.0, places=2)
            r = self.ia("gabinete_parcelas")
            self.assertEqual([x["nome"] for x in r["parcelas"]], ["Lote G"])
            self.assertTrue(p.js("() => CAD.linhas().some((l) => l.camada === 'PARCELAS' && l.fechada)"))
            with self.assertRaises(AssertionError) as e:
                self.ia("gabinete_criar_parcela", pontos=["100", "101", "999"])
            self.assertIn("999", str(e.exception))
            self.assertEqual(p.erros, [])
        finally:
            p.fechar()


class SigefMatricula(unittest.TestCase):
    """SIGEF → Matrícula: colar a descrição, fecho e área, desenho e criar a parcela com os confrontantes."""

    def test_restituir(self):
        pid = AMB.projeto("ensaio_matricula", epsg=31983)
        texto = ("Imóvel com área de 0,50 ha (azimutes UTM)\n"
                 "P01-P02 90°00'00\" 100,0000m P03-P04 270°00'00\" 100,0000m\n"
                 "P02-P03 180°00'00\" 50,0000m P04-P01 0°00'00\" 50,0000m\n"
                 "Coordenadas Planas UTM, do vértice P01: posição X: 300.000,000 e posição Y: 7.500.000,000\n"
                 "P01-P03 Estrada Municipal\nP03-P01 Matrícula 99 (Fazenda Vizinha)\n")
        p = Pagina(f"/app/sigef.html?projeto={pid}")
        try:
            esperar(lambda: p.js("() => !!document.getElementById('f-matricula')"), msg="botão")
            p.pg.click("#f-matricula")
            p.pg.fill("#mat-texto", texto)
            p.pg.click("#mat-ler")
            esperar(lambda: p.js("() => SIGEF_MATRICULA.areaSgl() != null"), msg="área do SGL")
            r = p.js("() => ({ n: SIGEF_MATRICULA.estado().lados.length, erro: SIGEF_MATRICULA.resultado().fecho.erro, area: SIGEF_MATRICULA.resultado().area, ini: SIGEF_MATRICULA.estado().inicio })")
            self.assertEqual(r["n"], 4)
            self.assertLess(r["erro"], 1e-6)
            self.assertAlmostEqual(r["area"], 5000, places=3)
            self.assertEqual(r["ini"], ["300000", "7500000"])
            self.assertIn("Registrada", p.pg.inner_text("#mat-res"))
            # uma distância errada: o fecho acusa e o lado fica marcado
            p.pg.fill('#mat-tab tr[data-i="0"] input[data-k="dist"]', "100,50")
            self.assertIn("Confira a distância", p.pg.inner_text("#mat-res"))
            p.pg.fill('#mat-tab tr[data-i="0"] input[data-k="dist"]', "100,0000")
            p.pg.click("#mat-criar")
            esperar(lambda: p.js("() => SIGEF.estado().parcelas.length") == 1, msg="parcela")
            q = p.js("""() => { const s = SIGEF.estado(), p = s.parcelas[0], c = new Map(s.confrontantes.map((x) => [x.id, x]));
                return { nome: p.nome, nv: p.vertices.length, confs: Object.values(p.lados).map((l) => c.get(l.conf).descritivo).sort(),
                         mat: s.confrontantes.map((x) => x.matricula).sort() }; }""")
            self.assertEqual(q["nv"], 4)
            self.assertEqual(q["confs"], ["Estrada Municipal", "Estrada Municipal", "Matrícula 99 (Fazenda Vizinha)", "Matrícula 99 (Fazenda Vizinha)"])
            self.assertEqual(q["mat"], ["", "99"])
            self.assertFalse(p.js("() => !!document.getElementById('mat-caixa')"))
            self.assertEqual(p.erros, [])
        finally:
            p.fechar()

    @unittest.skipUnless(sys.platform == "win32", "o OCR é o do Windows")
    def test_ocr(self):
        """Fase 3: uma tabela desenhada no browser → PNG → OCR do Windows (servidor) → tabela, recorte do original."""
        import base64
        import tempfile
        linhas = [("P01-P02", "90°00'00\"", "100,0000m"), ("P02-P03", "180°00'00\"", "50,0000m"),
                  ("P03-P04", "270°00'00\"", "100,0000m"), ("P04-P01", "0°00'00\"", "50,0000m")]
        html = ("<body style='margin:20px;background:#fff;font:28px Times New Roman'><p>com área de 0,50 ha (azimutes UTM)</p><table cellpadding=8>"
                + "".join(f"<tr><td>{a}</td><td>{b}</td><td>{c}</td></tr>" for a, b, c in linhas) + "</table></body>")
        pid = AMB.projeto("ensaio_matricula_ocr", epsg=31983)
        p = Pagina(f"/app/sigef.html?projeto={pid}")
        try:
            with tempfile.TemporaryDirectory() as d:
                img = Path(d) / "tabela.png"
                q = p.pg.context.new_page()
                q.set_content(html); q.screenshot(path=str(img), full_page=True); q.close()
                esperar(lambda: p.js("() => !!document.getElementById('f-matricula')"), msg="botão")
                p.pg.click("#f-matricula")
                p.pg.set_input_files("#mat-arq", str(img))
                esperar(lambda: p.js("() => SIGEF_MATRICULA.estado().lados.length > 0"), tempo=120,
                        msg="OCR: " + p.js("() => document.querySelector('#aviso, .aviso')?.textContent || ''"))
            est = p.js("() => SIGEF_MATRICULA.estado()")
            self.assertEqual([l["de"] for l in est["lados"]], ["P01", "P02", "P03", "P04"])
            self.assertEqual(est["areaReg"], "5.000,00 m²")
            certos = sum(1 for l, (_, a, d) in zip(est["lados"], linhas) if l["valor"].replace(" ", "") == a and l["dist"] == d[:-1])
            self.assertGreaterEqual(certos, 3, est["lados"])
            p.pg.click('#mat-tab tr[data-i="1"] input[data-k="valor"]')
            esperar(lambda: p.js("() => document.getElementById('mat-original').style.display !== 'none'"), msg="recorte do original")
            self.assertEqual(p.erros, [])
        finally:
            p.fechar()

    def test_encaixe_lote_e_sistema(self):
        """Fase 2: lote só com lados e área, encaixe por 2 pares no levantamento e conversão de SAD69."""
        pid = AMB.projeto("ensaio_matricula2", epsg=31983)
        p = Pagina(f"/app/sigef.html?projeto={pid}")
        try:
            esperar(lambda: p.js("() => !!document.getElementById('f-matricula')"), msg="botão")
            p.pg.click("#f-matricula")
            p.pg.select_option("#mat-modo", "lados")
            for i, d in enumerate(["20", "50", "20", "50"]):
                p.pg.fill(f'#mat-tab tr[data-i="{i}"] input[data-k="dist"]', d)
            p.pg.fill("#mat-area", "1000 m²")
            p.pg.fill("#mat-e", "300000"); p.pg.fill("#mat-n", "7500000")
            r = p.js("() => SIGEF_MATRICULA.resultado()")
            self.assertIsNotNone(r, p.pg.inner_text("#mat-res"))
            self.assertTrue(all(abs(a - 90) < 1e-4 for a in r["angulos"]), r["angulos"])
            # encaixe: o V1 vai para (300010, 7500010) e o V2 para 20 m a norte dele → a frente roda para norte
            pts = r["ptsFinal"]
            p.js(f"""() => {{ const pr = SIGEF_PAGINA; pr.origem(300000, 7500000); pr.enquadrar([[299950, 7499950], [300100, 7500100]]); }}""")
            p.pg.click("#mat-pares")
            def clicar(x, y):
                sx, sy = p.js(f"() => SIGEF_PAGINA.ecra({x}, {y})")
                p.js(f"() => SIGEF_MATRICULA.cliqueMapa({sx}, {sy})")
            clicar(*pts[0]); clicar(300010, 7500010)
            clicar(*p.js("() => SIGEF_MATRICULA.resultado().ptsFinal[1]")); clicar(300010, 7500030)
            r = p.js("() => SIGEF_MATRICULA.resultado()")
            self.assertEqual(len(p.js("() => SIGEF_MATRICULA.estado().pares")), 2)
            self.assertAlmostEqual(r["ptsFinal"][0][0], 300010, places=2); self.assertAlmostEqual(r["ptsFinal"][0][1], 7500010, places=2)
            self.assertAlmostEqual(r["ptsFinal"][1][0], 300010, places=2); self.assertAlmostEqual(r["ptsFinal"][1][1], 7500030, places=2)
            self.assertIn("Encaixe", p.pg.inner_text("#mat-res"))
            p.pg.keyboard.press("Escape")
            self.assertTrue(p.js("() => !!document.getElementById('mat-caixa')"))
            # SAD69 / UTM 23S → SIRGAS 2000 / UTM 23S: deslocamento de dezenas de metros, a forma fica
            p.pg.click("#mat-sem-pares")
            p.pg.click("details:has(#mat-epsg) > summary")
            p.pg.select_option("#mat-epsg", "29193")
            esperar(lambda: p.js("() => !!SIGEF_MATRICULA.resultado()?.ptsFinal"), msg="conversão")
            q = p.js("() => SIGEF_MATRICULA.resultado().ptsFinal[0]")
            d = ((q[0] - 300000) ** 2 + (q[1] - 7500000) ** 2) ** 0.5
            self.assertTrue(20 < d < 100, d)
            self.assertAlmostEqual(p.js("() => SIGEF_MATRICULA.resultado().areaFinal"), 1000, delta=0.5)
            # rumos magnéticos: a correção pela declinação do IGRF-14 (≈ −21,4° em 2016) menos a convergência (≈ +0,7°)
            p.pg.fill("#mat-data", "2016")
            p.pg.click("#mat-decl")
            esperar(lambda: p.js("() => SIGEF_MATRICULA.estado().notaMag").startswith("Declinação"), msg="declinação")
            corr = float(p.js("() => SIGEF_MATRICULA.estado().corr").replace(".", "").replace(",", "."))
            self.assertTrue(-23 < corr < -21, corr)
            self.assertEqual(p.erros, [])
        finally:
            p.fechar()


class SigefNotas(unittest.TestCase):
    """SIGEF → Nota devolutiva: separar as exigências, o que o projeto tem, rascunho, desfazer e o ofício."""

    def test_nota(self):
        pid = AMB.projeto_sigef("ensaio_nota_pagina")
        nota = ("Cartório de Registro de Imóveis de Bueno Brandão\nNOTA DEVOLUTIVA\nProtocolo nº 12.345   Data: 03/11/2026\n"
                "1) Apresentar a anuência dos confrontantes, com firma reconhecida.\n"
                "2) Esclarecer a divergência de área entre a matrícula e o memorial.\n"
                "3) Juntar a ART do responsável técnico.\nBueno Brandão, 3 de novembro de 2026. O Oficial.")
        p = Pagina(f"/app/sigef.html?projeto={pid}")
        try:
            esperar(lambda: p.js("() => !!document.getElementById('f-nota')"), msg="botão")
            p.pg.click("#f-nota")
            p.pg.fill("#nt-texto", nota)
            p.pg.click("#nt-ler")
            n = p.js("() => SIGEF.estado().notas[0]")
            self.assertEqual(n["protocolo"], "12.345")
            self.assertEqual([x["tipo"] for x in n["exigencias"]], ["anuencia", "area", "art"])
            # anuência: os confrontantes do projeto aparecem
            self.assertIn("Vizinho de Ensaio", p.pg.inner_text("#nota-caixa"))
            # área: total medido e rascunho com a área
            p.pg.click('[data-ex="%s"]' % n["exigencias"][1]["id"])
            self.assertIn("Total medido", p.pg.inner_text("#nota-caixa"))
            p.pg.click("#nt-rascunho")
            self.assertIn("ha", p.js("() => SIGEF.estado().notas[0].exigencias[1].resposta"))
            # situação → respondida; Ctrl+Z (fora das caixas de texto) volta atrás
            p.pg.select_option('[data-x="estado"]', "feita")
            esperar(lambda: p.js("() => SIGEF.estado().notas[0].exigencias[1].estado") == "feita", msg="estado")
            p.js("() => document.activeElement.blur()")
            p.pg.keyboard.press("Control+z")
            esperar(lambda: p.js("() => SIGEF.estado().notas[0].exigencias[1].estado") == "aberta", msg="desfazer")
            self.assertIn("ha", p.js("() => SIGEF.estado().notas[0].exigencias[1].resposta"))
            self.assertIn("Total medido", p.pg.inner_text("#nota-caixa"))
            # ofício: grava o SIGEF e gera os ficheiros
            p.pg.click("#nt-oficio")
            esperar(lambda: "resposta_nota" in p.pg.inner_text("#nt-feitos"), tempo=90, msg="ofício")
            gravado = json.loads((AMB.raiz / "projetos" / pid / "sigef.json").read_text("utf-8"))
            self.assertEqual(len(gravado["notas"][0]["exigencias"]), 3)
            self.assertEqual(p.erros, [])
        finally:
            p.fechar()


class Modulos(unittest.TestCase):
    """Módulos à escolha: 1.ª vez no Início, esconder separadores e botões, voltar a ligar pelo ⚙."""

    def setUp(self):
        import modulos
        self.arq = modulos.ARQ
        self.arq.unlink(missing_ok=True)

    def tearDown(self):
        self.arq.unlink(missing_ok=True)

    def test_escolher_e_esconder(self):
        pid = AMB.projeto("ensaio_modulos")
        visivel = "(s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && getComputedStyle(e.closest('.abas-lin') || e).display !== 'none'; }"
        # 1.ª vez: o Início pergunta (sem Cancelar); Portugal = tudo menos o SIGEF
        p = Pagina("/app/inicio.html")
        p.pg.wait_for_selector("#modulos-dlg", state="visible", timeout=10000)
        self.assertEqual(p.pg.locator("#modulos-cancelar").count(), 0)
        p.pg.click("#modulos-dlg [data-atalho=Portugal]")
        p.pg.click("#modulos-gravar")
        esperar(lambda: self.arq.is_file(), msg="a escolha não ficou gravada")
        self.assertEqual(json.loads(self.arq.read_text("utf-8"))["ligados"], ["layout", "fotogrametria", "voos", "gnss", "redes"])
        self.assertTrue(p.js("() => !!document.getElementById('aba-sigef')"))           # continua lá (o código das páginas não falha)
        self.assertFalse(p.js(visivel, "#aba-sigef")); self.assertTrue(p.js(visivel, "#aba-layout"))
        self.assertEqual(p.erros, [])
        p.fechar()
        # Gabinete: sem o botão nem as ações do SIGEF; a página do SIGEF aberta pelo endereço mostra o seu separador
        p = Pagina(f"/app/topo.html?projeto={pid}")
        esperar(lambda: p.js("() => document.documentElement.classList.contains('sem-sigef') && !!window.CAD"), msg="a escolha não chegou ao Gabinete")
        self.assertIsNone(p.js("() => window.SIGEF_GABINETE ?? null"))
        p.js("() => { const d = document.createElement('div'); d.id = 'cad-para-sigef'; d.textContent = 'x'; document.body.appendChild(d); }")
        self.assertFalse(p.js(visivel, "#cad-para-sigef"))
        self.assertFalse(p.js(visivel, "#modulos-dlg"))                                  # só o Início pergunta, e só a 1.ª vez
        # voltar a ligar pelo ⚙ → Módulos… → Tudo
        p.pg.click(".perfil-btn"); p.pg.click("#perfil-modulos")
        p.pg.click("#modulos-dlg [data-atalho=Tudo]"); p.pg.click("#modulos-gravar")
        esperar(lambda: p.js(visivel, "#aba-sigef"), msg="o SIGEF não voltou")
        self.assertTrue(p.js("() => !!window.SIGEF_GABINETE"))
        self.assertEqual(json.loads(self.arq.read_text("utf-8"))["ligados"], ["sigef", "layout", "fotogrametria", "voos", "gnss", "redes"])
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_pagina_do_modulo_desligado(self):
        import modulos
        modulos.gravar({"ligados": []})
        p = Pagina("/app/voos.html")
        esperar(lambda: p.js("() => document.documentElement.classList.contains('sem-voos')"), msg="não aplicou")
        self.assertTrue(p.js("() => getComputedStyle(document.getElementById('aba-voos')).display !== 'none'"))   # está nela
        self.assertTrue(p.js("() => getComputedStyle(document.getElementById('aba-sigef')).display === 'none'"))
        self.assertEqual(p.erros, [])
        p.fechar()


JS_LOTES_GABINETE = """async () => {
  const e = CAD.estado();
  e.linhas.push({id: 'lret', camada: '0', pts: [[0,0,800],[100,0,800],[100,50,802],[0,50,802]], fechada: true});
  CAD.repor(e);
  PARCELAS.daLinha(CAD.linhas().find(l => l.id === 'lret'));
  ferramenta('cad:desmembrar');
  S.cam.cx = 50; S.cam.cy = 25; S.cam.esc = 5; desenhar();
  const cv = document.getElementById('cv'), R = cv.getBoundingClientRect();
  const clicar = (x, y) => { const [sx, sy] = paraEcra(x, y), o = {bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: R.left + sx, clientY: R.top + sy};
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) cv.dispatchEvent(new (t.startsWith('pointer') ? PointerEvent : MouseEvent)(t, o)); };
  clicar(50, 25);
  const c = document.getElementById('dv-caixa'), r = c.querySelector('[name=dv-como][value=lotes]'); r.checked = true; r.onchange();
  clicar(0, 0); clicar(100, 0);
  c.querySelector('#dv-ln').value = 4; c.querySelector('#dv-ln').oninput(); c.querySelector('#dv-nome').value = 'Lote 1';
  const res = c.querySelector('#dv-res').innerText;
  c.querySelector('#dv-ok').click();
  return {res, ps: PARCELAS.lista().map(p => [p.nome, Math.round(PARCELAS.area(p) * 100) / 100])};
}"""

JS_LOTES_SIGEF = """async () => {
  const pr = SIGEF_PAGINA, sig = pr.estado(), p = sig.parcelas.find(q => q.nome === 'Gleba A');
  pr.selecionar(p.id);
  const pts = p.vertices.map(id => [sig.vertices[id].e, sig.vertices[id].n]); pr.enquadrar(pts);
  SIGEF_DIVISAO.desmembrar();
  const r = document.querySelector('[name=dv-como][value=lotes]'); r.checked = true; r.onchange();
  const cv = document.getElementById('mapa'), R = cv.getBoundingClientRect();
  const clicar = (xy) => { const [x, y] = pr.ecra(xy[0], xy[1]); cv.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true, button: 0, clientX: R.left + x, clientY: R.top + y})); };
  clicar(pts[0]); clicar(pts[1]);                       // frente: o lado de baixo (a → b, 100 m)
  const c = document.getElementById('div-caixa');
  c.querySelector('#dv-ln').value = 4; c.querySelector('#dv-ln').oninput(); c.querySelector('#dv-nome').value = 'Lote 1'; c.querySelector('#dv-num').value = '101';
  const res = c.querySelector('#dv-res').innerText;
  c.querySelector('#dv-ok').click();
  return res;
}"""


class PerfisPagina(unittest.TestCase):
    """⚙ com vários perfis: criar outro, trocar, e o SIGEF passa a usar o código do credenciado do perfil ativo."""

    def test_novo_trocar_e_sigef(self):
        pid = AMB.projeto_sigef("ensaio_perfis")
        antes = _post("/api/perfil", {"acao": "ativar", "id": json.loads(urllib.request.urlopen(URL + "/api/perfil").read())["ativo"]})
        p = Pagina(f"/app/sigef.html?projeto={pid}")
        p.pg.wait_for_selector("#cr-codigo", timeout=10000)
        self.assertTrue(p.js("() => document.querySelector('.perfil-ativo').hidden"))      # com um só perfil, nada muda
        p.pg.click(".perfil-btn")
        p.pg.wait_for_selector("#perfil-lista")
        p.pg.click("#perfil-novo")
        esperar(lambda: p.js("() => document.querySelectorAll('#perfil-lista option').length") == len(antes["perfis"]) + 1, msg="não criou")
        p.pg.fill("#perfil-dlg [data-g=profissional][data-k=nome]", "Técnico Terceiro")
        p.pg.fill("#perfil-cred", "TTT")
        p.pg.click("#perfil-gravar")
        esperar(lambda: p.js("() => document.querySelector('.perfil-ativo').textContent") == "Técnico Terceiro (TTT)", msg="o nome não apareceu ao lado do ⚙")
        esperar(lambda: p.js("() => document.getElementById('cr-codigo').value") == "TTT", msg="o SIGEF não mudou de credenciado")
        # voltar ao perfil de antes pela lista
        p.pg.click(".perfil-btn")
        p.pg.select_option("#perfil-lista", antes["ativo"])
        esperar(lambda: p.js("() => document.getElementById('cr-codigo').value") == antes["perfil"]["credenciado"], msg="não voltou")
        p.pg.click("#perfil-cancelar")
        self.assertEqual(p.erros, [])
        p.fechar()
        novo = [x["id"] for x in _post("/api/perfil", {"acao": "ativar", "id": antes["ativo"]})["perfis"] if x["id"] != antes["ativo"]]
        for i in novo:
            _post("/api/perfil", {"acao": "apagar", "id": i})


class Fluxos(unittest.TestCase):
    def test_gabinete_lotes_grava_e_reabre(self):
        pid = AMB.projeto("ensaio_gab")
        p = Pagina(f"/app/topo.html?projeto={pid}")
        r = p.js(JS_LOTES_GABINETE)
        self.assertIn("1: 1250,00 m²", r["res"])
        self.assertEqual(r["ps"], [["Lote 1", 1250], ["Lote 2", 1250], ["Lote 3", 1250], ["Lote 4", 1250]])
        obra = AMB.pasta(pid) / "obra.json"
        linhas = esperar(lambda: obra.is_file() and [l for l in json.loads(obra.read_text("utf-8")).get("desenho", {}).get("linhas", []) if l.get("fechada")],
                         msg="a obra não ficou gravada")
        esperar(lambda: len([l for l in json.loads(obra.read_text("utf-8"))["desenho"]["linhas"] if l.get("fechada")]) == 4, msg="faltam polilinhas gravadas")
        time.sleep(1.5)                                   # as parcelas gravam-se com a mesma gravação
        self.assertEqual(p.erros, [])
        p.fechar()
        p = Pagina(f"/app/topo.html?projeto={pid}")
        nomes = esperar(lambda: p.js("() => window.PARCELAS && PARCELAS.lista().filter(q => q.pts).map(q => q.nome)"), msg="parcelas não voltaram")
        self.assertEqual(sorted(nomes), ["Lote 1", "Lote 2", "Lote 3", "Lote 4"])
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_sigef_lotes_grava(self):
        pid = AMB.projeto_sigef("ensaio_sig_lotes")
        p = Pagina(f"/app/sigef.html?projeto={pid}")
        esperar(lambda: p.js("() => !!(window.SIGEF_PAGINA && window.SIGEF_DIVISAO && SIGEF_PAGINA.estado().parcelas?.length)"), msg="página SIGEF não carregou")
        res = p.js(JS_LOTES_SIGEF)
        import re
        areas = [float(a.replace(".", "").replace(",", ".")) for a in re.findall(r": ([\d.,]+) m²", res)]
        self.assertEqual(len(areas), 4, res)
        self.assertTrue(all(abs(a - areas[0]) < 2 for a in areas) and abs(sum(areas) - 8004) < 5, res)   # 8 000 m² UTM ≈ 8 004 no SGL
        p.pg.keyboard.press("Control+s")
        arq = AMB.pasta(pid) / "sigef.json"
        sig = esperar(lambda: (lambda s: s if any(q["nome"] == "Lote 4" for q in s["parcelas"]) else None)(json.loads(arq.read_text("utf-8"))),
                      msg="o SIGEF não gravou os lotes")
        nomes = [q["nome"] for q in sig["parcelas"]]
        self.assertEqual(nomes, ["Gleba A – situação atual", "Lote 1", "Lote 2", "Lote 3", "Lote 4", "Gleba B"])
        mae = sig["parcelas"][0]
        self.assertTrue(mae.get("atual") and len(mae["partes"]) == 4)
        self.assertEqual([q["numero"] for q in sig["parcelas"][1:5]], ["101", "102", "103", "104"])
        self.assertEqual(p.erros, [])
        p.fechar()


class SigefConfrontantes(unittest.TestCase):
    """Mudar o confrontante de um lado não mexe nos outros lados, nem nas cores."""

    def test_mudar_um_lado(self):
        pid = AMB.projeto_sigef("ensaio_conf")
        p = Pagina(f"/app/sigef.html?projeto={pid}")
        try:
            pg = p.pg
            ver = """() => { const s = SIGEF.estado(); return Object.fromEntries(s.parcelas.map((q) => [q.id, q.vertices.map((v) =>
                       (s.confrontantes.find((c) => c.id === q.lados?.[v]?.conf) || {}).descritivo || null)])); }"""
            cores = """() => Object.fromEntries([...document.querySelectorAll('.item[data-conf]')].map((d) =>
                         [d.querySelector('.nome').textContent, d.querySelector('.cor').style.background]))"""
            V = "Vizinho de Ensaio"
            pg.locator(".item[data-parcela=p1]").click()
            pg.wait_for_timeout(500)

            def clicar(*ids):
                p.js("() => SIGEF.ferramenta('confrontante')")
                for i in ids:
                    x, y = p.js("(i) => { const v = SIGEF.estado().vertices[i], r = document.getElementById('mapa').getBoundingClientRect(), q = SIGEF.ecra(v.e, v.n); return [r.left + q[0], r.top + q[1]]; }", i)
                    pg.mouse.click(x, y)
                    pg.wait_for_timeout(150)
                pg.wait_for_selector("#dc-ok")

            pg.keyboard.press("Escape")
            pg.locator("[data-parcela=p1]").first.click()
            antes = p.js(cores)
            # o mesmo vértice duas vezes: propõe só o lado que parte dele; outro nome → só esse lado muda
            clicar("f", "f")
            pg.fill("#dc-desc", "Outro Vizinho")
            self.assertTrue(pg.locator("#dc-todos-l").is_visible())
            self.assertFalse(pg.locator("#dc-todos").is_checked())
            pg.click("#dc-ok")
            self.assertEqual(p.js(ver), {"p1": [V, "Gleba B", V, "Outro Vizinho"], "p2": [V, V, V, "Gleba A"]})
            depois = p.js(cores)
            self.assertEqual({k: depois[k] for k in antes}, antes)
            # um confrontante que sai da lista não muda a cor dos outros
            clicar("b", "b")
            pg.select_option("#dc-sel", label="Outro Vizinho — Mat. 999")
            pg.click("#dc-ok")
            depois2 = p.js(cores)
            self.assertNotIn("Gleba B", depois2)
            self.assertEqual({k: depois[k] for k in depois2}, depois2)
            # clicado ao contrário: o outro lado está à escolha, e a janela diz o que se perde
            clicar("e", "b")
            self.assertTrue(pg.locator("#dc-troca").is_visible())
            pg.select_option("#dc-lados", "1")
            self.assertFalse(pg.locator("#dc-troca").is_visible())
            # completar os dados é do confrontante: vale para todos os lados dele
            pg.fill("#dc-cpf", "111")
            self.assertTrue(pg.locator("#dc-todos").is_checked())
            pg.click("#dc-ok")
            self.assertEqual(p.js(ver)["p1"], [V, "Outro Vizinho", V, "Outro Vizinho"])
            # pela lista do painel edita-se o próprio confrontante, em todas as parcelas
            pg.keyboard.press("Escape")
            pg.locator(".item[data-conf=c1]").click()
            pg.fill("#dc-desc", "Vizinho Corrigido")
            self.assertTrue(pg.locator("#dc-todos").is_checked())
            pg.click("#dc-ok")
            W = "Vizinho Corrigido"
            self.assertEqual(p.js(ver), {"p1": [W, "Outro Vizinho", W, "Outro Vizinho"], "p2": [W, W, W, "Gleba A"]})
            self.assertEqual(p.erros, [])
        finally:
            p.fechar()


if __name__ == "__main__":
    unittest.main()


JS_PREP_CAD = """() => {
  localStorage.removeItem('cad_opcoes');
  const e = CAD.estado();
  const circ = Array.from({length: 72}, (_, k) => { const g = 2 * Math.PI * k / 72; return [50 + 10 * Math.cos(g), 50 + 10 * Math.sin(g), 0]; });
  e.linhas.push({id: 'lh', camada: '0', pts: [[0, 0, 0], [100, 0, 0]], fechada: false},
                {id: 'lc', camada: '0', pts: circ, fechada: true, circulo: true});
  CAD.repor(e);
  ferramenta('cad');
  S.cam.cx = 50; S.cam.cy = 20; S.cam.esc = 5; desenhar();
}"""


class VolumesExatos(unittest.TestCase):
    """Volumes do Gabinete contra sólidos de valor conhecido: malha, projeto de estrada, sentido e rotunda pelo meio."""

    E0, N0 = 331000.0, 7537800.0

    def abrir(self, pid, cota, W, H, obra=None):
        AMB.projeto(pid); d = AMB.pasta(pid); (d / "superficies").mkdir(exist_ok=True)
        cantos = [(0, 0), (W, 0), (W, H), (0, H)]
        (d / "superficies" / "terreno.json").write_text(json.dumps({"tipo": "consultop-superficie", "versao": 2, "sem_superficie": False,
            "pontos": [[str(i + 1), self.E0 + x, self.N0 + y, cota, "", "GNSS"] for i, (x, y) in enumerate(cantos)],
            "triangulos": [[0, 1, 2], [0, 2, 3]], "arestas_fixas": [], "pontos_removidos": [], "excluir": []}), "utf-8")
        (d / "superficies" / "indice.json").write_text(json.dumps({"superficies": [{"id": "terreno", "nome": "Terreno"}], "terreno": "terreno"}), "utf-8")
        if obra: (d / "obra.json").write_text(json.dumps(obra), "utf-8")
        p = Pagina(f"/app/topo.html?projeto={pid}")
        esperar(lambda: p.js("() => typeof S !== 'undefined' && S.pontos.length === 4 && !!window.ANALISE && !!window.SECCAO"), msg="a superfície não abriu")
        p.js("() => ANALISE.preencherReferencias()")
        return p

    def volumes(self, p, ref, cota="", malha="", inverter=False):
        p.js("(v) => ANALISE.inverter(v)", inverter)
        esperar(lambda: p.js("(r) => [...document.querySelectorAll('#ref-sel option')].some((o) => o.value === r)", ref), msg="falta a referência")
        p.js("""async ([r, c, m]) => { const $ = (q) => document.querySelector(q);
            $('#ref-sel').value = r; $('#ref-cota').value = c; await $('#ref-sel').onchange(); $('#vol-malha').value = m; $('#btn-volumes').click(); }""", [ref, cota, malha])
        esperar(lambda: p.js("() => !!ANALISE.A.vol"), msg="os volumes não apareceram")
        return p.js("() => { const v = ANALISE.A.vol, dl = [...document.querySelectorAll('#vol-res dd')].map((x) => x.textContent); return { ...v, mapa: null, img: null, dl }; }")

    def test_malha_e_projeto(self):
        p = self.abrir("vol_prisma", 10, 100, 60)
        for malha in ("", "7", "40"):                                # prisma de 100 × 60 × 2: exato com qualquer malha
            v = self.volumes(p, "plano", "8", malha)
            self.assertAlmostEqual(v["aterro"], 12000, 3, msg=malha); self.assertAlmostEqual(v["area"], 6000, 3); self.assertEqual(v["corte"], 0)
        self.assertAlmostEqual(self.volumes(p, "plano", "8", "", True)["corte"], 12000, 3)
        self.assertEqual(p.erros, []); p.fechar()

        y, E0 = self.N0 + 100, self.E0                               # plataforma de 10 m, 2 m acima do terreno, taludes 1,5:1 → 26 m²
        estrada = {"id": "e1", "nome": "Estrada 1", "visivel": True, "pk0": 0, "ligar": True, "esp": 20, "esq": 30, "dir": 30,
                   "pis": [{"x": E0 + 20, "y": y, "R": 0, "A": 0, "id": "p1"}, {"x": E0 + 180, "y": y, "R": 0, "A": 0, "id": "p2"}],
                   "pivs": [{"d": 0, "z": 102, "R": 0}, {"d": 160, "z": 102, "R": 0}], "linha": [[E0 + 20, y], [E0 + 180, y]],
                   "seccoes": [{"desde": 0, "seccao": {"simetrica": True, "esquerda": [], "direita": [
                       {"bloco": "faixa", "valores": {"largura": 5, "inclinacao": 0}}, {"bloco": "talude", "valores": {"arredondamento": 0}}]}}]}
        rotunda = {"id": "r1", "nome": "R1", "visivel": True, "centro": [E0 + 100, y], "Re": 20, "anel": 7, "galgavel": 1.5, "comprimento": 10,
                   "transversal": 0, "plano": {"z0": 102, "i": 0, "dir": 0},
                   "ramos": [{"az": a, "entrada": 4, "saida": 4, "ilheu": 0, "Rentrada": 10, "Rsaida": 10, "estrada": "e1"} for a in (0, 180)]}
        for pid, obra, L in (("vol_estrada", {"estradas": [estrada]}, 160), ("vol_rotunda", {"estradas": [estrada], "rotundas": [rotunda]}, 100)):
            p = self.abrir(pid, 100, 200, 200, obra)
            for inverter in (False, True):                           # contra um projeto, o sentido não depende da opção
                v = self.volumes(p, "estrada:e1", inverter=inverter)
                self.assertAlmostEqual(v["aterro"], 26 * L, 1); self.assertEqual(v["corte"], 0)
                self.assertTrue(v["dl"][2].startswith("0,00") and not v["dl"][4].startswith("0,00"), v["dl"])   # escavação 0, aterro com valor
            p.js("() => ANALISE.inverter(false)"); p.js("() => ESTRADAS.abrir('e1')")
            esperar(lambda: p.js("() => !!ANALISE.A.perfil?.volumes"), msg="sem quadro de volumes")
            q = p.js("() => ANALISE.A.perfil.volumes")
            self.assertAlmostEqual(q[-1]["vol_aterro"], q[0]["aterro"] * L, 1, msg=pid)   # a rotunda (60 m) não conta como estrada
            self.assertEqual(p.erros, []); p.fechar()


class VolumesDuasSuperficies(unittest.TestCase):
    """Malha e transversais entre duas superfícies: sólidos exatos e terrenos irregulares contra um cálculo independente (scipy)."""

    E0, N0 = 331000.0, 7537800.0

    def abrir(self, pid, a, b):
        AMB.projeto(pid); d = AMB.pasta(pid) / "superficies"; d.mkdir(exist_ok=True)
        for nome, (pts, tri) in (("terreno", a), ("b", b)):
            (d / f"{nome}.json").write_text(json.dumps({"tipo": "consultop-superficie", "versao": 2, "sem_superficie": False,
                "pontos": [[str(i + 1), self.E0 + x, self.N0 + y, z, "", "GNSS"] for i, (x, y, z) in enumerate(pts)],
                "triangulos": tri, "arestas_fixas": [], "pontos_removidos": [], "excluir": []}), "utf-8")
        (d / "indice.json").write_text(json.dumps({"superficies": [{"id": "terreno", "nome": "Terreno"}, {"id": "b", "nome": "B"}], "terreno": "terreno"}), "utf-8")
        p = Pagina(f"/app/topo.html?projeto={pid}"); self.addCleanup(p.fechar)
        esperar(lambda: p.js("(n) => typeof S !== 'undefined' && S.pontos.length === n && !!window.ANALISE && !!window.SECCAO", len(a[0])), msg="a superfície não abriu")
        p.js("() => ANALISE.preencherReferencias()")
        esperar(lambda: p.js("() => [...document.querySelectorAll('#ref-sel option')].some((o) => o.value === 'psup:b')"), msg="falta a segunda superfície")
        p.js("async () => { const s = document.querySelector('#ref-sel'); s.value = 'psup:b'; await s.onchange(); }")
        return p

    def malha(self, p, inverter=False):
        p.js("(i) => { ANALISE.inverter(i); document.querySelector('#btn-volumes').click(); }", inverter)
        esperar(lambda: p.js("() => !!ANALISE.A.vol"), msg="os volumes não apareceram")
        return p.js("() => { const v = ANALISE.A.vol; return [v.corte, v.aterro]; }")

    def perfil(self, p, linha, esp, larg, inverter=False):
        return p.js("""([l, esp, w, i, E, N]) => { ANALISE.inverter(i); const A = ANALISE.A;
            A.perfil = { nome: 'P', linha: l.map((q) => [q[0] + E - S.ox, q[1] + N - S.oy]), esp, esq: w, dir: w, ligar: true, vista: -1 };
            ANALISE.mostrarOpcoesTransversais(A.perfil); ANALISE.calcularPerfil(); return A.perfil.volTransv; }""", [linha, esp, larg, inverter, self.E0, self.N0])

    def test_solidos_exatos(self):
        ret = lambda f: ([(x, y, f(x)) for x, y in ((0, 0), (100, 0), (100, 60), (0, 60))], [[0, 1, 2], [0, 2, 3]])  # noqa: E731
        eixo = [[0, 30], [100, 30]]
        p = self.abrir("sup_inclinada", ret(lambda x: 10), ret(lambda x: 10 + (x - 50) / 25))    # cruzam-se a meio: 3000 e 3000
        for v in (self.malha(p), [self.perfil(p, eixo, 10, 30)[-1][k] for k in ("vol_corte", "vol_aterro")]):
            self.assertAlmostEqual(v[0], 3000, 1); self.assertAlmostEqual(v[1], 3000, 1)
        self.assertEqual(p.erros, [])
        cantos = [(30, 10, 10), (70, 10, 10), (70, 50, 10), (30, 50, 10), (50, 30, 16)]           # pirâmide 40 × 40 × 6: 3200
        p = self.abrir("sup_piramide", ret(lambda x: 10), (cantos, [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]]))
        c, a = self.malha(p); self.assertAlmostEqual(c, 3200, 0); self.assertEqual(a, 0)
        c, a = self.malha(p, True); self.assertAlmostEqual(a, 3200, 0); self.assertEqual(c, 0)
        self.assertAlmostEqual(self.perfil(p, eixo, 2, 30)[-1]["vol_corte"], 3192, 1)             # áreas médias de 2 em 2 m
        self.assertAlmostEqual(self.perfil(p, eixo, 2, 30, True)[-1]["vol_aterro"], 3192, 1)

    def test_pontas_e_falhas(self):
        """O volume pelas transversais acaba onde a superfície acaba, seja qual for o espaçamento."""
        base = ([(0, 0, 10), (100, 0, 10), (100, 60, 10), (0, 60, 10)], [[0, 1, 2], [0, 2, 3]])
        q = lambda x0, x1, k=0: ([(x0, 0, 12), (x1, 0, 12), (x1, 60, 12), (x0, 60, 12)], [[k, k + 1, k + 2], [k, k + 2, k + 3]])  # noqa: E731
        eixo = [[0, 30], [100, 30]]
        p = self.abrir("sup_curta", base, q(20, 80))                                              # de 20 a 80, 2 m acima: 7200
        self.assertAlmostEqual(self.malha(p)[0], 7200, 1)
        for esp in (3, 7, 10, 20, 50):
            v = self.perfil(p, eixo, esp, 40)
            self.assertAlmostEqual(v[-1]["vol_corte"], 7200, delta=0.5, msg=esp); self.assertAlmostEqual(v[0]["pk"], 20, 2); self.assertAlmostEqual(v[-1]["pk"], 80, 2)
        self.assertAlmostEqual(self.perfil(p, eixo, 7, 40, True)[-1]["vol_aterro"], 7200, delta=0.5)
        for larg in (31.013, 33.37):                                                              # faces a pique: a área é exata (60 × 2)
            self.assertAlmostEqual(self.perfil(p, eixo, 10, larg)[2]["corte"], 120, 6, msg=larg)
        self.assertEqual(p.erros, [])
        p.js("() => document.querySelector('#vol-pontas-civil').click()")                         # como o Civil 3D: mais meio intervalo em cada ponta
        for esp, v in ((10, 8400), (20, 9600)):
            self.assertAlmostEqual(self.perfil(p, eixo, esp, 40)[-1]["vol_corte"], v, 2, msg=esp)
        self.assertIn("pontas como no Civil 3D", p.js("() => document.querySelector('#perfil-info').textContent"))
        p.js("() => document.querySelector('#vol-pontas-civil').click()")
        self.assertAlmostEqual(self.perfil(p, eixo, 10, 40)[-1]["vol_corte"], 7200, delta=0.5)
        (a, ta), (b, tb) = q(10, 33), q(58, 90, 4)                                                # com uma falha de 33 a 58: 23 + 32 = 55 m
        p = self.abrir("sup_falha", base, (a + b, ta + tb))
        for esp in (7, 10):
            self.assertAlmostEqual(self.perfil(p, eixo, esp, 40)[-1]["vol_corte"], 6600, delta=0.5, msg=esp)
        vies = [(20, 0, 12), (80, 0, 12), (60, 60, 12), (40, 60, 12)]                             # bordos de viés: (60 + 20) / 2 · 60 · 2 = 4800
        p = self.abrir("sup_vies", base, (vies, [[0, 1, 2], [0, 2, 3]]))
        for esp, v in ((5, 4800), (10, 4800), (7, 4734)):                                         # a 7 m os cantos (40 e 60) caem entre transversais
            self.assertAlmostEqual(self.perfil(p, eixo, esp, 40)[-1]["vol_corte"], v, delta=0.5, msg=esp)
        self.assertEqual(p.erros, [])

    def test_irregulares_contra_calculo_independente(self):
        import ezdxf
        import numpy as np
        from scipy.interpolate import LinearNDInterpolator
        from scipy.spatial import Delaunay
        r = np.random.default_rng(3)

        def terreno(n, amp):
            P = np.r_[r.uniform([0, 0], [120, 80], (n, 2)), [[0, 0], [120, 0], [120, 80], [0, 80]]]
            z = 50 + 0.03 * P[:, 0] + amp * np.sin(P[:, 0] / 15) * np.cos(P[:, 1] / 12) + r.normal(0, 0.2, len(P)); D = Delaunay(P)
            return (np.c_[P, z].tolist(), D.simplices.tolist()), LinearNDInterpolator(D, z)

        (a, fa), (b, fb) = terreno(300, 1), terreno(170, 1.6)
        partes = lambda q, da: (float(-np.nansum(q[q < 0]) * da), float(np.nansum(q[q > 0]) * da))  # noqa: E731
        X, Y = np.meshgrid(np.arange(0.05, 120, 0.1), np.arange(0.05, 80, 0.1))
        p = self.abrir("sup_irregular", a, b)
        for v, x in zip(self.malha(p), partes(fa(X, Y) - fb(X, Y), 0.01)):
            self.assertAlmostEqual(v, x, delta=0.002 * x)
        linhas, o = self.perfil(p, [[5, 40], [115, 40]], 5, 35), np.linspace(-35, 35, 7001)
        self.assertEqual(len(linhas), 23)
        for q in linhas:                                             # cada transversal, uma a uma
            x = np.full_like(o, 5 + q["pk"]); c, at = partes(fa(x, 40 + o) - fb(x, 40 + o), 0.01)
            self.assertAlmostEqual(q["corte"], c, delta=0.05); self.assertAlmostEqual(q["aterro"], at, delta=0.05)
        # o DXF exportado traz as mesmas áreas que o ecrã
        p.js("() => document.querySelector('#perfil-dxf').click()")
        dxf = lambda: [f for f in AMB.raiz.rglob("*irregular_perfil*.dxf")]  # noqa: E731
        esperar(dxf, msg="o DXF das transversais não saiu"); time.sleep(0.5)
        textos = [e.dxf.text for e in ezdxf.readfile(dxf()[0]).modelspace() if e.dxftype() == "TEXT" and e.dxf.text.startswith("Corte")]
        self.assertEqual(textos, [f"Corte {q['corte']:.2f} m² · Aterro {q['aterro']:.2f} m²" for q in linhas])
        self.assertEqual(p.erros, [])


class CadPrecisao(unittest.TestCase):
    """Fase 1 do Gabinete tipo CAD: snaps novos, polar, rastreio, entrada dinâmica, DE/M2P, pré-seleção, barra de estado."""

    def test_precisao_no_desenho(self):
        pid = AMB.projeto("ensaio_cad")
        p = Pagina(f"/app/topo.html?projeto={pid}")
        pg = p.pg
        esperar(lambda: p.js("() => !!(window.CAD && CAD.cursor)"), msg="CAD não carregou")
        p.js(JS_PREP_CAD)

        def ec(x, y):
            return p.js("([x, y]) => { const R = document.getElementById('cv').getBoundingClientRect(), [sx, sy] = paraEcra(x, y); return [R.left + sx, R.top + sy]; }", [x, y])

        def mover(x, y, pausa=0.05):
            pg.mouse.move(*ec(x, y)); time.sleep(pausa)
            return p.js("() => { const c = CAD.cursor(); return c && {x: c.x, y: c.y, tipo: c.tipo || null, guias: (c.guias || []).length}; }")

        def clicar(x, y):
            pg.mouse.click(*ec(x, y)); time.sleep(0.1)

        def ultimo():
            return p.js("() => CAD.ultimoVertice()")

        # centro (com o cursor na volta) e quadrante
        c = mover(50 + 10 * 0.7071, 50 + 10 * 0.7071)
        self.assertEqual(c["tipo"], "centro"); self.assertAlmostEqual(c["x"], 50, 6); self.assertAlmostEqual(c["y"], 50, 6)
        c = mover(60.3, 50.2)
        self.assertEqual(c["tipo"], "quadrante"); self.assertAlmostEqual(c["x"], 60, 6)

        # polar (F10, 15°): de (0,-20), o cursor quase a 45° agarra-se aos 45°
        clicar(0, -20)
        o = ultimo()                                                 # o clique fica no píxel: a origem verdadeira
        pg.keyboard.press("F10")
        self.assertEqual(p.js("() => document.querySelector('#cad-estado [data-estado=polar]').getAttribute('aria-pressed')"), "true")
        c = mover(10, -9.7)
        self.assertEqual(c["guias"], 1); self.assertAlmostEqual(c["x"] - o[0], c["y"] - o[1], 6)

        # entrada dinâmica: 10 Tab 90 Enter → 10 m para Este
        mover(12, -15)
        pg.keyboard.type("10"); pg.keyboard.press("Tab"); pg.keyboard.type("90"); pg.keyboard.press("Enter"); time.sleep(0.2)
        u = ultimo(); self.assertAlmostEqual(u[0] - o[0], 10, 4); self.assertAlmostEqual(u[1] - o[1], 0, 4)
        pg.keyboard.press("F10")                                     # polar desligado

        # meio entre 2 pontos: (0,0) e o centro (50,50) → (25,25)
        p.js("() => COMANDOS.executar('M2P')")
        clicar(0, 0); clicar(50, 50)
        u = ultimo(); self.assertAlmostEqual(u[0], 25, 6); self.assertAlmostEqual(u[1], 25, 6)

        # a partir de: base na ponta (100,0), deslocamento @5,5 → (105,5)
        p.js("() => COMANDOS.executar('DE')")
        clicar(100, 0)
        p.js("() => COMANDOS.executar('@5,5')")
        u = ultimo(); self.assertAlmostEqual(u[0], 105, 6); self.assertAlmostEqual(u[1], 5, 6)

        # rastreio (F11): adquirir a ponta (100,0) parando o cursor; depois a vertical que passa nela
        pg.keyboard.press("F11")
        mover(100, 0, pausa=0.8)
        self.assertEqual(p.js("() => document.querySelector('#cad-estado [data-estado=rastreio]').getAttribute('aria-pressed')"), "true")
        c = mover(100.4, 30)
        self.assertEqual(c["guias"], 1); self.assertAlmostEqual(c["x"], 100, 6)
        # prolongamento da linha a partir da ponta adquirida
        c = mover(120, 0.4)
        self.assertEqual(c["tipo"], "prolongamento"); self.assertAlmostEqual(c["y"], 0, 6); self.assertAlmostEqual(c["x"], 120, delta=0.3)
        pg.keyboard.press("Escape")

        # pré-seleção: duas linhas sobrepostas; Tab passa à segunda e o clique escolhe-a
        p.js("""() => { const e = CAD.estado(); e.linhas.push({id: 'la', camada: '0', pts: [[0, 30, 0], [40, 30, 0]], fechada: false},
                                                         {id: 'lb', camada: '0', pts: [[0, 30, 0], [40, 30, 0]], fechada: false});
                        CAD.repor(e); ferramenta('cad:selecionar'); }""")
        mover(20, 30.1)
        self.assertEqual(p.js("() => CAD.preSelecao()?.id"), "la")
        pg.keyboard.press("Tab")
        self.assertEqual(p.js("() => CAD.preSelecao()?.id"), "lb")
        clicar(20, 30.1)
        self.assertEqual(p.js("() => CAD.selecionados()"), ["lb"])
        self.assertEqual(p.erros, [])
        p.fechar()


JS_PREP_EDICAO = """() => { const e = CAD.estado();
  const L = (id, pts, f = false, camada = '0') => ({id, camada, pts: pts.map(q => [...q, 0]), fechada: f});
  e.linhas.push(L('h', [[0, 0], [100, 0]]), L('q', [[20, 20], [30, 20], [30, 30], [20, 30]], true),
    L('c1', [[0, 60], [0, 90]]), L('c2', [[0, 60], [30, 60]]), L('al', [[0, -20], [50, -20]]), L('dv', [[0, -50], [40, -50]]),
    L('d1', [[60, -50], [90, -50]]), L('d2', [[90, -50], [60, -50]]), L('cp', [[60, -35], [90, -35]], false, 'VEDACOES'),
    L('a1', [[120, 40], [130, 40], [130, 45]]), L('ref', [[150, 40], [150, 60]]));
  e.textos.push({id: 't1', texto: 'ABC', pos: [60, 30, 0], camada: '0', rot: 0, alinhar: 'esquerda'});
  CAD.repor(e); ferramenta('cad:selecionar'); S.cam.cx = 70; S.cam.cy = 10; S.cam.esc = 4; desenhar(); }"""


class CadEdicao(unittest.TestCase):
    """Fase 2 do Gabinete tipo CAD: esticar, matriz, chanfro, alongar, alinhar, dividir, copiar propriedades,
    duplicados, seleção rápida, Ctrl+C/Ctrl+V, troço em arco e o grip dos textos."""

    def test_ferramentas_de_edicao(self):
        pid = AMB.projeto("ensaio_edicao")
        p = Pagina(f"/app/topo.html?projeto={pid}")
        pg = p.pg
        esperar(lambda: p.js("() => !!(window.CAD && CAD.nucleo)"), msg="CAD não carregou")
        p.js(JS_PREP_EDICAO)

        def ec(x, y):
            return p.js("([x, y]) => { const R = document.getElementById('cv').getBoundingClientRect(), [sx, sy] = paraEcra(x, y); return [R.left + sx, R.top + sy]; }", [x, y])

        def clicar(x, y, **k):
            pg.mouse.move(*ec(x, y)); time.sleep(0.05); pg.mouse.click(*ec(x, y), **k); time.sleep(0.1)

        def L(i):
            return p.js("(i) => CAD.linhas().find(l => l.id === i)?.pts.map(q => q.slice(0, 2).map(v => Math.round(v * 1000) / 1000))", i)

        n = lambda: p.js("() => CAD.linhas().length")
        ferr = lambda f: p.js("(f) => ferramenta(f)", f)
        escolher = lambda ids: p.js("(ids) => CAD.nucleo.escolher(ids)", ids)

        ferr("cad:esticar"); clicar(95, -5); clicar(105, 5); clicar(100, 0); p.js("() => COMANDOS.executar('@10,0')")
        self.assertEqual(L("h"), [[0, 0], [110, 0]])
        escolher(["q"]); ferr("cad:matriz"); n0 = n(); pg.keyboard.press("Enter"); time.sleep(0.1)
        self.assertEqual(n() - n0, 5)                                   # 2 × 3 − 1
        ferr("cad:chanfro"); clicar(0, 63); clicar(3, 60)
        self.assertEqual(L("c1")[0], [0, 61]); self.assertEqual(L("c2")[0], [1, 60])
        ferr("cad:alongar"); clicar(48, -20)
        self.assertEqual(L("al"), [[0, -20], [51, -20]])
        ferr("cad:dividir"); clicar(20, -50)
        self.assertEqual(L("dv"), [[0, -50], [10, -50], [20, -50], [30, -50], [40, -50]])
        escolher([]); n0 = n(); ferr("cad:duplicados"); time.sleep(0.2)
        self.assertEqual(n0 - n(), 1); self.assertIsNone(L("d2"))
        ferr("cad:copiarprop"); clicar(75, -35); clicar(20, -50)
        self.assertEqual(p.js("() => CAD.linhas().find(l => l.id === 'dv').camada"), "VEDACOES")
        # alinhar: a1 de (120,40)-(130,40) para (150,40)-(150,50) → roda 90°
        escolher(["a1"]); ferr("cad:alinhar"); clicar(120, 40); clicar(150, 40); clicar(130, 40); clicar(150, 60)
        self.assertEqual(L("a1"), [[150, 40], [150, 50], [145, 50]])
        # Ctrl+C e Ctrl+Shift+V (coordenadas originais); Ctrl+V com o ponto base no clique
        ferr("cad:selecionar"); escolher(["al"]); n0 = n()
        pg.keyboard.press("Control+c"); pg.keyboard.press("Control+Shift+v"); time.sleep(0.1)
        self.assertEqual(n() - n0, 1)
        ferr("cad:selecionar"); escolher(["c2"]); pg.keyboard.press("Control+c"); pg.keyboard.press("Control+v"); time.sleep(0.1)
        clicar(150, 60)                                                  # base (canto de baixo à esquerda: (1,60)) → (150,60)
        self.assertEqual(p.js("() => { const i = CAD.selecionados()[0]; return CAD.linhas().find(l => l.id === i).pts[0].slice(0, 2).map(v => Math.round(v * 1000) / 1000); }"), [150, 60])
        # troço em arco, pelo botão direito
        ferr("cad:selecionar"); escolher(["h"])
        pg.mouse.click(*ec(50, 0), button="right"); time.sleep(0.2)
        pg.get_by_text("Troço em arco", exact=True).click(); time.sleep(0.1); clicar(55, 10)
        self.assertGreater(len(L("h")), 10)
        # grip do texto: arrastar o ponto de inserção para a ponta (90,-35) da linha cp
        ferr("cad:selecionar"); escolher(["t1"]); time.sleep(0.1)
        pg.mouse.move(*ec(60, 30)); pg.mouse.down(); pg.mouse.move(*ec(80, 0), steps=4); pg.mouse.move(*ec(90, -35), steps=4); pg.mouse.up(); time.sleep(0.1)
        self.assertEqual(p.js("() => CAD.estado().textos.find(t => t.id === 't1').pos.slice(0, 2)"), [90, -35])
        # seleção rápida: as linhas fechadas
        ferr("cad:selrapida"); time.sleep(0.2); pg.select_option("#qs-tipo", "fechada"); pg.click("#qs-ok"); time.sleep(0.1)
        self.assertEqual(p.js("() => CAD.selecionados().length"), 6)
        self.assertEqual(p.erros, [])
        p.fechar()


JS_PREP_COTAS = """() => { const e = CAD.estado();
  const L = (id, pts, extra = {}) => ({id, camada: '0', pts: pts.map(q => [...q, 0]), fechada: false, ...extra});
  const circ = Array.from({length: 72}, (_, i) => [60 + 10 * Math.cos(i * Math.PI / 36), 40 + 10 * Math.sin(i * Math.PI / 36)]);
  const arco = Array.from({length: 9}, (_, i) => [15 * Math.cos(i * Math.PI / 16), 40 + 15 * Math.sin(i * Math.PI / 16)]);
  e.linhas.push(L('p', [[0, 0], [20, 0], [50, 0], [100, 0]]), L('cir', circ, {fechada: true, circulo: true}), L('arc', arco));
  CAD.repor(e); ferramenta('cota:selecionar'); S.cam.cx = 50; S.cam.cy = 20; S.cam.esc = 5; desenhar(); }"""


class CotasAnotacao(unittest.TestCase):
    """Fase 3 do Gabinete tipo CAD: cotas contínuas e de base, raio, diâmetro, chamadas, estilos de cota,
    cotas associativas e o DXF (setas cheias, alturas por estilo, texto alinhado à direita)."""

    def test_cotas_novas(self):
        pid = AMB.projeto("ensaio_cotas")
        p = Pagina(f"/app/topo.html?projeto={pid}")
        pg = p.pg
        esperar(lambda: p.js("() => !!(window.CAD && window.COTAS)"), msg="cotas não carregaram")
        p.js(JS_PREP_COTAS)
        p.js("() => { window.PEDIR.um = async () => 'POSTE 12'; }")             # o texto da chamada

        def ec(x, y):
            return p.js("([x, y]) => { const R = document.getElementById('cv').getBoundingClientRect(), [sx, sy] = paraEcra(x, y); return [R.left + sx, R.top + sy]; }", [x, y])

        def clicar(x, y):
            pg.mouse.move(*ec(x, y)); time.sleep(0.05); pg.mouse.click(*ec(x, y)); time.sleep(0.1)

        cotas = lambda: p.js("() => COTAS.estado().cotas.map(c => ({tipo: c.tipo, pts: c.pts.map(q => q.slice(0, 2).map(v => Math.round(v * 1000) / 1000)), raio: c.raio, texto: c.texto, estilo: c.estilo, assoc: !!c.assoc, circ: !!c.circ}))")
        ferr = lambda f: p.js("(f) => ferramenta(f)", f)

        ferr("cota:distancia"); clicar(0, 0); clicar(20, 0); clicar(10, -5)
        c = cotas(); self.assertEqual(len(c), 1); self.assertEqual(c[0]["pts"][:2], [[0, 0], [20, 0]]); self.assertTrue(c[0]["assoc"])
        # contínua: continua a última, com o mesmo afastamento
        ferr("cota:continua"); clicar(50, 0); clicar(100, 0)
        c = cotas(); self.assertEqual(len(c), 3)
        self.assertEqual(c[1]["pts"][:2], [[20, 0], [50, 0]]); self.assertEqual(c[2]["pts"][:2], [[50, 0], [100, 0]])
        self.assertAlmostEqual(c[2]["pts"][2][1], c[0]["pts"][2][1], delta=0.3)
        # de base: escolher a 1.ª com um clique e medir a partir do ponto dela, mais afastada
        ferr("cota:base"); clicar(10, c[0]["pts"][2][1]); clicar(50, 0)
        c = cotas(); self.assertEqual(len(c), 4); self.assertEqual(c[3]["pts"][:2], [[0, 0], [50, 0]])
        self.assertLess(c[3]["pts"][2][1], c[0]["pts"][2][1] - 1)
        # associativa: mover o vértice (20,0) da linha leva as cotas atrás
        p.js("() => { const e = CAD.estado(); e.linhas.find(l => l.id === 'p').pts[1] = [25, 0, 0]; CAD.repor(e); }")
        c = cotas(); self.assertEqual(c[0]["pts"][1], [25, 0]); self.assertEqual(c[1]["pts"][0], [25, 0])
        self.assertIn("25", p.js("() => COTAS.texto(COTAS.estado().cotas[0])"))
        # raio de um círculo e diâmetro de um arco
        ferr("cota:raio"); clicar(70, 40); clicar(80, 45)
        ferr("cota:diametro"); clicar(15 * 0.7071, 40 + 15 * 0.7071); clicar(-10, 60)
        c = cotas(); r, d = c[4], c[5]
        self.assertEqual(r["tipo"], "raio"); self.assertAlmostEqual(r["raio"], 10, delta=0.05); self.assertTrue(r["circ"])
        self.assertEqual(d["tipo"], "diametro"); self.assertAlmostEqual(d["raio"], 15, delta=0.01); self.assertEqual(d["pts"][0], [0, 40])
        self.assertTrue(p.js("() => COTAS.texto(COTAS.estado().cotas[5]).startsWith('Ø 30')"))
        # o raio acompanha o círculo quando ele se move
        p.js("() => { const e = CAD.estado(); const l = e.linhas.find(l => l.id === 'cir'); l.pts = l.pts.map(q => [q[0] + 5, q[1], 0]); CAD.repor(e); }")
        self.assertAlmostEqual(cotas()[4]["pts"][0][0], 65, delta=0.01)
        # chamada com seta (o texto vem do diálogo)
        ferr("cota:chamada"); clicar(30, 20); clicar(40, 30)
        c = cotas(); self.assertEqual(c[6]["tipo"], "chamada"); self.assertEqual(c[6]["texto"], "POSTE 12")
        # estilo de cota: setas, 3 casas e altura própria; vai para o DXF com triângulos cheios e a altura do estilo
        p.js("() => { const o = COTAS.opcoes(); o.estilos = {E1: {dec: 3, altura: 3, term: 'seta', cor: '#ff0000'}}; o.estilo = 'E1'; }")
        ferr("cota:distancia"); clicar(0, 0); clicar(25, 0); clicar(12, 10)
        c = cotas(); self.assertEqual(c[7]["estilo"], "E1")
        self.assertTrue(p.js("() => /25,000 m/.test(COTAS.texto(COTAS.estado().cotas[7]))"))
        dxf = p.js("() => dadosSuperficie().desenho.cotasDxf")
        self.assertEqual(len(dxf[7]["cheios"]), 2); self.assertEqual(dxf[7]["cor"], "#ff0000")
        h_padrao, h_e1 = dxf[0]["textos"][0]["h"], dxf[7]["textos"][0]["h"]
        esc = p.js("() => (typeof REGRAS !== 'undefined' && REGRAS?.config?.escala) || 500")
        self.assertAlmostEqual(h_e1, 3 * esc / 1000, delta=1e-6); self.assertNotAlmostEqual(h_e1, h_padrao)
        self.assertEqual(len(dxf[6]["cheios"]), 1)                       # a seta da chamada
        # DXF: HATCH nas setas, MTEXT com a altura de cada texto e alinhado à direita quando for o caso
        import ezdxf
        import geometria_dxf
        doc = ezdxf.new()
        dxf[6]["textos"][0]["alinhar"] = "direita"
        geometria_dxf.acrescentar_cotas(doc, dxf, "COTAS", 500, 2)
        msp = doc.modelspace()
        self.assertEqual(len(msp.query("HATCH")), sum(len(x.get("cheios") or []) for x in dxf))
        alturas = sorted({round(m.dxf.char_height, 3) for m in msp.query("MTEXT")})
        self.assertEqual(len(alturas), 2)
        self.assertIn(6, [m.dxf.attachment_point for m in msp.query("MTEXT")])
        # espessura da camada, escala do tipo de linha e o botão ESP da barra de estado
        p.js("() => { ferramenta('cad:selecionar'); const s = document.querySelector('[data-esp=\"0\"]'); s.value = '0.5'; s.dispatchEvent(new Event('change'));"
             " const k = document.getElementById('cad-ltscale'); k.value = '2'; k.dispatchEvent(new Event('change')); }")
        des = p.js("() => dadosSuperficie().desenho")
        self.assertEqual(des["camadas"][0]["espessura"], 0.5); self.assertEqual(des["ltscale"], 2)
        pg.click('#cad-estado [data-estado="esp"]'); time.sleep(0.1)
        self.assertEqual(pg.get_attribute('#cad-estado [data-estado="esp"]', "aria-pressed"), "true")
        self.assertEqual(p.erros, [])
        p.fechar()


class VistaReferencias(unittest.TestCase):
    """Fase 4 do Gabinete tipo CAD: zoom janela, zoom anterior, vistas guardadas (gravam no projeto)."""

    def test_zoom_e_vistas(self):
        pid = AMB.projeto("ensaio_vista")
        p = Pagina(f"/app/topo.html?projeto={pid}")
        pg = p.pg
        esperar(lambda: p.js("() => !!(window.CAD && window.VISTA)"), msg="vista não carregou")
        p.js("() => { const e = CAD.estado(); e.linhas.push({id: 'q', camada: '0', pts: [[0,0,0],[100,0,0],[100,100,0],[0,100,0]], fechada: true}); CAD.repor(e);"
             " ferramenta('cad:selecionar'); S.cam.cx = 50; S.cam.cy = 50; S.cam.esc = 2; desenhar(); }")
        time.sleep(0.8)
        cam = lambda: p.js("() => [S.cam.cx, S.cam.cy, S.cam.esc]")

        def ec(x, y):
            return p.js("([x, y]) => { const R = document.getElementById('cv').getBoundingClientRect(), [sx, sy] = paraEcra(x, y); return [R.left + sx, R.top + sy]; }", [x, y])
        # zoom janela pela linha de comando: dois cliques; a seleção do CAD não muda
        p.js("() => COMANDOS.executar('ZJ')")
        pg.mouse.click(*ec(10, 10)); time.sleep(0.05); pg.mouse.click(*ec(30, 20)); time.sleep(0.2)
        cx, cy, e = cam()
        self.assertAlmostEqual(cx, 20, delta=0.5); self.assertAlmostEqual(cy, 15, delta=0.5); self.assertGreater(e, 10)
        self.assertEqual(p.js("() => CAD.selecionados().length"), 0)
        time.sleep(0.8)
        # zoom anterior volta à vista de antes
        p.js("() => COMANDOS.executar('ZA')"); time.sleep(0.1)
        self.assertEqual([round(v, 3) for v in cam()], [50, 50, 2])
        # carregar e arrastar também faz janela, pelo botão da fita
        pg.click("#vista-zoom"); pg.click("#vista-menu [data-a=janela]")
        pg.mouse.move(*ec(60, 60)); pg.mouse.down(); pg.mouse.move(*ec(70, 70), steps=4); pg.mouse.move(*ec(80, 80), steps=4); pg.mouse.up(); time.sleep(0.2)
        cx, cy, e = cam(); self.assertAlmostEqual(cx, 70, delta=0.5); self.assertAlmostEqual(cy, 70, delta=0.5)
        # vistas guardadas: guardar, mexer, voltar; gravam no desenho com coordenadas absolutas
        p.js("() => VISTA.guardarVista('Canto')")
        p.js("() => { S.cam.cx = 0; S.cam.cy = 0; S.cam.esc = 1; desenhar(); }")
        p.js("() => VISTA.abrirVista('canto')")
        cx, cy, e = cam(); self.assertAlmostEqual(cx, 70, delta=0.5)
        v = p.js("() => dadosSuperficie().desenho.vistas")
        self.assertEqual(len(v), 1); self.assertAlmostEqual(v[0]["e"], cx + p.js("() => S.ox"), delta=0.01)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_planta_da_nuvem(self):
        """Corte horizontal → Planta para o CAD; no Gabinete, juntar a imagem e importar as paredes."""
        from test_planta_nuvem import edificio, gravar_nuvem, no_sitio
        nuvem = gravar_nuvem("ensaio_planta_ui.copc.laz", edificio(chao=True)).name
        pid = AMB.projeto("ensaio_planta_ui", epsg=3763, nuvens=[nuvem])
        v = Pagina(f"/app/visualizador.html?projeto={pid}")
        esperar(lambda: v.js("() => !!window.CORTE_HORIZONTAL && !!document.getElementById('hz-janela') && viewer.scene.pointclouds.length > 0"), 40, "o corte não carregou")
        c = no_sitio((5, 3))[0]
        v.js("(p) => { document.getElementById('hz-lado').value = 20; document.getElementById('hz-modo-bloco').value = 'cota'; CORTE_HORIZONTAL.abrir(p); }",
             {"x": float(c[0]), "y": float(c[1]), "z": 100.0})
        esperar(lambda: "pontos" in v.js("() => document.getElementById('hz-estado').textContent"), 40, "o corte não leu")
        v.pg.fill("#hz-pl-nome", "Piso 0")
        v.pg.click("#hz-pl-gerar")
        esperar(lambda: v.js("() => CORTE_HORIZONTAL.planta()?.linhas.length") == 2, 25, "não desenhou as paredes")
        nota = v.js("() => document.getElementById('hz-pl-nota').textContent")
        self.assertIn("Paredes: 2 linhas, 64,", nota)
        self.assertFalse(v.js("() => document.getElementById('hz-pl-pasta').disabled"))
        self.assertEqual(v.erros, [])
        v.fechar()
        p = Pagina(f"/app/topo.html?projeto={pid}")
        esperar(lambda: p.js("() => !!(window.CAD && window.REFERENCIAS && window.NAVEGACAO)"), msg="o Gabinete não carregou")
        p.js("() => REFERENCIAS.abrirPainel()")
        esperar(lambda: p.js("() => document.querySelectorAll('#ref-painel [data-planta]').length") == 1, msg="a planta não apareceu")
        p.pg.click("#ref-painel [data-imagem]")
        esperar(lambda: p.js("() => REFERENCIAS.lista().length === 1 && !!REFERENCIAS.dados(REFERENCIAS.lista()[0].id)?.img"), msg="a imagem não ficou")
        self.assertTrue(p.js("() => REFERENCIAS.lista()[0].georef"))
        p.pg.click("#ref-painel [data-paredes]")
        esperar(lambda: p.js("() => !!document.getElementById('imp-ok')?.offsetParent"), msg="a importação não abriu")
        p.pg.click("#imp-ok")
        esperar(lambda: p.js("() => CAD.linhas().filter((l) => l.camada === 'PAREDES').length") == 2, msg="as paredes não entraram no desenho")
        q = p.js("() => CAD.linhas().filter((l) => l.camada === 'PAREDES').flatMap((l) => l.pts.map((q) => [q[0] + S.ox, q[1] + S.oy]))")
        self.assertLess(min(((x - no_sitio((0, 0))[0][0]) ** 2 + (y - no_sitio((0, 0))[0][1]) ** 2) ** .5 for x, y in q), 0.01)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_ortofoto_para_o_cad(self):
        """Referências → Para o CAD…: o botão só com ortofoto, a zona à vista e o aviso da nuvem."""
        import orto_cad
        import test_orto_cad as T
        import topo_api
        T.AMB = AMB
        pid = AMB.projeto("ensaio_orto_ui", epsg=3763)
        f = T.gravar("orto_ui.tif", T.imagem())
        p = Pagina(f"/app/topo.html?projeto={pid}")
        esperar(lambda: p.js("() => !!(window.ORTO_CAD && window.NAVEGACAO)"), msg="o Gabinete não carregou")
        self.assertTrue(p.js("() => document.getElementById('btn-orto-cad').hidden"))
        topo_api.definir_ortofoto(topo_api.contexto({"projeto": pid}), str(f))
        p.js("() => carregarOrto()")
        esperar(lambda: not p.js("() => document.getElementById('btn-orto-cad').hidden"), msg="o botão não apareceu")
        p.js("() => NAVEGACAO.irSub('referencias', 'lista')")
        p.pg.click("#btn-orto-cad")
        nota = lambda: p.js("() => document.getElementById('oc-nota').textContent")
        esperar(lambda: "900" in nota(), msg="sem resumo")
        p.pg.click("#oc-gerar")
        esperar(lambda: nota().startswith("Pronto: 1 imagem"), msg="não acabou")
        self.assertTrue(p.js("() => !document.getElementById('oc-pasta').hidden && !document.getElementById('oc-gerar').disabled"))
        # só o que está à vista, num só ficheiro: o canto do quadrado vermelho
        p.js("([e, n]) => { S.cam.cx = e - S.ox; S.cam.cy = n - S.oy; S.cam.esc = 200; desenhar(); }", [T.E0 + 20.5, T.N1 - 15.5])
        w = p.js("() => W() / 200")
        p.pg.select_option("#oc-modo", "ficheiro"); p.pg.select_option("#oc-zona", "vista")
        p.pg.click("#oc-gerar")
        esperar(lambda: "orto_ui_2.tif" in nota(), msg="não gerou a zona")
        r = p.js("() => ORTO_CAD.estado().feito")
        self.assertAlmostEqual(r["largura"], w / T.PX, delta=2)
        # só na nuvem: pergunta primeiro; com "não", não faz nada
        antes, orto_cad.so_na_nuvem = orto_cad.so_na_nuvem, lambda c: True
        p.js("() => { window._perguntas = []; window.confirm = (m) => { _perguntas.push(m); return false; }; }")
        try:
            p.pg.click("#oc-gerar")
            esperar(lambda: p.js("() => _perguntas.length") == 1, msg="não perguntou")
            time.sleep(0.4)
            self.assertEqual(p.js("() => ORTO_CAD.estado().feito.nome"), "orto_ui_2")
        finally:
            orto_cad.so_na_nuvem = antes
        p.js("() => mostrarOrtoInfo(null)")
        self.assertTrue(p.js("() => document.getElementById('btn-orto-cad').hidden && document.getElementById('orto-cad').hidden"))
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_ortofoto_da_nuvem(self):
        """Referências → Da nuvem…: zona por 2 cliques, realce e linhas; juntar a imagem e importar as linhas."""
        import test_orto_nuvem as T
        nuvem = T.gravar("ensaio_onuvem_ui.copc.laz", *T.terreno(200)).name
        pid = AMB.projeto("ensaio_onuvem_ui", epsg=3763, nuvens=[nuvem])
        p = Pagina(f"/app/topo.html?projeto={pid}")
        esperar(lambda: p.js("() => !!(window.ORTO_NUVEM && window.NAVEGACAO && window.CAD && window.REFERENCIAS)"), msg="o Gabinete não carregou")
        p.js("() => NAVEGACAO.irSub('referencias', 'lista')")
        p.js("([e, n]) => { S.cam.cx = e - S.ox; S.cam.cy = n - S.oy; S.cam.esc = 12; desenhar(); }", [T.E0 + 20, T.N0 + 20])
        p.pg.click("#btn-orto-nuvem")
        nota = lambda: p.js("() => document.getElementById('on-nota').textContent")
        esperar(lambda: nota().startswith("Zona de"), msg="sem resumo da zona")
        self.assertTrue(p.js("() => document.getElementById('on-linhas').hidden && !document.getElementById('on-arestas').checked"))
        p.pg.select_option("#on-zona", "ret")
        self.assertIn("dois cantos", nota())
        ec = lambda x, y: p.js("([x, y]) => { const r = cv.getBoundingClientRect(), q = paraEcra(x - S.ox, y - S.oy); return [q[0] + r.left, q[1] + r.top]; }", [T.E0 + x, T.N0 + y])
        p.pg.mouse.click(*ec(2, 4)); p.pg.mouse.move(*ec(20, 20)); p.pg.mouse.click(*ec(38, 34))
        esperar(lambda: nota() == "Zona de 36 × 30 m.", msg="a zona não ficou: " + nota())
        p.pg.check("#on-arestas"); p.pg.check("#on-edificios")
        self.assertTrue(p.js("() => document.getElementById('on-alto').hidden"))
        p.pg.check("#on-paredes")
        self.assertFalse(p.js("() => document.getElementById('on-alto').hidden"))
        self.assertFalse(p.js("() => document.getElementById('on-linhas').hidden"))
        p.pg.select_option("#on-fundo", "densidade")
        self.assertTrue(p.js("() => document.getElementById('on-realce').disabled && document.getElementById('on-chao').disabled"))
        p.pg.select_option("#on-fundo", "cor")
        self.assertFalse(p.js("() => document.getElementById('on-realce').disabled || document.getElementById('on-chao').disabled"))
        p.pg.fill("#on-nome", "Rua 1"); p.pg.click("#on-gerar")
        esperar(lambda: nota().startswith("Pronta: Rua_1"), 40, "não acabou: " + nota())
        self.assertIn("Edifícios: 1.", nota()); self.assertIn("Paredes: ", nota())
        p.pg.click("#on-imagem")
        esperar(lambda: p.js("() => REFERENCIAS.lista().length === 1 && !!REFERENCIAS.dados(REFERENCIAS.lista()[0].id)?.img"), msg="a imagem não ficou")
        self.assertTrue(p.js("() => REFERENCIAS.lista()[0].georef"))
        n = p.js("() => ORTO_NUVEM.estado().feito.paredes")
        p.pg.click("#on-importar")
        esperar(lambda: p.js("() => !!document.getElementById('imp-ok')?.offsetParent"), msg="a importação não abriu")
        p.pg.click("#imp-ok")
        esperar(lambda: p.js("() => CAD.linhas().filter((l) => l.camada.startsWith('NUVEM_')).length") == n, msg="as linhas não entraram")
        # na lista das plantas da nuvem, com o nome certo do botão
        p.js("() => REFERENCIAS.abrirPainel()")
        esperar(lambda: f"Importar as {n} linhas" in p.js("() => document.getElementById('ref-painel').textContent"), msg="não está na lista")
        # o píxel fino diz o tamanho da imagem; apagar tira os ficheiros e a imagem do desenho, e as linhas ficam
        p.pg.select_option("#on-pixel", "0.005")
        self.assertEqual(nota(), "Zona de 36 × 30 m: 7200 × 6000 píxeis.")
        import planta_nuvem
        pasta, antes = Path(p.js("() => ORTO_NUVEM.estado().feito.pasta")), planta_nuvem._reciclar
        self.assertTrue((pasta / "Rua_1.tif").is_file())
        planta_nuvem._reciclar = lambda fs: [f.unlink() for f in fs]        # não encher a Reciclagem a sério
        try:
            p.pg.click("#ref-plantas [data-apagar]")
            esperar(lambda: p.js("() => REFERENCIAS.lista().length === 0 && !document.querySelector('#ref-plantas [data-planta]')"), msg="não apagou")
        finally:
            planta_nuvem._reciclar = antes
        self.assertFalse(pasta.exists())
        self.assertTrue(p.js("() => document.getElementById('on-fim').hidden"))
        self.assertEqual(p.js("() => CAD.linhas().filter((l) => l.camada.startsWith('NUVEM_')).length"), n)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_fachada_para_o_cad(self):
        """Perfil → Para o CAD…: a fachada com as linhas por cima; no Gabinete só abre a pasta."""
        from test_planta_nuvem import fachada, gravar_nuvem, no_sitio
        nuvem = gravar_nuvem("ensaio_fachada_ui.copc.laz", fachada()).name
        pid = AMB.projeto("ensaio_fachada_ui", epsg=3763, nuvens=[nuvem])
        v = Pagina(f"/app/visualizador.html?projeto={pid}")
        esperar(lambda: v.js("() => !!window.corte && !!document.getElementById('ct-janela') && viewer.scene.pointclouds.length > 0"), 40, "o perfil não carregou")
        a, b = no_sitio((0, 0))[0], no_sitio((10, 0))[0]
        v.js("([a, b]) => corte.abrirPerfil({x: a[0], y: a[1], z: 100}, {x: b[0], y: b[1], z: 100}, 1)", [a.tolist(), b.tolist()])
        esperar(lambda: "pontos" in v.js("() => document.getElementById('ct-rodape').textContent"), 40, "o perfil não leu")
        v.pg.click("#ct-cad")
        self.assertEqual(v.js("() => document.getElementById('ct-ex-tipo').value"), "fachada")
        v.pg.select_option("#ct-ex-cor", "altura")
        v.pg.click("#ct-ex-gerar")
        esperar(lambda: (v.js("() => corte.planta()?.linhas.length") or 0) > 0, 40, "não desenhou as linhas")
        self.assertIn("“fachada” guardada", v.js("() => document.getElementById('ct-ex-nota').textContent"))
        self.assertEqual(v.erros, [])
        v.fechar()
        p = Pagina(f"/app/topo.html?projeto={pid}")
        esperar(lambda: p.js("() => !!(window.CAD && window.REFERENCIAS)"), msg="o Gabinete não carregou")
        p.js("() => REFERENCIAS.abrirPainel()")
        esperar(lambda: p.js("() => document.querySelectorAll('#ref-painel [data-planta] [data-pasta]').length") == 1, msg="a fachada não apareceu")
        self.assertEqual(p.js("() => document.querySelectorAll('#ref-painel [data-imagem]').length"), 0)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_visualizador_esconder_grupo(self):
        """Desmarcar um grupo (mesmo o único) esconde os pontos dele na nuvem e nos perfis; "ver só este"; nada do Registo à vista."""
        pid = AMB.projeto("ensaio_esconder_grupo", epsg=3763)
        (AMB.raiz / "projetos" / pid / "pontos.json").write_text(json.dumps({"proximoNumero": 4, "pontos": [
            {"num": n, "x": x, "y": 0, "z": 100, "desc": d} for n, x, d in ((1, 0, "KP"), (2, 5, "KP"), (3, 9, "TN"))]}), "utf-8")
        v = Pagina(f"/app/visualizador.html?projeto={pid}")
        v.pg.set_default_timeout(8000)
        r = v.js("""async (u) => (await fetch(u, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({grupos: [
            {id: 'g1', nome: 'Keypoints', incluir: {numeros: '1-2'}, excluir: {}, cor: '#ff0000'}]})})).status""", f"/api/projetos/{pid}/grupos")
        self.assertEqual(r, 200)
        v.pg.reload()
        caixa = "#gr-bloco [data-mostrar='0']"
        esperar(lambda: v.js("(s) => !!document.querySelector(s) && picker.total() === 3", caixa), 30, "sem a lista dos grupos")
        for aba in ("lista", "grupos", "camadas", "cortes", "solo", "pontos"):   # (clicar no que já está aberto recolhe o painel)
            v.pg.click(f"#vz-rail [data-aba={aba}]")
            self.assertEqual(v.js("() => [...document.querySelectorAll('#pk-painel .titulo-painel')].filter((h) => h.offsetParent).length"), 1, aba)
            for sel, dono in (("#vz-vis", "lista"), ("#pk-busca", "lista"), ("#gr-bloco", "grupos")):   # cada bloco só no separador dele
                self.assertEqual(v.js("(s) => !!document.querySelector(s).offsetParent", sel), aba == dono, f"{sel} em {aba}")
        self.assertEqual(v.js("() => document.querySelectorAll('#pk-painel [data-aba=registo]').length"), 0)
        v.pg.click("#vz-rail [data-aba=grupos]")
        vis = lambda: v.js("() => picker.pontosVisiveis().map((p) => String(p.num))")
        self.assertTrue(v.pg.is_checked(caixa)); self.assertEqual(len(vis()), 3)
        v.pg.uncheck(caixa); esperar(lambda: vis() == ["3"], msg="desmarcar não escondeu")
        v.pg.reload()   # fica guardado
        esperar(lambda: v.js("(s) => !!document.querySelector(s) && picker.total() === 3", caixa), 30, "não reabriu")
        esperar(lambda: vis() == ["3"], msg="não ficou escondido depois de reabrir"); self.assertFalse(v.pg.is_checked(caixa))
        so = "#gr-bloco [data-acao='so:0']"
        v.pg.click(so); esperar(lambda: vis() == ["1", "2"], msg="ver só este")
        v.pg.click(so); esperar(lambda: vis() == ["3"], msg="voltar ao que estava")
        v.pg.click(so); esperar(lambda: vis() == ["1", "2"], msg="ver só este")
        v.pg.route("**/pontos", lambda r: (time.sleep(1.5), r.continue_()))   # muitos pontos: chegam tarde, e o filtro vale na mesma
        v.pg.reload()
        esperar(lambda: v.js("(s) => !!document.querySelector(s) && picker.total() === 3", caixa), 30, "não reabriu com os pontos lentos")
        esperar(lambda: vis() == ["1", "2"], msg="com os pontos lentos, o filtro perdeu-se")
        v.pg.unroute("**/pontos")
        v.pg.uncheck(caixa); self.assertEqual(vis(), ["3"])   # desmarcar o último do "ver só" esconde-o
        v.pg.check(caixa); self.assertEqual(len(vis()), 3)
        self.assertGreater(v.js("() => document.querySelector('#gr-bloco .nm').clientWidth"), 90)   # os botões não tapam o nome
        self.assertEqual(v.erros, [])
        v.fechar()
        # no Registo, os grupos e a visualização estão nas Camadas e só lá
        g = Pagina(f"/app/registo.html?projeto={pid}")
        esperar(lambda: g.js("() => !!document.querySelector('#gr-bloco [data-mostrar]')"), 30, "o Registo não abriu")
        for aba in ("trajetoria", "camadas", "registo"):
            g.pg.click(f"#vz-rail [data-aba={aba}]")
            for sel in ("#vz-vis", "#gr-bloco"):
                self.assertEqual(g.js("(s) => !!document.querySelector(s).offsetParent", sel), aba == "camadas", f"{sel} em {aba}")
        self.assertEqual(g.erros, [])
        g.fechar()

    def test_gabinete_esconder_grupo(self):
        """Na planta, a caixa do grupo é "à vista", como no visualizador: desmarcar o único grupo esconde os pontos dele."""
        pid = AMB.projeto("ensaio_esconder_grupo_gab", epsg=3763)
        (AMB.raiz / "projetos" / pid / "pontos.json").write_text(json.dumps({"proximoNumero": 4, "pontos": [
            {"num": n, "x": x, "y": 0, "z": 100, "desc": d} for n, x, d in ((1, 0, "KP"), (2, 5, "KP"), (3, 9, "TN"))]}), "utf-8")
        _post(f"/api/projetos/{pid}/grupos", {"grupos": [{"id": "g1", "nome": "Keypoints", "incluir": {"numeros": "1-2"}, "excluir": {}, "cor": "#ff0000"}]})
        p = Pagina(f"/app/topo.html?projeto={pid}")
        p.pg.set_default_timeout(8000)
        caixa, so = "#gs-gestor [data-mostrar='0']", "#gs-gestor [data-acao='so:0']"
        cor = lambda: p.js("() => [1, 2, 3].map((n) => { const c = window.corPontoSup({num: n}); return c === undefined ? 'normal' : c; })")
        def abrir():
            esperar(lambda: p.js("(s) => !!document.querySelector(s)", caixa), 30, "sem a lista dos grupos")
            p.js("() => NAVEGACAO.irSub('dados', 'grupos')")
        abrir()
        self.assertTrue(p.pg.is_checked(caixa)); self.assertEqual(cor(), ["normal"] * 3)
        p.pg.uncheck(caixa); esperar(lambda: cor() == [None, None, "normal"], msg="desmarcar não escondeu")
        p.pg.reload(); abrir()   # fica guardado
        esperar(lambda: cor() == [None, None, "normal"], msg="não ficou escondido depois de reabrir"); self.assertFalse(p.pg.is_checked(caixa))
        p.pg.click(so); esperar(lambda: cor() == ["#ff0000", "#ff0000", None], msg="ver só este")
        p.pg.uncheck(caixa); esperar(lambda: cor() == [None, None, "normal"], msg="desmarcar o último do ver só")
        p.pg.check(caixa); esperar(lambda: cor() == ["normal"] * 3, msg="voltar a mostrar")
        self.assertGreater(p.js("() => document.querySelector('#gs-gestor .nm').clientWidth"), 60)   # os botões não tapam o nome
        self.assertEqual(p.erros, [])
        p.fechar()

    def _gabinete_com_pontos(self, pid):
        """Projeto de ensaio com 30 pontos numa grelha de 10 m, aberto no Gabinete, e uma função que dá a posição no ecrã."""
        AMB.projeto(pid, epsg=3763)
        (AMB.raiz / "projetos" / pid / "pontos.json").write_text(json.dumps({"proximoNumero": 31, "pontos": [
            {"num": 1 + i * 5 + j, "x": i * 10, "y": j * 10, "z": 100 + i + j % 2, "desc": "TN"} for i in range(6) for j in range(5)]}), "utf-8")
        p = Pagina(f"/app/topo.html?projeto={pid}")
        p.pg.set_default_timeout(8000)
        esperar(lambda: p.js("() => window.PONTOS?.lista?.().length === 30 && !!window.HISTORICO"), 30, "sem os pontos")
        return p

    def test_desfazer_pontos_por_ordem(self):
        """Ctrl+Z desfaz pela ordem das ações em qualquer separador: os pontos apagados voltam antes de sair a linha desenhada antes deles."""
        p = self._gabinete_com_pontos("ensaio_desfazer_pontos")
        n = lambda: p.js("() => [PONTOS.lista().length, CAD.linhas().length]")
        p.js("""() => { NAVEGACAO.irSub('desenho', 'cad'); const e = CAD.estado();
            e.linhas.push({id: 'q', camada: 'MUROS', pts: [[-5,-5,0],[25,-5,0],[25,25,0],[-5,25,0]], fechada: true}); CAD.repor(e); agendarGravacao(); }""")
        self.assertEqual(n(), [30, 1])
        p.js("() => { NAVEGACAO.irSub('dados', 'pontos'); SELPONTOS.todos(); }")
        p.pg.keyboard.press("Delete")
        p.js("() => { ferramenta('pt:selecionar'); cv.focus?.(); }")
        if n()[0] == 30:
            p.pg.keyboard.press("Delete")
        esperar(lambda: n() == [0, 1], msg="não apagou os pontos")
        p.js("() => NAVEGACAO.irSub('desenho', 'cad')")
        self.assertIn("pontos apagados", p.pg.get_attribute("#btn-desfazer", "title"))
        p.pg.keyboard.press("Control+z"); esperar(lambda: n() == [30, 1], msg="o Ctrl+Z não repôs os pontos (ou tirou a linha)")
        p.pg.keyboard.press("Control+y"); esperar(lambda: n() == [0, 1], msg="refazer")
        p.pg.keyboard.press("Control+z"); esperar(lambda: n() == [30, 1], msg="desfazer outra vez")
        esperar(lambda: not p.pg.is_disabled("#btn-desfazer") and p.js("() => HISTORICO.estado().refazer") == 1)
        p.pg.keyboard.press("Control+z"); esperar(lambda: n() == [30, 0], msg="a linha sai a seguir")
        # o botão Repor tira a entrada da fila: o Ctrl+Z seguinte não repete
        p.js("() => { NAVEGACAO.irSub('dados', 'pontos'); ferramenta('pt:selecionar'); SELPONTOS.todos(); }")
        p.pg.keyboard.press("Delete"); esperar(lambda: n()[0] == 0)
        p.pg.click("[data-pps-repor]"); esperar(lambda: n()[0] == 30)
        self.assertEqual(p.js("() => HISTORICO.estado()"), {"desfazer": 0, "refazer": 0})
        # apagar um só, na lista do painel
        p.pg.click("#pontos-painel [data-del] >> nth=0"); esperar(lambda: n()[0] == 29)
        p.pg.keyboard.press("Control+z"); esperar(lambda: n()[0] == 30, msg="o ponto apagado na lista não voltou")
        self.assertEqual(len(json.loads((AMB.raiz / "projetos/ensaio_desfazer_pontos/pontos.json").read_text("utf-8"))["pontos"]), 30)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_superficie_triangular_e_cancelar(self):
        """Triangular sem superfície propõe criá-la; nas perguntas, Cancelar e Esc não apagam nada; a superfície desfaz-se e refaz-se."""
        p = self._gabinete_com_pontos("ensaio_triangular")
        tri = lambda: p.js("() => S.tri.length"); msg = lambda: p.js("() => document.getElementById('msg').textContent")
        p.js("() => { NAVEGACAO.irSub('terreno', 'tri'); }")
        p.pg.click("#btn-retri"); p.pg.wait_for_selector("dialog.escolha")
        self.assertIn("30 pontos", p.pg.inner_text("dialog.escolha"))
        p.pg.keyboard.press("Enter")   # o foco está em Cancelar
        p.pg.wait_for_selector("dialog.escolha", state="detached"); self.assertEqual(tri(), 0)
        self.assertNotIn("de novo", msg())
        p.pg.click("#btn-retri"); p.pg.click("dialog.escolha button.principal")
        esperar(lambda: tri() > 20, msg="não criou a superfície"); total = tri()
        esperar(lambda: "criada com 30" in msg())
        # apagar por polilinha: três respostas
        p.js("""() => { const e = CAD.estado(); e.linhas.push({id: 'q', camada: 'MUROS', pts: [[5,5,0],[35,5,0],[35,35,0],[5,35,0]], fechada: true});
            CAD.repor(e); agendarGravacao(); ferramenta('apagar-linha'); desenhar(); }""")
        def clicar():
            x, y = p.js("() => { const r = cv.getBoundingClientRect(), q = paraEcra(20, 5); return [q[0] + r.left, q[1] + r.top]; }")
            p.pg.mouse.click(x, y); p.pg.wait_for_selector("dialog.escolha")
        clicar(); p.pg.keyboard.press("Control+z"); p.pg.keyboard.press("Escape")
        p.pg.wait_for_selector("dialog.escolha", state="detached")
        self.assertEqual((tri(), p.js("() => CAD.linhas().length")), (total, 1), "Esc apagou (ou o Ctrl+Z passou por baixo da pergunta)")
        clicar(); p.pg.click("dialog.escolha button:has-text('Cancelar')"); p.pg.wait_for_selector("dialog.escolha", state="detached"); self.assertEqual(tri(), total)
        clicar(); p.pg.click("dialog.escolha button:has-text('de dentro')"); esperar(lambda: tri() < total); menos = tri()
        foto = lambda: p.js("() => JSON.stringify(S.tri.map((t) => t.join()).sort())"); depois = foto()
        p.pg.keyboard.press("Control+z"); esperar(lambda: tri() == total, msg="desfazer a superfície")
        clicar(); p.pg.click("dialog.escolha button:has-text('de fora')"); esperar(lambda: 0 < tri() < total)
        self.assertEqual(p.js("() => HISTORICO.estado().refazer"), 0)
        p.pg.keyboard.press("Control+z"); esperar(lambda: tri() == total)
        clicar(); p.pg.click("dialog.escolha button:has-text('de dentro')"); esperar(lambda: tri() == menos)
        for _ in range(2):   # desfazer e refazer, ida e volta
            p.pg.keyboard.press("Control+z"); esperar(lambda: tri() == total)
            p.pg.keyboard.press("Control+y"); esperar(lambda: tri() == menos, msg="refazer a superfície")
            self.assertEqual(foto(), depois)
        # um ponto tirado: volta e sai outra vez, com a lista dos removidos
        p.js("() => { removerPonto(29); }"); rem = lambda: p.js("() => [...S.removidos].length"); esperar(lambda: rem() == 1)
        p.pg.keyboard.press("Control+z"); esperar(lambda: rem() == 0); p.pg.keyboard.press("Control+y"); esperar(lambda: rem() == 1)
        # nova superfície: nome proposto, e aviso se ficar vazio
        p.js("() => NAVEGACAO.irSub('terreno', 'sups')"); p.pg.click("#sup-nova"); p.pg.wait_for_selector("#sn-nome")
        self.assertRegex(p.pg.input_value("#sn-nome"), r"^Superfície \d+$")
        p.pg.fill("#sn-nome", " "); p.pg.click("#sn-criar"); esperar(lambda: "nome para a superfície" in msg())
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_eixo_dxf_tres_respostas(self):
        """Importar o eixo de um DXF com uma estrada aberta: Cancelar não mexe em nada; criar nova e substituir fazem o que dizem."""
        import io
        import ezdxf
        p = self._gabinete_com_pontos("ensaio_eixo_dxf")
        doc = ezdxf.new(); doc.modelspace().add_lwpolyline([(0, 0), (20, 5), (50, 40)], dxfattribs={"layer": "EIXO"})
        f = io.StringIO(); doc.write(f); dxf = {"name": "eixo.dxf", "mimeType": "application/dxf", "buffer": f.getvalue().encode("utf-8")}
        def importar():
            with p.pg.expect_file_chooser() as c:
                p.js("() => ESTRADAS.importarDXF()")
            c.value.set_files(dxf)
        n = lambda: p.js("() => ESTRADAS.lista().length")
        importar(); esperar(lambda: n() == 1, msg="sem estrada aberta cria-se logo")
        p.js("() => { ESTRADAS.atual().pis.pop(); }")
        importar(); p.pg.wait_for_selector("dialog.escolha"); p.pg.keyboard.press("Escape")
        p.pg.wait_for_selector("dialog.escolha", state="detached"); p.pg.wait_for_timeout(200)
        self.assertEqual((n(), p.js("() => ESTRADAS.atual().pis.length")), (1, 2))
        importar(); p.pg.click("dialog.escolha button:has-text('Substituir')"); esperar(lambda: p.js("() => ESTRADAS.atual().pis.length") == 3)
        self.assertEqual(n(), 1)
        importar(); p.pg.click("dialog.escolha button:has-text('Criar estrada nova')"); esperar(lambda: n() == 2)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_seta_e_filtro(self):
        """A seta é a mesma em todos os separadores, com um só filtro; Shift junta, Ctrl tira; Delete e Esc iguais."""
        p = self._gabinete_com_pontos("ensaio_seta"); pg = p.pg
        p.js("""() => { NAVEGACAO.irSub('desenho', 'cad'); const e = CAD.estado();
            e.linhas.push({id: 'q', camada: 'MUROS', pts: [[2,2,0],[8,2,0],[8,8,0]], fechada: false}); CAD.repor(e);
            S.cam.cx = 25; S.cam.cy = 20; S.cam.esc = 9; desenhar(); }""")
        ec = lambda x, y: p.js("([x, y]) => { const r = cv.getBoundingClientRect(), q = paraEcra(x, y); return [q[0] + r.left, q[1] + r.top]; }", [x, y])
        conta = lambda: p.js("() => { const c = SETA.conta(); return [c.desenho, c.cotas, c.pontos]; }")
        ferr = lambda: p.js("() => S.ferr")
        def ret(a, b, tecla=None):
            if tecla: pg.keyboard.down(tecla)
            pg.mouse.click(*ec(*a)); pg.mouse.move(*ec(*b)); pg.mouse.click(*ec(*b))
            if tecla: pg.keyboard.up(tecla)
        for g, s in (("dados", "pontos"), ("terreno", "tri"), ("desenho", "cotas"), ("desenho", "parcelas"), ("obra", "estradas"), ("desenho", "cad")):
            p.js("([g, s]) => NAVEGACAO.irSub(g, s)", [g, s]); self.assertEqual(ferr(), "cad:selecionar", s)
            self.assertTrue(pg.is_visible("#ferr-seta") and pg.is_visible("#seta-filtro"), s)
        # Tudo: a linha e os 4 pontos à volta; muda de separador e a seleção fica
        ret((-3, -3), (13, 13)); self.assertEqual(conta(), [1, 0, 4])
        esperar(lambda: pg.locator("[data-mis]").count() == 4, 3, "sem as Propriedades de tipos diferentes")
        p.js("() => NAVEGACAO.irSub('terreno', 'tri')"); self.assertEqual(conta(), [1, 0, 4])
        ret((17, -3), (23, 13), "Shift"); self.assertEqual(conta(), [1, 0, 6])
        ret((17, -3), (23, 3), "Control"); self.assertEqual(conta(), [1, 0, 5])
        pg.keyboard.down("Control"); pg.mouse.click(*ec(20, 10)); pg.keyboard.up("Control"); self.assertEqual(conta(), [1, 0, 4])
        pg.keyboard.press("Escape"); self.assertEqual(conta(), [0, 0, 0])
        # o filtro: igual em todos os separadores e guardado; largar o que ele não deixa
        pg.select_option("#seta-filtro", "desenho"); ret((-3, -3), (13, 13)); self.assertEqual(conta(), [1, 0, 0])
        p.js("() => NAVEGACAO.irSub('dados', 'pontos')"); self.assertEqual(p.js("() => SETA.filtro()"), "desenho")
        pg.select_option("#seta-filtro", "pontos"); self.assertEqual(conta(), [0, 0, 0])
        # laço (arrastar), só pontos
        pg.mouse.move(*ec(25, -4)); pg.mouse.down()
        for q in ((45, -4), (45, 14), (25, 14)): pg.mouse.move(*ec(*q), steps=4)
        pg.mouse.up(); self.assertEqual(conta(), [0, 0, 4])
        # Esc: larga o retângulo, volta à seta, limpa
        p.js("() => ferramenta('virar')"); pg.keyboard.press("Escape"); self.assertEqual(ferr(), "cad:selecionar"); self.assertEqual(conta(), [0, 0, 4])
        pg.mouse.click(*ec(-6, -6)); pg.keyboard.press("Escape"); self.assertEqual(conta(), [0, 0, 4])
        pg.keyboard.press("Escape"); self.assertEqual(conta(), [0, 0, 0])
        # Delete sem nada diz porquê; com tipos diferentes apaga tudo (uma pergunta) e desfaz-se
        pg.keyboard.press("Delete"); self.assertIn("nada escolhido", p.js("() => document.getElementById('msg').textContent"))
        pg.select_option("#seta-filtro", "tudo"); ret((-3, -3), (13, 13)); p.js("() => NAVEGACAO.irSub('terreno', 'tri')")
        pg.keyboard.press("Delete")
        n = lambda: p.js("() => [PONTOS.lista().length, CAD.linhas().length]")
        esperar(lambda: n() == [26, 0], msg="não apagou tudo"); self.assertEqual(conta(), [0, 0, 0])
        for _ in range(2):
            pg.keyboard.press("Control+z"); time.sleep(0.6)
        esperar(lambda: n() == [30, 1], msg="não repôs tudo")
        # os botões mostram o comando (com a linha à vista) ou a letra
        k = lambda f: p.js("(f) => document.querySelector(`[data-ferr=\"${f}\"] kbd`).textContent", f)
        self.assertEqual([k("cad:trim"), k("cad:copiar"), k("virar")], ["TR", "CO", "VA"])
        p.js("() => COMANDOS.executar('t')"); self.assertEqual(ferr(), "cad:trim")
        p.js("() => COMANDOS.executar('va')"); self.assertEqual(ferr(), "virar")
        p.js("() => { ferramenta('cad:selecionar'); COMANDOS.aplicar(false); }"); self.assertEqual([k("cad:trim"), k("virar")], ["T", "V"])
        p.js("() => NAVEGACAO.irSub('terreno', 'tri')"); pg.keyboard.press("f"); self.assertEqual(ferr(), "forcar")
        p.js("() => COMANDOS.aplicar(true)")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_layout_retangulo_e_laco(self):
        """No Layout: dois cliques = retângulo, arrastar = laço; Shift junta, Ctrl tira, Esc cancela."""
        pid = AMB.projeto("ensaio_layout_sel", epsg=3763); p = Pagina(f"/app/layout.html?projeto={pid}"); pg = p.pg
        pg.click("#b-novo"); pg.fill("dialog.pedir input", "Ensaio"); pg.keyboard.press("Enter"); pg.wait_for_selector("#g-elems", state="attached"); time.sleep(0.6)
        c = pg.locator("svg:has(#g-elems)").bounding_box(); X, Y = c["x"] + c["width"] / 2, c["y"] + c["height"] / 2
        n = lambda: pg.locator("#g-elems > [data-id]").count(); n0 = n()
        for i in (0, 1):   # dois retângulos no meio da folha
            pg.keyboard.press("r"); pg.mouse.move(X - 100 + i * 100, Y - 20); pg.mouse.down(); pg.mouse.move(X - 60 + i * 100, Y + 20, steps=3); pg.mouse.up()
        self.assertEqual(n(), n0 + 2)
        sel = lambda: int((re.search(r"(\d+) escolhido", pg.inner_text("#info")) or [0, 0])[1])
        pg.keyboard.press("Escape"); self.assertEqual(sel(), 0)
        def ret(a, b, tecla=None):
            if tecla: pg.keyboard.down(tecla)
            pg.mouse.click(X + a[0], Y + a[1]); pg.mouse.move(X + b[0], Y + b[1]); pg.mouse.click(X + b[0], Y + b[1])
            if tecla: pg.keyboard.up(tecla)
        ret((-110, -40), (-50, 40)); self.assertEqual(sel(), 1)
        ret((-10, -40), (50, 40), "Shift"); self.assertEqual(sel(), 2)
        ret((-110, -40), (-50, 40), "Control"); self.assertEqual(sel(), 1)
        pg.mouse.move(X - 115, Y - 40); pg.mouse.down()
        for q in ((55, -40), (55, 40), (-115, 40)): pg.mouse.move(X + q[0], Y + q[1], steps=4)
        pg.mouse.up(); self.assertEqual(sel(), 2)
        pg.mouse.click(X - 115, Y - 40); pg.keyboard.press("Escape"); self.assertEqual(sel(), 2)
        pg.keyboard.press("Delete"); self.assertEqual(n(), n0)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_sigef_delete_parcela(self):
        """No SIGEF, Delete apaga a parcela escolhida (aviso com Desfazer) e Ctrl+Z repõe-a; sem nada, diz o que falta."""
        pid = AMB.projeto_sigef("ensaio_sigef_delete"); p = Pagina(f"/app/sigef.html?projeto={pid}"); pg = p.pg
        n = lambda: pg.locator("[data-parcela]").count(); esperar(lambda: n() == 2, msg="sem as parcelas")
        pg.keyboard.press("Delete"); self.assertIn("Selecione uma parcela", pg.inner_text("body")); self.assertEqual(n(), 2)
        pg.locator("[data-parcela]").first.click(); pg.keyboard.press("Delete"); esperar(lambda: n() == 1, msg="o Delete não apagou a parcela")
        pg.keyboard.press("Control+z"); esperar(lambda: n() == 2, msg="o Ctrl+Z não repôs a parcela")
        pg.locator("[data-parcela]").first.click(); pg.keyboard.press("Delete"); esperar(lambda: n() == 1); pg.click("#aviso-apagado button"); esperar(lambda: n() == 2, msg="o botão Desfazer não repôs a parcela")
        self.assertFalse(pg.is_visible("#aviso-apagado"))
        self.assertEqual(p.erros, [])
        p.fechar()

    # ------------------------------------------------------------ ecrã e começo (lote 3)
    def test_menu_mais_e_alfinete(self):
        """As páginas menos usadas vivem no menu Mais; o alfinete fixa-as na barra e fica guardado."""
        pid = AMB.projeto("ensaio_mais"); p = Pagina(f"/app/projeto.html?projeto={pid}"); pg = p.pg
        for a in ("inicio", "projeto", "visualizador", "superficie", "layout"): self.assertTrue(pg.is_visible(f"#aba-{a}"), a)
        for a in ("sigef", "gnss", "redes", "voos", "registo", "foto", "regras"): self.assertFalse(pg.is_visible(f"#aba-{a}"), a)
        pg.click("#abas-mais"); self.assertTrue(pg.is_visible("#aba-gnss"))
        pg.click("[data-fixar=aba-gnss]"); pg.keyboard.press("Escape")
        self.assertTrue(pg.is_visible("#aba-gnss")); self.assertFalse(pg.is_visible("#aba-voos"))
        pg.reload(); pg.wait_for_selector("#aba-gnss", state="visible")
        pg.click("#abas-mais"); pg.click("[data-fixar=aba-gnss]"); pg.keyboard.press("Escape"); self.assertFalse(pg.is_visible("#aba-gnss"))
        pg.click("#abas-mais"); pg.click("#aba-gnss"); pg.wait_for_url("**/gnss.html*")
        self.assertTrue(pg.is_visible("#aba-gnss"))                                    # a página aberta está sempre à vista
        self.assertEqual(p.erros, []); p.fechar()

    def test_ecra_do_portatil(self):
        """A 1366×680: barra numa linha, linha de comando numa linha e perto de metade da janela para o desenho."""
        p = self._gabinete_com_pontos("ensaio_ecra"); pg = p.pg
        pg.set_viewport_size({"width": 1366, "height": 680}); time.sleep(0.6)
        c = p.js("() => { const r = cv.getBoundingClientRect(); return r.width * r.height / (innerWidth * innerHeight); }")
        self.assertGreater(c, 0.45); self.assertLess(p.js("() => document.querySelector('header.barra').offsetHeight"), 52)
        self.assertLess(p.js("() => document.getElementById('cmd-linha').offsetHeight"), 28)
        # a linha de comando abre o histórico ao clicar; a escrever, fecha
        pg.fill("#cmd-in", "XPTO"); pg.keyboard.press("Enter"); self.assertIn("XPTO", pg.inner_text("#cmd-ult"))
        pg.click("#cmd-in"); self.assertTrue(pg.is_visible("#cmd-hist")); pg.keyboard.type("L"); self.assertFalse(pg.is_visible("#cmd-hist"))
        pg.keyboard.press("Escape")
        # o que está na fita não se repete no painel; no modo coluna volta
        p.js("() => NAVEGACAO.irSub('dados', 'pontos')"); self.assertFalse(pg.is_visible("#pontos-painel [data-gp=importar]"))
        p.js("() => document.getElementById('vista').classList.remove('com-fita')"); self.assertTrue(pg.is_visible("#pontos-painel [data-gp=importar]"))
        p.js("() => document.getElementById('vista').classList.add('com-fita')")
        # Camadas só com o título fora do Desenho; Calcular volumes cabe
        p.js("() => NAVEGACAO.irSub('analise', 'volumes')"); time.sleep(0.5)
        self.assertFalse(pg.is_visible("#cd-cam .cd-corpo"))
        b = pg.locator("#btn-volumes").bounding_box(); lim = pg.locator("#cd-cam").bounding_box()
        self.assertLessEqual(b["y"] + b["height"], lim["y"] + 1)
        p.js("() => NAVEGACAO.irSub('desenho', 'cad')"); time.sleep(0.5); self.assertTrue(pg.is_visible("#cd-cam .cd-corpo"))
        # cores escuras: claras no ecrã, sem mexer nas que já se leem
        self.assertEqual(p.js("() => [corClara('#ffffff'), corClara('#f2c200')]"), ["#ffffff", "#f2c200"])
        self.assertNotEqual(p.js("() => corClara('#0000ff')"), "#0000ff")
        self.assertEqual(p.erros, []); p.fechar()

    def test_gabinete_vazio_e_proximo_passo(self):
        import shutil
        pid = "ensaio_vazio"; pasta = AMB.raiz / "projetos" / pid
        AMB.projeto(pid)
        for f in ("pontos.json", "obra.json"): (pasta / f).unlink(missing_ok=True)
        shutil.rmtree(pasta / "superficies", ignore_errors=True)
        p = Pagina(f"/app/projeto.html?projeto={pid}")
        esperar(lambda: p.pg.is_visible("#ir-importar"), msg="sem Importar pontos")
        self.assertEqual(p.js("() => [...document.querySelectorAll('.acoes-pagina .principal')].map((e) => e.id)"), ["ir-importar"])
        p.pg.click("#ir-importar"); self.assertTrue(p.pg.is_visible("#pontos-gestor")); self.assertEqual(p.erros, []); p.fechar()
        p = Pagina(f"/app/topo.html?projeto={pid}")
        p.pg.wait_for_selector("#gab-comecar", state="visible", timeout=8000)
        p.pg.click("[data-gc=digitar]"); self.assertFalse(p.pg.is_visible("#gab-comecar")); self.assertTrue(p.pg.is_visible("#pontos-painel [data-gp='d-ok']"))
        self.assertEqual(p.erros, []); p.fechar()

    def test_sigef_barra_fora_do_mapa(self):
        pid = AMB.projeto_sigef("ensaio_barra_sigef"); p = Pagina(f"/app/sigef.html?projeto={pid}"); time.sleep(0.5)
        m, b = p.pg.locator("#mapa").bounding_box(), p.pg.locator("#topo-mapa").bounding_box()
        self.assertLessEqual(b["y"] + b["height"], m["y"] + 1); self.assertEqual(p.erros, []); p.fechar()

    # ------------------------------------------------------------ palavras e janelas (lote 4)
    def test_apagar_sem_perguntar_e_desfazer(self):
        """Cada objeto da obra apaga-se sem perguntar; o botão Desfazer do aviso repõe tudo como estava."""
        p = self._gabinete_com_pontos("ensaio_apagar"); pg = p.pg
        p.js("""() => { window.confirm = () => { throw new Error('não devia perguntar'); };
            const pis = (y) => [{x: 0, y, R: 0, A: 0, id: 'p1'}, {x: 50, y, R: 0, A: 0, id: 'p2'}];
            const est = (id, nome, y) => ({id, nome, visivel: true, pk0: 0, ligar: true, esp: 20, esq: 30, dir: 30, pis: pis(y), pivs: [{d: 0, z: 102, R: 0}, {d: 50, z: 102, R: 0}], linha: [[0, y], [50, y]], seccoes: []});
            ESTRADAS.repor([est('e1', 'Estrada 1', 10), est('e2', 'Estrada 2', 30)]);
            ROTUNDAS.repor([{id: 'r1', nome: 'R1', visivel: true, centro: [25, 10], Re: 10, anel: 5, galgavel: 1, comprimento: 5, transversal: 0, plano: {z0: 102, i: 0, dir: 0}, ramos: [{az: 0, entrada: 4, saida: 4, ilheu: 0, Rentrada: 10, Rsaida: 10, estrada: 'e1'}]}]);
            LIGACOES.repor([{id: 'l1', nome: 'Ligação 1', principal: 'e1', secundaria: 'e2', raios: []}]);
            const d = DRENAGEM.estado(); d.sistemas.push({id: 'd1', nome: 'Coletor 1', tipo: 'coletor', calculo: 'jusante', visivel: true, caixas: [{id: 'c1', nome: 'CX1', x: 0, y: 0}, {id: 'c2', nome: 'CX2', x: 20, y: 0}], trocos: [{}]}); DRENAGEM.repor(d);
            AJUSTES.repor([{id: 'a1', tipo: 'perfil_linha', ativo: true, alvo: {estrada: 'e1', codigo: 'EP', lado: 1}, pts: [{d: 0, dz: 0}, {d: 20, dz: .1}]}]);
            const c = CAD.estado(), lote = {id: 'lt', camada: '0', pts: [[0,0,0],[20,0,0],[20,20,0],[0,20,0]], fechada: true}; c.linhas.push(lote); CAD.repor(c); PARCELAS.daLinha(lote);
            ANALISE.A.perfis = [{id: 'pf1', nome: 'Perfil 1', linha: [[0,0],[40,0]]}]; agendarGravacao(); }""")
        time.sleep(1.2)
        foto = lambda: p.js("() => JSON.stringify([ESTRADAS.lista(), ROTUNDAS.lista(), LIGACOES.lista(), DRENAGEM.estado(), AJUSTES.estado(), PARCELAS.estado().parcelas, ANALISE.A.perfis])")
        antes = foto()
        obra = lambda chave: p.js("(c) => { const s = document.querySelector(`[data-mais=\"${c}\"]`); s.value = 'apagar'; s.onchange(); }", chave)
        p.js("() => { NAVEGACAO.irSub('obra', 'estradas'); OBRA.filtrar(null); PERFIS.atualizar(); }")
        esperar(lambda: p.js("() => !!document.querySelector('[data-mais=\"estrada:e1\"]')"), msg="sem a lista da obra")
        passos = [("estrada", lambda: obra("estrada:e1"), "R1, Ligação 1"), ("rotunda", lambda: obra("rotunda:r1"), "R1"), ("ligação", lambda: obra("ligacao:l1"), "Ligação 1"),
                  ("coletor", lambda: p.js("() => document.querySelector('[data-dtirar=d1]').click()"), "Coletor 1"),
                  ("ajuste", lambda: p.js("() => document.querySelector('[data-ajtirar=a1]').click()"), "Ajuste apagado"),
                  ("perfil", lambda: obra("pf1"), "Perfil 1"),
                  ("parcela", lambda: p.js("() => { PARCELAS.daLinha({id: 'lt'}); PARCELAS.apagarSelecionada(); }"), "Parcela")]
        for nome, apagar, texto in passos:
            with self.subTest(nome):
                apagar(); self.assertNotEqual(foto(), antes, "não apagou"); self.assertIn(texto, pg.inner_text("#aviso-apagado"))
                pg.click("#aviso-apagado button"); esperar(lambda: foto() == antes, 5, "o Desfazer não repôs igual")
        # o aviso sai se entretanto se fez outra coisa: o botão nunca desfaz o que não anuncia
        obra("rotunda:r1"); p.js("() => { const e = CAD.estado(); e.linhas.push({id: 'q', camada: '0', pts: [[0,0,0],[5,5,0]]}); CAD.repor(e); agendarGravacao(); }")
        esperar(lambda: not pg.is_visible("#aviso-apagado"), 5, "o aviso ficou")
        # pontos do projeto: também sem perguntar
        p.js("() => { NAVEGACAO.irSub('dados', 'pontos'); SELPONTOS.todos(); SELPONTOS.apagar(); }"); n = lambda: p.js("() => PONTOS.lista().length")
        esperar(lambda: n() == 0); self.assertIn("30 pontos apagados", pg.inner_text("#aviso-apagado")); pg.click("#aviso-apagado button"); esperar(lambda: n() == 30, msg="os pontos não voltaram")
        self.assertEqual(p.erros, []); p.fechar()

    def test_janelas_para_escrever(self):
        """PEDIR: Enter aceita, Esc cancela, o obrigatório e os números ficam à espera; as teclas não chegam à página."""
        p = self._gabinete_com_pontos("ensaio_pedir"); pg = p.pg
        pedir = lambda campos: p.js("(c) => { window.__r = 'nada'; PEDIR('Ensaio', c).then((r) => { window.__r = r; }); }", campos)
        res = lambda: p.js("() => window.__r")
        C = [{"id": "n", "rot": "Número", "obrigatorio": True}, {"id": "z", "rot": "Cota", "tipo": "numero", "valor": "10"}, {"id": "o", "rot": "Origem", "tipo": "lista", "opcoes": [["a", "Alfa"], ["b", "Beta"]], "valor": "b"}]
        pedir(C); pg.keyboard.press("Enter"); self.assertTrue(pg.is_visible("dialog.pedir"))       # falta o número
        pg.keyboard.type("L 31"); pg.fill("dialog.pedir [name=z]", "abc"); pg.keyboard.press("Enter"); self.assertTrue(pg.is_visible("dialog.pedir"))
        pg.fill("dialog.pedir [name=z]", "12,5"); pg.keyboard.press("Enter"); esperar(lambda: res() != "nada"); self.assertEqual(res(), {"n": "L 31", "z": "12.5", "o": "b"})
        pedir(C); pg.keyboard.press("Escape"); esperar(lambda: res() is None); self.assertFalse(pg.is_visible("dialog.pedir"))
        # ponto novo: número, descrição e cota na mesma janela
        cx = pg.locator("#cv").bounding_box(); pg.keyboard.press("Escape")
        p.js("() => NAVEGACAO.irSub('desenho', 'cad')"); pg.mouse.click(cx["x"] + 40, cx["y"] + 40, button="right"); pg.wait_for_selector("text=/onto do projeto aqui|ponto.*aqui/i").click()
        self.assertEqual(p.js("() => [...document.querySelectorAll('dialog.pedir [name]')].map((e) => e.name)"), ["num", "desc", "z"])
        pg.fill("dialog.pedir [name=desc]", "MURO"); pg.fill("dialog.pedir [name=z]", "55,2"); pg.keyboard.press("Enter")
        esperar(lambda: p.js("() => PONTOS.lista().some((q) => q.desc === 'MURO' && +q.z === 55.2)"), msg="o ponto não entrou")
        self.assertEqual(p.erros, []); p.fechar()

    def test_ctrl_s_guarda_em_todas(self):
        """Ctrl+S: no Gabinete e nas Redes guarda já o que está à espera; nas páginas com botão guarda por ele; o estado vê-se em cima."""
        p = self._gabinete_com_pontos("ensaio_ctrl_s"); pg = p.pg
        obra = AMB.raiz / "projetos" / "ensaio_ctrl_s" / "obra.json"
        p.js("() => { window.gravarAgoraAntes = 1; const e = CAD.estado(); e.linhas.push({id: 'q', camada: 'CTRLS', pts: [[0,0,0],[5,5,0]]}); CAD.repor(e); agendarGravacao(); }")
        pg.keyboard.press("Control+s"); esperar(lambda: obra.exists() and "CTRLS" in obra.read_text("utf-8"), 5, "o Gabinete não guardou")
        self.assertEqual(p.erros, []); p.fechar()
        p = Pagina("/app/layout.html?projeto=ensaio_ctrl_s"); pg = p.pg
        pg.click("#b-novo"); pg.fill("dialog.pedir input", "L"); pg.keyboard.press("Enter"); pg.wait_for_selector("#g-elems", state="attached"); time.sleep(.6)
        c = pg.locator("svg:has(#g-elems)").bounding_box(); X, Y = c["x"] + c["width"] / 2, c["y"] + c["height"] / 2
        pg.keyboard.press("r"); pg.mouse.move(X, Y); pg.mouse.down(); pg.mouse.move(X + 40, Y + 40, steps=3); pg.mouse.up()
        self.assertIn("Alterações por guardar", pg.inner_text("#estado-gravar"))
        pg.keyboard.press("Control+s"); esperar(lambda: "Guardado às" in pg.inner_text("#estado-gravar"), msg="o Layout não guardou"); self.assertEqual(p.erros, []); p.fechar()
        p = Pagina("/app/regras.html?projeto=ensaio_ctrl_s"); self.assertTrue(p.pg.is_visible("header #btn-guardar")); self.assertTrue(p.js("() => !!window.PEDIR || !document.querySelector('script[src*=escolha]')"))
        self.assertEqual(p.erros, []); p.fechar()

    def test_visualizador_apagar_e_estado(self):
        """No Visualizador, apagar os pontos marcados não pergunta, o Desfazer repõe-nos e o estado de guardar aparece em cima."""
        pid = AMB.projeto("ensaio_vz_apagar", epsg=3763); p = Pagina(f"/app/visualizador.html?projeto={pid}"); pg = p.pg
        esperar(lambda: p.js("() => !!window.picker"), 30); n0 = p.js("() => picker.total()")
        p.js("() => { window.confirm = () => { throw new Error('não devia perguntar'); }; document.getElementById('pk-desc').value = 'TN'; for (let i = 0; i < 3; i++) picker.adicionar({x: i, y: 0, z: 0, nuvem: ''}); document.getElementById('pk-limpar').click(); }")
        self.assertEqual(p.js("() => picker.total()"), n0); self.assertIn("3 pontos pickados apagados", pg.inner_text("#aviso-apagado"))
        p.js("() => document.querySelector('#aviso-apagado button').click()"); self.assertEqual(p.js("() => picker.total()"), n0 + 3)
        esperar(lambda: "Guardado às" in (p.js("() => document.getElementById('estado-gravar')?.textContent") or ""), msg="sem o estado de guardar")
        self.assertEqual(p.erros, []); p.fechar()

    def test_projeto_novo_superficie_1(self):
        p = self._gabinete_com_pontos("ensaio_sup1")
        self.assertIn('"Superfície 1"', (AMB.raiz / "projetos" / "ensaio_sup1" / "superficies" / "indice.json").read_text("utf-8"))
        self.assertEqual(p.erros, []); p.fechar()

    # ---------------------------------------------------------------- lote 5 da revisão de utilização
    def test_redes_desfazer_e_refazer(self):
        """Redes: o ✕ não pergunta, o aviso desfaz, Ctrl+Z e Ctrl+Y andam pela fila e o que fica guardado é o que se vê."""
        import redes, test_redes, projeto_dados
        pid = AMB.projeto("ensaio_redes_hist", epsg=3763)
        redes.tratar_post("/api/redes/rede", {"projeto": pid, "rede": test_redes._rede_ensaio()})
        arq = projeto_dados.pasta(pid) / "redes" / "redes.json"
        no_disco = lambda: json.loads(arq.read_text("utf-8"))["redes"][0]
        p = Pagina(f"/app/redes.html?projeto={pid}"); pg = p.pg; pg.set_default_timeout(8000)
        p.js("() => { window.confirm = () => { throw new Error('não devia perguntar'); }; }")
        n = lambda q: p.js("(q) => document.querySelectorAll(q).length", q)
        esperar(lambda: n("[data-tirar]") == 3); self.assertTrue(pg.is_disabled("#btn-desfazer"))
        # só um botão amarelo com a rede aberta
        self.assertEqual(p.js("() => [...document.querySelectorAll('button.principal')].filter((b) => b.offsetParent).length"), 1)
        pg.click("[data-tirar='0']"); self.assertEqual(n("[data-tirar]"), 2); self.assertIn("tirado", pg.inner_text("#aviso-apagado"))
        pg.click("#aviso-apagado button"); self.assertEqual(n("[data-tirar]"), 3)
        pg.click("#btn-refazer"); self.assertEqual(n("[data-tirar]"), 2); pg.keyboard.press("Control+z"); self.assertEqual(n("[data-tirar]"), 3)
        est, lei = n("[data-tirar-e]"), n("[data-tirar-l]")
        pg.locator("[data-tirar-l]").first.click(); self.assertEqual(n("[data-tirar-l]"), lei - 1)
        pg.locator("[data-tirar-e]").first.click(); self.assertEqual(n("[data-tirar-e]"), est - 1)
        pg.keyboard.press("Control+z"); pg.keyboard.press("Control+z"); self.assertEqual((n("[data-tirar-e]"), n("[data-tirar-l]")), (est, lei))
        # escrever seguido numa caixa é uma só ação, também com o cursor lá dentro
        hi = lambda: pg.input_value("[data-est=hi]"); antes = hi()
        pg.locator("[data-est=hi]").first.fill(""); pg.locator("[data-est=hi]").first.type("1.77")
        pg.keyboard.press("Control+z"); self.assertEqual(pg.locator("[data-est=hi]").first.input_value(), antes)
        pg.keyboard.press("Control+y"); self.assertIn("1", pg.locator("[data-est=hi]").first.input_value()); self.assertNotEqual(pg.locator("[data-est=hi]").first.input_value(), antes)
        esperar(lambda: no_disco()["estacoes"][0]["hi"] == 1.77 and len(no_disco()["pontos"]) == 3, 8, "o refeito não ficou guardado")
        self.assertEqual(p.erros, []); p.fechar()

    def test_seccao_tipo_pergunta_antes_de_perder(self):
        """Secção tipo: Esc sem mudanças fecha; com mudanças pergunta. Continuar fica, Descartar larga, Aplicar aplica."""
        p = self._gabinete_com_pontos("ensaio_seccao_esc"); pg = p.pg; pg.set_viewport_size({"width": 1366, "height": 680})
        p.js("""() => { NAVEGACAO.irSub('obra', 'estradas'); ESTRADAS.repor([{id: 'e1', nome: 'Estrada 1', visivel: true, pk0: 0, ligar: true, esp: 20, esq: 30, dir: 30,
            pis: [{x: 0, y: 10, R: 0, A: 0, id: 'p1'}, {x: 50, y: 10, R: 0, A: 0, id: 'p2'}], pivs: [{d: 0, z: 102, R: 0}, {d: 50, z: 102, R: 0}], linha: [[0, 10], [50, 10]], seccoes: []}]); ESTRADAS.abrir('e1'); }""")
        esperar(lambda: pg.is_visible("#painel-estrada"))
        # o painel cabe entre a fita e o cabeçalho do perfil, e já não tem Guardar
        r = p.js("""() => { const c = (s) => document.querySelector(s).getBoundingClientRect(), a = c('#painel-estrada'); return [a.top - c('#ferramentas').bottom, c('#painel-perfil').top - a.bottom, a.height]; }""")
        self.assertGreaterEqual(r[0], 0, "tapa a fita"); self.assertGreaterEqual(r[1], 0, "tapa o perfil"); self.assertGreater(r[2], 120)
        self.assertEqual(p.js("() => document.querySelectorAll('#pe-guardar, #ro-guardar, #li-guardar').length"), 0)
        abrir = lambda: (p.js("() => SECCAO.abrirSeccao()"), esperar(lambda: pg.is_visible("#sec-aplicar")))
        aberta = lambda: pg.is_visible("#sec-aplicar")
        abrir(); pg.keyboard.press("Escape"); esperar(lambda: not aberta()); self.assertEqual(pg.locator("dialog[open]").count(), 0)
        abrir(); pg.click("#sec-sim"); pg.keyboard.press("Escape"); pg.click("dialog[open] >> text=Continuar a editar"); self.assertTrue(aberta())
        pg.click("#sec-fechar"); pg.click("dialog[open] >> text=Descartar"); esperar(lambda: not aberta())
        self.assertEqual(p.js("() => ESTRADAS.lista()[0].seccoes.length"), 0)
        abrir(); pg.click("#sec-sim"); pg.keyboard.press("Escape"); pg.click("dialog[open] button:has-text(\"Aplicar à estrada\")"); esperar(lambda: not aberta())
        self.assertEqual(p.js("() => ESTRADAS.lista()[0].seccoes.length"), 1)
        # os blocos: Voltar com mudanças por guardar também pergunta
        abrir(); pg.click("#sec-blocos"); pg.click("#b-novo"); pg.click("#b-voltar"); pg.click("dialog[open] >> text=Continuar a editar"); self.assertTrue(pg.is_visible("#b-guardar"))
        pg.click("#b-voltar"); pg.click("dialog[open] >> text=Descartar"); esperar(aberta); pg.keyboard.press("Escape"); esperar(lambda: not aberta())
        # o Guardar do cabeçalho do perfil continua a servir
        pg.click("#perfil-guardar"); self.assertEqual(p.erros, []); p.fechar()

    def test_unir_parcelas_cancelar_nao_une(self):
        """Unir: uma só pergunta; Cancelar não faz nada, e os dois botões dizem o que acontece à linha divisória."""
        p = self._gabinete_com_pontos("ensaio_unir_uma"); pg = p.pg
        p.js("""() => { const c = CAD.estado(), l = (id, a, b) => ({id, camada: '0', pts: [[...a, 0], [...b, 0]]});
            c.linhas.push(l('a', [0,0], [20,0]), l('b', [20,0], [40,0]), l('c', [40,0], [40,20]), l('d', [40,20], [20,20]), l('e', [20,20], [0,20]), l('f', [0,20], [0,0]), l('div', [20,0], [20,20]));
            CAD.repor(c);
            for (const x of [10, 30]) { ferramenta('cad:parcela'); window.cliqueAnalise('cad:parcela', x, 10, {clientX: 0, clientY: 0}); } }""")
        self.assertEqual(p.js("() => PARCELAS.lista().length"), 2)
        def unir():
            p.js("() => { PARCELAS.selecionar(PARCELAS.lista()[0].id); ferramenta('cad:unir'); window.cliqueAnalise('cad:unir', 30, 10, {clientX: 0, clientY: 0}); }")
            pg.wait_for_selector("dialog[open]")
        n = lambda: p.js("() => [PARCELAS.lista().length, CAD.linhas().filter((l) => l.id === 'div').length]")
        unir(); pg.click("dialog[open] >> text=Cancelar"); time.sleep(.2); self.assertEqual(n(), [2, 1])
        unir(); pg.click("dialog[open] >> text=Unir e deixar a linha"); esperar(lambda: n() == [1, 1], msg="não uniu")
        self.assertEqual(p.erros, []); p.fechar()

    def test_voos_delete_e_desfazer(self):
        """Voos: Delete apaga o voo escolhido sem perguntar; o aviso e o Ctrl+Z repõem voos e blocos."""
        from urllib.parse import quote
        p = Pagina("/app/voos.html?pasta=" + quote(str(projeto_voos()))); pg = p.pg; pg.set_default_timeout(8000)
        esperar(lambda: p.js("() => !!window.VOOS?.projeto()"), msg="o projeto não abriu")
        p.js("() => { window.confirm = () => { throw new Error('não devia perguntar'); }; }")
        n = lambda: p.js("() => [VOOS.projeto().blocos.length, VOOS.projeto().blocos[0]?.voos.length ?? 0]")
        p.js("() => VOOS.selecionar({tipo: 'voo', id: 'v1'})"); pg.keyboard.press("Delete"); self.assertEqual(n(), [1, 1])
        pg.click("#aviso-apagado button"); self.assertEqual(n(), [1, 2])
        p.js("() => VOOS.selecionar({tipo: 'bloco', id: 'b1'})"); pg.click("[data-acao=apagar-bloco]"); self.assertEqual(n()[0], 0)
        pg.keyboard.press("Control+z"); self.assertEqual(n(), [1, 2]); self.assertEqual(p.erros, []); p.fechar()

    def test_paginas_vazias_dizem_por_onde_comecar(self):
        """Registo sem nuvens, GNSS sem sessões e Fotogrametria: a página diz o que fazer a seguir."""
        pid = AMB.projeto("ensaio_vazias", epsg=3763)
        p = Pagina(f"/app/registo.html?projeto={pid}"); esperar(lambda: p.pg.locator("#rg-ir-projeto").count() == 1, 20, "o Registo não diz que faltam nuvens")
        self.assertNotIn("A carregar", p.js("() => document.getElementById('rg-corpo').textContent"))
        self.assertTrue(p.pg.is_disabled("#btn-desfazer")); self.assertIn("deslig", p.js("() => document.getElementById('pk-modo').textContent.toLowerCase()"))
        # desfazer e refazer pelos botões, sem precisar de nuvens
        p.js("() => { REGISTO.st.estado.grupos = {g: {nome: 'G'}}; REGISTO.st.hist.push(JSON.stringify({nuvens: {}, ligacoes: [], bloco: null, grupos: {}, juntas: []})); }")
        g = lambda: p.js("() => Object.keys(REGISTO.st.estado.grupos).length"); esperar(lambda: p.pg.is_enabled("#btn-desfazer"))
        p.pg.click("#btn-desfazer"); self.assertEqual(g(), 0); p.pg.click("#btn-refazer"); self.assertEqual(g(), 1); p.pg.keyboard.press("Control+z"); self.assertEqual(g(), 0); p.pg.keyboard.press("Control+y"); self.assertEqual(g(), 1)
        self.assertEqual(p.erros, []); p.fechar()
        p = Pagina(f"/app/gnss.html?projeto={pid}"); esperar(lambda: p.pg.locator("#painel ol li").count() == 4, msg="o GNSS não mostra os passos"); self.assertEqual(p.erros, []); p.fechar()
        p = Pagina(f"/app/fotogrametria.html?projeto={pid}"); esperar(lambda: p.pg.locator("[role=tab][aria-selected=true][data-aba=voos]").count() == 1, msg="não abre em Voos")
        self.assertEqual(p.js("() => [...document.querySelectorAll('[role=tab][data-aba]')].at(-1).dataset.aba"), "planear"); self.assertEqual(p.erros, []); p.fechar()

    def test_fotogrametria_apagar_voo_tres_botoes(self):
        """Apagar um voo: Cancelar não apaga nada; "deixar a pasta" apaga só o voo e "tudo" também a pasta de trabalho."""
        import fotogrametria as F
        pid = AMB.projeto("ensaio_foto_apagar", epsg=3763)
        for v in ("v1", "v2"):
            F.pasta_voo(pid, v).mkdir(parents=True); F.pasta_trabalho(pid, v).mkdir(parents=True)
            F.gravar_json(F.pasta_voo(pid, v) / "voo.json", {"nome": v, "pasta_fotos": str(AMB.tmp), "epsg": 3763, "criado_em": "", "camara": {}, "sem_gps": 0, "opcoes": {},
                "fotos": [{"nome": "a.jpg", "x": 0, "y": 0, "z": 100, "lat": 39.6, "lon": -8.1, "largura": 4000, "altura": 3000}]})
        p = Pagina(f"/app/fotogrametria.html?projeto={pid}"); pg = p.pg; pg.set_default_timeout(8000)
        p.js("() => { window.confirm = () => { throw new Error('não devia usar a janela do Windows'); }; }")
        ha = lambda v: ((F.pasta_voo(pid, v) / "voo.json").is_file(), F.pasta_trabalho(pid, v).is_dir())
        for v, rot, fica in (("v1", "Cancelar", (True, True)), ("v1", "Apagar e deixar a pasta", (False, True)), ("v2", "Apagar tudo", (False, False))):
            with self.subTest(rot):
                p.js("(v) => escolherVoo(v)", v); esperar(lambda: pg.is_visible("#btn-apagar-voo")); pg.click("#btn-apagar-voo")
                pg.click(f"dialog[open] >> text={rot}"); time.sleep(.4); esperar(lambda: ha(v) == fica, 5, f"{ha(v)}")
        p.fechar()

    def test_pilhas_de_madeira(self):
        """Cortes → Medir pilhas: contorno sugerido e desenhado à mão, espessura, coluna seguinte, desfazer, guardar e exportar."""
        from test_pilhas import AREA, eixo, nuvem as pontos
        from test_planta_nuvem import gravar_nuvem
        nuvem = gravar_nuvem("ensaio_pilhas_ui.copc.laz", pontos()).name
        pid = AMB.projeto("ensaio_pilhas_ui", epsg=3763, nuvens=[nuvem])
        v = Pagina(f"/app/visualizador.html?projeto={pid}")
        esperar(lambda: v.js("() => !!window.PILHAS && !!document.getElementById('pl-janela') && viewer.scene.pointclouds.length > 0"), 40, "o visualizador não carregou")
        v.pg.set_default_timeout(8000)
        v.js("() => PILHAS.abrir()")
        nota = lambda: v.js("() => document.getElementById('pl-nota').textContent")
        cols = lambda: v.js("() => PILHAS.dados().flatMap((p) => p.colunas)")
        a, b = eixo(1.25)
        v.js("([a, b]) => corte.abrirPerfil({x: a[0], y: a[1], z: 100}, {x: b[0], y: b[1], z: 100}, 1)", [a, b])
        esperar(lambda: v.js("() => !!corte.estado().dados && !document.getElementById('pl-sugerir').disabled"), 40, "o perfil não leu")
        v.pg.click("#pl-sugerir")
        self.assertEqual(len(cols()), 1, nota())
        self.assertIn("Falta a espessura", nota())
        area = lambda i=0: v.js("(i) => PILHAS_GEO.area(PILHAS.dados().flatMap((p) => p.colunas)[i].pts)", i)
        self.assertAlmostEqual(area(), AREA, delta=AREA * .02)
        v.pg.fill("#pl-esp", "2,5"); v.pg.press("#pl-esp", "Tab")
        esperar(lambda: cols()[0]["esp"] == 2.5, msg="não ficou a espessura")
        # a coluna seguinte: anda 2,5 m para o lado, e o contorno à mão (sem colar) fecha no primeiro vértice
        v.pg.click("#pl-depois")
        esperar(lambda: v.js("() => PILHAS.selecionada() === null && !document.getElementById('pl-desenhar').disabled && /pontos|contorno/.test(document.getElementById('ct-rodape').textContent)"), 40, "não andou para a coluna seguinte")
        time.sleep(.5)
        r = v.js("() => { const r = document.getElementById('ct-tela').getBoundingClientRect(); return [r.left, r.top, window.devicePixelRatio]; }")
        def tela(s, z):
            x, y = v.js("([s, z]) => corte.paraTela(s, z - corte.estado().dados.zBase)", [s, z])
            return r[0] + x / r[2], r[1] + y / r[2]
        v.pg.click("#pl-desenhar")
        P = [(2, 100), (4, 102), (20, 102), (22, 100)]
        v.pg.keyboard.down("Shift")
        for q in P + P[:1]:
            v.pg.mouse.click(*tela(*q))
        v.pg.keyboard.up("Shift")
        self.assertEqual(len(cols()), 2, nota())
        self.assertEqual(cols()[1]["esp"], 2.5)
        self.assertAlmostEqual(area(1), 36, delta=1.5)
        self.assertEqual(v.js("() => picker.pontos().length"), 0)          # os cliques não criaram pontos
        # arrastar um vértice, desfazer e refazer
        antes = area(1)
        v.pg.mouse.move(*tela(*cols()[1]["pts"][1])); v.pg.mouse.down(); v.pg.mouse.move(*tela(4, 103), steps=4); v.pg.mouse.up()
        self.assertGreater(area(1), antes + 5)
        v.pg.keyboard.press("Control+z"); self.assertAlmostEqual(area(1), antes, places=6)
        v.pg.keyboard.press("Control+y"); self.assertGreater(area(1), antes + 5)
        v.pg.keyboard.press("Control+z")
        # prolongar o perfil não mexe no contorno; voltar à primeira pela tabela
        mundo = lambda i: v.js("(i) => { const c = PILHAS.dados()[0].colunas[i]; return PILHAS_GEO.mundo({a: {x: c.a[0], y: c.a[1]}, b: {x: c.b[0], y: c.b[1]}}, c.pts[0][0]); }", i)
        m0 = mundo(1)
        v.js("() => { const e = corte.estado(), k = 1 / 24, d = [(e.b.x - e.a.x) * k, (e.b.y - e.a.y) * k]; corte.abrirPerfil({ ...e.a, x: e.a.x - d[0], y: e.a.y - d[1] }, e.b, e.largura); }")
        esperar(lambda: abs(cols()[1]["pts"][0][0] - 3) < .1, 20, "o contorno não acompanhou o eixo")
        m1 = mundo(1)
        self.assertLess(abs(m0[0] - m1[0]) + abs(m0[1] - m1[1]), 1e-6)
        self.assertAlmostEqual(area(1), antes, places=6)
        v.pg.click("#pl-tabela tr.pl-c:nth-child(2) td:nth-child(2)")
        esperar(lambda: v.js("() => PILHAS.selecionada()") == cols()[0]["id"], 20, "não abriu a primeira coluna")
        total = lambda: v.js("() => document.getElementById('pl-total').textContent")
        certo = (area(0) + area(1)) * 2.5
        self.assertAlmostEqual(float(total().replace(",", ".")), certo, delta=.01)
        self.assertEqual(v.js("() => viewer.scene.measurements.filter((m) => m.name === 'Pilha').length"), 2)
        foto = __import__("os").environ.get("VERTICE_FOTOS")
        v.js("() => viewer.fitToScreen()"); time.sleep(2)
        if foto:
            v.pg.screenshot(path=foto + "/pilhas.png")
        v.pg.click("#pl-exportar")
        esperar(lambda: "Guardado em" in nota(), 90, "não exportou")
        pasta = Path(nota().split("Guardado em ")[1].split(".html")[0].rstrip("."))
        h = (pasta / "pilhas_relatorio.html").read_text("utf-8")
        self.assertIn("<img src='data:image/jpeg;base64,", h)
        if foto:
            (Path(foto) / "pilhas_relatorio.html").write_text(h, "utf-8")
            import shutil
            [shutil.copy(pasta / n, foto) for n in ("pilhas.xlsx", "pilhas_perfis.dxf", "pilhas_3d.dxf")]
        self.assertEqual(v.erros, [])
        v.fechar()
        v = Pagina(f"/app/visualizador.html?projeto={pid}")                # ficou guardado
        esperar(lambda: v.js("() => window.PILHAS?.dados().length") == 1, 40, "não ficou guardado")
        self.assertEqual(len(cols()), 2)
        v.fechar()

    def test_perfil_por_polilinha(self):
        """Pilha em curva: a polilinha clica-se no 3D, o perfil sai desenrolado, a coluna do lado é uma paralela e fica tudo guardado."""
        from test_pilhas import AREA, eixo_curvo, nuvem_curva
        from test_planta_nuvem import gravar_nuvem
        nuvem = gravar_nuvem("ensaio_curva_ui.copc.laz", nuvem_curva()).name
        pid = AMB.projeto("ensaio_curva_ui", epsg=3763, nuvens=[nuvem])
        v = Pagina(f"/app/visualizador.html?projeto={pid}")
        v.pg.set_default_timeout(8000)
        esperar(lambda: v.js("() => !!window.PILHAS && !!document.getElementById('pl-janela') && viewer.scene.pointclouds.length > 0"), 40, "o visualizador não carregou")
        P, nota = eixo_curvo(), lambda: v.js("() => document.getElementById('pl-nota').textContent")
        # vista de cima, com a pilha à esquerda da janela das pilhas
        m = [sum(p[i] for p in P) / len(P) for i in (0, 1)]
        v.js("([x, y]) => { const w = viewer.scene.view; w.position.set(x + 8, y - 6, 145); w.lookAt(x + 8, y - 5.99, 100); PILHAS.abrir(); }", m)
        time.sleep(3)
        v.pg.click("#pl-curvo")
        for x, y in P:
            q = v.js("""([x, y]) => { const c = viewer.scene.getActiveCamera(), p = new c.position.constructor(x, y, 100).project(c), r = viewer.renderer.domElement.getBoundingClientRect();
                return [r.left + (p.x + 1) / 2 * r.width, r.top + (1 - p.y) / 2 * r.height]; }""", [x, y])
            v.pg.mouse.click(*q); time.sleep(.15)
        v.pg.keyboard.press("Enter")
        esperar(lambda: v.js("() => !!corte.estado().dados"), 30, "o perfil não abriu: " + nota())
        e = v.js("() => EIXO_GEO.comprimento(corte.estado())")
        self.assertEqual(len(v.js("() => corte.estado().meio")), 7)
        self.assertAlmostEqual(e, 24, delta=.8)                            # clicado no ecrã, em cima da pilha
        # daqui para a frente, com o eixo exato
        v.js("(P) => { const q = P.map(([x, y]) => ({ x, y, z: 100 })); corte.abrirPerfil(q[0], q[q.length - 1], 1, q.slice(1, -1)); }", P)
        time.sleep(.3)
        esperar(lambda: "desenrolado" in v.js("() => document.getElementById('ct-rodape').textContent") or "contorno" in v.js("() => document.getElementById('ct-rodape').textContent"), 30, "não leu")
        time.sleep(1)
        v.pg.click("#pl-sugerir")
        area = lambda i: v.js("(i) => PILHAS_GEO.area(PILHAS.dados()[0].colunas[i].pts)", i)
        self.assertAlmostEqual(area(0), AREA, delta=AREA * .02)
        v.pg.fill("#pl-esp", "2,5"); v.pg.press("#pl-esp", "Tab"); time.sleep(.2)
        # a do lado (por dentro da curva, 1 m mais baixa): 18 m × (12,5 / 15) × 2 m
        v.pg.click("#pl-depois")
        esperar(lambda: v.js("() => PILHAS.selecionada() === null"), 30, "não andou"); time.sleep(1)
        v.pg.click("#pl-sugerir")
        self.assertEqual(v.js("() => PILHAS.dados()[0].colunas.length"), 2, nota())
        self.assertAlmostEqual(area(1), 36 * 12.5 / 15, delta=1.2)
        v.pg.click("#ct-inverter"); time.sleep(.5)                         # ver do outro lado não muda a área
        self.assertAlmostEqual(area(1), 36 * 12.5 / 15, delta=1.2)
        v.pg.click("#ct-cad")
        self.assertTrue(v.js("() => document.getElementById('ct-exportar').hidden"))
        foto = __import__("os").environ.get("VERTICE_FOTOS")
        if foto:
            v.pg.screenshot(path=foto + "/curva.png")
        v.pg.click("#pl-exportar"); esperar(lambda: "Guardado em" in nota(), 60, "não exportou")
        if foto:
            import shutil
            shutil.copy(Path(nota().split("Guardado em ")[1].rstrip(".")) / "pilhas_relatorio.html", foto + "/curva.html")
        self.assertEqual(v.erros, [])
        v.fechar()
        v = Pagina(f"/app/visualizador.html?projeto={pid}")
        esperar(lambda: v.js("() => window.PILHAS?.dados()[0]?.colunas.length") == 2, 40, "não ficou guardado")
        self.assertEqual(v.js("() => PILHAS.dados()[0].colunas.map((c) => c.meio.length)"), [7, 7])
        v.fechar()

    def test_referencia_grande_com_pormenor(self):
        """Uma imagem com mais de 4096 px mostra a resolução do ficheiro quando se aproxima, e a reduzida ao longe."""
        import tempfile
        import numpy as np
        from osgeo import gdal
        arq = Path(tempfile.mkdtemp()) / "grande.tif"
        p = Pagina(f"/app/topo.html?projeto={AMB.projeto('ensaio_ref_grande')}")
        esperar(lambda: p.js("() => !!window.REFERENCIAS"), msg="referências não carregaram")
        ox, oy = p.js("() => [S.ox, S.oy]")
        im = np.full((3, 5000, 20000), 120, np.uint8)
        im[:, 3000:3002, 15000:15002] = 0        # 2 px a preto: na reduzida (5 vezes menor) ficam cinzentos
        ds = gdal.GetDriverByName("GTiff").Create(str(arq), 20000, 5000, 3, gdal.GDT_Byte)
        ds.SetGeoTransform((ox, .02, 0, oy + 100, 0, -.02))
        ds.WriteArray(im); ds = None
        i = p.js("(c) => REFERENCIAS.juntarCaminho(c).then((r) => { r.opacidade = 100; return r.id; })", str(arq))
        esperar(lambda: p.js("(i) => !!REFERENCIAS.dados(i).img", i), msg="a imagem não carregou")
        x, y = 15001 * .02, 100 - 3001 * .02
        cor = lambda: p.js("""([x, y]) => { const [a, b] = paraEcra(x, y), k = cv.width / W(); return [...ctx.getImageData(Math.round(a * k), Math.round(b * k), 1, 1).data]; }""", [x, y])
        p.js("([x, y]) => { S.cam.cx = x; S.cam.cy = y; S.cam.esc = 400; desenhar(); }", [x, y])
        esperar(lambda: p.js("(i) => !!REFERENCIAS.dados(i).det", i), msg="não pediu o pormenor")
        time.sleep(.2)
        c = cor()
        self.assertLess(max(c[:3]), 40, c)
        p.js("() => { S.cam.cx += 40; desenhar(); }")                 # outro sítio: pede outro bocado
        esperar(lambda: p.js("([i, x]) => { const d = REFERENCIAS.dados(i).det, k = d.x * REFERENCIAS.lista()[0].M[1]; return k > x + 20; }", [i, x]), msg="não pediu o bocado novo")
        p.js("() => { S.cam.cx = 200; S.cam.cy = 50; S.cam.esc = 2; desenhar(); }")
        esperar(lambda: p.js("(i) => !REFERENCIAS.dados(i).det", i), msg="ao longe devia ficar a reduzida")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_separador_das_referencias(self):
        """Uma só lista: a ortofoto do projeto, as imagens (com ordem) e o satélite; mostrar, opacidade, remover; e na coluna Objetos."""
        import tempfile
        import numpy as np
        from osgeo import gdal
        import topo_api
        pasta = Path(tempfile.mkdtemp())
        pid = AMB.projeto("ensaio_sep_refs", epsg=3763)
        cores = {"a": (200, 0, 0), "b": (0, 200, 0), "projeto": (0, 0, 200)}
        for nome, cor in cores.items():
            ds = gdal.GetDriverByName("GTiff").Create(str(pasta / f"{nome}.tif"), 200, 200, 3, gdal.GDT_Byte)
            ds.SetGeoTransform((1000, .1, 0, 2020, 0, -.1))
            ds.WriteArray(np.stack([np.full((200, 200), v, np.uint8) for v in cor])); ds = None
        p = Pagina(f"/app/topo.html?projeto={pid}")
        esperar(lambda: p.js("() => !!(window.REFERENCIAS && window.NAVEGACAO && window.OBJETOS)"), msg="o Gabinete não carregou")
        p.pg.click('#fita-separadores [data-sep="referencias"]')
        esperar(lambda: p.js("() => !!document.getElementById('ref-painel').offsetParent"), msg="o separador não abriu")
        self.assertTrue(p.js("() => !!document.getElementById('sat-ligar').offsetParent && !document.getElementById('orto-cartao').offsetParent"))
        for n in "ab":
            p.js("(c) => REFERENCIAS.juntarCaminho(c).then((r) => { r.opacidade = 100; })", str(pasta / f"{n}.tif"))
        esperar(lambda: p.js("() => REFERENCIAS.lista().every((r) => REFERENCIAS.dados(r.id).img)"), msg="as imagens não carregaram")
        p.js("() => { S.cam.cx = 1010 - S.ox; S.cam.cy = 2010 - S.oy; S.cam.esc = 20; desenhar(); }")

        def cor():
            time.sleep(.15)
            c = p.js("() => { const [a, b] = paraEcra(1003 - S.ox, 2004 - S.oy), k = cv.width / W(); return [...ctx.getImageData(Math.round(a * k), Math.round(b * k), 1, 1).data]; }")
            return "rgb"[max(range(3), key=lambda i: c[i])] if max(c[:3]) > 150 else "-"
        nomes = lambda: p.js("() => [...document.querySelectorAll('#ref-imagens .l1 span')].map((s) => s.textContent)")
        self.assertEqual(nomes(), ["b.tif", "a.tif"]); self.assertEqual(cor(), "g")
        p.pg.click("#ref-imagens .ref:first-child [data-baixo]")
        self.assertEqual(nomes(), ["a.tif", "b.tif"]); self.assertEqual(cor(), "r")
        p.pg.uncheck("#ref-imagens .ref:first-child [data-vis]"); self.assertEqual(cor(), "g")
        # a ortofoto do projeto entra na mesma lista, por cima das imagens
        topo_api.definir_ortofoto(topo_api.contexto({"projeto": pid}), str(pasta / "projeto.tif"))
        p.js("() => carregarOrto()")
        esperar(lambda: p.js("() => !!document.getElementById('orto-cartao').offsetParent"), msg="a ortofoto não entrou na lista")
        esperar(lambda: cor() == "b", msg="a ortofoto não se desenhou")
        ramo = lambda: p.js("() => [...document.querySelectorAll('#objetos .obj-l')].map((l) => l.querySelector('.obj-nome').textContent)")
        esperar(lambda: "Referências" in ramo(), msg="não está nos Objetos")
        if "a.tif" not in ramo():
            p.pg.click("#objetos [data-alt='referencias']")
        esperar(lambda: [n for n in ramo() if n.endswith(".tif")] == ["projeto.tif", "a.tif", "b.tif"], msg=f"a ordem nos Objetos: {ramo()}")
        p.pg.uncheck("#v-orto"); self.assertEqual(cor(), "g")
        # fica como se deixou ao abrir de novo; remover não apaga o ficheiro
        p.js("() => { window.confirm = () => true; }"); p.pg.click("#ref-imagens .ref:last-child [data-x]")
        self.assertEqual(nomes(), ["a.tif"]); self.assertTrue((pasta / "b.tif").is_file())
        time.sleep(2.5)                                       # a gravação automática
        p.pg.reload()
        esperar(lambda: p.js("() => !!window.REFERENCIAS && !document.getElementById('orto-cartao').hidden && document.querySelectorAll('#ref-imagens .ref').length === 1"), msg="não voltou")
        self.assertFalse(p.js("() => document.getElementById('v-orto').checked || document.querySelector('#ref-imagens [data-vis]').checked"))
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_referencias(self):
        import tempfile
        import ezdxf
        import numpy as np
        from osgeo import gdal
        pasta = Path(tempfile.mkdtemp())
        pid = AMB.projeto("ensaio_refs")
        p = Pagina(f"/app/topo.html?projeto={pid}")
        pg = p.pg
        esperar(lambda: p.js("() => !!(window.CAD && window.REFERENCIAS)"), msg="referências não carregaram")
        ox, oy = p.js("() => [S.ox, S.oy]")
        E0, N0 = ox + 1000, oy + 2000
        # GeoTIFF 100 × 50 px de 0,5 m, sem sistema (fica tal como está)
        ds = gdal.GetDriverByName("GTiff").Create(str(pasta / "orto.tif"), 100, 50, 3, gdal.GDT_Byte)
        ds.SetGeoTransform((E0, 0.5, 0, N0, 0, -0.5))
        for b in range(3):
            ds.GetRasterBand(b + 1).WriteArray(np.full((50, 100), 60 * (b + 1), dtype=np.uint8))
        ds = None
        # PNG sem georreferência
        mem = gdal.GetDriverByName("MEM").Create("", 200, 100, 3, gdal.GDT_Byte)
        gdal.GetDriverByName("PNG").CreateCopy(str(pasta / "planta.png"), mem); mem = None
        # DXF com uma linha
        doc = ezdxf.new(); doc.layers.add("MUROS", color=1)
        doc.modelspace().add_lwpolyline([(E0, N0), (E0 + 40, N0), (E0 + 40, N0 - 20)], dxfattribs={"layer": "MUROS"})
        doc.modelspace().add_text("CASA", dxfattribs={"layer": "MUROS", "insert": (E0 + 5, N0 - 5), "height": 2})
        doc.saveas(pasta / "levantamento.dxf")

        r1 = p.js("(c) => REFERENCIAS.juntarCaminho(c).then(r => r.id)", str(pasta / "orto.tif"))
        p.js("() => { S.cam.cx = 1100; S.cam.cy = 2000; S.cam.esc = W() / 400; desenhar(); }")   # a PNG fica à vista, a 80 % da largura
        r2 = p.js("(c) => REFERENCIAS.juntarCaminho(c).then(r => r.id)", str(pasta / "planta.png"))
        r3 = p.js("(c) => REFERENCIAS.juntarCaminho(c).then(r => r.id)", str(pasta / "levantamento.dxf"))
        refs = {r["id"]: r for r in p.js("() => REFERENCIAS.estado()")}
        self.assertTrue(refs[r1]["georef"]); self.assertEqual(refs[r1]["M"][:2], [E0, 0.5])
        self.assertFalse(refs[r2]["georef"])
        self.assertEqual(p.js("(id) => REFERENCIAS.dados(id).linhas.length", r3), 1)
        esperar(lambda: p.js("(id) => !!REFERENCIAS.dados(id).img", r1), msg="a imagem não carregou")

        def ec(x, y):
            return p.js("([x, y]) => { const R = document.getElementById('cv').getBoundingClientRect(), [sx, sy] = paraEcra(x, y); return [R.left + sx, R.top + sy]; }", [x, y])
        # o snap do CAD apanha o vértice do DXF de referência
        p.js("() => { ferramenta('cad'); S.cam.cx = 1020; S.cam.cy = 1990; S.cam.esc = 8; desenhar(); }")
        sx, sy = ec(1040.3, 2000.2)
        s = p.js("([x, y]) => { const R = document.getElementById('cv').getBoundingClientRect(); const q = CAD.snap(x - R.left, y - R.top); return [q.x, q.y, q.snap]; }", [sx, sy])
        self.assertAlmostEqual(s[0], 1040, delta=1e-6); self.assertAlmostEqual(s[1], 2000, delta=1e-6); self.assertTrue(s[2])
        pg.keyboard.press("Escape")
        # colocar a PNG por 2 pontos: os cantos (0,0) e (200,0) da imagem → (1000,2000) e (1040,2000) (snap no DXF)
        p.js("() => { ferramenta('cad:selecionar'); desenhar(); }")
        M = p.js("(id) => REFERENCIAS.estado().find(r => r.id === id).M", r2)
        ap = lambda px, py: (M[0] + M[1] * px + M[2] * py - ox, M[3] + M[4] * px + M[5] * py - oy)
        p.js("(id) => REFERENCIAS.comecarColocar(id)", r2)
        p.js("() => { S.cam.cx = 1100; S.cam.cy = 2000; S.cam.esc = W() / 400; desenhar(); }")
        for x, y in (ap(0, 0), (1000, 2000), ap(200, 0), (1040, 2000)):
            pg.mouse.click(*ec(x, y)); time.sleep(0.1)
        M = p.js("(id) => REFERENCIAS.estado().find(r => r.id === id).M", r2)
        self.assertAlmostEqual(M[0], E0, delta=0.05); self.assertAlmostEqual(M[3], N0, delta=0.05)
        self.assertAlmostEqual(M[1], 0.2, delta=0.002); self.assertAlmostEqual(M[4], 0, delta=0.002)
        self.assertEqual(p.js("() => CAD.linhas().length"), 0)                   # os cliques não desenharam nada
        # grava no projeto e volta ao abrir a página
        guard = p.js("() => dadosSuperficie().desenho.referencias")
        self.assertEqual(len(guard), 3); self.assertEqual(guard[2]["caminho"].lower(), str((pasta / "levantamento.dxf").resolve()).lower())
        obra = AMB.pasta(pid) / "obra.json"
        esperar(lambda: obra.is_file() and len(json.loads(obra.read_text("utf-8")).get("desenho", {}).get("referencias", [])) == 3,
                msg="as referências não ficaram gravadas")
        time.sleep(1.2)
        self.assertEqual(p.erros, [])
        p.fechar()
        # ao abrir de novo, voltam (e o DXF é lido outra vez do ficheiro)
        p = Pagina(f"/app/topo.html?projeto={pid}")
        esperar(lambda: p.js("(id) => window.REFERENCIAS && REFERENCIAS.dados(id)?.linhas?.length === 1", r3), msg="as referências não voltaram")
        self.assertEqual(len(p.js("() => REFERENCIAS.lista()")), 3)
        # PDF (com o pypdfium2): fica à vista na escala do papel e escolhe-se a página
        try:
            import pypdfium2  # noqa: F401
            from test_sigef import pdf_minimo
            pdf_minimo(pasta / "planta.pdf")
            r4 = p.js("(c) => REFERENCIAS.juntarCaminho(c).then(r => r.id)", str(pasta / "planta.pdf"))
            esperar(lambda: p.js("(id) => !!REFERENCIAS.dados(id)?.img", r4), msg="o PDF não carregou")
            self.assertEqual(p.js("(id) => REFERENCIAS.dados(id).paginas", r4), 2)
            M = p.js("(id) => REFERENCIAS.estado().find(r => r.id === id).M", r4)
            self.assertGreater(M[1], 0); self.assertLess(M[4 + 1], 0)        # x para a direita, y (linhas) para baixo
        except ImportError:
            pass
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_comandos_e_menu_rapido(self):
        pid = AMB.projeto("ensaio_quad")
        p = Pagina(f"/app/topo.html?projeto={pid}")
        pg = p.pg
        esperar(lambda: p.js("() => !!(window.CAD && window.CAD_QUAD && window.COMANDOS)"), msg="não carregou")
        p.js("() => { localStorage.removeItem('vertice:atalhos'); const e = CAD.estado(); e.linhas.push({id: 'a', camada: '0', pts: [[0,0,0],[50,0,0]], fechada: false}); CAD.repor(e);"
             " ferramenta('cad:selecionar'); S.cam.cx = 25; S.cam.cy = 0; S.cam.esc = 8; desenhar(); }")
        # sugestões enquanto se escreve: "esp" → ESPELHAR (pelo nome); Enter escolhe a sugerida
        pg.click("#cmd-in"); pg.keyboard.type("esp"); time.sleep(0.1)
        self.assertTrue(pg.is_visible("#cmd-sug"))
        self.assertIn("ESPELHAR", pg.inner_text("#cmd-sug"))
        pg.keyboard.type("e"); time.sleep(0.05)                     # "espe": só Espelhar
        pg.keyboard.press("Enter"); time.sleep(0.1)
        self.assertEqual(p.js("() => S.ferr"), "cad:espelhar")
        pg.keyboard.press("Escape")
        # atalhos próprios: QQ → ZJ, PP → PL
        p.js("() => COMANDOS.definirAtalhos({qq: 'zj', pp: 'pl'})")
        p.js("() => COMANDOS.executar('pp')"); self.assertEqual(p.js("() => S.ferr"), "cad")
        p.js("() => { ferramenta('cad:selecionar'); COMANDOS.executar('QQ'); }"); self.assertTrue(p.js("() => VISTA.emJanela()"))
        pg.keyboard.press("Escape")
        self.assertEqual(p.js("() => COMANDOS.sugestoes('Q')[0].nome"), "QQ")                 # os seus aparecem primeiro
        # menu rápido: selecionar a linha e parar o cursor em cima dela
        def ec(x, y):
            return p.js("([x, y]) => { const R = document.getElementById('cv').getBoundingClientRect(), [sx, sy] = paraEcra(x, y); return [R.left + sx, R.top + sy]; }", [x, y])
        p.js("() => { ferramenta('cad:selecionar'); CAD.nucleo.escolher(['a']); }")
        pg.mouse.move(*ec(20, 2)); pg.mouse.move(*ec(25, 0), steps=3); time.sleep(0.8)
        self.assertTrue(p.js("() => CAD_QUAD.aberto()"))
        pg.click('#cad-quad [data-f="cad:rodar"]'); time.sleep(0.1)
        self.assertEqual(p.js("() => S.ferr"), "cad:rodar"); self.assertFalse(p.js("() => CAD_QUAD.aberto()"))
        self.assertEqual(p.js("() => CAD.selecionados()"), ["a"])
        # com QUAD desligado não aparece
        p.js("() => { ferramenta('cad:selecionar'); CAD.nucleo.escolher(['a']); }")
        pg.click('#cad-estado [data-estado="quad"]')
        pg.mouse.move(*ec(20, 2)); pg.mouse.move(*ec(25, 0), steps=3); time.sleep(0.8)
        self.assertFalse(p.js("() => CAD_QUAD.aberto()"))
        pg.click('#cad-estado [data-estado="quad"]')                  # volta a ligar (fica guardado neste computador)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_comecar_sai_logo_com_a_ferramenta(self):
        p = Pagina(f"/app/topo.html?projeto={AMB.projeto('ensaio_comecar_logo')}")
        p.pg.wait_for_selector("#gab-comecar", state="visible", timeout=15000)
        self.assertFalse(p.js("() => { ferramenta('cad'); return COMECAR.aberto(); }"))

    def test_gravar_json_ao_mesmo_tempo(self):
        import json, tempfile, threading
        from pathlib import Path
        import projeto_dados
        erros = []
        with tempfile.TemporaryDirectory() as d:
            arq = Path(d) / "x.json"

            def grava(n):
                try:
                    for k in range(15):
                        projeto_dados._gravar_json(arq, {"n": n, "k": k, "lista": list(range(200))})
                        if projeto_dados._ler_json(arq, None) is None:
                            erros.append("leu vazio")
                except Exception as e:
                    erros.append(repr(e))
            fios = [threading.Thread(target=grava, args=(n,)) for n in range(6)]
            [f.start() for f in fios]; [f.join() for f in fios]
            self.assertEqual(erros, [])
            self.assertEqual(json.loads(arq.read_text("utf-8"))["k"], 14)
            self.assertEqual([a.name for a in Path(d).glob("*.tmp")], [])

    def test_letras_so_com_enter_e_opcoes(self):
        pid = AMB.projeto("ensaio_cmd_opcoes")
        p = Pagina(f"/app/topo.html?projeto={pid}")
        pg = p.pg
        esperar(lambda: p.js("() => !!(window.CAD && window.COMANDOS)"), msg="não carregou")
        p.js("() => { COMANDOS.aplicar(true); ferramenta('cad:selecionar'); S.cam.cx = 0; S.cam.cy = 0; S.cam.esc = 8; desenhar(); }")

        def ec(x, y):
            return p.js("([x, y]) => { const R = document.getElementById('cv').getBoundingClientRect(), [sx, sy] = paraEcra(x, y); return [R.left + sx, R.top + sy]; }", [x, y])
        # "pl" com o rato no desenho vai para a linha e não arranca nada (o P era o Perfil, o L a Polilinha)
        pg.mouse.move(*ec(5, 5)); pg.keyboard.type("pl"); time.sleep(0.1)
        self.assertEqual(p.js("() => S.ferr"), "cad:selecionar")
        self.assertEqual(pg.input_value("#cmd-in"), "pl")
        pg.keyboard.press("Enter"); time.sleep(0.1)
        self.assertEqual(p.js("() => S.ferr"), "cad")
        self.assertEqual(p.js("() => document.activeElement.id"), "")                  # a linha larga o teclado
        # opções da polilinha depois do 1.º vértice; "C" + Enter fecha (sem Enter não fecha)
        for x, y in ((0, 0), (20, 0), (20, 15)):
            pg.mouse.click(*ec(x, y)); time.sleep(0.05)
        esperar(lambda: "Fechar" in pg.inner_text("#cmd-opcoes"), msg="sem as opções da polilinha")
        self.assertIn("Arcos", pg.inner_text("#cmd-opcoes")); self.assertIn("Desfazer", pg.inner_text("#cmd-opcoes"))
        pg.mouse.move(*ec(10, 10)); pg.keyboard.type("c"); time.sleep(0.1)
        self.assertFalse(p.js("() => CAD.linhas().some(l => l.fechada)"))
        pg.keyboard.press("Enter"); time.sleep(0.1)
        self.assertTrue(p.js("() => CAD.linhas().some(l => l.fechada && l.pts.length === 3)"))
        # Offset [Distância <…>]: clicar na opção pergunta o valor; Esc desiste sem largar o comando
        p.js("() => ferramenta('cad:offset')"); time.sleep(0.1)
        self.assertIn("Distância", pg.inner_text("#cmd-opcoes"))
        pg.click("#cmd-opcoes [data-op='0']")
        self.assertIn("Distância do offset", pg.inner_text("#cmd-pedido"))
        pg.keyboard.type("2,5"); pg.keyboard.press("Enter"); time.sleep(0.1)
        self.assertEqual(p.js("() => CAD.opcaoComando('offset')"), 2.5)
        self.assertEqual(p.js("() => document.querySelector('#cad-off')?.value"), "2.5")   # o painel acompanha
        pg.mouse.move(*ec(5, 5)); pg.keyboard.type("d"); pg.keyboard.press("Enter"); time.sleep(0.05)
        pg.keyboard.press("Escape"); time.sleep(0.05)
        self.assertEqual(p.js("() => S.ferr"), "cad:offset")
        # Espelhar [Apagar original <Não>] alterna
        p.js("() => { ferramenta('cad:espelhar'); CAD.definirOpcaoComando('espelharApagar', false); }"); time.sleep(0.1)
        pg.mouse.move(*ec(5, 5)); pg.keyboard.type("a"); pg.keyboard.press("Enter"); time.sleep(0.1)
        self.assertTrue(p.js("() => CAD.opcaoComando('espelharApagar')"))
        self.assertIn("Sim", pg.inner_text("#cmd-opcoes"))
        # com a linha escondida, ficam os atalhos de uma tecla
        p.js("() => { COMANDOS.aplicar(false); ferramenta('cad:selecionar'); }")
        pg.mouse.move(*ec(5, 5)); pg.keyboard.press("l"); time.sleep(0.1)
        self.assertEqual(p.js("() => S.ferr"), "cad")
        p.js("() => COMANDOS.aplicar(true)")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_ordem_das_sugestoes(self):
        p = Pagina(f"/app/topo.html?projeto={AMB.projeto('ensaio_sug')}")
        esperar(lambda: p.js("() => !!window.COMANDOS?.sugestoes"), msg="não carregou")
        nomes = p.js("() => COMANDOS.sugestoes('co').map(c => c.nome)")
        self.assertEqual(nomes[0], "CO")                                          # o exato primeiro
        self.assertLess(nomes.index("COPY"), nomes.index("B"))                    # "começa por" antes de "o nome contém"
        p.fechar()


def projeto_voos(eixo=((-8.4300, 41.5500), (-8.4250, 41.5520), (-8.4200, 41.5530)), area=None):
    """Projeto de voos numa pasta temporária, com um bloco e dois voos: v1 com eixo e v2 sem eixo (e a1, uma área, se
    se der o anel)."""
    import tempfile
    import voos
    mae = Path(tempfile.mkdtemp(dir=AMB.tmp))
    _, r = voos.criar_projeto({"nome": "Ensaio voos", "codigo": "TST", "pasta_mae": str(mae)})
    p = r["projeto"]
    p["blocos"] = [{"id": "b1", "numero": 1, "nome": "Braga", "pedidos": [], "voos": [
        {"id": "v1", "numero": 1, "distrito": "Braga", "concelho": "Braga", "descricao": "Ensaio", "estado": "planeado",
         "notas": "", "linha": [list(c) for c in eixo]},
        {"id": "v2", "numero": 2, "distrito": "", "concelho": "", "descricao": "Sem eixo", "estado": "planeado", "notas": "", "linha": []}]}]
    if area:
        p["blocos"][0]["voos"].append({"id": "a1", "numero": 3, "tipo": "area", "distrito": "", "concelho": "", "descricao": "Área",
                                       "estado": "planeado", "notas": "", "linha": [list(c) for c in area]})
    cod, g = voos.gravar_projeto({"pasta": r["pasta"], "projeto": p})
    assert cod == 200, g
    return Path(r["pasta"])


class PlaneadorVoos(unittest.TestCase):
    """Planeador de Voos: sub-separadores Preparação | Plano de voo e o plano de cada voo."""

    def abrir(self):
        from urllib.parse import quote
        self.pasta = projeto_voos()
        p = Pagina("/app/voos.html?pasta=" + quote(str(self.pasta)))
        esperar(lambda: p.js("() => !!window.VOOS?.projeto()"), msg="o projeto não abriu")
        return p

    def test_sub_separadores(self):
        p = self.abrir()
        self.assertIn("Planeador de Voos", p.js("() => document.getElementById('aba-voos').textContent"))
        self.assertFalse(p.js("() => document.getElementById('modo-voos').hidden"))
        p.pg.click("#modo-voos [data-modo=plano]")
        self.assertTrue(p.js("() => document.getElementById('lado-esq').hidden"))
        self.assertFalse(p.js("() => document.getElementById('plano-voos').hidden"))
        self.assertTrue(p.js("() => document.getElementById('f-desenhar').hidden"))
        p.pg.click("#modo-voos [data-modo=preparacao]")
        self.assertFalse(p.js("() => document.getElementById('lado-esq').hidden"))
        self.assertTrue(p.js("() => document.getElementById('plano-voos').hidden"))
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_linha_executada(self):
        p = self.abrir()
        self.assertIn("0/2 voados", p.js("() => document.querySelector('#arvore .cab').textContent"))
        p.pg.click("[data-nova-executada=b1]")
        self.assertEqual(p.js("() => VOOS.E.desenho?.tipo"), "executada")
        # um traço curto a atravessar o eixo do v1 (o v2 não tem eixo)
        p.js("() => { VOOS.E.desenho.pts = [[-8.4275, 41.549], [-8.4275, 41.553]]; VOOS.terminarDesenho(); }")
        esperar(lambda: p.js("() => document.getElementById('dlg-voados').open"), msg="o diálogo dos voados não abriu")
        self.assertIn("01.01", p.js("() => document.getElementById('voados-lista').textContent"))
        self.assertNotIn("01.02", p.js("() => document.getElementById('voados-lista').textContent"))
        p.pg.click("#voados-marcar")
        b = p.js("() => VOOS.projeto().blocos[0]")
        self.assertEqual(b["voos"][0]["estado"], "voado")
        self.assertEqual(b["voos"][1]["estado"], "planeado")
        self.assertEqual(len(b["executadas"]), 1)
        self.assertIn("1/2 voados", p.js("() => document.querySelector('#arvore .cab').textContent"))
        self.assertIn("Linha executada", p.js("() => document.getElementById('lado-dir').textContent"))
        p.js("() => VOOS.gravar()")
        esperar(lambda: not p.js("() => VOOS.sujo()"), msg="não gravou")
        dados = json.loads((self.pasta / "vertice_voos.json").read_text("utf-8"))
        self.assertEqual(len(dados["blocos"][0]["executadas"]), 1)
        self.assertEqual(dados["blocos"][0]["voos"][0]["estado"], "voado")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_linhas_eletricas(self):
        from urllib.parse import quote
        self.pasta = projeto_voos()
        (self.pasta / "linhas_eletricas_osm.json").write_text(json.dumps({
            "tipo": "vertice_voos_energia", "versao": 1, "data": "2026-12-13T20:00:00", "fonte": "OpenStreetMap (ODbL)",
            "caixas": [], "linhas": [{"id": 11, "classe": "MAT", "kv": 400, "nome": "Ensaio", "operador": "REN", "ref": "",
                                      "coords": [[-8.426, 41.545], [-8.426, 41.560]]}],
            "apoios": [{"tipo": "torre", "lon": -8.426, "lat": 41.545, "altura": ""}]}), "utf-8")
        p = Pagina("/app/voos.html?pasta=" + quote(str(self.pasta)))
        esperar(lambda: p.js("() => !!window.VOOS?.projeto()"), msg="o projeto não abriu")
        self.assertTrue(p.js("() => document.getElementById('c-energia').checked"))
        esperar(lambda: "1 linhas, 1 apoios" in p.js("() => document.getElementById('dados-base')?.textContent || ''"), msg="sem as linhas nos dados de base")
        self.assertEqual(p.js("() => document.getElementById('energia-descarregar').textContent"), "Atualizar")
        p.js("() => VOOS.selecionar({tipo: 'voo', id: 'v1'})")
        esperar(lambda: "Linhas elétricas (OSM)" in p.js("() => document.getElementById('lado-dir').textContent"), msg="sem a secção no voo")
        txt = p.js("() => document.getElementById('lado-dir').textContent")
        self.assertIn("cruza", txt)
        self.assertIn("linha(s) de alta tensão no corredor", txt)
        p.js("() => VOOS.selecionar({tipo: 'linha', id: 11})")
        txt = p.js("() => document.getElementById('lado-dir').textContent")
        self.assertIn("Muito alta tensão", txt)
        self.assertIn("400 kV", txt)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_ligar_projeto(self):
        pid = AMB.projeto("ensaio_voos_ligado", epsg=3763)
        p = self.abrir()
        esperar(lambda: p.js(f"() => !!document.querySelector('#def-ligacao option[value=\"{pid}\"]')"), msg="sem a lista de projetos")
        p.pg.click("#def-plano > summary")
        p.pg.select_option("#def-ligacao", pid)
        self.assertTrue(p.js("() => document.getElementById('def-sistema').disabled"))
        p.pg.click("#btn-gravar")
        esperar(lambda: json.loads((self.pasta / "vertice_voos.json").read_text("utf-8")).get("ligacao") == {"projeto": pid},
                msg="a ligação não ficou gravada")
        p.pg.select_option("#def-ligacao", "")
        p.pg.select_option("#def-sistema", "outro")
        p.pg.fill("#def-epsg", "32629")
        p.pg.press("#def-epsg", "Tab")
        self.assertEqual(p.js("() => VOOS.projeto().sistema"), 32629)
        self.assertEqual(p.erros, [])
        p.fechar()

    def _cliques(self, p, desvios):
        caixa = p.pg.locator("#mapa").bounding_box()
        cx, cy = caixa["x"] + caixa["width"] / 2, caixa["y"] + caixa["height"] / 2
        for dx, dy in desvios:
            p.pg.mouse.click(cx + dx, cy + dy)

    def test_desenhar_area(self):
        p = self.abrir()
        p.pg.click("#f-poligono")
        self._cliques(p, [(-80, -60), (80, -60), (90, 70), (-70, 60)])
        p.pg.keyboard.press("Enter")
        v = p.js("() => VOOS.voo()?.voo")
        self.assertEqual(v["tipo"], "area")
        self.assertEqual(len(v["linha"]), 4)
        self.assertIn(" ha", p.js("() => document.getElementById('arvore').textContent"))
        self.assertIn("Perímetro", p.js("() => document.getElementById('lado-dir').textContent"))
        p.pg.keyboard.press("Control+z")
        self.assertEqual(p.js("() => VOOS.projeto().blocos[0].voos.length"), 2)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_retangulo(self):
        p = self.abrir()
        p.pg.click("#f-retangulo")
        self._cliques(p, [(-100, 0), (100, -30), (60, 80)])
        v = p.js("() => VOOS.voo()?.voo")
        self.assertEqual(v["tipo"], "area")
        self.assertEqual(len(v["linha"]), 4)
        lados = p.js("() => { const l = VOOS.voo().voo.linha; return [0, 1, 2, 3].map(i => VOOS.dist(l[i], l[(i + 1) % 4])); }")
        self.assertAlmostEqual(lados[0], lados[2], delta=1)
        self.assertAlmostEqual(lados[1], lados[3], delta=1)
        self.assertGreater(lados[1], 1)
        self.assertEqual(p.erros, [])
        p.fechar()

    def _no_ecra(self, p, lon, lat):
        """Coordenadas na página de um ponto do mapa."""
        caixa = p.pg.locator("#mapa").bounding_box()
        x, y = p.js(f"() => VOOS.ecra({lon}, {lat})")
        return caixa["x"] + x, caixa["y"] + y

    def test_dividir_area(self):
        p = self._abrir_area()
        p.js("() => { VOOS.selecionar({tipo: 'voo', id: 'a1'}); VOOS.enquadrar(VOOS.voo().voo.linha); }")
        p.pg.wait_for_timeout(100)
        antes = p.js("() => VOOS.projeto().blocos[0].voos.length")
        p.pg.click("#f-dividir")
        p.pg.mouse.click(*self._no_ecra(p, -8.429, 41.5505))           # reta vertical em lon -8,429 (prolonga-se)
        p.pg.mouse.click(*self._no_ecra(p, -8.429, 41.5525))
        voos = p.js("() => VOOS.projeto().blocos[0].voos")
        self.assertEqual(len(voos), antes + 1)
        a1, novo = voos[2], voos[-1]
        self.assertEqual((novo["tipo"], novo["numero"], novo["descricao"]), ("area", 4, "Área (2)"))
        lons = lambda v: [c[0] for c in v["linha"]]
        self.assertAlmostEqual(min(lons(a1)), -8.429, places=4)          # a1 fica com o maior pedaço (a leste)
        self.assertAlmostEqual(max(lons(novo)), -8.429, places=4)
        self.assertFalse(p.js("() => document.getElementById('f-dividir').classList.contains('ativo')"))
        p.pg.keyboard.press("Control+z")
        self.assertEqual(p.js("() => VOOS.projeto().blocos[0].voos.length"), antes)
        self.assertEqual(len(p.js("() => VOOS.voo().voo.linha")), 4)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_dividir_eixo_e_sem_selecao(self):
        p = self.abrir()
        p.js("() => VOOS.selecionar(null)")
        p.pg.keyboard.press("x")
        self.assertIn("Selecione primeiro", p.js("() => document.getElementById('avisos').textContent"))
        p.js("() => { VOOS.selecionar({tipo: 'voo', id: 'v1'}); VOOS.enquadrar(VOOS.voo().voo.linha); }")
        p.pg.wait_for_timeout(100)
        p.pg.keyboard.press("x")
        p.pg.mouse.click(*self._no_ecra(p, -8.4250, 41.5535))
        p.pg.mouse.click(*self._no_ecra(p, -8.4251, 41.5515))
        voos = p.js("() => VOOS.projeto().blocos[0].voos")
        self.assertEqual(len(voos), 3)
        v1, novo = voos[0], voos[-1]
        self.assertEqual(v1["linha"][-1], novo["linha"][0])              # os troços tocam-se
        self.assertEqual(v1["linha"][0], [-8.43, 41.55])
        self.assertEqual(novo["linha"][-1], [-8.42, 41.553])
        self.assertEqual(novo["descricao"], "Ensaio (2)")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_encaixe(self):
        p = self._abrir_area()
        p.js("() => { VOOS.selecionar(null); VOOS.enquadrar(VOOS.projeto().blocos[0].voos[2].linha); }")
        p.pg.wait_for_timeout(100)
        x, y = self._no_ecra(p, -8.426, 41.553)                          # canto NE da área a1
        p.pg.click("#f-poligono")
        p.pg.mouse.move(x + 5, y - 4)
        p.pg.mouse.click(x + 5, y - 4)
        self.assertEqual(p.js("() => VOOS.E.desenho.pts[0]"), [-8.426, 41.553])
        p.pg.keyboard.down("Alt")                                        # com Alt não encaixa
        p.pg.mouse.click(x + 5, y + 60)
        p.pg.keyboard.up("Alt")
        ponto = p.js("() => VOOS.E.desenho.pts[1]")
        self.assertNotEqual(ponto[0], -8.426)
        p.pg.keyboard.press("Escape")
        p.pg.uncheck("#c-encaixe")                                       # desligado: não encaixa
        p.pg.click("#f-poligono")
        p.pg.mouse.click(x + 5, y - 4)
        self.assertNotEqual(p.js("() => VOOS.E.desenho.pts[0]"), [-8.426, 41.553])
        p.pg.keyboard.press("Escape")
        p.pg.check("#c-encaixe")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_zonas_brasil(self):
        import shutil
        from urllib.parse import quote
        import test_voos
        dados = AMB.app / "voos_dados"
        dados.mkdir(exist_ok=True)
        (dados / "geozonas_br.json").write_text(json.dumps(test_voos.DADOS_BR), "utf-8")
        import voos_limites
        m = test_voos.MALHA_BR
        voos_limites.gravar_br(m["municipios"], m["ufs"], m["nomes"], m["estados"], dados / "limites_br.gpkg")
        try:
            lon, lat = test_voos.AD_LON, test_voos.AD_LAT
            self.pasta = projeto_voos(eixo=[test_voos._desvio(lon, lat, 0, 2500), test_voos._desvio(lon, lat, 0, 3200)])
            p = Pagina("/app/voos.html?pasta=" + quote(str(self.pasta)))
            esperar(lambda: p.js("() => !!window.VOOS?.projeto()"), msg="o projeto não abriu")
            esperar(lambda: p.js("() => !!document.querySelector('select[data-proj=pais] option[value=BR]')"), msg="sem a lista de países")
            p.pg.select_option("select[data-proj=pais]", "BR")
            self.assertEqual(p.js("() => VOOS.projeto().pais"), "BR")
            esperar(lambda: "DECEA" in p.js("() => document.getElementById('dados-base').textContent"), msg="sem a fonte do Brasil")
            esperar(lambda: "3 aeródromos" in p.js("() => document.getElementById('dados-base').textContent"), msg="as zonas do Brasil não chegaram")
            esperar(lambda: "Limites (IBGE): Malha municipal do IBGE" in p.js("() => document.getElementById('dados-base').textContent"), msg="sem os limites do IBGE")
            self.assertTrue(p.js("() => !!document.getElementById('limites-descarregar')"))
            p.js("() => { VOOS.selecionar({tipo: 'voo', id: 'v1'}); VOOS.enquadrar(VOOS.voo().voo.linha); }")
            esperar(lambda: "FRZ" in p.js("() => document.getElementById('lado-dir').textContent"), 20, "as FRZ não aparecem no voo")
            self.assertIn("UTM 23S", p.js("() => document.getElementById('lado-dir').innerHTML"))
            self.assertNotIn("CAOP", p.js("() => document.getElementById('lado-dir').textContent"))
            esperar(lambda: "Brasília" in p.js("() => document.getElementById('lado-dir').textContent"), msg="sem o município do voo")
            dir_ = p.js("() => document.getElementById('lado-dir').innerHTML")
            self.assertIn("Municípios</h2>", dir_)
            self.assertIn(">UF<input", dir_)
            # o mapa traz os municípios do Brasil (não os da CAOP)
            esperar(lambda: p.js("() => fetch('/api/voos/caop?pais=BR&nivel=municipios&bbox=-48,-15.9,-47.85,-15.75').then(r => r.json()).then(j => j.feicoes.length)") == 1)
            # com a altura do plano (80 m): entra na ZEA C (61 m) e passa por baixo da D (91 m)
            p.js("() => { const v = VOOS.voo().voo; VOOS.mudar(() => { v.plano = { parametros: { altura: 80 }, descolagem: null, gcps: [], exportado_em: null }; }); VOOS.selecionar({tipo: 'voo', id: 'v1'}); }")
            texto = p.js("() => document.getElementById('lado-dir').textContent")
            self.assertIn("passa o limite de 1 zona(s)", texto)
            self.assertIn("o voo passa por baixo", texto)
            self.assertIn("acima de 200 ft", texto)
            p.pg.click("#btn-gravar")
            esperar(lambda: json.loads((self.pasta / "vertice_voos.json").read_text("utf-8")).get("pais") == "BR", msg="o país não ficou gravado")
            self.assertFalse(list(self.pasta.glob("*/*autorizações.csv")) or (self.pasta / "Autorizações por concelho.csv").exists())
            self.assertEqual(p.erros, [])
            p.fechar()
        finally:
            shutil.rmtree(dados, ignore_errors=True)

    def test_plano_area(self):
        from urllib.parse import quote
        anel = [(-8.430, 41.550), (-8.426, 41.550), (-8.426, 41.553), (-8.430, 41.553)]
        self.pasta = projeto_voos(area=anel)
        p = Pagina("/app/voos.html?pasta=" + quote(str(self.pasta)))
        esperar(lambda: p.js("() => !!window.VOOS?.projeto()"), msg="o projeto não abriu")
        p.pg.click("#modo-voos [data-modo=plano]")
        p.pg.select_option("#vp-voo", "a1")
        esperar(lambda: p.js("() => VOOS_PLANO.resultado()?.ok ? VOOS_PLANO.resultado().area_ha : 0"), 20, "o plano da área não calculou")
        self.assertTrue(p.js("() => !document.getElementById('vp-dir').closest('label').hidden"))
        self.assertTrue(p.js("() => document.getElementById('vp-larg').closest('label').hidden"))
        self.assertIn("ha", p.js("() => document.getElementById('vp-stat').textContent"))
        p.pg.fill("#vp-dir", "30")
        p.pg.press("#vp-dir", "Tab")
        self.assertEqual(p.js("() => VOOS.voo().voo.plano.parametros.direcao"), 30)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_voos_do_cad(self):
        pid = AMB.projeto("ensaio_voos_formas", epsg=3763)
        obra = {"desenho": {"camadas": [], "linhas": [
            {"id": "l1", "camada": "LIMITE", "fechada": True, "pts": [[-24000, 209000], [-23800, 209000], [-23800, 209150]]},
            {"id": "l2", "camada": "EIXO", "pts": [[-24000, 208900], [-23500, 208950]]}]}}
        (AMB.raiz / "projetos" / pid / "obra.json").write_text(json.dumps(obra), "utf-8")
        p = self.abrir()
        p.js(f"() => {{ VOOS.projeto().ligacao = {{ projeto: '{pid}' }}; }}")
        p.pg.click("[data-bloco=b1] .nome")
        p.pg.click("[data-acao=formas-cad]")
        esperar(lambda: p.js("() => document.getElementById('dlg-formas').open"), msg="o diálogo das formas não abriu")
        self.assertEqual(p.js("() => document.querySelectorAll('#formas-lista input').length"), 2)
        p.pg.click("#formas-criar")
        voos = p.js("() => VOOS.projeto().blocos[0].voos.map(v => [v.tipo || 'corredor', v.numero])")
        self.assertEqual(len(voos), 4)
        self.assertIn(["area", 3], voos)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_importar_planos(self):
        from urllib.parse import quote
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import test_voos
        test_voos.AMB = AMB
        pid = test_voos.projeto_com_planos("ensaio_voos_importar")
        self.pasta = projeto_voos()
        p = Pagina(f"/app/voos.html?pasta={quote(str(self.pasta))}&importar_planos={pid}")
        bloco = "() => VOOS.projeto()?.blocos.find(b => b.nome === 'Importados da Fotogrametria')"
        esperar(lambda: p.js(f"() => ({bloco})()?.voos.length === 2"), 15, "os planos não foram importados")
        self.assertEqual(p.js("() => VOOS.projeto().ligacao"), {"projeto": pid})
        self.assertEqual(p.js(f"() => ({bloco})().voos.find(v => v.descricao === 'Pedreira').plano.gcps.length"), 2)
        self.assertNotIn("importar_planos", p.js("() => location.search"))
        p.js("() => { document.getElementById('def-plano').open = true; }")
        p.pg.click("#def-importar-planos")
        esperar(lambda: p.js(f"() => ({bloco})().voos.length === 4"), 15, "a segunda importação não acrescentou")
        self.assertIn("já existia", p.js("() => document.getElementById('avisos').textContent"))
        self.assertEqual(p.js("() => VOOS.projeto().blocos.length"), 2)
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_fotogrametria_leva_ao_planeador(self):
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import test_voos
        test_voos.AMB = AMB
        pid = test_voos.projeto_com_planos("ensaio_foto_planeador")
        p = Pagina(f"/app/fotogrametria.html?projeto={pid}")
        levar = "document.getElementById('pl-levar-planos')"
        esperar(lambda: p.js(f"() => !!{levar} && !{levar}.hidden"), 15, "sem o botão para levar os planos")
        self.assertIn(f"importar_planos={pid}", p.js(f"() => {levar}.getAttribute('href')"))
        self.assertFalse(p.js("() => document.getElementById('pl-antigo').open"))
        p.js("() => document.documentElement.classList.add('sem-voos')")
        esperar(lambda: p.js("() => document.getElementById('pl-antigo').open"), msg="sem o módulo Voos, o Planear antigo devia ficar aberto")
        self.assertEqual(p.js("() => getComputedStyle(document.getElementById('pl-para-planeador')).display"), "none")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_plano_de_um_voo(self):
        p = self.abrir()
        p.pg.click("#modo-voos [data-modo=plano]")
        p.pg.select_option("#vp-voo", "v1")
        fotos = lambda: p.js("() => VOOS_PLANO.resultado()?.ok ? VOOS_PLANO.resultado().fotos : 0")
        n1 = esperar(fotos, 20, "o plano não calculou")
        self.assertIn("missão", p.js("() => document.getElementById('vp-stat').textContent"))
        p.pg.click("#vp-modo [data-v=gsd]")
        p.pg.fill("#vp-gsd", "3")
        p.pg.press("#vp-gsd", "Tab")
        esperar(lambda: 0 < fotos() < n1, 20, "com GSD 3 devia ter menos fotos")
        self.assertEqual(p.js("() => VOOS.voo().voo.plano.parametros.gsd_cm"), 3)
        # ponto de apoio no mapa e desfazer
        p.pg.click("#vp-f-gcp")
        caixa = p.pg.locator("#mapa").bounding_box()
        p.pg.mouse.click(caixa["x"] + caixa["width"] / 2, caixa["y"] + caixa["height"] / 2)
        self.assertEqual(p.js("() => VOOS.voo().voo.plano.gcps.map(g => g.nome)"), ["PA1"])
        p.pg.keyboard.press("Escape")
        p.pg.keyboard.press("Control+z")
        self.assertEqual(p.js("() => VOOS.voo().voo.plano.gcps.length"), 0)
        self.assertEqual(p.erros, [])
        p.fechar()

    def _abrir_area(self):
        from urllib.parse import quote
        anel = [(-8.430, 41.550), (-8.426, 41.550), (-8.426, 41.553), (-8.430, 41.553)]
        self.pasta = projeto_voos(area=anel)
        p = Pagina("/app/voos.html?pasta=" + quote(str(self.pasta)))
        esperar(lambda: p.js("() => !!window.VOOS?.projeto()"), msg="o projeto não abriu")
        return p

    def _partir(self, p, n=2):
        p.js("() => VOOS.selecionar({tipo: 'voo', id: 'a1'})")
        p.pg.click("#lado-dir [data-acao=partir]")
        p.pg.check("#partir-modo-numero")
        p.pg.fill("#partir-valor", str(n))
        p.pg.click("#partir-calcular")
        esperar(lambda: p.js("() => document.querySelectorAll('#partir-lista [data-prev]').length") == n, 30,
                "a pré-visualização não chegou")
        p.pg.click("#partir-criar")

    def test_partir(self):
        p = self._abrir_area()
        self._partir(p)
        a1 = "VOOS.projeto().blocos[0].voos.find(v => v.id === 'a1')"
        self.assertEqual(p.js(f"() => {a1}.partes.lista.length"), 2)
        self.assertEqual(p.js(f"() => {a1}.partes.modo"), "numero")
        self.assertIn("01.03.01", p.js("() => document.getElementById('arvore').textContent"))
        self.assertIn("Partes (2)", p.js("() => document.getElementById('lado-dir').textContent"))
        p.pg.click("#arvore [data-parte]")
        self.assertEqual(p.js("() => VOOS.voo().pai.id"), "a1")
        self.assertIn("Parte 01", p.js("() => document.getElementById('lado-dir').textContent"))
        self.assertIn("Parte 01", p.js("() => VOOS.nomeVoo(VOOS.voo().bloco, VOOS.voo().voo)"))
        p.pg.keyboard.press("Control+z")
        self.assertIsNone(p.js(f"() => {a1}.partes ?? null"))
        self.assertIsNone(p.js("() => VOOS.voo()"))
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_partes_desatualizadas(self):
        p = self._abrir_area()
        self._partir(p)
        dir_ = "() => document.getElementById('lado-dir').textContent"
        self.assertNotIn("desatualizadas", p.js(dir_))
        p.js("() => { const v = VOOS.voo().voo; VOOS.mudar(() => { v.linha[0][0] -= 0.0005; }); }")
        esperar(lambda: "desatualizadas" in p.js(dir_), msg="sem o aviso de partes desatualizadas")
        self.assertTrue(p.js("() => !!document.querySelector('#lado-dir [data-acao=partir]')"))
        p.pg.click("#lado-dir [data-acao=desfazer-partes]")
        self.assertIsNone(p.js("() => VOOS.voo().voo.partes ?? null"))
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_plano_parte(self):
        p = self._abrir_area()
        self._partir(p)
        fotos = lambda: p.js("() => VOOS_PLANO.resultado()?.ok ? VOOS_PLANO.resultado().fotos : 0")
        p.pg.click("#modo-voos [data-modo=plano]")
        p.pg.select_option("#vp-voo", "a1")
        inteiro = esperar(fotos, 30, "o plano do voo inteiro não calculou")
        parte = p.js("() => VOOS.projeto().blocos[0].voos.find(v => v.id === 'a1').partes.lista[0].id")
        self.assertIn("↳", p.js(f"() => document.querySelector('#vp-voo option[value=\"{parte}\"]').textContent"))
        p.pg.select_option("#vp-voo", parte)
        self.assertEqual(p.js("() => VOOS.voo().pai.id"), "a1")
        esperar(lambda: 0 < fotos() < inteiro, 30, "a parte devia ter menos fotos do que o voo inteiro")
        self.assertIn("Parte 01", p.js("() => document.getElementById('plano-voos').textContent"))
        esperar(lambda: p.js("() => !document.getElementById('vp-exportar').disabled"), 20, "não ficou pronto a exportar")
        p.pg.click("#vp-exportar")
        np = "01.03.01_TST - Área - Parte 01"
        sub = self.pasta / "01 - Braga" / "01.03_TST - Área" / np
        esperar(lambda: (sub / f"{np} - plano.kml").is_file(), 30, "não exportou para a subpasta da parte")
        self.assertEqual(p.erros, [])
        p.fechar()

    def test_sem_eixo(self):
        p = self.abrir()
        pedidos = []
        p.pg.on("request", lambda q: "/api/voos/plano/calcular" in q.url and pedidos.append(q.url))
        p.pg.click("#modo-voos [data-modo=plano]")
        p.pg.select_option("#vp-voo", "v2")
        esperar(lambda: "Desenhe primeiro o eixo" in (p.js("() => document.getElementById('plano-voos').textContent") or ""), msg="sem a mensagem")
        time.sleep(0.8)
        self.assertEqual(pedidos, [])
        p.fechar()

    def test_exportar(self):
        p = self.abrir()
        p.pg.click("#modo-voos [data-modo=plano]")
        p.pg.select_option("#vp-voo", "v1")
        esperar(lambda: p.js("() => !document.getElementById('vp-exportar').disabled"), 20, "não ficou pronto a exportar")
        p.pg.click("#vp-exportar")
        nv = "01.01_TST - Braga - Braga - Ensaio"
        pv = self.pasta / "01 - Braga" / nv
        esperar(lambda: (pv / f"{nv} - plano.kml").is_file(), 30, "não exportou")
        self.assertTrue(any(f.suffix == ".kmz" for f in pv.iterdir()))
        esperar(lambda: p.js("() => !!VOOS.voo().voo.plano?.exportado_em"), msg="sem a data da exportação")
        self.assertEqual(p.erros, [])
        p.fechar()
