"""ambiente.py — um Vértice à parte para os testes, que nunca toca nos dados reais.

Copia a pasta app/ para uma pasta temporária (…/vertice/app) com projetos/ vazio ao lado, e aponta o %APPDATA%
(credenciado e contadores do SIGEF, perfil) para lá. Como os módulos encontram as pastas a partir de onde estão
(RAIZ = pasta acima de app/), tudo o que gravam fica na cópia. No fim, apaga-se tudo.

    import ambiente
    amb = ambiente.Ambiente()          # cria a cópia e põe a app dela no sys.path
    pid = amb.projeto_sigef()          # projeto de ensaio com duas parcelas
    import sigef_saidas                # já é o da cópia
    amb.fechar()
"""
import json
import os
import shutil
import socket
import sys
import tempfile
import threading
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
IGNORAR = shutil.ignore_patterns("__pycache__", "voos_dados", "gnss_dados", "gnss_bin", "*.zip", "*.bak", "recentes.json", "voos_recentes.json", "registo.txt")


class Ambiente:
    def __init__(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="vertice_testes_"))
        self.raiz = self.tmp / "vertice"
        self.app = self.raiz / "app"
        shutil.copytree(REPO / "app", self.app, ignore=IGNORAR)
        (self.raiz / "projetos").mkdir()
        # o Potree (visualizador, registo) só se lê: uma junção para o verdadeiro, que se tira antes de apagar a cópia
        self.potree = None
        if (REPO / "potree").is_dir():
            try:
                import _winapi
                _winapi.CreateJunction(str(REPO / "potree"), str(self.raiz / "potree"))
                self.potree = self.raiz / "potree"
            except (ImportError, OSError):
                pass
        appdata = self.tmp / "appdata"
        appdata.mkdir()
        os.environ["APPDATA"] = str(appdata)
        os.environ["VERTICE_PERFIL_PASTA"] = str(appdata / "Vertice")
        os.environ["VERTICE_SEM_PREPARAR"] = "1"          # o GNSS não descarrega ferramentas durante os testes
        os.environ["VERTICE_SIGEF_CREDENCIADO"] = str(appdata / "Vertice" / "sigef_credenciado.json")
        (appdata / "Vertice").mkdir()
        (appdata / "Vertice" / "idioma.json").write_text('{"idioma": "pt-PT"}', "utf-8")   # os testes correm em pt-PT
        # a app da cópia vem primeiro; nada do app/ verdadeiro pode já estar carregado
        # (nem de outra cópia de testes anterior, no mesmo processo)
        antigas = (str(REPO / "app"), str(Path(tempfile.gettempdir()) / "vertice_testes_"), str(self.tmp.parent / "vertice_testes_"))
        for m in [m for m, mod in sys.modules.items() if str(getattr(mod, "__file__", "") or "").startswith(antigas)]:
            del sys.modules[m]
        sys.path[:] = [p for p in sys.path if not p.startswith(antigas[1:])]
        sys.path.insert(0, str(self.app))
        self.servidor = None

    # ------------------------------------------------------------------ projetos de ensaio
    def projeto(self, pid, epsg=31983, **extra):
        pasta = self.raiz / "projetos" / pid
        pasta.mkdir(parents=True)
        (pasta / "projeto.json").write_text(json.dumps({"nome": f"Ensaio {pid}", "nuvens": [], "camadas": {}, "saidas": "saidas",
                                                        "epsg": epsg, "criado_em": "2026-01-01T00:00", **extra}, ensure_ascii=False), "utf-8")
        (pasta / "pontos.json").write_text(json.dumps({"proximoNumero": 1, "pontos": []}), "utf-8")
        return pid

    def projeto_sigef(self, pid="ensaio_sigef", atual=False):
        """Duas parcelas vizinhas (100 m × 80 m e 60 m × 80 m) em UTM 23S (SIRGAS 2000, EPSG 31983), com códigos,
        limites e confrontantes. atual=True junta a situação atual (as duas como uma só, antes do desmembramento)."""
        self.projeto(pid)
        e0, n0 = 331000.0, 7537800.0
        cantos = {"a": (0, 0), "b": (100, 0), "c": (160, 0), "d": (160, 80), "e": (100, 80), "f": (0, 80)}
        tipos = {"a": "M", "b": "M", "c": "M", "d": "P", "e": "V", "f": "P"}
        metodo = {"M": "PG6", "P": "PG6", "V": "PA2"}
        cont = {"M": 0, "P": 0, "V": 0}
        vertices = {}
        for k, (de, dn) in cantos.items():
            t = tipos[k]
            cont[t] += 1
            vertices[k] = {"id": k, "e": e0 + de, "n": n0 + dn, "h": 850.0 + de / 100, "tipo": t, "metodo": metodo[t],
                           "codigo": f"TSTE-{t}-{cont[t]:05d}", "sig": {"lon": 0.05, "lat": 0.05, "h": 0.1}}
        lados = lambda ids, lim: {i: {"limite": lim, "conf": "c1"} for i in ids}
        p1 = {"id": "p1", "nome": "Gleba A", "numero": "001", "vertices": ["a", "b", "e", "f"], "lados": lados("abef", "LA1")}
        p2 = {"id": "p2", "nome": "Gleba B", "numero": "002", "vertices": ["b", "c", "d", "e"], "lados": lados("bcde", "LA1")}
        p1["lados"]["b"] = {"limite": "LA6", "conf": "c2"}
        p2["lados"]["e"] = {"limite": "LA6", "conf": "c3"}
        parcelas = [p1, p2]
        if atual:
            parcelas.insert(0, {"id": "p0", "nome": "Fazenda – situação atual", "numero": "", "vertices": ["a", "b", "c", "d", "e", "f"],
                                "lados": lados("abcdef", "LA1"), "atual": True, "partes": ["p1", "p2"]})
        sig = {
            "imovel": {"natureza_servico": "Particular", "tipo_pessoa": "Física", "situacao": "Imóvel Registrado", "natureza_area": "Particular",
                       "nome": "Proprietário de Ensaio", "cpf": "000.000.000-00", "denominacao": "Fazenda Ensaio", "matricula": "1234",
                       "codigo_incra": "0000000000000", "cns": "00.000-0", "municipios": "Jacutinga-MG", "outros": "",
                       "descricao_projeto": "Projeto de ensaio", "art": "MG0000000000"},
            "vertices": vertices, "parcelas": parcelas,
            "confrontantes": [{"id": "c1", "descritivo": "Vizinho de Ensaio", "cns": "", "matricula": "999", "cpf": ""},
                              {"id": "c2", "descritivo": "Gleba B", "cns": "", "matricula": "1234", "cpf": ""},
                              {"id": "c3", "descritivo": "Gleba A", "cns": "", "matricula": "1234", "cpf": ""}],
            "versao": 1,
        }
        (self.raiz / "projetos" / pid / "sigef.json").write_text(json.dumps(sig, ensure_ascii=False), "utf-8")
        return pid

    def pasta(self, pid):
        return self.raiz / "projetos" / pid

    # ------------------------------------------------------------------ servidor (para os testes de interface)
    def iniciar_servidor(self):
        import servidor
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            porta = s.getsockname()[1]
        srv, porta = servidor.criar_servidor(porta)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.servidor = srv
        return f"http://localhost:{porta}"

    def fechar(self):
        if self.servidor:
            self.servidor.shutdown()
            self.servidor.server_close()
        if str(self.app) in sys.path:
            sys.path.remove(str(self.app))
        if self.potree is not None:
            os.rmdir(self.potree)              # tira só a junção (nunca o Potree verdadeiro)
            if self.potree.exists():
                return                         # não se conseguiu tirar a junção: não apagar nada
        shutil.rmtree(self.tmp, ignore_errors=True)
