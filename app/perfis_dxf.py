"""
perfis_dxf.py — Perfil longitudinal, transversais e planta do eixo em DXF
=========================================================================
As cotas ao longo das linhas são calculadas no editor da Superfície (topo_analise.js, que
cruza as linhas com as arestas da triangulação) e chegam aqui prontas. Aqui só se desenha:

  <base>_perfil_<nome>.dxf   perfil longitudinal com grelha, plano de comparação e guitarra
                             (cotas do terreno e da referência, distâncias parciais e à origem),
                             e por baixo a folha das transversais (com áreas de corte e aterro)
  <base>_eixo_<nome>.dxf     o eixo em coordenadas reais, com a quilometragem e as linhas das
                             transversais, para juntar à planta

Unidades do desenho: metros. Os textos têm a altura da configuração do desenho (separador
Códigos), à escala do desenho. As cotas vão multiplicadas pelo exagero vertical.
"""

from __future__ import annotations

import math
import re
from pathlib import Path

import ezdxf
from ezdxf.enums import TextEntityAlignment as AL
import idioma

CAMADAS = {
    "PERFIL_GRELHA": 8, "PERFIL_TERRENO": 3, "PERFIL_REFERENCIA": 5, "PERFIL_TEXTO": 7,
    "PERFIL_GUITARRA": 7, "PERFIL_ESTACAS": 8, "PERFIL_EIXO": 1, "PERFIL_AREAS": 2,
    "EIXO": 1, "EIXO_PK": 7, "TRANSVERSAIS": 8, "TRANSVERSAIS_PK": 8,
    "PERFIL_RASANTE": 1, "PERFIL_ALINHAMENTOS": 7, "PERFIL_RASANTE_TEXTO": 1,
    "EIXO_PI": 8, "EIXO_NOTAVEIS": 2,
    "PERFIL_PROJETO": 1, "PERFIL_ESTRUTURAS": 7, "PERFIL_CODIGOS": 8, "VOLUMES": 7, "ESTRADA_SUPERFICIE": 9,
    "PERFIL_CAMADAS": 30, "PERFIL_LEITO": 6,
}


# ---------------------------------------------------------------- utilidades
def passo_bonito(alvo: float) -> float:
    if alvo <= 0:
        return 1.0
    p = 10 ** math.floor(math.log10(alvo))
    m = alvo / p
    return (1 if m < 1.5 else 2 if m < 3.5 else 5 if m < 7.5 else 10) * p


def pk(d: float) -> str:
    """Distância à origem como quilometragem: 1234,5 -> 1+234.50"""
    km = int(d // 1000)
    return f"{km}+{d - km * 1000:06.2f}"


def pedacos(serie) -> list[list[tuple[float, float]]]:
    """Série com None nas falhas da superfície -> troços contínuos."""
    out, atual = [], []
    for p in serie or []:
        if p is None:
            if len(atual) > 1:
                out.append(atual)
            atual = []
        else:
            atual.append((float(p[0]), float(p[1])))
    if len(atual) > 1:
        out.append(atual)
    return out


def cota_em(serie, d: float) -> float | None:
    for tr in pedacos(serie):
        for (d0, z0), (d1, z1) in zip(tr, tr[1:]):
            if d0 - 1e-9 <= d <= d1 + 1e-9:
                return z0 if d1 == d0 else z0 + (d - d0) / (d1 - d0) * (z1 - z0)
    return None


def areas(terreno, ref, d0: float, d1: float) -> tuple[float, float]:
    """(corte, aterro) entre o terreno e a referência: corte onde o terreno está acima."""
    n = 2000
    corte = aterro = 0.0
    passo = (d1 - d0) / n
    if passo <= 0:
        return 0.0, 0.0
    anterior = None
    for i in range(n + 1):
        d = d0 + i * passo
        a, b = cota_em(terreno, d), cota_em(ref, d)
        dif = None if a is None or b is None else a - b
        if anterior is not None and dif is not None:
            media = (anterior + dif) / 2
            if media > 0:
                corte += media * passo
            else:
                aterro -= media * passo
        anterior = dif
    return corte, aterro


def nome_seguro(t: str) -> str:
    return re.sub(r"[^\w-]+", "_", t or "perfil").strip("_")[:50] or "perfil"


class Desenho:
    def __init__(self, h: float):
        self.doc = ezdxf.new("R2018", setup=True)
        self.doc.units = ezdxf.units.M
        self.doc.styles.add("VERTICE", font="arial.ttf")
        for nome, cor in CAMADAS.items():
            self.doc.layers.add(nome, color=cor)
        self.msp = self.doc.modelspace()
        self.h = h

    def linha(self, a, b, camada, tipo=None):
        at = {"layer": camada}
        if tipo:
            at["linetype"] = tipo
        self.msp.add_line(a, b, dxfattribs=at)

    def camada(self, nome, cor=7):
        if nome not in self.doc.layers:
            self.doc.layers.add(nome, color=cor)
        return nome

    def poli(self, pts, camada, tipo=None):
        if len(pts) > 1:
            at = {"layer": camada}
            if tipo:
                at["linetype"] = tipo
            self.msp.add_lwpolyline(pts, dxfattribs=at)

    def texto(self, t, pos, camada="PERFIL_TEXTO", alinh=AL.LEFT, rot=0.0, escala=1.0):
        e = self.msp.add_text(str(t), height=self.h * escala,
                              dxfattribs={"layer": camada, "style": "VERTICE", "rotation": rot})
        e.set_placement(pos, align=alinh)
        return e


# ---------------------------------------------------------------- longitudinal
def _longitudinal(D: Desenho, P: dict, ex: float, esp: float) -> float:
    """Desenha o perfil longitudinal com a guitarra. Devolve o y do fundo do desenho."""
    h = D.h
    L = float(P["comprimento"])
    pk0 = float(P.get("pk0") or 0)
    E = P.get("estrada") or None
    terreno, ref = P.get("serieAtual") or [], P.get("serieRef")
    ras = (E or {}).get("rasante") or None
    extras = [e for e in (P.get("extras") or []) if pedacos(e.get("serie"))]   # outras superfícies do projeto
    zs = [z for tr in pedacos(terreno) + pedacos(ref or []) + pedacos(ras or []) + [q for e in extras for q in pedacos(e["serie"])] for _, z in tr]
    if not zs:
        raise ValueError(idioma.t("A linha do perfil não passa pela superfície."))
    pc = math.floor(min(zs) - max(1.0, (max(zs) - min(zs)) * 0.15))
    ztopo = max(zs) + max(1.0, (max(zs) - min(zs)) * 0.15)
    Y = lambda z: (z - pc) * ex  # noqa: E731

    # estacas: nos PK redondos (de esp em esp), nos vértices do eixo (ou pontos notáveis e PIV) e nas pontas
    redondas = [k * esp - pk0 for k in range(math.ceil(pk0 / esp - 1e-9), math.floor((pk0 + L) / esp + 1e-9) + 1)]
    extra = [float(v) for v in P.get("vertices", [])]
    if E:
        extra += [float(n["d"]) for n in E.get("notaveis", [])] + [float(v["d"]) for v in E.get("pivs", [])]
    est = sorted({0.0, L, *[d for d in redondas if 0 <= d <= L], *[d for d in extra if 0 <= d <= L]})
    estacas = [d for i, d in enumerate(est) if i == 0 or d - est[i - 1] > 0.01 and d <= L + 1e-6]

    # grelha horizontal (cotas)
    pz = passo_bonito((ztopo - pc) / 6)
    z = math.ceil(pc / pz) * pz
    while z <= ztopo + 1e-9:
        D.linha((0, Y(z)), (L, Y(z)), "PERFIL_GRELHA")
        D.texto(f"{z:.2f}".rstrip("0").rstrip("."), (-h * 0.8, Y(z)), alinh=AL.MIDDLE_RIGHT, escala=0.8)
        z += pz
    D.linha((0, 0), (L, 0), "PERFIL_GRELHA")
    D.linha((0, 0), (0, Y(ztopo)), "PERFIL_GRELHA")
    D.linha((L, 0), (L, Y(ztopo)), "PERFIL_GRELHA")

    # linhas
    for tr in pedacos(terreno):
        D.poli([(d, Y(z)) for d, z in tr], "PERFIL_TERRENO")
    for tr in pedacos(ref or []):
        D.poli([(d, Y(z)) for d, z in tr], "PERFIL_REFERENCIA")
    for k, e in enumerate(extras):
        cam = D.camada("PERFIL_SUP_" + re.sub(r"[^\w-]+", "_", e.get("nome") or str(k)).upper()[:40], [4, 6, 30, 140, 200][k % 5])
        for tr in pedacos(e["serie"]):
            D.poli([(d, Y(z)) for d, z in tr], cam)
    if ras:
        _anotar_rasante(D, E, ras, Y, ex, pk0)

    # guitarra
    filas = [(idioma.t("Cotas do terreno"), lambda d: cota_em(terreno, d))]
    if ref:
        filas.append(((idioma.t("Cotas {nome}", nome=P['nome_ref']) if P.get('nome_ref') else idioma.t("Cotas da referência"))[:28],
                      lambda d: cota_em(ref, d)))
    for e in extras:
        filas.append((idioma.t("Cotas {nome}", nome=e.get('nome') or '')[:28], (lambda s_: lambda d: cota_em(s_, d))(e["serie"])))
    if ras:
        filas.append((idioma.t("Cotas da rasante"), lambda d: cota_em(ras, d)))

        def vermelha(d):
            a, b = cota_em(ras, d), cota_em(terreno, d)
            return None if a is None or b is None else a - b
        filas.append((idioma.t("Cota vermelha (aterro +)"), vermelha))
    filas += [(idioma.t("Distâncias parciais"), None), (idioma.t("Distâncias à origem"), None)]
    if E:
        filas.append((idioma.t("Alinhamentos"), "alinhamentos"))
        if E.get("sobre"):
            filas.append((idioma.t("Sobreelevação (esq. / dir.)"), "sobre"))
    alt_fila, larg_cab = h * 7.5, h * 22
    y0 = -h * 2                         # topo da guitarra
    fundo = y0 - alt_fila * len(filas)
    for k in range(len(filas) + 1):
        D.linha((-larg_cab, y0 - k * alt_fila), (L, y0 - k * alt_fila), "PERFIL_GUITARRA")
    D.linha((-larg_cab, y0), (-larg_cab, fundo), "PERFIL_GUITARRA")
    D.linha((L, y0), (L, fundo), "PERFIL_GUITARRA")
    for k, (titulo, _) in enumerate(filas):
        D.texto(titulo, (-larg_cab + h * 0.8, y0 - (k + 0.5) * alt_fila), "PERFIL_GUITARRA", AL.MIDDLE_LEFT, escala=0.9)

    k_origem = next(k for k, f in enumerate(filas) if f[0] == idioma.t("Distâncias à origem"))
    y_fim_tracos = y0 - (k_origem + 1) * alt_fila          # os traços das estacas param na fila dos PK
    for i, d in enumerate(estacas):
        zt = cota_em(terreno, d)
        D.linha((d, y0), (d, y_fim_tracos + alt_fila), "PERFIL_GUITARRA")
        if zt is not None:
            D.linha((d, Y(zt)), (d, 0), "PERFIL_ESTACAS")
        for k, (_, fun) in enumerate(filas):
            yk = y0 - (k + 0.5) * alt_fila
            if callable(fun):
                v = fun(d)
                if v is not None:
                    txt = f"{v:+.2f}" if filas[k][0] == idioma.t("Cota vermelha (aterro +)") else f"{v:.2f}"
                    D.texto(txt, (d, yk), "PERFIL_GUITARRA", AL.MIDDLE_CENTER, rot=90, escala=0.8)
            elif fun in ("alinhamentos", "sobre"):
                continue
            elif titulo_fila := filas[k][0]:
                if titulo_fila == idioma.t("Distâncias à origem"):
                    D.linha((d, y_fim_tracos + alt_fila), (d, y_fim_tracos), "PERFIL_GUITARRA")
                    D.texto(pk(pk0 + d), (d, yk), "PERFIL_GUITARRA", AL.MIDDLE_CENTER, rot=90, escala=0.8)
                elif i > 0:
                    parcial = d - estacas[i - 1]
                    txt = f"{parcial:.2f}"
                    cabe = parcial > len(txt) * h * 0.75
                    D.texto(txt, ((d + estacas[i - 1]) / 2, yk), "PERFIL_GUITARRA", AL.MIDDLE_CENTER,
                            rot=0 if cabe else 90, escala=0.8)

    if E:
        k_al = next(k for k, f in enumerate(filas) if f[1] == "alinhamentos")
        _diagrama_curvaturas(D, E, L, y0 - (k_al + 0.5) * alt_fila, alt_fila)
        if E.get("sobre"):
            k_so = next(k for k, f in enumerate(filas) if f[1] == "sobre")
            _diagrama_sobreelevacao(D, E["sobre"], L, y0 - (k_so + 0.5) * alt_fila, alt_fila)

    if E and E.get("volumes"):
        _mapa_volumes(D, E["volumes"], pk0, L + h * 12, Y(ztopo))

    # títulos
    nome = P.get("nome") or idioma.t("Perfil")
    D.texto(idioma.t("PERFIL LONGITUDINAL — {nome}", nome=nome), (0, Y(ztopo) + h * 3), escala=1.6)
    D.texto(idioma.t("Comprimento {L} m · exagero vertical ×{ex}", L=f"{L:.2f}", ex=f"{ex:g}") +
            (" · " + idioma.t("a azul: {nome}", nome=P.get('nome_ref')) if ref else "")
            + (" · " + idioma.t("a vermelho: rasante") if ras else ""),
            (0, Y(ztopo) + h * 1), escala=0.9)
    D.texto(f"PC = {pc:.2f}", (-larg_cab + h * 0.8, h * 0.6), escala=0.9)
    return fundo


def _anotar_rasante(D: Desenho, E: dict, ras, Y, ex: float, pk0: float) -> None:
    """Rasante, PIV com concordâncias e inclinações dos traineis."""
    h = D.h
    for tr in pedacos(ras):
        D.poli([(d, Y(z)) for d, z in tr], "PERFIL_RASANTE")
    pivs = E.get("pivs") or []
    for k, v in enumerate(pivs):
        d, z = float(v["d"]), float(v["z"])
        D.linha((d, Y(z)), (d, Y(z) + h * 14), "PERFIL_RASANTE_TEXTO")
        txt = f"PIV{k}  PK {pk(pk0 + d)}  Z={z:.2f}"
        if v.get("L"):
            txt += f"  R={float(v['R']):g}  L={float(v['L']):.2f}"
            for dd in (float(v["d0"]), float(v["d1"])):          # início e fim da concordância
                zz = cota_em(ras, dd)
                if zz is not None:
                    D.linha((dd, Y(zz) - h), (dd, Y(zz) + h), "PERFIL_RASANTE_TEXTO")
        D.texto(txt, (d - h * 0.4, Y(z) + h * 1.5), "PERFIL_RASANTE_TEXTO", AL.BOTTOM_LEFT, rot=90, escala=0.75)
    for k in range(len(pivs) - 1):                                 # inclinações dos traineis
        a, b = pivs[k], pivs[k + 1]
        dd, dz = float(b["d"]) - float(a["d"]), float(b["z"]) - float(a["z"])
        if dd <= 0:
            continue
        ang = math.degrees(math.atan2(dz * ex, dd))
        meio = (float(a["d"]) + dd / 2, Y(float(a["z"]) + dz / 2))
        D.texto(f"i = {100 * dz / dd:+.2f} %   L = {dd:.2f}", (meio[0], meio[1] + h * 1.2),
                "PERFIL_RASANTE_TEXTO", AL.BOTTOM_CENTER, rot=ang, escala=0.8)


def _mapa_volumes(D: Desenho, linhas: list[dict], pk0: float, x0: float, y0: float) -> None:
    """Tabela PK · áreas · volumes acumulados (método das áreas médias)."""
    h = D.h
    cols = [(idioma.t("PK"), 11), (idioma.t("Área corte (m²)"), 11), (idioma.t("Área aterro (m²)"), 11),
            (idioma.t("Vol. corte (m³)"), 12), (idioma.t("Vol. aterro (m³)"), 12)]
    larg = [c[1] * h for c in cols]
    alt = h * 2.2
    D.texto(idioma.t("MAPA DE VOLUMES (áreas médias)"), (x0, y0 + h * 1.5), "VOLUMES", escala=1.2)
    x = x0
    for (t, _), w in zip(cols, larg):
        D.texto(t, (x + w / 2, y0 - alt / 2), "VOLUMES", AL.MIDDLE_CENTER, escala=0.7)
        x += w
    total = sum(larg)
    for i, r in enumerate(linhas):
        y = y0 - (i + 1) * alt
        vals = [pk(pk0 + float(r["d"])), f"{float(r['corte']):.2f}", f"{float(r['aterro']):.2f}",
                f"{float(r['vol_corte']):.1f}", f"{float(r['vol_aterro']):.1f}"]
        x = x0
        for v, w in zip(vals, larg):
            D.texto(v, (x + w - h * 0.5, y - alt / 2), "VOLUMES", AL.MIDDLE_RIGHT, escala=0.7)
            x += w
    n = len(linhas) + 1
    for k in range(n + 1):
        D.linha((x0, y0 - k * alt), (x0 + total, y0 - k * alt), "VOLUMES")
    x = x0
    for w in [0] + larg:
        x += w
        D.linha((x, y0), (x, y0 - n * alt), "VOLUMES")
    # volumes das camadas do pavimento (totais, áreas médias)
    tot = (linhas[-1].get("vol_materiais") or {}) if linhas else {}
    if tot:
        yt = y0 - n * alt - h * 4
        D.texto(idioma.t("CAMADAS DO PAVIMENTO (volumes, áreas médias)"), (x0, yt + h * 1.5), "VOLUMES", escala=1.2)
        lm, lv = h * 34, h * 12
        D.texto(idioma.t("Material"), (x0 + h * 0.5, yt - alt / 2), "VOLUMES", AL.MIDDLE_LEFT, escala=0.7)
        D.texto(idioma.t("Volume (m³)"), (x0 + lm + lv / 2, yt - alt / 2), "VOLUMES", AL.MIDDLE_CENTER, escala=0.7)
        for i, (m, v) in enumerate(tot.items()):
            y = yt - (i + 1) * alt
            D.texto(m, (x0 + h * 0.5, y - alt / 2), "VOLUMES", AL.MIDDLE_LEFT, escala=0.7)
            D.texto(f"{float(v):.1f}", (x0 + lm + lv - h * 0.5, y - alt / 2), "VOLUMES", AL.MIDDLE_RIGHT, escala=0.7)
        m_ = len(tot) + 1
        for k in range(m_ + 1):
            D.linha((x0, yt - k * alt), (x0 + lm + lv, yt - k * alt), "VOLUMES")
        for x in (x0, x0 + lm, x0 + lm + lv):
            D.linha((x, yt), (x, yt - m_ * alt), "VOLUMES")


def _diagrama_sobreelevacao(D: Desenho, serie: list, L: float, ymeio: float, alt: float) -> None:
    """Inclinação transversal de cada lado ao longo do eixo (positiva para cima): esquerda a tracejado, direita contínua;
    escreve os valores onde a inclinação estabiliza (em reta e no meio das curvas)."""
    h = D.h
    vmax = max([abs(float(v)) for _, a, b in serie for v in (a, b)] + [1.0])
    esc = alt * 0.38 / vmax
    D.linha((0, ymeio), (L, ymeio), "PERFIL_GRELHA")
    D.poli([(float(d), ymeio + float(a) * esc) for d, a, _ in serie], "PERFIL_ALINHAMENTOS", tipo="DASHED")
    D.poli([(float(d), ymeio + float(b) * esc) for d, _, b in serie], "PERFIL_ALINHAMENTOS")
    # valores nos patamares (onde os dois lados ficam constantes)
    escritos, ini = [], 0
    for k in range(1, len(serie) + 1):
        fim = k == len(serie) or abs(float(serie[k][1]) - float(serie[ini][1])) > 1e-6 or abs(float(serie[k][2]) - float(serie[ini][2])) > 1e-6
        if fim:
            d0, d1 = float(serie[ini][0]), float(serie[k - 1][0])
            if d1 - d0 > h * 6:
                _, a, b = serie[ini]
                D.texto(f"{float(a):+.1f} / {float(b):+.1f} %", ((d0 + d1) / 2, ymeio + alt * 0.42), "PERFIL_ALINHAMENTOS",
                        AL.TOP_CENTER, escala=0.6)
            ini = k
    D.texto(idioma.t("esq. - - -   dir. ——"), (h * 0.5, ymeio - alt * 0.42), "PERFIL_ALINHAMENTOS", AL.BOTTOM_LEFT, escala=0.5)


def _diagrama_curvaturas(D: Desenho, E: dict, L: float, ymeio: float, alt: float) -> None:
    """Fila "Alinhamentos": retas na linha do meio; curvas para cima (esquerda) ou baixo (direita),
    com rampas nas clotoides."""
    h, a = D.h, alt * 0.32
    pts, d_ant = [(0.0, ymeio)], 0.0
    for c in sorted(E.get("curvas", []), key=lambda c: c["d0"]):
        s = 1 if c.get("lado") == "esquerda" else -1
        d0, d1, Ls = float(c["d0"]), float(c["d1"]), float(c.get("Ls") or 0)
        pts += [(d0, ymeio), (d0 + Ls, ymeio + s * a), (d1 - Ls, ymeio + s * a), (d1, ymeio)]
        txt = f"R={float(c['R']):g}" + (f" A={float(c['A']):g}" if c.get("A") else "")
        D.texto(txt, ((d0 + d1) / 2, ymeio + s * a * 0.5), "PERFIL_ALINHAMENTOS", AL.MIDDLE_CENTER, escala=0.7)
        d_ant = d1
    pts.append((L, ymeio))
    D.poli(pts, "PERFIL_ALINHAMENTOS")


# ---------------------------------------------------------------- transversais
def _transversais(D: Desenho, lista: list[dict], ex: float, y_topo: float) -> int:
    h = D.h
    lista = [t for t in lista if pedacos(t.get("serieAtual"))]
    if not lista:
        return 0
    larg = max(float(t["esq"]) + float(t["dir"]) for t in lista)
    gamas = []
    for t in lista:
        zs = [z for tr in pedacos(t["serieAtual"]) + pedacos(t.get("serieRef") or []) for _, z in tr]
        zs += [float(q[1]) for c in ((t.get("projeto") or {}).get("contornos") or []) for q in c]
        zs += [float(q[1]) for c in ((t.get("projeto") or {}).get("camadas") or []) for q in c["pts"]]
        zs += [z for e in (t.get("extras") or []) for tr in pedacos(e.get("serie")) for _, z in tr]
        gamas.append((min(zs), max(zs)))
    alt_desenho = (max((b - a) for a, b in gamas) + 1.0) * ex + h * 4   # a secção mais alta, com folga
    tem_ref = any(t.get("serieRef") for t in lista)
    filas = 3 if tem_ref else 2
    alt_fila = h * 6
    larg_cab = h * 12
    cel_l = larg + larg_cab + h * 8
    cel_a = alt_desenho + filas * alt_fila + h * 9
    ncol = 3 if len(lista) > 4 else max(1, len(lista))

    D.texto(idioma.t("PERFIS TRANSVERSAIS"), (0, y_topo - h * 3), escala=1.6)
    D.texto(idioma.t("Exagero vertical ×{ex} · distâncias ao eixo (negativas à esquerda)", ex=f"{ex:g}"), (0, y_topo - h * 5), escala=0.9)
    topo = y_topo - h * 9

    for n, t in enumerate(lista):
        col, lin = n % ncol, n // ncol
        ox = larg_cab + col * cel_l           # x do lado esquerdo do desenho da secção
        esq, dr = float(t["esq"]), float(t["dir"])
        zmin, zmax = gamas[n]
        pc = math.floor(zmin - 0.5)
        base_y = topo - lin * cel_a - h * 4 - alt_desenho     # y do plano de comparação
        X = lambda off: ox + (larg - (esq + dr)) / 2 + off + esq   # noqa: E731  (secção centrada na célula)
        Y = lambda z: base_y + (z - pc) * ex                        # noqa: E731
        ztopo = pc + alt_desenho / ex

        # grelha, eixo e linhas
        D.linha((X(-esq), base_y), (X(dr), base_y), "PERFIL_GRELHA")
        pz = passo_bonito((ztopo - pc) / 3)
        z = math.ceil(pc / pz) * pz
        while z <= ztopo:
            D.linha((X(-esq), Y(z)), (X(dr), Y(z)), "PERFIL_GRELHA")
            D.texto(f"{z:g}", (X(-esq) - h * 0.6, Y(z)), alinh=AL.MIDDLE_RIGHT, escala=0.7)
            z += pz
        D.linha((X(0), base_y), (X(0), Y(ztopo)), "PERFIL_EIXO")
        for tr in pedacos(t["serieAtual"]):
            D.poli([(X(d - esq), Y(z)) for d, z in tr], "PERFIL_TERRENO")
        for k, e in enumerate(t.get("extras") or []):
            cam = D.camada("PERFIL_SUP_" + re.sub(r"[^\w-]+", "_", e.get("nome") or str(k)).upper()[:40], [4, 6, 30, 140, 200][k % 5])
            for tr in pedacos(e.get("serie")):
                D.poli([(X(d - esq), Y(z)) for d, z in tr], cam)
        proj = t.get("projeto") or None
        for tr in pedacos(t.get("serieRef") or []):
            D.poli([(X(d - esq), Y(z)) for d, z in tr], "PERFIL_PROJETO" if proj else "PERFIL_REFERENCIA")
        if proj:
            for c in proj.get("contornos") or []:
                D.poli([(X(float(o)), Y(float(z))) for o, z in c], "PERFIL_ESTRUTURAS")
            for c in proj.get("camadas") or []:      # camadas do pavimento (uma subcamada por material) e o leito
                cam = D.camada("PERFIL_CAMADA_" + re.sub(r"[^\w-]+", "_", c["material"]).upper()[:40], 30)
                D.poli([(X(float(o)), Y(float(z))) for o, z in c["pts"]], cam)
            if proj.get("camadas") and proj.get("leito"):
                D.poli([(X(float(o)), Y(float(z))) for o, z in proj["leito"]], "PERFIL_LEITO", tipo="DASHED")
            for o, z, cod in proj.get("pontos") or []:
                if cod and cod != "EIXO":
                    D.texto(cod, (X(float(o)), Y(float(z)) + h * 0.4), "PERFIL_CODIGOS", AL.BOTTOM_LEFT, rot=45, escala=0.45)

        # título e áreas
        D.texto(idioma.t("PK {pk}", pk=pk(float(t['pk']))), (X(0), Y(ztopo) + h * 2.2), alinh=AL.MIDDLE_CENTER, escala=1.2)
        if proj and proj.get("areas"):           # áreas do editor: ao leito do pavimento, com os materiais
            ar = proj["areas"]
            D.texto(idioma.t("Corte {corte} m² · Aterro {aterro} m²", corte=f"{float(ar['corte']):.2f}", aterro=f"{float(ar['aterro']):.2f}")
                    + (" " + idioma.t("(ao leito)") if ar.get("materiais") else ""),
                    (X(0), Y(ztopo) + h * 0.6), "PERFIL_AREAS", AL.MIDDLE_CENTER, escala=0.8)
            if ar.get("materiais"):
                D.texto(" · ".join(f"{m} {float(v):.3f} m²" for m, v in ar["materiais"].items()),
                        (X(0), base_y - h * 0.4 - (filas) * h * 6 - h * 1.6), "PERFIL_AREAS", AL.TOP_CENTER, escala=0.5)
        elif t.get("serieRef"):
            # as áreas da página já trazem o sentido escolhido ("inverter o sentido"); sem elas, corte onde o terreno está acima
            ar = t.get("areasRef")
            c, a = (float(ar["corte"]), float(ar["aterro"])) if ar else areas(t["serieAtual"], t["serieRef"], 0, esq + dr)
            D.texto(idioma.t("Corte {corte} m² · Aterro {aterro} m²", corte=f"{c:.2f}", aterro=f"{a:.2f}"), (X(0), Y(ztopo) + h * 0.6), "PERFIL_AREAS",
                    AL.MIDDLE_CENTER, escala=0.8)

        # mini guitarra
        y0 = base_y - h * 1.5
        nomes = [idioma.t("Terreno")] + ([idioma.t("Projeto") if t.get("projeto") else idioma.t("Referência")] if tem_ref else []) + [idioma.t("Distância")]
        for k in range(filas + 1):
            D.linha((X(-esq) - larg_cab, y0 - k * alt_fila), (X(dr), y0 - k * alt_fila), "PERFIL_GUITARRA")
        for k, nm in enumerate(nomes):
            D.texto(nm, (X(-esq) - larg_cab + h * 0.5, y0 - (k + 0.5) * alt_fila), "PERFIL_GUITARRA", AL.MIDDLE_LEFT, escala=0.7)
        passo = passo_bonito((esq + dr) / 8)
        offs = sorted({-esq, dr, 0.0, *[k * passo for k in range(-int(esq // passo), int(dr // passo) + 1)]})
        if proj:   # cotas do projeto nos pontos da secção (bordos, valetas, crista...), sem repetir posições
            vistos = []
            for o, z, _ in proj.get("pontos") or []:
                o = float(o)
                if any(abs(o - v) < h * 0.9 for v in vistos):
                    continue
                vistos.append(o)
                D.texto(f"{float(z):.2f}", (X(o), y0 - 1.5 * alt_fila), "PERFIL_GUITARRA", AL.MIDDLE_CENTER, rot=90, escala=0.55)
        for off in offs:
            d = off + esq
            for k, serie in enumerate([t["serieAtual"]] + ([t.get("serieRef")] if tem_ref and not proj else [])):
                v = cota_em(serie, d) if serie else None
                if v is not None:
                    D.texto(f"{v:.2f}", (X(off), y0 - (k + 0.5) * alt_fila), "PERFIL_GUITARRA", AL.MIDDLE_CENTER, rot=90, escala=0.65)
            D.texto(f"{off:g}", (X(off), y0 - (filas - 0.5) * alt_fila), "PERFIL_GUITARRA", AL.MIDDLE_CENTER, rot=90, escala=0.65)
            zt = cota_em(t["serieAtual"], d)
            if zt is not None:
                D.linha((X(off), Y(zt)), (X(off), base_y), "PERFIL_ESTACAS")
    return len(lista)


# ---------------------------------------------------------------- planta do eixo
def _planta_eixo(D: Desenho, P: dict, esp: float) -> None:
    h = D.h
    linha = [(float(x), float(y)) for x, y in P["linha"]]
    pk0 = float(P.get("pk0") or 0)
    E = P.get("estrada") or None
    if E and E.get("elementos"):
        _elementos_planta(D, E, pk0)
    else:
        D.poli(linha, "EIXO")
    # marcas da quilometragem, nos PK redondos
    acc, marcas = 0.0, []
    for (x0, y0), (x1, y1) in zip(linha, linha[1:]):
        L = math.hypot(x1 - x0, y1 - y0)
        if L == 0:
            continue
        ux, uy = (x1 - x0) / L, (y1 - y0) / L
        k = math.ceil((pk0 + acc) / esp - 1e-9)
        while k * esp - pk0 <= acc + L + 1e-9:
            t = k * esp - pk0 - acc
            marcas.append((k * esp - pk0, x0 + ux * t, y0 + uy * t, ux, uy))
            k += 1
        acc += L
    if not marcas or abs(marcas[-1][0] - acc) > 0.01:
        (x0, y0), (x1, y1) = linha[-2], linha[-1]
        L = math.hypot(x1 - x0, y1 - y0) or 1
        marcas.append((acc, x1, y1, (x1 - x0) / L, (y1 - y0) / L))
    for d, x, y, ux, uy in marcas:
        nx, ny = -uy, ux                                   # perpendicular à esquerda
        D.linha((x - nx * h, y - ny * h), (x + nx * h, y + ny * h), "EIXO")
        ang = math.degrees(math.atan2(ny, nx))
        D.texto(pk(pk0 + d), (x + nx * h * 1.6, y + ny * h * 1.6), "EIXO_PK", AL.MIDDLE_LEFT, rot=ang, escala=0.8)
    for t in P.get("transversais", []):
        (a, b) = t["linha"]
        D.linha(tuple(a), tuple(b), "TRANSVERSAIS")
        ang = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
        D.texto(pk(float(t["pk"])), tuple(a), "TRANSVERSAIS_PK", AL.BOTTOM_LEFT, rot=ang, escala=0.6)


def _elementos_planta(D: Desenho, E: dict, pk0: float) -> None:
    """Retas como linhas, arcos como arcos verdadeiros, clotoides como polilinhas densas;
    PI com a poligonal de tangentes e os pontos notáveis (TS, SC, CS, ST...)."""
    h = D.h
    for e in E["elementos"]:
        pts = [tuple(p) for p in e.get("pontos", [])]
        if e["tipo"] == "reta" and len(pts) >= 2:
            D.linha(pts[0], pts[-1], "EIXO")
        elif e["tipo"] == "arco":
            a0, a1 = float(e["a0"]), float(e["a1"])
            if e["s"] < 0:                                 # arcos do DXF vão sempre no sentido anti-horário
                a0, a1 = a1, a0
            D.msp.add_arc(tuple(e["centro"]), float(e["R"]), a0, a1, dxfattribs={"layer": "EIXO"})
        else:
            D.poli(pts, "EIXO")
    for l in E.get("linhas") or []:                      # bordos, valetas, cristas e pés de talude (3D)
        cam = D.camada("ESTRADA_" + re.sub(r"[^\w-]+", "_", l["codigo"]).upper(), 3 if "PE" in l["codigo"] or "CRISTA" in l["codigo"] else 7)
        D.msp.add_polyline3d([tuple(map(float, q)) for q in l["pts"]], dxfattribs={"layer": cam})
    for f in E.get("faces") or []:                       # superfície de projeto
        a, b, c = (tuple(map(float, q)) for q in f)
        D.msp.add_3dface([a, b, c, c], dxfattribs={"layer": "ESTRADA_SUPERFICIE"})
    pis = E.get("pis") or []
    D.poli([tuple(p[:2]) for p in pis], "EIXO_PI", tipo="DASHED")
    for k, p in enumerate(pis):
        D.msp.add_circle(tuple(p[:2]), h * 0.6, dxfattribs={"layer": "EIXO_PI"})
        c = next((c for c in E.get("curvas", []) if c["pi"] == k), None)
        txt = f"PI{k}" + (f"  R={float(c['R']):g}" + (f"  A={float(c['A']):g}" if c.get("A") else "") +
                          f"  Δ={abs(float(c['delta'])):.4f}°  T={float(c['T']):.2f}" if c else "")
        D.texto(txt, (p[0] + h, p[1] + h), "EIXO_PI", AL.BOTTOM_LEFT, escala=0.8)
    for n in E.get("notaveis", []):
        if n["nome"] in ("Início", "Fim"):
            continue
        D.msp.add_circle((float(n["x"]), float(n["y"])), h * 0.35, dxfattribs={"layer": "EIXO_NOTAVEIS"})
        D.texto(f"{n['nome']} {pk(pk0 + float(n['d']))}", (float(n["x"]) + h * 0.6, float(n["y"]) - h * 0.6),
                "EIXO_NOTAVEIS", AL.TOP_LEFT, escala=0.7)


# ---------------------------------------------------------------- entrada
def exportar(P: dict, pasta: Path, base: str, config: dict) -> dict:
    escala = float(config.get("escala", 500))
    h = float(config.get("altura_texto_mm", 1.5)) * escala / 1000
    ex = float(P.get("exagero") or 10)
    ex_t = float(P.get("exagero_transversais") or 1)
    esp = float(P.get("estacas") or 20)
    if esp <= 0:
        esp = 20.0
    nome = nome_seguro(P.get("nome"))
    pasta.mkdir(parents=True, exist_ok=True)

    D = Desenho(h)
    fundo = _longitudinal(D, P, ex, esp)
    n_t = _transversais(D, P.get("transversais") or [], ex_t, fundo - h * 6)
    arq_perfil = pasta / f"{base}_perfil_{nome}.dxf"
    D.doc.saveas(arq_perfil)

    E = Desenho(h)
    _planta_eixo(E, P, esp)
    arq_eixo = pasta / f"{base}_eixo_{nome}.dxf"
    E.doc.saveas(arq_eixo)
    return {"arquivos": [arq_perfil.name, arq_eixo.name], "transversais": n_t, "pasta": str(pasta)}
