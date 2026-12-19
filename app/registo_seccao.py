"""registo_seccao.py — Secções finas para o registo (separador Registo → "Secção"; chamado por registo.py).

Lê as nuvens JÁ COM A MATRIZ DO REGISTO (a posição que se vê, ainda não gravada) numa fatia fina:
  - vertical:   ao longo de uma linha a→b, com uma espessura (perfil); u = distância ao longo da linha, v = Z;
  - horizontal: entre duas cotas, numa caixa em planta; u = E − E0, v = N − N0.
Serve para ver, nuvem a nuvem, se as paredes, o chão e os muros coincidem (afinar à mão e validar o ICP).

A fatia vertical lê-se por troços de 5 m (uma caixa pequena por troço), para uma linha oblíqua não ler a caixa
enorme que a envolve. As nuvens leem-se em paralelo (o PDAL liberta o GIL). Pontos de ruído (7, 18) ficam fora.
"""
import base64
import math
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

import registo_icp
import idioma

TROCO = 5.0                 # m: comprimento de cada caixa de leitura na fatia vertical
MAX_PONTOS = 400_000        # por nuvem (amostra aleatória acima disto)
MAX_COMPRIMENTO = 500.0     # m
MAX_AREA = 400.0 * 400.0    # m² (fatia horizontal)


def _b64(uv):
    return base64.b64encode(np.ascontiguousarray(uv, dtype=np.float32).tobytes()).decode("ascii")


def _amostra(uv, n):
    if len(uv) <= n:
        return uv
    return uv[np.sort(np.random.default_rng(3).choice(len(uv), n, replace=False))]


def _vertical(arq, m, info, a, b, esp, res):
    import registo

    a, b = np.asarray(a, float), np.asarray(b, float)
    L = float(np.linalg.norm(b - a))
    d = (b - a) / L
    n = np.array([-d[1], d[0]])
    zmn, zmx = registo._caixa_transformada(info, m)
    z0, z1 = float(zmn[2]) - 1, float(zmx[2]) + 1
    partes = []
    for i in range(max(1, math.ceil(L / TROCO))):
        u0, u1 = i * TROCO, min(L, (i + 1) * TROCO)
        cs = np.array([a + d * u + n * w for u in (u0, u1) for w in (-esp / 2, esp / 2)])
        mn = np.array([cs[:, 0].min(), cs[:, 1].min(), z0])
        mx = np.array([cs[:, 0].max(), cs[:, 1].max(), z1])
        p = registo_icp.ler_zona(arq, m, mn, mx, res)
        if len(p):
            rel = p[:, :2] - a
            u, w = rel @ d, rel @ n
            ok = (np.abs(w) <= esp / 2) & (u >= u0) & (u < u1 + (1e-9 if u1 < L else 1e-6))
            partes.append(np.column_stack([u[ok], p[ok, 2]]))
    return np.vstack(partes) if partes else np.zeros((0, 2))


def _horizontal(arq, m, caixa, z0, z1, res):
    mn = np.array([caixa[0], caixa[1], z0])
    mx = np.array([caixa[2], caixa[3], z1])
    p = registo_icp.ler_zona(arq, m, mn, mx, res)
    return p[:, :2] - mn[:2] if len(p) else np.zeros((0, 2))


def seccao(pedido, nuvens):
    """nuvens: [(nome, arq, matriz16)] já validadas. Devolve (código, resposta)."""
    import registo

    t0 = time.perf_counter()
    tipo = pedido.get("tipo")
    try:
        if tipo == "vertical":
            a, b = [float(v) for v in pedido["a"][:2]], [float(v) for v in pedido["b"][:2]]
            esp = min(max(float(pedido.get("espessura") or 0.1), 0.005), 5.0)
            L = math.hypot(b[0] - a[0], b[1] - a[1])
            if L < 0.5:
                return 400, {"erro": idioma.t("A linha da secção é demasiado curta.")}
            if L > MAX_COMPRIMENTO:
                return 400, {"erro": idioma.t("A linha da secção tem {L} m; o máximo são {maximo} m.", L=idioma.num(L, 0), maximo=idioma.num(MAX_COMPRIMENTO, 0))}
            res = float(pedido.get("resolucao") or min(max(esp / 4, 0.005), 0.05))
        elif tipo == "horizontal":
            caixa = [float(v) for v in pedido["caixa"][:4]]
            z0, z1 = sorted([float(pedido["z0"]), float(pedido["z1"])])
            area = (caixa[2] - caixa[0]) * (caixa[3] - caixa[1])
            if caixa[2] <= caixa[0] or caixa[3] <= caixa[1]:
                return 400, {"erro": idioma.t("Zona da fatia inválida.")}
            if area > MAX_AREA:
                return 400, {"erro": idioma.t("A zona à vista é grande demais para a fatia horizontal: aproxime a vista.")}
            res = float(pedido.get("resolucao") or max(0.01, math.sqrt(area / 1.5e6)))
        else:
            return 400, {"erro": idioma.t("Tipo de secção desconhecido.")}
    except (KeyError, TypeError, ValueError, IndexError):
        return 400, {"erro": idioma.t("Pedido de secção inválido.")}

    def ler(item):
        nome, arq, m = item
        try:
            if tipo == "vertical":
                uv = _vertical(arq, m, registo._info_nuvem(arq), a, b, esp, res)
            else:
                uv = _horizontal(arq, m, caixa, z0, z1, res)
            total = len(uv)
            uv = _amostra(uv, MAX_PONTOS)
            return {"nuvem": nome, "n": len(uv), "total": total, "uv": _b64(uv)}
        except Exception as e:  # noqa: BLE001
            return {"nuvem": nome, "n": 0, "total": 0, "uv": "", "erro": str(e) or e.__class__.__name__}

    with ThreadPoolExecutor(max_workers=min(4, max(1, len(nuvens)))) as ex:
        saida = list(ex.map(ler, nuvens))
    r = {"ok": True, "tipo": tipo, "resolucao": res, "nuvens": saida, "tempo": round(time.perf_counter() - t0, 2)}
    if tipo == "vertical":
        r.update(a=a, b=b, espessura=esp, comprimento=L)
    else:
        r.update(caixa=caixa, z0=z0, z1=z1)
    return 200, r


def pedido_seccao(pedido):
    """POST /api/registo/seccao {projeto, tipo, nuvens: [{nuvem, matriz}], a, b, espessura | caixa, z0, z1}."""
    import projeto_dados
    import registo

    if not projeto_dados.pasta(str(pedido.get("projeto") or "")):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    nuvens = []
    for n in pedido.get("nuvens") or []:
        nome = Path(str((n or {}).get("nuvem") or "")).name
        arq = projeto_dados.resolver_dado(nome)
        m = registo._matriz_valida((n or {}).get("matriz"))
        if not nome.lower().endswith(".copc.laz") or not arq.is_file() or m is None:
            return 400, {"erro": idioma.t("Nuvem ou matriz inválida: {nome}.", nome=nome)}
        nuvens.append((nome, arq, m))
    if not nuvens:
        return 400, {"erro": idioma.t("Ligue pelo menos uma nuvem.")}
    return seccao(pedido, nuvens)
