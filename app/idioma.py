r"""idioma.py — Idiomas da interface: tradução "pela frase", números, PK/estacas, datas e escolha do idioma.

A origem é o português de Portugal (no SIGEF, o do Brasil): t(«Gravar a obra») procura a frase em
app/idiomas/<idioma>.json ({"frase de origem": "tradução"}) e, sem tradução, devolve a própria frase.
  - contexto opcional depois do último "|": t(«Cota|ferramenta») mostra "Cota" na origem;
  - marcadores com nome: t(«Faltam {n} pontos», n=3);
  - as chaves normalizam-se (espaços e quebras de linha seguidos → um espaço; sem espaços nas pontas).
O idioma escolhido fica em %APPDATA%\Vertice\idioma.json (a pasta do perfil.py). Sem escolha: quem já usa o Vértice
(a pasta tem mais do que navegador/ e idioma.json) fica em pt-PT; numa instalação nova, o idioma do Windows se for um
dos quatro, senão pt-PT. O idioma.js faz o mesmo no browser (os mesmos casos em testes/dados_idioma/casos.json).
Rotas: GET /api/idioma.js (idioma + dicionário para as páginas), GET /api/idioma, POST /api/idioma {"idioma"}.
"""
import json
import math
import os
import re
import sys
from pathlib import Path

IDIOMAS = ("pt-PT", "pt-BR", "en", "es")
ORIGEM = "pt-PT"
NOMES = {"pt-PT": "Português (Portugal)", "pt-BR": "Português (Brasil)", "en": "English", "es": "Español"}
PASTA_IDIOMAS = Path(__file__).resolve().parent / "idiomas"
_VIRGULA = {"pt-PT", "pt-BR", "es"}
_IGNORAR_NA_PASTA = {"navegador", "idioma.json", "ia_ligacao.json"}   # o que o programa cria sozinho ao arrancar

_memoria = {"escolha": None, "dics": {}}      # escolha: (mtime, idioma); dics: idioma → (caminho, mtime, dicionário)


def _limpar_memoria():
    _memoria["escolha"] = None
    _memoria["dics"] = {}


def _pasta():
    return Path(os.environ.get("VERTICE_PERFIL_PASTA") or Path(os.environ.get("APPDATA") or Path.home()) / "Vertice")


def _arq():
    return _pasta() / "idioma.json"


def normalizar(frase):
    return re.sub(r"\s+", " ", str(frase)).strip()


def _idioma_windows():
    """Idioma da interface do Windows (p. ex. "pt-BR"), ou None."""
    try:
        import ctypes
        import locale
        nome = locale.windows_locale.get(ctypes.windll.kernel32.GetUserDefaultUILanguage())
        return nome.replace("_", "-") if nome else None
    except Exception:
        return None


def _omissao():
    pasta = _pasta()
    try:
        existente = pasta.is_dir() and any(p.name not in _IGNORAR_NA_PASTA for p in pasta.iterdir())
    except OSError:
        existente = False
    if existente:
        return ORIGEM
    win = (_idioma_windows() or "").lower()
    if win == "pt-br":
        return "pt-BR"
    if win.startswith("en"):
        return "en"
    if win.startswith("es"):
        return "es"
    return ORIGEM


def _gravar(cod):
    try:
        _pasta().mkdir(parents=True, exist_ok=True)
        _arq().write_text(json.dumps({"idioma": cod}), "utf-8")
    except OSError as e:
        print(f"idioma: não consegui gravar a escolha ({e})", file=sys.stderr)
    _memoria["escolha"] = None


def atual():
    """O idioma escolhido (lido do ficheiro enquanto não mudar)."""
    arq = _arq()
    try:
        mt = arq.stat().st_mtime_ns
    except OSError:
        mt = None
    if mt is not None and _memoria["escolha"] and _memoria["escolha"][0] == mt:
        return _memoria["escolha"][1]
    cod = None
    if mt is not None:
        try:
            cod = json.loads(arq.read_text("utf-8")).get("idioma")
        except (OSError, ValueError, AttributeError):
            cod = None
    if cod not in IDIOMAS:
        cod = _omissao()
        _gravar(cod)
        try:
            mt = arq.stat().st_mtime_ns
        except OSError:
            return cod
    _memoria["escolha"] = (mt, cod)
    return cod


def escolher(cod):
    if cod not in IDIOMAS:
        raise ValueError(f"Idioma desconhecido: {cod}")
    _gravar(cod)
    return cod


def dicionario(cod=None):
    """Dicionário do idioma (chaves normalizadas, sem traduções vazias); {} na origem ou se o ficheiro faltar/estiver estragado."""
    cod = cod or atual()
    if cod == ORIGEM or cod not in IDIOMAS:
        return {}
    arq = PASTA_IDIOMAS / f"{cod}.json"
    try:
        mt = arq.stat().st_mtime_ns
    except OSError:
        return {}
    guardado = _memoria["dics"].get(cod)
    if guardado and guardado[0] == str(arq) and guardado[1] == mt:
        return guardado[2]
    try:
        bruto = json.loads(arq.read_text("utf-8"))
        if not isinstance(bruto, dict):
            raise ValueError("não é um objeto")
        d = {normalizar(k): str(v) for k, v in bruto.items() if isinstance(v, str) and v.strip()}
    except (OSError, ValueError) as e:
        print(f"idioma: dicionário {arq.name} estragado ({e}); usa-se a origem", file=sys.stderr)
        d = {}
    _memoria["dics"][cod] = (str(arq), mt, d)
    return d


def _origem(chave):
    return chave.rsplit("|", 1)[0] if "|" in chave else chave


def t(frase, **valores):
    chave = normalizar(frase)
    texto = dicionario().get(chave) or _origem(str(frase))      # sem tradução: a frase como veio
    if not valores:
        return texto
    # numa só passagem: um valor com "{n}" (p. ex. o nome de um projeto) fica tal como está
    return re.sub(r"\{(\w+)\}", lambda m: str(valores[m[1]]) if m[1] in valores else m[0], texto)


def _fixo(v, casas):
    s = f"{float(v):.{casas}f}"
    if float(s) == 0:
        s = s.lstrip("-")
    return s


def num(v, casas=2, idioma=None):
    s = _fixo(v, casas)
    return s.replace(".", ",") if (idioma or atual()) in _VIRGULA else s


def decimal(idioma=None):
    """O separador decimal dos números para pessoas lerem (relatórios, monografias): vírgula, ou ponto em inglês."""
    return "," if (idioma or atual()) in _VIRGULA else "."


def lang_html(idioma=None):
    """O atributo lang dos relatórios em HTML ("pt" em pt-PT, como sempre foi)."""
    cod = idioma or atual()
    return "pt" if cod == ORIGEM else cod


def pk(d, idioma=None):
    cod = idioma or atual()
    d = float(d)
    if cod == "pt-BR":                                          # estacas de 20 m
        n = math.floor(d / 20 + 1e-9)
        resto = round(d - 20 * n, 2)
        if resto >= 20:
            n, resto = n + 1, 0.0
        return f"Est. {n} + {_fixo(resto, 2).replace('.', ',')}"
    km = math.floor(d / 1000)
    s = f"{km}+{_fixo(d - km * 1000, 2).rjust(6, '0')}"
    return s.replace(".", ",") if cod == "es" else s


def data(d, idioma=None):
    if (idioma or atual()) == "en":
        return f"{d.year:04d}-{d.month:02d}-{d.day:02d}"
    return f"{d.day:02d}/{d.month:02d}/{d.year:04d}"



def data_hora(d, idioma=None):
    """Data e hora (hh:mm): "16/12/2026, 09:05"; em inglês "2026-12-16 09:05"."""
    cod = idioma or atual()
    return f"{data(d, cod)}{' ' if cod == 'en' else ', '}{d.hour:02d}:{d.minute:02d}"

# ---------------------------------------------------------------------------------------------------- rotas do servidor
def script_pagina():
    """O que /api/idioma.js devolve: o idioma escolhido e o dicionário dele, antes de qualquer outro script."""
    cod = atual()
    return (f"window.IDIOMA_ATUAL={json.dumps(cod)};"
            f"window.IDIOMA_DIC={json.dumps(dicionario(cod), ensure_ascii=False)};\n").encode("utf-8")


def tratar_get(caminho):
    """→ (código, corpo, tipo): corpo em bytes para o script, dicionário para o JSON."""
    if caminho == "/api/idioma.js":
        return 200, script_pagina(), "application/javascript; charset=utf-8"
    if caminho == "/api/idioma":
        return 200, {"idioma": atual(), "idiomas": [{"id": c, "nome": NOMES[c]} for c in IDIOMAS]}, "json"
    return 404, {"erro": t("Pedido desconhecido.")}, "json"


def tratar_post(caminho, pedido):
    if caminho == "/api/idioma":
        cod = (pedido or {}).get("idioma")
        if cod not in IDIOMAS:
            return 400, {"erro": t("Idioma desconhecido: {idioma}", idioma=cod)}
        return 200, {"ok": True, "idioma": escolher(cod)}
    return 404, {"erro": t("Pedido desconhecido.")}
