"""
copias.py — Cópias de segurança automáticas dos projetos.

Antes de gravar um ficheiro de um projeto (pontos, grupos, superfícies, obra…), se a última cópia desse projeto
tiver mais de INTERVALO, guarda-se uma cópia dos ficheiros de dados (*.json da pasta do projeto e de superficies\\).
As nuvens não se copiam (são grandes e não mudam). As cópias ficam em <projeto>\\_copias\\AAAA-MM-DD_HH-MM-SS\\.

Limpeza: ficam as RECENTES mais recentes e a mais recente de cada dia nos últimos DIAS; as manuais (e as feitas
antes de repor) ficam à parte, até MANUAIS. Uma cópia que falhe nunca impede a gravação.
"""
from __future__ import annotations

import json
import shutil
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path
import idioma

INTERVALO = 20 * 60    # segundos entre cópias automáticas do mesmo projeto
RECENTES = 12
DIAS = 30
MANUAIS = 20
PASTA = "_copias"
INFO = "_copia.json"

_ultima: dict[str, float] = {}
_trava = threading.Lock()
_a_copiar = threading.local()


def raiz_do_projeto(caminho) -> Path | None:
    """A pasta do projeto a que pertence um ficheiro (a que tem projeto.json), ou None."""
    p = Path(caminho).resolve().parent
    for _ in range(3):
        if p.name in (PASTA, "_apagadas"):
            return None
        if (p / "projeto.json").is_file():
            return p
        p = p.parent
    return None


def _ficheiros(raiz: Path) -> list[Path]:
    fs = [f for f in raiz.glob("*.json")]
    sup = raiz / "superficies"
    if sup.is_dir():
        fs += [f for f in sup.glob("*.json")]
    return [f for f in fs if f.is_file()]


def _copias(raiz: Path) -> list[Path]:
    base = raiz / PASTA
    return sorted((d for d in base.iterdir() if d.is_dir()), key=lambda d: d.name, reverse=True) if base.is_dir() else []


def _info(d: Path) -> dict:
    try:
        return json.loads((d / INFO).read_text("utf-8"))
    except (OSError, ValueError):
        return {}


def fazer(raiz: Path, motivo: str = "automática") -> dict:
    nome = time.strftime("%Y-%m-%d_%H-%M-%S")
    dest = raiz / PASTA / nome
    k = 2
    while dest.exists():
        dest = raiz / PASTA / f"{nome}_{k}"; k += 1
    n, tam = 0, 0
    for f in _ficheiros(raiz):
        alvo = dest / f.relative_to(raiz)
        alvo.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(f, alvo)
        n += 1; tam += f.stat().st_size
    info = {"nome": dest.name, "motivo": motivo, "data": datetime.now().isoformat(timespec="seconds"), "ficheiros": n, "bytes": tam}
    (dest / INFO).write_text(json.dumps(info, ensure_ascii=False, indent=1), "utf-8")
    _ultima[str(raiz)] = time.time()
    podar(raiz)
    return info


def podar(raiz: Path):
    autos, manuais = [], []
    for d in _copias(raiz):
        (autos if _info(d).get("motivo", "automática") == "automática" else manuais).append(d)
    ficar = set(autos[:RECENTES]) | set(manuais[:MANUAIS])
    limite, dias = datetime.now() - timedelta(days=DIAS), set()
    for d in autos:   # a mais recente de cada dia, nos últimos DIAS
        try:
            data = datetime.strptime(d.name[:19], "%Y-%m-%d_%H-%M-%S")
        except ValueError:
            continue
        if data >= limite and data.date() not in dias:
            dias.add(data.date()); ficar.add(d)
    for d in autos + manuais:
        if d not in ficar:
            shutil.rmtree(d, ignore_errors=True)


def antes_de_gravar(caminho):
    """Chamada antes de gravar um ficheiro: faz uma cópia automática do projeto, se já for tempo."""
    if getattr(_a_copiar, "sim", False):
        return
    try:
        raiz = raiz_do_projeto(caminho)
        if not raiz:
            return
        agora = time.time()
        with _trava:
            ult = _ultima.get(str(raiz))
            if ult is None:   # a primeira vez nesta sessão: a data da cópia mais recente no disco
                c = _copias(raiz)
                ult = c[0].stat().st_mtime if c else 0
            if agora - ult < INTERVALO:
                _ultima[str(raiz)] = ult
                return
            _ultima[str(raiz)] = agora
        _a_copiar.sim = True
        try:
            fazer(raiz, "automática")
        finally:
            _a_copiar.sim = False
    except Exception:  # noqa: BLE001 (uma cópia falhada nunca impede a gravação)
        pass


def listar(raiz: Path) -> list[dict]:
    out = []
    for d in _copias(raiz):
        i = _info(d)
        out.append({"nome": d.name, "motivo": i.get("motivo", "automática"), "data": i.get("data") or d.name,
                    "ficheiros": i.get("ficheiros"), "bytes": i.get("bytes")})
    return out


def repor(raiz: Path, nome: str) -> dict:
    origem = raiz / PASTA / str(nome)
    if not nome or "/" in nome or "\\" in nome or ".." in nome or not origem.is_dir():
        raise ValueError(idioma.t("Essa cópia não existe."))
    antes = fazer(raiz, f"antes de repor {nome}")   # até um repor se pode desfazer
    n = 0
    for f in origem.rglob("*.json"):
        if f.name == INFO:
            continue
        alvo = raiz / f.relative_to(origem)
        alvo.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(f, alvo)
        n += 1
    return {"ok": True, "repostos": n, "copia_antes": antes["nome"]}
