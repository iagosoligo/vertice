r"""ia.py — Ligação do Vértice às IAs pelo protocolo MCP (o programa vertice_mcp.py fala com estas rotas).

A IA só faz o que está na lista FERRAMENTAS, em três níveis:
  ler        → livre (feito aqui no servidor, ou na página aberta quando há coisas por gravar);
  editar     → livre, mas sempre na página aberta do projeto, com as funções dos botões: entra no Desfazer e a IA não grava;
  confirmar  → na página aberta, que pede confirmação ao utilizador (atribuir códigos do SIGEF, apagar parcelas).

Ponte para a página: a página do projeto pergunta de meio em meio segundo (GET /api/ia/pedidos) se há pedidos para ela
e responde por POST /api/ia/resposta. O pedido da IA (POST /api/ia/executar) espera pela resposta.
A ligação (porta e chave) fica em %APPDATA%\Vertice\ia_ligacao.json; /api/ia/executar exige a chave no cabeçalho
X-Vertice-Chave (as páginas não a têm). Sem o módulo "ia" ligado (⚙ → Módulos), a IA é recusada.
"""
import json
import secrets
import sys
import threading
import time
import uuid
from pathlib import Path

import perfil
import projeto_dados

ARQ_LIGACAO = perfil.PASTA / "ia_ligacao.json"
CHAVE = secrets.token_hex(16)
ESPERA_PAGINA = 3.0        # s: a página conta como aberta se perguntou há menos do que isto
ESPERA_RESPOSTA = 180.0    # s: tempo máximo à espera da página (pode haver uma confirmação do utilizador)
ATIVA = 300.0              # s: a página mostra "IA ligada" se houve um pedido da IA há menos do que isto

_trava = threading.Lock()
_paginas = {}              # id da página → {tipo, projeto, visto, fila: [pedidos]}
_pendentes = {}            # id do pedido → {evento, resposta}
_ultimo_pedido = 0.0

# ---------------------------------------------------------------- as ferramentas que a IA pode usar
_PROJ = {"type": "string", "description": "Id do projeto (ver a ferramenta projetos). Pode faltar se só houver um projeto aberto no Vértice."}
_PONTOS = {"type": "array", "items": {"type": "string"}, "minItems": 3,
           "description": "Nomes (números) dos pontos do levantamento, pela ordem do contorno."}


def _f(nome, nivel, onde, descricao, props=None, obrig=()):
    return {"nome": nome, "nivel": nivel, "onde": onde, "descricao": descricao,
            "esquema": {"type": "object", "properties": {"projeto": _PROJ, **(props or {})}, "required": list(obrig),
                        "additionalProperties": False}}


FERRAMENTAS = [
    {"nome": "projetos", "nivel": "ler", "onde": "servidor",
     "descricao": "Lista os projetos do Vértice (id, nome, sistema de coordenadas, número de pontos, se tem imóvel do SIGEF) "
                  "e as páginas abertas neste momento.",
     "esquema": {"type": "object", "properties": {}, "additionalProperties": False}},
    _f("pontos", "ler", "servidor",
       "Pontos do levantamento de um projeto (nome, E, N, H, descrição), em coordenadas absolutas do sistema do projeto. "
       "Filtra por nomes, por intervalo numérico (de/ate) ou por texto no nome ou na descrição.",
       {"nomes": {"type": "array", "items": {"type": "string"}}, "de": {"type": "number"}, "ate": {"type": "number"},
        "texto": {"type": "string"}, "limite": {"type": "integer", "minimum": 1, "maximum": 5000}}),
    _f("sigef_imovel", "ler", "sigef?",
       "Imóvel do SIGEF (Brasil, INCRA): dados do imóvel, parcelas (vértices, área, perímetro, lados com confrontante e "
       "tipo de limite, pendências) e confrontantes. Com o SIGEF do projeto aberto vê também o que ainda não foi salvo."),
    _f("gabinete_parcelas", "ler", "gabinete?",
       "Parcelas do Gabinete (desenho CAD): nome, área (m²), perímetro e vértices em coordenadas absolutas."),
    _f("sigef_criar_parcela", "editar", "sigef",
       "Cria uma parcela no imóvel do SIGEF a partir dos pontos do levantamento, pela ordem do contorno. Os vértices "
       "ligam-se aos que já existem e aos pontos (até 2 cm); a parcela fica no sentido horário. Precisa do SIGEF do "
       "projeto aberto; fica por salvar e o utilizador pode desfazer.",
       {"nome": {"type": "string"}, "pontos": _PONTOS}, ("pontos",)),
    _f("sigef_preencher_imovel", "editar", "sigef",
       "Preenche dados do imóvel do SIGEF (só os campos dados mudam). Campos: natureza_servico (Particular | Contrato "
       "com Administração Pública), tipo_pessoa (Física | Jurídica), nome, cpf, denominacao, situacao, natureza_area, "
       "codigo_incra, cns, matricula, comarca, descricao_projeto, local, art, municipios, outros, tipo (P|M|V), metodo.",
       {"campos": {"type": "object", "additionalProperties": {"type": "string"}}}, ("campos",)),
    _f("sigef_confrontante", "editar", "sigef",
       "Põe o confrontante (e o tipo de limite, ex.: LA1, LA6, LN1) nos lados de uma parcela, do vértice 'de' até ao "
       "vértice 'ate' no sentido da parcela (vértices pelo código, pelo nome do ponto ou pelo número de ordem 1, 2, …; "
       "sem 'ate', só o lado que parte de 'de'). Reutiliza o confrontante com o mesmo descritivo, CNS e matrícula.",
       {"parcela": {"type": "string", "description": "Nome ou id da parcela."}, "de": {"type": "string"}, "ate": {"type": "string"},
        "descritivo": {"type": "string"}, "cns": {"type": "string"}, "matricula": {"type": "string"}, "cpf": {"type": "string"},
        "limite": {"type": "string"}}, ("parcela", "de", "descritivo")),
    _f("sigef_vertices", "editar", "sigef",
       "Muda o tipo (M, P, V; só nos vértices sem código), o método de posicionamento e os sigmas (m) de vértices do "
       "imóvel. Vértices pelo código ou pelo nome do ponto; 'parcela' em vez de 'vertices' aplica a todos os da parcela.",
       {"vertices": {"type": "array", "items": {"type": "string"}}, "parcela": {"type": "string"},
        "tipo": {"type": "string", "enum": ["M", "P", "V"]}, "metodo": {"type": "string"},
        "sigma_lat": {"type": "number"}, "sigma_lon": {"type": "number"}, "sigma_h": {"type": "number"}}),
    _f("sigef_atribuir_codigos", "confirmar", "sigef",
       "Atribui os códigos do credenciado aos vértices sem código de uma parcela (ou de todo o imóvel). Os números "
       "nunca voltam a ser usados: o Vértice pede confirmação ao utilizador e salva o imóvel.",
       {"parcela": {"type": "string"}}),
    _f("sigef_apagar_parcela", "confirmar", "sigef",
       "Apaga uma parcela do imóvel do SIGEF (o Vértice pede confirmação ao utilizador; pode desfazer).",
       {"parcela": {"type": "string"}}, ("parcela",)),
    _f("gabinete_criar_parcela", "editar", "gabinete",
       "Cria uma parcela no Gabinete a partir dos pontos do levantamento: desenha a polilinha fechada na camada PARCELAS "
       "e a parcela fica ligada a ela. Precisa do Gabinete do projeto aberto; o utilizador pode desfazer.",
       {"nome": {"type": "string"}, "pontos": _PONTOS}, ("pontos",)),
]
POR_NOME = {f["nome"]: f for f in FERRAMENTAS}
NOMES_PAGINA = {"sigef": "o SIGEF", "gabinete": "o Gabinete"}


# ---------------------------------------------------------------- ligação
def escrever_ligacao(porta):
    """Chamada quando o servidor arranca: deixa a porta e a chave para o vertice_mcp.py."""
    try:
        ARQ_LIGACAO.parent.mkdir(parents=True, exist_ok=True)
        ARQ_LIGACAO.write_text(json.dumps({"porta": porta, "chave": CHAVE}), "utf-8")
    except OSError as e:
        print("Não foi possível escrever a ligação da IA:", e)


def _ligado():
    import modulos
    return "ia" in modulos.ler()["ligados"]


def config_cliente():
    """O que pôr na configuração da aplicação de IA (ex.: claude_desktop_config.json)."""
    exe = Path(sys.executable)
    if exe.name.lower() == "pythonw.exe":
        exe = exe.with_name("python.exe")
    script = Path(__file__).resolve().with_name("vertice_mcp.py")
    return {"mcpServers": {"vertice": {"command": str(exe), "args": [str(script)]}}}


# ---------------------------------------------------------------- páginas abertas
def _limpar():
    agora = time.time()
    for pid in [k for k, p in _paginas.items() if agora - p["visto"] > 60]:
        del _paginas[pid]


def _abertas(tipo=None, projeto=None):
    agora = time.time()
    return [(k, p) for k, p in _paginas.items() if agora - p["visto"] <= ESPERA_PAGINA
            and (tipo is None or p["tipo"] == tipo) and (projeto is None or p["projeto"] == projeto)]


def pedidos_da_pagina(q):
    """GET /api/ia/pedidos?pagina=&tipo=&projeto= — a página diz que está aberta e leva os pedidos que tem."""
    pid, tipo, proj = q.get("pagina"), q.get("tipo"), q.get("projeto")
    if not pid or tipo not in NOMES_PAGINA or not proj:
        return 400, {"erro": "Faltam a página, o tipo ou o projeto."}
    with _trava:
        _limpar()
        p = _paginas.setdefault(pid, {"tipo": tipo, "projeto": proj, "fila": []})
        p.update(tipo=tipo, projeto=proj, visto=time.time())
        fila, p["fila"] = p["fila"], []
        ativa = time.time() - _ultimo_pedido < ATIVA
    return 200, {"pedidos": fila, "ligado": _ligado(), "ativa": ativa}


def resposta_da_pagina(pedido):
    """POST /api/ia/resposta {id, resultado} ou {id, erro}."""
    with _trava:
        pend = _pendentes.get(pedido.get("id"))
    if not pend:
        return 404, {"erro": "Pedido desconhecido (talvez já tenha expirado)."}
    pend["resposta"] = pedido
    pend["evento"].set()
    return 200, {"ok": True}


def _pela_pagina(pagina_id, nome, args):
    pedido_id = uuid.uuid4().hex
    pend = {"evento": threading.Event(), "resposta": None}
    with _trava:
        _pendentes[pedido_id] = pend
        _paginas[pagina_id]["fila"].append({"id": pedido_id, "ferramenta": nome, "args": args})
    try:
        if not pend["evento"].wait(ESPERA_RESPOSTA):
            with _trava:          # se ainda não foi levado, tira-o da fila (a página fechou ou mudou)
                p = _paginas.get(pagina_id)
                if p:
                    p["fila"] = [x for x in p["fila"] if x["id"] != pedido_id]
            return 504, {"erro": "A página do Vértice não respondeu (foi fechada, ou a confirmação ficou por responder)."}
        r = pend["resposta"]
        if r.get("erro"):
            return 400, {"erro": str(r["erro"])}
        return 200, {"resultado": r.get("resultado")}
    finally:
        with _trava:
            _pendentes.pop(pedido_id, None)


# ---------------------------------------------------------------- leituras no servidor
def _nome_projeto(pid):
    try:
        return json.loads(projeto_dados.arq(pid, "projeto").read_text("utf-8")).get("nome") or pid
    except (OSError, ValueError, AttributeError):
        return pid


def _projetos(_args):
    lista = []
    for pid in projeto_dados.ids():
        try:
            ficha = json.loads(projeto_dados.arq(pid, "projeto").read_text("utf-8"))
        except (OSError, ValueError):
            ficha = {}
        pasta = projeto_dados.pasta(pid)
        lista.append({"id": pid, "nome": ficha.get("nome") or pid, "epsg": ficha.get("epsg"),
                      "pontos": len(projeto_dados.ler_pontos(pid).get("pontos", [])),
                      "tem_sigef": bool(pasta and (pasta / "sigef.json").is_file())})
    with _trava:
        abertas = [{"pagina": NOMES_PAGINA[p["tipo"]][2:], "projeto": p["projeto"]} for _, p in _abertas()]
    return {"projetos": lista, "abertos_agora": abertas}


def _num(t):
    try:
        return float(str(t).replace(",", "."))
    except (TypeError, ValueError):
        return None


def _pontos(args):
    pid = args["projeto"]
    nomes = {str(n).strip().upper() for n in (args.get("nomes") or [])}
    de, ate, texto = args.get("de"), args.get("ate"), str(args.get("texto") or "").strip().upper()
    limite = int(args.get("limite") or 500)
    todos, saida = projeto_dados.ler_pontos(pid).get("pontos", []), []
    for q in todos:
        nome = str(q.get("num") if q.get("num") is not None else "").strip()
        if nomes and nome.upper() not in nomes:
            continue
        if de is not None or ate is not None:
            v = _num(nome)
            if v is None or (de is not None and v < de) or (ate is not None and v > ate):
                continue
        if texto and texto not in nome.upper() and texto not in str(q.get("desc") or "").upper():
            continue
        try:
            saida.append({"nome": nome, "e": round(float(q["x"]), 4), "n": round(float(q["y"]), 4),
                          "h": round(float(q.get("z") or 0), 4), "desc": q.get("desc") or ""})
        except (KeyError, TypeError, ValueError):
            continue
    faltam = sorted(nomes - {p["nome"].upper() for p in saida}) if nomes else []
    r = {"total_no_projeto": len(todos), "encontrados": len(saida), "pontos": saida[:limite]}
    if len(saida) > limite:
        r["aviso"] = f"Só vão os primeiros {limite}: use o filtro ou o limite."
    if faltam:
        r["nao_encontrados"] = faltam
    return r


def _area_plana(pts):
    s = sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts)))
    return abs(s) / 2


def _sigef_do_ficheiro(pid):
    pasta = projeto_dados.pasta(pid)
    try:
        sig = json.loads((pasta / "sigef.json").read_text("utf-8"))
    except (OSError, ValueError, TypeError):
        return {"aviso": "O projeto ainda não tem imóvel do SIGEF.", "imovel": {}, "parcelas": [], "confrontantes": []}
    vs, confs = sig.get("vertices") or {}, {c.get("id"): c for c in sig.get("confrontantes") or []}
    parcelas = []
    for p in sig.get("parcelas") or []:
        ids = [i for i in p.get("vertices") or [] if i in vs]
        lados = []
        for k, i in enumerate(ids):
            lado = (p.get("lados") or {}).get(i) or {}
            c = confs.get(lado.get("conf")) or {}
            lados.append({"de": vs[i].get("codigo") or vs[i].get("ponto") or f"vértice {k + 1}",
                          "limite": lado.get("limite"), "confrontante": c.get("descritivo")})
        pts = [(vs[i]["e"], vs[i]["n"]) for i in ids]
        parcelas.append({"id": p.get("id"), "nome": p.get("nome"),
                         "area_plana_m2": round(_area_plana(pts), 2) if len(pts) >= 3 else 0,
                         "vertices": [{"ordem": k + 1, "codigo": vs[i].get("codigo"), "ponto": vs[i].get("ponto"),
                                       "tipo": vs[i].get("tipo"), "metodo": vs[i].get("metodo"),
                                       "e": vs[i].get("e"), "n": vs[i].get("n"), "h": vs[i].get("h")} for k, i in enumerate(ids)],
                         "lados": lados})
    return {"origem": "ficheiro salvo (o SIGEF do projeto não está aberto: a área é a plana no sistema do projeto, "
                      "não a do SGL)",
            "imovel": sig.get("imovel") or {}, "parcelas": parcelas,
            "confrontantes": [{"id": c.get("id"), "descritivo": c.get("descritivo"), "cns": c.get("cns"),
                               "matricula": c.get("matricula")} for c in confs.values()]}


def _gabinete_do_ficheiro(pid):
    pasta = projeto_dados.pasta(pid)
    try:
        obra = json.loads((pasta / "obra.json").read_text("utf-8"))
    except (OSError, ValueError, TypeError):
        return {"parcelas": [], "aviso": "O projeto não tem obra gravada no Gabinete."}
    ps = ((obra.get("desenho") or {}).get("parcelas")) or []
    return {"origem": "ficheiro gravado (o Gabinete do projeto não está aberto)",
            "parcelas": [{"id": p.get("id"), "nome": p.get("nome"), "area_m2": round(p.get("area") or 0, 2),
                          "perimetro_m": round(p.get("perimetro") or 0, 2),
                          "vertices": [[round(q[0], 3), round(q[1], 3)] for q in p.get("pts") or []]} for p in ps]}


LEITURAS = {"projetos": _projetos, "pontos": _pontos}
DO_FICHEIRO = {"sigef_imovel": _sigef_do_ficheiro, "gabinete_parcelas": _gabinete_do_ficheiro}


# ---------------------------------------------------------------- executar (pedido da IA)
def _validar(f, args):
    esq = f["esquema"]
    props = esq.get("properties", {})
    extra = [k for k in args if k not in props]
    if extra:
        return f"Argumento(s) desconhecido(s): {', '.join(extra)}."
    falta = [k for k in esq.get("required", []) if args.get(k) in (None, "", [])]
    if falta:
        return f"Falta(m): {', '.join(falta)}."
    return None


def executar(pedido, chave):
    global _ultimo_pedido
    if not chave or not secrets.compare_digest(str(chave), CHAVE):
        return 403, {"erro": "Chave da ligação errada: reinicie a aplicação de IA depois de abrir o Vértice."}
    if not _ligado():
        return 403, {"erro": "A ligação às IAs está desligada no Vértice (⚙ → Módulos → Ligação às IAs)."}
    nome, args = pedido.get("ferramenta"), pedido.get("args") or {}
    f = POR_NOME.get(nome)
    if not f:
        return 404, {"erro": f"Ferramenta desconhecida: {nome}."}
    if not isinstance(args, dict):
        return 400, {"erro": "Os argumentos têm de ser um objeto."}
    erro = _validar(f, args)
    if erro:
        return 400, {"erro": erro}
    with _trava:
        _ultimo_pedido = time.time()
        abertas = _abertas()
    if "projeto" in f["esquema"]["properties"] and not args.get("projeto"):
        projs = sorted({p["projeto"] for _, p in abertas})
        if len(projs) != 1:
            return 400, {"erro": "Diga qual é o projeto (ferramenta projetos)." if not projs else
                         f"Há vários projetos abertos ({', '.join(projs)}): diga qual."}
        args["projeto"] = projs[0]
    if args.get("projeto") and not projeto_dados.existe(args["projeto"]):
        return 404, {"erro": f"Não há o projeto {args['projeto']}."}
    if f["onde"] == "servidor":
        return 200, {"resultado": LEITURAS[nome](args)}
    if nome.endswith("_criar_parcela"):          # os pontos pelo nome → coordenadas (as mesmas em todas as páginas)
        r = _pontos({"projeto": args["projeto"], "nomes": args["pontos"], "limite": 5000})
        if r.get("nao_encontrados"):
            return 400, {"erro": f"Não há estes pontos no projeto: {', '.join(r['nao_encontrados'])}."}
        por_nome = {p["nome"].upper(): p for p in r["pontos"]}
        args["_coords"] = [[por_nome[str(n).strip().upper()][k] for k in ("e", "n", "h")] for n in args["pontos"]]
    tipo = f["onde"].rstrip("?")
    with _trava:
        pags = _abertas(tipo, args["projeto"])
    if not pags:
        if f["onde"].endswith("?"):
            return 200, {"resultado": DO_FICHEIRO[nome](args["projeto"])}
        return 409, {"erro": f"Para isto, abra {NOMES_PAGINA[tipo]} do projeto {_nome_projeto(args['projeto'])} "
                             f"({args['projeto']}) no Vértice e tente outra vez."}
    return _pela_pagina(pags[0][0], nome, args)


def ferramentas():
    return [{"nome": f["nome"], "nivel": f["nivel"], "descricao": f["descricao"], "esquema": f["esquema"]} for f in FERRAMENTAS]


def tratar_get(caminho, q):
    if caminho == "/api/ia/pedidos":
        return pedidos_da_pagina(q)
    if caminho == "/api/ia/ferramentas":
        return 200, {"ferramentas": ferramentas()}
    if caminho == "/api/ia/config":
        return 200, {"config": config_cliente(), "ligado": _ligado()}
    return 404, {"erro": "Pedido desconhecido."}


def tratar_post(caminho, pedido, chave=None):
    if caminho == "/api/ia/executar":
        return executar(pedido if isinstance(pedido, dict) else {}, chave)
    if caminho == "/api/ia/resposta":
        return resposta_da_pagina(pedido if isinstance(pedido, dict) else {})
    return 404, {"erro": "Pedido desconhecido."}
