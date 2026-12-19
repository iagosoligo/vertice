r"""perfil.py — Perfis do profissional e da empresa (para os relatórios: memorial do SIGEF e outros).

Um computador pode servir vários profissionais (ou trabalhos para terceiros): há uma lista de perfis e um ativo, que
se troca no ⚙. Cada perfil tem o responsável técnico, a empresa, o logotipo e o código de credenciado do INCRA (os
contadores desse código ficam no sigef.py, um conjunto por código, e não se perdem ao apagar o perfil).

Ficam na pasta do utilizador do Windows (%APPDATA%\Vertice\perfil.json e os logotipos ao lado), não na do programa:
não vão no instalador para outra pessoa e não se perdem ao reinstalar. Tudo em branco por omissão.
O perfil.json antigo (um só perfil, sem "perfis") passa a ser o primeiro da lista, com o código do credenciado que
estava no sigef_credenciado.json.

Rotas: GET /api/perfil → o perfil ativo, o logotipo dele em data URL e a lista; POST /api/perfil → grava os campos do
ativo (e, opcional, "logo" como data URL; "" apaga), ou {"acao": "novo"|"duplicar"|"ativar"|"apagar", "id": …}.
"""
import base64
import json
import os
import re
import shutil
import threading
import uuid
from pathlib import Path
import idioma

PASTA = Path(os.environ.get("VERTICE_PERFIL_PASTA") or Path(os.environ.get("APPDATA") or Path.home()) / "Vertice")
ARQ = PASTA / "perfil.json"
CAMPOS = {
    "profissional": ("nome", "titulo", "registro", "cpf", "rg", "nacionalidade", "endereco", "cidade"),
    "empresa": ("nome", "endereco", "telefone", "email", "site"),
}
TIPOS_LOGO = {"image/png": ".png", "image/jpeg": ".jpg", "image/svg+xml": ".svg", "image/webp": ".webp"}
MAX_LOGO = 3 * 1024 * 1024
RE_CREDENCIADO = re.compile(r"^[A-Z0-9]{3,4}$")       # o mesmo do sigef.py
TRAVA_PERFIL = threading.Lock()


def _arq_credenciado_antigo():
    return Path(os.environ.get("VERTICE_SIGEF_CREDENCIADO") or PASTA / "sigef_credenciado.json")


def _codigo_credenciado_antigo():
    """O código que estava no sigef_credenciado.json de antes dos perfis (ou guardado lá ao passar ao formato novo)."""
    try:
        d = json.loads(_arq_credenciado_antigo().read_text("utf-8"))
    except (OSError, ValueError):
        return ""
    if not isinstance(d, dict):
        return ""
    cod = d.get("codigo_v1") if "credenciados" in d else d.get("codigo")
    return str(cod or "").strip().upper()


def _novo_id():
    return "p" + uuid.uuid4().hex[:8]


def _perfil_limpo(p):
    p = p if isinstance(p, dict) else {}
    out = {"id": str(p.get("id") or "") or _novo_id()}
    for g, ks in CAMPOS.items():
        out[g] = {k: str((p.get(g) or {}).get(k) or "") for k in ks}
    logo = p.get("logo")
    out["logo"] = logo if isinstance(logo, str) and logo and (PASTA / logo).is_file() else ""
    cred = str(p.get("credenciado") or "").strip().upper()
    out["credenciado"] = cred if RE_CREDENCIADO.match(cred) else ""
    return out


def ler_tudo():
    """{"ativo": id, "perfis": [...]}, sempre com pelo menos um perfil."""
    try:
        d = json.loads(ARQ.read_text("utf-8"))
    except (OSError, ValueError):
        d = None
    if not isinstance(d, dict):
        d = {}
    if isinstance(d.get("perfis"), list):
        perfis = [_perfil_limpo(p) for p in d["perfis"] if isinstance(p, dict)]
        ativo = str(d.get("ativo") or "")
    else:                                               # formato antigo (ou nada): um só perfil
        antigo = dict(d)
        antigo["id"], antigo["credenciado"] = "p1", _codigo_credenciado_antigo()
        perfis, ativo = [_perfil_limpo(antigo)], ""
    vistos = set()
    for p in perfis:                                    # ids repetidos (cópia à mão do ficheiro): dá-se outro
        if p["id"] in vistos:
            p["id"] = _novo_id()
        vistos.add(p["id"])
    if not perfis:
        perfis = [_perfil_limpo({})]
    if ativo not in vistos:
        ativo = perfis[0]["id"]
    return {"ativo": ativo, "perfis": perfis}


def _gravar_tudo(tudo):
    PASTA.mkdir(parents=True, exist_ok=True)
    tmp = ARQ.with_name(ARQ.name + ".tmp")
    tmp.write_text(json.dumps({"versao": 2, **tudo}, ensure_ascii=False, indent=2), "utf-8")
    tmp.replace(ARQ)


def _ativo(tudo):
    return next(p for p in tudo["perfis"] if p["id"] == tudo["ativo"])


def rotulo(p):
    """Como o perfil aparece na lista: o nome do profissional (ou da empresa) e o código do credenciado."""
    nome = p["profissional"]["nome"] or p["empresa"]["nome"] or "Perfil sem nome"
    return f"{nome} ({p['credenciado']})" if p["credenciado"] else nome


def ler():
    """O perfil ativo: {"id", "profissional": {...}, "empresa": {...}, "logo": nome do ficheiro ou "", "credenciado"}."""
    return _ativo(ler_tudo())


def codigo_credenciado():
    return ler()["credenciado"]


def definir_credenciado(codigo):
    """Muda o código do credenciado do perfil ativo (o sigef.py valida e chama isto)."""
    with TRAVA_PERFIL:
        tudo = ler_tudo()
        _ativo(tudo)["credenciado"] = str(codigo or "").strip().upper()
        _gravar_tudo(tudo)


def arq_logo(p=None):
    p = p or ler()
    return PASTA / p["logo"] if p["logo"] else None


def logo_data_url(p=None):
    """O logotipo (do perfil ativo, por omissão) como data URL (para pôr dentro de um HTML), ou ""."""
    a = arq_logo(p)
    if not a:
        return ""
    tipo = next((t for t, e in TIPOS_LOGO.items() if a.suffix.lower() == e), "image/png")
    return f"data:{tipo};base64,{base64.b64encode(a.read_bytes()).decode()}"


def _apagar_logo(p):
    if p["logo"]:
        try:
            (PASTA / p["logo"]).unlink()
        except OSError:
            pass
    p["logo"] = ""


def _estado(tudo):
    p = _ativo(tudo)
    return {"perfil": p, "logo_dados": logo_data_url(p), "ativo": tudo["ativo"],
            "perfis": [{"id": q["id"], "rotulo": rotulo(q), "credenciado": q["credenciado"]} for q in tudo["perfis"]]}


def gravar(pedido):
    with TRAVA_PERFIL:
        tudo = ler_tudo()
        atual = _ativo(tudo)
        for g, ks in CAMPOS.items():
            novo = pedido.get(g)
            if isinstance(novo, dict):
                for k in ks:
                    if k in novo:
                        atual[g][k] = str(novo[k] or "").strip()[:2000]
        if "credenciado" in pedido:
            cod = str(pedido.get("credenciado") or "").strip().upper()
            if cod and not RE_CREDENCIADO.match(cod):
                return 400, {"erro": idioma.t("O código do credenciado tem 3 ou 4 letras ou algarismos (ex.: ABCD).")}
            atual["credenciado"] = cod
        PASTA.mkdir(parents=True, exist_ok=True)
        if "logo" in pedido:
            dado = str(pedido.get("logo") or "")
            bruto = ext = None
            if dado:
                m = re.match(r"^data:([\w/+.-]+);base64,(.+)$", dado, re.S)
                if not m or m.group(1) not in TIPOS_LOGO:
                    return 400, {"erro": idioma.t("Logotipo inválido (PNG, JPG, SVG ou WebP).")}
                bruto, ext = base64.b64decode(m.group(2)), TIPOS_LOGO[m.group(1)]
                if len(bruto) > MAX_LOGO:
                    return 400, {"erro": idioma.t("Logotipo grande demais (máx. 3 MB).")}
            _apagar_logo(atual)
            if bruto is not None:
                nome = f"perfil_logo_{atual['id']}{ext}"
                (PASTA / nome).write_bytes(bruto)
                atual["logo"] = nome
        _gravar_tudo(tudo)
        return 200, _estado(tudo)


def mudar_perfis(pedido):
    """Novo (em branco), duplicar o ativo, ativar ou apagar um perfil. O novo e o duplicado ficam ativos."""
    acao = pedido.get("acao")
    pid = str(pedido.get("id") or "")
    with TRAVA_PERFIL:
        tudo = ler_tudo()
        if acao == "novo":
            p = _perfil_limpo({})
            tudo["perfis"].append(p)
            tudo["ativo"] = p["id"]
        elif acao == "duplicar":
            p = _perfil_limpo({**_ativo(tudo), "id": _novo_id(), "logo": ""})
            origem = _ativo(tudo)
            if origem["logo"]:
                nome = f"perfil_logo_{p['id']}{Path(origem['logo']).suffix.lower()}"
                shutil.copyfile(PASTA / origem["logo"], PASTA / nome)
                p["logo"] = nome
            tudo["perfis"].append(p)
            tudo["ativo"] = p["id"]
        elif acao == "ativar":
            if not any(p["id"] == pid for p in tudo["perfis"]):
                return 404, {"erro": idioma.t("Perfil não encontrado.")}
            tudo["ativo"] = pid
        elif acao == "apagar":
            p = next((p for p in tudo["perfis"] if p["id"] == pid), None)
            if not p:
                return 404, {"erro": idioma.t("Perfil não encontrado.")}
            if len(tudo["perfis"]) == 1:
                return 400, {"erro": idioma.t("Não se pode apagar o único perfil.")}
            _apagar_logo(p)
            tudo["perfis"].remove(p)
            if tudo["ativo"] == pid:
                tudo["ativo"] = tudo["perfis"][0]["id"]
        else:
            return 400, {"erro": idioma.t("Ação desconhecida.")}
        _gravar_tudo(tudo)
        return 200, _estado(tudo)


def tratar_get(caminho, q):
    if caminho == "/api/perfil":
        return 200, _estado(ler_tudo())
    return 404, {"erro": idioma.t("Pedido desconhecido.")}


def tratar_post(caminho, pedido):
    if caminho == "/api/perfil":
        pedido = pedido if isinstance(pedido, dict) else {}
        return mudar_perfis(pedido) if "acao" in pedido else gravar(pedido)
    return 404, {"erro": idioma.t("Pedido desconhecido.")}
