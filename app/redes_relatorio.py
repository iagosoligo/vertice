"""redes_relatorio.py — Relatório HTML do ajustamento de uma rede (separador Redes), pronto a imprimir em A4.

Secções: opções (unidade, fator de escala, refração, instrumento), pontos de partida (fixos, ponderados, congelados),
resumo do ajuste (σ₀, graus de liberdade, teste χ²), esquema da rede (SVG com as elipses exageradas), coordenadas e
cotas ajustadas com as precisões, orientações das estações, observações com os resíduos (suspeitas a vermelho,
desligadas a cinzento) e avisos. Usa o mesmo estilo do relatório do GNSS.
"""
import math
from html import escape

import idioma
import redes_ajuste
from gnss_relatorio import CSS
from idioma import t


def nt(frase):
    return frase                      # só marca a frase para o extrator; traduz-se ao mostrar

ESTADOS = {"fixo": nt("Fixo"), "ponderado": nt("Ponderado"), "livre": nt("Livre")}
TIPOS = {"direcao": nt("Direção"), "distancia": nt("Distância"), "desnivel": nt("Desnível"), "coordenada": nt("Coordenada")}
SEG = {"grados": (1e4, "cc"), "graus": (3600, "″"), "gms": (3600, "″")}


def _e(t):
    return escape("" if t is None else str(t))


def _n(v, casas=3):
    if v is None or (isinstance(v, float) and not math.isfinite(v)):
        return "—"
    return f"{float(v):,.{casas}f}".replace(",", " ").replace(".", idioma.decimal())


def _mm(v):
    return "—" if v is None else _n(v * 1000, 1)


def _ang(r, unidade, casas=4):
    return "—" if r is None else _n(redes_ajuste.de_rad(r, unidade), casas)


def _seg(r, unidade):
    """Ângulo pequeno em segundos da unidade (cc para grados, ″ para graus)."""
    if r is None:
        return "—"
    f, _ = SEG[unidade]
    return _n(redes_ajuste.de_rad(r, "grados" if unidade == "grados" else "graus") * f, 1)


def _linhas(pares):
    return "".join(f"<tr><th>{_e(a)}</th><td>{b}</td></tr>" for a, b in pares)


def _esquema(rede, aj, destaque=None):
    """Esquema da rede em SVG; `destaque`: nome de um ponto marcado com um círculo vermelho (monografias)."""
    plan = aj["planimetria"]
    pts = {p["nome"]: p for p in plan["pontos"]}
    if not pts:
        return ""
    es = [p["e"] for p in pts.values()]
    ns = [p["n"] for p in pts.values()]
    e0, e1, n0, n1 = min(es), max(es), min(ns), max(ns)
    ext = max(e1 - e0, n1 - n0, 1.0)
    larg, alt = 640.0, 640.0 * max(n1 - n0, ext * 0.25) / ext
    m = 30
    k = (larg - 2 * m) / ext

    def xy(p):
        return m + (p["e"] - e0) * k, m + (n1 - p["n"]) * k
    est_ponto = {e["id"]: str(e["ponto"]) for e in rede.get("estacoes") or []}
    partes = []
    vistos = set()
    for o in plan["observacoes"]:
        if o["tipo"] not in ("direcao", "distancia") or o["estacao"] is None:
            continue
        a, b = pts.get(est_ponto.get(o["estacao"])), pts.get(o["ponto"])
        chave = (o["estacao"], o["ponto"])
        if not a or not b or chave in vistos and not o["suspeita"]:
            continue
        vistos.add(chave)
        (x1, y1), (x2, y2) = xy(a), xy(b)
        cor = "#b00020" if o["suspeita"] else ("#bbb" if not o["ligada"] else "#7a8ba0")
        tracado = " stroke-dasharray='4 3'" if o.get("grosseira") or not o["ligada"] else ""
        partes.append(f"<line x1='{x1:.1f}' y1='{y1:.1f}' x2='{x2:.1f}' y2='{y2:.1f}' stroke='{cor}' stroke-width='0.8'{tracado}/>")
    maior = max((p["elipse"]["a"] for p in pts.values() if p.get("elipse")), default=0)
    escala = 0.03 * ext / maior if maior > 0 else 0
    for p in pts.values():
        x, y = xy(p)
        el = p.get("elipse")
        if el and escala:
            rot = -math.degrees(math.pi / 2 - el["az"])
            partes.append(f"<ellipse cx='{x:.1f}' cy='{y:.1f}' rx='{el['a'] * escala * k:.1f}' ry='{el['b'] * escala * k:.1f}' "
                          f"transform='rotate({rot:.1f} {x:.1f} {y:.1f})' fill='none' stroke='#1565c0' stroke-width='0.8'/>")
        if p["estado"] == "fixo":
            partes.append(f"<polygon points='{x:.1f},{y - 5:.1f} {x - 4.5:.1f},{y + 3.5:.1f} {x + 4.5:.1f},{y + 3.5:.1f}' fill='#111'/>")
        else:
            cor = "#e08a00" if p["estado"] == "ponderado" else ("#fff" if p.get("verificado") else "#ddd")
            partes.append(f"<circle cx='{x:.1f}' cy='{y:.1f}' r='3' fill='{cor}' stroke='#111' stroke-width='0.8'/>")
        partes.append(f"<text x='{x + 5:.1f}' y='{y - 4:.1f}' font-size='9'>{_e(p['nome'])}</text>")
        if destaque is not None and p["nome"] == destaque:
            partes.append(f"<circle class='destaque' cx='{x:.1f}' cy='{y:.1f}' r='9' fill='none' stroke='#d00000' stroke-width='2.5'/>")
    nota = t("Elipses a 95% exageradas {n} vezes.", n=f"{escala:,.0f}".replace(",", " ")) if escala else ""
    return (f"<svg viewBox='0 0 {larg:.0f} {alt + 2 * m:.0f}' width='100%' xmlns='http://www.w3.org/2000/svg'>"
            + "".join(partes) + "</svg>"
            + "<div class='cit'>" + t("▲ fixo · ● ponderado (laranja), novo (branco), sem verificação (cinzento) · "
                                      "linhas a vermelho: leituras suspeitas; tracejado: fora do ajuste.") + f" {nota}</div>")


def _qualidade(nome, parte):
    if not parte:
        return [(nome, t("não ajustada"))]
    c = parte.get("chi2")
    teste = t("sem redundância") if not c else (
        (t("passa") if c['passa'] else "<span class=mal>" + t("não passa") + "</span>") + " "
        + t("(vᵀPv = {valor}; aceita-se entre {inf} e {sup})", valor=_n(c['valor'], 2), inf=_n(c['inf'], 2), sup=_n(c['sup'], 2)))
    return [(f"{nome}: σ₀", _n(parte.get("sigma0"), 3)), (t("{parte}: graus de liberdade", parte=nome), parte.get("gl")),
            (t("{parte}: teste χ² a 95%", parte=nome), teste)]


def _observacoes(rede, aj, unidade):
    _, u_seg = SEG[unidade]
    linhas = []
    for parte in (aj["planimetria"], aj.get("altimetria")):
        if not parte:
            continue
        for o in parte["observacoes"]:
            classe = " class='suspeita'" if o["suspeita"] else (" class='desligada'" if not o["ligada"] else "")
            tipo = t(TIPOS[o["tipo"]]) if o["tipo"] in TIPOS else o["tipo"]
            if o["tipo"] == "coordenada":
                tipo += f" {(o.get('eixo') or '').upper()}"
            if o["tipo"] == "direcao":
                med, sig, res = _ang(o["medido"], unidade), _seg(o["sigma"], unidade), _seg(o["residuo"], unidade)
                res += f" {u_seg}"
            else:
                med, sig, res = _n(o["medido"], 4), _mm(o["sigma"]), _mm(o["residuo"]) + " mm"
            extra = " " + t("(fora do ajuste: confira o nome)") if o.get("grosseira") else ("" if o["ligada"] else " " + t("(desligada)"))
            linhas.append(f"<tr{classe}><td>{_e(o['estacao'] or '—')}</td><td>{_e(o['ponto'])}</td><td>{_e(tipo)}{extra}</td>"
                          f"<td class='n'>{med}</td><td class='n'>{sig}</td><td class='n'>{res}</td>"
                          f"<td class='n'>{_n(o['w'], 2)}</td><td class='n'>{_n(o['r'], 2)}</td></tr>")
    return ("<table><tr><th>" + t("Estação") + "</th><th>" + t("Ponto") + "</th><th>" + t("Observação") + "</th><th>"
            + t("Medido") + "</th><th>σ</th><th>" + t("Resíduo") + "</th><th>w</th><th>r</th></tr>" + "".join(linhas) + "</table>"
            "<div class='cit'>" + t("Direções e medidos angulares na unidade da rede; σ e resíduos das direções em {unidade}, das "
                                    "distâncias, desníveis e coordenadas em mm. w: resíduo normalizado ({w} > 3 → suspeita); "
                                    "r: redundância.", unidade=u_seg, w="|w|") + "</div>")   # "|w|" vai como valor: um "|" na frase seria o contexto


def html(rede, projeto):
    aj = rede["ajuste"]
    op = aj["opcoes"]
    unidade = op["unidade"]
    instr = redes_ajuste._instr(rede.get("instrumento"))
    f = op["fator"]
    p = ["<h1>" + t("Ajustamento da rede — {nome}", nome=_e(rede.get('nome'))) + "</h1>",
         "<div class='sub'>" + t("Projeto {projeto} · EPSG {epsg} · ajustada em {data} · Vértice (MMQ)", projeto=_e(projeto.get('nome')),
                                 epsg=_e(projeto.get('epsg') or '—'), data=_e(aj.get('data', '').replace('T', ' '))) + "</div>"]
    nomes_u = {"grados": t("grados"), "graus": t("graus decimais"), "gms": t("graus (ddd.mmss)")}
    p.append("<h2>" + t("Opções") + "</h2><table>" + _linhas([
        (t("Unidade angular"), nomes_u[unidade]),
        (t("Fator de escala das distâncias"), t("{total} (projeção {projecao} × altitude {altitude})", total=_n(f['total'], 8),
                                                projecao=_n(f['projecao'], 8), altitude=_n(f['altitude'], 8))),
        (t("Coeficiente de refração k"), _n(op["k"], 2)),
        (t("Instrumento (por omissão)"), t("σ Hz {hz}″ · σ z {z}″ · σ D {d_mm} mm + {d_ppm} ppm · centragem {centragem} mm · "
                                          "alturas {alturas} mm", hz=_n(instr['sigma_hz'], 1), z=_n(instr['sigma_z'], 1),
                                          d_mm=_n(instr['sigma_d_mm'], 1), d_ppm=_n(instr['sigma_d_ppm'], 1),
                                          centragem=_n(instr['centragem_mm'], 1), alturas=_n(instr['alturas_mm'], 1))),
        (t("Estações / leituras"), f"{len(rede.get('estacoes') or [])} / "
                                f"{sum(len(e.get('leituras') or []) for e in rede.get('estacoes') or [])}")]) + "</table>")
    partida = [q for q in rede.get("pontos") or [] if q.get("estado") in ("fixo", "ponderado")]
    p.append("<h2>" + t("Pontos de partida") + "</h2><table><tr><th>" + t("Ponto") + "</th><th>" + t("Estado") + "</th><th>E</th><th>N</th><th>"
             + t("Cota") + "</th><th>" + t("σE / σN / σcota (mm)") + "</th><th>" + t("Origem") + "</th></tr>" + "".join(
                 f"<tr><td>{_e(q['nome'])}</td><td>{t(ESTADOS[q['estado']])}{' ' + t('(congelado)') if q.get('congelado') else ''}</td>"
                 f"<td class='n'>{_n(q.get('e'))}</td><td class='n'>{_n(q.get('n'))}</td><td class='n'>{_n(q.get('h'))}</td>"
                 f"<td class='n'>{'—' if q['estado'] == 'fixo' else ' / '.join(_mm(q.get(k)) for k in ('se', 'sn', 'sh'))}</td>"
                 f"<td>{_e(q.get('origem'))}</td></tr>" for q in partida) + "</table>")
    p.append("<h2>" + t("Resumo do ajuste") + "</h2><table>" + _linhas(
        _qualidade(t("Planimetria"), aj["planimetria"]) + _qualidade(t("Altimetria"), aj.get("altimetria"))
        + [(t("Iterações (planimetria)"), aj["planimetria"].get("iteracoes"))]) + "</table>")
    if aj.get("avisos"):
        p.append("<h2>" + t("Avisos") + "</h2><ul>" + "".join(f"<li class='aviso'>{_e(a)}</li>" for a in aj["avisos"]) + "</ul>")
    p.append("<h2>" + t("Esquema da rede") + "</h2>" + _esquema(rede, aj))
    alt = {q["nome"]: q for q in (aj.get("altimetria") or {}).get("pontos") or []}
    linhas = []
    for q in aj["planimetria"]["pontos"]:
        el = q.get("elipse") or {}
        a = alt.get(q["nome"], {})
        linhas.append(f"<tr><td>{_e(q['nome'])}</td><td>{t(ESTADOS[q['estado']]) if q['estado'] in ESTADOS else q['estado']}</td>"
                      f"<td class='n'>{_n(q['e'])}</td><td class='n'>{_n(q['n'])}</td><td class='n'>{_mm(q['se'])}</td>"
                      f"<td class='n'>{_mm(q['sn'])}</td><td class='n'>{_mm(el.get('a'))} / {_mm(el.get('b'))}</td>"
                      f"<td class='n'>{_ang(el.get('az'), unidade, 2)}</td><td class='n'>{_n(a.get('h'))}</td>"
                      f"<td class='n'>{_mm(a.get('sh'))}</td><td>{'' if q.get('verificado') else t('sem verificação')}</td></tr>")
    p.append("<h2>" + t("Coordenadas ajustadas") + "</h2><table><tr><th>" + t("Ponto") + "</th><th>" + t("Estado")
             + "</th><th>E</th><th>N</th><th>σE (mm)</th><th>σN (mm)</th><th>" + t("Elipse 95% a / b (mm)") + "</th><th>"
             + t("Az. elipse") + "</th><th>" + t("Cota") + "</th><th>" + t("σcota (mm)") + "</th><th></th></tr>"
             + "".join(linhas) + "</table>")
    p.append("<h2>" + t("Orientações das estações") + "</h2><table><tr><th>" + t("Estação") + "</th><th>" + t("Orientação")
             + "</th><th>σ</th></tr>" + "".join(
        f"<tr><td>{_e(o['estacao'])}</td><td class='n'>{_ang(o['valor'], unidade)}</td>"
        f"<td class='n'>{_seg(o['sigma'], unidade)} {SEG[unidade][1]}</td></tr>" for o in aj["planimetria"]["orientacoes"])
        + "</table>")
    p.append("<h2>" + t("Observações") + "</h2>" + _observacoes(rede, aj, unidade))
    css = CSS + "tr.suspeita td{color:#b00020;font-weight:600} tr.desligada td{color:#999}"
    return (f"<!DOCTYPE html><html lang='{idioma.lang_html()}'><head><meta charset='utf-8'><title>{t('Rede {nome}', nome=_e(rede.get('nome')))}</title>"
            f"<style>{css}</style></head><body>" + "".join(p) + "</body></html>")
