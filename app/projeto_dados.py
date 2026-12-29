"""
projeto_dados.py — Onde vivem os dados de cada projeto e a base de pontos do projeto
====================================================================================
Cada projeto é uma pasta autocontida (fácil de copiar ou guardar):

  projetos\\<id>\\projeto.json      nome, nuvens (pela ordem das camadas), camadas, datas
  projetos\\<id>\\pontos.json       base de pontos: pickados e importados (com .bak)
  projetos\\<id>\\superficie.json   superfície (TIN e edições)
  projetos\\<id>\\orto.json         ortofoto escolhida
  projetos\\<id>\\grupos.json       grupos de pontos (ver grupos.py)
  projetos\\<id>\\importados\\       cópia de cada CSV importado
  projetos\\_apagados\\              projetos apagados (por segurança; pode esvaziar-se à mão)

As nuvens continuam em dados\\ (são grandes e podem ser usadas por vários projetos)
e as saídas (keypoints, plantas) em saidas\\projeto_<id>\\.

Até à versão anterior, os ficheiros ficavam soltos em projetos\\ (<id>.json,
<id>.pontos.json...). migrar() passa-os para as pastas; corre sempre que o servidor arranca.

Cada ponto da base: {num, x, y, z, desc, nuvem, origem, fonte, exportado}
  nuvem   ficheiro onde foi pickado ("" se veio de fora)
  origem  Drone, SLAM, GNSS... (ver biblioteca.py)
  fonte   "" para pickados; "csv:<nome do ficheiro>" para importados
"""

from __future__ import annotations

import json
import os
import re
import shutil
import threading
import time
from datetime import datetime
from pathlib import Path
import idioma

PASTA_APP = Path(__file__).resolve().parent
RAIZ = PASTA_APP.parent
PROJETOS = RAIZ / "projetos"
DADOS = RAIZ / "dados"
APAGADOS = PROJETOS / "_apagados"
SAIDAS = RAIZ / "saidas"
# projetos criados noutras pastas (ex.: no Sync): id -> pasta do projeto. Fica ao lado dos dados
# (e não na pasta app) para sobreviver às atualizações. O ponto no nome impede que seja tomado por um projeto.
EXTERNOS = PROJETOS / "externos.topo.json"
# pasta das saídas escolhida NESTE computador: id -> caminho. Fica local (e não no projeto.json, que pode estar
# numa drive partilhada) porque um caminho como D:\\Entregas não existe nos outros computadores.
SAIDAS_LOCAIS = PROJETOS / "saidas.topo.json"
ID_VALIDO = re.compile(r"^[a-z0-9_-]{1,80}$")

FICHEIROS = {"projeto": "projeto.json", "pontos": "pontos.json",
             "superficie": "superficie.json", "orto": "orto.json", "grupos": "grupos.json"}
ANTIGOS = {"projeto": "{pid}.json", "pontos": "{pid}.pontos.json",
           "superficie": "{pid}.superficie.json", "orto": "{pid}.orto.json"}


def agora():
    return datetime.now().isoformat(timespec="minutes")


def _ler_json(arq, padrao):
    for vez in range(20):
        try:
            return json.loads(Path(arq).read_text("utf-8"))
        except PermissionError:   # no Windows, no instante em que outro pedido troca o ficheiro: não é "vazio"
            if vez < 19:
                time.sleep(0.025)
        except (OSError, ValueError):
            return padrao
    return padrao


def _gravar_json(arq: Path, dados):
    __import__("copias").antes_de_gravar(arq)   # cópia de segurança automática do projeto (copias.py)
    arq.parent.mkdir(parents=True, exist_ok=True)
    # temporário próprio de cada pedido: dois ao mesmo tempo (ao abrir a página) não se atropelam
    tmp = arq.with_name(f"{arq.name}.{threading.get_ident()}.tmp")
    try:
        tmp.write_text(json.dumps(dados, ensure_ascii=False, indent=2), "utf-8")
        for vez in range(20):
            try:
                os.replace(tmp, arq)
                return
            except PermissionError:   # no Windows, enquanto outro pedido (ou o antivírus) lê o ficheiro
                if vez == 19:
                    raise
                time.sleep(0.025)
    finally:
        tmp.unlink(missing_ok=True)


# ---------------------------------------------------------------- caminhos
def id_de(nome: str) -> str:
    """Nome do projeto -> id da pasta (sem acentos nem espaços), como o nome_seguro do processar.py."""
    import unicodedata
    sem_acento = unicodedata.normalize("NFKD", nome).encode("ascii", "ignore").decode()
    return (re.sub(r"[^A-Za-z0-9_-]+", "_", sem_acento).strip("_").lower() or "projeto")[:80]


def valido(pid) -> bool:
    return bool(ID_VALIDO.match(str(pid or "")))


def externos() -> dict:
    d = _ler_json(EXTERNOS, {})
    return {k: v for k, v in d.items() if valido(k) and isinstance(v, str)} if isinstance(d, dict) else {}


def _gravar_externos(d: dict) -> None:
    _gravar_json(EXTERNOS, d)


def registar(pid: str, pasta_projeto: Path) -> None:
    d = externos()
    d[pid] = str(pasta_projeto)
    _gravar_externos(d)
    limpar_cache_dados()


def desregistar(pid: str) -> None:
    d = externos()
    if d.pop(pid, None) is not None:
        _gravar_externos(d)
    limpar_cache_dados()


def pasta(pid) -> Path | None:
    if not valido(pid):
        return None
    ext = externos().get(pid)
    return Path(ext) if ext else PROJETOS / pid


def saidas_locais() -> dict:
    d = _ler_json(SAIDAS_LOCAIS, {})
    return {k: v for k, v in d.items() if valido(k) and isinstance(v, str) and v} if isinstance(d, dict) else {}


def definir_saidas_locais(pid: str, caminho: str | None) -> None:
    d = saidas_locais()
    if caminho:
        d[pid] = caminho
    else:
        d.pop(pid, None)
    _gravar_json(SAIDAS_LOCAIS, d)


def pasta_saidas(pid) -> Path | None:
    """Onde vão os DXF, KML, keypoints... do projeto. Por ordem:
    1. a pasta escolhida neste computador (saidas.topo.json);
    2. o "saidas" do projeto.json: relativo = dentro da pasta do projeto (o normal, vale em qualquer computador);
    3. projetos antigos, sem nada disto: saidas\\projeto_<id>."""
    p = pasta(pid)
    if not p:
        return None
    local = saidas_locais().get(pid)
    if local:
        return Path(local)
    ficha = _ler_json(p / FICHEIROS["projeto"], {})
    s = ficha.get("saidas") if isinstance(ficha, dict) else None
    if isinstance(s, str) and s.strip():
        c = Path(s)
        if not c.is_absolute():
            return p / c
        # caminho completo gravado por uma versão anterior: só serve se existir neste computador
        return c if c.exists() or c.parent.exists() else p / "saidas"
    return SAIDAS / f"projeto_{pid}"


def nome_pasta_saidas(pid) -> str | None:
    """Prefixo do endereço /saidas/... quando as saídas estão na pasta antiga; senão None."""
    s = pasta_saidas(pid)
    return f"projeto_{pid}" if s and s == SAIDAS / f"projeto_{pid}" else None


def arq(pid, tipo: str) -> Path | None:
    p = pasta(pid)
    return p / FICHEIROS[tipo] if p else None


def pasta_importados(pid) -> Path | None:
    p = pasta(pid)
    return p / "importados" if p else None


def existe(pid) -> bool:
    a = arq(pid, "projeto")
    return bool(a and a.is_file())


def ids() -> list[str]:
    achados = set()
    if PROJETOS.is_dir():
        achados |= {d.name for d in PROJETOS.iterdir()
                    if d.is_dir() and valido(d.name) and (d / FICHEIROS["projeto"]).is_file()}
    for pid, p in externos().items():      # projetos noutras pastas (se a pasta sumiu, não aparecem)
        if (Path(p) / FICHEIROS["projeto"]).is_file():
            achados.add(pid)
    return sorted(achados)


# ---------------------------------------------------------------- migração
def migrar() -> list[str]:
    """Passa os projetos do formato antigo (ficheiros soltos) para pastas. Devolve os ids migrados."""
    if not PROJETOS.is_dir():
        return []
    migrados = []
    for f in PROJETOS.glob("*.json"):
        pid = f.stem
        if "." in pid or not valido(pid) or not isinstance(_ler_json(f, None), dict):
            continue                       # regras.topo.json, biblioteca.topo.json, <id>.pontos.json...
        destino = PROJETOS / pid
        if (destino / FICHEIROS["projeto"]).exists():
            continue                       # já migrado (não mexe)
        destino.mkdir(parents=True, exist_ok=True)
        for tipo, antigo in ANTIGOS.items():
            origem = PROJETOS / antigo.format(pid=pid)
            for sufixo in ("", ".bak"):
                o = origem.with_name(origem.name + sufixo)
                if o.exists():
                    os.replace(o, destino / (FICHEIROS[tipo] + sufixo))
        pts = destino / FICHEIROS["pontos"]
        if pts.is_file():                  # pontos antigos: nuvem e origem em campos próprios
            d = ler_pontos(pid)
            _gravar_json(pts, {k: v for k, v in d.items()})
        migrados.append(pid)
    return migrados


def apagar(pid) -> Path | None:
    """Não apaga de vez: move a pasta para projetos\\_apagados\\<id>_<data>."""
    p = pasta(pid)
    if not p or not p.is_dir():
        return None
    # um projeto noutra pasta fica no mesmo sítio (pasta _apagados ao lado dele), sem sair do disco/Sync
    base = p.parent / "_apagados" if pid in externos() else APAGADOS
    base.mkdir(parents=True, exist_ok=True)
    destino = base / f"{pid}_{datetime.now():%Y%m%d_%H%M%S}"
    shutil.move(str(p), str(destino))
    desregistar(pid)
    definir_saidas_locais(pid, None)
    return destino


# ---------------------------------------------------------------- base de pontos
ORIGEM_POR_TIPO = {"drone": "Drone", "mls": "SLAM", "tls": "LiDAR estático"}


def origem_pelo_tipo(nuvem: str) -> str:
    """Origem sugerida pelo tipo com que a nuvem foi processada (dados\\<nuvem>.json)."""
    if not str(nuvem).endswith(".copc.laz"):
        return ""
    ficha = _ler_json(resolver_dado(str(nuvem)[: -len(".copc.laz")] + ".json"), {})
    return ORIGEM_POR_TIPO.get(ficha.get("tipo") if isinstance(ficha, dict) else None, "")


def normalizar(d: dict) -> bool:
    """Pontos de versões antigas: o campo "origem" tinha o nome da nuvem. Passa-o para "nuvem"
    e põe na origem o tipo associado a essa nuvem. Devolve True se mudou alguma coisa."""
    mudou = False
    for p in d["pontos"] + [q for l in d["arquivo"] for q in l.get("pontos", [])]:
        if "nuvem" in p:
            continue
        n = p.get("origem") or ""
        if n and n not in d["origens"]:
            d["origens"][n] = origem_pelo_tipo(n)
        p["nuvem"], p["origem"] = n, d["origens"].get(n, "") if n else ""
        p.setdefault("fonte", "")
        mudou = True
    return mudou


def ler_pontos(pid) -> dict:
    d = _ler_json(arq(pid, "pontos"), {}) if valido(pid) else {}
    if not isinstance(d, dict):
        d = {}
    d.setdefault("pontos", [])
    d.setdefault("arquivo", [])
    d.setdefault("origens", {})
    normalizar(d)
    return d


def gravar_pontos(pid, dados: dict):
    a = arq(pid, "pontos")
    if a.is_file() and a.stat().st_size > 0:
        shutil.copy2(a, a.with_name(a.name + ".bak"))
    _gravar_json(a, {"proximoNumero": dados.get("proximoNumero"),
                     "pontos": dados.get("pontos", []),
                     "arquivo": dados.get("arquivo") if isinstance(dados.get("arquivo"), list) else [],
                     "origens": dados.get("origens") if isinstance(dados.get("origens"), dict) else {},
                     "gravado_em": agora()})


def nome_fonte(fonte: str) -> str:
    return fonte[4:] if fonte.startswith("csv:") else "Pickados no visualizador"


def resumo_pontos(pid) -> dict:
    d = ler_pontos(pid)
    por_origem, por_fonte, origens_fonte = {}, {}, {}
    for p in d["pontos"]:
        o = p.get("origem") or "Sem origem"
        f = p.get("fonte") or ""
        por_origem[o] = por_origem.get(o, 0) + 1
        por_fonte[f] = por_fonte.get(f, 0) + 1
        origens_fonte.setdefault(f, set()).add(p.get("origem") or "")
    fontes = [{"fonte": f, "nome": nome_fonte(f), "pontos": n,
               "origem": next(iter(origens_fonte[f])) if len(origens_fonte[f]) == 1 else None}
              for f, n in por_fonte.items()]
    fontes.sort(key=lambda x: (x["fonte"] != "", x["nome"].lower()))
    arquivados = sum(len(l.get("pontos", [])) for l in d["arquivo"])
    return {"total": len(d["pontos"]), "arquivados": arquivados,
            "por_origem": dict(sorted(por_origem.items(), key=lambda x: -x[1])), "fontes": fontes}


# ---------------------------------------------------------------- importar CSV
def _numero(t: str):
    """Números só com algarismos ficam como número (como os do picker); os outros ficam texto."""
    t = t.strip()
    return int(t) if t.isdigit() else t


def ler_csv(texto: str, formato: str = "PENZD") -> tuple[list[dict], list[str]]:
    """Lê P,E,N,Z,D ou P,N,E,Z,D. Separador automático: tabulação, ponto e vírgula, vírgula ou espaços.
    Linhas só com 3 colunas (E,N,Z; ou N,E,Z no formato PNEZD), como os keypoints, levam números K1, K2… e a descrição KP.
    Devolve (pontos, avisos)."""
    linhas = [l for l in texto.replace("\ufeff", "").splitlines() if l.strip()]
    if not linhas:
        return [], ["O ficheiro está vazio."]
    a = linhas[0]
    sep = "\t" if "\t" in a else ";" if ";" in a else ("," if len(a.split(",")) >= 3 else None)
    pontos, ignoradas, cabecalho, sem_numero = [], 0, False, 0

    def num(t):
        return float(str(t).strip().replace(",", ".")) if sep != "," else float(str(t).strip())

    for i, l in enumerate(linhas):
        c = l.split(sep) if sep else l.split()
        if len(c) == 3:   # E,N,Z sem número (keypoints): K1, K2…
            try:
                v1, v2, z = num(c[0]), num(c[1]), num(c[2])
            except ValueError:
                if i == 0:
                    cabecalho = True
                else:
                    ignoradas += 1
                continue
            e, n = (v1, v2) if formato == "PENZD" else (v2, v1)
            sem_numero += 1
            pontos.append({"num": f"K{sem_numero}", "x": e, "y": n, "z": z, "desc": "KP"})
            continue
        if len(c) < 4:
            ignoradas += 1
            continue
        try:
            v1, v2, z = num(c[1]), num(c[2]), num(c[3])
        except ValueError:
            if i == 0:
                cabecalho = True
            else:
                ignoradas += 1
            continue
        e, n = (v1, v2) if formato == "PENZD" else (v2, v1)
        desc = (sep.join(c[4:]) if sep else " ".join(c[4:])).strip()
        pontos.append({"num": _numero(c[0]), "x": e, "y": n, "z": z, "desc": desc})
    avisos = []
    if cabecalho:
        avisos.append(idioma.t("A primeira linha parece um cabeçalho e foi ignorada."))
    if ignoradas:
        avisos.append(idioma.t("1 linha não foi lida (formato inválido).") if ignoradas == 1
                      else idioma.t("{n} linhas não foram lidas (formato inválido).", n=ignoradas))
    if sem_numero:
        avisos.append(idioma.t("1 ponto só com E,N,Z ficou com números K1… e a descrição KP (como os keypoints).") if sem_numero == 1
                      else idioma.t("{n} pontos só com E,N,Z ficaram com números K1… e a descrição KP (como os keypoints).", n=sem_numero))
    return pontos, avisos


def importar_csv(pid, pedido: dict) -> tuple[int, dict]:
    """pedido: {texto, nome, formato, origem, repetidos: ignorar|substituir|renumerar, simular}"""
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    texto = pedido.get("texto")
    if not isinstance(texto, str) or not texto.strip():
        return 400, {"erro": idioma.t("O ficheiro está vazio.")}
    nome = Path(str(pedido.get("nome") or "pontos.csv")).name
    formato = "PNEZD" if pedido.get("formato") == "PNEZD" else "PENZD"
    origem = str(pedido.get("origem") or "").strip()
    repetidos = pedido.get("repetidos") if pedido.get("repetidos") in ("ignorar", "substituir", "renumerar") else "ignorar"

    novos, avisos = ler_csv(texto, formato)
    if not novos:
        return 400, {"erro": idioma.t("Não encontrei pontos válidos. O formato esperado é P,E,N,Z,D (ou P,N,E,Z,D)."), "avisos": avisos}

    d = ler_pontos(pid)
    existentes = {str(p["num"]): i for i, p in enumerate(d["pontos"])}
    dentro = {}
    for p in novos:                                   # repetidos dentro do próprio ficheiro
        dentro[str(p["num"])] = dentro.get(str(p["num"]), 0) + 1
    rep_ficheiro = sum(n - 1 for n in dentro.values() if n > 1)
    rep_projeto = sum(1 for p in novos if str(p["num"]) in existentes)

    xs, ys, zs = [p["x"] for p in novos], [p["y"] for p in novos], [p["z"] for p in novos]
    previa = {"lidos": len(novos), "repetidos_no_projeto": rep_projeto, "repetidos_no_ficheiro": rep_ficheiro,
              "amostra": novos[:8], "avisos": avisos,
              "extensao": {"e": [min(xs), max(xs)], "n": [min(ys), max(ys)], "z": [min(zs), max(zs)]}}
    if pedido.get("simular"):
        return 200, previa

    fontes = {p.get("fonte") for p in d["pontos"]}
    fonte, k = "csv:" + nome, 2
    while fonte in fontes:                            # o mesmo ficheiro importado outra vez
        fonte, k = f"csv:{nome} ({k})", k + 1
    usados = set(existentes)
    proximo = max([p["num"] for p in d["pontos"] if isinstance(p["num"], int)] + [0]) + 1
    resultado = {"acrescentados": 0, "substituidos": 0, "ignorados": 0, "renumerados": 0}
    for p in novos:
        ponto = {**p, "nuvem": "", "origem": origem, "fonte": fonte, "exportado": False}
        chave = str(p["num"])
        if chave in usados:
            no_projeto = chave in existentes          # repetido dentro do ficheiro: número novo sempre
            if no_projeto and repetidos == "ignorar":
                resultado["ignorados"] += 1
                continue
            if no_projeto and repetidos == "substituir" and existentes[chave] is not None:
                d["pontos"][existentes[chave]] = ponto
                existentes[chave] = None              # só se substitui uma vez
                resultado["substituidos"] += 1
                continue
            while str(proximo) in usados:             # renumerar (ou repetido dentro do ficheiro)
                proximo += 1
            ponto["num"] = proximo
            ponto["desc"] = (ponto["desc"] + f" (era {chave})").strip()
            resultado["renumerados"] += 1
            chave = str(proximo)
        usados.add(chave)
        d["pontos"].append(ponto)
        resultado["acrescentados"] += 1
    gravar_pontos(pid, d)

    # guarda uma cópia do ficheiro tal como veio
    pi = pasta_importados(pid)
    pi.mkdir(parents=True, exist_ok=True)
    copia = pi / f"{datetime.now():%Y%m%d_%H%M%S}_{re.sub(r'[^\w.-]+', '_', nome)}"
    copia.write_text(texto, "utf-8")
    return 200, {**previa, **resultado, "fonte": fonte, "copia": copia.name}


def remover_fonte(pid, fonte: str) -> tuple[int, dict]:
    """Tira da base todos os pontos de uma importação (os pickados não se removem por aqui)."""
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    if not str(fonte).startswith("csv:"):
        return 400, {"erro": idioma.t("Só se podem apagar pontos importados.")}
    d = ler_pontos(pid)
    antes = len(d["pontos"])
    d["pontos"] = [p for p in d["pontos"] if p.get("fonte") != fonte]
    gravar_pontos(pid, d)
    return 200, {"removidos": antes - len(d["pontos"])}


def mudar_origem_fonte(pid, fonte: str, origem: str) -> tuple[int, dict]:
    """Muda a origem de todos os pontos de uma fonte (ex.: um CSV importado como GNSS que era estação)."""
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    if not str(fonte).startswith("csv:"):
        return 400, {"erro": idioma.t("A origem dos pontos pickados muda-se por nuvem, no visualizador.")}
    d = ler_pontos(pid)
    n = 0
    for p in d["pontos"]:
        if (p.get("fonte") or "") == (fonte or ""):
            p["origem"] = str(origem or "").strip()
            n += 1
    gravar_pontos(pid, d)
    return 200, {"alterados": n}


# ---------------------------------------------------------------- grupos de pontos
def ler_grupos(pid) -> list[dict]:
    d = _ler_json(arq(pid, "grupos"), {}) if valido(pid) else {}
    return d.get("grupos", []) if isinstance(d, dict) and isinstance(d.get("grupos"), list) else []


def _contagens(pid, lista):
    import grupos as G
    pontos = ler_pontos(pid)["pontos"]
    m = G.avaliar(pontos, lista)
    nomes = {g["id"]: g["nome"] for g in lista}
    return {"total": len(pontos),
            "grupos": [{**g, "pontos": len(m.get(g["id"], [])), "resumo": G.resumo_criterios(g, nomes)} for g in lista]}


def grupos_api(pid) -> tuple[int, dict]:
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    return 200, _contagens(pid, ler_grupos(pid))


def gravar_grupos(pid, lista) -> tuple[int, dict]:
    import grupos as G
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    limpos, erro = G.limpar(lista)
    if erro:
        return 400, {"erro": erro}
    a = arq(pid, "grupos")
    if a.is_file():
        shutil.copy2(a, a.with_name(a.name + ".bak"))
    _gravar_json(a, {"grupos": limpos, "gravado_em": agora()})
    return 200, _contagens(pid, limpos)


def previa_grupo(pid, grupo: dict, outros: list[dict]) -> tuple[int, dict]:
    """Conta e mostra alguns pontos de um grupo ainda por gravar (enquanto se edita)."""
    import grupos as G
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    lista = [g for g in (outros or []) if isinstance(g, dict) and g.get("id") != grupo.get("id")] + [grupo]
    if G.ciclos(lista):
        return 200, {"pontos": 0, "amostra": [], "aviso": idioma.t("Este grupo acaba por se incluir a si próprio.")}
    pontos = ler_pontos(pid)["pontos"]
    idx = G.avaliar(pontos, lista).get(grupo.get("id"), [])
    amostra = [{k: pontos[i].get(k) for k in ("num", "x", "y", "z", "desc", "origem", "fonte")} for i in idx[:12]]
    r = {"pontos": len(idx), "total": len(pontos), "amostra": amostra}
    if grupo.get("todos"):          # o visualizador quer selecionar todos (grupo ainda por guardar)
        r["numeros"] = [str(pontos[i]["num"]) for i in idx]
    return 200, r


def membros_grupos(pid) -> tuple[int, dict]:
    """{id do grupo: [números]} para o picker e a Superfície."""
    import grupos as G
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    lista = ler_grupos(pid)
    pontos = ler_pontos(pid)["pontos"]
    m = G.avaliar(pontos, lista)
    return 200, {"grupos": [{"id": g["id"], "nome": g["nome"], "mostrar_como": g.get("mostrar_como"), "cor": g.get("cor"),
                             "estilo_ponto": g.get("estilo_ponto"), "estilo_etiqueta": g.get("estilo_etiqueta"), "camada": g.get("camada"),
                             "numeros": [str(pontos[i]["num"]) for i in m.get(g["id"], [])]} for g in lista]}


def _pontos_do_grupo(pid, gid):
    import grupos as G
    lista = ler_grupos(pid)
    if not any(g["id"] == gid for g in lista):
        return None, None
    d = ler_pontos(pid)
    return d, G.avaliar(d["pontos"], lista).get(gid, [])


def csv_grupo(pid, gid, formato="PENZD") -> tuple[int, dict]:
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d, idx = _pontos_do_grupo(pid, gid)
    if d is None:
        return 404, {"erro": idioma.t("Grupo não encontrado.")}
    linhas = []
    for i in idx:
        p = d["pontos"][i]
        en = [f"{float(p['x']):.3f}", f"{float(p['y']):.3f}"]
        if formato == "PNEZD":
            en.reverse()
        linhas.append(",".join([str(p["num"]), *en, f"{float(p['z']):.3f}", str(p.get("desc") or "").replace(",", " ")]))
    return 200, {"texto": "\r\n".join(linhas) + "\r\n", "pontos": len(idx)}


def origem_grupo(pid, gid, origem: str) -> tuple[int, dict]:
    """Muda a origem de todos os pontos de um grupo (ex.: um CSV de GNSS que tinha pontos de estação)."""
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d, idx = _pontos_do_grupo(pid, gid)
    if d is None:
        return 404, {"erro": idioma.t("Grupo não encontrado.")}
    for i in idx:
        d["pontos"][i]["origem"] = str(origem or "").strip()
    gravar_pontos(pid, d)
    return 200, {"alterados": len(idx)}


def verificar_pontos(pid, pedido: dict | None = None) -> tuple[int, dict]:
    import biblioteca
    import grupos as G
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    pedido = pedido or {}

    def num(chave, padrao, lo, hi):
        try:
            return min(max(float(pedido.get(chave, padrao)), lo), hi)
        except (TypeError, ValueError):
            return padrao
    lib, _ = biblioteca.ler()
    pontos = ler_pontos(pid)["pontos"]
    itens = G.verificar(pontos, biblioteca.expandir(lib), num("tolerancia", 0.02, 0.001, 1.0),
                        num("desnivel", 2.0, 0.1, 100.0), num("raio", 15.0, 1.0, 500.0))
    return 200, {"total": len(pontos), "itens": itens}


# ---------------------------------------------------------------- várias superfícies por projeto
# projetos\<id>\superficies\indice.json   { superficies: [{ id, nome, estilo, visivel, perfil }], edicao, terreno }
# projetos\<id>\superficies\<sup>.json    uma superfície (pontos, triângulos, arestas fixas, definições das curvas)
# projetos\<id>\obra.json                 estradas, rotundas, ligações, perfis e polígono dos volumes (são da obra,
#                                         não de uma superfície)
# Os projetos antigos tinham uma só superficie.json com tudo: passa a superficies\terreno.json + obra.json.
OBRA_CHAVES = ("estradas", "rotundas", "ligacoes", "perfis", "poligono_volumes", "desenho", "drenagem", "ajustes")   # desenho: linhas CAD
ID_SUP = re.compile(r"^[a-z0-9_-]{1,60}$")


def pasta_sups(pid) -> Path:
    return pasta(pid) / "superficies"


def arq_sup(pid, sid) -> Path | None:
    return pasta_sups(pid) / f"{sid}.json" if valido(pid) and ID_SUP.match(str(sid or "")) else None


def arq_obra(pid) -> Path:
    return pasta(pid) / "obra.json"


def _arq_indice(pid) -> Path:
    return pasta_sups(pid) / "indice.json"


def migrar_superficies(pid):
    """superficie.json antiga -> superficies\\terreno.json + obra.json (uma vez)."""
    if not valido(pid) or _arq_indice(pid).is_file():
        return
    antiga = arq(pid, "superficie")
    indice = {"superficies": [], "edicao": None, "terreno": None}
    if antiga.is_file():
        d = _ler_json(antiga, {})
        obra = {k: d.pop(k) for k in OBRA_CHAVES if k in d}
        if obra and not arq_obra(pid).is_file():
            _gravar_json(arq_obra(pid), obra)
        _gravar_json(arq_sup(pid, "terreno"), d)
        os.replace(antiga, antiga.with_name("superficie.antiga.json"))
        indice = {"superficies": [{"id": "terreno", "nome": idioma.t("Superfície {n}", n=1), "estilo": {}, "visivel": True}],
                  "edicao": "terreno", "terreno": "terreno"}
    _gravar_json(_arq_indice(pid), indice)


def ler_indice_sups(pid) -> dict:
    migrar_superficies(pid)
    d = _ler_json(_arq_indice(pid), {})
    d.setdefault("superficies", [])
    ids = [s["id"] for s in d["superficies"]]
    if d.get("edicao") not in ids:
        d["edicao"] = ids[0] if ids else None
    if d.get("terreno") not in ids:
        d["terreno"] = ids[0] if ids else None
    return d


def gravar_indice_sups(pid, d: dict):
    _gravar_json(_arq_indice(pid), {"superficies": d.get("superficies", []), "edicao": d.get("edicao"),
                                    "terreno": d.get("terreno"), "gravado_em": agora()})


def sup_em_edicao(pid, pedida=None) -> str:
    """Superfície a abrir no editor. Pedida e válida: passa a ser a de edição. Sem nenhuma: cria a "Superfície 1"."""
    d = ler_indice_sups(pid)
    ids = [s["id"] for s in d["superficies"]]
    if pedida and pedida in ids:
        if d["edicao"] != pedida:
            d["edicao"] = pedida
            gravar_indice_sups(pid, d)
        return pedida
    if not ids:
        d["superficies"] = [{"id": "terreno", "nome": idioma.t("Superfície {n}", n=1), "estilo": {}, "visivel": True}]
        d["edicao"] = d["terreno"] = "terreno"
        gravar_indice_sups(pid, d)
        return "terreno"
    return d["edicao"]


def sup_terreno(pid) -> str | None:
    return ler_indice_sups(pid).get("terreno")


def ler_obra(pid) -> dict:
    d = _ler_json(arq_obra(pid), {}) if valido(pid) else {}
    return d if isinstance(d, dict) else {}


def tem_superficie(pid) -> bool:
    return any((arq_sup(pid, s["id"]) or Path("/nao")).is_file() for s in ler_indice_sups(pid)["superficies"])


def lista_sups(pid) -> dict:
    d = ler_indice_sups(pid)
    out = []
    for s in d["superficies"]:
        a = arq_sup(pid, s["id"])
        info = {"pontos": 0, "triangulos": 0, "existe": False}
        if a and a.is_file():
            dd = _ler_json(a, {})
            info = {"pontos": len(dd.get("pontos", [])), "triangulos": len(dd.get("triangulos", [])), "existe": True}
        out.append({**s, **info})
    return {"superficies": out, "edicao": d["edicao"], "terreno": d["terreno"]}


def _id_livre_sup(d, nome):
    """id livre para uma superfície nova (não confundir com _id_livre, dos projetos)."""
    import unicodedata
    base = re.sub(r"[^a-z0-9]+", "_", unicodedata.normalize("NFKD", nome).encode("ascii", "ignore").decode().lower()).strip("_")[:40] or "superficie"
    ids, sid, k = {s["id"] for s in d["superficies"]}, base, 2
    while sid in ids:
        sid, k = f"{base}_{k}", k + 1
    return sid


def nova_sup(pid, nome, copiar_de=None) -> tuple[int, dict]:
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    nome = str(nome or "").strip() or "Nova superfície"
    d = ler_indice_sups(pid)
    if any(s["nome"].lower() == nome.lower() for s in d["superficies"]):
        return 409, {"erro": idioma.t("Já existe uma superfície chamada “{nome}”.", nome=nome)}
    sid = _id_livre_sup(d, nome)
    estilo = {}
    if copiar_de:
        origem = arq_sup(pid, copiar_de)
        if not origem or not origem.is_file():
            return 404, {"erro": idioma.t("Superfície a copiar não encontrada.")}
        shutil.copy2(origem, arq_sup(pid, sid))
        estilo = next((dict(s.get("estilo") or {}) for s in d["superficies"] if s["id"] == copiar_de), {})
    d["superficies"].append({"id": sid, "nome": nome, "estilo": estilo, "visivel": True})
    gravar_indice_sups(pid, d)
    return 200, {"id": sid}


def gravar_meta_sups(pid, pedido) -> tuple[int, dict]:
    """Nomes, estilos, visibilidade, perfil, ordem e superfície do terreno (não mexe nos ficheiros)."""
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = ler_indice_sups(pid)
    novos = pedido.get("superficies")
    if isinstance(novos, list):
        por_id = {s["id"]: s for s in d["superficies"]}
        lista, nomes = [], set()
        for s in novos:
            if not isinstance(s, dict) or s.get("id") not in por_id:
                continue
            nome = str(s.get("nome") or por_id[s["id"]]["nome"]).strip()
            if nome.lower() in nomes:
                return 409, {"erro": idioma.t("Há duas superfícies chamadas “{nome}”.", nome=nome)}
            nomes.add(nome.lower())
            lista.append({"id": s["id"], "nome": nome, "estilo": s.get("estilo") if isinstance(s.get("estilo"), dict) else {},
                          "visivel": bool(s.get("visivel", True)), "perfil": bool(s.get("perfil", False))})
        for s in d["superficies"]:   # as que não vieram ficam no fim (não se perdem)
            if s["id"] not in {x["id"] for x in lista}:
                lista.append(s)
        d["superficies"] = lista
    if pedido.get("terreno") in {s["id"] for s in d["superficies"]}:
        d["terreno"] = pedido["terreno"]
    gravar_indice_sups(pid, d)
    return 200, lista_sups(pid)


def apagar_sup(pid, sid) -> tuple[int, dict]:
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = ler_indice_sups(pid)
    if sid not in {s["id"] for s in d["superficies"]}:
        return 404, {"erro": idioma.t("Superfície não encontrada.")}
    a = arq_sup(pid, sid)
    if a and a.is_file():   # não se perde: fica em superficies\_apagadas
        dest = pasta_sups(pid) / "_apagadas"
        dest.mkdir(parents=True, exist_ok=True)
        os.replace(a, dest / f"{sid}_{datetime.now():%Y%m%d_%H%M%S}.json")
    d["superficies"] = [s for s in d["superficies"] if s["id"] != sid]
    gravar_indice_sups(pid, d)
    return 200, lista_sups(pid)


def dados_sup(pid, sid) -> tuple[int, dict]:
    a = arq_sup(pid, sid)
    if not a or not a.is_file():
        return 404, {"erro": idioma.t("Superfície sem dados.")}
    return 200, _ler_json(a, {})


# ---------------------------------------------------------------- projetos noutra pasta / outro computador
def _mesma(a: Path, b: Path) -> bool:
    n = lambda x: os.path.normcase(os.path.realpath(str(x)))
    return n(a) == n(b)


def procurar(pasta_busca: Path, profundidade: int = 2) -> list[Path]:
    """Pastas de projeto (com projeto.json) na pasta indicada: ela própria ou até 2 níveis abaixo."""
    achados: list[Path] = []

    def ver(d: Path, nivel: int):
        if (d / FICHEIROS["projeto"]).is_file():
            achados.append(d)
            return
        if nivel >= profundidade:
            return
        try:
            filhos = sorted((c for c in d.iterdir() if c.is_dir() and not c.name.startswith(("_", "."))),
                            key=lambda c: c.name.lower())
        except OSError:
            return
        for c in filhos:
            ver(c, nivel + 1)

    ver(pasta_busca, 0)
    return achados


def _id_livre(p: Path, ficha: dict, ocupados: set) -> str:
    base = p.name if valido(p.name) else id_de(str(ficha.get("nome") or p.name))
    pid, k = base, 2
    while pid in ocupados:
        sufixo = f"_{k}"
        pid, k = base[: 80 - len(sufixo)] + sufixo, k + 1
    return pid


def _conhecidos() -> dict:
    """id -> pasta, de todos os projetos que este computador já mostra."""
    d = {i: PROJETOS / i for i in ids() if (PROJETOS / i).is_dir()}
    d.update({k: Path(v) for k, v in externos().items()})
    return d


def descobrir(pasta_busca: Path) -> list[dict]:
    conhecidos = _conhecidos()
    lista = []
    for p in procurar(pasta_busca):
        ficha = _ler_json(p / FICHEIROS["projeto"], {})
        if not isinstance(ficha, dict):
            continue
        ja = next((i for i, q in conhecidos.items() if _mesma(q, p)), None)
        nuvens = [n for n in ficha.get("nuvens", []) if isinstance(n, str)]
        lista.append({"pasta": str(p), "nome": ficha.get("nome", p.name), "ja": ja,
                      "nuvens": len(nuvens), "faltam": [n for n in nuvens if not (DADOS / n).is_file() and not (p / PASTA_NUVENS / n).is_file()],
                      "com_projeto": sum(1 for n in nuvens if (p / PASTA_NUVENS / n).is_file()),
                      "atualizado_em": ficha.get("atualizado_em")})
    return lista


def importar(pastas: list[str]) -> dict:
    conhecidos = _conhecidos()
    ocupados = set(conhecidos)
    feitos, ignorados = [], []
    for texto in pastas:
        p = Path(str(texto))
        ficha = _ler_json(p / FICHEIROS["projeto"], None) if p.is_dir() else None
        if not isinstance(ficha, dict):
            ignorados.append({"pasta": str(p), "motivo": idioma.t("não tem projeto.json")})
            continue
        if any(_mesma(q, p) for q in conhecidos.values()):
            ignorados.append({"pasta": str(p), "motivo": idioma.t("já está neste computador")})
            continue
        pid = _id_livre(p, ficha, ocupados)
        registar(pid, p)
        ocupados.add(pid)
        conhecidos[pid] = p
        feitos.append({"id": pid, "nome": ficha.get("nome", pid), "pasta": str(p)})
    return {"importados": feitos, "ignorados": ignorados}


def desligar(pid: str) -> bool:
    """Tira da lista um projeto que está noutra pasta, sem apagar nada."""
    if pid in externos():
        desregistar(pid)
        return True
    return False


# ---------------------------------------------------------------- nuvens dentro da pasta do projeto
# Uma nuvem processada pode estar em dados\\ (programa) ou em <pasta do projeto>\\nuvens\\, com os ficheiros
# que a acompanham (.json, .pontos.json, .correcoes.json, originais\\...). Quem pede "dados / nome" recebe o
# ficheiro de onde ele estiver, por isso o resto do programa não precisa de saber onde cada nuvem está.
PASTA_NUVENS = "nuvens"
_CACHE_RAIZES = {"t": 0.0, "v": None}


def pasta_nuvens(pid) -> Path | None:
    p = pasta(pid)
    return p / PASTA_NUVENS if p else None


def limpar_cache_dados() -> None:
    _CACHE_RAIZES["v"] = None


def raizes_dados() -> list[Path]:
    """dados\\ e as pastas nuvens\\ de todos os projetos que este computador mostra (lista guardada 3 s)."""
    agora = time.monotonic()
    if _CACHE_RAIZES["v"] is not None and agora - _CACHE_RAIZES["t"] < 3:
        return _CACHE_RAIZES["v"]
    raizes = [DADOS]
    for _, p in sorted(_conhecidos().items()):
        d = p / PASTA_NUVENS
        if d.is_dir():
            raizes.append(d)
    _CACHE_RAIZES.update(t=agora, v=raizes)
    return raizes


def resolver_dado(nome) -> Path:
    nome = str(nome)
    raizes = raizes_dados()
    for r in raizes:                         # já existe numa delas
        c = r / nome
        if c.exists():
            return c
    base = nome.split(".", 1)[0]             # ficheiro novo que acompanha uma nuvem: fica ao lado dela
    if base and base != nome:
        for r in raizes:
            if (r / f"{base}.copc.laz").exists() or (r / f"{base}.json").exists():
                return r / nome
    return raizes[0] / nome


class PastaDados:
    """Faz de pasta dados\\: `dados / "x.copc.laz"` devolve o ficheiro onde ele estiver."""

    def __init__(self, base: Path):
        self.base = Path(base)

    def __truediv__(self, nome):
        return resolver_dado(nome)

    def __fspath__(self):
        return str(self.base)

    __str__ = __fspath__

    def exists(self):
        return self.base.exists()

    def is_dir(self):
        return self.base.is_dir()

    def mkdir(self, *a, **k):
        return self.base.mkdir(*a, **k)

    def glob(self, padrao):
        vistos = set()
        for r in raizes_dados():
            for f in r.glob(padrao):
                if f.name not in vistos:
                    vistos.add(f.name)
                    yield f


dados_multi = PastaDados(DADOS)


def onde_esta(pid, nuvem) -> str:
    """"projeto" (na pasta do projeto), "dados" (na pasta do programa), "outro" (noutro projeto) ou "falta"."""
    f = resolver_dado(nuvem)
    if not f.is_file():
        return "falta"
    mae = pasta_nuvens(pid)
    if mae and f.parent.resolve() == mae.resolve():
        return "projeto"
    return "dados" if f.parent.resolve() == DADOS.resolve() else "outro"


def levar_nuvem(pid, nuvem) -> tuple[int, dict]:
    """Move a nuvem (e os ficheiros dela) para <pasta do projeto>\\nuvens."""
    destino = pasta_nuvens(pid)
    nuvem = Path(str(nuvem)).name
    if not destino or not nuvem.endswith(".copc.laz"):
        return 400, {"erro": idioma.t("Nuvem inválida.")}
    origem = resolver_dado(nuvem)
    if not origem.is_file():
        return 404, {"erro": idioma.t("A nuvem {nuvem} não está neste computador.", nuvem=nuvem)}
    if origem.parent.resolve() == destino.resolve():
        return 200, {"ok": True, "ja": True}
    if (destino / nuvem).exists():
        return 409, {"erro": idioma.t("Já há uma nuvem com esse nome na pasta do projeto.")}
    base = nuvem[: -len(".copc.laz")]
    destino.mkdir(parents=True, exist_ok=True)
    try:
        for f in sorted(origem.parent.glob(base + ".*")):
            if f.is_file() and ".a_processar" not in f.name:
                shutil.move(str(f), str(destino / f.name))
        orig = origem.parent / "originais" / nuvem          # a classificação original (para "Repor")
        if orig.is_file():
            (destino / "originais").mkdir(exist_ok=True)
            shutil.move(str(orig), str(destino / "originais" / nuvem))
    except OSError as e:
        limpar_cache_dados()
        return 500, {"erro": idioma.t("Não foi possível mover: {erro}. O que já foi movido fica na pasta do projeto.", erro=e.strerror or e)}
    limpar_cache_dados()
    return 200, {"ok": True, "pasta": str(destino)}


# ---------------------------------------------------------------- pontos digitados e editados (separador Pontos da Superfície)
# Os digitados ficam com a fonte "manual" (como os importados, o visualizador não os pode apagar nem alterar ao gravar).
FONTE_MANUAL = "manual"


def adicionar_pontos(pid, lista) -> tuple[int, dict]:
    """lista: [{num, x, y, z, desc, origem}]. Números repetidos são recusados (diz quais)."""
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    if not isinstance(lista, list) or not lista:
        return 400, {"erro": idioma.t("Não há pontos para acrescentar.")}
    d = ler_pontos(pid)
    usados = {str(p["num"]) for p in d["pontos"]}
    novos, repetidos = [], []
    for q in lista:
        try:
            num = str(q.get("num")).strip()
            x, y, z = (float(str(q.get(k)).replace(",", ".")) for k in ("x", "y", "z"))
        except (TypeError, ValueError):
            return 400, {"erro": idioma.t("Cada ponto precisa de número, E, N e Z.")}
        if not num:
            return 400, {"erro": idioma.t("Falta o número do ponto.")}
        if num in usados:
            repetidos.append(num)
            continue
        usados.add(num)
        novos.append({"num": int(num) if num.isdigit() else num, "x": x, "y": y, "z": z, "desc": str(q.get("desc") or "").strip(),
                      "origem": str(q.get("origem") or "").strip(), "fonte": FONTE_MANUAL, "exportado": False})
    if repetidos and not novos:
        return 409, {"erro": (idioma.t("Já existem os pontos {lista}.", lista=", ".join(repetidos)) if len(repetidos) > 1
                              else idioma.t("Já existe o ponto {num}.", num=repetidos[0]))}
    d["pontos"].extend(novos)
    gravar_pontos(pid, d)
    return 200, {"ok": True, "acrescentados": len(novos), "repetidos": repetidos}


def editar_ponto(pid, num, campos: dict) -> tuple[int, dict]:
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = ler_pontos(pid)
    p = next((q for q in d["pontos"] if str(q["num"]) == str(num)), None)
    if not p:
        return 404, {"erro": idioma.t("O ponto {num} não existe.", num=num)}
    for k in ("desc", "origem"):
        if k in campos:
            p[k] = str(campos[k] or "").strip()
    for k in ("x", "y", "z"):
        if k in campos and campos[k] not in (None, ""):
            try:
                p[k] = float(str(campos[k]).replace(",", "."))
            except ValueError:
                return 400, {"erro": idioma.t("Valor inválido em {campo}.", campo=k.upper())}
    gravar_pontos(pid, d)
    return 200, {"ok": True}


def apagar_pontos(pid, nums) -> tuple[int, dict]:
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    alvo = {str(n) for n in (nums or [])}
    d = ler_pontos(pid)
    antes = len(d["pontos"])
    removidos = [p for p in d["pontos"] if str(p["num"]) in alvo]
    d["pontos"] = [p for p in d["pontos"] if str(p["num"]) not in alvo]
    gravar_pontos(pid, d)
    # "removidos": os registos tal como estavam, para os poder repor (Desfazer da seleção de pontos)
    return 200, {"ok": True, "apagados": antes - len(d["pontos"]), "removidos": removidos}


def repor_pontos_apagados(pid, registos) -> tuple[int, dict]:
    """Volta a pôr pontos apagados, tal como estavam (fonte, origem e o resto). Os números que já existam ficam de fora."""
    if not existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    if not isinstance(registos, list) or not registos:
        return 400, {"erro": idioma.t("Não há pontos para repor.")}
    d = ler_pontos(pid)
    usados = {str(p["num"]) for p in d["pontos"]}
    novos = []
    for q in registos:
        if not isinstance(q, dict) or str(q.get("num", "")).strip() == "" or str(q.get("num")) in usados:
            continue
        try:
            float(q.get("x")); float(q.get("y")); float(q.get("z"))
        except (TypeError, ValueError):
            continue
        usados.add(str(q["num"]))
        novos.append(q)
    d["pontos"].extend(novos)
    gravar_pontos(pid, d)
    return 200, {"ok": True, "repostos": len(novos)}
