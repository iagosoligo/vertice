"""test_ia.py — Ligação às IAs (ia.py, vertice_mcp.py): chave e módulo, leituras no servidor, recusa sem a página
aberta, ponte para a página (simulada aqui por um fio que faz de página) e o protocolo MCP pela entrada e saída padrão.
As ações dentro das páginas (sigef_ia.js, topo_parcelas_ia.js) testam-se no test_interface.py.
Correr: python testes/correr.py"""
import json
import subprocess
import sys
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

AMB = None
URL = None


def setUpModule():
    global AMB, URL
    AMB = ambiente.Ambiente()
    pid = AMB.projeto_sigef("ensaio_ia")
    pts = [{"num": str(100 + i), "x": 331000.0 + x, "y": 7537800.0 + y, "z": 850.0, "desc": "MARCO" if i == 0 else ""}
           for i, (x, y) in enumerate([(0, 0), (50, 0), (50, 40), (0, 40), (200, 200)])]
    (AMB.pasta(pid) / "pontos.json").write_text(json.dumps({"proximoNumero": 6, "pontos": pts}), "utf-8")
    URL = AMB.iniciar_servidor().replace("localhost", "127.0.0.1")      # sem a volta pelo IPv6


def tearDownModule():
    AMB.fechar()


def ligar_modulo(ligado=True):
    import modulos
    modulos.gravar({"ligados": ["ia"] if ligado else []})


def pedir(caminho, corpo=None, chave=True):
    import ia
    cab = {"Content-Type": "application/json"}
    if chave:
        cab["X-Vertice-Chave"] = ia.CHAVE if chave is True else chave
    req = urllib.request.Request(URL + caminho, data=None if corpo is None else json.dumps(corpo).encode(), headers=cab)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def executar(ferramenta, **args):
    return pedir("/api/ia/executar", {"ferramenta": ferramenta, "args": args})


class IaServidor(unittest.TestCase):
    def setUp(self):
        ligar_modulo(True)
        import ia
        ia._paginas.clear()           # nenhuma página aberta de um teste anterior

    def test_ligacao_escrita(self):
        import ia
        d = json.loads(ia.ARQ_LIGACAO.read_text("utf-8"))
        self.assertEqual(d["chave"], ia.CHAVE)
        self.assertEqual(str(d["porta"]), URL.rsplit(":", 1)[1])

    def test_sem_chave_ou_chave_errada(self):
        self.assertEqual(pedir("/api/ia/executar", {"ferramenta": "projetos"}, chave=False)[0], 403)
        self.assertEqual(pedir("/api/ia/executar", {"ferramenta": "projetos"}, chave="x" * 32)[0], 403)

    def test_modulo_desligado(self):
        ligar_modulo(False)
        c, r = executar("projetos")
        self.assertEqual(c, 403)
        self.assertIn("Módulos", r["erro"])

    def test_desligado_de_raiz(self):
        import modulos
        modulos.ARQ.unlink()
        try:
            self.assertNotIn("ia", modulos.ler()["ligados"])
            self.assertIn("redes", modulos.ler()["ligados"])
        finally:
            ligar_modulo(True)

    def test_projetos(self):
        c, r = executar("projetos")
        self.assertEqual(c, 200)
        p = [x for x in r["resultado"]["projetos"] if x["id"] == "ensaio_ia"][0]
        self.assertEqual(p["pontos"], 5)
        self.assertTrue(p["tem_sigef"])

    def test_pontos_filtros(self):
        c, r = executar("pontos", projeto="ensaio_ia", de=101, ate=103)
        self.assertEqual([p["nome"] for p in r["resultado"]["pontos"]], ["101", "102", "103"])
        c, r = executar("pontos", projeto="ensaio_ia", texto="marco")
        self.assertEqual([p["nome"] for p in r["resultado"]["pontos"]], ["100"])
        c, r = executar("pontos", projeto="ensaio_ia", nomes=["100", "999"])
        self.assertEqual(r["resultado"]["nao_encontrados"], ["999"])
        self.assertAlmostEqual(r["resultado"]["pontos"][0]["e"], 331000.0)

    def test_argumentos_errados(self):
        self.assertEqual(executar("pontos", projeto="ensaio_ia", inventado=1)[0], 400)
        self.assertEqual(executar("sigef_criar_parcela", projeto="ensaio_ia")[0], 400)       # faltam os pontos
        self.assertEqual(executar("nao_existe")[0], 404)
        self.assertEqual(executar("pontos", projeto="nao_ha")[0], 404)

    def test_sem_projeto_e_sem_pagina(self):
        c, r = executar("pontos")
        self.assertEqual(c, 400)
        self.assertIn("projeto", r["erro"])

    def test_imovel_do_ficheiro(self):
        c, r = executar("sigef_imovel", projeto="ensaio_ia")
        self.assertEqual(c, 200)
        res = r["resultado"]
        self.assertIn("ficheiro", res["origem"])
        a = [p for p in res["parcelas"] if p["nome"] == "Gleba A"][0]
        self.assertAlmostEqual(a["area_plana_m2"], 8000.0, places=1)
        self.assertEqual(a["lados"][0]["confrontante"], "Vizinho de Ensaio")

    def test_editar_sem_pagina(self):
        c, r = executar("sigef_criar_parcela", projeto="ensaio_ia", pontos=["100", "101", "102"])
        self.assertEqual(c, 409)
        self.assertIn("abra o SIGEF", r["erro"])

    def test_ponte_para_a_pagina(self):
        """Um fio faz de página do SIGEF aberta: leva o pedido e responde."""
        import ia
        parar = threading.Event()
        recebidos = []

        def pagina():
            while not parar.is_set():
                c, r = ia.pedidos_da_pagina({"pagina": "pg_teste", "tipo": "sigef", "projeto": "ensaio_ia"})
                for p in r["pedidos"]:
                    recebidos.append(p)
                    if p["args"].get("nome") == "falha":
                        ia.resposta_da_pagina({"id": p["id"], "erro": "Não há o ponto X."})
                    else:
                        ia.resposta_da_pagina({"id": p["id"], "resultado": {"criada": p["args"].get("nome")}})
                time.sleep(0.05)
        t = threading.Thread(target=pagina, daemon=True)
        t.start()
        try:
            time.sleep(0.2)
            # sem dizer o projeto: o único aberto
            c, r = executar("sigef_criar_parcela", nome="Nova", pontos=["100", "101", "102"])
            self.assertEqual((c, r), (200, {"resultado": {"criada": "Nova"}}))
            self.assertEqual(recebidos[0]["args"]["projeto"], "ensaio_ia")
            c, r = executar("sigef_criar_parcela", nome="falha", pontos=["100", "101", "102"])
            self.assertEqual((c, r["erro"]), (400, "Não há o ponto X."))
            # com a página aberta, a leitura do imóvel vai à página
            c, r = executar("sigef_imovel")
            self.assertEqual(recebidos[-1]["ferramenta"], "sigef_imovel")
            # o projeto aberto aparece em "projetos"
            c, r = executar("projetos")
            self.assertIn({"pagina": "SIGEF", "projeto": "ensaio_ia"}, r["resultado"]["abertos_agora"])
        finally:
            parar.set()
            t.join(2)

    def test_pagina_sem_resposta(self):
        import ia
        antes = ia.ESPERA_RESPOSTA
        ia.ESPERA_RESPOSTA = 0.5
        try:
            ia.pedidos_da_pagina({"pagina": "pg_muda", "tipo": "gabinete", "projeto": "ensaio_ia"})
            c, r = executar("gabinete_criar_parcela", projeto="ensaio_ia", pontos=["100", "101", "102"])
            self.assertEqual(c, 504)
            self.assertEqual(ia._paginas["pg_muda"]["fila"], [])        # o pedido não fica para depois
        finally:
            ia.ESPERA_RESPOSTA = antes
            ia._paginas.pop("pg_muda", None)

    def test_config_cliente(self):
        c, r = pedir("/api/ia/config", chave=False)
        cfg = r["config"]["mcpServers"]["vertice"]
        self.assertTrue(cfg["args"][0].endswith("vertice_mcp.py"))
        self.assertFalse(cfg["command"].lower().endswith("pythonw.exe"))


class IaProtocoloMcp(unittest.TestCase):
    """O vertice_mcp.py a sério, como a aplicação de IA o arranca."""

    def conversa(self, mensagens):
        ligar_modulo(True)
        entrada = "".join(json.dumps(m) + "\n" for m in mensagens).encode()
        r = subprocess.run([sys.executable, str(AMB.app / "vertice_mcp.py")], input=entrada, capture_output=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr.decode(errors="replace"))
        return [json.loads(x) for x in r.stdout.decode("utf-8").splitlines() if x.strip()]

    def test_sessao(self):
        resp = self.conversa([
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "teste", "version": "1"}}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
            {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "pontos", "arguments": {"projeto": "ensaio_ia", "nomes": ["104"]}}},
            {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "sigef_criar_parcela", "arguments": {"projeto": "ensaio_ia", "pontos": ["100", "101", "102"]}}},
            {"jsonrpc": "2.0", "id": 5, "method": "nao/existe"},
        ])
        self.assertEqual([r["id"] for r in resp], [1, 2, 3, 4, 5])          # a notificação não tem resposta
        self.assertEqual(resp[0]["result"]["protocolVersion"], "2025-06-18")
        self.assertEqual(resp[0]["result"]["serverInfo"]["name"], "vertice")
        nomes = {t["name"]: t for t in resp[1]["result"]["tools"]}
        self.assertIn("sigef_criar_parcela", nomes)
        self.assertTrue(nomes["pontos"]["annotations"]["readOnlyHint"])
        self.assertTrue(nomes["sigef_apagar_parcela"]["annotations"]["destructiveHint"])
        self.assertFalse(resp[2]["result"]["isError"])
        self.assertEqual(json.loads(resp[2]["result"]["content"][0]["text"])["pontos"][0]["nome"], "104")
        self.assertTrue(resp[3]["result"]["isError"])
        self.assertIn("abra o SIGEF", resp[3]["result"]["content"][0]["text"])
        self.assertEqual(resp[4]["error"]["code"], -32601)

    def test_vertice_fechado(self):
        import ia
        guardado = ia.ARQ_LIGACAO.read_text("utf-8")
        ia.ARQ_LIGACAO.unlink()
        try:
            resp = self.conversa([{"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
                                  {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "projetos", "arguments": {}}}])
            self.assertTrue(len(resp[0]["result"]["tools"]) >= 10)       # a lista sai do ia.py
            self.assertTrue(resp[1]["result"]["isError"])
            self.assertIn("não está aberto", resp[1]["result"]["content"][0]["text"])
        finally:
            ia.ARQ_LIGACAO.write_text(guardado, "utf-8")


if __name__ == "__main__":
    unittest.main()
