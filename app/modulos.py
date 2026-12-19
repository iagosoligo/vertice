r"""modulos.py — Módulos à escolha: que separadores de cima aparecem (SIGEF, Layout, Fotogrametria, Voos, GNSS).

Fica na pasta do utilizador do Windows (%APPDATA%\Vertice\modulos.json, ao lado do perfil.json): não vai no instalador
para outra pessoa e não se perde ao reinstalar. Sem ficheiro, ainda não houve escolha (o Início pergunta) e aparece tudo.
Um módulo desligado só deixa de aparecer: continua instalado e os dados dos projetos não mudam.
Rotas: GET /api/modulos → {escolhido, ligados}; POST /api/modulos {ligados: [...]}.
"""
import json

import perfil
import idioma

MODULOS = ("sigef", "layout", "fotogrametria", "voos", "gnss", "redes", "ia")
DESLIGADOS_DE_RAIZ = ("ia",)           # a ligação às IAs só com escolha do utilizador
DEPENDE = {"sigef": ("layout",)}       # a planta do SIGEF abre-se no Layout
ARQ = perfil.PASTA / "modulos.json"


def _normalizar(ligados):
    ids = {str(x) for x in (ligados or []) if str(x) in MODULOS}
    for m in list(ids):
        ids.update(DEPENDE.get(m, ()))
    return [m for m in MODULOS if m in ids]


def ler():
    try:
        d = json.loads(ARQ.read_text("utf-8"))
        if isinstance(d, dict) and isinstance(d.get("ligados"), list):
            return {"escolhido": True, "ligados": _normalizar(d["ligados"])}
    except (OSError, ValueError):
        pass
    return {"escolhido": False, "ligados": [m for m in MODULOS if m not in DESLIGADOS_DE_RAIZ]}


def gravar(pedido):
    ligados = _normalizar((pedido or {}).get("ligados"))
    ARQ.parent.mkdir(parents=True, exist_ok=True)
    ARQ.write_text(json.dumps({"ligados": ligados}, ensure_ascii=False, indent=1), "utf-8")
    return 200, ler()


def tratar_get(caminho, q):
    if caminho == "/api/modulos":
        return 200, ler()
    return 404, {"erro": idioma.t("Pedido desconhecido.")}


def tratar_post(caminho, pedido):
    if caminho == "/api/modulos":
        return gravar(pedido if isinstance(pedido, dict) else {})
    return 404, {"erro": idioma.t("Pedido desconhecido.")}
