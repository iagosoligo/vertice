"""registo_grosseiro.py — Alinhamento grosseiro automático (separador Registo → "Encontrar a posição"; chamado por registo.py).

Para nuvens niveladas (SLAM): procura o rumo e a translação em planta sem precisar de aproximar à mão; depois o ICP
afina. Só numpy/scipy.

  1. Lê-se a nuvem a encaixar ("móvel", inteira) e as de referência a uma resolução grossa.
  2. Fazem-se dois mapas em planta, com células de `g` m: estruturas verticais (pontos com normal horizontal:
     paredes, muros, troncos) e amplitude de alturas (Zmáx − Zmín na célula: edifícios, árvores, taludes).
  3. Para cada rumo (de 2 em 2°), roda-se o mapa da móvel e a translação sai da correlação cruzada NORMALIZADA
     com o mapa de referência, por FFT (o mesmo para os dois mapas, somados). Só contam posições em que a móvel
     se sobrepõe pelo menos `SOBREPOSICAO_MIN` à zona com dados da referência.
  4. Afina-se perto do melhor (±2°, de 0,5 em 0,5°, com células de metade); o ICP acaba o trabalho.
  5. O Z sai da mediana da diferença das cotas mínimas (chão) nas células comuns.

Confiança: razão entre o melhor encaixe e o melhor encaixe DIFERENTE (a mais de 5° ou 3 m). Abaixo de
`CONFIANCA_MIN` a página não aplica sozinha e mostra os candidatos.
"""
import math
import time

import numpy as np
from scipy import fft as sfft

import registo_icp
import idioma

SOBREPOSICAO_MIN = 0.15
CONFIANCA_MIN = 1.15
MAX_LADO = 500           # células por lado do mapa de referência na passagem grossa (células de 1 m, ou mais)
MAX_PONTOS = 800_000


# ---------------------------------------------------------------- mapas
def _verticais(p, g):
    """Peso de "estrutura vertical" de cada ponto (normal quase horizontal e superfície arrumada)."""
    from scipy.spatial import cKDTree

    if len(p) < 50:
        return np.zeros(len(p))
    arv = cKDTree(p)
    nrm, plan = registo_icp.normais(p, arv, k=10)
    return (np.abs(nrm[:, 2]) < 0.35) * (0.3 + 0.7 * plan)


def preparar(p, g):
    """Pontos (já em coordenadas absolutas) → células de g/2 (com g a célula mais fina que se vai usar):
    (xy do centro, soma do peso vertical, Z mínimo, Z máximo). Agrega-se uma vez; depois só se rodam as células."""
    q = registo_icp.voxel(p, g / 2)
    q = registo_icp.amostra(q, MAX_PONTOS)
    wv = _verticais(q, g)
    c = g / 2
    ij = np.floor(q[:, :2] / c).astype(np.int64)
    _, inv = np.unique(ij[:, 0] * 2_000_003 + ij[:, 1], return_inverse=True)
    inv = inv.ravel()
    ordem = np.argsort(inv, kind="stable")
    inicios = np.r_[0, np.flatnonzero(np.diff(inv[ordem])) + 1]
    zs = q[ordem, 2]
    return {"xy": (np.add.reduceat(q[ordem, :2], inicios) / np.diff(np.r_[inicios, len(ordem)])[:, None]),
            "v": np.add.reduceat(wv[ordem], inicios), "zmin": np.minimum.reduceat(zs, inicios),
            "zmax": np.maximum.reduceat(zs, inicios)}


def rasterizar(cel, origem, forma, g, xy=None):
    """Mapas (vertical, amplitude de alturas), ocupação e cota mínima, numa grelha com `origem` e `forma` (ny, nx).
    `xy` substitui os centros das células (p. ex. já rodados)."""
    xy = cel["xy"] if xy is None else xy
    ij = np.floor((xy - origem) / g).astype(np.int64)
    ok = (ij[:, 0] >= 0) & (ij[:, 1] >= 0) & (ij[:, 0] < forma[1]) & (ij[:, 1] < forma[0])
    k = ij[ok, 1] * forma[1] + ij[ok, 0]
    n = forma[0] * forma[1]
    occ = np.bincount(k, minlength=n) > 0
    vert = np.bincount(k, weights=cel["v"][ok], minlength=n)
    zmax = np.full(n, -np.inf); np.maximum.at(zmax, k, cel["zmax"][ok])
    zmin = np.full(n, np.inf); np.minimum.at(zmin, k, cel["zmin"][ok])
    amp = np.where(occ, np.clip(zmax - zmin, 0, 10), 0)
    return (np.sqrt(vert).reshape(forma), np.sqrt(amp).reshape(forma), occ.reshape(forma),
            np.where(occ, zmin, np.nan).reshape(forma))


# ---------------------------------------------------------------- correlação normalizada (FFT)
class Referencia:
    """Mapas da referência já transformados para o espaço de Fourier (num tamanho com folga para a móvel)."""

    def __init__(self, mapas, occ, forma_movel):
        ny, nx = occ.shape
        self.forma = (sfft.next_fast_len(ny + forma_movel[0]), sfft.next_fast_len(nx + forma_movel[1]))
        f = lambda a: sfft.rfft2(a, s=self.forma, workers=-1)
        self.F = [f(m) for m in mapas]
        self.F2 = [f(m * m) for m in mapas]
        self.Focc = f(occ.astype(float))


def _corr(FA, FB, forma):
    return sfft.irfft2(np.conj(FA) * FB, s=forma, workers=-1)


def ncc(ref, mapas_m, sup):
    """Correlação normalizada, somada pelos mapas, para todas as translações; e a fração de sobreposição."""
    forma = ref.forma
    FS = sfft.rfft2(sup.astype(float), s=forma, workers=-1)
    n = float(sup.sum())
    sobre = _corr(FS, ref.Focc, forma) / max(n, 1)
    total = np.zeros(forma)
    for A, FB, FB2 in zip(mapas_m, ref.F, ref.F2):
        a = np.where(sup, A - A[sup].mean(), 0.0)
        na = math.sqrt(float((a * a).sum())) or 1.0
        num = _corr(sfft.rfft2(a / na, s=forma, workers=-1), FB, forma)
        sb = _corr(FS, FB, forma)
        sb2 = _corr(FS, FB2, forma)
        var = np.maximum(sb2 - sb * sb / max(n, 1), 1e-9)
        total += num / np.sqrt(var)
    total /= len(mapas_m)
    total[sobre < SOBREPOSICAO_MIN] = -1.0
    return total, sobre


def _deslocamento(idx, forma):
    """Índice da correlação circular → deslocamento em células (com sinal)."""
    return [i - n if i > n // 2 else i for i, n in zip(idx, forma)]


def _rodar(xy, centro, ang):
    c, s = math.cos(ang), math.sin(ang)
    d = xy - centro
    return np.column_stack([c * d[:, 0] - s * d[:, 1], s * d[:, 0] + c * d[:, 1]]) + centro


def _picos(score, forma, g, n=2, raio=3.0):
    """Os n melhores picos, afastados pelo menos `raio` metros."""
    s = score.copy()
    out = []
    r = max(1, int(math.ceil(raio / g)))
    for _ in range(n):
        i = int(np.argmax(s))
        v = float(s.flat[i])
        if v <= -0.5:
            break
        iy, ix = divmod(i, forma[1])
        out.append((v, iy, ix))
        ys = np.arange(iy - r, iy + r + 1) % forma[0]
        xs = np.arange(ix - r, ix + r + 1) % forma[1]
        s[np.ix_(ys, xs)] = -1.0
    return out


def procurar(movel, ref, g=None, rumos=None, progresso=None):
    """movel, ref: arrays N×3 absolutos. Devolve {candidatos: [{D, rumo, deslocamento, score, sobreposicao}],
    confianca, g, ...} ou {erro}. D = correção (4×4 por linhas, absolutas) a aplicar à móvel."""
    t0 = time.perf_counter()
    if len(movel) < 200 or len(ref) < 200:
        return {"erro": idioma.t("Pontos a menos para procurar a posição.")}
    ext_r = ref[:, :2].max(axis=0) - ref[:, :2].min(axis=0)
    ext_m = movel[:, :2].max(axis=0) - movel[:, :2].min(axis=0)
    if g is None:
        g = max(1.0, float(max(ext_r.max(), ext_m.max() * 1.5)) / MAX_LADO)
    centro = np.median(movel[:, :2], axis=0)
    zc_m = float(np.median(movel[:, 2]))
    if progresso:
        progresso("A preparar os mapas (normais)…")
    cref = preparar(ref, g / 2)                                      # uma vez, à resolução da afinação
    cmov = preparar(movel, g / 2)
    rxy = cref["xy"]
    res = []
    for passagem, (gg, angs) in enumerate(((g, rumos if rumos is not None else np.arange(0, 360, 2.0)), (None, None))):
        if passagem == 1:                                            # afinação perto dos melhores rumos
            if not res:
                break
            gg = g / 2
            base = sorted(res, key=lambda c: -c["score"])[:1]
            angs = sorted({round(c["rumo"] + d, 3) for c in base for d in np.arange(-2, 2.01, 0.5)})
            res_grossa, res = res, []
        org = rxy.min(axis=0) - gg
        forma_r = tuple((np.ceil((rxy.max(axis=0) - org) / gg).astype(int) + 2)[::-1])
        Rv, Ra, Rocc, _ = rasterizar(cref, org, forma_r, gg)
        lado = int(np.ceil(np.hypot(*ext_m) / gg)) + 4
        refF = Referencia([Rv, Ra], Rocc, (lado, lado))
        for k, a in enumerate(angs):
            if progresso and k % 10 == 0:
                progresso(f"{'A procurar' if passagem == 0 else 'A afinar'} o rumo: {k + 1}/{len(angs)}")
            xy = _rodar(cmov["xy"], centro, math.radians(a))
            orgm = xy.min(axis=0) - gg
            Mv, Ma, Mocc, _ = rasterizar(cmov, orgm, (lado, lado), gg, xy=xy)
            score, sobre = ncc(refF, [Mv, Ma], Mocc)
            for v, iy, ix in _picos(score, refF.forma, gg, n=2):
                dy, dx = _deslocamento((iy, ix), refF.forma)
                d = org - orgm + np.array([dx, dy]) * gg                 # translação em planta depois da rotação
                res.append({"rumo": float(a), "dxy": d.tolist(), "score": v, "sobreposicao": float(sobre[iy, ix])})
        if passagem == 1:
            res += res_grossa
    if not res:
        return {"erro": idioma.t("Não encontrei nenhuma posição em que a nuvem se sobreponha à referência.")}
    res.sort(key=lambda c: -c["score"])
    best = res[0]
    outros = [c for c in res if abs(((c["rumo"] - best["rumo"] + 180) % 360) - 180) > 5 or
              np.hypot(*(np.array(c["dxy"]) - best["dxy"])) > 3]
    candidatos = [best]
    for c in outros:
        if all(abs(((c["rumo"] - o["rumo"] + 180) % 360) - 180) > 5 or np.hypot(*(np.array(c["dxy"]) - o["dxy"])) > 3
               for o in candidatos):
            candidatos.append(c)
        if len(candidatos) >= 4:
            break
    confianca = best["score"] / outros[0]["score"] if outros and outros[0]["score"] > 0 else 9.99
    # matrizes e Z (mediana da diferença das cotas mínimas nas células comuns, à resolução fina)
    out = []
    for c in candidatos:
        ang = math.radians(c["rumo"])
        R = np.array([[math.cos(ang), -math.sin(ang), 0], [math.sin(ang), math.cos(ang), 0], [0, 0, 1]])
        D = np.eye(4)
        D[:3, :3] = R
        cc = np.array([centro[0], centro[1], zc_m])
        D[:3, 3] = cc - R @ cc + [c["dxy"][0], c["dxy"][1], 0]
        D[2, 3] += _dz(cmov, cmov["xy"] @ R[:2, :2].T + D[:2, 3], cref, g)
        out.append({"D": D.reshape(-1).tolist(), "rumo": ((c["rumo"] + 180) % 360) - 180, "score": c["score"],
                    "sobreposicao": c["sobreposicao"], "deslocamento": [c["dxy"][0], c["dxy"][1], float(D[2, 3])]})
    avisos = []
    if confianca < CONFIANCA_MIN:
        avisos.append(idioma.t("Há mais do que um encaixe parecido (confiança {c}): veja os candidatos "
                               "e escolha; ou limite a procura à zona à vista.", c=registo_icp._n(confianca)))
    if out[0]["score"] < 0.25:
        avisos.append(idioma.t("O melhor encaixe é fraco: há pouca estrutura em comum (paredes, muros, árvores)."))
    return {"candidatos": out, "confianca": confianca, "g": g, "tempo": round(time.perf_counter() - t0, 1),
            "avisos": avisos, "pontos_movel": int(len(movel)), "pontos_ref": int(len(ref))}


def _dz(cmov, xy_mov, cref, g):
    """Diferença de Z (referência − móvel) pela mediana das cotas mínimas nas células comuns."""
    org = np.minimum(xy_mov.min(axis=0), cref["xy"].min(axis=0))
    ext = np.maximum(xy_mov.max(axis=0), cref["xy"].max(axis=0))
    forma = tuple((np.ceil((ext - org) / g).astype(int) + 1)[::-1])
    z0 = rasterizar(cmov, org, forma, g, xy=xy_mov)[3]
    z1 = rasterizar(cref, org, forma, g)[3]
    ok = np.isfinite(z0) & np.isfinite(z1)
    return float(np.median(z1[ok] - z0[ok])) if ok.sum() > 20 else 0.0
