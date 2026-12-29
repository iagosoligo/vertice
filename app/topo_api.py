"""
topo_api.py — Pedidos do servidor para os separadores Superfície e Regras.

Onde fica cada coisa (dentro de C:\\nuvem):
  projetos\\biblioteca.topo.json        códigos, atalhos e estilos (ver biblioteca.py)
  projetos\\<id>\\superficie.json       superfície de um projeto (ver projeto_dados.py)
  saidas\\<nuvem>\\superficie.topo.json  superfície de uma nuvem avulsa
  saidas\\<pasta>\\<nome>_planta.dxf     planta exportada (a mesma pasta dos keypoints)
  projetos\\<id>\\orto.json  /  saidas\\<nuvem>\\orto.topo.json   ortofoto escolhida para a superfície

O servidor.py chama estas funções; cada uma devolve (código HTTP, resposta).
"""

import json
import os
import re
import shutil
import threading
import uuid
import xml.etree.ElementTree as ET
from pathlib import Path

import projeto_dados
import idioma

PASTA_APP = Path(__file__).resolve().parent
RAIZ = PASTA_APP.parent
DADOS = projeto_dados.dados_multi   # dados\\ + as pastas nuvens\\ dos projetos
SAIDAS = RAIZ / "saidas"
PROJETOS = RAIZ / "projetos"
ARQ_REGRAS = PROJETOS / "regras.topo.json"   # o ponto no nome impede que apareça como projeto
ARQ_REGRAS_PADRAO = PASTA_APP / "regras_padrao.json"
ID_VALIDO = re.compile(r"^[a-z0-9_-]{1,80}$")
SUFIXO = ".copc.laz"


def ler_json(arquivo, padrao):
    try:
        return json.loads(Path(arquivo).read_text("utf-8"))
    except (OSError, ValueError):
        return padrao


def gravar_json(arquivo, dados, indentar=True):
    __import__("copias").antes_de_gravar(arquivo)   # cópia de segurança automática do projeto (copias.py)
    arquivo.parent.mkdir(parents=True, exist_ok=True)
    temporario = arquivo.with_name(arquivo.name + ".tmp")
    texto = json.dumps(dados, ensure_ascii=False, indent=2 if indentar else None)
    temporario.write_text(texto, "utf-8")
    os.replace(temporario, arquivo)


# ---------- Contexto: projeto ou nuvem avulsa ----------
def contexto(pedido):
    """Devolve um dicionário com os caminhos do projeto/nuvem, ou None."""
    if not isinstance(pedido, dict):
        return None
    pid = str(pedido.get("projeto") or "")
    if pid:
        if not projeto_dados.existe(pid):
            return None
        arq = projeto_dados.arq(pid, "projeto")
        p = ler_json(arq, {})
        # várias superfícies: a pedida (sup) ou a que estava em edição; as coisas da obra ficam em obra.json
        sid = projeto_dados.sup_em_edicao(pid, str(pedido.get("sup") or "") or None)
        return {"tipo": "projeto", "id": pid, "nome": p.get("nome", pid),
                "nuvens": p.get("nuvens", []), "sup": sid,
                "superficie": projeto_dados.arq_sup(pid, sid), "obra": projeto_dados.arq_obra(pid),
                "orto": projeto_dados.arq(pid, "orto"),
                "pasta": projeto_dados.pasta_saidas(pid), "base": pid}
    nuvem = Path(str(pedido.get("nuvem") or "")).name
    if nuvem.endswith(SUFIXO) and (DADOS / nuvem).is_file():
        base = nuvem[: -len(SUFIXO)]
        return {"tipo": "nuvem", "id": nuvem, "nome": base, "nuvens": [nuvem],
                "superficie": SAIDAS / base / "superficie.topo.json",
                "orto": SAIDAS / base / "orto.topo.json",
                "pasta": SAIDAS / base, "base": base}
    return None


def info(pedido):
    c = contexto(pedido)
    if not c:
        return 404, {"erro": idioma.t("Projeto ou nuvem não encontrado.")}
    return 200, {"tipo": c["tipo"], "id": c["id"], "nome": c["nome"], "nuvens": c["nuvens"], "sup": c.get("sup")}


# ---------- Regras e biblioteca de códigos ----------
# A biblioteca (projetos\\biblioteca.topo.json) é a fonte única. /api/topo/regras continua
# a devolver o formato antigo, gerado a partir dela, para a Superfície e o DXF.
import biblioteca


def ler_regras():
    lib, origem = biblioteca.ler()
    return 200, {**biblioteca.expandir(lib), "_origem": origem}


def gravar_regras(pedido):
    """Formato antigo (por compatibilidade): converte para biblioteca e grava."""
    r = pedido.get("regras")
    if not isinstance(r, dict):
        return 400, {"erro": idioma.t("Regras inválidas.")}
    erro = biblioteca.gravar(biblioteca.migrar(r))
    return (400, {"erro": erro}) if erro else (200, {"ok": True})


def repor_regras():
    biblioteca.repor()
    return ler_regras()


def ler_biblioteca():
    lib, origem = biblioteca.ler()
    return 200, {**lib, "_origem": origem}


def gravar_biblioteca(pedido):
    lib = pedido.get("biblioteca")
    if not isinstance(lib, dict):
        return 400, {"erro": idioma.t("Biblioteca inválida.")}
    erro = biblioteca.gravar(lib)
    return (400, {"erro": erro}) if erro else (200, {"ok": True})


def repor_biblioteca():
    return 200, {**biblioteca.repor(), "_origem": "padrao"}


# ---------- Superfície ----------
def ler_superficie(pedido):
    c = contexto(pedido)
    if not c:
        return 404, {"erro": idioma.t("Projeto ou nuvem não encontrado.")}
    d = ler_json(c["superficie"], {})
    if c.get("obra"):                       # estradas, rotundas, ligações e perfis vêm da obra
        d = {**d, **projeto_dados.ler_obra(c["id"])}
    return 200, d


def gravar_superficie(pedido):
    c = contexto(pedido)
    if not c:
        return 404, {"erro": idioma.t("Projeto ou nuvem não encontrado.")}
    d = pedido.get("dados")
    try:
        assert isinstance(d, dict) and d.get("tipo") == "consultop-superficie"
        n = len(d["pontos"])
        for t in d["triangulos"]:
            assert len(t) == 3 and all(isinstance(v, int) and 0 <= v < n for v in t)
    except (KeyError, TypeError, AssertionError):
        return 400, {"erro": idioma.t("Superfície inválida.")}
    carregada = d.pop("obra_carregada", False)
    if c.get("obra"):                       # separa o que é da obra do que é da superfície
        obra = {k: d.pop(k) for k in projeto_dados.OBRA_CHAVES if k in d}
        # só grava a obra se a página a carregou (uma superfície nova, vazia, não pode apagar as estradas)
        if obra and carregada:
            gravar_json(c["obra"], {**projeto_dados.ler_obra(c["id"]), **obra}, indentar=False)
    c["superficie"].parent.mkdir(parents=True, exist_ok=True)
    gravar_json(c["superficie"], d, indentar=False)
    return 200, {"ok": True, "sup": c.get("sup")}


# ---------- LandXML e comparação de pontos com superfícies ----------
def _nome_sup(pid, sid):
    return next((x["nome"] for x in projeto_dados.ler_indice_sups(pid)["superficies"] if x["id"] == sid), sid)


def landxml_exportar(pedido):
    c = contexto(pedido)
    if not c or c["tipo"] != "projeto":
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    import landxml_cmp
    sups = []
    for sid in pedido.get("sups") or []:
        code, d = projeto_dados.dados_sup(c["id"], sid)
        if code == 200 and d.get("triangulos"):
            sups.append({"nome": _nome_sup(c["id"], sid), "pontos": d["pontos"], "triangulos": d["triangulos"]})
    alins = [a for a in (pedido.get("alinhamentos") or []) if isinstance(a, dict) and a.get("elementos")]
    if not sups and not alins:
        return 400, {"erro": idioma.t("Escolha pelo menos uma superfície (com triângulos) ou uma estrada.")}
    try:
        return 200, {"ok": True, **landxml_cmp.exportar(c["pasta"] / f"{c['base']}_landxml.xml", c["nome"], sups, alins)}
    except PermissionError as e:
        return 409, {"erro": idioma.t("Não foi possível guardar {v}. Está aberto noutro programa?", v=Path(e.filename or '').name)}


def landxml_importar(pedido):
    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    import landxml_cmp
    try:
        r = landxml_cmp.importar(str(pedido.get("texto") or ""))
    except Exception as e:  # noqa: BLE001
        return 400, {"erro": idioma.t("Não foi possível ler o LandXML: {erro}", erro=e)}
    criadas, ids_criados = [], []
    for s in r["superficies"]:
        nome, k = s["nome"], 2
        nomes = {x["nome"].lower() for x in projeto_dados.ler_indice_sups(pid)["superficies"]}
        while nome.lower() in nomes:
            nome, k = f"{s['nome']} ({k})", k + 1
        code, d = projeto_dados.nova_sup(pid, nome)
        if code != 200:
            continue
        gravar_json(projeto_dados.arq_sup(pid, d["id"]), {"tipo": "consultop-superficie", "versao": 2,
                                                          "pontos": s["pontos"], "triangulos": s["triangulos"]}, indentar=False)
        criadas.append(nome)
        ids_criados.append(d["id"])
    # projeto começado sem dados: a superfície vazia do arranque dá lugar às importadas
    if ids_criados:
        ind = projeto_dados.ler_indice_sups(pid)
        vazias = {x["id"] for x in ind["superficies"] if x["id"] not in ids_criados
                  and not ((projeto_dados.arq_sup(pid, x["id"]) or Path("/nao")).is_file())}
        if vazias:
            if ind.get("edicao") in vazias or not ind.get("edicao"):
                ind["edicao"] = ids_criados[0]
            if ind.get("terreno") in vazias or not ind.get("terreno"):
                ind["terreno"] = ids_criados[0]
            ind["superficies"] = [x for x in ind["superficies"] if x["id"] not in vazias]
            projeto_dados.gravar_indice_sups(pid, ind)
    estradas = []
    if r["alinhamentos"]:
        obra = projeto_dados.ler_obra(pid)
        lista = obra.get("estradas") or []
        import time
        for i, a in enumerate(r["alinhamentos"]):
            lista.append({"id": f"e{int(time.time() * 1000):x}{i}", "nome": a["nome"], "pk0": a["pk0"], "pis": a["pis"],
                          "pivs": a["pivs"], "ligar": False, "esp": 20, "esq": 15, "dir": 15, "visivel": True})
            estradas.append(a["nome"])
        gravar_json(projeto_dados.arq_obra(pid), {**obra, "estradas": lista}, indentar=False)
    return 200, {"ok": True, "superficies": criadas, "estradas": estradas, "avisos": r["avisos"]}


def comparar_pontos(pedido):
    c = contexto(pedido)
    if not c or c["tipo"] != "projeto":
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    import grupos
    import landxml_cmp
    pid, sid, gid = c["id"], str(pedido.get("sup") or ""), str(pedido.get("grupo") or "")
    code, sup = projeto_dados.dados_sup(pid, sid)
    if code != 200 or not sup.get("triangulos"):
        return 400, {"erro": idioma.t("Essa superfície ainda não tem triângulos.")}
    pontos = projeto_dados.ler_pontos(pid)["pontos"]
    nome_grupo = "todos os pontos"
    if gid:
        lista = projeto_dados.ler_grupos(pid)
        g = next((x for x in lista if x["id"] == gid), None)
        if not g:
            return 404, {"erro": idioma.t("Grupo não encontrado.")}
        idx = grupos.avaliar(pontos, lista).get(gid, [])
        pontos, nome_grupo = [pontos[i] for i in idx], g["nome"]
    if not pontos:
        return 400, {"erro": idioma.t("Não há pontos para comparar.")}
    try:
        tol = abs(float(str(pedido.get("tolerancia", 0.05)).replace(",", ".")))
    except ValueError:
        tol = 0.05
    eixo = pedido.get("eixo") if isinstance(pedido.get("eixo"), dict) else None
    try:
        borda = abs(float(str(pedido.get("borda_max")).replace(",", "."))) if pedido.get("borda_max") not in (None, "", False) else None
    except ValueError:
        borda = None
    r = landxml_cmp.comparar(pontos, sup, tol, eixo, borda)
    _, regras = ler_regras()
    try:
        f = landxml_cmp.gravar_relatorio(r, c["pasta"], c["base"], {"projeto": c["nome"], "grupo": nome_grupo, "superficie": _nome_sup(pid, sid)},
                                         regras.get("config", {}))
    except PermissionError as e:
        return 409, {"erro": idioma.t("Não foi possível guardar {v}. Está aberto noutro programa?", v=Path(e.filename or '').name)}
    return 200, {"ok": True, "estatisticas": r["estatisticas"], "linhas": r["linhas"][:300], "ficheiros": f, "grupo": nome_grupo}


# ---------- Várias superfícies num projeto (gestor da Superfície) ----------
def sups_listar(pedido):
    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    return 200, projeto_dados.lista_sups(pid)


def sups_dados(pedido):
    return projeto_dados.dados_sup(str(pedido.get("projeto") or ""), str(pedido.get("sup") or ""))


# ---------- Keypoints (TIN em LandXML gerado pelo keypoints.py) ----------
def listar_keypoints(pedido):
    c = contexto(pedido)
    if not c:
        return 404, {"erro": idioma.t("Projeto ou nuvem não encontrado.")}
    pastas = []
    if c["tipo"] == "projeto":
        pastas.append((projeto_dados.pasta_saidas(c["id"]), "Projeto"))
    pastas += [(SAIDAS / n[: -len(SUFIXO)], n[: -len(SUFIXO)]) for n in c["nuvens"]]
    lista = []
    for pasta, rotulo in pastas:
        if not pasta.is_dir():
            continue
        for xml in sorted(pasta.glob("*_keypoints_*.xml")):
            ficha = ler_json(xml.with_suffix(".json"), {})
            try:
                rel = xml.relative_to(SAIDAS).as_posix()
            except ValueError:            # pasta de saídas escolhida pelo utilizador: "@<id>/ficheiro.xml"
                rel = f"@{c['id']}/{xml.name}"
            lista.append({"arquivo": rel, "origem": rotulo,
                          "nome": xml.stem, "tolerancia": ficha.get("tolerancia"),
                          "pontos": ficha.get("pontos") or ficha.get("keypoints"),
                          "zona": (ficha.get("zona") or {}).get("nome"), "classes": ficha.get("classes"),
                          "gerado_em": ficha.get("gerado_em")})
    return 200, lista


def ler_tin(arquivo_rel):
    base = SAIDAS
    rel = str(arquivo_rel)
    if rel.startswith("@") and "/" in rel:         # "@<id do projeto>/ficheiro.xml"
        base = projeto_dados.pasta_saidas(rel[1:].split("/", 1)[0]) or SAIDAS
        rel = rel.split("/", 1)[1]
    arquivo = (base / rel).resolve()
    if base.resolve() not in arquivo.parents or arquivo.suffix.lower() != ".xml" or not arquivo.is_file():
        return 404, {"erro": idioma.t("Ficheiro de keypoints não encontrado.")}
    indice, pontos, triangulos = {}, [], []
    try:
        for _, el in ET.iterparse(arquivo):
            tag = el.tag.rsplit("}", 1)[-1]
            if tag == "P":
                n, e, z = (float(v) for v in el.text.split()[:3])  # LandXML: norte, este, cota
                indice[el.get("id")] = len(pontos)
                pontos.append([f"K{el.get('id')}", e, n, z, "KP", "Keypoints"])
                el.clear()
            elif tag == "F":
                ids = el.text.split()[:3]
                if all(i in indice for i in ids):
                    triangulos.append([indice[i] for i in ids])
                el.clear()
    except (ET.ParseError, ValueError, AttributeError) as e:
        return 400, {"erro": idioma.t("Não foi possível ler o LandXML: {erro}", erro=e)}
    return 200, {"pontos": pontos, "triangulos": triangulos}


# ---------- Exportação DXF ----------
def exportar(pedido):
    c = contexto(pedido)
    if not c:
        return 404, {"erro": idioma.t("Projeto ou nuvem não encontrado.")}
    desenho = projeto_dados.ler_obra(c["id"]).get("desenho") if c.get("obra") else None
    _sup_vazia = not c["superficie"].is_file() or not (ler_json(c["superficie"], {}).get("pontos"))
    if _sup_vazia:
        # sem superfície: sai só o desenho CAD (se houver)
        if desenho and (desenho.get("linhas") or desenho.get("insercoes") or desenho.get("parcelas") or desenho.get("textos") or desenho.get("cotasDxf")):
            import geometria_dxf
            _, regras = ler_regras()
            try:
                r = geometria_dxf.exportar_desenho(desenho, c["pasta"], c["base"], regras.get("config", {}), regras.get("camadas"))
            except PermissionError:
                return 409, {"erro": idioma.t("Não foi possível guardar o DXF do desenho. Está aberto no CAD?")}
            return 200, {"ok": True, "arquivo": r["arquivo"], "pasta": r["pasta"], "contagem": {"linhas": r["linhas"]}}
        return 400, {"erro": idioma.t("Ainda não há superfície nem desenho para exportar.")}
    try:
        import topo
    except ImportError as e:
        return 500, {"erro": idioma.t("Falta uma peça do Vértice ({peca}). Volte a instalar o programa com o instalador.", peca=f"ezdxf: {e}")}
    _, regras = ler_regras()
    regras.pop("_origem", None)
    saida = c["pasta"] / f"{c['base']}_planta.dxf"
    saida.parent.mkdir(parents=True, exist_ok=True)
    try:
        sup = topo.ler_superficie(c["superficie"])
        if pedido.get("projeto"):
            # os pontos do projeto que não estão na superfície (ex.: cotas pickadas depois de a superfície ser feita com
            # keypoints) também vão para a planta, com o estilo do código; ficam no fim da lista, por isso não entram nos
            # triângulos nem nas curvas. Os keypoints importados como pontos (descrição KP) ficam de fora.
            dp = projeto_dados.ler_pontos(pedido["projeto"])
            na_sup = {p.numero for p in sup["pontos_obj"]}
            origens = dp.get("origens") or {}
            for q in dp.get("pontos") or []:
                num = str(q.get("num"))
                if num in na_sup or str(q.get("desc") or "").strip().upper() == "KP":
                    continue
                try:
                    org = q.get("origem") if "nuvem" in q else origens.get(str(q.get("origem")), q.get("origem") or "")
                    sup["pontos_obj"].append(topo.Ponto(num, float(q["x"]), float(q["y"]), float(q["z"]), str(q.get("desc") or ""), str(org or "")))
                except (KeyError, TypeError, ValueError):
                    continue
        forcadas = None
        if pedido.get("projeto"):          # grupos com estilo próprio ("mostrar como", estilo de ponto, de etiqueta, camada)
            import grupos
            lista = projeto_dados.ler_grupos(pedido["projeto"])
            if any(grupos.tem_estilo(g) for g in lista):
                # os grupos avaliam-se sobre os pontos da superfície (são os que vão para o DXF),
                # com a origem e a fonte que esses números têm na base do projeto
                base = {str(p["num"]): p for p in projeto_dados.ler_pontos(pedido["projeto"])["pontos"]}
                pts = [{"num": p.numero, "x": p.e, "y": p.n, "z": p.z, "desc": p.descricao, "origem": p.origem,
                        "fonte": base.get(p.numero, {}).get("fonte", "")} for p in sup["pontos_obj"]]
                por_num = {p.numero: p for p in sup["pontos_obj"]}
                forcadas = grupos.regras_forcadas(pts, lista, regras,
                                                  lambda n: topo.escolher_regra(por_num[n], regras, False))
        contagem = topo.exportar_superficie(sup, saida, regras, forcadas)
        import ezdxf
        import geometria_dxf
        doc = ezdxf.readfile(saida)
        # camadas padrão da Biblioteca (cor e tipo de linha) nas camadas da planta com o mesmo nome
        geometria_dxf.aplicar_camadas_biblioteca(doc, regras.get("camadas"))
        if desenho and (desenho.get("linhas") or desenho.get("parcelas") or desenho.get("insercoes") or desenho.get("textos") or desenho.get("cotasDxf")):   # desenho CAD, blocos, textos, parcelas
            # as camadas que o desenho vai criar também ganham o estilo da Biblioteca; as do CAD do projeto aplicam-se por cima
            usadas = {l.get("camada") for l in (desenho.get("linhas") or [])} | {t.get("camada") for t in (desenho.get("textos") or [])}
            geometria_dxf.aplicar_camadas_biblioteca(doc, [{**cm, "criar": True} for cm in (regras.get("camadas") or []) if cm.get("nome") in usadas])
            n = geometria_dxf.acrescentar_desenho(doc, desenho, float(regras.get("config", {}).get("escala", 500)),
                                                  float(regras.get("config", {}).get("altura_texto_mm", 2)))
            if isinstance(contagem, dict):
                contagem["linhas_cad"] = n
        doc.saveas(saida)
    except PermissionError:
        return 409, {"erro": idioma.t("Não foi possível guardar {name}. Está aberto no CAD? Feche-o e tente de novo.", name=saida.name)}
    except Exception as e:  # mostrar o erro na janela em vez de cair
        return 500, {"erro": idioma.t("Falha ao exportar: {erro}", erro=e)}
    return 200, {"ok": True, "arquivo": saida.name, "pasta": str(saida.parent), "contagem": contagem}


# ---------- Blocos da secção tipo das estradas (biblioteca global) ----------
ARQ_BLOCOS = PROJETOS / "blocos_seccao.json"
ARQ_BLOCOS_PADRAO = PASTA_APP / "blocos_seccao_padrao.json"


def ler_blocos():
    d = ler_json(ARQ_BLOCOS, None)
    if isinstance(d, dict) and isinstance(d.get("blocos"), list):
        return 200, {**d, "_origem": "utilizador"}
    return 200, {**ler_json(ARQ_BLOCOS_PADRAO, {"blocos": []}), "_origem": "padrao"}


def gravar_blocos(pedido):
    blocos = pedido.get("blocos")
    if not isinstance(blocos, list):
        return 400, {"erro": idioma.t("Lista de blocos inválida.")}
    ids = set()
    for b in blocos:
        if not isinstance(b, dict) or not re.fullmatch(r"[\w-]{1,60}", str(b.get("id", ""))) or b["id"] in ids:
            return 400, {"erro": idioma.t("Identificador de bloco inválido ou repetido.")}
        if not str(b.get("nome", "")).strip():
            return 400, {"erro": idioma.t("Todos os blocos precisam de nome.")}
        if not isinstance(b.get("passos"), list) or not isinstance(b.get("parametros"), list):
            return 400, {"erro": idioma.t("O bloco {nome} não tem o formato esperado.", nome=b['nome'])}
        ids.add(b["id"])
    if ARQ_BLOCOS.exists():
        shutil.copyfile(ARQ_BLOCOS, ARQ_BLOCOS.with_name(ARQ_BLOCOS.name + ".bak"))
    gravar_json(ARQ_BLOCOS, {"versao": 1, "blocos": blocos})
    return 200, {"ok": True}


def repor_blocos():
    if ARQ_BLOCOS.exists():
        shutil.copyfile(ARQ_BLOCOS, ARQ_BLOCOS.with_name(ARQ_BLOCOS.name + ".bak"))
        ARQ_BLOCOS.unlink()
    return ler_blocos()


# ---------- Perfis (longitudinal, transversais e planta do eixo) em DXF ----------
def exportar_perfil(pedido):
    c = contexto(pedido)
    if not c:
        return 404, {"erro": idioma.t("Projeto ou nuvem não encontrado.")}
    P = pedido.get("perfil")
    if not isinstance(P, dict) or not isinstance(P.get("linha"), list) or len(P["linha"]) < 2:
        return 400, {"erro": idioma.t("Perfil inválido.")}
    try:
        import perfis_dxf
    except ImportError as e:
        return 500, {"erro": idioma.t("Falta uma peça do Vértice ({peca}). Volte a instalar o programa com o instalador.", peca=f"ezdxf: {e}")}
    _, regras = ler_regras()
    try:
        r = perfis_dxf.exportar(P, c["pasta"], c["base"], regras.get("config", {}))
    except PermissionError as e:
        return 409, {"erro": idioma.t("Não foi possível guardar {v}. Está aberto no CAD? Feche-o e tente de novo.", v=Path(e.filename or '').name)}
    except ValueError as e:
        return 400, {"erro": str(e)}
    return 200, {"ok": True, **r}


def exportar_rotunda(pedido):
    c = contexto(pedido)
    if not c:
        return 404, {"erro": idioma.t("Projeto ou nuvem não encontrado.")}
    R = pedido.get("rotunda")
    if not isinstance(R, dict) or "Re" not in R:
        return 400, {"erro": idioma.t("Rotunda inválida.")}
    import rotunda_dxf
    _, regras = ler_regras()
    try:
        return 200, {"ok": True, **rotunda_dxf.exportar(R, c["pasta"], c["base"], regras.get("config", {}))}
    except PermissionError as e:
        return 409, {"erro": idioma.t("Não foi possível guardar {v}. Está aberto no CAD?", v=Path(e.filename or '').name)}


def exportar_geometria(pedido):
    c = contexto(pedido)
    if not c:
        return 404, {"erro": idioma.t("Projeto ou nuvem não encontrado.")}
    import geometria_dxf
    _, regras = ler_regras()
    try:
        return 200, {"ok": True, **geometria_dxf.exportar(pedido, c["pasta"], c["base"], regras.get("config", {}))}
    except PermissionError as e:
        return 409, {"erro": idioma.t("Não foi possível guardar {v}. Está aberto no CAD?", v=Path(e.filename or '').name)}


# ---------- Ortofoto por baixo da triangulação ----------
# Lida com o GDAL: GeoTIFF, JPG/PNG com ficheiro de georreferência (.jgw/.pgw/.tfw), JPEG 2000, VRT
# e ECW se o GDAL instalado tiver esse formato. A imagem é recortada e reduzida no servidor,
# só para a zona que está à vista, por isso ortofotos de vários GB não pesam no editor.
ESTADO_ORTO = {}   # caminho -> "a_preparar" | "pronto" | "erro: ..."
TRAVA_DIALOGO = threading.Lock()
TIPOS_ORTO = "*.tif *.tiff *.ecw *.jp2 *.jpg *.jpeg *.png *.vrt"


def _gdal():
    try:
        from osgeo import gdal
    except ImportError:
        return None
    gdal.UseExceptions()
    return gdal


def _sem_gdal_topo():
    return 500, {"erro": idioma.t("Falta uma peça do Vértice ({peca}). Volte a instalar o programa com o instalador.", peca="GDAL")}


def _abrir(gdal, caminho):
    try:
        return gdal.Open(str(caminho))
    except RuntimeError as e:
        if Path(caminho).suffix.lower() == ".ecw" and not gdal.GetDriverByName("ECW"):
            raise ValueError(idioma.t("Este GDAL não lê ECW (o formato precisa de uma licença da Hexagon). Exporte a ortofoto em GeoTIFF com compressão JPEG: fica leve e abre aqui."))
        raise ValueError(idioma.t("Não foi possível abrir a imagem: {erro}", erro=e))


def _preparar(caminho):
    """Cria as reduções (.ovr) uma vez, para o zoom afastado ficar rápido."""
    gdal = _gdal()
    ESTADO_ORTO[caminho] = "a_preparar"
    try:
        ds = gdal.Open(caminho)
        b = ds.GetRasterBand(1)
        if ds.RasterCount == 3 and b.DataType == gdal.GDT_Byte:
            gdal.SetConfigOption("COMPRESS_OVERVIEW", "JPEG")
            gdal.SetConfigOption("PHOTOMETRIC_OVERVIEW", "YCBCR")
            gdal.SetConfigOption("INTERLEAVE_OVERVIEW", "PIXEL")
        else:
            gdal.SetConfigOption("COMPRESS_OVERVIEW", "DEFLATE")
        niveis, lado = [], max(ds.RasterXSize, ds.RasterYSize)
        f = 2
        while lado / f > 512:
            niveis.append(f)
            f *= 2
        ds.BuildOverviews("AVERAGE", niveis)
        ds = None
        ESTADO_ORTO[caminho] = "pronto"
    except Exception as e:
        ESTADO_ORTO[caminho] = f"erro: {e}"


def _info_orto(c):
    d = ler_json(c["orto"], None)
    if not d or not Path(d.get("caminho", "")).is_file():
        return None
    d["estado"] = ESTADO_ORTO.get(d["caminho"], "pronto")
    d["nome"] = Path(d["caminho"]).name
    return d


def info_ortofoto(pedido):
    c = contexto(pedido)
    if not c:
        return 404, {"erro": idioma.t("Projeto ou nuvem não encontrado.")}
    return 200, _info_orto(c) or {}


def escolher_ortofoto(pedido):
    c = contexto(pedido)
    if not c:
        return 404, {"erro": idioma.t("Projeto ou nuvem não encontrado.")}
    gdal = _gdal()
    if not gdal:
        return _sem_gdal_topo()
    if not TRAVA_DIALOGO.acquire(blocking=False):
        return 409, {"erro": idioma.t("A janela de escolha já está aberta (veja a barra de tarefas).")}
    try:
        import tkinter as tk
        from tkinter import filedialog

        raiz = tk.Tk()
        raiz.withdraw()
        raiz.attributes("-topmost", True)
        anterior = ler_json(c["orto"], {}).get("caminho")
        caminho = filedialog.askopenfilename(
            parent=raiz, title="Escolher ortofoto",
            initialdir=str(Path(anterior).parent) if anterior else str(Path.home()),
            filetypes=[("Ortofotos", TIPOS_ORTO), ("Todos os arquivos", "*.*")])
        raiz.destroy()
    finally:
        TRAVA_DIALOGO.release()
    if not caminho:
        return 200, {"cancelado": True}
    return definir_ortofoto(c, caminho)


def definir_ortofoto(c, caminho):
    gdal = _gdal()
    if not gdal:
        return _sem_gdal_topo()
    caminho = str(Path(caminho).resolve())
    try:
        ds = _abrir(gdal, caminho)
    except ValueError as e:
        return 400, {"erro": str(e)}
    gt = ds.GetGeoTransform(can_return_null=True)
    if not gt or gt == (0, 1, 0, 0, 0, 1):
        return 400, {"erro": idioma.t("A imagem não tem georreferência. Exporte-a com o ficheiro de coordenadas (.tfw, .jgw, .pgw) ou em GeoTIFF.")}
    w, h = ds.RasterXSize, ds.RasterYSize
    xs = [gt[0] + px * gt[1] + py * gt[2] for px, py in ((0, 0), (w, 0), (0, h), (w, h))]
    ys = [gt[3] + px * gt[4] + py * gt[5] for px, py in ((0, 0), (w, 0), (0, h), (w, h))]
    d = {"caminho": caminho, "extensao": [min(xs), min(ys), max(xs), max(ys)],
         "largura": w, "altura": h, "pixel_m": abs(gt[1])}
    gravar_json(c["orto"], d)
    sem_reducoes = ds.GetRasterBand(1).GetOverviewCount() == 0
    ds = None
    if sem_reducoes and max(w, h) > 4096 and ESTADO_ORTO.get(caminho) != "a_preparar":
        ESTADO_ORTO[caminho] = "a_preparar"
        threading.Thread(target=_preparar, args=(caminho,), daemon=True).start()
    return 200, _info_orto(c)


def remover_ortofoto(pedido):
    c = contexto(pedido)
    if not c:
        return 404, {"erro": idioma.t("Projeto ou nuvem não encontrado.")}
    c["orto"].unlink(missing_ok=True)
    return 200, {"ok": True}


def imagem_ortofoto(q):
    """PNG da ortofoto para o retângulo pedido (coordenadas reais), já à escala do ecrã."""
    c = contexto(q)
    d = _info_orto(c) if c else None
    if not d:
        return 404, None
    gdal = _gdal()
    if not gdal:
        return 500, None
    try:
        x0, y0, x1, y1 = (float(q[k]) for k in ("x0", "y0", "x1", "y1"))
        w = max(16, min(int(float(q["w"])), 3000))
        h = max(16, min(int(float(q["h"])), 3000))
        assert x1 > x0 and y1 > y0
    except (KeyError, ValueError, AssertionError):
        return 400, None
    e = d["extensao"]
    if x1 < e[0] or x0 > e[2] or y1 < e[1] or y0 > e[3]:
        return 204, None   # nada da ortofoto à vista
    try:
        src = _abrir(gdal, d["caminho"])
        mem = gdal.Warp("", src, format="MEM", outputBounds=(x0, y0, x1, y1), width=w, height=h,
                        resampleAlg="bilinear", dstAlpha=True, multithread=True)
        n = mem.RasterCount
        bandas = ([1, 2, 3] if n - 1 >= 3 else [1]) + [n]
        nome = f"/vsimem/orto_{uuid.uuid4().hex}.png"
        opcoes = {"format": "PNG", "bandList": bandas}
        if mem.GetRasterBand(1).DataType != gdal.GDT_Byte:
            opcoes.update(outputType=gdal.GDT_Byte, scaleParams=[[]] * len(bandas))
        gdal.Translate(nome, mem, **opcoes)
        f = gdal.VSIFOpenL(nome, "rb")
        gdal.VSIFSeekL(f, 0, 2)
        tamanho = gdal.VSIFTellL(f)
        gdal.VSIFSeekL(f, 0, 0)
        dados = gdal.VSIFReadL(1, tamanho, f)
        gdal.VSIFCloseL(f)
        gdal.Unlink(nome)
        return 200, dados
    except Exception:
        return 500, None


# ---------- Importar blocos desenhados no CAD (DXF) ----------
def importar_blocos(pedido):
    """Abre a janela para escolher um DXF e devolve os blocos que lá encontrar."""
    if not TRAVA_DIALOGO.acquire(blocking=False):
        return 409, {"erro": idioma.t("A janela de escolha já está aberta (veja a barra de tarefas).")}
    try:
        import tkinter as tk
        from tkinter import filedialog

        raiz = tk.Tk()
        raiz.withdraw()
        raiz.attributes("-topmost", True)
        caminho = filedialog.askopenfilename(
            parent=raiz, title="Escolher o DXF com os blocos",
            filetypes=[("Desenho DXF", "*.dxf"), ("Todos os arquivos", "*.*")])
        raiz.destroy()
    finally:
        TRAVA_DIALOGO.release()
    if not caminho:
        return 200, {"cancelado": True}
    if Path(caminho).suffix.lower() == ".dwg":
        return 400, {"erro": idioma.t("Este ficheiro é DWG. No ZWCAD, use Guardar como → DXF e escolha o DXF.")}
    return ler_blocos_dxf(caminho)


def ler_blocos_dxf(caminho):
    try:
        import ezdxf
        from ezdxf import path as ezpath
        from ezdxf import recover
    except ImportError:
        return 500, {"erro": idioma.t("Falta uma peça do Vértice ({peca}). Volte a instalar o programa com o instalador.", peca="ezdxf")}
    try:
        doc, _ = recover.readfile(caminho)
    except Exception as e:
        return 400, {"erro": idioma.t("Não foi possível ler o DXF: {erro}", erro=e)}

    blocos = []
    for blk in doc.blocks:
        nome = blk.name
        if nome.startswith("*") or blk.is_any_layout or blk.block.is_xref or nome.startswith("A$C"):
            continue
        bx, by = blk.block.dxf.base_point.x, blk.block.dxf.base_point.y
        elementos, avisos = [], set()

        def entidades(fonte, nivel=0):
            for e in fonte:
                if e.dxftype() == "INSERT" and nivel < 6:  # blocos dentro de blocos
                    try:
                        yield from entidades(e.virtual_entities(), nivel + 1)
                    except Exception:
                        avisos.add("um bloco interno não pôde ser lido")
                else:
                    yield e

        lista = list(entidades(blk))
        # tolerância para transformar curvas em segmentos: 1/150 do tamanho do bloco
        xs, ys = [], []
        for e in lista:
            try:
                for v in ezpath.make_path(e).flattening(1):
                    xs.append(v.x); ys.append(v.y)
            except Exception:
                pass
        tam = max((max(xs) - min(xs)) if xs else 1, (max(ys) - min(ys)) if ys else 1, 1e-6)
        tol = tam / 150

        def p(v):
            return [round(v[0] - bx, 6), round(v[1] - by, 6)]

        for e in lista:
            t = e.dxftype()
            cor = e.dxf.get("color", 256)
            base = {"cor": cor} if 1 <= cor <= 255 else {}
            try:
                if t == "LINE":
                    elementos.append({"tipo": "linha", "de": p(e.dxf.start), "ate": p(e.dxf.end), **base})
                elif t == "CIRCLE" and abs(e.dxf.extrusion[2] - 1) < 1e-9:
                    elementos.append({"tipo": "circulo", "centro": p(e.dxf.center),
                                      "raio": round(e.dxf.radius, 6), **base})
                elif t in ("ARC", "CIRCLE", "ELLIPSE", "SPLINE", "LWPOLYLINE", "POLYLINE"):
                    fechada = bool(getattr(e, "closed", False) or getattr(e, "is_closed", False))
                    for sub in ezpath.make_path(e).sub_paths():
                        pts = [p(v) for v in sub.flattening(tol)]
                        if len(pts) >= 2:
                            if pts[0] == pts[-1] and len(pts) > 2:
                                pts, fechada = pts[:-1], True
                            elementos.append({"tipo": "polilinha", "pontos": pts, "fechada": fechada, **base})
                elif t == "HATCH":
                    for sub in ezpath.from_hatch(e):
                        pts = [p(v) for v in sub.flattening(tol)]
                        if len(pts) >= 3:
                            if e.dxf.solid_fill:
                                elementos.append({"tipo": "preenchimento", "pontos": pts, **base})
                            else:  # tramas com padrão: fica o contorno
                                elementos.append({"tipo": "polilinha", "pontos": pts, "fechada": True, **base})
                                avisos.add("tramas com padrão ficaram só com o contorno")
                elif t in ("SOLID", "TRACE"):
                    v = [e.dxf.vtx0, e.dxf.vtx1, e.dxf.vtx3, e.dxf.vtx2]  # ordem do SOLID
                    elementos.append({"tipo": "preenchimento", "pontos": [p(x) for x in v], **base})
                elif t == "TEXT":
                    alinhar, ponto, _ = e.get_placement()
                    elementos.append({"tipo": "texto", "texto": e.dxf.text, "pos": p(ponto),
                                      "alinhar": alinhar.name, "altura": round(e.dxf.height, 6),
                                      "rotacao": e.dxf.rotation, **base})
                elif t == "MTEXT":
                    canto = ["TOP_LEFT", "TOP_CENTER", "TOP_RIGHT", "MIDDLE_LEFT", "MIDDLE_CENTER", "MIDDLE_RIGHT",
                             "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT"][max(1, min(9, e.dxf.attachment_point)) - 1]
                    elementos.append({"tipo": "texto", "texto": " ".join(e.plain_text().split()),
                                      "pos": p(e.dxf.insert), "alinhar": canto, "altura": round(e.dxf.char_height, 6),
                                      "rotacao": e.get_rotation(), **base})
                elif t in ("ATTDEF", "POINT"):
                    continue  # atributos e nós do Civil 3D não fazem parte do desenho do símbolo
                else:
                    avisos.add(f"{t} não suportado")
            except Exception:
                avisos.add(f"um {t} não pôde ser lido")
        if elementos:
            caixa = _caixa(elementos)
            blocos.append({"nome": nome, "elementos": elementos, "caixa": caixa, "avisos": sorted(avisos)})
    if not blocos:
        return 400, {"erro": idioma.t("Não encontrei blocos com desenho neste DXF. Confirme que os símbolos estão definidos como blocos (comando BLOCK) antes de guardar.")}
    return 200, {"arquivo": Path(caminho).name, "blocos": sorted(blocos, key=lambda b: b["nome"].lower())}


def _caixa(elementos):
    xs, ys = [], []
    for el in elementos:
        if el["tipo"] == "circulo":
            (cx, cy), r = el["centro"], el["raio"]
            xs += [cx - r, cx + r]; ys += [cy - r, cy + r]
        elif el["tipo"] == "linha":
            xs += [el["de"][0], el["ate"][0]]; ys += [el["de"][1], el["ate"][1]]
        elif el["tipo"] in ("polilinha", "preenchimento"):
            xs += [q[0] for q in el["pontos"]]; ys += [q[1] for q in el["pontos"]]
        elif el["tipo"] == "texto":
            x, y = el["pos"]; h = el.get("altura", 1)
            xs += [x, x + h * 0.6 * len(el.get("texto", ""))]; ys += [y, y + h]
    return [min(xs), min(ys), max(xs), max(ys)] if xs else [0, 0, 0, 0]


# ---------- Superfícies guardadas (para comparar volumes e perfis) ----------
def listar_superficies():
    lista = []
    for pid in projeto_dados.ids():
        if projeto_dados.tem_superficie(pid):
            nome = ler_json(projeto_dados.arq(pid, "projeto"), {}).get("nome", pid)
            lista.append({"tipo": "projeto", "id": pid, "nome": nome})
    if SAIDAS.is_dir():
        for f in sorted(SAIDAS.glob("*/superficie.topo.json")):
            nuvem = f.parent.name + SUFIXO
            if (DADOS / nuvem).is_file():
                lista.append({"tipo": "nuvem", "id": nuvem, "nome": f.parent.name})
    return 200, lista


# ---------- Ortofoto em mosaicos (como um mapa da internet) ----------
# O editor pede pedaços de 512 px numa pirâmide de níveis: nível 0 é a resolução da
# ortofoto, cada nível acima tem metade da resolução. Cada mosaico é feito uma vez,
# em JPEG (rápido e leve), e fica guardado em memória para voltar a ser pedido.
from collections import OrderedDict

LADO_MOSAICO = 512
CACHE_MOSAICOS = OrderedDict()   # (caminho, nivel, i, j) -> bytes JPEG (ou b"" se vazio)
LIMITE_CACHE = 800
TRAVA_CACHE = threading.Lock()
_LOCAL = threading.local()       # um dataset GDAL aberto por fio de execução


def _dataset(gdal, caminho):
    abertos = getattr(_LOCAL, "abertos", None)
    if abertos is None:
        abertos = _LOCAL.abertos = {}
    if caminho not in abertos:
        abertos.clear()
        abertos[caminho] = _abrir(gdal, caminho)
    return abertos[caminho]


def mosaico_ortofoto(q):
    c = contexto(q)
    d = _info_orto(c) if c else None
    if not d:
        return 404, None
    try:
        nivel, i, j = int(q["n"]), int(q["i"]), int(q["j"])
        assert 0 <= nivel <= 20 and i >= 0 and j >= 0
    except (KeyError, ValueError, AssertionError):
        return 400, None
    chave = (d["caminho"], nivel, i, j)
    with TRAVA_CACHE:
        if chave in CACHE_MOSAICOS:
            CACHE_MOSAICOS.move_to_end(chave)
            dados = CACHE_MOSAICOS[chave]
            return (200, dados) if dados else (204, None)
    gdal = _gdal()
    if not gdal:
        return 500, None
    e = d["extensao"]
    lado_m = LADO_MOSAICO * d["pixel_m"] * (2 ** nivel)
    x0, y1 = e[0] + i * lado_m, e[3] - j * lado_m
    x1, y0 = x0 + lado_m, y1 - lado_m
    dados = b""
    if not (x0 >= e[2] or y1 <= e[1]):
        try:
            src = _dataset(gdal, d["caminho"])
            # fora da imagem fica cinzento escuro, a cor de fundo do editor
            mem = gdal.Warp("", src, format="MEM", outputBounds=(x0, y0, x1, y1),
                            width=LADO_MOSAICO, height=LADO_MOSAICO, resampleAlg="average" if nivel else "bilinear",
                            dstAlpha=True, warpOptions=["INIT_DEST=18"], multithread=True)
            n = mem.RasterCount
            bandas = [1, 2, 3] if n - 1 >= 3 else [1, 1, 1]
            nome = f"/vsimem/mosaico_{uuid.uuid4().hex}.jpg"
            opcoes = {"format": "JPEG", "bandList": bandas, "creationOptions": ["QUALITY=85"]}
            if mem.GetRasterBand(1).DataType != gdal.GDT_Byte:
                opcoes.update(outputType=gdal.GDT_Byte, scaleParams=[[]] * 3)
            gdal.Translate(nome, mem, **opcoes)
            f = gdal.VSIFOpenL(nome, "rb")
            gdal.VSIFSeekL(f, 0, 2)
            tam = gdal.VSIFTellL(f)
            gdal.VSIFSeekL(f, 0, 0)
            dados = gdal.VSIFReadL(1, tam, f)
            gdal.VSIFCloseL(f)
            gdal.Unlink(nome)
        except Exception:
            return 500, None
    with TRAVA_CACHE:
        CACHE_MOSAICOS[chave] = dados
        while len(CACHE_MOSAICOS) > LIMITE_CACHE:
            CACHE_MOSAICOS.popitem(last=False)
    return (200, dados) if dados else (204, None)
