"""registo_trocos.py — Partir uma leitura SLAM em troços, pela ordem do percurso (separador Registo; chamado por registo.py).

Uma leitura SLAM deriva ao longo do percurso (0,1–0,2% é normal): um ajuste rígido não a consegue pôr certa em
todo o lado. Partida em troços (cada um uma nuvem nova, com as coordenadas da original), cada troço é uma peça
do registo; os troços seguidos ficam presos por JUNTAS (registo_bloco.py): firmes na translação (sem degraus na
costura) e flexíveis na rotação, para a leitura vergar como uma vara.

Parte-se pelo tempo (GpsTime), não por zonas: num percurso que passa duas vezes no mesmo sítio, cada passagem
tem a sua deriva. O caminho estima-se pelo centro dos pontos de cada fatia de 2 s (não precisa da trajetória).

Rotas (registo.py):
  POST /api/registo/trocos/planear {projeto, nuvem, passo} → {cortes, trocos: [{t0, t1, pontos, comprimento}], juntas, ...}
  POST /api/registo/trocos/partir  {projeto, nuvem, cortes, pontos: [{id, s}]} → {tarefa}
       (no fim, o próprio servidor troca a leitura pelos troços no registo.json e no projeto, com as juntas, os
       pontos passados para o troço certo e os pares da leitura esquecidos; resultado: trocos, pontos, perdidos)
"""
import bisect
import json
import math
import shutil
import tempfile
import time
from pathlib import Path

import numpy as np

import projeto_dados
import idioma

FATIA = 2.0                 # s: fatias de tempo para estimar o caminho
ALISAR = 10                 # fatias na média móvel do caminho (~20 s)
RESOLUCAO_PLANO = 1.0       # m: amostra da nuvem para planear
MINIMO_TROCO = 0.4          # um último troço mais curto que 40% do passo junta-se ao anterior
PONTOS_POR_PARTE = 3_000_000   # pontos por ficheiro LAS de cada troço
BLOCO_LEITURA = 2_000_000      # pontos por bloco na leitura única da nuvem


def _amostra(arq):
    import pdal

    p = pdal.Pipeline(json.dumps([{"type": "readers.copc", "filename": str(arq), "resolution": RESOLUCAO_PLANO}]))
    p.execute()
    a = p.arrays[0] if p.arrays else None
    if a is None or len(a) == 0:
        raise RuntimeError(idioma.t("A nuvem está vazia."))
    if "GpsTime" not in a.dtype.names:
        raise RuntimeError(idioma.t("Esta nuvem não tem o tempo de cada ponto (GpsTime): não se sabe a ordem do percurso."))
    t = a["GpsTime"].astype(float)
    if not np.isfinite(t).all() or np.ptp(t) < 10:
        raise RuntimeError(idioma.t("O tempo dos pontos (GpsTime) não serve (vazio ou constante)."))
    return np.column_stack([a["X"], a["Y"], a["Z"]]).astype(float), t


def _caminho(xyz, t):
    """Centros dos pontos por fatia de tempo → (tempos, centros, comprimento acumulado)."""
    t0 = t.min()
    k = ((t - t0) // FATIA).astype(int)
    tempos, centros = [], []
    for i in np.unique(k):
        sel = k == i
        if sel.sum() < 5:
            continue
        tempos.append(float(np.median(t[sel])))
        centros.append(np.median(xyz[sel], axis=0))
    centros = np.array(centros)
    # o centro dos pontos à vista salta de fatia para fatia: alisar (média móvel de ~20 s) antes de medir o caminho
    k = min(ALISAR, len(centros))
    if k > 1:
        pad = np.pad(centros, ((k // 2, k - 1 - k // 2), (0, 0)), mode="edge")
        centros = np.column_stack([np.convolve(pad[:, j], np.ones(k) / k, mode="valid") for j in range(3)])
    passos = np.linalg.norm(np.diff(centros[:, :2], axis=0), axis=1)
    return np.array(tempos), centros, np.concatenate([[0.0], np.cumsum(passos)])


def planear(arq, passo):
    """Cortes no tempo para troços de ~`passo` m de caminho, as juntas (centro nas coordenadas da nuvem) e resumo."""
    xyz, t = _amostra(arq)
    tempos, centros, acum = _caminho(xyz, t)
    total = float(acum[-1])
    n = max(1, int(round(total / passo)))
    if total / n < passo * MINIMO_TROCO or n < 2:
        raise RuntimeError(idioma.t("A leitura tem só ~{total} m de caminho: com troços de {passo} m não há que partir.", total=idioma.num(total, 0), passo=idioma.num(passo, 0)))
    cortes = []
    for j in range(1, n):
        i = int(np.searchsorted(acum, total * j / n))
        cortes.append(tempos[min(i, len(tempos) - 1)])
    limites = [float(t.min()) - 1e-3] + cortes + [float(t.max()) + 1e-3]
    trocos = []
    for j in range(n):
        sel = (t >= limites[j]) & (t < limites[j + 1])
        a, b = np.searchsorted(tempos, [limites[j], limites[j + 1]])
        trocos.append({"t0": limites[j], "t1": limites[j + 1], "fracao": float(sel.mean()),
                       "comprimento": float(acum[min(b, len(acum) - 1)] - acum[min(a, len(acum) - 1)])})
    return {"cortes": cortes, "trocos": trocos, "juntas": _juntas(tempos, centros, cortes), "comprimento": total,
            "duracao": float(np.ptp(t)), "caminho": centros[:, :2][:: max(1, len(centros) // 300)].tolist()}


def _juntas(tempos, centros, cortes):
    """Uma junta por corte: entre o troço j e o j+1, centrada no caminho nesse instante (coordenadas da nuvem)."""
    out = []
    for j, c in enumerate(cortes):
        i = int(np.argmin(np.abs(np.asarray(tempos) - c)))
        out.append({"a": j, "b": j + 1, "centro": np.asarray(centros[i]).tolist(), "tempo": float(c)})
    return out


def aplicar_no_projeto(pid, origem, nomes, limites, onde, juntas):
    """Troca a leitura pelos troços no registo.json e na lista do projeto (no servidor, no fim da tarefa, para não
    depender da página estar aberta). Devolve os ids dos pontos que não se soube pôr num troço."""
    import sys

    import registo

    n = origem.name
    perdidos = []
    with registo.TRAVA_REGISTO:
        arq = registo._arq_estado(pid)
        est = json.loads(arq.read_text(encoding="utf-8")) if arq.is_file() else {"versao": 1, "nuvens": {}, "ligacoes": []}
        nuv = est.setdefault("nuvens", {})
        v = dict(nuv.get(n) or {})
        M = v.get("matriz") or np.eye(4).reshape(-1).tolist()
        for i, nome in enumerate(nomes):
            nuv[nome] = {"matriz": M, "de": n, "troco": {"i": i, "t0": limites[i], "t1": limites[i + 1]},
                         **({"grupo": v["grupo"]} if v.get("grupo") else {})}
        v.pop("grupo", None)
        nuv[n] = {**v, "matriz": M, "partida_em": nomes}

        def troco(chave):
            i = onde.get(chave)
            if i is None:
                perdidos.append(chave)
                return nomes[0]
            return nomes[min(int(i), len(nomes) - 1)]

        for l in est.get("ligacoes") or []:
            if l.get("nuvem") == n:
                l["nuvem"] = troco(l.get("id"))
            if (l.get("alvo") or {}).get("tipo") == "nuvem" and l["alvo"].get("nuvem") == n:
                l["alvo"]["nuvem"] = troco(str(l.get("id")) + "#alvo")
        bloco = est.setdefault("bloco", {})
        bloco["pares"] = [q for q in bloco.get("pares") or [] if n not in (q.get("a"), q.get("b"))]
        ident = np.eye(4).reshape(-1).tolist()
        js = est.setdefault("juntas", [])
        for j in juntas:
            js.append({"a": nomes[j["a"]], "b": nomes[j["b"]], "rel": ident, "centro_b": j["centro"], "junta": True,
                       "L": 100, "modo": "rigido", "usar": True, "leitura": n})
        for g in (est.get("grupos") or {}).values():
            if g.get("ancora") == "n:" + n:
                g["ancora"] = "n:" + nomes[0]
        est["atualizado_em"] = registo.agora()
        tmp = arq.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(est, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(arq)
    srv = sys.modules.get("servidor")
    if srv is None:
        import servidor as srv
    projeto_dados.limpar_cache_dados()
    codigo, pj = srv.ler_projeto(pid)
    if codigo != 200:
        raise RuntimeError(idioma.t("Os troços estão guardados, mas não consegui ler o projeto para os trocar."))
    lista = [x for y in (pj.get("nuvens") or []) for x in (nomes if y == n else [y])]
    camadas = dict(pj.get("camadas") or {})
    if n in camadas:
        for x in nomes:
            camadas[x] = camadas[n]
    codigo, r = srv.atualizar_projeto(pid, {"nuvens": lista, "camadas": camadas})
    if codigo != 200:
        raise RuntimeError(idioma.t("Os troços estão guardados, mas não consegui trocá-los no projeto: {erro}", erro=r.get("erro")))
    return perdidos


def troco_dos_pontos(arq, pontos, cortes):
    """pontos: [{id, s}] nas coordenadas da nuvem → {id: índice do troço (ou None)}, pelo tempo do ponto mais próximo."""
    import pdal

    out = {}
    for p in pontos:
        s = np.asarray(p["s"], float)
        out[p["id"]] = None
        for r in (0.3, 2.0):                                            # perto da marcação; se não houver, um pouco mais longe
            leitor = {"type": "readers.copc", "filename": str(arq),
                      "bounds": f"([{s[0] - r},{s[0] + r}],[{s[1] - r},{s[1] + r}],[{s[2] - r},{s[2] + r}])"}
            try:
                pp = pdal.Pipeline(json.dumps([leitor]))
                pp.execute()
                a = pp.arrays[0] if pp.arrays else None
            except RuntimeError:
                a = None
            if a is not None and len(a):
                d = (a["X"] - s[0]) ** 2 + (a["Y"] - s[1]) ** 2 + (a["Z"] - s[2]) ** 2
                out[p["id"]] = bisect.bisect_right(cortes, float(a["GpsTime"][int(np.argmin(d))]))
                break
    return out


def _repartir(origem, cortes, pastas, info, tarefa):
    """UMA leitura da nuvem, por blocos: cada bloco reparte-se pelos troços (pelo GpsTime) e vai para ficheiros LAS
    de cada troço (pastas[i]). Devolve o número de pontos de cada troço."""
    import pdal

    escala = min(max(info["escala"], 0.0001), 0.001)
    mn = info["min"]
    n = len(pastas)
    buf, nbuf, partes, total = [[] for _ in range(n)], [0] * n, [0] * n, [0] * n
    cortes = np.asarray(cortes, float)

    def despejar(i):
        if not buf[i]:
            return
        arr = np.concatenate(buf[i])
        escritor = {"type": "writers.las", "filename": str(pastas[i] / f"parte_{partes[i]}.las"), "minor_version": 4,
                    "dataformat_id": info["formato"], "scale_x": escala, "scale_y": escala, "scale_z": escala,
                    "offset_x": math.floor(mn[0]), "offset_y": math.floor(mn[1]), "offset_z": math.floor(mn[2]),
                    "extra_dims": "all"}
        pdal.Pipeline(json.dumps([escritor]), arrays=[arr]).execute()
        partes[i] += 1
        buf[i], nbuf[i] = [], 0

    lidos = 0
    for arr in pdal.Pipeline(json.dumps([{"type": "readers.copc", "filename": str(origem)}])).iterator(chunk_size=BLOCO_LEITURA):
        idx = np.searchsorted(cortes, arr["GpsTime"], side="right")
        for i in np.unique(idx):
            sub = arr[idx == i]
            buf[i].append(sub)
            nbuf[i] += len(sub)
            total[i] += len(sub)
            if nbuf[i] >= PONTOS_POR_PARTE:
                despejar(i)
        lidos += len(arr)
        tarefa.update(etapa=f"A repartir os pontos pelos troços… {lidos / max(info['n'], 1) * 100:.0f}%", pontos=lidos)
    for i in range(n):
        despejar(i)
    return total


def _juntar_troco(pasta, destino, n_pontos, escala, tarefa, etapa):
    """Os LAS de um troço → um COPC (writers.copc se couber na memória; senão, untwine)."""
    import pdal

    import processar

    tmp = destino.with_name(destino.name.replace(".copc.laz", ".tmp.copc.laz"))
    livre = processar.memoria_livre()
    usar_untwine = livre is not None and n_pontos * 40 * 2.5 > 0.6 * livre
    if usar_untwine and not processar.caminho_untwine():
        raise RuntimeError(idioma.t("O troço não cabe na memória e o untwine não foi encontrado no Python do programa."))
    tarefa["etapa"] = etapa
    if usar_untwine:
        processar.gravar_com_untwine(pasta, tmp, pasta.parent / (pasta.name + "_untwine"))
    else:
        las = sorted(pasta.glob("*.las"))
        estagios = [{"type": "readers.las", "filename": str(f)} for f in las]
        if len(las) > 1:
            estagios.append({"type": "filters.merge"})
        estagios.append({"type": "writers.copc", "filename": str(tmp), "scale_x": escala, "scale_y": escala, "scale_z": escala,
                         "extra_dims": "all"})
        pdal.Pipeline(json.dumps(estagios)).execute()
    if not tmp.is_file():
        raise RuntimeError(idioma.t("O troço {nome} não foi guardado.", nome=destino.name))
    tmp.replace(destino)


def nomes_trocos(origem, n):
    base = origem.name[:-len(".copc.laz")]
    return [f"{base}_t{i + 1}.copc.laz" for i in range(n)]


def correr_partir(tarefa, origem, cortes, pontos, info, pid=None):
    """Grava os troços (ao lado da original, que não muda), diz em que troço fica cada ponto marcado e, com `pid`,
    troca a leitura pelos troços no projeto."""
    t0 = time.perf_counter()
    feitos = []
    try:
        limites = [-math.inf] + list(cortes) + [math.inf]
        nomes = nomes_trocos(origem, len(limites) - 1)
        escala = min(max(info["escala"], 0.0001), 0.001)
        tarefa["etapa"] = idioma.t("A ver em que troço fica cada ponto marcado…")
        onde = troco_dos_pontos(origem, pontos, list(cortes))
        pasta_tmp = Path(tempfile.mkdtemp(prefix="vertice_trocos_", dir=str(origem.parent)))
        try:
            pastas = [pasta_tmp / f"t{i + 1}" for i in range(len(nomes))]
            for d in pastas:
                d.mkdir()
            total = _repartir(origem, list(cortes), pastas, info, tarefa)   # uma só leitura da nuvem
            for i, nome in enumerate(nomes):
                if not total[i]:
                    raise RuntimeError(idioma.t("O troço {i} ficou sem pontos: escolha troços mais compridos.", i=i + 1))
                destino = origem.parent / nome
                _juntar_troco(pastas[i], destino, total[i], escala, tarefa,
                              f"Troço {i + 1}/{len(nomes)}: a gravar ({total[i]:,} pontos)…".replace(",", " "))
                feitos.append(destino)
        finally:
            shutil.rmtree(pasta_tmp, ignore_errors=True)
        projeto_dados.limpar_cache_dados()
        lim = [None] + list(cortes) + [None]
        perdidos = []
        if pid:
            tarefa["etapa"] = idioma.t("A trocar a leitura pelos troços no projeto…")
            xyz, tt = _amostra(origem)
            tempos, centros, _ = _caminho(xyz, tt)
            perdidos = aplicar_no_projeto(pid, origem, nomes, lim, onde, _juntas(tempos, centros, cortes))
        tarefa.update(estado="feito", etapa="Feito.", tempo=round(time.perf_counter() - t0, 1),
                      resultado={"trocos": [{"nome": n, "t0": lim[i], "t1": lim[i + 1]} for i, n in enumerate(nomes)],
                                 "pontos": onde, "perdidos": perdidos})
    except Exception as e:  # noqa: BLE001 (a mensagem vai para a página)
        for f in feitos:                                                 # não deixar troços soltos
            try:
                f.unlink()
            except OSError:
                pass
        tarefa.update(estado="erro", erro=str(e) or e.__class__.__name__, tempo=round(time.perf_counter() - t0, 1))
