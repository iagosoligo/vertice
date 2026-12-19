r"""redes.py — Separador Redes do projeto (redes.html): ajustamento de poligonais e redes topográficas por MMQ.

Os dados ficam em projetos/<id>/redes/: redes.json (as redes: pontos conhecidos, estações e leituras, último ajuste),
saidas/ (CSV/TXT dos pontos ajustados) e relatorios/ (relatório HTML do ajuste). O cálculo está em redes_ajuste.py e
os leitores de ficheiros em redes_ler.py.

Rotas:
  GET  /api/redes/estado?projeto=                 → {redes, epsg, fontes: {projeto, gnss}}
  POST /api/redes/rede        {projeto, rede}      cria (sem id) ou grava a rede inteira → {rede}
  POST /api/redes/apagar      {projeto, id}
  POST /api/redes/importar_fbk {projeto, caminho?, nome?}   caderneta do Civil 3D → rede nova {rede, avisos}
  POST /api/redes/ler_csv     {projeto, caminho?}  → {caminho, linhas, colunas}
  POST /api/redes/importar_csv {projeto, id, caminho, colunas, tipo_d}  → estações acrescentadas {rede, avisos}
  POST /api/redes/ajustar     {projeto, id}        → {rede} (rede.ajuste)
  POST /api/redes/congelar    {projeto, id, pontos?, descongelar?}  → {rede}
  POST /api/redes/exportar    {projeto, id, formato: csv|txt, sigmas, abrir?}  → {ficheiro}
  POST /api/redes/enviar_pontos {projeto, id}      → {acrescentados, repetidos, sem_cota}
  POST /api/redes/relatorio   {projeto, id, abrir?} → {ficheiro}
"""
import math
import re
import shutil
import uuid
from datetime import datetime
from pathlib import Path

import projeto_dados
import redes_ajuste
import redes_ler
import redes_relatorio
import idioma

ESTADOS = ("fixo", "ponderado", "livre")
# tipos das janelas de escolha (funções: o texto sai no idioma de quem abre)
def TIPOS_FBK():
    return [(idioma.t("Caderneta do Civil 3D"), "*.fbk"), (idioma.t("Todos"), "*.*")]


def TIPOS_CSV():
    return [(idioma.t("Observações (CSV/TXT)"), "*.csv *.txt"), (idioma.t("Todos"), "*.*")]


def TIPOS_COORD():
    return [(idioma.t("Coordenadas (TXT/CSV)"), "*.txt *.csv *.lso"), (idioma.t("Todos"), "*.*")]


def _pasta(pid):
    p = projeto_dados.pasta(pid) if pid else None
    return p / "redes" if p and (p / "projeto.json").is_file() else None


def _proj(pasta):
    return projeto_dados._ler_json(pasta.parent / "projeto.json", {}) or {}


def _ler(pasta):
    d = projeto_dados._ler_json(pasta / "redes.json", None)
    return d if isinstance(d, dict) and isinstance(d.get("redes"), list) else {"redes": []}


def _gravar(pasta, d):
    pasta.mkdir(parents=True, exist_ok=True)
    projeto_dados._gravar_json(pasta / "redes.json", d)


def _rede(d, rid):
    return next((r for r in d["redes"] if r.get("id") == rid), None)


def _abrir(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return None, None, None, (404, {"erro": idioma.t("Projeto não encontrado.")})
    d = _ler(pasta)
    r = _rede(d, pedido.get("id"))
    if r is None:
        return pasta, d, None, (404, {"erro": idioma.t("Rede não encontrada.")})
    return pasta, d, r, None


def _escolher(pedido, titulo, tipos):
    caminho = pedido.get("caminho")
    if caminho:
        return caminho, None
    from voos import escolher_ficheiro
    caminho, erro = escolher_ficheiro(titulo, tipos)
    if erro:
        return None, (409, {"erro": erro})
    if not caminho:
        return None, (200, {"cancelado": True})
    return caminho, None


def _texto(caminho):
    dados = Path(caminho).read_bytes()
    try:
        return dados.decode("utf-8-sig")
    except UnicodeDecodeError:
        return dados.decode("latin-1")


# ---------------------------------------------------------------- validação

def _num(v, nome, opcional=True):
    if v in (None, ""):
        if opcional:
            return None
        raise ValueError(idioma.t("Falta {nome}.", nome=nome))
    try:
        x = float(str(v).replace(",", "."))
    except ValueError:
        raise ValueError(idioma.t("Valor inválido em {nome}: {v}.", nome=nome, v=v)) from None
    if not math.isfinite(x):
        raise ValueError(idioma.t("Valor inválido em {nome}: {v}.", nome=nome, v=v))
    return x


def _validar(rede):
    if not isinstance(rede, dict):
        raise ValueError(idioma.t("Rede inválida."))
    unidade = rede.get("unidade") or "grados"
    if unidade not in redes_ajuste.UNIDADES:
        raise ValueError(idioma.t("Unidade angular desconhecida: {unidade}.", unidade=unidade))
    fator = rede.get("fator")
    fator = "auto" if fator in (None, "", "auto") else _num(fator, idioma.t("fator de escala"))
    instr = {k: _num(v, k) for k, v in (rede.get("instrumento") or {}).items() if k in redes_ajuste.INSTRUMENTO}
    pontos, nomes = [], set()
    for p in rede.get("pontos") or []:
        nome = str(p.get("nome") or "").strip()
        if not nome:
            raise ValueError(idioma.t("Há um ponto conhecido sem nome."))
        if nome in nomes:
            raise ValueError(idioma.t("O ponto {nome} está repetido nos pontos conhecidos.", nome=nome))
        nomes.add(nome)
        estado = p.get("estado") or "livre"
        if estado not in ESTADOS:
            raise ValueError(idioma.t("Estado inválido no ponto {nome}: {estado}.", nome=nome, estado=estado))
        q = {"nome": nome, "estado": estado, "origem": str(p.get("origem") or "manual"),
             "congelado": bool(p.get("congelado"))}
        for k in ("e", "n", "h", "se", "sn", "sh"):
            q[k] = _num(p.get(k), idioma.t("{k} do ponto {nome}", k=k, nome=nome))
        if estado != "livre" and (q["e"] is None or q["n"] is None):
            raise ValueError(idioma.t("O ponto {nome} é {estado} mas não tem E e N.", nome=nome, estado=estado))
        pontos.append(q)
    estacoes, ids = [], set()
    for e in rede.get("estacoes") or []:
        eid = str(e.get("id") or e.get("ponto") or "").strip()
        ponto = str(e.get("ponto") or "").strip()
        if not eid or not ponto:
            raise ValueError(idioma.t("Há uma estação sem ponto estacionado."))
        if eid in ids:
            raise ValueError(idioma.t("A estação {eid} está repetida.", eid=eid))
        ids.add(eid)
        leituras = []
        for l in e.get("leituras") or []:
            alvo = str(l.get("ponto") or "").strip()
            if not alvo:
                continue
            leituras.append({"ponto": alvo, "hz": _num(l.get("hz"), idioma.t("Hz de {estacao} → {alvo}", estacao=eid, alvo=alvo), False),
                             "z": _num(l.get("z"), idioma.t("zenital de {estacao} → {alvo}", estacao=eid, alvo=alvo)),
                             "d": _num(l.get("d"), idioma.t("distância de {estacao} → {alvo}", estacao=eid, alvo=alvo)),
                             "tipo_d": "horizontal" if l.get("tipo_d") == "horizontal" else "inclinada",
                             "hp": _num(l.get("hp"), idioma.t("altura do prisma de {estacao} → {alvo}", estacao=eid, alvo=alvo)) or 0.0,
                             "ligada": l.get("ligada") is not False, "papel": str(l.get("papel") or "irradiação")})
        estacoes.append({"id": eid, "ponto": ponto, "hi": _num(e.get("hi"), idioma.t("hi de {estacao}", estacao=eid)) or 0.0,
                         "instrumento": {k: _num(v, k) for k, v in (e.get("instrumento") or {}).items()
                                         if k in redes_ajuste.INSTRUMENTO},
                         "leituras": leituras})
    return {"nome": str(rede.get("nome") or "").strip(), "unidade": unidade, "fator": fator,
            "k": _num(rede.get("k"), "k") if rede.get("k") not in (None, "") else redes_ajuste.K_REFRACAO,
            "instrumento": instr, "pontos": pontos, "estacoes": estacoes}


def _congelados_intactos(antiga, nova):
    novos = {p["nome"]: p for p in nova["pontos"]}
    for p in antiga.get("pontos") or []:
        if not p.get("congelado"):
            continue
        q = novos.get(p["nome"])
        mexeu = q is None or not q.get("congelado") or q.get("estado") != "fixo" or any(
            (p.get(k) is None) != (q.get(k) is None) or (p.get(k) is not None and abs(p[k] - q[k]) > 1e-9)
            for k in ("e", "n", "h"))
        if mexeu:
            raise ValueError(idioma.t("O ponto {nome} está congelado: descongele-o primeiro.", nome=p['nome']))


def _nome_livre(d, nome):
    usados = {r.get("nome") for r in d["redes"]}
    base = nome or f"Rede {len(d['redes']) + 1}"
    nome, k = base, 2
    while nome in usados:
        nome, k = f"{base} ({k})", k + 1
    return nome


def _nova(d, dados):
    r = dict(dados, id=uuid.uuid4().hex[:8], criada=datetime.now().isoformat(timespec="seconds"), ajuste=None)
    r["nome"] = _nome_livre(d, dados.get("nome"))
    d["redes"].append(r)
    return r


# ---------------------------------------------------------------- rotas

def estado(q):
    pasta = _pasta(q.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    pid = q.get("projeto")
    proj = [{"nome": str(p.get("num")), "e": p.get("x"), "n": p.get("y"), "h": p.get("z")}
            for p in projeto_dados.ler_pontos(pid)["pontos"]]
    gnss = []
    g = projeto_dados._ler_json(pasta.parent / "gnss" / "gnss.json", None)
    for s in (g or {}).get("sessoes") or [] if isinstance(g, dict) else []:
        for chave in ("base", "ppp"):
            b = s.get(chave)
            if isinstance(b, dict) and all(isinstance(b.get(k), (int, float)) for k in ("e", "n", "h")):
                sg = b.get("sigma_enu") or [None, None, None]
                gnss.append({"nome": s.get("nome"), "metodo": idioma.t("triangulação") if chave == "base" else "PPP",
                             "e": b["e"], "n": b["n"], "h": b["h"], "se": sg[0], "sn": sg[1], "sh": sg[2]})
    return 200, {"redes": _ler(pasta)["redes"], "epsg": _proj(pasta).get("epsg"), "fontes": {"projeto": proj, "gnss": gnss}}


def gravar_rede(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    rede = pedido.get("rede") or {}
    try:
        dados = _validar(rede)
        rid = rede.get("id") if isinstance(rede, dict) else None
        if rid:
            antiga = _rede(d, rid)
            if antiga is None:
                return 404, {"erro": idioma.t("Rede não encontrada.")}
            _congelados_intactos(antiga, dados)
            dados["nome"] = dados["nome"] or antiga.get("nome")
            antiga.update(dados)
            r = antiga
        else:
            r = _nova(d, dados)
    except ValueError as e:
        return 400, {"erro": str(e)}
    _gravar(pasta, d)
    return 200, {"rede": r}


def apagar(pedido):
    pasta, d, r, erro = _abrir(pedido)
    if erro:
        return erro
    d["redes"].remove(r)
    _gravar(pasta, d)
    return 200, {"ok": True}


def importar_fbk(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    caminho, saida = _escolher(pedido, idioma.t("Caderneta do Civil 3D"), TIPOS_FBK())
    if saida:
        return saida
    if not Path(caminho).is_file():
        return 400, {"erro": idioma.t("Ficheiro não encontrado: {caminho}", caminho=caminho)}
    try:
        lido = redes_ler.ler_fbk(_texto(caminho))
        d = _ler(pasta)
        dados = _validar({"nome": pedido.get("nome") or Path(caminho).stem, "unidade": lido["unidade"],
                          "fator": lido["fator"], "pontos": lido["pontos"], "estacoes": lido["estacoes"]})
    except ValueError as e:
        return 400, {"erro": str(e)}
    r = _nova(d, dados)
    _gravar(pasta, d)
    return 200, {"rede": r, "avisos": lido["avisos"]}


def ler_csv(pedido):
    if _pasta(pedido.get("projeto")) is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    caminho, saida = _escolher(pedido, idioma.t("Observações da estação total"), TIPOS_CSV())
    if saida:
        return saida
    if not Path(caminho).is_file():
        return 400, {"erro": idioma.t("Ficheiro não encontrado: {caminho}", caminho=caminho)}
    linhas = redes_ler.separar(_texto(caminho))
    return 200, {"caminho": str(caminho), "linhas": linhas[:12], "colunas": redes_ler.adivinhar_colunas(linhas)}


def importar_csv(pedido):
    pasta, d, r, erro = _abrir(pedido)
    if erro:
        return erro
    caminho = pedido.get("caminho")
    if not caminho or not Path(caminho).is_file():
        return 400, {"erro": idioma.t("Ficheiro não encontrado.")}
    try:
        colunas = {k: int(v) for k, v in (pedido.get("colunas") or {}).items() if v not in (None, "")}
        lido = redes_ler.ler_csv_obs(_texto(caminho), colunas, pedido.get("tipo_d") or "inclinada")
        ids = {e["id"] for e in r.get("estacoes") or []}
        for e in lido["estacoes"]:
            base, k = e["id"], 2
            while e["id"] in ids:
                e["id"], k = f"{base} ({k})", k + 1
            ids.add(e["id"])
        dados = _validar(dict(r, estacoes=(r.get("estacoes") or []) + lido["estacoes"]))
    except (ValueError, TypeError) as e:
        return 400, {"erro": str(e)}
    r.update(dados)
    _gravar(pasta, d)
    return 200, {"rede": r, "avisos": lido["avisos"]}


def ajustar(pedido):
    pasta, d, r, erro = _abrir(pedido)
    if erro:
        return erro
    try:
        r["ajuste"] = redes_ajuste.ajustar(r, _proj(pasta).get("epsg"))
    except ValueError as e:
        return 400, {"erro": str(e)}
    _gravar(pasta, d)
    return 200, {"rede": r}


def comparar(pedido):
    """Compara os pontos ajustados com um ficheiro de coordenadas (entregues, outro ajuste, verificação GNSS)."""
    pasta, d, r, erro = _abrir(pedido)
    if erro:
        return erro
    if not r.get("ajuste"):
        return 400, {"erro": idioma.t("Ajuste a rede primeiro.")}
    caminho, saida = _escolher(pedido, idioma.t("Coordenadas para comparar"), TIPOS_COORD())
    if saida:
        return saida
    if not Path(caminho).is_file():
        return 400, {"erro": idioma.t("Ficheiro não encontrado: {caminho}", caminho=caminho)}
    try:
        res = redes_ler.comparar_coordenadas(_ajustados(r), _texto(caminho))
    except ValueError as e:
        return 400, {"erro": str(e)}
    return 200, dict(res, ficheiro=str(caminho))


def testar_fixos(pedido):
    """Teste dos fixos, um a um (não grava nada)."""
    pasta, d, r, erro = _abrir(pedido)
    if erro:
        return erro
    try:
        return 200, redes_ajuste.testar_fixos(r, _proj(pasta).get("epsg"))
    except ValueError as e:
        return 400, {"erro": str(e)}


def _ajustados(r):
    aj = r.get("ajuste") or {}
    plan = (aj.get("planimetria") or {}).get("pontos") or []
    alt = {p["nome"]: p for p in ((aj.get("altimetria") or {}).get("pontos") or [])}
    return [dict(p, h=alt.get(p["nome"], {}).get("h"), sh=alt.get(p["nome"], {}).get("sh")) for p in plan]


def congelar(pedido):
    pasta, d, r, erro = _abrir(pedido)
    if erro:
        return erro
    pontos = {p["nome"]: p for p in r.get("pontos") or []}
    if pedido.get("descongelar"):
        for nome in pedido.get("pontos") or [n for n, p in pontos.items() if p.get("congelado")]:
            if nome in pontos:
                pontos[nome].update(congelado=False, estado="ponderado")
    else:
        if not r.get("ajuste"):
            return 400, {"erro": idioma.t("Ajuste a rede primeiro.")}
        ajust = {p["nome"]: p for p in _ajustados(r)}
        nomes = pedido.get("pontos") or [n for n, p in ajust.items() if p.get("estado") != "fixo"]
        data = r["ajuste"].get("data", "")[:10]
        for nome in nomes:
            a = ajust.get(nome)
            if a is None:
                return 400, {"erro": idioma.t("O ponto {nome} não está no último ajuste.", nome=nome)}
            q = pontos.get(nome)
            if q is None:
                q = {"nome": nome}
                r.setdefault("pontos", []).append(q)
                pontos[nome] = q
            q.update(e=a["e"], n=a["n"], h=a.get("h"), se=a.get("se"), sn=a.get("sn"), sh=a.get("sh"),
                     estado="fixo", congelado=True, origem=idioma.t("congelado {data}", data=data))
    _gravar(pasta, d)
    return 200, {"rede": r}


def _seguro(nome):
    return re.sub(r'[<>:"/\\|?*]+', "_", nome or "rede").strip() or "rede"


def exportar(pedido):
    pasta, d, r, erro = _abrir(pedido)
    if erro:
        return erro
    if not r.get("ajuste"):
        return 400, {"erro": idioma.t("Ajuste a rede primeiro.")}
    formato = "txt" if pedido.get("formato") == "txt" else "csv"
    sep = ";" if formato == "csv" else ","

    def f(v, casas):          # ficheiro de troca: sempre ponto decimal
        return "" if v is None else f"{v:.{casas}f}"
    linhas = []
    for p in _ajustados(r):
        c = [p["nome"], f(p["e"], 3), f(p["n"], 3), f(p.get("h"), 3)]
        if pedido.get("sigmas"):
            c += [f(p.get("se"), 4), f(p.get("sn"), 4), f(p.get("sh"), 4)]
        linhas.append(sep.join(c))
    destino = pasta / "saidas" / f"{_seguro(r.get('nome'))}.{formato}"
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_text("\n".join(linhas) + "\n", "utf-8")
    if pedido.get("abrir"):
        import subprocess
        subprocess.Popen(["explorer", "/select," + str(destino.resolve())])
    return 200, {"ficheiro": str(destino)}


def enviar_pontos(pedido):
    pasta, d, r, erro = _abrir(pedido)
    if erro:
        return erro
    if not r.get("ajuste"):
        return 400, {"erro": idioma.t("Ajuste a rede primeiro.")}
    lista, sem_cota = [], []
    for p in _ajustados(r):
        if p.get("estado") == "fixo":
            continue
        if p.get("h") is None:
            sem_cota.append(p["nome"])
            continue
        lista.append({"num": p["nome"], "x": p["e"], "y": p["n"], "z": p["h"],
                      "desc": "vértice" if p.get("verificado") else "irradiação", "origem": f"Redes: {r.get('nome')}"})
    if not lista:
        return 400, {"erro": idioma.t("Não há pontos ajustados com cota para enviar.")}
    cod, res = projeto_dados.adicionar_pontos(pedido.get("projeto"), lista)
    if cod == 409:
        return 200, {"acrescentados": 0, "repetidos": [p["num"] for p in lista], "sem_cota": sem_cota}
    if cod != 200:
        return cod, res
    return 200, {"acrescentados": res.get("acrescentados", 0), "repetidos": res.get("repetidos", []), "sem_cota": sem_cota}


def relatorio(pedido):
    pasta, d, r, erro = _abrir(pedido)
    if erro:
        return erro
    if not r.get("ajuste"):
        return 400, {"erro": idioma.t("Ajuste a rede primeiro.")}
    destino = pasta / "relatorios" / f"{r['id']}.html"
    destino.parent.mkdir(parents=True, exist_ok=True)
    proj = _proj(pasta)
    destino.write_text(redes_relatorio.html(r, {"nome": proj.get("nome") or pedido.get("projeto"), "epsg": proj.get("epsg")}),
                       "utf-8")
    if pedido.get("abrir", True):
        import os
        os.startfile(str(destino))
    return 200, {"ficheiro": str(destino)}


# ---------------------------------------------------------------- monografias (etapa 2)

SISTEMAS = {3763: "PT-TM06 – ETRS89", 5018: "PT-TM06 – ETRS89 (Madeira)", 5015: "PT-TM06 – ETRS89 (Açores)"}
CAMPOS_MONO = {"titulo": str, "logos": list, "pasta_fotos": (str, type(None)), "eixo": (str, type(None)), "nota": str,
               "sistema": str, "redes": (list, type(None)), "tirar": list, "pk_mao": dict, "fotos_mao": dict}


def _mono_config(d, proj):
    import redes_monografias as M
    epsg = proj.get("epsg")
    try:
        sistema = SISTEMAS.get(int(epsg), f"EPSG {epsg}") if epsg else ""
    except (TypeError, ValueError):
        sistema = f"EPSG {epsg}"
    base = {"titulo": idioma.t("Relatório de Vértices Topográficos – {nome}", nome=proj.get("nome") or "").rstrip(" –"), "logos": [],
            "pasta_fotos": None, "eixo": None, "nota": idioma.t(M.NOTA), "sistema": sistema, "redes": None, "tirar": [],
            "pk_mao": {}, "fotos_mao": {}}
    guardada = d.get("monografias") if isinstance(d.get("monografias"), dict) else {}
    return {**base, **{k: v for k, v in guardada.items() if k in base}}


def _mono_dados(pasta, d, pid):
    import redes_monografias as M
    proj = _proj(pasta)
    cfg = _mono_config(d, proj)
    eixos = M.eixos(pid)
    eixo = next((e for e in eixos if e["id"] == cfg.get("eixo")), None)
    avisos = []
    if cfg.get("eixo") and eixo is None:
        avisos.append(idioma.t("O eixo escolhido para o PK já não existe no projeto: os PK ficam só os escritos à mão."))
    pags, mais = M.vertices(d["redes"], cfg, eixo)
    return proj, cfg, eixos, pags, avisos + mais


def monografias(q):
    pid = q.get("projeto")
    pasta = _pasta(pid)
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    proj, cfg, eixos, pags, avisos = _mono_dados(pasta, d, pid)
    return 200, {"config": cfg, "eixos": [{"id": e["id"], "nome": e["nome"]} for e in eixos],
                 "redes": [{"id": r.get("id"), "nome": r.get("nome"), "ajustada": bool(r.get("ajuste"))} for r in d["redes"]],
                 "vertices": [{"nome": p["nome"], "rede_nome": p["rede_nome"], "controle": p["controle"], "pk": p["pk"],
                               "fotos": len(p["fotos"])} for p in pags], "avisos": avisos}


def _gravar_mono(pasta, d, cfg):
    d["monografias"] = cfg
    _gravar(pasta, d)


def monografias_config(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    nova = pedido.get("config")
    if not isinstance(nova, dict):
        return 400, {"erro": idioma.t("Configuração inválida.")}
    for k, tipo in CAMPOS_MONO.items():
        if k in nova and not isinstance(nova[k], tipo):
            return 400, {"erro": idioma.t("Configuração inválida: {k}.", k=k)}
    if len(nova.get("logos") or []) > 3:
        return 400, {"erro": idioma.t("No máximo 3 logótipos.")}
    d = _ler(pasta)
    cfg = {**_mono_config(d, _proj(pasta)), **{k: v for k, v in nova.items() if k in CAMPOS_MONO}}
    _gravar_mono(pasta, d, cfg)
    return 200, {"config": cfg}


def monografias_logo(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    cfg = _mono_config(d, _proj(pasta))
    if len(cfg["logos"]) >= 3:
        return 400, {"erro": idioma.t("No máximo 3 logótipos.")}
    caminho, resposta = _escolher(pedido, idioma.t("Logótipo"), [(idioma.t("Imagens"), "*.png *.jpg *.jpeg *.svg"), (idioma.t("Todos"), "*.*")])
    if resposta:
        return resposta
    origem = Path(caminho)
    if not origem.is_file():
        return 400, {"erro": idioma.t("Ficheiro não encontrado.")}
    destino_pasta = pasta / "monografias" / "logos"
    destino_pasta.mkdir(parents=True, exist_ok=True)
    destino = destino_pasta / _seguro(origem.name)
    k = 1
    while destino.exists():
        destino = destino_pasta / f"{_seguro(origem.stem)}_{k}{origem.suffix}"
        k += 1
    shutil.copyfile(origem, destino)
    cfg["logos"] = cfg["logos"] + [str(destino)]
    _gravar_mono(pasta, d, cfg)
    return 200, {"config": cfg}


def monografias_pasta(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    caminho = pedido.get("caminho")
    if not caminho:
        from fotogrametria import escolher_pasta
        caminho, erro = escolher_pasta(idioma.t("Pasta das fotografias dos vértices"))
        if erro:
            return 409, {"erro": erro}
        if not caminho:
            return 200, {"cancelado": True}
    if not Path(caminho).is_dir():
        return 400, {"erro": idioma.t("Pasta não encontrada.")}
    d = _ler(pasta)
    cfg = _mono_config(d, _proj(pasta))
    cfg["pasta_fotos"] = str(caminho)
    _gravar_mono(pasta, d, cfg)
    return 200, {"config": cfg}


def monografias_gerar(pedido):
    import redes_monografias as M
    import voos_relatorio
    pid = pedido.get("projeto")
    pasta = _pasta(pid)
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    proj, cfg, eixos, pags, avisos = _mono_dados(pasta, d, pid)
    if not pags:
        return 400, {"erro": idioma.t("Não há vértices: ajuste uma rede primeiro.")}
    mono = pasta / "monografias"
    redes_por_id = {r.get("id"): r for r in d["redes"]}
    imagens, sem_fotos, sem_orto = {}, [], []
    for p in pags:
        uris = []
        for i, f in enumerate(p["fotos"], 1):
            destino = mono / "fotos" / f"{_seguro(p['nome'])}_{i}.jpg"
            if M.reduzir_foto(f, destino):
                uris.append(destino.resolve().as_uri())
            else:
                avisos.append(idioma.t("Não consegui ler a fotografia {f}.", f=f))
        if not uris:
            sem_fotos.append(p["nome"])
        orto, marca = M.ortofoto(p["e"], p["n"], proj.get("epsg"), mono / "orto", lado_m=450.0, aspeto=3.5, saida_px=1400)
        if not orto:
            sem_orto.append(p["nome"])
        r = redes_por_id.get(p["rede_id"]) or {}
        imagens[p["nome"]] = {"orto": Path(orto).resolve().as_uri() if orto else None, "marca": marca, "fotos": uris,
                              "esquema": redes_relatorio._esquema(r, r["ajuste"], destaque=p["nome"]) if r.get("ajuste") else ""}
    if sem_fotos:
        avisos.append(idioma.t("Sem fotografia: {lista}.", lista=", ".join(sem_fotos)))
    if sem_orto:
        avisos.append(idioma.t("Sem ortofoto (sem internet ou sem EPSG): {lista}.", lista=", ".join(sem_orto)))
    cfg_html = dict(cfg, logos=[Path(l).resolve().as_uri() for l in cfg["logos"] if Path(l).is_file()])
    nome = _seguro(cfg.get("titulo") or "Monografias") or "Monografias"
    arq_html, arq_pdf = mono / f"{nome}.html", mono / f"{nome}.pdf"
    mono.mkdir(parents=True, exist_ok=True)
    arq_html.write_text(M.html(pags, cfg_html, imagens), "utf-8")
    erro = voos_relatorio.html_para_pdf(arq_html, arq_pdf)
    ficheiro = arq_html if erro else arq_pdf
    if erro:
        avisos.append(idioma.t("PDF não gerado ({erro}): abra o HTML e imprima para PDF.", erro=erro))
    if pedido.get("abrir", True):
        import os
        os.startfile(str(ficheiro))
    return 200, {"ficheiro": str(ficheiro), "paginas": len(pags), "avisos": avisos}


def tratar_get(caminho, q):
    if caminho == "/api/redes/estado":
        return estado(q)
    if caminho == "/api/redes/monografias":
        return monografias(q)
    return 404, {"erro": idioma.t("Pedido desconhecido.")}


def tratar_post(caminho, pedido):
    pedido = pedido if isinstance(pedido, dict) else {}
    rotas = {"/api/redes/rede": gravar_rede, "/api/redes/apagar": apagar, "/api/redes/importar_fbk": importar_fbk,
             "/api/redes/ler_csv": ler_csv, "/api/redes/importar_csv": importar_csv, "/api/redes/ajustar": ajustar,
             "/api/redes/congelar": congelar, "/api/redes/exportar": exportar, "/api/redes/enviar_pontos": enviar_pontos,
             "/api/redes/relatorio": relatorio, "/api/redes/monografias_config": monografias_config,
             "/api/redes/monografias_logo": monografias_logo, "/api/redes/monografias_pasta": monografias_pasta,
             "/api/redes/monografias_gerar": monografias_gerar, "/api/redes/testar_fixos": testar_fixos,
             "/api/redes/comparar": comparar}
    if caminho in rotas:
        return rotas[caminho](pedido)
    return 404, {"erro": idioma.t("Pedido desconhecido.")}
