"""fila.py — Fila de processamento de nuvens (página inicial → "Fila"; ligada pelo servidor.py).

Várias nuvens processam-se uma de cada vez, sozinhas (p. ex. de noite), com o mesmo processamento do botão
"Processar" (servidor.iniciar_processamento → processar.py). A fila:
  - grava-se em app\\fila.json (a cada mudança); se o programa fechar a meio, a tarefa interrompida volta a
    "à espera" e a fila retoma quando o programa abrir;
  - um erro numa nuvem não pára as seguintes (fica marcado, com as últimas linhas do processamento);
  - pode pausar-se (a que está a correr acaba; a seguinte não começa), reordenar-se e tirar tarefas;
  - enquanto houver trabalho, o Windows não suspende (SetThreadExecutionState, só neste processo).
O trabalhador é uma thread que, de 2 em 2 s, vê se o servidor está livre e lança a próxima tarefa.

Rotas: GET /api/fila · POST /api/fila/juntar {caminho, tipo, nome, avancado, classificar, projeto, substituir}
       POST /api/fila/juntar-varios {caminhos, tipo, avancado, classificar, projeto} · POST /api/fila/escolher (várias nuvens)
       POST /api/fila/mover {id, para: -1|1} · /api/fila/tirar {id} · /api/fila/pausar {pausada} · /api/fila/limpar
"""
import idioma
import nuvem_formatos
import json
import os
import threading
import time
import uuid
from pathlib import Path

PASTA_APP = Path(__file__).resolve().parent
ARQ_FILA = PASTA_APP / "fila.json"
TRAVA = threading.RLock()
FILA = {"pausada": False, "itens": []}
SRV = {"m": None}                     # o módulo servidor (ligado em ligar())
_THREAD = {"t": None}

ES_CONTINUOUS, ES_SYSTEM_REQUIRED = 0x80000000, 0x00000001


# ---------------------------------------------------------------- estado e disco
def _gravar():
    tmp = ARQ_FILA.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(FILA, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(ARQ_FILA)


def _ler():
    try:
        d = json.loads(ARQ_FILA.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if isinstance(d, dict) and isinstance(d.get("itens"), list):
        FILA.update(pausada=bool(d.get("pausada")), itens=[i for i in d["itens"] if isinstance(i, dict) and i.get("id")])
        for i in FILA["itens"]:
            if i.get("estado") == "a_correr":         # o programa fechou a meio
                i.update(estado="espera", nota="Interrompida (o programa fechou); recomeça do princípio.")


def pendentes():
    """Tarefas à espera ou a correr (para a janela perguntar antes de fechar)."""
    with TRAVA:
        return sum(1 for i in FILA["itens"] if i.get("estado") in ("espera", "a_correr"))


def estado():
    with TRAVA:
        itens = [dict(i) for i in FILA["itens"]]
        pausada = FILA["pausada"]
    t = SRV["m"].trabalho_estado() if SRV["m"] else {}
    agora = time.time()
    for i in itens:
        if i.get("estado") == "a_correr":
            i["segundos"] = round(agora - i.get("inicio", agora))
            if t.get("estado") == "a_processar":
                i["ultima"] = (t.get("saida") or [""])[-1]
        elif i.get("inicio") and i.get("fim"):
            i["segundos"] = round(i["fim"] - i["inicio"])
    return {"pausada": pausada, "itens": itens, "pendentes": sum(1 for i in itens if i.get("estado") in ("espera", "a_correr"))}


# ---------------------------------------------------------------- juntar
def _validar(pedido):
    srv = SRV["m"]
    from processar import nome_seguro

    caminho = Path(str(pedido.get("caminho") or ""))
    if not caminho.is_file():
        return None, f"Ficheiro não encontrado: {caminho}"
    if not nuvem_formatos.aceite(caminho):
        return None, f"{caminho.name}: formato que o Vértice não lê."
    if pedido.get("tipo") not in srv.TIPOS:
        return None, "Escolha o tipo de levantamento."
    nome = nome_seguro(str(pedido.get("nome") or caminho.stem.replace(".copc", "")))
    if (srv.DADOS / f"{nome}.copc.laz").exists() and not pedido.get("substituir"):
        return None, f"Já existe uma nuvem chamada {nome}."
    with TRAVA:
        if any(i.get("nome") == nome and i.get("estado") in ("espera", "a_correr") for i in FILA["itens"]):
            return None, f"A nuvem {nome} já está na fila."
    item = {"id": uuid.uuid4().hex[:10], "nome": nome, "estado": "espera", "criado": time.time(),
            "pedido": {"caminho": str(caminho), "tipo": pedido["tipo"], "nome": nome, "avancado": pedido.get("avancado") or {},
                       "classificar": pedido.get("classificar") is not False,
                       "projeto": str(pedido.get("projeto") or ""), "substituir": bool(pedido.get("substituir"))},
            "tamanho": caminho.stat().st_size}
    return item, None


def juntar(pedido):
    item, erro = _validar(pedido)
    if erro:
        return 409 if "existe" in erro or "na fila" in erro else 400, {"erro": erro}
    with TRAVA:
        FILA["itens"].append(item)
        _gravar()
    return 200, {"ok": True, "id": item["id"], "nome": item["nome"]}


def juntar_varios(pedido):
    caminhos = [c for c in pedido.get("caminhos") or [] if c]
    if not caminhos:
        return 400, {"erro": idioma.t("Nenhum ficheiro escolhido.")}
    juntos, recusados = [], []
    for c in caminhos:
        item, erro = _validar({**pedido, "caminho": c, "nome": None})
        if erro:
            recusados.append(erro)
            continue
        with TRAVA:
            FILA["itens"].append(item)
        juntos.append(item["nome"])
    with TRAVA:
        _gravar()
    return 200, {"ok": True, "juntos": juntos, "recusados": recusados}


def escolher_varios():
    srv = SRV["m"]
    if not srv.TRAVA_DIALOGO.acquire(blocking=False):
        return 409, {"erro": idioma.t("A janela de escolha já está aberta (veja a barra de tarefas).")}
    try:
        import tkinter as tk
        from tkinter import filedialog

        config = srv.ler_json(srv.ARQ_CONFIG, {})
        raiz = tk.Tk()
        raiz.withdraw()
        raiz.attributes("-topmost", True)
        caminhos = filedialog.askopenfilenames(parent=raiz, title="Escolher nuvens de pontos para a fila",
                                               initialdir=config.get("ultima_pasta") or str(Path.home()),
                                               filetypes=[("Nuvens de pontos", nuvem_formatos.PADRAO_FICHEIROS), ("Todos os arquivos", "*.*")])
        raiz.destroy()
    finally:
        srv.TRAVA_DIALOGO.release()
    caminhos = [str(c) for c in (caminhos or [])]
    if not caminhos:
        return 200, {"cancelado": True}
    config["ultima_pasta"] = str(Path(caminhos[0]).parent)
    srv.gravar_json(srv.ARQ_CONFIG, config)
    return 200, {"caminhos": [{"caminho": c, "tamanho": Path(c).stat().st_size, "aceite": nuvem_formatos.aceite(c)}
                              for c in caminhos]}


# ---------------------------------------------------------------- arrumar
def mover(pedido):
    with TRAVA:
        it = FILA["itens"]
        k = next((n for n, i in enumerate(it) if i["id"] == pedido.get("id")), None)
        if k is None:
            return 404, {"erro": idioma.t("Tarefa não encontrada.")}
        j = k + (1 if int(pedido.get("para") or 0) > 0 else -1)
        if 0 <= j < len(it):
            it[k], it[j] = it[j], it[k]
            _gravar()
    return 200, {"ok": True}


def tirar(pedido):
    with TRAVA:
        i = next((x for x in FILA["itens"] if x["id"] == pedido.get("id")), None)
        if not i:
            return 404, {"erro": idioma.t("Tarefa não encontrada.")}
        if i.get("estado") == "a_correr":
            return 409, {"erro": idioma.t("Esta está a correr: interrompa-a no aviso do processamento.")}
        FILA["itens"].remove(i)
        _gravar()
    return 200, {"ok": True}


def pausar(pedido):
    with TRAVA:
        FILA["pausada"] = bool(pedido.get("pausada"))
        _gravar()
    return 200, {"ok": True, "pausada": FILA["pausada"]}


def limpar():
    with TRAVA:
        FILA["itens"] = [i for i in FILA["itens"] if i.get("estado") in ("espera", "a_correr")]
        _gravar()
    return 200, {"ok": True}


# ---------------------------------------------------------------- trabalhador
def _acordado(sim):
    if os.name != "nt":
        return
    try:
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS | (ES_SYSTEM_REQUIRED if sim else 0))
    except Exception:  # noqa: BLE001
        pass


def _passo():
    """Uma volta do trabalhador: acompanha a tarefa a correr ou lança a seguinte."""
    srv = SRV["m"]
    t = srv.trabalho_estado()
    with TRAVA:
        corre = next((i for i in FILA["itens"] if i.get("estado") == "a_correr"), None)
        if corre:
            feito = srv.TRABALHOS_TERMINADOS.get(corre.get("trabalho"))
            if feito:
                fim = {"concluido": "feito", "erro": "erro", "cancelado": "cancelado"}.get(feito.get("estado"), "erro")
                linhas = [l for l in (feito.get("saida") or []) if l.strip()]
                corre.update(estado=fim, fim=feito.get("fim") or time.time(), saida=linhas[-12:],
                             resumo=feito.get("resumo") or ("" if fim == "feito" else (linhas[-1] if linhas else "")))
                _gravar()
            elif t.get("inicio") != corre.get("trabalho") and t.get("estado") == "a_processar":   # não devia acontecer
                corre.update(estado="erro", fim=time.time(), resumo="O processamento desapareceu sem resultado.")
                _gravar()
            return True
        if FILA["pausada"] or srv.trabalho_ativo():
            return any(i.get("estado") == "espera" for i in FILA["itens"])
        prox = next((i for i in FILA["itens"] if i.get("estado") == "espera"), None)
        if not prox:
            return False
    codigo, resp = srv.iniciar_processamento(dict(prox["pedido"]))
    with TRAVA:
        if codigo == 200:
            t = srv.trabalho_estado()
            prox.update(estado="a_correr", inicio=time.time(), trabalho=t.get("inicio"), nota="")
        elif codigo == 409 and "trabalho em curso" in str(resp.get("erro", "")):
            return True                                               # alguém lançou outro trabalho: espera
        else:
            prox.update(estado="erro", inicio=time.time(), fim=time.time(), resumo=resp.get("erro") or f"Erro {codigo}.")
        _gravar()
    return True


def _trabalhador():
    acordado = False
    while True:
        try:
            ocupado = _passo()
        except Exception as e:  # noqa: BLE001 — a fila não pode morrer
            print("Fila:", e)
            ocupado = False
        if ocupado != acordado:
            _acordado(ocupado)
            acordado = ocupado
        time.sleep(2)


def ligar(servidor_modulo):
    """Chamado pelo servidor ao arrancar: lê a fila gravada e põe o trabalhador a andar (uma vez)."""
    SRV["m"] = servidor_modulo
    if _THREAD["t"]:
        return
    with TRAVA:
        _ler()
    _THREAD["t"] = threading.Thread(target=_trabalhador, daemon=True, name="fila")
    _THREAD["t"].start()


# ---------------------------------------------------------------- rotas
def tratar_get(caminho):
    if caminho == "/api/fila":
        return 200, estado()
    return 404, {"erro": idioma.t("Pedido desconhecido.")}


def tratar_post(caminho, pedido):
    rotas = {"/api/fila/juntar": lambda: juntar(pedido), "/api/fila/juntar-varios": lambda: juntar_varios(pedido),
             "/api/fila/escolher": escolher_varios, "/api/fila/mover": lambda: mover(pedido),
             "/api/fila/tirar": lambda: tirar(pedido), "/api/fila/pausar": lambda: pausar(pedido), "/api/fila/limpar": limpar}
    f = rotas.get(caminho)
    return f() if f else (404, {"erro": idioma.t("Pedido desconhecido.")})
