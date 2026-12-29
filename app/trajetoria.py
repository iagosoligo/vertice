"""trajetoria.py — Servidor da correção da trajetória SLAM (Registo › Trajetória; o cálculo está em trajetoria_calc.py).

O trabalho de cada leitura fica em projetos/<id>/trajetorias.json (à parte do registo.json, que o registo.js grava
inteiro). O caminho estimado do scanner guarda-se em projetos/<id>/trajetoria/<leitura>.caminho.npz.

Rotas: GET  /api/trajetoria/estado?projeto=ID          → trajetorias.json
       GET  /api/trajetoria/tarefa?id=...               → progresso de preparar/aplicar
       POST /api/trajetoria/gravar {projeto, nuvem, dados}
       POST /api/trajetoria/preparar {projeto, nuvem}    → {tarefa}: caminho do scanner (pelo GpsTime)
       POST /api/trajetoria/passagens {projeto, nuvem, ponto}  → passagens no tempo à volta de um clique
       POST /api/trajetoria/calcular {projeto, nuvem, observacoes, modo, opcoes}  → modelo (e grava-o); com
            opcoes.tipo = "espaco" → {tarefa} (correção pelo espaço, ligações às opcoes.referencias, coerência)
       POST /api/trajetoria/aplicar {projeto, nuvem}     → {tarefa}: grava "<leitura> - corrigida.copc.laz"
"""
import json
import math
import os
import shutil
import tempfile
import threading
import time
import uuid
from pathlib import Path

import numpy as np

import projeto_dados
import idioma

NOME_ESTADO = "trajetorias.json"
TRAVA_TRAJETORIA = threading.Lock()
TAREFAS_TRAJETORIA = {}
RAIO = 0.3                     # m à volta de um clique
BLOCO = 1_000_000              # pontos por bloco ao aplicar
MAX_CAMINHO = 600              # pontos do caminho mandados à página
RES_AMOSTRA = 0.1              # m: amostra da leitura para as ligações e a coerência
RES_REFERENCIA = 0.08          # m: amostra das nuvens de referência
LIGACOES_MAX = 30000


def _agora():
    from datetime import datetime

    return datetime.now().isoformat(timespec="seconds")


def _base(nome):
    return nome[:-len(".copc.laz")] if nome.lower().endswith(".copc.laz") else nome


# ---------------------------------------------------------------- estado (trajetorias.json)
def _arq_estado(pid):
    p = projeto_dados.pasta(str(pid or ""))
    return p / NOME_ESTADO if p and p.is_dir() else None


def _ler(pid):
    arq = _arq_estado(pid)
    if arq and arq.is_file():
        try:
            d = json.loads(arq.read_text(encoding="utf-8"))
            if isinstance(d, dict) and isinstance(d.get("leituras"), dict):
                return d
        except (OSError, ValueError):
            pass
    return {"versao": 1, "leituras": {}}


def _mudar_leitura(pid, nuvem, fn):
    """Lê, muda a leitura com fn(dict) e grava (escrita atómica)."""
    arq = _arq_estado(pid)
    with TRAVA_TRAJETORIA:
        est = _ler(pid)
        lei = est["leituras"].setdefault(nuvem, {})
        fn(lei)
        est["atualizado_em"] = _agora()
        tmp = arq.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(est, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(arq)
    return est


def ler_estado(pid):
    if not _arq_estado(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    return 200, _ler(pid)


def gravar_leitura(pedido):
    pid, nuvem = str(pedido.get("projeto") or ""), Path(str(pedido.get("nuvem") or "")).name
    if not _arq_estado(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    dados = pedido.get("dados")
    if not nuvem or not isinstance(dados, dict):
        return 400, {"erro": idioma.t("Pedido inválido.")}
    chaves = ("observacoes", "modo", "opcoes", "modelo", "corrigida", "relatorio", "estacao")
    _mudar_leitura(pid, nuvem, lambda lei: lei.update({k: dados[k] for k in chaves if k in dados}))
    return 200, {"ok": True}


# ---------------------------------------------------------------- nuvem e caminho
def _nuvem(pedido):
    pid = str(pedido.get("projeto") or "")
    if not _arq_estado(pid):
        return None, None, (404, {"erro": idioma.t("Projeto não encontrado.")})
    nome = Path(str(pedido.get("nuvem") or "")).name
    arq = projeto_dados.resolver_dado(nome)
    if not nome.lower().endswith(".copc.laz") or not arq.is_file():
        return None, None, (404, {"erro": idioma.t("A nuvem {nome} não foi encontrada.", nome=nome)})
    return pid, arq, None


def _arq_caminho(pid, arq):
    return projeto_dados.pasta(pid) / "trajetoria" / (_base(arq.name) + ".caminho.npz")


def ler_caminho(pid, arq):
    """O caminho guardado ({t, xyz}), se ainda for desta versão da nuvem; senão None."""
    c = _arq_caminho(pid, arq)
    if not c.is_file():
        return None
    try:
        with np.load(c) as z:
            if abs(float(z["mtime"]) - arq.stat().st_mtime) > 1e-3:
                return None
            return {"t": z["t"].astype(float), "xyz": z["xyz"].astype(float)}
    except (OSError, ValueError, KeyError):
        return None


def _resumo_caminho(cam):
    passo = max(1, len(cam["t"]) // MAX_CAMINHO)
    return {"t0": float(cam["t"][0]), "t1": float(cam["t"][-1]), "duracao": float(cam["t"][-1] - cam["t"][0]),
            "caminho": np.round(cam["xyz"][::passo], 3).tolist()}


def _correr_preparar(tarefa, pid, arq):
    import registo_trocos

    try:
        tarefa["etapa"] = idioma.t("A ler uma amostra da nuvem…")
        xyz, t = registo_trocos._amostra(arq)
        tarefa["etapa"] = idioma.t("A estimar o caminho do scanner…")
        tempos, centros, _ = registo_trocos._caminho(xyz, t)
        cam = {"t": np.asarray(tempos, float), "xyz": np.asarray(centros, float)}
        c = _arq_caminho(pid, arq)
        c.parent.mkdir(parents=True, exist_ok=True)
        np.savez(c, t=cam["t"], xyz=cam["xyz"], mtime=arq.stat().st_mtime)
        tarefa.update(estado="feito", etapa="Feito.", resultado=_resumo_caminho(cam))
    except Exception as e:  # noqa: BLE001 (a mensagem vai para a página)
        tarefa.update(estado="erro", erro=str(e) or e.__class__.__name__)


def _nova_tarefa(**extra):
    tid = uuid.uuid4().hex[:12]
    tarefa = {"id": tid, "estado": "a_correr", "etapa": idioma.t("A preparar…"), "inicio": time.time(), "erro": "", **extra}
    TAREFAS_TRAJETORIA[tid] = tarefa
    return tarefa


def preparar(pedido):
    pid, arq, erro = _nuvem(pedido)
    if erro:
        return erro
    cam = ler_caminho(pid, arq)
    tarefa = _nova_tarefa(nuvem=arq.name)
    if cam is not None:                                  # já preparado: responde logo
        tarefa.update(estado="feito", etapa="Feito.", resultado=_resumo_caminho(cam))
    else:
        threading.Thread(target=_correr_preparar, daemon=True, args=(tarefa, pid, arq)).start()
    return 200, {"ok": True, "tarefa": tarefa["id"]}


def estado_tarefa(tid):
    t = TAREFAS_TRAJETORIA.get(str(tid or ""))
    if not t:
        return 404, {"erro": idioma.t("Tarefa desconhecida.")}
    return 200, {**t, "decorrido": round(time.time() - t["inicio"], 1)}


def passagens_ponto(pedido):
    import pdal

    import trajetoria_calc as TC

    _, arq, erro = _nuvem(pedido)
    if erro:
        return erro
    try:
        x, y, z = (float(v) for v in pedido.get("ponto"))
    except (TypeError, ValueError):
        return 400, {"erro": idioma.t("Ponto inválido.")}
    r = RAIO
    p = pdal.Pipeline(json.dumps([{"type": "readers.copc", "filename": str(arq),
                                   "bounds": f"([{x - r},{x + r}],[{y - r},{y + r}],[{z - r},{z + r}])"}]))
    p.execute()
    a = p.arrays[0] if p.arrays else None
    if a is None or len(a) == 0:
        return 200, {"passagens": []}
    if "GpsTime" not in a.dtype.names:
        return 400, {"erro": idioma.t("Esta nuvem não tem o tempo de cada ponto (GpsTime).")}
    xyz = np.column_stack([a["X"], a["Y"], a["Z"]]).astype(float)
    return 200, {"passagens": TC.passagens(xyz, a["GpsTime"].astype(float), [x, y, z], RAIO)}


# ---------------------------------------------------------------- calcular
def _observacoes(lista):
    out = []
    for o in lista or []:
        try:
            out.append({"nome": str(o["nome"]), "local": [float(v) for v in o["local"]][:3],
                        "absoluto": [float(v) for v in o["absoluto"]][:3], "t": float(o["t"]),
                        "papel": "verificacao" if o.get("papel") == "verificacao" else "apoio"})
        except (KeyError, TypeError, ValueError):
            raise ValueError(idioma.t("Há uma observação incompleta (falta o ponto, a posição ou o instante)."))
        if len(out[-1]["local"]) != 3 or len(out[-1]["absoluto"]) != 3:
            raise ValueError(idioma.t("Há uma observação incompleta."))
    return out


def calcular(pedido):
    import trajetoria_calc as TC

    pid, arq, erro = _nuvem(pedido)
    if erro:
        return erro
    cam = ler_caminho(pid, arq)
    espaco = (pedido.get("opcoes") or {}).get("tipo") == "espaco"
    if cam is None and not espaco:                       # pelo espaço não precisa do caminho
        return 409, {"erro": idioma.t("Prepare primeiro a leitura.")}
    try:
        obs = _observacoes(pedido.get("observacoes"))
        modo = "rigido" if pedido.get("modo") == "rigido" else "rumo"
        opcoes = {k: v for k, v in (pedido.get("opcoes") or {}).items()
                  if k in ("passo_s", "sigma_planta", "sigma_z", "rumo_tempo", "tipo", "referencias")}
        if opcoes.get("tipo") == "espaco":
            return _calcular_espaco(pid, arq, obs, modo, opcoes)
        modelo = TC.ajustar_trajetoria(obs, cam, modo, opcoes)
    except ValueError as e:
        return 400, {"erro": str(e)}
    modelo["calculado_em"] = _agora()
    _mudar_leitura(pid, arq.name, lambda lei: lei.update(observacoes=obs, modo=modo, opcoes=opcoes, modelo=modelo))
    return 200, {"ok": True, "modelo": modelo}


# ---------------------------------------------------------------- calcular pelo espaço (tarefa)
def _calcular_espaco(pid, arq, obs, modo, opcoes):
    refs = []
    for n in opcoes.get("referencias") or []:
        a = projeto_dados.resolver_dado(Path(str(n)).name)
        if not a.is_file():
            return 404, {"erro": idioma.t("A nuvem de referência {n} não foi encontrada.", n=n)}
        if a.resolve() == arq.resolve():
            return 400, {"erro": idioma.t("A leitura não pode ser referência de si mesma.")}
        refs.append(a)
    if len([o for o in obs if o["papel"] == "apoio"]) < (3 if modo == "rigido" else 2):
        return 400, {"erro": idioma.t("São precisos pelo menos {n} pontos de apoio para o encaixe.", n=3 if modo == "rigido" else 2)}
    tarefa = _nova_tarefa(nuvem=arq.name)
    threading.Thread(target=_correr_espaco, daemon=True, args=(tarefa, pid, arq, obs, modo, opcoes, refs)).start()
    return 200, {"ok": True, "tarefa": tarefa["id"]}


def _ler_amostra(arq, res, bounds=None):
    import pdal

    leitor = {"type": "readers.copc", "filename": str(arq), "resolution": res}
    if bounds is not None:
        (x0, y0, z0), (x1, y1, z1) = bounds
        leitor["bounds"] = f"([{x0},{x1}],[{y0},{y1}],[{z0},{z1}])"
    p = pdal.Pipeline(json.dumps([leitor]))
    p.execute()
    a = p.arrays[0] if p.arrays else None
    if a is None or len(a) == 0:
        return np.zeros((0, 3)), np.zeros(0)
    t = a["GpsTime"].astype(float) if "GpsTime" in a.dtype.names else np.zeros(len(a))
    return np.column_stack([a["X"], a["Y"], a["Z"]]).astype(float), t


def _alvos_referencia(pid, nome):
    """Pontos de apoio (absolutos) da leitura que deu a nuvem `nome` (a corrigida dela); None se não veio da Trajetória."""
    for lei in _ler(pid)["leituras"].values():
        if lei.get("corrigida") == nome:
            return [o["absoluto"] for o in lei.get("observacoes") or [] if o.get("papel") == "apoio" and o.get("absoluto")]
    return None


def _correr_espaco(tarefa, pid, arq, obs, modo, opcoes, refs):
    import trajetoria_calc as TC
    import trajetoria_espaco as TE

    t0 = time.perf_counter()
    try:
        tarefa["etapa"] = idioma.t("A ler uma amostra da leitura…")
        X, T = _ler_amostra(arq, RES_AMOSTRA)
        if not len(X):
            raise RuntimeError(idioma.t("A leitura está vazia."))
        apoio = [o for o in obs if o["papel"] == "apoio"]
        M0 = TC.encaixe_rigido([o["local"] for o in apoio], [o["absoluto"] for o in apoio], modo)
        Y = TE._aplicar(M0, X)
        limites = (*Y[:, :2].min(axis=0), *Y[:, :2].max(axis=0))
        lig = None
        if refs:
            from scipy.spatial import cKDTree

            tarefa["etapa"] = idioma.t("A ler as nuvens de referência…")
            caixa = (Y.min(axis=0) - 1.0, Y.max(axis=0) + 1.0)
            partes = [_ler_amostra(a, RES_REFERENCIA, caixa)[0] for a in refs]
            R = np.vstack(partes)
            de_qual = np.repeat(np.arange(len(refs)), [len(p) for p in partes])
            alvos_ref = [_alvos_referencia(pid, a.name) for a in refs]
            if len(R) < 1000:
                raise RuntimeError(idioma.t("As nuvens de referência não se sobrepõem a esta leitura."))
            arvore = cKDTree(R)
            i = TE.rarear(Y, passo=1.0, maximo=LIGACOES_MAX)
            Xi = X[i]
            modelo = None
            for volta, raio in enumerate((0.5, 0.2)):
                tarefa["etapa"] = idioma.t("A procurar as superfícies em comum ({i}/2)…", i=volta + 1)
                Yi = TE._aplicar(M0, Xi) if modelo is None else TE.corrigir(Xi, modelo)
                idx, c, n = TE.planos(arvore, Yi, raio=raio)
                if len(idx) < 100:
                    raise RuntimeError(idioma.t("Há poucas superfícies em comum com as referências (afaste-as menos ou junte mais alvos)."))
                lig = {"local": Xi[idx], "c": c, "n": n, "fator": np.ones(len(c))}
                qual = de_qual[arvore.query(c)[1]]           # longe dos alvos de cada referência confia-se menos nela
                for r, alvos in enumerate(alvos_ref):
                    if alvos:
                        lig["fator"][qual == r] = TE.fator_confianca(c[qual == r], alvos)
                tarefa["etapa"] = idioma.t("A calcular a deformação ({i}/2)…", i=volta + 1)
                modelo = TE.ajustar_espaco(obs, lig, modo, limites, opcoes)
        else:
            tarefa["etapa"] = idioma.t("A calcular a deformação…")
            modelo = TE.ajustar_espaco(obs, None, modo, limites, opcoes)
        tarefa["etapa"] = idioma.t("A verificar se a correção parte a nuvem (coerência interna)…")
        antes = TE.coerencia(X, T, amostras=60000)
        depois = TE.coerencia(TE.corrigir(X, modelo), T, amostras=60000) if antes else None
        modelo["coerencia"] = {"antes": antes, "depois": depois}
        if antes and depois and (depois["mediana"] > antes["mediana"] + 0.003 or depois["acima_3cm"] > antes["acima_3cm"] + 0.05):
            modelo["avisos"].append(f"A correção piora a coerência da nuvem (mediana {antes['mediana'] * 100:.1f} → "
                                    f"{depois['mediana'] * 100:.1f} cm): confira os alvos antes de aplicar.")
        modelo["referencias"] = [a.name for a in refs]
        modelo["calculado_em"] = _agora()
        _mudar_leitura(pid, arq.name, lambda lei: lei.update(observacoes=obs, modo=modo, opcoes=opcoes, modelo=modelo))
        tarefa.update(estado="feito", etapa="Feito.", resultado={"modelo": modelo}, tempo=round(time.perf_counter() - t0, 1))
    except Exception as e:  # noqa: BLE001 — a mensagem vai para a página
        tarefa.update(estado="erro", erro=str(e) or e.__class__.__name__, tempo=round(time.perf_counter() - t0, 1))


# ---------------------------------------------------------------- aplicar (gravar a nuvem corrigida)
def nome_corrigida(arq):
    base = _base(arq.name) + " - corrigida"
    for i in range(1, 100):
        nome = f"{base}.copc.laz" if i == 1 else f"{base} ({i}).copc.laz"
        if not (arq.parent / nome).exists() and not projeto_dados.resolver_dado(nome).exists():
            return nome
    raise RuntimeError(idioma.t("Há demasiadas nuvens corrigidas desta leitura."))


def _gravar_corrigida(tarefa, arq, destino, modelo, cam):
    import pdal

    import processar
    import registo
    import trajetoria_calc as TC

    info = registo._info_nuvem(arq)
    tarefa.update(pontos=info["n"])
    if not processar.caminho_untwine():
        raise RuntimeError(idioma.t("O untwine não foi encontrado no Python do programa."))
    pasta_tmp = Path(tempfile.mkdtemp(prefix="vertice_trajetoria_", dir=str(destino.parent)))
    tmp_copc = destino.with_name(destino.name.replace(".copc.laz", ".tmp.copc.laz"))
    try:
        pasta_las = pasta_tmp / "las"
        pasta_las.mkdir()
        leitor = pdal.Pipeline(json.dumps([{"type": "readers.copc", "filename": str(arq)}]))
        feitos = 0
        for i, a in enumerate(leitor.iterator(chunk_size=BLOCO)):
            if len(a) == 0:
                continue
            if "GpsTime" not in a.dtype.names:
                raise RuntimeError(idioma.t("Esta nuvem não tem o tempo de cada ponto (GpsTime)."))
            xyz = np.column_stack([a["X"], a["Y"], a["Z"]]).astype(float)
            c = TC.corrigir(xyz, a["GpsTime"].astype(float), modelo, cam)
            a = a.copy()
            a["X"], a["Y"], a["Z"] = c[:, 0], c[:, 1], c[:, 2]
            mn = c.min(axis=0)
            escritor = {"type": "writers.las", "filename": str(pasta_las / f"parte_{i:05d}.las"), "minor_version": 4,
                        "dataformat_id": info["formato"], "scale_x": 0.001, "scale_y": 0.001, "scale_z": 0.001,
                        "offset_x": math.floor(mn[0]), "offset_y": math.floor(mn[1]), "offset_z": math.floor(mn[2]),
                        "extra_dims": "all"}
            pdal.Pipeline(json.dumps([escritor]), arrays=[a]).execute()
            feitos += len(a)
            tarefa["etapa"] = idioma.t("A corrigir os pontos… {p}%", p=round(100 * feitos / max(info["n"], 1)))
        tarefa["etapa"] = idioma.t("A juntar num COPC (untwine)…")
        processar.gravar_com_untwine(pasta_las, tmp_copc, pasta_tmp / "untwine")
        if not tmp_copc.is_file():
            raise RuntimeError(idioma.t("A nuvem corrigida não foi guardada."))
        tmp_copc.replace(destino)
    finally:
        shutil.rmtree(pasta_tmp, ignore_errors=True)
        if tmp_copc.exists():
            try:
                tmp_copc.unlink()
            except OSError:
                pass


def _acrescentar_ao_projeto(pid, original, nova):
    import sys

    srv = sys.modules.get("servidor")
    if srv is None:
        import servidor as srv
    projeto_dados.limpar_cache_dados()
    codigo, pj = srv.ler_projeto(pid)
    if codigo != 200:
        raise RuntimeError(idioma.t("A nuvem corrigida está guardada, mas não consegui ler o projeto para a acrescentar."))
    lista = list(pj.get("nuvens") or [])
    if nova not in lista:
        lista.insert(lista.index(original) + 1 if original in lista else len(lista), nova)
    camadas = dict(pj.get("camadas") or {})
    if original in camadas:
        camadas[nova] = camadas[original]
    codigo, r = srv.atualizar_projeto(pid, {"nuvens": lista, "camadas": camadas})
    if codigo != 200:
        raise RuntimeError(idioma.t("A nuvem corrigida está guardada, mas não consegui acrescentá-la ao projeto: {erro}", erro=r.get("erro")))


def _correr_aplicar(tarefa, pid, arq, destino, modelo, cam, pdf=True):
    import trajetoria_relatorio

    t0 = time.perf_counter()
    try:
        _gravar_corrigida(tarefa, arq, destino, modelo, cam)
        _acrescentar_ao_projeto(pid, arq.name, destino.name)
        tarefa["etapa"] = idioma.t("A escrever o relatório…")
        resultado = {"nuvem": destino.name, "pontos": tarefa.get("pontos", 0), "relatorio": None}
        try:                                       # a nuvem já está feita: um relatório falhado é só um aviso
            obs = (_ler(pid)["leituras"].get(arq.name) or {}).get("observacoes") or []
            resultado["relatorio"] = trajetoria_relatorio.relatorio_trajetoria(
                pid, arq.name, modelo, obs, destino.name, duracao=_resumo_caminho(cam)["duracao"] if cam else None, pdf=pdf).name
        except Exception as e:  # noqa: BLE001
            resultado["aviso"] = f"O relatório não foi escrito: {e}"
        _mudar_leitura(pid, arq.name, lambda lei: lei.update(corrigida=destino.name, relatorio=resultado["relatorio"]))
        tarefa.update(estado="feito", etapa="Feito.", resultado=resultado, tempo=round(time.perf_counter() - t0, 1))
    except Exception as e:  # noqa: BLE001 (a mensagem vai para a página)
        tarefa.update(estado="erro", erro=str(e) or e.__class__.__name__, tempo=round(time.perf_counter() - t0, 1))


def aplicar(pedido):
    pid, arq, erro = _nuvem(pedido)
    if erro:
        return erro
    cam = ler_caminho(pid, arq)
    modelo = (_ler(pid)["leituras"].get(arq.name) or {}).get("modelo")
    if not modelo or (cam is None and modelo.get("tipo") != "espaco"):
        return 409, {"erro": idioma.t("Prepare a leitura e calcule a correção antes de aplicar.")}
    try:
        novo = nome_corrigida(arq)
    except RuntimeError as e:
        return 409, {"erro": str(e)}
    destino = arq.parent / novo
    tarefa = _nova_tarefa(nuvem=arq.name, nova=novo)
    threading.Thread(target=_correr_aplicar, daemon=True, args=(tarefa, pid, arq, destino, modelo, cam, pedido.get("pdf", True) is not False)).start()
    return 200, {"ok": True, "tarefa": tarefa["id"], "nova": novo}


def abrir_relatorio(pedido):
    """Abre o relatório da leitura (o PDF, se houver, senão o HTML) no programa do Windows."""
    pid, arq, erro = _nuvem(pedido)
    if erro:
        return erro
    nome = (_ler(pid)["leituras"].get(arq.name) or {}).get("relatorio")
    alvo = projeto_dados.pasta(pid) / "trajetoria" / Path(str(nome or "")).name
    if not nome or not alvo.is_file():
        return 404, {"erro": idioma.t("Ainda não há relatório desta leitura (aplique a correção).")}
    pdf = alvo.with_suffix(".pdf")
    if pedido.get("abrir", True) is not False:
        os.startfile(str(pdf if pdf.is_file() else alvo))   # noqa: S606 (abre no programa do Windows)
    return 200, {"ok": True, "ficheiro": (pdf if pdf.is_file() else alvo).name}


# ---------------------------------------------------------------- pedidos HTTP
def tratar_get(caminho, q):
    if caminho == "/api/trajetoria/estado":
        return ler_estado(q.get("projeto"))
    if caminho == "/api/trajetoria/tarefa":
        return estado_tarefa(q.get("id"))
    return 404, {"erro": idioma.t("Pedido desconhecido.")}


def tratar_post(caminho, pedido):
    rotas = {"/api/trajetoria/gravar": gravar_leitura, "/api/trajetoria/preparar": preparar,
             "/api/trajetoria/passagens": passagens_ponto, "/api/trajetoria/calcular": calcular,
             "/api/trajetoria/aplicar": aplicar, "/api/trajetoria/abrir_relatorio": abrir_relatorio}
    f = rotas.get(caminho)
    return f(pedido) if f else (404, {"erro": idioma.t("Pedido desconhecido.")})
