r"""vertice_mcp.py — Servidor MCP do Vértice (para a aplicação de IA: Claude Desktop, Claude Code, Gemini CLI, Copilot…).

A aplicação de IA arranca este programa e fala com ele pela entrada e saída padrão (JSON-RPC 2.0, uma mensagem por
linha, protocolo MCP). Ele não faz nada sozinho: passa cada pedido ao Vértice aberto (servidor local, rotas /api/ia/...,
ver ia.py), que decide o que é permitido. A porta e a chave estão em %APPDATA%\Vertice\ia_ligacao.json.
Só usa a biblioteca padrão do Python.

Configuração (ex.: claude_desktop_config.json):
  {"mcpServers": {"vertice": {"command": "<python.exe>", "args": ["<pasta do Vértice>\\app\\vertice_mcp.py"]}}}
"""
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

VERSAO = "0.8.4.6"
PROTOCOLOS = ("2025-06-18", "2025-03-26", "2024-11-05")
PASTA = Path(os.environ.get("VERTICE_PERFIL_PASTA") or Path(os.environ.get("APPDATA") or Path.home()) / "Vertice")
ARQ_LIGACAO = PASTA / "ia_ligacao.json"
INSTRUCOES = (
    "Vértice: programa de topografia (parcelas, imóveis rurais do SIGEF/INCRA, pontos do levantamento). "
    "Comece pela ferramenta projetos. As ferramentas de edição mudam a página aberta do projeto no Vértice: o utilizador "
    "vê as mudanças, pode desfazê-las e é ele quem salva. Coordenadas absolutas no sistema do projeto (metros). "
    "Não invente nomes de pontos: confira-os com a ferramenta pontos. Atribuir códigos e apagar pedem confirmação ao "
    "utilizador no Vértice. Responda ao utilizador na língua dele.")

_abrir = urllib.request.build_opener(urllib.request.ProxyHandler({}))      # localhost: sem proxy


class SemVertice(Exception):
    pass


def _ligacao():
    try:
        d = json.loads(ARQ_LIGACAO.read_text("utf-8"))
        return int(d["porta"]), str(d["chave"])
    except (OSError, ValueError, KeyError, TypeError):
        raise SemVertice("O Vértice não está aberto (ou nunca foi aberto neste computador). Abra-o e tente outra vez.")


def _pedir(caminho, corpo=None, espera=200):
    porta, chave = _ligacao()
    dados = None if corpo is None else json.dumps(corpo).encode("utf-8")
    req = urllib.request.Request(f"http://127.0.0.1:{porta}{caminho}", data=dados,
                                 headers={"Content-Type": "application/json", "X-Vertice-Chave": chave})
    try:
        with _abrir.open(req, timeout=espera) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode("utf-8"))
        except ValueError:
            return {"erro": f"O Vértice respondeu com o erro {e.code}."}
    except (urllib.error.URLError, OSError) as e:
        raise SemVertice(f"O Vértice não está aberto ou não responde ({e}). Abra-o e tente outra vez.")


def _lista_ferramentas():
    try:
        fs = _pedir("/api/ia/ferramentas", espera=10)["ferramentas"]
    except (SemVertice, KeyError, TypeError):
        try:                       # Vértice fechado: a lista sai do próprio ia.py (as chamadas dirão que o abra)
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            import ia
            fs = ia.ferramentas()
        except Exception:  # noqa: BLE001
            fs = []
    return [{"name": f["nome"], "description": f["descricao"], "inputSchema": f["esquema"],
             "annotations": {"readOnlyHint": f["nivel"] == "ler", "destructiveHint": f["nivel"] == "confirmar",
                             "openWorldHint": False}} for f in fs]


def _chamar(nome, args):
    try:
        r = _pedir("/api/ia/executar", {"ferramenta": nome, "args": args or {}})
    except SemVertice as e:
        return {"content": [{"type": "text", "text": str(e)}], "isError": True}
    if r.get("erro"):
        return {"content": [{"type": "text", "text": r["erro"]}], "isError": True}
    return {"content": [{"type": "text", "text": json.dumps(r.get("resultado"), ensure_ascii=False, indent=1)}], "isError": False}


def tratar(msg):
    """Uma mensagem JSON-RPC → a resposta (ou None para notificações)."""
    metodo, mid, params = msg.get("method"), msg.get("id"), msg.get("params") or {}
    if mid is None:                       # notificação (initialized, cancelled…): sem resposta
        return None
    try:
        if metodo == "initialize":
            pedida = params.get("protocolVersion")
            res = {"protocolVersion": pedida if pedida in PROTOCOLOS else PROTOCOLOS[0],
                   "capabilities": {"tools": {"listChanged": False}},
                   "serverInfo": {"name": "vertice", "title": "Vértice", "version": VERSAO}, "instructions": INSTRUCOES}
        elif metodo == "ping":
            res = {}
        elif metodo == "tools/list":
            res = {"tools": _lista_ferramentas()}
        elif metodo == "tools/call":
            res = _chamar(params.get("name"), params.get("arguments"))
        else:
            return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"Método desconhecido: {metodo}"}}
    except Exception as e:  # noqa: BLE001
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32603, "message": str(e)}}
    return {"jsonrpc": "2.0", "id": mid, "result": res}


def main():
    entrada = sys.stdin.buffer
    saida = sys.stdout.buffer
    for linha in entrada:
        linha = linha.strip()
        if not linha:
            continue
        try:
            msg = json.loads(linha.decode("utf-8"))
        except ValueError:
            resp = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "JSON inválido."}}
        else:
            if isinstance(msg, list):     # lote (versões antigas do protocolo)
                resp = [r for r in (tratar(m) for m in msg if isinstance(m, dict)) if r] or None
            else:
                resp = tratar(msg) if isinstance(msg, dict) else None
        if resp is not None:
            saida.write(json.dumps(resp, ensure_ascii=False).encode("utf-8") + b"\n")
            saida.flush()


if __name__ == "__main__":
    main()
