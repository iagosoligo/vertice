"""Perfis do ⚙ (perfil.py): vários profissionais/empresas num computador, o ativo, a passagem do perfil.json antigo, e
os contadores do credenciado do SIGEF (sigef.py) separados por código, sem nunca repetir números."""
import base64
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

AMB = None
PNG = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"0" * 40).decode()


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


class Perfis(unittest.TestCase):
    def setUp(self):
        import perfil
        import sigef
        self.perfil, self.sigef = perfil, sigef
        self.pasta = Path(tempfile.mkdtemp(dir=AMB.tmp))
        self.velhos = (perfil.PASTA, perfil.ARQ, sigef.ARQ_CRED, os.environ.get("VERTICE_SIGEF_CREDENCIADO"))
        perfil.PASTA, perfil.ARQ = self.pasta, self.pasta / "perfil.json"
        sigef.ARQ_CRED = self.pasta / "sigef_credenciado.json"
        os.environ["VERTICE_SIGEF_CREDENCIADO"] = str(sigef.ARQ_CRED)

    def tearDown(self):
        self.perfil.PASTA, self.perfil.ARQ, self.sigef.ARQ_CRED, env = self.velhos
        os.environ["VERTICE_SIGEF_CREDENCIADO"] = env
        shutil.rmtree(self.pasta, ignore_errors=True)

    def post(self, pedido):
        cod, r = self.perfil.tratar_post("/api/perfil", pedido)
        self.assertEqual(cod, 200, r)
        return r

    def reservar(self, n=1):
        cod, r = self.sigef.reservar_codigos({"projeto": "x", "quantos": {"M": n}})
        self.assertEqual(cod, 200, r)
        return r["codigos"]["M"]

    def test_vazio(self):
        cod, r = self.perfil.tratar_get("/api/perfil", {})
        self.assertEqual(len(r["perfis"]), 1)
        self.assertEqual(r["perfil"]["profissional"]["nome"], "")
        self.assertEqual(r["perfis"][0]["rotulo"], "Perfil sem nome")

    def test_passagem_do_formato_antigo(self):
        """O perfil e o credenciado de antes ficam no 1.º perfil; números de outro código antigo não se perdem."""
        (self.pasta / "perfil_logo.png").write_bytes(b"png")
        self.perfil.ARQ.write_text(json.dumps({"profissional": {"nome": "Iago"}, "empresa": {"nome": "Topografia Exemplo"},
                                               "logo": "perfil_logo.png"}), "utf-8")
        self.sigef.ARQ_CRED.write_text(json.dumps({
            "codigo": "ABCD", "nome": "Iago", "proximo": {"M": 8, "P": 1, "V": 3},
            "usados": [{"codigo": "XYZ-M-00010"}, {"codigo": "ABCD-M-00007"}]}), "utf-8")
        p = self.perfil.ler()
        self.assertEqual((p["id"], p["profissional"]["nome"], p["logo"], p["credenciado"]), ("p1", "Iago", "perfil_logo.png", "ABCD"))
        self.assertEqual(self.perfil.ler()["id"], "p1")                         # o mesmo id sem gravar
        self.assertEqual(self.sigef.ler_credenciado()["proximo"], {"M": 8, "P": 1, "V": 3})
        self.assertEqual(self.reservar(), ["ABCD-M-00008"])
        # o código antigo continua a ser lido depois de o ficheiro dos contadores passar ao formato novo
        self.assertEqual(self.perfil._codigo_credenciado_antigo(), "ABCD")
        self.post({"credenciado": "XYZ"})
        self.assertEqual(self.reservar(), ["XYZ-M-00011"])                      # continua depois do maior já dado

    def test_varios_perfis_e_contadores_por_codigo(self):
        self.post({"profissional": {"nome": "Ana"}, "credenciado": "aaa1"})
        self.assertEqual(self.sigef.ler_credenciado()["codigo"], "AAA1")
        self.assertEqual(self.reservar(2), ["AAA1-M-00001", "AAA1-M-00002"])
        r = self.post({"acao": "novo"})
        self.assertEqual(len(r["perfis"]), 2)
        b = r["ativo"]
        self.post({"profissional": {"nome": "Bruno"}, "credenciado": "BBB"})
        self.assertEqual(self.reservar(), ["BBB-M-00001"])
        r = self.post({"acao": "ativar", "id": r["perfis"][0]["id"]})
        self.assertEqual(r["perfil"]["profissional"]["nome"], "Ana")
        self.assertEqual(self.reservar(), ["AAA1-M-00003"])
        self.assertEqual([x["rotulo"] for x in r["perfis"]], ["Ana (AAA1)", "Bruno (BBB)"])
        # apagar o Bruno não apaga a numeração do código dele
        r = self.post({"acao": "apagar", "id": b})
        self.assertEqual(len(r["perfis"]), 1)
        self.post({"acao": "novo"})
        self.post({"credenciado": "BBB"})
        self.assertEqual(self.reservar(), ["BBB-M-00002"])
        # o só gravar mexe apenas no ativo
        self.assertEqual(self.perfil.ler_tudo()["perfis"][0]["profissional"]["nome"], "Ana")

    def test_logotipos_e_duplicar(self):
        r = self.post({"profissional": {"nome": "Ana"}, "logo": PNG})
        a = r["perfil"]
        self.assertTrue((self.pasta / a["logo"]).is_file())
        self.assertTrue(r["logo_dados"].startswith("data:image/png;base64,"))
        r = self.post({"acao": "duplicar"})
        d = r["perfil"]
        self.assertNotEqual(d["id"], a["id"])
        self.assertEqual(d["profissional"]["nome"], "Ana")
        self.assertNotEqual(d["logo"], a["logo"])
        self.assertTrue((self.pasta / d["logo"]).is_file())
        self.post({"logo": ""})                                                    # tirar o logo da cópia
        self.assertFalse((self.pasta / d["logo"]).exists())
        self.assertTrue((self.pasta / a["logo"]).is_file())                        # o do original fica
        self.assertEqual(self.perfil.logo_data_url(), "")
        r = self.post({"acao": "apagar", "id": a["id"]})
        self.assertFalse((self.pasta / a["logo"]).exists())
        cod, r = self.perfil.tratar_post("/api/perfil", {"acao": "apagar", "id": r["ativo"]})
        self.assertEqual(cod, 400, r)                                              # o único não se apaga

    def test_erros(self):
        cod, r = self.perfil.tratar_post("/api/perfil", {"credenciado": "AB-1"})
        self.assertEqual(cod, 400, r)
        cod, r = self.perfil.tratar_post("/api/perfil", {"acao": "ativar", "id": "nao-ha"})
        self.assertEqual(cod, 404, r)
        cod, r = self.perfil.tratar_post("/api/perfil", {"acao": "voar"})
        self.assertEqual(cod, 400, r)

    def test_mudar_codigo_no_sigef(self):
        """No painel do SIGEF: o código muda o do perfil ativo; os "próximos" do código antigo não passam ao novo."""
        cod, r = self.sigef.gravar_credenciado({"codigo": "CCC", "proximo": {"M": 50}})
        self.assertEqual(cod, 200, r)
        cod, r = self.sigef.gravar_credenciado({"codigo": "DDD", "proximo": {"M": 50}})
        self.assertEqual(cod, 200, r)
        self.assertEqual(self.perfil.ler()["credenciado"], "DDD")
        self.assertEqual(r["credenciado"]["proximo"]["M"], 1)
        cod, r = self.sigef.gravar_credenciado({"codigo": "DDD", "proximo": {"M": 7}})
        self.assertEqual(self.reservar(), ["DDD-M-00007"])


if __name__ == "__main__":
    unittest.main()
