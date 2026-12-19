"""
biblioteca.py — Biblioteca de códigos do Vértice (versão 2)
=======================================================================
Junta numa só lista o que antes estava em dois sítios:
  - as regras de estilo do DXF (regras.topo.json / regras_padrao.json)
  - os atalhos de teclado do picker (codigos.js)

Formato (projetos\\biblioteca.topo.json):
{
  "versao": 2,
  "config": {...}, "superficie": {...}, "blocos": {...},      # como antes
  "estilos_ponto":    {"X": {"tipo": "x"}, "Poste EDP": {"tipo": "bloco", "bloco": "EDP", "cor": 6}},
  "estilos_etiqueta": {"Cota · azul": {"campos": ["cota"], "cor": 5}},
  "codigos": [
    {"nome": "Terreno natural", "codigos": ["TN"], "camada": "TOP_Cotas",
     "estilo_ponto": "X", "estilo_etiqueta": "Cota · azul",
     "atalho": {"tecla": "1", "codigo": "TN"},          # atalho pode ser null
     "cota_pick": {"modo": "solo", "raio": 0.30}}       # como o picker calcula a cota (ver MODOS_COTA)
  ],
  "geral": {"nome": "Geral", "camada": "...", "estilo_ponto": "X", "estilo_etiqueta": "..."},
  "origens": ["Drone", "SLAM", "GNSS", ...]      # lista que aparece no picker e na Superfície
}

As outras partes do programa (Superfície, topo.py) continuam a receber o formato
antigo, gerado por expandir(). Assim nada mais teve de mudar.
"""

from __future__ import annotations

import fnmatch
import json
import os
import re
import shutil
from pathlib import Path

PASTA_APP = Path(__file__).resolve().parent
RAIZ = PASTA_APP.parent
PROJETOS = RAIZ / "projetos"

ARQ_BIBLIOTECA = PROJETOS / "biblioteca.topo.json"
ARQ_BIBLIOTECA_PADRAO = PASTA_APP / "biblioteca_padrao.json"
ARQ_REGRAS_ANTIGAS = PROJETOS / "regras.topo.json"
ARQ_REGRAS_MIGRADAS = PROJETOS / "regras.topo.antigo.json"
ARQ_REGRAS_PADRAO = PASTA_APP / "regras_padrao.json"
ARQ_CODIGOS_JS = PASTA_APP / "codigos.js"

TECLAS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"]
NOMES_COR = {1: "vermelho", 2: "amarelo", 3: "verde", 4: "ciano", 5: "azul", 6: "magenta",
             7: "branco", 8: "cinza escuro", 9: "cinza claro", 256: "PorCamada"}
NOMES_CAMPO = {"numero": "Número", "cota": "Cota", "descricao": "Descrição", "codigo": "Código", "origem": "Origem"}
# De onde vêm os pontos. O picker associa uma origem a cada nuvem; a Superfície usa
# "Keypoints" e "CSV" para os pontos que entram por esses caminhos.
ORIGENS_PADRAO = ["Drone", "SLAM", "LiDAR estático", "GNSS", "Estação total", "Keypoints", "CSV"]

# Cota no pick: como o picker calcula a cota de um ponto a partir dos pontos da nuvem à volta
# do clique (num raio horizontal). "exato" usa o ponto clicado, como antes; "solo" a mediana dos
# pontos de classe 2; "baixo"/"alto" o ponto mais baixo/alto com mais 2 a menos de 5 cm (sem ruído solto).
MODOS_COTA = ("exato", "solo", "baixo", "alto")
RAIO_COTA_PADRAO = 0.15
RAIO_COTA_MIN, RAIO_COTA_MAX = 0.02, 2.0
# Sugestão para os códigos que ainda não têm regra (só se aplica a códigos com este nome exato)
SUGESTOES_COTA = {
    "TN": ("solo", 0.30),
    "BT": ("baixo", 0.20), "PT": ("baixo", 0.20),
    "MTOPO": ("alto", 0.15), "CRT": ("alto", 0.15), "BEIRAL": ("alto", 0.15), "CUME": ("alto", 0.15),
}


def sugestao_cota(c: dict) -> dict:
    for p in c.get("codigos") or []:
        if str(p).upper() in SUGESTOES_COTA:
            modo, raio = SUGESTOES_COTA[str(p).upper()]
            return {"modo": modo, "raio": raio}
    return {"modo": "exato", "raio": RAIO_COTA_PADRAO}


def completar_cota(lib: dict) -> dict:
    """Os códigos sem regra de cota ficam com a sugestão (em memória; grava-se ao guardar)."""
    for c in list(lib.get("codigos") or []) + ([lib["geral"]] if isinstance(lib.get("geral"), dict) else []):
        if isinstance(c, dict) and not isinstance(c.get("cota_pick"), dict):
            c["cota_pick"] = sugestao_cota(c)
    return lib


SUPERFICIE_PADRAO = {
    "exportar_triangulos": True, "camada_triangulos": "TOP_Superficie", "cor_triangulos": 9,
    "camada_mestras": "TOP_Curvas mestras", "cor_mestras": 1,
    "camada_secundarias": "TOP_Curvas secundarias", "cor_secundarias": 3,
    "camada_etiquetas_curvas": "TOP_Curvas cotas", "cor_etiquetas_curvas": 1,
    "altura_texto_curvas_mm": 1.5,
}


# ---------------------------------------------------------------- ficheiros
def _ler_json(arq, padrao=None):
    try:
        return json.loads(Path(arq).read_text("utf-8"))
    except (OSError, ValueError):
        return padrao


def _gravar_json(arq: Path, dados):
    arq.parent.mkdir(parents=True, exist_ok=True)
    tmp = arq.with_name(arq.name + ".tmp")
    tmp.write_text(json.dumps(dados, ensure_ascii=False, indent=2), "utf-8")
    os.replace(tmp, arq)


def ler_codigos_js(arq: Path = ARQ_CODIGOS_JS) -> list[dict]:
    """Lê os atalhos do codigos.js antigo (formato { tecla: "1", codigo: "TN", nome: "..." })."""
    try:
        texto = arq.read_text("utf-8")
    except OSError:
        return []
    if "gerado pelo servidor" in texto:   # é a versão gerada, não a do utilizador
        return []
    lista = []
    for m in re.finditer(r"\{([^{}]*)\}", texto):
        campos = dict(re.findall(r"(\w+)\s*:\s*[\"']([^\"']*)[\"']", m.group(1)))
        if campos.get("codigo"):
            lista.append({"tecla": campos.get("tecla", ""), "codigo": campos["codigo"].strip().upper(),
                          "nome": campos.get("nome") or campos["codigo"]})
    return lista


# ---------------------------------------------------------------- estilos com nome
def _nome_estilo_ponto(s: dict) -> str:
    t = s.get("tipo", "x")
    if t == "x":
        return "X"
    if t == "nenhum":
        return "Sem símbolo"
    if t == "cruz":
        return "Cruz"
    if t == "circulo":
        return "Círculo"
    base = ("X + bloco " if t == "x+bloco" else "Bloco ") + str(s.get("bloco", ""))
    cor = s.get("cor", 256)
    return base if cor in (None, 256) else f"{base} · {NOMES_COR.get(cor, f'cor {cor}')}"


def _nome_estilo_etiqueta(e: dict) -> str:
    campos = ", ".join(NOMES_CAMPO.get(c, c) for c in e.get("campos", [])) or "Vazia"
    cor = e.get("cor", 256)
    return f"{campos} · {NOMES_COR.get(cor, f'cor {cor}')}"


def _registar(estilos: dict, conteudo: dict, nome: str) -> str:
    """Devolve o nome de um estilo igual já existente, ou cria-o com um nome livre."""
    for n, e in estilos.items():
        if e == conteudo:
            return n
    final, k = nome, 2
    while final in estilos:
        final, k = f"{nome} ({k})", k + 1
    estilos[final] = conteudo
    return final


def _limpar_simbolo(s) -> dict:
    s = dict(s or {"tipo": "x"})
    s.setdefault("tipo", "x")
    if "bloco" not in s["tipo"]:
        s.pop("bloco", None)
        s.pop("cor", None)
    return s


def _limpar_etiqueta(e) -> dict | None:
    if not e:
        return None
    return {"campos": list(e.get("campos", [])), "cor": e.get("cor", 256)}


# ---------------------------------------------------------------- migração
def migrar(regras: dict, atalhos: list[dict] | None = None) -> dict:
    """Converte as regras antigas (+ atalhos do codigos.js) numa biblioteca v2."""
    if regras.get("versao") == 2:
        return regras
    estilos_p: dict = {}
    estilos_e: dict = {}

    def converter(r: dict, geral=False) -> dict:
        simb = _limpar_simbolo(r.get("simbolo"))
        etq = _limpar_etiqueta(r.get("etiqueta"))
        item = {"nome": r.get("nome") or ("Geral" if geral else "Sem nome"),
                "camada": r.get("camada") or "0",
                "estilo_ponto": _registar(estilos_p, simb, _nome_estilo_ponto(simb)),
                "estilo_etiqueta": _registar(estilos_e, etq, _nome_estilo_etiqueta(etq)) if etq else None}
        if not geral:
            item = {"nome": item["nome"], "codigos": [str(c).upper() for c in r.get("codigos", [])],
                    **{k: item[k] for k in ("camada", "estilo_ponto", "estilo_etiqueta")}, "atalho": None}
        return item

    codigos = [converter(r) for r in regras.get("regras", [])]
    geral = converter(regras.get("regra_geral") or {"nome": "Geral", "camada": "TOP_Pontos levantados"}, True)

    # atalhos do picker: ligam-se ao código que já os apanha, ou criam um código novo
    for a in atalhos or []:
        cod, tecla = a["codigo"], a.get("tecla") if a.get("tecla") in TECLAS else None
        if tecla and any((c.get("atalho") or {}).get("tecla") == tecla for c in codigos):
            tecla = None
        idx = next((i for i, c in enumerate(codigos)
                    if any(fnmatch.fnmatchcase(cod, p.upper()) for p in c["codigos"])), None)
        if idx is not None and not codigos[idx].get("atalho"):
            if cod not in codigos[idx]["codigos"]:
                codigos[idx]["codigos"].insert(0, cod)
            codigos[idx]["atalho"] = {"tecla": tecla, "codigo": cod} if tecla else None
            continue
        if idx is not None and any(c == cod for c in codigos[idx]["codigos"]) and not tecla:
            continue
        novo = {"nome": a.get("nome") or cod, "codigos": [cod],
                "camada": "TOP_" + (a.get("nome") or cod),
                "estilo_ponto": geral["estilo_ponto"], "estilo_etiqueta": geral["estilo_etiqueta"],
                "atalho": {"tecla": tecla, "codigo": cod} if tecla else None}
        # se um código com wildcard já o apanhava, o novo fica antes dele para ganhar
        codigos.insert(idx if idx is not None else len(codigos), novo)

    return {
        "versao": 2,
        "config": regras.get("config", {}),
        "superficie": {**SUPERFICIE_PADRAO, **(regras.get("superficie") or {})},
        "blocos": regras.get("blocos", {}),
        "estilos_ponto": estilos_p,
        "estilos_etiqueta": estilos_e,
        "codigos": codigos,
        "geral": geral,
        "origens": list(ORIGENS_PADRAO),
    }


# ---------------------------------------------------------------- expansão (formato antigo)
# ---------------------------------------------------------------- camadas padrão (Biblioteca → Camadas)
# [{nome, cor ("#rrggbb"), tipo ("continua"|"tracejada"), descricao}]: a cor e o tipo de linha de cada camada, usados
# no DXF da planta (pontos, CAD, cotas, parcelas) e propostos no CAD, nos códigos, nos grupos e nas cotas.
_ACI = {1: "#ff0000", 2: "#ffff00", 3: "#00ff00", 4: "#00ffff", 5: "#0000ff", 6: "#ff00ff", 7: "#e6e8ea", 8: "#808080", 9: "#c0c0c0"}
CAMADAS_EXTRA = [
    {"nome": "MUROS", "cor": "#ff5252", "tipo": "continua", "descricao": "Desenho CAD"},
    {"nome": "VEDACOES", "cor": "#81c784", "tipo": "tracejada", "descricao": "Desenho CAD"},
    {"nome": "PASSEIOS", "cor": "#7fb8ff", "tipo": "continua", "descricao": "Desenho CAD"},
    {"nome": "LANCIS", "cor": "#ffd54f", "tipo": "continua", "descricao": "Desenho CAD"},
    {"nome": "COTAS", "cor": "#4fc3f7", "tipo": "continua", "descricao": "Cotas e medições"},
    {"nome": "PARCELAS", "cor": "#81c784", "tipo": "continua", "descricao": "Contornos das parcelas"},
    {"nome": "PARCELAS_ETIQUETAS", "cor": "#e6e8ea", "tipo": "continua", "descricao": "Etiquetas das parcelas"},
]


def _aci_hex(c) -> str:
    try:
        c = abs(int(c))
    except (TypeError, ValueError):
        return "#e6e8ea"
    if c in _ACI:
        return _ACI[c]
    try:
        from ezdxf import colors
        r, g, b = colors.aci2rgb(c)
        return f"#{r:02x}{g:02x}{b:02x}"
    except Exception:  # noqa: BLE001
        return "#e6e8ea"


def camadas_iniciais(lib: dict) -> list:
    """Na primeira vez: as camadas que os códigos já usam (com a cor do estilo do ponto) e as do CAD, cotas e parcelas."""
    ep, ee, out, vistos = lib.get("estilos_ponto", {}), lib.get("estilos_etiqueta", {}), [], set()
    for c in (lib.get("codigos") or []) + ([lib["geral"]] if lib.get("geral") else []):
        nome = str(c.get("camada") or "").strip()
        if not nome or nome.upper() in vistos:
            continue
        cor = (ep.get(c.get("estilo_ponto")) or {}).get("cor") or (ee.get(c.get("estilo_etiqueta")) or {}).get("cor") or 7
        out.append({"nome": nome, "cor": _aci_hex(cor), "tipo": "continua", "descricao": f"Pontos: {c.get('nome', '')}"})
        vistos.add(nome.upper())
    for c in CAMADAS_EXTRA:
        if c["nome"].upper() not in vistos:
            out.append(dict(c)); vistos.add(c["nome"].upper())
    return out


def completar_camadas(lib: dict) -> dict:
    if not isinstance(lib.get("camadas"), list):
        lib["camadas"] = camadas_iniciais(lib)
    return lib


def expandir(lib: dict) -> dict:
    """Biblioteca v2 -> formato das regras antigas (usado pela Superfície e pelo topo.py)."""
    ep, ee = lib.get("estilos_ponto", {}), lib.get("estilos_etiqueta", {})

    def regra(c: dict) -> dict:
        r = {"nome": c.get("nome", ""), "camada": c.get("camada") or "0",
             "simbolo": dict(ep.get(c.get("estilo_ponto")) or {"tipo": "x"}),
             "etiqueta": dict(ee[c["estilo_etiqueta"]]) if c.get("estilo_etiqueta") in ee else None}
        if "codigos" in c:
            r["codigos"] = list(c["codigos"])
        return r

    return {
        "config": lib.get("config", {}),
        "superficie": {**SUPERFICIE_PADRAO, **(lib.get("superficie") or {})},
        "blocos": lib.get("blocos", {}),
        "regras": [regra(c) for c in lib.get("codigos", [])],
        "regra_geral": regra(lib.get("geral", {})),
        "origens": list(lib.get("origens") or ORIGENS_PADRAO),
        "camadas": lib["camadas"] if isinstance(lib.get("camadas"), list) else camadas_iniciais(lib),
        # os estilos com nome (os grupos de pontos podem escolhê-los diretamente: planta, vista Planta e DXF)
        "estilos_ponto": lib.get("estilos_ponto", {}), "estilos_etiqueta": lib.get("estilos_etiqueta", {}),
    }


# ---------------------------------------------------------------- validação
def validar(lib: dict) -> str | None:
    """Devolve uma mensagem de erro, ou None se estiver tudo bem."""
    try:
        if lib.get("versao") != 2:
            return "A biblioteca não tem a versão esperada."
        if not float(lib["config"]["escala"]) > 0:
            return "A escala tem de ser maior que zero."
        ep, ee = lib["estilos_ponto"], lib["estilos_etiqueta"]
        assert isinstance(ep, dict) and isinstance(ee, dict) and isinstance(lib["codigos"], list)
        teclas = set()
        for c in lib["codigos"] + [lib["geral"]]:
            if c.get("estilo_ponto") not in ep:
                return f"“{c.get('nome')}” usa um estilo de ponto que não existe."
            if c.get("estilo_etiqueta") and c["estilo_etiqueta"] not in ee:
                return f"“{c.get('nome')}” usa um estilo de etiqueta que não existe."
        for c in lib["codigos"] + [lib["geral"]]:
            cp = c.get("cota_pick")
            if cp is not None:
                if cp.get("modo") not in MODOS_COTA:
                    return f"“{c.get('nome')}”: modo de cota no pick inválido."
                if not RAIO_COTA_MIN <= float(cp.get("raio", RAIO_COTA_PADRAO)) <= RAIO_COTA_MAX:
                    return f"“{c.get('nome')}”: o raio da cota no pick tem de estar entre {RAIO_COTA_MIN} e {RAIO_COTA_MAX} m."
        for c in lib["codigos"]:
            assert isinstance(c.get("codigos"), list) and isinstance(c.get("camada"), str)
            a = c.get("atalho")
            if a:
                if a.get("tecla") not in TECLAS:
                    return f"“{c['nome']}”: tecla de atalho inválida."
                if a["tecla"] in teclas:
                    return f"A tecla {a['tecla']} está em mais de um código."
                teclas.add(a["tecla"])
        for s in ep.values():
            if "bloco" in s.get("tipo", "") and s.get("bloco") not in lib.get("blocos", {}):
                return f"O bloco {s.get('bloco')} não existe."
        origens = lib.get("origens", [])
        assert isinstance(origens, list) and all(isinstance(o, str) and o.strip() for o in origens)
        nomes = set()
        for cm in lib.get("camadas") or []:
            nome = str(cm.get("nome") or "").strip()
            if not nome:
                return "Há uma camada sem nome."
            if nome.upper() in nomes:
                return f"A camada {nome} aparece duas vezes."
            nomes.add(nome.upper())
            if cm.get("tipo") not in ("continua", "tracejada"):
                return f"A camada {nome} tem um tipo de linha inválido."
            assert isinstance(cm.get("cor"), str) and cm["cor"].startswith("#") and len(cm["cor"]) == 7
    except (KeyError, TypeError, ValueError, AssertionError):
        return "A biblioteca não tem o formato esperado."
    return None


# ---------------------------------------------------------------- ler / gravar
def padrao() -> dict:
    lib = _ler_json(ARQ_BIBLIOTECA_PADRAO)
    if isinstance(lib, dict) and lib.get("versao") == 2:
        return completar_cota(lib)
    return completar_cota(migrar(_ler_json(ARQ_REGRAS_PADRAO, {}) or {}, []))


def ler() -> tuple[dict, str]:
    """Devolve (biblioteca, origem). Na primeira vez migra as regras e o codigos.js antigos."""
    lib = _ler_json(ARQ_BIBLIOTECA)
    if isinstance(lib, dict) and lib.get("versao") == 2:
        base = padrao()
        for chave in ("config", "superficie", "blocos", "estilos_ponto", "estilos_etiqueta"):
            lib.setdefault(chave, base.get(chave, {}))
        lib.setdefault("origens", list(base.get("origens") or ORIGENS_PADRAO))
        return completar_camadas(completar_cota(lib)), "utilizador"

    antigas = _ler_json(ARQ_REGRAS_ANTIGAS)
    atalhos = ler_codigos_js()
    if not isinstance(antigas, dict) and not atalhos:
        return completar_camadas(padrao()), "padrao"

    if not isinstance(antigas, dict):
        antigas = _ler_json(ARQ_REGRAS_PADRAO, {}) or {}
        base = padrao()
    else:
        base = {}
    lib = migrar(antigas, atalhos)
    for chave in ("config", "blocos"):          # completa o que faltar
        if not lib.get(chave) and base.get(chave):
            lib[chave] = base[chave]
    _gravar_json(ARQ_BIBLIOTECA, lib)
    if ARQ_REGRAS_ANTIGAS.exists():             # fica guardado, mas já não é lido
        os.replace(ARQ_REGRAS_ANTIGAS, ARQ_REGRAS_MIGRADAS)
    return completar_camadas(completar_cota(lib)), "migrada"


def gravar(lib: dict) -> str | None:
    lib = {k: v for k, v in lib.items() if not k.startswith("_")}
    erro = validar(lib)
    if erro:
        return erro
    if ARQ_BIBLIOTECA.exists():
        shutil.copyfile(ARQ_BIBLIOTECA, ARQ_BIBLIOTECA.with_name(ARQ_BIBLIOTECA.name + ".bak"))
    _gravar_json(ARQ_BIBLIOTECA, lib)
    return None


def repor() -> dict:
    if ARQ_BIBLIOTECA.exists():
        shutil.copyfile(ARQ_BIBLIOTECA, ARQ_BIBLIOTECA.with_name(ARQ_BIBLIOTECA.name + ".bak"))
        ARQ_BIBLIOTECA.unlink()
    lib = padrao()
    _gravar_json(ARQ_BIBLIOTECA, lib)   # grava já, para não voltar a migrar o codigos.js antigo
    return lib


# ---------------------------------------------------------------- codigos.js para o picker
def gerar_codigos_js(lib: dict) -> str:
    atalhos = []
    for c in lib.get("codigos", []):
        a = c.get("atalho")
        if a and a.get("tecla") in TECLAS and a.get("codigo"):
            atalhos.append({"tecla": a["tecla"], "codigo": a["codigo"], "nome": c.get("nome", "")})
    atalhos.sort(key=lambda a: TECLAS.index(a["tecla"]))
    origens = list(lib.get("origens") or ORIGENS_PADRAO)
    # regras de cota pela ordem da biblioteca (ganha a primeira que encaixa); o geral fica no fim com "*"
    cotas = []
    for c in list(lib.get("codigos", [])) + [dict(lib.get("geral") or {}, codigos=["*"])]:
        cp = c.get("cota_pick") if isinstance(c.get("cota_pick"), dict) else sugestao_cota(c)
        try:
            raio = min(max(float(cp.get("raio", RAIO_COTA_PADRAO)), RAIO_COTA_MIN), RAIO_COTA_MAX)
        except (TypeError, ValueError):
            raio = RAIO_COTA_PADRAO
        cotas.append({"nome": c.get("nome", ""), "codigos": [str(p) for p in c.get("codigos") or []],
                      "modo": cp.get("modo") if cp.get("modo") in MODOS_COTA else "exato", "raio": round(raio, 3)})
    return ("// codigos.js — gerado pelo servidor a partir da biblioteca de códigos.\n"
            "// Para mudar os atalhos use o separador Códigos (não edite este ficheiro).\n"
            f"window.CODIGOS_PICKER = {json.dumps(atalhos, ensure_ascii=False, indent=2)};\n"
            f"window.ORIGENS_PICKER = {json.dumps(origens, ensure_ascii=False)};\n"
            f"window.COTA_PICKER = {json.dumps(cotas, ensure_ascii=False)};\n")
