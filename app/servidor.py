"""
servidor.py — Servidor local do programa de nuvens de pontos.

Entrega os arquivos (com leitura parcial, necessária para o COPC), lista as
nuvens, guarda as abertas recentemente e corre em segundo plano o
processar.py (nuvens novas) e o keypoints.py (superfície do terreno).
Os pedidos /api/topo/... (separadores Superfície e Regras) estão no topo_api.py.

Uso: python C:\\nuvem\\app\\servidor.py   (ou dois cliques no iniciar.bat)
"""

import functools
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import webbrowser
from datetime import datetime
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from RangeHTTPServer import RangeRequestHandler

import idioma
import projeto_dados

PORTA = 8000
PASTA_APP = Path(__file__).resolve().parent
RAIZ = PASTA_APP.parent  # C:\vertice
DADOS_LOCAL = RAIZ / "dados"                # onde o processar.py grava por defeito
DADOS = projeto_dados.dados_multi           # dados\ + as pastas nuvens\ dos projetos (ver projeto_dados.py)
SAIDAS = RAIZ / "saidas"
PROJETOS = RAIZ / "projetos"
ARQ_RECENTES = PASTA_APP / "recentes.json"
ARQ_CONFIG = PASTA_APP / "config.json"
MAX_RECENTES = 12
TIPOS = ("drone", "mls", "tls")
ORIGENS_ACEITES = set()  # preenchido quando o servidor arranca, com a porta efetiva
NOME_PROGRAMA = "Vértice"
VERSAO = "0.8.4.7"


def python_consola():
    """Python para os trabalhos em segundo plano. Se o programa abriu com pythonw.exe
    (sem consola), usa o python.exe ao lado, que lida melhor com a saída de texto."""
    exe = Path(sys.executable)
    if exe.name.lower() == "pythonw.exe" and exe.with_name("python.exe").exists():
        return str(exe.with_name("python.exe"))
    return sys.executable


PYTHON = python_consola()


# ---------- Arquivos JSON simples ----------
def ler_json(arquivo, padrao):
    try:
        return json.loads(arquivo.read_text("utf-8"))
    except (OSError, ValueError):
        return padrao


def gravar_json(arquivo, dados):
    # Grava num temporário e troca, para um arquivo nunca ficar meio escrito
    temporario = arquivo.with_name(arquivo.name + ".tmp")
    temporario.write_text(json.dumps(dados, ensure_ascii=False, indent=2), "utf-8")
    os.replace(temporario, arquivo)


# ---------- Nuvens e recentes ----------
def info_nuvem(arquivo):
    st = arquivo.stat()
    nome = arquivo.name[: -len(".copc.laz")]
    ficha = ler_json(arquivo.with_name(f"{nome}.json"), {})
    pasta = SAIDAS / nome
    return {
        "nuvem": arquivo.name,
        "tamanho": st.st_size,
        "modificada_em": datetime.fromtimestamp(st.st_mtime).isoformat(timespec="minutes"),
        "tipo": ficha.get("tipo"),
        "origem": ficha.get("origem") if ficha.get("origem") and Path(ficha["origem"]).is_file() else None,
        "opcoes": ficha.get("opcoes"),
        "classificada": ficha.get("classificada") is not False,
        "superficies": len(list(pasta.glob("*_keypoints_*.xml"))) if pasta.is_dir() else 0,
    }


def listar_nuvens():
    if not DADOS.exists():
        return []
    return [
        info_nuvem(f)
        for f in sorted(DADOS.glob("*.copc.laz"), key=lambda f: f.name.lower())
        if ".a_processar." not in f.name  # temporário de um processamento em curso
    ]


def recentes_existentes():
    lista = []
    for r in ler_json(ARQ_RECENTES, []):
        arquivo = DADOS / r.get("nuvem", "")
        if arquivo.is_file():
            lista.append({**info_nuvem(arquivo), "aberta_em": r.get("aberta_em")})
    return lista


def registrar_recente(nome):
    nome = Path(str(nome)).name
    if nome and (DADOS / nome).is_file():
        lista = [r for r in ler_json(ARQ_RECENTES, []) if r.get("nuvem") != nome]
        lista.insert(0, {"nuvem": nome, "aberta_em": datetime.now().isoformat(timespec="minutes")})
        gravar_json(ARQ_RECENTES, lista[:MAX_RECENTES])


# ---------- Janela do Windows para escolher o arquivo ----------
TRAVA_DIALOGO = threading.Lock()


def escolher_arquivo():
    if not TRAVA_DIALOGO.acquire(blocking=False):
        return {"erro": idioma.t("A janela de escolha já está aberta (veja a barra de tarefas).")}
    try:
        import tkinter as tk
        from tkinter import filedialog

        config = ler_json(ARQ_CONFIG, {})
        raiz = tk.Tk()
        raiz.withdraw()
        raiz.attributes("-topmost", True)
        caminho = filedialog.askopenfilename(
            parent=raiz,
            title="Escolher nuvem de pontos",
            initialdir=config.get("ultima_pasta") or str(Path.home()),
            filetypes=[("Nuvens de pontos", __import__("nuvem_formatos").PADRAO_FICHEIROS), ("Todos os arquivos", "*.*")],
        )
        raiz.destroy()
    finally:
        TRAVA_DIALOGO.release()

    if not caminho:
        return {"cancelado": True}
    arquivo = Path(caminho)
    config["ultima_pasta"] = str(arquivo.parent)
    gravar_json(ARQ_CONFIG, config)

    from processar import nome_seguro

    return {
        "caminho": str(arquivo),
        "tamanho": arquivo.stat().st_size,
        "nome_sugerido": nome_seguro(arquivo.stem.replace(".copc", "")),
        "aceite": __import__("nuvem_formatos").aceite(arquivo),
    }


# ---------- Trabalhos em segundo plano (processar nuvem, gerar keypoints) ----------
TRAVA_TRABALHO = threading.Lock()
TRABALHO = {"estado": "livre"}  # livre | a_processar | concluido | erro | cancelado
TRABALHOS_TERMINADOS = {}       # inicio → {estado, resumo, saida, fim} (para a fila, fila.py)


def trabalho_ativo():
    return TRABALHO.get("estado") == "a_processar"


def trabalho_estado():
    with TRAVA_TRABALHO:
        estado = {k: v for k, v in TRABALHO.items() if k != "processo"}
    if "inicio" in estado:
        fim = estado.get("fim") or time.time()
        estado["segundos"] = round(fim - estado["inicio"])
    return estado


def iniciar_trabalho(dados, comando, sucesso, apagar_se_falhar=()):
    with TRAVA_TRABALHO:
        if TRABALHO.get("estado") == "a_processar":
            return 409, {"erro": idioma.t("Já há um trabalho em curso. Espere terminar.")}
        TRABALHO.clear()
        TRABALHO.update({"estado": "a_processar", "inicio": time.time(), "saida": [], **dados})
    threading.Thread(target=executar, args=(comando, sucesso, apagar_se_falhar), daemon=True).start()
    return 200, {"ok": True, **dados}


def iniciar_processamento(pedido):
    from processar import nome_seguro

    caminho = Path(str(pedido.get("caminho", "")))
    tipo = pedido.get("tipo")
    if not caminho.is_file():
        return 400, {"erro": idioma.t("Arquivo não encontrado.")}
    if not __import__("nuvem_formatos").aceite(caminho):
        return 400, {"erro": idioma.t("Formato que o Vértice não lê. Aceites: LAS, LAZ, E57, PTX, PTS, PLY, PCD, XYZ, TXT e CSV.")}
    if tipo not in TIPOS:
        return 400, {"erro": idioma.t("Escolha o tipo de levantamento.")}

    nome = nome_seguro(str(pedido.get("nome") or caminho.stem))
    saida = DADOS / f"{nome}.copc.laz"
    if saida.exists() and not pedido.get("substituir"):
        return 409, {"erro": idioma.t("Já existe uma nuvem chamada {nome}.", nome=nome), "nome": nome}
    # "Guardar a nuvem processada em → pasta do projeto": uma nuvem nova vai para <projeto>\nuvens e entra no
    # projeto (a que se substitui fica onde está)
    pid = str(pedido.get("projeto") or "")
    pasta_pj = projeto_dados.pasta_nuvens(pid) if pid and ID_VALIDO.match(pid) and projeto_dados.existe(pid) else None
    if pasta_pj and not saida.exists():
        pasta_pj.mkdir(parents=True, exist_ok=True)
        projeto_dados.limpar_cache_dados()
        saida = pasta_pj / f"{nome}.copc.laz"

    comando = [PYTHON, "-u", str(PASTA_APP / "processar.py"),
               str(caminho), "--tipo", tipo, "--nome", nome]
    if saida.parent.resolve() != DADOS_LOCAL.resolve():   # nuvem que vive na pasta de um projeto
        comando += ["--pasta", str(saida.parent)]
    classificar = pedido.get("classificar") is not False   # sem classificar: só a nuvem em COPC
    if not classificar:
        comando.append("--sem-classificar")
    # Opções avançadas (só as que vierem preenchidas)
    av = (pedido.get("avancado") or {}) if classificar else {}
    if av.get("algoritmo") in ("smrf", "csf"):
        comando += ["--algoritmo", av["algoritmo"]]
    limites = {"limiar": (0.01, 5), "resolucao": (0.05, 10), "rigidez": (1, 3), "janela": (2, 200),
               "verticalidade": (0, 0.99), "ilha": (0, 1000)}
    for campo, (minimo, maximo) in limites.items():
        if av.get(campo) in (None, ""):
            continue
        valor = numero(av, campo, minimo, maximo)
        if valor is None:
            return 400, {"erro": idioma.t("Valor fora do intervalo em {campo} ({minimo} a {maximo}).", campo=campo, minimo=minimo, maximo=maximo)}
        comando += [f"--{campo}", str(int(valor) if campo == "rigidez" else valor)]
    dados = {"acao": "processar", "nome": nome, "saida_nome": saida.name, "tipo": tipo, **({"projeto": pid} if pasta_pj else {})}
    temporario = saida.parent / f"{nome}.a_processar.copc.laz"
    convertido = saida.parent / f"{nome}.a_converter.laz"           # LAZ temporário dos E57, PLY, XYZ...

    def sucesso(codigo):
        ok = codigo == 0 and saida.exists()
        if ok and pasta_pj:
            juntar_nuvem_ao_projeto(pid, saida.name)
        return ok
    return iniciar_trabalho(dados, comando, sucesso, (temporario, convertido))


def juntar_nuvem_ao_projeto(pid, nuvem):
    """Acrescenta a nuvem à lista do projeto (depois de processada para a pasta dele)."""
    try:
        projeto_dados.limpar_cache_dados()
        codigo, p = ler_projeto(pid)
        if codigo == 200 and nuvem not in (p.get("nuvens") or []):
            atualizar_projeto(pid, {"nuvens": [*(p.get("nuvens") or []), nuvem]})
    except Exception as e:  # noqa: BLE001 — a nuvem está feita; só não entrou na lista
        print("Não foi possível juntar a nuvem ao projeto:", e)


def numero(pedido, campo, minimo, maximo):
    try:
        valor = float(pedido.get(campo))
    except (TypeError, ValueError):
        return None
    return valor if minimo <= valor <= maximo else None


def pasta_resultados(pedido):
    """Nome da pasta em saidas: a da nuvem, ou projeto_<id> para um projeto."""
    if pedido.get("projeto"):
        pid = str(pedido["projeto"])
        return f"projeto_{pid}" if ID_VALIDO.match(pid) else None
    nuvem = Path(str(pedido.get("nuvem", ""))).name
    return nuvem[: -len(".copc.laz")] if nuvem.endswith(".copc.laz") else None


def keypoints_zona_ficheiro(pedido):
    """Grava a zona do pedido ({"zona": [[E, N], ...], "zona_nome": ...}) num JSON temporário para o keypoints.py.
    Devolve (erro, caminho); sem zona, ("", "")."""
    import math
    import tempfile

    zona = pedido.get("zona")
    if not zona:
        return "", ""
    try:
        pts = [[float(p[0]), float(p[1])] for p in zona]
    except (TypeError, ValueError, IndexError):
        return "A zona não é válida.", ""
    if len(pts) < 3 or not all(math.isfinite(v) for p in pts for v in p):
        return "A zona tem de ter pelo menos 3 vértices.", ""
    nome = re.sub(r"[^\w-]+", "_", str(pedido.get("zona_nome") or "zona")).strip("_")[:40] or "zona"
    fd, caminho = tempfile.mkstemp(prefix="vertice_zona_", suffix=".json")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump({"nome": nome, "poligono": pts}, f)
    return "", caminho


def iniciar_keypoints(pedido):
    if pedido.get("projeto"):
        codigo, projeto = ler_projeto(str(pedido["projeto"]))
        if codigo != 200:
            return codigo, projeto
        # Ordem de prioridade escolhida no painel (só nuvens do projeto)
        ordem = [Path(str(n)).name for n in (pedido.get("ordem") or projeto.get("nuvens", []))]
        nuvens = [n for n in ordem if n in projeto.get("nuvens", []) and (DADOS / n).is_file()]
        if not nuvens:
            return 400, {"erro": idioma.t("O projeto não tem nuvens disponíveis.")}
        arquivos = [str(DADOS / n) for n in nuvens]
        nome = pasta_resultados(pedido)
        dados = {"acao": "keypoints", "nome": projeto.get("nome", nome), "projeto": projeto["id"]}
    else:
        nuvem = Path(str(pedido.get("nuvem", ""))).name
        if not nuvem.endswith(".copc.laz") or not (DADOS / nuvem).is_file():
            return 400, {"erro": idioma.t("Nuvem não encontrada.")}
        arquivos = [str(DADOS / nuvem)]
        nome = nuvem[: -len(".copc.laz")]
        dados = {"acao": "keypoints", "nome": nome, "nuvem": nuvem}
    tol_cm = numero(pedido, "tolerancia_cm", 0.5, 100)
    malha = numero(pedido, "malha", 1, 100)
    aresta = numero(pedido, "aresta", 1, 500)
    if tol_cm is None:
        return 400, {"erro": idioma.t("A tolerância deve estar entre 0,5 e 100 cm.")}
    if malha is None:
        return 400, {"erro": idioma.t("A malha inicial deve estar entre 1 e 100 m.")}
    if aresta is None:
        return 400, {"erro": idioma.t("O lado máximo deve estar entre 1 e 500 m.")}
    celula = numero(pedido, "celula", 0.05, 5)
    if celula is None:
        return 400, {"erro": idioma.t("A célula da mediana deve estar entre 0,05 e 5 m.")}

    comando = [PYTHON, "-u", str(PASTA_APP / "keypoints.py"), *arquivos, "--nome", nome,
               "--tolerancia", str(tol_cm / 100), "--malha", str(malha), "--aresta", str(aresta),
               "--celula", str(celula)]
    # Só uma zona da nuvem (polígono em coordenadas absolutas) e/ou todos os pontos menos o ruído
    erro_zona, arq_zona = keypoints_zona_ficheiro(pedido)
    if erro_zona:
        return 400, {"erro": erro_zona}
    if arq_zona:
        comando += ["--zona", arq_zona]
        dados["zona"] = str(pedido.get("zona_nome") or "zona")
    if pedido.get("classes") == "todos":
        comando += ["--classes", "todos"]
    if dados.get("projeto"):
        destino = projeto_dados.pasta_saidas(dados["projeto"])
        if destino:
            destino.mkdir(parents=True, exist_ok=True)
            comando += ["--pasta", str(destino)]
    return iniciar_trabalho(dados, comando, lambda codigo: codigo == 0)


_TRABALHO_JOB = {"h": None}


def prender_ao_programa(processo):
    """Windows: o processo filho morre com o Vértice (Job Object com KILL_ON_JOB_CLOSE). Sem isto, fechar o
    programa a meio deixava o processar.py a correr sozinho (e a fila, ao retomar, lançava outro em cima)."""
    if os.name != "nt":
        return
    try:
        import ctypes
        from ctypes import wintypes

        k32 = ctypes.windll.kernel32
        if not _TRABALHO_JOB["h"]:
            class LIMITES(ctypes.Structure):
                _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                            ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                            ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                            ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD), ("SchedulingClass", wintypes.DWORD)]

            class IO(ctypes.Structure):
                _fields_ = [(n, ctypes.c_uint64) for n in ("R", "W", "O", "RB", "WB", "OB")]

            class EXT(ctypes.Structure):
                _fields_ = [("Basic", LIMITES), ("Io", IO), ("ProcessMemoryLimit", ctypes.c_size_t),
                            ("JobMemoryLimit", ctypes.c_size_t), ("PeakProcessMemoryUsed", ctypes.c_size_t),
                            ("PeakJobMemoryUsed", ctypes.c_size_t)]

            k32.CreateJobObjectW.restype = wintypes.HANDLE
            h = k32.CreateJobObjectW(None, None)
            info = EXT()
            info.Basic.LimitFlags = 0x2000                       # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            k32.SetInformationJobObject(wintypes.HANDLE(h), 9, ctypes.byref(info), ctypes.sizeof(info))   # 9 = Extended
            _TRABALHO_JOB["h"] = h
        k32.AssignProcessToJobObject(wintypes.HANDLE(_TRABALHO_JOB["h"]), wintypes.HANDLE(int(processo._handle)))
    except Exception as e:  # noqa: BLE001 — sem isto, só fica como antes
        print("Não foi possível prender o processo ao programa:", e)


def executar(comando, sucesso, apagar_se_falhar):
    ambiente = {**os.environ, "PYTHONIOENCODING": "utf-8"}
    opcoes = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}
    linhas = []
    try:
        processo = subprocess.Popen(comando, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                    env=ambiente, **opcoes)
        prender_ao_programa(processo)
    except OSError as e:
        with TRAVA_TRABALHO:
            TRABALHO.update({"estado": "erro", "fim": time.time(), "saida": [str(e)]})
            TRABALHOS_TERMINADOS[TRABALHO.get("inicio")] = {"estado": "erro", "resumo": str(e), "saida": [str(e)], "fim": time.time()}
        return

    with TRAVA_TRABALHO:
        TRABALHO["processo"] = processo

    destaques = []
    for bruta in processo.stdout:
        linha = bruta.decode("utf-8", "replace").rstrip()
        linhas.append(linha)
        if linha.startswith("Comparação"):  # guardadas à parte, para não se perderem
            destaques.append(linha)
        with TRAVA_TRABALHO:
            TRABALHO["saida"] = linhas[-20:]
            TRABALHO["destaques"] = destaques
    codigo = processo.wait()

    with TRAVA_TRABALHO:
        TRABALHO.pop("processo", None)
        TRABALHO["fim"] = time.time()
        if TRABALHO.get("cancelar"):
            TRABALHO["estado"] = "cancelado"
        elif sucesso(codigo):
            TRABALHO["estado"] = "concluido"
            TRABALHO["resumo"] = next((l for l in reversed(linhas) if l.startswith("Concluído")), "")
        else:
            TRABALHO["estado"] = "erro"
        falhou = TRABALHO["estado"] != "concluido"
        # o fim de cada trabalho fica aqui (a fila lê-o mesmo que o aviso já tenha sido fechado)
        TRABALHOS_TERMINADOS[TRABALHO.get("inicio")] = {k: TRABALHO.get(k) for k in ("estado", "resumo", "saida", "fim")}
    if falhou:
        for arquivo in apagar_se_falhar:
            try:
                if arquivo.exists():
                    arquivo.unlink()  # não deixar meia nuvem na lista
            except OSError:
                pass


def limpar_estado():
    with TRAVA_TRABALHO:
        if TRABALHO.get("estado") != "a_processar":
            TRABALHO.clear()
            TRABALHO["estado"] = "livre"
    return {"ok": True}


def cancelar_processamento():
    with TRAVA_TRABALHO:
        processo = TRABALHO.get("processo")
        if TRABALHO.get("estado") != "a_processar" or processo is None:
            return {"ok": False}
        TRABALHO["cancelar"] = True
    processo.terminate()
    return {"ok": True}


def pasta_e_url_resultados(pedido):
    """Pasta dos resultados (keypoints...) e o prefixo do endereço: num projeto, a pasta das saídas
    do projeto, servida em /saidas/@<id>/; numa nuvem solta, saidas\\<nuvem>."""
    if pedido.get("projeto"):
        pid = str(pedido["projeto"])
        if ID_VALIDO.match(pid) and projeto_dados.existe(pid):
            return projeto_dados.pasta_saidas(pid), f"/saidas/@{pid}"
        return None, None
    nome = pasta_resultados(pedido)
    return (SAIDAS / nome, f"/saidas/{nome}") if nome else (None, None)


def listar_superficies(pedido):
    """Keypoints já gerados de uma nuvem ou projeto, para mostrar no visualizador."""
    pasta, url = pasta_e_url_resultados(pedido)
    if not pasta or not pasta.is_dir():
        return []
    lista = []
    for arquivo in pasta.glob("*_keypoints_*.copc.laz"):
        ficha = ler_json(arquivo.with_name(arquivo.name.replace(".copc.laz", ".json")), {})
        lista.append({"arquivo": arquivo.name, "url": f"{url}/{arquivo.name}", **ficha})
    return sorted(lista, key=lambda s: s.get("tolerancia", 0))


def abrir_pasta_saidas(pedido):
    pasta, _ = pasta_e_url_resultados(pedido)
    if not pasta or not pasta.is_dir():
        return {"erro": idioma.t("Ainda não há resultados.")}
    if os.name == "nt":
        os.startfile(pasta)
    return {"ok": True, "pasta": str(pasta)}


# ---------- Projetos (várias nuvens no mesmo visualizador) ----------
TRAVA_PROJETOS = threading.Lock()
ID_VALIDO = re.compile(r"^[a-z0-9_-]{1,80}$")


def agora():
    return datetime.now().isoformat(timespec="minutes")


def arq_projeto(pid):
    # cada projeto é uma pasta: projetos\<id>\projeto.json (ver projeto_dados.py)
    return projeto_dados.arq(pid, "projeto")


def nuvens_validas(lista):
    """Lista de nuvens (pode ser vazia: um projeto pode começar só com pontos de campo)."""
    if not isinstance(lista, list):
        return None
    nomes = [Path(str(n)).name for n in lista]
    if any(not n.endswith(".copc.laz") or not (DADOS / n).is_file() for n in nomes):
        return None
    return list(dict.fromkeys(nomes))  # sem repetidas, pela ordem


def definir_origens(pid, nuvens):
    """Nuvens novas num projeto: a origem dos pontos pickados nelas vem do tipo da nuvem.
    Não muda origens já escolhidas no visualizador."""
    d = projeto_dados.ler_pontos(pid)
    novas = {n: projeto_dados.origem_pelo_tipo(n) for n in nuvens if n not in d["origens"]}
    novas = {n: o for n, o in novas.items() if o}
    if novas:
        d["origens"].update(novas)
        projeto_dados.gravar_pontos(pid, d)


def listar_projetos():
    lista = []
    for pid in projeto_dados.ids():
        p = ler_json(projeto_dados.arq(pid, "projeto"), None)
        if not isinstance(p, dict):
            continue
        nuvens = p.get("nuvens", [])
        pontos = ler_json(projeto_dados.arq(pid, "pontos"), {}).get("pontos", [])
        sup = projeto_dados.arq_sup(pid, projeto_dados.sup_terreno(pid) or "terreno")
        lista.append({
            "id": pid,
            "nome": p.get("nome", pid),
            "nuvens": nuvens,
            "faltam": [n for n in nuvens if not (DADOS / n).is_file()],
            "pontos": len(pontos),
            "superficies": len(list(projeto_dados.pasta_saidas(pid).glob("*_keypoints_*.xml")))
                           if projeto_dados.pasta_saidas(pid) and projeto_dados.pasta_saidas(pid).is_dir() else 0,
            "tem_superficie": sup.is_file(),
            "importados": len({q.get("fonte") for q in pontos if q.get("fonte")}),
            "epsg": p.get("epsg"),
            "atualizado_em": p.get("atualizado_em"),
        })
    return sorted(lista, key=lambda p: p.get("atualizado_em") or "", reverse=True)


def epsg_projeto_valido(valor):
    """EPSG de um sistema projetado (coordenadas planas, como as dos pontos) → (epsg, nome) ou (None, erro)."""
    try:
        epsg = int(valor)
    except (TypeError, ValueError):
        return None, "EPSG inválido."
    if not 1024 <= epsg <= 999999:
        return None, "EPSG inválido."
    try:
        from osgeo import osr
        ref = osr.SpatialReference()
        if ref.ImportFromEPSG(epsg) != 0:
            return None, f"O EPSG {epsg} não existe."
    except Exception:
        return None, f"O EPSG {epsg} não existe."
    if not ref.IsProjected():
        return None, f"O EPSG {epsg} ({ref.GetName()}) não é um sistema projetado: os pontos têm de estar em coordenadas planas (E, N)."
    return epsg, ref.GetName()


def criar_projeto(pedido):
    nome = str(pedido.get("nome", "")).strip()
    # O projeto pode nascer vazio: nuvens, pontos e superfície acrescentam-se depois
    nuvens = nuvens_validas(pedido.get("nuvens") or [])
    if not nome:
        return 400, {"erro": idioma.t("Dê um nome ao projeto.")}
    if nuvens is None:
        return 400, {"erro": idioma.t("Alguma das nuvens escolhidas já não existe.")}
    pid = projeto_dados.id_de(nome)
    mae = str(pedido.get("pasta") or "").strip()            # pasta escolhida (ex.: na drive); vazio = a do programa
    saidas = str(pedido.get("saidas") or "").strip()        # vazio = subpasta saidas do projeto
    if mae and not Path(mae).is_dir():
        return 400, {"erro": idioma.t("A pasta escolhida para o projeto já não existe.")}
    epsg = None
    if pedido.get("epsg"):
        epsg, nome_epsg = epsg_projeto_valido(pedido["epsg"])
        if epsg is None:
            return 400, {"erro": nome_epsg}
    externo = bool(mae) and Path(mae).resolve() != PROJETOS.resolve()
    with TRAVA_PROJETOS:
        if pid in projeto_dados.ids() or projeto_dados.existe(pid):
            return 409, {"erro": idioma.t("Já existe um projeto chamado {nome}.", nome=nome)}
        pasta = Path(mae) / pid if externo else PROJETOS / pid
        if pasta.exists():
            return 409, {"erro": idioma.t("Já existe uma pasta {pasta}. Escolha outro nome ou outra pasta.", pasta=pasta)}
        pasta.mkdir(parents=True)
        if externo:
            projeto_dados.registar(pid, pasta)
        gravar_json(projeto_dados.arq(pid, "projeto"),
                    {"nome": nome, "nuvens": nuvens, "camadas": {}, "saidas": "saidas",
                     "criado_em": agora(), "atualizado_em": agora(), **({"epsg": epsg} if epsg else {})})
        if saidas:
            projeto_dados.definir_saidas_locais(pid, saidas)
        definir_origens(pid, nuvens)
    return 200, {"ok": True, "id": pid}


def atualizar_projeto(pid, pedido):
    arquivo = arq_projeto(pid)
    with TRAVA_PROJETOS:
        if not arquivo or not arquivo.exists():
            return 404, {"erro": idioma.t("Projeto não encontrado.")}
        p = ler_json(arquivo, {})
        if "nome" in pedido:
            nome = str(pedido["nome"]).strip()
            if not nome:
                return 400, {"erro": idioma.t("Dê um nome ao projeto.")}
            p["nome"] = nome
        if "nuvens" in pedido:
            nuvens = nuvens_validas(pedido["nuvens"])
            if nuvens is None:
                return 400, {"erro": idioma.t("Alguma das nuvens escolhidas já não existe.")}
            p["nuvens"] = nuvens
            definir_origens(pid, nuvens)
        if isinstance(pedido.get("camadas"), dict):
            p["camadas"] = pedido["camadas"]
        if "saidas" in pedido:
            caminho = str(pedido.get("saidas") or "").strip()
            if caminho and not Path(caminho).is_dir():
                return 400, {"erro": idioma.t("A pasta escolhida para as saídas não existe.")}
            projeto_dados.definir_saidas_locais(pid, caminho or None)
            if not caminho:
                p["saidas"] = "saidas"          # dentro do projeto, em qualquer computador
        if "epsg" in pedido:                 # sistema de coordenadas (KML, SIGEF, satélite, voos); vazio = não indicado
            if pedido["epsg"] in (None, "", 0):
                p.pop("epsg", None)
            else:
                epsg, nome_epsg = epsg_projeto_valido(pedido["epsg"])
                if epsg is None:
                    return 400, {"erro": nome_epsg}
                p["epsg"] = epsg
        p["atualizado_em"] = agora()
        gravar_json(arquivo, p)
    return 200, {"ok": True}


def apagar_projeto(pid):
    arquivo = arq_projeto(pid)
    if not arquivo or not arquivo.exists():
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    with TRAVA_PROJETOS:
        destino = projeto_dados.apagar(pid)   # vai para projetos\_apagados (não se perde nada)
    return 200, {"ok": True, "guardado_em": str(destino) if destino else None}


def ler_projeto(pid):
    arquivo = arq_projeto(pid)
    if not arquivo or not arquivo.exists():
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    p = ler_json(arquivo, {})
    p["id"] = pid
    p["faltam"] = [n for n in p.get("nuvens", []) if not (DADOS / n).is_file()]
    p["pasta"] = str(arquivo.parent)
    p["externo"] = pid in projeto_dados.externos()
    p["saidas_pasta"] = str(projeto_dados.pasta_saidas(pid) or "")
    p["nuvens_onde"] = {n: projeto_dados.onde_esta(pid, n) for n in p.get("nuvens", [])}
    return 200, p


def levar_nuvens(pid):
    """Move para <pasta do projeto>\\nuvens as nuvens do projeto que estão noutro sítio."""
    codigo, p = ler_projeto(pid)
    if codigo != 200:
        return codigo, p
    if trabalho_ativo():
        return 409, {"erro": idioma.t("Há um processamento em curso. Espere terminar antes de mover nuvens.")}
    movidas, erros = [], []
    for n in p.get("nuvens", []):
        if p["nuvens_onde"].get(n) not in ("dados", "outro"):
            continue
        cod, r = projeto_dados.levar_nuvem(pid, n)
        if cod == 200 and not r.get("ja"):
            movidas.append(n)
        elif cod != 200:
            erros.append(f"{n}: {r.get('erro')}")
    if erros and not movidas:
        return 500, {"erro": idioma.t(" ").join(erros)}
    return 200, {"ok": True, "movidas": movidas, "erros": erros}


def escolher_pasta(pedido):
    """Janela do Windows para escolher uma pasta (projeto, saídas, projetos na drive)."""
    if not TRAVA_DIALOGO.acquire(blocking=False):
        return {"erro": idioma.t("A janela de escolha já está aberta (veja a barra de tarefas).")}
    try:
        import tkinter as tk
        from tkinter import filedialog

        raiz = tk.Tk()
        raiz.withdraw()
        raiz.attributes("-topmost", True)
        inicial = str(pedido.get("inicial") or "")
        caminho = filedialog.askdirectory(parent=raiz, title=str(pedido.get("titulo") or "Escolher pasta"),
                                          initialdir=inicial if inicial and Path(inicial).is_dir() else str(Path.home()))
        raiz.destroy()
    finally:
        TRAVA_DIALOGO.release()
    return {"pasta": str(Path(caminho))} if caminho else {"cancelado": True}


def gravar_pontos(pid, pedido):
    arquivo = arq_projeto(pid)
    if not arquivo or not arquivo.exists():
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    if not isinstance(pedido.get("pontos"), list):
        return 400, {"erro": idioma.t("Lista de pontos inválida.")}
    with TRAVA_PROJETOS:
        pedido["pontos"] = juntar_importados(projeto_dados.ler_pontos(pid)["pontos"], pedido["pontos"])
        projeto_dados.gravar_pontos(pid, pedido)   # faz a cópia .bak
        p = ler_json(arquivo, {})
        p["atualizado_em"] = agora()
        gravar_json(arquivo, p)
    return 200, {"ok": True}


def juntar_importados(no_disco, enviados):
    """Os pontos importados (fonte "csv:...") pertencem à página do projeto: quem grava a partir
    do visualizador não os pode apagar nem alterar, mesmo que mande uma lista antiga ou errada.
    Ficam sempre como estão no disco; os importados entretanto removidos não voltam, e os
    importados entretanto acrescentados (noutra janela) não se perdem."""
    def chave(p):
        return (str(p.get("fonte") or ""), str(p.get("num")))
    importados = {chave(p): p for p in no_disco if isinstance(p, dict) and p.get("fonte")}
    vistos, juntos = set(), []
    for p in enviados:
        if not isinstance(p, dict):
            continue
        if not p.get("fonte"):
            juntos.append(p)                      # pickado: manda o visualizador
            continue
        k = chave(p)
        if k in importados and k not in vistos:  # importado: fica a versão do disco, no mesmo sítio
            juntos.append(importados[k])
            vistos.add(k)
    juntos += [p for k, p in importados.items() if k not in vistos]
    return juntos


def copia_de_seguranca(arquivo):
    """Antes de regravar os pontos, a versão anterior fica em <arquivo>.bak."""
    try:
        if arquivo.is_file() and arquivo.stat().st_size > 0:
            shutil.copy2(arquivo, arquivo.with_name(arquivo.name + ".bak"))
    except OSError:
        pass


# ---------- Pontos pickados numa nuvem avulsa (fora de projeto) ----------
def arq_pontos_nuvem(nuvem):
    nuvem = Path(str(nuvem or "")).name
    if not nuvem.endswith(".copc.laz") or not (DADOS / nuvem).is_file():
        return None
    return DADOS / (nuvem[: -len(".copc.laz")] + ".pontos.json")


def ler_pontos_nuvem(nuvem):
    arquivo = arq_pontos_nuvem(nuvem)
    if not arquivo:
        return 404, {"erro": idioma.t("Nuvem não encontrada.")}
    if not arquivo.is_file():
        return 404, {"erro": idioma.t("Ainda não há pontos guardados.")}
    return 200, ler_json(arquivo, {"pontos": []})


def gravar_pontos_nuvem(nuvem, pedido):
    arquivo = arq_pontos_nuvem(nuvem)
    if not arquivo:
        return 404, {"erro": idioma.t("Nuvem não encontrada.")}
    if not isinstance(pedido.get("pontos"), list):
        return 400, {"erro": idioma.t("Lista de pontos inválida.")}
    with TRAVA_PROJETOS:
        copia_de_seguranca(arquivo)
        gravar_json(arquivo, {"proximoNumero": pedido.get("proximoNumero"), "pontos": pedido["pontos"],
                              "arquivo": pedido["arquivo"] if isinstance(pedido.get("arquivo"), list) else [],
                     "origens": pedido["origens"] if isinstance(pedido.get("origens"), dict) else {},
                              "gravado_em": agora()})
    return 200, {"ok": True}


# ---------- Correções manuais da classificação ----------
def arq_correcoes(nuvem):
    nuvem = Path(str(nuvem)).name
    if not nuvem.endswith(".copc.laz") or not (DADOS / nuvem).is_file():
        return None
    return DADOS / (nuvem[: -len(".copc.laz")] + ".correcoes.json")


def ler_correcoes(nuvem):
    arquivo = arq_correcoes(nuvem)
    if not arquivo:
        return 404, {"erro": idioma.t("Nuvem não encontrada.")}
    return 200, ler_json(arquivo, {"correcoes": []})


def gravar_correcoes(pedido):
    arquivo = arq_correcoes(pedido.get("nuvem", ""))
    if not arquivo:
        return 404, {"erro": idioma.t("Nuvem não encontrada.")}
    lista = pedido.get("correcoes")
    if not isinstance(lista, list):
        return 400, {"erro": idioma.t("Lista de correções inválida.")}
    limpas = []
    for c in lista:
        try:
            poligono = [[float(p[0]), float(p[1]), float(p[2]) if len(p) > 2 else 0.0]
                        for p in c["poligono"]]
        except (KeyError, TypeError, ValueError, IndexError):
            return 400, {"erro": idioma.t("Polígono inválido.")}
        if len(poligono) < 3 or c.get("acao") not in ("solo", "nao_solo"):
            return 400, {"erro": idioma.t("Cada correção precisa de 3 vértices e de uma ação.")}
        item = {"id": str(c.get("id", ""))[:40], "acao": c["acao"], "poligono": poligono,
                "criada_em": c.get("criada_em") or agora()}
        if c["acao"] == "solo":
            altura = numero(c, "altura", 0.02, 5)
            item["altura"] = altura if altura is not None else 0.3
        limpas.append(item)
    with TRAVA_PROJETOS:
        gravar_json(arquivo, {"correcoes": limpas, "gravado_em": agora()})
    return 200, {"ok": True, "total": len(limpas)}


def iniciar_aplicar_correcoes(pedido):
    nuvens = [Path(str(n)).name for n in (pedido.get("nuvens") or [])]
    validas = [n for n in nuvens if arq_correcoes(n) and arq_correcoes(n).exists()]
    if not validas:
        return 400, {"erro": idioma.t("Nenhuma das nuvens tem correções guardadas.")}
    comando = [PYTHON, "-u", str(PASTA_APP / "aplicar_correcoes.py"),
               *[str(DADOS / n) for n in validas]]
    nome = validas[0][: -len(".copc.laz")] + (f" e mais {len(validas) - 1}" if len(validas) > 1 else "")
    dados = {"acao": "correcoes", "nome": nome, "nuvens": validas}
    temporarios = [DADOS / (n[: -len(".copc.laz")] + ".a_processar.copc.laz") for n in validas]
    return iniciar_trabalho(dados, comando, lambda codigo: codigo == 0, temporarios)


# ---------- Afinar a classificação de solo (afinar.py) ----------
def info_afinamento(nuvem):
    nuvem = Path(str(nuvem or "")).name
    if not nuvem.endswith(".copc.laz") or not (DADOS / nuvem).is_file():
        return 404, {"erro": idioma.t("Nuvem não encontrada.")}
    base = nuvem[: -len(".copc.laz")]
    ficha = ler_json(DADOS / f"{base}.afinamento.json", None)
    return 200, {"ficha": ficha, "tem_original": ((DADOS / nuvem).parent / "originais" / nuvem).is_file()}


def iniciar_afinar(pedido):
    nuvem = Path(str(pedido.get("nuvem", ""))).name
    if not nuvem.endswith(".copc.laz") or not (DADOS / nuvem).is_file():
        return 400, {"erro": idioma.t("Nuvem não encontrada.")}
    base = nuvem[: -len(".copc.laz")]
    comando = [PYTHON, "-u", str(PASTA_APP / "afinar.py"), str(DADOS / nuvem)]
    if pedido.get("repor"):
        if not ((DADOS / nuvem).parent / "originais" / nuvem).is_file():
            return 400, {"erro": idioma.t("Esta nuvem nunca foi afinada.")}
        comando.append("--repor")
    else:
        limiar = numero(pedido, "limiar_cm", 3, 100)
        recuperar = numero(pedido, "recuperar_cm", 0, 20)
        verde = numero(pedido, "verde", 0.01, 1)
        if limiar is None:
            return 400, {"erro": idioma.t("A altura acima do terreno deve estar entre 3 e 100 cm.")}
        if recuperar is None:
            return 400, {"erro": idioma.t("A distância para recuperar deve estar entre 0 e 20 cm.")}
        if verde is None:
            return 400, {"erro": idioma.t("A sensibilidade ao verde deve estar entre 0,01 e 1.")}
        comando += ["--limiar", str(limiar / 100), "--recuperar", str(recuperar / 100), "--verde", str(verde)]
        if not pedido.get("usar_cor", True):
            comando.append("--sem-cor")
    dados = {"acao": "afinar", "nome": base, "nuvem": nuvem, "repor": bool(pedido.get("repor"))}
    return iniciar_trabalho(dados, comando, lambda codigo: codigo == 0,
                            [DADOS / f"{base}.a_processar.copc.laz"])


# ---------- Fatias da nuvem (janela de perfil e corte) ----------
def extrair_fatia(pedido):
    """Pontos de várias nuvens dentro de um polígono, em binário compacto (base64)."""
    import base64

    import numpy as np
    import pdal

    import correcoes

    nuvens = [Path(str(n)).name for n in pedido.get("nuvens") or []]
    nuvens = [n for n in nuvens if n.endswith(".copc.laz") and (DADOS / n).is_file()]
    if not nuvens:
        return 400, {"erro": idioma.t("Nenhuma camada ligada.")}
    eixo = None
    if pedido.get("eixo"):                   # perfil por polilinha: a faixa à volta do eixo (eixo_nuvem.py)
        import eixo_nuvem
        try:
            eixo = eixo_nuvem.limpar(pedido["eixo"])
        except (TypeError, ValueError, IndexError):
            return 400, {"erro": idioma.t("Polígono inválido.")}
        largura = min(max(float(numero(pedido, "largura", 0.05, 20) or 0.5), 0.05), 20)
        pedido = {**pedido, "poligono": eixo + eixo[:1]}
    try:
        poligono = [(float(p[0]), float(p[1])) for p in pedido["poligono"]]
    except (KeyError, TypeError, ValueError, IndexError):
        return 400, {"erro": idioma.t("Polígono inválido.")}
    if len(poligono) < 3:
        return 400, {"erro": idioma.t("Polígono inválido.")}
    maximo = int(min(max(numero(pedido, "max_pontos", 1000, 2_000_000) or 400_000, 1000), 2_000_000))
    wkt = "POLYGON((" + ", ".join(f"{x:.3f} {y:.3f}" for x, y in poligono + [poligono[0]]) + "))"
    if eixo:
        wkt = eixo_nuvem.wkt(eixo, largura)

    xs, ys, zs, cls, cores, camadas = [], [], [], [], [], []
    for i, nome in enumerate(nuvens):
        p = pdal.Pipeline(json.dumps({"pipeline": [
            {"type": "readers.copc", "filename": str(DADOS / nome), "polygon": wkt}]}))
        if p.execute() == 0:
            continue
        a = p.arrays[0]
        classe = a["Classification"].astype(np.int16)
        lista = correcoes.ler_correcoes(DADOS / nome)
        if lista:  # mostrar já com as correções manuais
            correcoes.aplicar(a["X"], a["Y"], a["Z"], classe, lista)
        xs.append(a["X"]); ys.append(a["Y"]); zs.append(a["Z"]); cls.append(classe)
        nomes = a.dtype.names
        if "Red" in nomes:
            rgb = np.column_stack([a["Red"], a["Green"], a["Blue"]]).astype(np.uint32)
            if rgb.max() > 255:
                rgb >>= 8
            cores.append(rgb.astype(np.uint8))
        else:
            cores.append(np.full((len(a), 3), 160, dtype=np.uint8))
        camadas.append(np.full(len(a), i, dtype=np.uint8))

    if not xs:
        return 200, {"total": 0, "enviados": 0, "nuvens": nuvens}
    x, y, z = np.concatenate(xs), np.concatenate(ys), np.concatenate(zs)
    classe, rgb, camada = np.concatenate(cls), np.concatenate(cores), np.concatenate(camadas)
    if eixo:                                 # fora o que passa das pontas do eixo
        dentro = eixo_nuvem.projetar(eixo, x, y)[2]
        x, y, z, classe, rgb, camada = (v[dentro] for v in (x, y, z, classe, rgb, camada))
        if not len(x):
            return 200, {"total": 0, "enviados": 0, "nuvens": nuvens}
    total = len(x)
    if total > maximo:  # amostra aleatória, para a janela continuar leve
        idx = np.sort(np.random.default_rng(0).choice(total, maximo, replace=False))
        x, y, z, classe, rgb, camada = x[idx], y[idx], z[idx], classe[idx], rgb[idx], camada[idx]

    origem = [float(x.min()), float(y.min()), float(z.min())]
    xyz = np.column_stack([x - origem[0], y - origem[1], z - origem[2]]).astype("<f4")
    b64 = lambda arr: base64.b64encode(np.ascontiguousarray(arr).tobytes()).decode("ascii")
    return 200, {
        "total": total,
        "enviados": int(len(x)),
        "nuvens": nuvens,
        "origem": origem,
        "xyz": b64(xyz),
        "rgb": b64(rgb.astype(np.uint8)),
        "classe": b64(np.clip(classe, 0, 255).astype(np.uint8)),
        "camada": b64(camada),
    }


# ---------- Servidor HTTP ----------
class Manipulador(RangeRequestHandler):
    # No Windows o tipo dos .js às vezes vem errado do registo; fixamos aqui.
    extensions_map = {
        **RangeRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".wasm": "application/wasm",
        ".json": "application/json",
    }

    def do_GET(self):
        caminho = urlparse(self.path).path
        if caminho == "/":
            self.send_response(302)
            self.send_header("Location", "/app/inicio.html")
            self.end_headers()
            return
        if caminho == "/app/codigos.js":
            # os atalhos do picker vêm da biblioteca de códigos
            try:
                import biblioteca

                lib, _ = biblioteca.ler()
                corpo = biblioteca.gerar_codigos_js(lib).encode("utf-8")
            except Exception:
                corpo = None
            if corpo:
                self.send_response(200)
                self.send_header("Content-Type", "text/javascript; charset=utf-8")
                self.send_header("Content-Length", str(len(corpo)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(corpo)
                return
        if caminho == "/api/info":
            return self.responder_json({"nome": NOME_PROGRAMA, "versao": VERSAO,
                                        "pasta": str(RAIZ), "dados": str(DADOS_LOCAL), "projetos": str(PROJETOS),
                                        "sobre_visto": bool(ler_json(ARQ_CONFIG, {}).get("sobre_visto"))})
        if caminho == "/api/nuvens":
            return self.responder_json(listar_nuvens())
        if caminho == "/api/recentes":
            return self.responder_json(recentes_existentes())
        if caminho == "/api/processamento":
            return self.responder_json(trabalho_estado())
        if caminho == "/api/fila":                     # fila de processamento (fila.py)
            import fila

            codigo, resposta = fila.tratar_get(caminho)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/projetos":
            return self.responder_json(listar_projetos())
        partes = caminho.strip("/").split("/")
        if len(partes) == 3 and partes[:2] == ["api", "projetos"]:
            codigo, resposta = ler_projeto(partes[2])
            return self.responder_json(resposta, codigo)
        if len(partes) == 4 and partes[:2] == ["api", "projetos"] and partes[3] == "copias":   # cópias de segurança
            raiz = projeto_dados.pasta(partes[2]) if projeto_dados.existe(partes[2]) else None
            if not raiz:
                return self.responder_json({"erro": idioma.t("Projeto não encontrado.")}, 404)
            import copias
            return self.responder_json({"copias": copias.listar(raiz), "intervalo_min": copias.INTERVALO // 60,
                                        "recentes": copias.RECENTES, "dias": copias.DIAS})
        if len(partes) == 4 and partes[:2] == ["api", "projetos"] and partes[3] == "pontos":
            if not arq_projeto(partes[2]):
                return self.responder_json({"erro": idioma.t("Projeto inválido.")}, 400)
            if not projeto_dados.existe(partes[2]) or not projeto_dados.arq(partes[2], "pontos").is_file():
                return self.responder_json({}, 200)   # sem pontos no servidor (o picker pode usar a cópia do navegador)
            return self.responder_json(projeto_dados.ler_pontos(partes[2]))   # já normalizados
        if len(partes) >= 4 and partes[:2] == ["api", "projetos"] and partes[3] == "grupos":
            pid = partes[2]
            if partes[4:] == []:
                codigo, resposta = projeto_dados.grupos_api(pid)
            elif partes[4:] == ["membros"]:
                codigo, resposta = projeto_dados.membros_grupos(pid)
            elif len(partes) == 6 and partes[5] == "csv":
                q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
                codigo, resposta = projeto_dados.csv_grupo(pid, partes[4], q.get("formato", "PENZD"))
            else:
                codigo, resposta = 404, {"erro": idioma.t("Pedido desconhecido.")}
            return self.responder_json(resposta, codigo)
        if len(partes) == 4 and partes[:2] == ["api", "projetos"] and partes[3] == "arrumar":
            import arrumar

            if not ID_VALIDO.match(partes[2]) or not projeto_dados.existe(partes[2]):
                return self.responder_json({"erro": idioma.t("Projeto não encontrado.")}, 404)
            q = parse_qs(urlparse(self.path).query)
            if q.get("plano"):
                return self.responder_json(arrumar.plano(partes[2]))
            return self.responder_json(arrumar.estado(partes[2]))
        if len(partes) == 5 and partes[:2] == ["api", "projetos"] and partes[3:] == ["pontos", "resumo"]:
            if not projeto_dados.existe(partes[2]):
                return self.responder_json({"erro": idioma.t("Projeto não encontrado.")}, 404)
            return self.responder_json(projeto_dados.resumo_pontos(partes[2]))
        if caminho == "/api/correcoes":
            nuvem = parse_qs(urlparse(self.path).query).get("nuvem", [""])[0]
            codigo, resposta = ler_correcoes(nuvem)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/pontos":
            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            codigo, resposta = ler_pontos_nuvem(q.get("nuvem"))
            return self.responder_json(resposta, codigo)
        if caminho == "/api/afinar":
            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            codigo, resposta = info_afinamento(q.get("nuvem"))
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/plano/"):         # planeamento de voo (voo_plano.py)
            import voo_plano

            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            codigo, corpo = voo_plano.tratar_get(caminho, q)
            return self.responder_json(corpo, codigo)
        if caminho.startswith("/api/trajetoria/"):    # correção da trajetória SLAM (trajetoria.py)
            import trajetoria

            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            codigo, corpo = trajetoria.tratar_get(caminho, q)
            return self.responder_json(corpo, codigo)
        if caminho.startswith("/api/registo/"):       # registo e georreferenciação (registo.py)
            import registo

            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            codigo, corpo = registo.tratar_get(caminho, q)
            return self.responder_json(corpo, codigo)
        if caminho == "/api/perfil":                 # profissional e empresa, para os relatórios (perfil.py)
            import perfil

            codigo, corpo = perfil.tratar_get(caminho, {})
            return self.responder_json(corpo, codigo)
        if caminho in ("/api/idioma", "/api/idioma.js"):    # idioma escolhido e dicionário (idioma.py; importado no topo)
            codigo, corpo, tipo = idioma.tratar_get(caminho)
            return self.responder_json(corpo, codigo) if tipo == "json" else self.responder_bytes(corpo, codigo, tipo)
        if caminho == "/api/modulos":                # módulos à escolha: que separadores aparecem (modulos.py)
            import modulos

            codigo, corpo = modulos.tratar_get(caminho, {})
            return self.responder_json(corpo, codigo)
        if caminho.startswith("/api/layout/"):        # página Layout (layout.py)
            import layout

            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            codigo, corpo = layout.tratar_get(caminho, q)
            return self.responder_json(corpo, codigo)
        if caminho.startswith("/api/sigef/"):         # separador SIGEF (sigef.py)
            import sigef

            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            codigo, corpo = sigef.tratar_get(caminho, q)
            return self.responder_json(corpo, codigo)
        if caminho.startswith("/api/voos/"):          # separador Voos (voos.py)
            import voos

            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            codigo, corpo = voos.tratar_get(caminho, q)
            return self.responder_json(corpo, codigo)
        if caminho.startswith("/api/gnss/"):          # separador GNSS (gnss.py)
            import gnss

            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            codigo, corpo = gnss.tratar_get(caminho, q)
            return self.responder_json(corpo, codigo)
        if caminho.startswith("/api/ia/"):            # ligação às IAs (ia.py, vertice_mcp.py)
            import ia

            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            codigo, corpo = ia.tratar_get(caminho, q)
            return self.responder_json(corpo, codigo)
        if caminho.startswith("/api/redes/"):         # separador Redes (redes.py)
            import redes

            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            codigo, corpo = redes.tratar_get(caminho, q)
            return self.responder_json(corpo, codigo)
        if caminho.startswith("/api/foto/"):          # separador Fotogrametria (fotogrametria.py)
            import fotogrametria

            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            codigo, corpo, tipo = fotogrametria.tratar_get(caminho, q)
            if tipo == "json":
                return self.responder_json(corpo, codigo)
            return self.responder_bytes(corpo, codigo, tipo)
        if caminho.startswith("/api/topo/"):
            import topo_api

            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            if caminho == "/api/topo/orto/mosaico":
                codigo, dados = topo_api.mosaico_ortofoto(q)
                return self.responder_bytes(dados, codigo, "image/jpeg")
            if caminho == "/api/topo/orto/imagem":
                codigo, dados = topo_api.imagem_ortofoto(q)
                return self.responder_bytes(dados, codigo, "image/png")
            if caminho == "/api/topo/ref/imagem":   # referências do Gabinete (referencias.py)
                codigo, dados = __import__("referencias").imagem(q)
                return self.responder_bytes(dados, codigo, "image/png")
            rotas = {
                "/api/topo/orto": lambda: topo_api.info_ortofoto(q),
                "/api/topo/superficies": topo_api.listar_superficies,
                "/api/topo/info": lambda: topo_api.info(q),
                "/api/topo/regras": topo_api.ler_regras,
                "/api/topo/biblioteca": topo_api.ler_biblioteca,
                "/api/topo/blocos": topo_api.ler_blocos,
                "/api/topo/superficie": lambda: topo_api.ler_superficie(q),
                "/api/topo/sups": lambda: topo_api.sups_listar(q),
                "/api/topo/sup-dados": lambda: topo_api.sups_dados(q),
                "/api/topo/keypoints": lambda: topo_api.listar_keypoints(q),
                "/api/topo/tin": lambda: topo_api.ler_tin(q.get("arquivo", "")),
            }
            if caminho in rotas:
                codigo, resposta = rotas[caminho]()
                return self.responder_json(resposta, codigo)
            return self.responder_json({"erro": idioma.t("Pedido desconhecido.")}, 404)
        if caminho == "/api/superficies":
            q = parse_qs(urlparse(self.path).query)
            return self.responder_json(listar_superficies(
                {"nuvem": q.get("nuvem", [""])[0], "projeto": q.get("projeto", [""])[0]}))
        return super().do_GET()

    def do_POST(self):
        # Só aceita pedidos vindos das nossas próprias páginas
        origem = self.headers.get("Origin")
        if origem and origem not in ORIGENS_ACEITES:
            self.send_error(403)
            return
        try:
            tamanho = int(self.headers.get("Content-Length", 0))
            pedido = json.loads(self.rfile.read(tamanho) or b"{}")
        except ValueError:
            self.send_error(400)
            return

        caminho = urlparse(self.path).path
        if caminho == "/api/sobre/visto":              # a janela "Sobre" abre sozinha só na primeira vez (sobre.js)
            config = ler_json(ARQ_CONFIG, {})
            config["sobre_visto"] = True
            gravar_json(ARQ_CONFIG, config)
            return self.responder_json({"ok": True})
        if caminho == "/api/recentes":
            registrar_recente(pedido.get("nuvem", ""))
            return self.responder_json({"ok": True})
        if caminho == "/api/escolher-arquivo":
            return self.responder_json(escolher_arquivo())
        if caminho == "/api/processar":
            codigo, resposta = iniciar_processamento(pedido)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/afinar":
            codigo, resposta = iniciar_afinar(pedido)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/pontos":
            q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            codigo, resposta = gravar_pontos_nuvem(q.get("nuvem"), pedido)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/fatia/horizontal":
            import horizontal

            codigo, resposta = horizontal.fatia(DADOS, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/planta/"):              # planta para o CAD a partir do corte (planta_nuvem.py)
            codigo, resposta = __import__("planta_nuvem").tratar(DADOS, caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/pilhas/"):              # pilhas de madeira: secções, volumes e saídas (pilhas.py)
            codigo, resposta = __import__("pilhas").tratar(DADOS, caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/ortonuvem/"):           # ortofoto tirada da nuvem, com realce e linhas (orto_nuvem.py)
            codigo, resposta = __import__("orto_nuvem").tratar(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/ortocad/"):             # ortofoto para o CAD (orto_cad.py)
            codigo, resposta = __import__("orto_cad").tratar(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/fatia/cota-chao":
            import horizontal

            codigo, resposta = horizontal.cota_chao(DADOS, pedido)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/afinar/zona":
            import afinar_zona

            codigo, resposta = afinar_zona.zona(DADOS, pedido)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/keypoints":
            codigo, resposta = iniciar_keypoints(pedido)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/abrir-pasta":
            return self.responder_json(abrir_pasta_saidas(pedido))
        if caminho == "/api/fatia":
            try:
                codigo, resposta = extrair_fatia(pedido)
            except Exception as e:  # erro do PDAL: mostrar na janela em vez de cair
                codigo, resposta = 500, {"erro": idioma.t("Falha ao ler a nuvem: {erro}", erro=e)}
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/plano/"):
            import voo_plano

            codigo, resposta = voo_plano.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/trajetoria/"):
            import trajetoria

            codigo, resposta = trajetoria.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/registo/"):
            import registo

            codigo, resposta = registo.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/fila/"):
            import fila

            codigo, resposta = fila.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/perfil":
            import perfil

            codigo, resposta = perfil.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/idioma":                 # escolher o idioma (idioma.py; importado no topo)
            codigo, resposta = idioma.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/modulos":
            import modulos

            codigo, resposta = modulos.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/projeto/transladar"):     # deslocar pontos e desenho (transladar.py)
            import transladar

            codigo, resposta = transladar.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/layout/"):
            import layout

            codigo, resposta = layout.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/sigef/"):
            import sigef

            codigo, resposta = sigef.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/voos/"):
            import voos

            codigo, resposta = voos.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/gnss/"):
            import gnss

            codigo, resposta = gnss.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/ia/"):
            import ia

            codigo, resposta = ia.tratar_post(caminho, pedido, self.headers.get("X-Vertice-Chave"))
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/redes/"):
            import redes

            codigo, resposta = redes.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/foto/"):
            import fotogrametria

            codigo, resposta = fotogrametria.tratar_post(caminho, pedido)
            return self.responder_json(resposta, codigo)
        if caminho.startswith("/api/topo/"):
            import topo_api

            rotas = {
                "/api/topo/regras": lambda: topo_api.gravar_regras(pedido),
                "/api/topo/regras/repor": topo_api.repor_regras,
                "/api/topo/biblioteca": lambda: topo_api.gravar_biblioteca(pedido),
                "/api/topo/biblioteca/repor": topo_api.repor_biblioteca,
                "/api/topo/sups": lambda: projeto_dados.gravar_meta_sups(str(pedido.get("projeto") or ""), pedido),
                "/api/topo/sups/nova": lambda: projeto_dados.nova_sup(str(pedido.get("projeto") or ""), pedido.get("nome"), pedido.get("copiar")),
                "/api/topo/sups/apagar": lambda: projeto_dados.apagar_sup(str(pedido.get("projeto") or ""), str(pedido.get("sup") or "")),
                "/api/topo/landxml-exportar": lambda: topo_api.landxml_exportar(pedido),
                "/api/topo/landxml-importar": lambda: topo_api.landxml_importar(pedido),
                "/api/topo/dxf-ler": lambda: __import__("dxf_importar").ler(pedido),   # CAD: importar linhas de um DXF
                "/api/topo/comparar": lambda: topo_api.comparar_pontos(pedido),
                "/api/topo/superficie": lambda: topo_api.gravar_superficie(pedido),
                "/api/topo/exportar": lambda: topo_api.exportar(pedido),
                "/api/topo/perfil-dxf": lambda: topo_api.exportar_perfil(pedido),
                "/api/topo/rotunda-dxf": lambda: topo_api.exportar_rotunda(pedido),
                "/api/topo/geometria-dxf": lambda: topo_api.exportar_geometria(pedido),
                "/api/topo/blocos": lambda: topo_api.gravar_blocos(pedido),
                "/api/topo/blocos/repor": topo_api.repor_blocos,
                "/api/topo/eixo-dxf": lambda: __import__("estrada_dxf").ler_eixos(str(pedido.get("texto") or "")),
                "/api/topo/orto/escolher": lambda: topo_api.escolher_ortofoto(pedido),
                "/api/topo/blocos/importar": lambda: topo_api.importar_blocos(pedido),
                "/api/topo/orto/remover": lambda: topo_api.remover_ortofoto(pedido),
                "/api/topo/ref/escolher": lambda: __import__("referencias").escolher(pedido),
                "/api/topo/ref/ler": lambda: __import__("referencias").ler(pedido),
                "/api/topo/ref/recorte": lambda: __import__("referencias").recorte(pedido),
            }
            if caminho in rotas:
                codigo, resposta = rotas[caminho]()
                return self.responder_json(resposta, codigo)
            return self.responder_json({"erro": idioma.t("Pedido desconhecido.")}, 404)
        if caminho == "/api/correcoes":
            codigo, resposta = gravar_correcoes(pedido)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/correcoes/aplicar":
            codigo, resposta = iniciar_aplicar_correcoes(pedido)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/projetos":
            codigo, resposta = criar_projeto(pedido)
            return self.responder_json(resposta, codigo)
        if caminho == "/api/escolher-pasta":
            return self.responder_json(escolher_pasta(pedido))
        if caminho == "/api/projetos/procurar":
            pasta = Path(str(pedido.get("pasta") or ""))
            if not str(pedido.get("pasta") or "").strip() or not pasta.is_dir():
                return self.responder_json({"erro": idioma.t("Essa pasta não existe.")}, 400)
            return self.responder_json({"projetos": projeto_dados.descobrir(pasta)})
        if caminho == "/api/projetos/importar":
            pastas = pedido.get("pastas")
            if not isinstance(pastas, list) or not pastas:
                return self.responder_json({"erro": idioma.t("Escolha pelo menos um projeto.")}, 400)
            with TRAVA_PROJETOS:
                resposta = projeto_dados.importar([str(x) for x in pastas])
            if not resposta["importados"]:
                motivos = "; ".join(f"{i['pasta']}: {i['motivo']}" for i in resposta["ignorados"])
                return self.responder_json({"erro": idioma.t("Nenhum projeto aberto.") + " " + motivos, **resposta}, 400)
            return self.responder_json(resposta)
        partes = caminho.strip("/").split("/")
        if len(partes) >= 3 and partes[:2] == ["api", "projetos"]:
            pid = partes[2]
            if len(partes) == 3:
                codigo, resposta = atualizar_projeto(pid, pedido)
            elif partes[3:] == ["apagar"]:
                codigo, resposta = apagar_projeto(pid)
            elif partes[3:] == ["desligar"]:
                with TRAVA_PROJETOS:
                    feito = projeto_dados.desligar(pid)
                codigo, resposta = (200, {"ok": True}) if feito else \
                    (400, {"erro": idioma.t("Só se tiram da lista os projetos abertos de outra pasta.")})
            elif partes[3:] == ["arrumar"]:
                import arrumar

                tipos = pedido.get("tipos") if isinstance(pedido.get("tipos"), list) else None
                codigo, resposta = arrumar.iniciar(pid, tipos)
            elif partes[3:] == ["levar-nuvens"]:
                with TRAVA_PROJETOS:
                    codigo, resposta = levar_nuvens(pid)
            elif partes[3:] == ["pontos"]:
                codigo, resposta = gravar_pontos(pid, pedido)
            elif partes[3:] == ["importar-csv"]:
                with TRAVA_PROJETOS:
                    codigo, resposta = projeto_dados.importar_csv(pid, pedido)
            elif partes[3:] in (["copias", "fazer"], ["copias", "repor"]):   # cópias de segurança (copias.py)
                import copias
                raiz = projeto_dados.pasta(pid) if projeto_dados.existe(pid) else None
                if not raiz:
                    codigo, resposta = 404, {"erro": idioma.t("Projeto não encontrado.")}
                else:
                    with TRAVA_PROJETOS:
                        try:
                            codigo, resposta = 200, (copias.fazer(raiz, "manual") if partes[4] == "fazer" else copias.repor(raiz, pedido.get("nome")))
                        except ValueError as e:
                            codigo, resposta = 400, {"erro": str(e)}
            elif partes[3:] == ["pontos", "adicionar"]:
                with TRAVA_PROJETOS:
                    codigo, resposta = projeto_dados.adicionar_pontos(pid, pedido.get("pontos"))
            elif partes[3:] == ["pontos", "editar"]:
                with TRAVA_PROJETOS:
                    codigo, resposta = projeto_dados.editar_ponto(pid, pedido.get("num"), pedido)
            elif partes[3:] == ["pontos", "apagar"]:
                with TRAVA_PROJETOS:
                    codigo, resposta = projeto_dados.apagar_pontos(pid, pedido.get("nums"))
            elif partes[3:] == ["pontos", "repor"]:
                with TRAVA_PROJETOS:
                    codigo, resposta = projeto_dados.repor_pontos_apagados(pid, pedido.get("pontos"))
            elif partes[3:] == ["pontos", "remover-fonte"]:
                with TRAVA_PROJETOS:
                    codigo, resposta = projeto_dados.remover_fonte(pid, pedido.get("fonte", ""))
            elif partes[3:] == ["pontos", "origem-fonte"]:
                with TRAVA_PROJETOS:
                    codigo, resposta = projeto_dados.mudar_origem_fonte(pid, pedido.get("fonte", ""), pedido.get("origem", ""))
            elif partes[3:] == ["grupos"]:
                with TRAVA_PROJETOS:
                    codigo, resposta = projeto_dados.gravar_grupos(pid, pedido.get("grupos"))
            elif partes[3:] == ["kml"]:
                import kml
                codigo, resposta = kml.exportar_projeto(pid, pedido)
            elif partes[3:] == ["pontos", "verificar"]:
                codigo, resposta = projeto_dados.verificar_pontos(pid, pedido)
            elif partes[3:] == ["grupos", "previa"]:
                codigo, resposta = projeto_dados.previa_grupo(pid, pedido.get("grupo") or {}, pedido.get("grupos") or [])
            elif len(partes) == 6 and partes[3] == "grupos" and partes[5] == "origem":
                with TRAVA_PROJETOS:
                    codigo, resposta = projeto_dados.origem_grupo(pid, partes[4], pedido.get("origem", ""))
            elif partes[3:] == ["abrir-pasta"]:
                pasta = projeto_dados.pasta(pid)
                if pasta and pasta.is_dir() and os.name == "nt":
                    os.startfile(pasta)
                codigo, resposta = (200, {"ok": True, "pasta": str(pasta)}) if pasta and pasta.is_dir() \
                    else (404, {"erro": idioma.t("Projeto não encontrado.")})
            else:
                codigo, resposta = 404, {"erro": idioma.t("Pedido desconhecido.")}
            return self.responder_json(resposta, codigo)
        if caminho == "/api/processamento/cancelar":
            return self.responder_json(cancelar_processamento())
        if caminho == "/api/processamento/limpar":
            return self.responder_json(limpar_estado())
        self.send_error(404)

    def translate_path(self, path):
        caminho = urlparse(path).path
        if caminho.startswith("/dados/"):
            from urllib.parse import unquote

            resto = unquote(caminho[len("/dados/"):])
            if resto and "/" not in resto and "\\" not in resto and ".." not in resto:
                return str(projeto_dados.resolver_dado(resto))
        if caminho.startswith("/saidas/@"):
            from urllib.parse import unquote

            pid, _, resto = unquote(caminho[len("/saidas/@"):]).partition("/")
            if ID_VALIDO.match(pid) and resto and ".." not in resto and "\\" not in resto:
                base = projeto_dados.pasta_saidas(pid)
                if base:
                    return str(base / Path(*resto.split("/")))
        return super().translate_path(path)

    def end_headers(self):
        # As páginas e scripts do programa nunca ficam guardados na cache da janela:
        # depois de uma atualização, abre-se sempre a versão nova (sem precisar de Ctrl+F5).
        caminho = urlparse(self.path).path
        if caminho.startswith("/app/") and caminho.endswith((".html", ".js", ".css")):
            self.send_header("Cache-Control", "no-cache, must-revalidate")
        elif caminho.startswith("/dados/") and caminho.endswith(".copc.laz"):
            # depois de afinar ou corrigir, a nuvem muda: nunca reaproveitar pedaços antigos
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def responder_json(self, obj, codigo=200):
        corpo = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corpo)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(corpo)

    def responder_bytes(self, dados, codigo=200, tipo="application/octet-stream"):
        if not dados:
            self.send_response(codigo if codigo != 200 else 204)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(codigo)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(dados)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(dados)

    def log_request(self, code="-", size="-"):
        # Só mostra o que deu errado, para o terminal não encher de linhas
        if str(code).startswith(("4", "5")):
            super().log_request(code, size)


class ServidorVertice(ThreadingHTTPServer):
    """As páginas pedem dezenas de scripts de uma vez: a fila de 5 ligações do Python fazia o Windows recusar algumas
    (um script ficava por carregar). 128 chega com folga."""
    request_queue_size = 128


def criar_servidor(porta_inicial=PORTA):
    """Cria o servidor na primeira porta livre a partir de porta_inicial. Devolve (servidor, porta)."""
    try:
        migrados = projeto_dados.migrar()   # projetos antigos (ficheiros soltos) passam a pastas
        for pid in projeto_dados.ids():     # e a superfície única passa a superficies\\terreno.json + obra.json
            projeto_dados.migrar_superficies(pid)
        if migrados:
            print("Projetos passados para pastas:", ", ".join(migrados))
    except OSError as e:
        print("Não foi possível organizar os projetos em pastas:", e)
    manipulador = functools.partial(Manipulador, directory=str(RAIZ))
    for porta in range(porta_inicial, porta_inicial + 50):
        try:
            servidor = ServidorVertice(("127.0.0.1", porta), manipulador)
        except OSError:
            continue
        ORIGENS_ACEITES.clear()
        ORIGENS_ACEITES.update({f"http://localhost:{porta}", f"http://127.0.0.1:{porta}"})
        try:                                       # ligação às IAs: porta e chave para o vertice_mcp.py
            import ia

            ia.escrever_ligacao(porta)
        except Exception as e:  # noqa: BLE001
            print("A ligação às IAs não ficou escrita:", e)
        try:                                       # fila de processamento: retoma o que ficou por fazer
            import fila

            fila.ligar(sys.modules[__name__])
        except Exception as e:  # noqa: BLE001
            print("A fila de processamento não arrancou:", e)
        return servidor, porta
    raise OSError(f"Nenhuma porta livre entre {porta_inicial} e {porta_inicial + 49}.")


def main():
    try:
        servidor, porta = criar_servidor()
    except OSError as e:
        print(e)
        input("Enter para sair.")
        return

    endereco = f"http://localhost:{porta}/"
    print(f"Programa a correr em {endereco}")
    print("Feche esta janela (ou Ctrl+C) para desligar.")
    threading.Timer(1.0, lambda: webbrowser.open(endereco)).start()
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        servidor.server_close()


if __name__ == "__main__":
    main()
