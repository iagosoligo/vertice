"""registo.py — Registo e georreferenciação de nuvens (visualizador → separador Registo; página: registo.js).

Enquanto se trabalha, as nuvens não mudam: cada uma tem só uma matriz 4×4 (rígida) guardada no projeto, em
`registo.json`, e o visualizador mostra-a já transformada. Os pontos de ligação (na nuvem → ponto do projeto,
ponto noutra nuvem ou coordenadas escritas) também ficam lá.

"Aplicar" grava uma nuvem NOVA com a transformação (a original fica como estava), ao lado da original, e um
`<nova>.registo.json` com a matriz, os pontos de ligação e os resíduos (para se saber de onde veio).
Nuvens pequenas gravam-se de uma vez (writers.copc); as grandes passam por LAS em blocos e pelo untwine,
como no processamento, para não faltar memória.

Rotas: GET  /api/registo/estado?projeto=ID       → o registo.json do projeto
       POST /api/registo/gravar  {projeto, estado}
       POST /api/registo/aplicar {projeto, nuvem, matriz, nome, resumo}  → {tarefa}
       POST /api/registo/icp {projeto, nuvem, matriz, referencias, modo, voxel, dmax, zona?} → {tarefa}
            (afinação automática por ICP, registo_icp.py; o resultado vem na tarefa: resultado.D)
       POST /api/registo/grosseiro {projeto, nuvem, matriz, referencias, zona?} → {tarefa}  (sem aproximar à mão)
       POST /api/registo/pares {projeto, nuvens, modo, voxel, dmax} → {tarefa}  (ICP par a par, registo_bloco.py)
       POST /api/registo/bloco {modo, nuvens, pares, ligacoes, sigma} → ajuste em bloco (só calcula)
  Grupos rígidos: o ICP e a procura aceitam "grupo" (as outras nuvens do grupo da móvel, que mexem com ela);
  a medição dos pares aceita "corpos" ({nuvem: grupo}; não mede pares dentro do mesmo grupo).
       POST /api/registo/trocos/planear | /trocos/partir → partir uma leitura SLAM em troços (registo_trocos.py)
       GET  /api/registo/tarefa?id=...           → progresso da gravação, do ICP ou dos pares
"""
import json
import math
import shutil
import tempfile
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path

import projeto_dados
import idioma

NOME_ESTADO = "registo.json"
TRAVA_REGISTO = threading.Lock()
TAREFAS_REGISTO = {}
VEZES_MEMORIA = 2.5            # como no processar.py: gravar um COPC em memória pede ~2,5× os pontos
BYTES_POR_PONTO = 40
PONTOS_POR_PARTE = 5_000_000   # pontos por ficheiro LAS no caminho do untwine


def agora():
    return datetime.now().isoformat(timespec="seconds")


def _arq_estado(pid):
    p = projeto_dados.pasta(pid)
    return p / NOME_ESTADO if p and p.is_dir() else None


def _matriz_valida(m):
    """Lista de 16 números (por linhas), rígida (rotação ortonormal) e com a última linha 0 0 0 1."""
    if not isinstance(m, list) or len(m) != 16:
        return None
    try:
        m = [float(v) for v in m]
    except (TypeError, ValueError):
        return None
    if not all(math.isfinite(v) for v in m):
        return None
    if max(abs(m[12]), abs(m[13]), abs(m[14]), abs(m[15] - 1)) > 1e-9:
        return None
    R = [m[0:3], m[4:7], m[8:11]]
    for i in range(3):
        for j in range(3):
            prod = sum(R[k][i] * R[k][j] for k in range(3))
            if abs(prod - (1.0 if i == j else 0.0)) > 1e-6:
                return None
    return m


def ler_estado(pid):
    arq = _arq_estado(pid)
    if not arq:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    if not arq.is_file():
        return 200, {"versao": 1, "nuvens": {}, "ligacoes": [], "modo": "rumo"}
    try:
        d = json.loads(arq.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return 500, {"erro": idioma.t("O {ficheiro} do projeto está ilegível.", ficheiro=NOME_ESTADO)}
    return 200, d if isinstance(d, dict) else {"versao": 1, "nuvens": {}, "ligacoes": []}


def gravar_estado(pedido):
    pid = str(pedido.get("projeto") or "")
    arq = _arq_estado(pid)
    estado = pedido.get("estado")
    if not arq:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    if not isinstance(estado, dict) or not isinstance(estado.get("nuvens", {}), dict):
        return 400, {"erro": idioma.t("Estado do registo inválido.")}
    for nome, n in estado.get("nuvens", {}).items():
        if not isinstance(n, dict) or _matriz_valida(n.get("matriz")) is None:
            return 400, {"erro": idioma.t("Matriz inválida para {nome}.", nome=nome)}
    estado["versao"] = 1
    estado["atualizado_em"] = agora()
    with TRAVA_REGISTO:
        tmp = arq.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(estado, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(arq)
    return 200, {"ok": True}


# ---------------------------------------------------------------- aplicar (gravar a nuvem nova)
def _texto_matriz(m):
    return " ".join(repr(float(v)) for v in m)


def _info_nuvem(arq):
    import pdal

    p = pdal.Pipeline(json.dumps([{"type": "readers.copc", "filename": str(arq), "count": 0}]))
    p.execute()
    md = p.metadata
    md = md.get("metadata", md)
    r = md.get("readers.copc", md)
    if isinstance(r, list):
        r = r[0]
    return {"n": int(r.get("count") or 0), "formato": int(r.get("dataformat_id") or 6),
            "escala": float(r.get("scale_x") or 0.001),
            "min": [float(r.get(k) or 0) for k in ("minx", "miny", "minz")],
            "max": [float(r.get(k) or 0) for k in ("maxx", "maxy", "maxz")],
            "srs": (r.get("srs") or {}).get("wkt") or (r.get("comp_spatialreference") or "")}


def _caixa_transformada(info, m):
    xs, ys, zs = [], [], []
    for x in (info["min"][0], info["max"][0]):
        for y in (info["min"][1], info["max"][1]):
            for z in (info["min"][2], info["max"][2]):
                xs.append(m[0] * x + m[1] * y + m[2] * z + m[3])
                ys.append(m[4] * x + m[5] * y + m[6] * z + m[7])
                zs.append(m[8] * x + m[9] * y + m[10] * z + m[11])
    return [min(xs), min(ys), min(zs)], [max(xs), max(ys), max(zs)]


def _gravar_nuvem(tarefa, origem, destino, m, forcar_untwine=False):
    import pdal

    import processar

    info = _info_nuvem(origem)
    tarefa.update(pontos=info["n"])
    escala = min(max(info["escala"], 0.0001), 0.001)
    transf = {"type": "filters.transformation", "matrix": _texto_matriz(m)}
    livre = processar.memoria_livre()
    precisa = info["n"] * BYTES_POR_PONTO * VEZES_MEMORIA
    usar_untwine = forcar_untwine or (livre is not None and precisa > 0.6 * livre)
    if usar_untwine and not processar.caminho_untwine():
        raise RuntimeError(idioma.t("A nuvem não cabe na memória e o untwine não foi encontrado no Python do programa."))
    tmp_copc = destino.with_name(destino.name.replace(".copc.laz", ".tmp.copc.laz"))
    if not usar_untwine:
        tarefa["etapa"] = idioma.t("A transformar e a guardar a nuvem…")
        escritor = {"type": "writers.copc", "filename": str(tmp_copc), "scale_x": escala, "scale_y": escala,
                    "scale_z": escala, "extra_dims": "all"}
        pdal.Pipeline(json.dumps([{"type": "readers.copc", "filename": str(origem)}, transf, escritor])).execute()
    else:
        mn, _mx = _caixa_transformada(info, m)
        pasta_tmp = Path(tempfile.mkdtemp(prefix="vertice_registo_", dir=str(destino.parent)))
        try:
            pasta_las = pasta_tmp / "las"
            pasta_las.mkdir()
            tarefa["etapa"] = idioma.t("A transformar a nuvem (em partes, para não faltar memória)…")
            escritor = {"type": "writers.las", "filename": str(pasta_las / "parte_#.las"), "minor_version": 4,
                        "dataformat_id": info["formato"], "scale_x": escala, "scale_y": escala, "scale_z": escala,
                        "offset_x": math.floor(mn[0]), "offset_y": math.floor(mn[1]), "offset_z": math.floor(mn[2]),
                        "extra_dims": "all"}
            # partir em ficheiros pelo número de pontos (filters.chipper não é preciso: o untwine junta tudo)
            p = pdal.Pipeline(json.dumps([{"type": "readers.copc", "filename": str(origem)}, transf,
                                          {"type": "filters.divider", "capacity": PONTOS_POR_PARTE}, escritor]))
            if p.streamable:
                p.execute_streaming(chunk_size=1_000_000)
            else:
                p.execute()
            tarefa["etapa"] = idioma.t("A juntar num COPC (untwine)…")
            processar.gravar_com_untwine(pasta_las, tmp_copc, pasta_tmp / "untwine")
        finally:
            shutil.rmtree(pasta_tmp, ignore_errors=True)
    if not tmp_copc.is_file():
        raise RuntimeError(idioma.t("A nuvem nova não foi guardada."))
    tmp_copc.replace(destino)


def _correr_aplicar(tarefa, origem, destino, m, resumo, forcar_untwine):
    t0 = time.perf_counter()
    try:
        _gravar_nuvem(tarefa, origem, destino, m, forcar_untwine)
        nota = {"tipo": "vertice_registo", "versao": 1, "feito_em": agora(), "origem": origem.name,
                "matriz": m, "resumo": resumo if isinstance(resumo, dict) else {}}
        destino.with_name(destino.name.replace(".copc.laz", ".registo.json")).write_text(
            json.dumps(nota, ensure_ascii=False, indent=1), encoding="utf-8")
        projeto_dados.limpar_cache_dados()
        tarefa.update(estado="feito", etapa="Feito.", tempo=round(time.perf_counter() - t0, 1))
    except Exception as e:  # noqa: BLE001 (a mensagem vai para a página)
        tarefa.update(estado="erro", erro=str(e) or e.__class__.__name__, tempo=round(time.perf_counter() - t0, 1))
        for lixo in (destino.with_name(destino.name.replace(".copc.laz", ".tmp.copc.laz")),):
            try:
                lixo.unlink()
            except OSError:
                pass


def nome_livre(origem, pedido_nome):
    base = str(pedido_nome or "").strip()
    base = base[:-len(".copc.laz")] if base.lower().endswith(".copc.laz") else base
    base = "".join(c for c in base if c not in '<>:"/\\|?*').strip(" .") or origem.name[:-len(".copc.laz")] + "_reg"
    return base + ".copc.laz"


def aplicar(pedido):
    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.pasta(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    nuvem = Path(str(pedido.get("nuvem") or "")).name
    if not nuvem.lower().endswith(".copc.laz"):
        return 400, {"erro": idioma.t("Nuvem inválida.")}
    origem = projeto_dados.resolver_dado(nuvem)
    if not origem.is_file():
        return 404, {"erro": idioma.t("A nuvem {nuvem} não foi encontrada.", nuvem=nuvem)}
    m = _matriz_valida(pedido.get("matriz"))
    if m is None:
        return 400, {"erro": idioma.t("A transformação não é rígida (rotação + translação); nada foi guardado.")}
    novo = nome_livre(origem, pedido.get("nome"))
    destino = origem.parent / novo
    if destino.exists() or projeto_dados.resolver_dado(novo).exists():
        return 409, {"erro": idioma.t("Já existe uma nuvem chamada {novo}. Escolha outro nome.", novo=novo)}
    tid = uuid.uuid4().hex[:12]
    tarefa = {"id": tid, "estado": "a_correr", "etapa": idioma.t("A preparar…"), "nuvem": nuvem, "nova": novo,
              "inicio": time.time(), "erro": ""}
    TAREFAS_REGISTO[tid] = tarefa
    threading.Thread(target=_correr_aplicar, daemon=True,
                     args=(tarefa, origem, destino, m, pedido.get("resumo"), bool(pedido.get("untwine")))).start()
    avisos = []
    if (origem.parent / nuvem.replace(".copc.laz", ".correcoes.json")).is_file():
        avisos.append(idioma.t("Esta nuvem tem correções manuais da classificação: não passam para a nuvem nova "
                               "(aplique-as antes, no separador Solo, se as quiser na nova)."))
    return 200, {"ok": True, "tarefa": tid, "nova": novo, "avisos": avisos}


# ---------------------------------------------------------------- afinação automática (ICP; registo_icp.py)
def _correr_icp(tarefa, moveis, refs, modo, voxel_fino, dmax, zona):
    """moveis: [(arq, m)] — uma nuvem, ou as nuvens de um grupo rígido (mexem juntas)."""
    import numpy as np

    import registo_icp

    t0 = time.perf_counter()
    try:
        tarefa["etapa"] = idioma.t("A ver a zona de sobreposição…")
        info_r = [(_info_nuvem(arq), m) for arq, m in refs]
        caixas = [c for c in (registo_icp.zona_sobreposicao(_info_nuvem(arq), m, info_r, dmax, zona) for arq, m in moveis) if c]
        if not caixas:
            raise RuntimeError(idioma.t("A nuvem não se sobrepõe às de referência (na zona escolhida). Aproxime-a primeiro."))
        mn, mx = np.min([c[0] for c in caixas], axis=0), np.max([c[1] for c in caixas], axis=0)
        res = registo_icp.resolucao_leitura(mn, mx, voxel_fino)
        tarefa["etapa"] = idioma.t("A ler a nuvem a acertar…") if len(moveis) == 1 else idioma.t("A ler as {n} nuvens do grupo…", n=len(moveis))
        src = np.vstack([registo_icp.ler_zona(arq, m, mn, mx, res) for arq, m in moveis])
        tarefa["etapa"] = idioma.t("A ler as nuvens de referência…")
        ref = np.vstack([registo_icp.ler_zona(arq, m, mn, mx, res) for arq, m in refs])
        r = registo_icp.icp(src, ref, modo, max(voxel_fino, res), dmax,
                            progresso=lambda t: tarefa.__setitem__("etapa", t))
        if r.get("erro"):
            raise RuntimeError(r["erro"])
        r["resolucao_leitura"] = res
        r["zona"] = [float(v) for v in (*mn, *mx)]
        tarefa.update(estado="feito", etapa="Feito.", resultado=r, tempo=round(time.perf_counter() - t0, 1))
    except Exception as e:  # noqa: BLE001
        tarefa.update(estado="erro", erro=str(e) or e.__class__.__name__, tempo=round(time.perf_counter() - t0, 1))


def afinar_icp(pedido):
    """POST /api/registo/icp {projeto, nuvem, matriz, referencias: [{nuvem, matriz}], modo, voxel, dmax, zona?}."""
    if not projeto_dados.pasta(str(pedido.get("projeto") or "")):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}

    def nuvem_e_matriz(nome, m):
        nome = Path(str(nome or "")).name
        arq = projeto_dados.resolver_dado(nome)
        if not nome.lower().endswith(".copc.laz") or not arq.is_file():
            raise ValueError(idioma.t("A nuvem {nome} não foi encontrada.", nome=nome))
        m = _matriz_valida(m)
        if m is None:
            raise ValueError(idioma.t("Matriz inválida para {nome}.", nome=nome))
        return arq, m

    try:
        movel, m_movel = nuvem_e_matriz(pedido.get("nuvem"), pedido.get("matriz"))
        # "grupo": as outras nuvens do grupo rígido da móvel (mexem juntas com ela)
        moveis = [(movel, m_movel)] + [nuvem_e_matriz(r.get("nuvem"), r.get("matriz")) for r in (pedido.get("grupo") or [])
                                       if isinstance(r, dict) and Path(str(r.get("nuvem") or "")).name != movel.name]
        nomes_moveis = {a.name for a, _ in moveis}
        refs = [nuvem_e_matriz(r.get("nuvem"), r.get("matriz")) for r in (pedido.get("referencias") or [])
                if isinstance(r, dict) and Path(str(r.get("nuvem") or "")).name not in nomes_moveis]
        modo = str(pedido.get("modo") or "rumo")
        voxel_fino = min(max(float(pedido.get("voxel") or 0.1), 0.01), 2.0)
        dmax = min(max(float(pedido.get("dmax") or 1.0), 0.05), 50.0)
        zona = pedido.get("zona")
        zona = [float(v) for v in zona] if isinstance(zona, list) and len(zona) == 4 else None
    except (TypeError, ValueError) as e:
        return 400, {"erro": str(e)}
    if not refs:
        return 400, {"erro": idioma.t("Ligue pelo menos uma outra nuvem para servir de referência.")}
    if modo not in ("translacao", "rumo", "rigido"):
        return 400, {"erro": idioma.t("Modo de ajuste desconhecido.")}
    tid = uuid.uuid4().hex[:12]
    tarefa = {"id": tid, "estado": "a_correr", "etapa": idioma.t("A preparar…"), "nuvem": movel.name, "inicio": time.time(), "erro": ""}
    TAREFAS_REGISTO[tid] = tarefa
    threading.Thread(target=_correr_icp, daemon=True,
                     args=(tarefa, moveis, refs, modo, voxel_fino, dmax, zona)).start()
    return 200, {"ok": True, "tarefa": tid}


# ---------------------------------------------------------------- alinhamento grosseiro (registo_grosseiro.py)
def _correr_grosseiro(tarefa, moveis, refs, zona):
    import numpy as np

    import registo_grosseiro
    import registo_icp

    t0 = time.perf_counter()
    try:
        tarefa["etapa"] = idioma.t("A ler as nuvens…")

        def ler(arq, m, caixa=None):
            info = _info_nuvem(arq)
            mn, mx = (np.array(v) for v in _caixa_transformada(info, m))
            if caixa is not None:
                mn[:2], mx[:2] = np.maximum(mn[:2], caixa[:2]), np.minimum(mx[:2], caixa[2:4])
                if np.any(mx[:2] <= mn[:2]):
                    return np.zeros((0, 3))
            res = max(0.25, registo_icp.resolucao_leitura(mn, mx, 0.25))
            return registo_icp.ler_zona(arq, m, mn, mx, res)

        src = np.vstack([ler(arq, m) for arq, m in moveis])
        ref = np.vstack([ler(arq, m, zona) for arq, m in refs])
        r = registo_grosseiro.procurar(src, ref, progresso=lambda t: tarefa.__setitem__("etapa", t))
        if r.get("erro"):
            raise RuntimeError(r["erro"])
        tarefa.update(estado="feito", etapa="Feito.", resultado=r, tempo=round(time.perf_counter() - t0, 1))
    except Exception as e:  # noqa: BLE001
        tarefa.update(estado="erro", erro=str(e) or e.__class__.__name__, tempo=round(time.perf_counter() - t0, 1))


def alinhar_grosseiro(pedido):
    """POST /api/registo/grosseiro {projeto, nuvem, matriz, referencias: [{nuvem, matriz}], zona?} → {tarefa}."""
    if not projeto_dados.pasta(str(pedido.get("projeto") or "")):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    def validar(lista):
        out = []
        for r in lista:
            nome = Path(str((r or {}).get("nuvem") or "")).name
            arq = projeto_dados.resolver_dado(nome)
            m = _matriz_valida((r or {}).get("matriz"))
            if not nome.lower().endswith(".copc.laz") or not arq.is_file() or m is None:
                raise ValueError(idioma.t("Nuvem ou matriz inválida: {nome}.", nome=nome))
            out.append((arq, m))
        return out

    try:
        # a móvel e, se estiver num grupo rígido, as outras nuvens do grupo (procuram-se juntas)
        moveis = validar([{"nuvem": pedido.get("nuvem"), "matriz": pedido.get("matriz")}] + list(pedido.get("grupo") or []))
        nomes_moveis = {a.name for a, _ in moveis}
        refs = [n for n in validar(pedido.get("referencias") or []) if n[0].name not in nomes_moveis]
    except ValueError as e:
        return 400, {"erro": str(e)}
    if not refs:
        return 400, {"erro": idioma.t("Ligue pelo menos uma outra nuvem para servir de referência.")}
    zona = pedido.get("zona")
    try:
        zona = [float(v) for v in zona] if isinstance(zona, list) and len(zona) == 4 else None
    except (TypeError, ValueError):
        zona = None
    tid = uuid.uuid4().hex[:12]
    tarefa = {"id": tid, "estado": "a_correr", "etapa": idioma.t("A preparar…"), "inicio": time.time(), "erro": ""}
    TAREFAS_REGISTO[tid] = tarefa
    threading.Thread(target=_correr_grosseiro, daemon=True, args=(tarefa, moveis, refs, zona)).start()
    return 200, {"ok": True, "tarefa": tid}


# ---------------------------------------------------------------- ajuste em bloco (registo_bloco.py)
def _correr_pares(tarefa, nuvens, modo, voxel_fino, dmax, so_pares, corpos=None, excluir=None):
    import registo_bloco

    t0 = time.perf_counter()
    try:
        pares = registo_bloco.medir_pares(tarefa, nuvens, modo, voxel_fino, dmax, so_pares, corpos, excluir)
        if not pares:
            raise RuntimeError(idioma.t("Nenhum par de nuvens (de grupos diferentes) se sobrepõe. Aproxime-as primeiro."))
        tarefa.update(estado="feito", etapa="Feito.", resultado={"pares": pares}, tempo=round(time.perf_counter() - t0, 1))
    except Exception as e:  # noqa: BLE001
        tarefa.update(estado="erro", erro=str(e) or e.__class__.__name__, tempo=round(time.perf_counter() - t0, 1))


def medir_pares_bloco(pedido):
    """POST /api/registo/pares {projeto, nuvens: [{nuvem, matriz}], modo, voxel, dmax, pares?: [[a, b]]} → {tarefa}."""
    if not projeto_dados.pasta(str(pedido.get("projeto") or "")):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    nuvens = []
    for n in pedido.get("nuvens") or []:
        nome = Path(str((n or {}).get("nuvem") or "")).name
        arq = projeto_dados.resolver_dado(nome)
        m = _matriz_valida((n or {}).get("matriz"))
        if not nome.lower().endswith(".copc.laz") or not arq.is_file() or m is None:
            return 400, {"erro": idioma.t("Nuvem ou matriz inválida: {nome}.", nome=nome)}
        nuvens.append((nome, arq, m))
    if len(nuvens) < 2:
        return 400, {"erro": idioma.t("São precisas pelo menos duas nuvens ligadas.")}
    modo = str(pedido.get("modo") or "rumo")
    if modo not in ("translacao", "rumo", "rigido"):
        return 400, {"erro": idioma.t("Modo de ajuste desconhecido.")}
    try:
        voxel_fino = min(max(float(pedido.get("voxel") or 0.1), 0.01), 2.0)
        dmax = min(max(float(pedido.get("dmax") or 1.0), 0.05), 50.0)
    except (TypeError, ValueError):
        return 400, {"erro": idioma.t("Parâmetros inválidos.")}
    so = pedido.get("pares") if isinstance(pedido.get("pares"), list) else None
    tid = uuid.uuid4().hex[:12]
    tarefa = {"id": tid, "estado": "a_correr", "etapa": idioma.t("A procurar os pares…"), "inicio": time.time(), "erro": ""}
    TAREFAS_REGISTO[tid] = tarefa
    corpos = pedido.get("corpos") if isinstance(pedido.get("corpos"), dict) else None
    excluir = pedido.get("excluir") if isinstance(pedido.get("excluir"), list) else None
    threading.Thread(target=_correr_pares, daemon=True, args=(tarefa, nuvens, modo, voxel_fino, dmax, so, corpos, excluir)).start()
    return 200, {"ok": True, "tarefa": tid}


def ajustar_bloco(pedido):
    """POST /api/registo/bloco {modo, nuvens, pares, ligacoes, sigma} → resultado do ajuste (não grava nada)."""
    import registo_bloco

    for n in pedido.get("nuvens") or []:
        if _matriz_valida((n or {}).get("matriz")) is None:
            return 400, {"erro": idioma.t("Matriz inválida para {nome}.", nome=(n or {}).get("nuvem"))}
    try:
        return registo_bloco.ajustar(pedido)
    except (KeyError, TypeError, ValueError, IndexError, StopIteration, ArithmeticError) as e:
        return 400, {"erro": idioma.t("Dados do ajuste inválidos ({tipo}: {erro}).", tipo=e.__class__.__name__, erro=e)}
    except Exception as e:  # noqa: BLE001  (p. ex. LinAlgError)
        return 500, {"erro": idioma.t("O ajuste falhou: {erro}", erro=e)}


# ---------------------------------------------------------------- troços de uma leitura SLAM (registo_trocos.py)
def _nuvem_do_pedido(pedido):
    if not projeto_dados.pasta(str(pedido.get("projeto") or "")):
        return None, (404, {"erro": idioma.t("Projeto não encontrado.")})
    nome = Path(str(pedido.get("nuvem") or "")).name
    arq = projeto_dados.resolver_dado(nome)
    if not nome.lower().endswith(".copc.laz") or not arq.is_file():
        return None, (404, {"erro": idioma.t("A nuvem {nome} não foi encontrada.", nome=nome)})
    return arq, None


def planear_trocos(pedido):
    """POST /api/registo/trocos/planear {projeto, nuvem, passo} → cortes no tempo, troços e juntas (não grava nada)."""
    import registo_trocos

    arq, erro = _nuvem_do_pedido(pedido)
    if erro:
        return erro
    try:
        passo = min(max(float(pedido.get("passo") or 100), 10.0), 2000.0)
        plano = registo_trocos.planear(arq, passo)
    except (TypeError, ValueError):
        return 400, {"erro": idioma.t("Passo inválido.")}
    except RuntimeError as e:
        return 400, {"erro": str(e)}
    info = _info_nuvem(arq)
    nomes = registo_trocos.nomes_trocos(arq, len(plano["trocos"]))
    existentes = [n for n in nomes if (arq.parent / n).exists() or projeto_dados.resolver_dado(n).exists()]
    return 200, {"ok": True, **plano, "nomes": nomes, "existentes": existentes, "pontos": info["n"],
                 "tamanho": arq.stat().st_size}


def partir_trocos(pedido):
    """POST /api/registo/trocos/partir {projeto, nuvem, cortes, pontos: [{id, s}]} → {tarefa} (grava os troços)."""
    import registo_trocos

    arq, erro = _nuvem_do_pedido(pedido)
    if erro:
        return erro
    try:
        cortes = sorted(float(c) for c in pedido.get("cortes") or [])
        pontos = [{"id": str(p["id"]), "s": [float(v) for v in p["s"]][:3]} for p in pedido.get("pontos") or []]
    except (TypeError, ValueError, KeyError):
        return 400, {"erro": idioma.t("Cortes ou pontos inválidos.")}
    if not cortes:
        return 400, {"erro": idioma.t("Sem cortes: não há troços a fazer.")}
    nomes = registo_trocos.nomes_trocos(arq, len(cortes) + 1)
    if any((arq.parent / n).exists() or projeto_dados.resolver_dado(n).exists() for n in nomes):
        return 409, {"erro": idioma.t("Já existem troços desta nuvem ({nome}…). Apague-os ou mude o nome à nuvem.", nome=nomes[0])}
    info = _info_nuvem(arq)
    tid = uuid.uuid4().hex[:12]
    tarefa = {"id": tid, "estado": "a_correr", "etapa": idioma.t("A preparar…"), "nuvem": arq.name, "inicio": time.time(), "erro": ""}
    TAREFAS_REGISTO[tid] = tarefa
    threading.Thread(target=registo_trocos.correr_partir, daemon=True,
                     args=(tarefa, arq, cortes, pontos, info, str(pedido.get("projeto")))).start()
    return 200, {"ok": True, "tarefa": tid, "nomes": nomes}


def estado_tarefa(tid):
    t = TAREFAS_REGISTO.get(str(tid or ""))
    if not t:
        return 404, {"erro": idioma.t("Tarefa desconhecida.")}
    return 200, {**t, "decorrido": round(time.time() - t["inicio"], 1)}


# ---------------------------------------------------------------- pedidos HTTP
def tratar_get(caminho, q):
    if caminho == "/api/registo/estado":
        return ler_estado(q.get("projeto"))
    if caminho == "/api/registo/tarefa":
        return estado_tarefa(q.get("id"))
    return 404, {"erro": idioma.t("Pedido desconhecido.")}


def tratar_post(caminho, pedido):
    if caminho == "/api/registo/gravar":
        return gravar_estado(pedido)
    if caminho == "/api/registo/aplicar":
        return aplicar(pedido)
    if caminho == "/api/registo/icp":
        return afinar_icp(pedido)
    if caminho == "/api/registo/grosseiro":
        return alinhar_grosseiro(pedido)
    if caminho == "/api/registo/pares":
        return medir_pares_bloco(pedido)
    if caminho == "/api/registo/bloco":
        return ajustar_bloco(pedido)
    if caminho == "/api/registo/trocos/planear":                      # partir uma leitura SLAM em troços
        return planear_trocos(pedido)
    if caminho == "/api/registo/trocos/partir":
        return partir_trocos(pedido)
    if caminho == "/api/registo/seccao":                              # secção fina (registo_seccao.py)
        import registo_seccao

        return registo_seccao.pedido_seccao(pedido)
    return 404, {"erro": idioma.t("Pedido desconhecido.")}
