"""
alvo_centro.py — Centro de um alvo de xadrez nas fotos do drone, abaixo do píxel.

Usado pelo visor de marcação dos pontos de apoio (separador Fotogrametria): o utilizador clica
perto do cruzamento das casas e o programa procura o centro exato, até 3 px à volta do clique.

Como funciona
  1. Para cada centro candidato (grelha de 1/4 de píxel à volta do clique) e para várias janelas
     (o tamanho das casas varia com a altura de voo), mede quanto o padrão é "xadrez": um xadrez
     centrado é igual a si mesmo rodado 180° e o oposto de si mesmo rodado 90°. Isto vale para
     qualquer rotação do alvo na foto e funciona com alvos pequenos e esbatidos (voos altos), e
     quando as casas escuras se confundem com o chão.
  2. O máximo afina-se com uma parábola (precisão abaixo do píxel).
  3. Só se aceita se o padrão for convincente e as casas tiverem contraste bem acima do ruído do
     chão à volta. Caso contrário, a marca fica onde o utilizador clicou.

Testes (alvos sintéticos com clique errado até 2 px, rodados ao acaso): erro médio de 0,01 px
(casas de 8 px, nítidas) a 0,08 px (casas de 3-5 px, esbatidas, com ruído forte). Num alvo real
de voo alto (casas de ~7 px, casas escuras iguais ao betão), 8 cliques diferentes deram o mesmo
centro com 0,04 px de dispersão.

Coordenadas: índices do recorte (centro do píxel i = i). Quem chama converte.
"""
import numpy as np


def _suavizar(a, s=0.8):
    r = max(1, int(3 * s))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / s) ** 2); k /= k.sum()
    a = np.apply_along_axis(lambda x: np.convolve(np.pad(x, r, mode="edge"), k, "valid"), 0, a)
    return np.apply_along_axis(lambda x: np.convolve(np.pad(x, r, mode="edge"), k, "valid"), 1, a)


def _bilinear(a, xs, ys):
    h, w = a.shape
    xs = np.clip(xs, 0, w - 1.001); ys = np.clip(ys, 0, h - 1.001)
    x0, y0 = np.floor(xs).astype(int), np.floor(ys).astype(int)
    fx, fy = xs - x0, ys - y0
    return (a[y0, x0] * (1 - fx) * (1 - fy) + a[y0, x0 + 1] * fx * (1 - fy) +
            a[y0 + 1, x0] * (1 - fx) * fy + a[y0 + 1, x0 + 1] * fx * fy)


def procurar(a, x0, y0, raios=(3, 4, 5, 6, 8), alcance=3.0, passo=0.25):
    """Busca densa: para cada centro candidato (grelha de ¼ px à volta do clique) e cada janela,
    mede quanto o padrão é xadrez; fica o melhor e afina-se por ajuste de uma parábola."""
    a = np.asarray(a, dtype=float)
    a = _suavizar(a, 0.5)
    offs = np.arange(-alcance, alcance + 1e-9, passo)
    melhor = None
    for r in raios:
        t = np.arange(-r, r + 1e-9, 0.5)
        gx, gy = np.meshgrid(t, t)
        m = (gx ** 2 + gy ** 2 <= r * r) & (gx ** 2 + gy ** 2 >= 0.6)   # sem o miolo (é ambíguo por natureza)
        mapa = np.full((len(offs), len(offs)), -2.0)
        for i, dy in enumerate(offs):
            for j, dx in enumerate(offs):
                p = _bilinear(a, x0 + dx + gx, y0 + dy + gy)
                v = p[m] - p[m].mean()
                n2 = (v * v).sum()
                if n2 < 1e-9:
                    continue
                r180 = np.rot90(p, 2)[m] - p[m].mean()
                r90 = np.rot90(p, 1)[m] - p[m].mean()
                mapa[i, j] = ((v * r180).sum() - (v * r90).sum()) / (2 * n2)
        i, j = np.unravel_index(np.argmax(mapa), mapa.shape)
        q = mapa[i, j]
        # afinar entre as amostras: parábola em cada direção
        fx = fy = 0.0
        if 0 < j < len(offs) - 1:
            l, c, rr = mapa[i, j - 1], q, mapa[i, j + 1]; den = l - 2 * c + rr
            fx = 0.5 * (l - rr) / den if den < 0 else 0.0
        if 0 < i < len(offs) - 1:
            l, c, rr = mapa[i - 1, j], q, mapa[i + 1, j]; den = l - 2 * c + rr
            fy = 0.5 * (l - rr) / den if den < 0 else 0.0
        x, y = x0 + offs[j] + fx * passo, y0 + offs[i] + fy * passo
        borda = i in (0, len(offs) - 1) or j in (0, len(offs) - 1)
        cand = {"x": float(x), "y": float(y), "raio": r, "qualidade": float(q), "borda": bool(borda)}
        # janelas maiores têm mais píxeis (menos ruído): ganham, a não ser que sejam claramente piores
        if not borda and (melhor is None or q >= melhor["qualidade"] - 0.05):
            melhor = cand
    return melhor


def amplitude(a, x, y, r):
    """Diferença entre as duas diagonais do xadrez (casas claras − escuras), em níveis de cinzento,
    e o ruído do fundo à volta (desvio robusto de alta frequência), para comparar."""
    t = np.arange(-r, r + 1e-9, 0.5)
    gx, gy = np.meshgrid(t, t)
    m = gx ** 2 + gy ** 2 <= r * r
    p = _bilinear(np.asarray(a, float), x + gx, y + gy)
    # o alvo pode estar rodado em relação à foto: procurar a orientação das casas (de 5 em 5 graus)
    amp, r2 = 0.0, 0.0
    for ang in np.radians(np.arange(0, 90, 5)):
        c, s = np.cos(ang), np.sin(ang)
        uu, vv = gx * c + gy * s, -gx * s + gy * c
        # longe das linhas divisórias, para não misturar casas
        mm = m & (np.abs(uu) > 0.4) & (np.abs(vv) > 0.4)
        diag = uu * vv > 0
        if (mm & diag).any() and (mm & ~diag).any():
            a1, a2 = p[mm & diag].mean(), p[mm & ~diag].mean()
            if abs(a1 - a2) > amp:
                amp = abs(a1 - a2)
                modelo = np.where(diag, a1, a2)[mm]
                tot = ((p[mm] - p[mm].mean()) ** 2).sum()
                r2 = 1 - ((p[mm] - modelo) ** 2).sum() / tot if tot > 0 else 0.0
    R = 15                     # área fixa: o ruído do chão, não as arestas do próprio alvo
    xi, yi = int(round(x)), int(round(y))
    viz = np.asarray(a, float)[max(0, yi - R):yi + R + 1, max(0, xi - R):xi + R + 1]
    alta = viz[1:-1, 1:-1] - 0.25 * (viz[:-2, 1:-1] + viz[2:, 1:-1] + viz[1:-1, :-2] + viz[1:-1, 2:])
    ruido = 1.4826 * np.median(np.abs(alta - np.median(alta))) + 1e-6
    return float(amp), float(ruido), float(r2)


def centro_alvo(a, x, y, alcance=3.0):
    """O que o programa usa. a: recorte em cinzento 0-255; (x, y): clique em índices do recorte."""
    r = procurar(a, x, y, alcance=alcance)
    if not r:
        return {"ok": False, "motivo": "Não encontrei o cruzamento do xadrez perto do clique."}
    # o contraste mede-se perto do centro (casas pequenas não enchem a janela grande): o melhor de várias
    amps = [amplitude(a, r["x"], r["y"], rr) for rr in (2, 3, 4, 5, 6, 8) if rr <= r["raio"]]
    amp, ruido, r2 = max(amps)
    r.update(amplitude=round(amp, 1), ruido=round(ruido, 1), explicado=round(r2, 2))
    if r["qualidade"] < 0.45:
        r.update(ok=False, motivo="Não parece o centro de um xadrez.")
    elif amp < max(6.0, 3.5 * ruido):
        r.update(ok=False, motivo="Contraste fraco: pode ser só textura do chão.")
    else:
        r["ok"] = True
    return r
