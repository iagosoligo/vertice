"""
arrumar.py — "Juntar tudo na pasta do projeto".

Arrumação de cada projeto (a mesma para todos os projetos novos):

    <pasta do projeto>\\
        projeto.json, pontos.json, superficie.json, ...
        nuvens\\                 nuvens COPC do projeto (e os originais do afinamento)
        saidas\\                 DXF, CSV, KML, keypoints, ortomosaicos
        fotogrametria\\<voo>\\    voo.json, apoio.json, ... e trabalho\\ (ODM / Metashape)

Os projetos antigos podem ter coisas noutros sítios: nuvens em C:\\nuvem\\dados, saídas em
C:\\nuvem\\saidas\\projeto_<id>, pastas de trabalho da fotogrametria em C:\\nuvem\\fotogrametria ou em
%LOCALAPPDATA%\\ConsultopFotogrametria. Este módulo mostra primeiro o que vai mover (e quanto pesa)
e só depois move, em segundo plano. No fim, troca nos JSON do projeto os caminhos antigos pelos
novos (ortofoto da Superfície, resultados da fotogrametria...).

Uma pasta de saídas escolhida à mão neste computador ("Alterar...") não é mexida: foi uma escolha.
"""
import json
import os
import shutil
import threading
import time
from pathlib import Path

import projeto_dados
import idioma

PASTA_APP = Path(__file__).resolve().parent
RAIZ = PASTA_APP.parent
SAIDAS_ANTIGAS = RAIZ / "saidas"
NOMES_SYNC = ("onedrive", "google drive", "googledrive", "dropbox", "icloud", "sync", "mega")

ESTADOS = {}            # id do projeto -> estado do trabalho em curso / último
TRAVA = threading.Lock()


def tamanho(caminho: Path) -> int:
    if caminho.is_file():
        return caminho.stat().st_size
    total = 0
    for raiz, _, ficheiros in os.walk(caminho):
        for f in ficheiros:
            try:
                total += os.path.getsize(os.path.join(raiz, f))
            except OSError:
                pass
    return total


def _ficheiros_da_nuvem(nuvem: Path) -> list[Path]:
    """A nuvem e o que a acompanha (ficha .json, pontos, originais do afinamento)."""
    base = nuvem.name[: -len(".copc.laz")] if nuvem.name.endswith(".copc.laz") else nuvem.stem
    junto = [f for f in nuvem.parent.glob(base + ".*") if f.is_file()]
    orig = nuvem.parent / "originais" / nuvem.name
    if orig.is_file():
        junto.append(orig)
    return junto


def pastas_trabalho_antigas(pid: str, voo: str) -> list[Path]:
    bases = [RAIZ / "fotogrametria", Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "ConsultopFotogrametria"]
    return [b / pid / voo for b in bases]


def plano(pid: str) -> dict:
    """O que está fora da pasta do projeto e para onde iria."""
    pasta = projeto_dados.pasta(pid)
    ficha = json.loads((pasta / "projeto.json").read_text("utf-8"))
    itens, avisos = [], []
    # 1. nuvens que estão em C:\nuvem\dados
    outros = {}
    for outro in projeto_dados.ids():
        if outro != pid:
            try:
                for n in json.loads(projeto_dados.arq(outro, "projeto").read_text("utf-8")).get("nuvens", []):
                    outros.setdefault(n, []).append(outro)
            except (OSError, ValueError, AttributeError):
                pass
    for n in ficha.get("nuvens", []):
        if projeto_dados.onde_esta(pid, n) != "dados":
            continue
        f = projeto_dados.resolver_dado(n)
        partilha = outros.get(n, [])
        notas = ["também usada em: " + ", ".join(partilha)] if partilha else []
        copia = projeto_dados.pasta_nuvens(pid) / n
        if copia.is_file():       # o mesmo nome nas duas pastas: fica a mais recente, a outra vai para _substituidas
            notas.append(idioma.t("já há uma cópia na pasta do projeto: fica a de dados; a outra vai para nuvens\\_substituidas")
                         if f.stat().st_mtime > copia.stat().st_mtime else
                         idioma.t("já há uma cópia na pasta do projeto: fica a que já está no projeto; a outra vai para nuvens\\_substituidas"))
        itens.append({"tipo": "nuvem", "nome": n, "de": str(f.parent), "para": str(projeto_dados.pasta_nuvens(pid)),
                      "bytes": sum(x.stat().st_size for x in _ficheiros_da_nuvem(f)), "nota": "; ".join(notas)})
    # 2. saídas na pasta antiga (C:\nuvem\saidas\projeto_<id>)
    local = projeto_dados.saidas_locais().get(pid)
    antiga = SAIDAS_ANTIGAS / f"projeto_{pid}"
    if local:
        avisos.append(idioma.t("A pasta das saídas foi escolhida à mão neste computador ({pasta}) e fica onde está. "
                               "Para a trazer, use 'Dentro do projeto' na pasta das saídas.", pasta=local))
    elif antiga.is_dir() and any(antiga.iterdir()) and antiga.resolve() != (pasta / "saidas").resolve():
        itens.append({"tipo": "saidas", "nome": "Saídas (DXF, CSV, KML, keypoints...)", "de": str(antiga),
                      "para": str(pasta / "saidas"), "bytes": tamanho(antiga), "nota": ""})
    # 3. pastas de trabalho da fotogrametria fora do projeto
    base_voos = pasta / "fotogrametria"
    if base_voos.is_dir():
        for d in sorted(base_voos.iterdir()):
            if not (d / "voo.json").is_file():
                continue
            for velha in pastas_trabalho_antigas(pid, d.name):
                if velha.is_dir() and any(velha.iterdir()):
                    itens.append({"tipo": "fotogrametria", "nome": f"Fotogrametria · {d.name}", "de": str(velha),
                                  "para": str(d / "trabalho"), "bytes": tamanho(velha),
                                  "nota": idioma.t("pasta de trabalho do ODM/Metashape")})
                    break
    pesado = sum(i["bytes"] for i in itens if i["tipo"] == "fotogrametria")
    if pesado > 2e9 and any(s in str(pasta).lower() for s in NOMES_SYNC):
        avisos.append(idioma.t("O projeto parece estar numa pasta sincronizada ({pasta}). As pastas de trabalho da "
                               "fotogrametria somam {gb} GB: a sincronização vai demorar. Depois de trazer os "
                               "resultados, 'Limpar pasta de trabalho' (em Fotogrametria > Resultados) liberta a maior parte.",
                               pasta=pasta, gb=idioma.num(pesado / 1e9, 1)))
    return {"pasta": str(pasta), "itens": itens, "avisos": avisos, "bytes": sum(i["bytes"] for i in itens)}


def _mover(de: Path, para: Path):
    """Move uma pasta ou ficheiro; se o destino já existir, junta (o que vem por cima ganha)."""
    if de.is_file():
        para.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(de), str(para))
        return
    if not para.exists():
        para.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(de), str(para))
        return
    for f in de.iterdir():
        _mover(f, para / f.name)
    try:
        de.rmdir()
    except OSError:
        pass


def trocar_caminhos(pasta: Path, trocas: list[tuple[str, str]]) -> int:
    """Nos JSON do projeto (raiz e fotogrametria\\<voo>), troca caminhos antigos pelos novos."""
    def troca(v):
        if isinstance(v, str):
            for velho, novo in trocas:
                for a, b in ((velho, novo), (velho.replace("\\", "/"), novo.replace("\\", "/"))):
                    if v == a or v.startswith(a + os.sep) or v.startswith(a + "/") or v.startswith(a + "\\"):
                        return b + v[len(a):]
            return v
        if isinstance(v, list):
            return [troca(x) for x in v]
        if isinstance(v, dict):
            return {k: troca(x) for k, x in v.items()}
        return v
    mudados = 0
    for arq in list(pasta.glob("*.json")) + list(pasta.glob("fotogrametria/*/*.json")):
        try:
            d = json.loads(arq.read_text("utf-8"))
        except (OSError, ValueError):
            continue
        novo = troca(d)
        if novo != d:
            arq.write_text(json.dumps(novo, ensure_ascii=False, indent=1), "utf-8")
            mudados += 1
    return mudados


def estado(pid):
    with TRAVA:
        return dict(ESTADOS.get(pid) or {"estado": "livre"})


def iniciar(pid: str, tipos=None) -> tuple[int, dict]:
    with TRAVA:
        if (ESTADOS.get(pid) or {}).get("estado") == "a_mover":
            return 409, {"erro": idioma.t("Já está a arrumar este projeto.")}
    p = plano(pid)
    itens = [i for i in p["itens"] if not tipos or i["tipo"] in tipos]
    if not itens:
        return 200, {"ok": True, "nada": True}
    total = sum(i["bytes"] for i in itens) or 1
    with TRAVA:
        ESTADOS[pid] = {"estado": "a_mover", "feito": 0, "total": total, "atual": "", "erros": [], "inicio": time.time()}

    def correr():
        pasta = Path(p["pasta"])
        trocas, feito = [], 0
        for i in itens:
            with TRAVA:
                ESTADOS[pid]["atual"] = i["nome"]
            try:
                if i["tipo"] == "nuvem":
                    origem = Path(i["de"]) / i["nome"]
                    copia = Path(i["para"]) / i["nome"]
                    if copia.is_file():
                        guarda = Path(i["para"]) / "_substituidas"
                        perde = copia if origem.stat().st_mtime > copia.stat().st_mtime else origem
                        for f in _ficheiros_da_nuvem(perde):
                            _mover(f, guarda / (f.name if f.parent.name != "originais" else "originais/" + f.name))
                        if perde is copia:              # a de dados é a mais recente: vai para o projeto
                            for f in _ficheiros_da_nuvem(origem):
                                _mover(f, Path(i["para"]) / (f.name if f.parent.name != "originais" else "originais/" + f.name))
                        projeto_dados.limpar_cache_dados()
                    else:
                        cod, r = projeto_dados.levar_nuvem(pid, i["nome"])
                        if cod != 200:
                            raise RuntimeError(r.get("erro"))
                elif i["tipo"] == "saidas":
                    _mover(Path(i["de"]), Path(i["para"]))
                    trocas.append((i["de"], i["para"]))
                    ficha = json.loads((pasta / "projeto.json").read_text("utf-8"))
                    ficha["saidas"] = "saidas"
                    (pasta / "projeto.json").write_text(json.dumps(ficha, ensure_ascii=False, indent=1), "utf-8")
                else:
                    _mover(Path(i["de"]), Path(i["para"]))
                    trocas.append((i["de"], i["para"]))
                    try:                                   # a pasta do projeto antiga, se ficou vazia
                        Path(i["de"]).parent.rmdir()
                    except OSError:
                        pass
            except Exception as e:
                with TRAVA:
                    ESTADOS[pid]["erros"].append(f"{i['nome']}: {e}")
            feito += i["bytes"]
            with TRAVA:
                ESTADOS[pid]["feito"] = feito
        mudados = trocar_caminhos(pasta, trocas) if trocas else 0
        projeto_dados.limpar_cache_dados()
        with TRAVA:
            ESTADOS[pid].update(estado="erro" if ESTADOS[pid]["erros"] else "concluido", fim=time.time(),
                                atual="", jsons_corrigidos=mudados)

    threading.Thread(target=correr, daemon=True).start()
    return 200, {"ok": True}
