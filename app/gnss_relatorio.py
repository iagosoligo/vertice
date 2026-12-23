"""gnss_relatorio.py — Relatório HTML do processamento da base (separador GNSS, fases 2a e 2b), pronto a imprimir em A4.

Secções: sessão e equipamento, estações de referência, opções, vetores, ajuste, coordenada final, antes × depois,
avisos e, quando se usou, a citação do VEMOS. Com o PPP (fase 2b): opções e produtos, referencial e época (ITRF2020 →
SIRGAS2000 ou ETRF2000, com os parâmetros), coordenada final, antes × depois e, havendo as duas, triangulação − PPP.
Fase 3: os pontos do rover calculados contra a base (solução, vetor, ocupação, E/N/h e σ).
Fase 4: html_rtk, a translação de um levantamento RTK (base do RTK, base corrigida, Δ, pontos antes e depois).
"""
import math
from html import escape

import gnss_coord
import gnss_vemos
import idioma
from idioma import t

NAVSYS = {1: "GPS", 2: "SBAS", 4: "GLONASS", 8: "Galileo", 16: "QZSS", 32: "BeiDou"}


def _num(v, casas=3):
    if v is None or (isinstance(v, float) and not math.isfinite(v)):
        return "—"
    return f"{float(v):,.{casas}f}".replace(",", " ").replace(".", idioma.decimal())


def _mm(v):
    return "—" if v is None else _num(v * 1000, 1)


def _e(t):
    return escape("" if t is None else str(t))


def _linhas(pares):
    return "".join(f"<tr><th>{_e(a)}</th><td>{b}</td></tr>" for a, b in pares)


def _sistemas(navsys):
    return " + ".join(n for b, n in NAVSYS.items() if navsys & b)


def _ionosfera(v):
    return {"brdc": t("Klobuchar (transmitida)"), "est-stec": t("estimada (STEC)"),
            "dual-freq": t("livre da ionosfera (L1/L2)")}.get(v, v or "—")


def _troposfera(v):
    return {"saas": t("Saastamoinen"), "est-ztd": t("atraso zenital estimado"),
            "est-ztdgrad": t("atraso zenital e gradientes estimados")}.get(v, v or "—")


def _janela(x):
    j = x.get("janela")
    cortes = (x.get("opcoes_sessao") or {}).get("cortes") or []
    out = []
    if j:
        out.append((t("Janela de cálculo (tempo GPS)"), f"{_e(j['inicio'].replace('T', ' '))} — {_e(j['fim'].replace('T', ' '))} "
                    + t("({min} min)", min=_num(j["duracao_s"] / 60, 0))))
    if cortes:
        hm = lambda v: v[11:19] if v else "…"  # noqa: E731
        out.append((t("Cortes de satélites"), ", ".join(
            _e(c["sat"]) + ("" if not (c.get("inicio") or c.get("fim")) else f" {hm(c.get('inicio'))}–{hm(c.get('fim'))}")
            for c in cortes)))
    return out


def _verificacao(v):
    if not v:
        return []
    estado = ("<span class='mal'>" + t("a antena mexeu-se") + "</span>") if v.get("movimento") else t("a antena esteve parada")
    linhas = [(t("Posição simples (SPP, só GPS)"), t("{n} épocas de {s} em {s} s", n=_e(v.get("n")), s=_num(v.get("intervalo_s"), 0))),
              (t("Resultado"), estado),
              (t("Dispersão horizontal típica (2 min)"), f"{_num(v.get('dispersao_h_m'), 2)} m"),
              (t("Satélites GPS (mínimo · médio)"), f"{_e(v.get('ns_min'))} · {_num(v.get('ns_medio'), 1)}"),
              (t("Falhas nos dados"), _e(len(v.get("lacunas") or [])))]
    p = ["<h2>" + t("Verificação dos dados") + "</h2><table>" + _linhas(linhas) + "</table>"]
    if v.get("avisos"):
        p.append("<ul>" + "".join(f"<li class='aviso'>{_e(x)}</li>" for x in v["avisos"]) + "</ul>")
    return p


CSS = """
body{font:10pt/1.35 "Segoe UI",Arial,sans-serif;color:#111;margin:18mm 16mm}
h1{font-size:16pt;margin:0 0 2mm} h2{font-size:11.5pt;margin:6mm 0 2mm;border-bottom:1px solid #888}
.sub{color:#555;margin-bottom:5mm} table{border-collapse:collapse;width:100%;margin-bottom:2mm}
th,td{border:1px solid #bbb;padding:1.2mm 2mm;text-align:left;vertical-align:top} th{background:#f0f0f0;font-weight:600}
td.n{text-align:right;font-variant-numeric:tabular-nums} .aviso{color:#a05a00} .mal{color:#b00020;font-weight:600}
.cit{font-size:8.5pt;color:#444} @page{size:A4;margin:0} @media print{body{margin:14mm 12mm}}
"""


def _solucao(r):
    if r.get("solucao") == "dgps":
        return "<span class='mal'>" + t("DGPS (código)") + "</span>"
    return t("fixa") if r.get("q") == 1 else "<span class='aviso'>" + t("flutuante") + "</span>"


def _fixa(sessao):
    """A coordenada conhecida da base e a conferência contra a triangulação, o PPP ou o cabeçalho."""
    import gnss_rover
    f, d = sessao.get("fixa"), gnss_rover.conferir_fixa(sessao)
    if not f:
        return []
    contra = {"triangulacao": t("triangulação"), "ppp": t("PPP do Vértice"), "cabecalho": t("posição aproximada do RINEX")}
    g = f.get("geoide")
    linhas = [(t("E / N (EPSG {epsg})", epsg=f["epsg"]), f"{_num(f['e'])} / {_num(f['n'])}"), (t("h elipsoidal"), f"{_num(f['h'])} m")]
    if g:
        linhas.append((t("Altitude escrita"), f"{_num(f['z'])} m · " + t("ondulação {n} m · {modelo}", n=_num(g["n"]), modelo=_e(g["modelo"]))))
    if f.get("nota"):
        linhas.append((t("Origem"), _e(f["nota"])))
    if d:
        linhas.append((t("Conhecida − {fonte}", fonte=contra[d["contra"]]), f"ΔE {_num(d['e'])} · ΔN {_num(d['n'])} · Δh {_num(d['h'])} m"))
    return ["<h2>" + t("Coordenada conhecida da base (escrita à mão, sem σ)") + "</h2><table>" + _linhas(linhas) + "</table>"]


def _rovers(rovers, base):
    """Secção dos pontos do rover calculados contra esta base (fase 3)."""
    import gnss_rover
    cb = gnss_rover.coordenada_base(base)
    nomes = {"triangulacao": t("triangulação"), "ppp": t("PPP do Vértice"), "ibge": t("IBGE-PPP (escrito à mão)"), "rede": t("rede de bases"),
             "fixa": t("coordenada conhecida (fixa)")}
    p = ["<h2>" + t("Pontos levantados com o rover") + "</h2>"]
    if cb:
        p.append("<p>" + t("Coordenada da base usada: {fonte} · E {e} · N {n} · h {h} m (EPSG {epsg}). Cada ponto = base + "
                           "vetor do RTKLIB (base fixa).", fonte=_e(nomes.get(cb["fonte"], cb["fonte"])), e=_num(cb["e"]),
                           n=_num(cb["n"]), h=_num(cb["h"]), epsg=_e(cb["epsg"])) + "</p>")
    linhas = []
    avisos = []
    for s, ponto in rovers:
        r = s.get("rover") or {}
        if not r:
            linhas.append(f"<tr><th>{_e(s.get('nome'))}</th><td colspan='8'>{_e(s.get('rover_erro') or t('por processar'))}</td></tr>")
            continue
        j = r.get("janela") or {}
        sg = (ponto or {}).get("sigma_enu") or [None] * 3
        linhas.append(f"<tr><th>{_e(s.get('nome'))}</th><td>{_solucao(r)}</td><td class='n'>{'—' if r.get('solucao') == 'dgps' else _num(r.get('ratio'), 1)}</td>"
                      f"<td class='n'>{_num(r.get('comprimento_m'), 1)}</td><td class='n'>{_num((j.get('duracao_s') or 0) / 60, 1)}</td>"
                      + (f"<td class='n'>{_num(ponto['e'])}<br>{_num(ponto['n'])}</td><td class='n'>{_num(ponto['h'])}</td><td class='n'>{_num(ponto['altitude']['H']) if ponto.get('altitude') else '—'}</td>"
                         if ponto else "<td>—</td><td>—</td><td>—</td>")
                      + f"<td class='n'>{_mm(sg[0])} / {_mm(sg[1])} / {_mm(sg[2])}</td></tr>")
        avisos += [f"{s.get('nome')}: {a}" for a in r.get("avisos", []) if "ANTEX" not in a]
    p.append(f"<table><tr><th>{t('Ponto')}</th><th>{t('Solução')}</th><th>{t('Ratio')}</th><th>{t('Vetor (m)')}</th>"
             f"<th>{t('Ocupação (min)')}</th><th>E / N (m)</th><th>h (m)</th><th>{t('Altitude (m)')}</th><th>{t('σ E / N / h (mm)')}</th></tr>"
             + "".join(linhas) + "</table>")
    if avisos:
        p.append("<ul>" + "".join(f"<li class='aviso'>{_e(x)}</li>" for x in avisos) + "</ul>")
    return p


def html(sessao, nome_projeto, rovers=None):
    b, q = sessao.get("base"), sessao.get("ppp")
    c = sessao.get("cabecalho") or {}
    x = b or q or {}
    p = []
    p.append("<h1>" + t("Processamento da base — {nome}", nome=_e(sessao.get('nome'))) + "</h1>")
    p.append("<div class='sub'>" + t("Projeto {projeto} · processado em {data} · Vértice (RTKLIB-EX 2.5.1)",
                                     projeto=_e(nome_projeto), data=_e(x.get('processada', '').replace('T', ' '))) + "</div>")

    p.append("<h2>" + t("Sessão e equipamento") + "</h2><table>" + _linhas([
        (t("Ficheiro"), _e(sessao.get("ficheiro"))), (t("Marcador"), _e(c.get("marcador"))), (t("Recetor"), _e(c.get("recetor"))),
        (t("Antena"), _e(x.get("antena") or c.get("antena"))),
        ((t("Altura da antena"), f"{_num(x.get('altura_antena'))} m · " + t("{explicacao}; vertical usada no cálculo: {h} m",
                                                                            explicacao=_e(x["altura_explicacao"]), h=_num(x.get("altura_vertical"))))
         if x.get("altura_explicacao") else (t("Altura da antena (vertical ao ARP)"), f"{_num(x.get('altura_antena'))} m")),
        (t("Início / fim (tempo GPS)"), f"{_e((c.get('inicio') or '').replace('T', ' '))} — {_e((c.get('fim') or '').replace('T', ' '))}"),
        (t("Intervalo · épocas"), f"{_num(c.get('intervalo'), 0)} s · {_e(c.get('n_epocas'))}"),
        (t("Sistemas no RINEX"), _e(" ".join(c.get("sistemas") or []))),
    ]) + "</table>")
    p += _verificacao(sessao.get("verificacao"))
    p += _fixa(sessao)
    if b:
        if q:
            p.append("<h2 style='border:0;font-size:13pt;margin-top:8mm'>" + t("Triangulação com as estações") + "</h2>")
        p += _triangulacao(b)
    if q:
        p += _ppp(q, com_titulo=bool(b))
    if b and q and q.get("comparacao"):
        d = q["comparacao"]
        p.append("<h2>" + t("Triangulação − PPP (EPSG {epsg})", epsg=q['epsg']) + "</h2><table><tr><th>ΔE (m)</th><th>ΔN (m)</th><th>Δh (m)</th>"
                 f"<th>{t('Δ horizontal (m)')}</th></tr><tr><td class='n'>{_num(d['e'])}</td><td class='n'>{_num(d['n'])}</td>"
                 f"<td class='n'>{_num(d['h'])}</td><td class='n'><b>{_num(d['horizontal'])}</b></td></tr></table>")
    ib = sessao.get("ibge")
    if ib:
        linhas = []
        for nome, r in ((t("Triangulação"), b), (t("PPP"), q)):
            if r:
                de, dn, dh = r["e"] - ib["e"], r["n"] - ib["n"], r["h"] - ib["h"]
                linhas.append(f"<tr><th>{_e(nome)} − IBGE-PPP</th><td class='n'>{_num(de)}</td><td class='n'>{_num(dn)}</td>"
                              f"<td class='n'>{_num(dh)}</td><td class='n'><b>{_num(math.hypot(de, dn))}</b></td></tr>")
        p.append("<h2>" + t("Comparação com o IBGE-PPP") + "</h2><p>" + t("IBGE-PPP (escrito à mão): E {e} · N {n} · h {h} m",
                 e=_num(ib["e"]), n=_num(ib["n"]), h=_num(ib["h"])) + "</p><table><tr><th></th><th>ΔE (m)</th><th>ΔN (m)</th>"
                 f"<th>Δh (m)</th><th>{t('Δ horizontal (m)')}</th></tr>" + "".join(linhas) + "</table>")
    if rovers:
        p += _rovers(rovers, sessao)
    return (f"<!DOCTYPE html><html lang='{idioma.lang_html()}'><head><meta charset='utf-8'><title>{t('Base {nome}', nome=_e(sessao.get('nome')))}</title>"
            f"<style>{CSS}</style></head><body>{''.join(p)}</body></html>")



def html_rtk(lev, nome_projeto):
    """Relatório da translação de um levantamento RTK (fase 4): por grupo, a base do RTK, a corrigida, o Δ e os
    pontos antes e depois. lev = gnss_rtk.calcular(...)."""
    nomes = {"triangulacao": t("triangulação"), "ppp": t("PPP do Vértice"), "ibge": t("IBGE-PPP (escrito à mão)"), "rede": t("rede de bases"),
             "fixa": t("coordenada conhecida (fixa)")}
    sol = {"fixo": t("fixa"), "flutuante": t("flutuante"), "dgps": "DGPS", "autonomo": t("autónoma")}
    p = ["<h1>" + t("Translação dos pontos RTK — {nome}", nome=_e(lev.get("nome"))) + "</h1>",
         "<div class='sub'>" + t("Projeto {projeto} · importado em {data} · Vértice", projeto=_e(nome_projeto),
                                 data=_e((lev.get("importado") or "").replace("T", " "))) + "</div>",
         "<p>" + t("Cada ponto desloca-se pelo Δ da sua base: Δ = base corrigida − base usada no RTK (E, N e altura "
                   "elipsoidal). As precisões juntam as da coletora (HRMS, VRMS) e as da base corrigida.") + "</p>"]
    for i, g in enumerate(lev.get("grupos", []), 1):
        br, ben, cb, d = g.get("base_rtk") or {}, g.get("base_rtk_en") or {}, g.get("base"), g.get("delta")
        p.append("<h2>" + t("Grupo {n}: base do RTK {id}", n=i, id=_e(br.get("id") or "—")) + "</h2>")
        linhas = [(t("Base usada no RTK"), (f"E {_num(ben.get('e'))} · N {_num(ben.get('n'))} · h {_num(br.get('h'))} m"
                                             + (" · " + t("ARP {h} m", h=_num(br['h_arp'])) if br.get("h_arp") is not None else ""))
                   if br else t("o ficheiro não traz a base"))]
        if cb:
            linhas.append((t("Base corrigida"), f"{_e(cb.get('nome'))} ({_e(nomes.get(cb['fonte'], cb['fonte']))}) · "
                           f"E {_num(cb['e'])} · N {_num(cb['n'])} · h {_num(cb['h'])} m · EPSG {_e(cb.get('epsg'))}"))
        if d:
            linhas.append(("Δ", f"ΔE {_num(d['e'])} · ΔN {_num(d['n'])} · Δh {_num(d['h'])} m · "
                                + t("horizontal {v} m", v=_num(math.hypot(d['e'], d['n'])))))
        else:
            linhas.append(("Δ", t("sem translação: os pontos ficam como vieram")))
        p.append("<table>" + _linhas(linhas) + "</table>")
        p += [f"<p class='aviso'>{_e(a)}</p>" for a in g.get("avisos", [])]
        tl = []
        for q in g.get("pontos", []):
            a, b_, sg = q["antes"], q["depois"], q.get("sigma") or [None] * 3
            tl.append(f"<tr><th>{_e(q['nome'])}</th><td>{_e(sol.get(q.get('solucao'), q.get('solucao') or '—'))}</td>"
                      f"<td class='n'>{_num(a['e'])}<br>{_num(a['n'])}</td><td class='n'>{_num(a['h'])}</td>"
                      f"<td class='n'>{_num(b_['e'])}<br>{_num(b_['n'])}</td><td class='n'>{_num(b_['h'])}</td>"
                      f"<td class='n'>{_mm(sg[0])} / {_mm(sg[2])}</td></tr>")
        p.append(f"<table><tr><th>{t('Ponto')}</th><th>{t('Solução')}</th><th>{t('E / N antes (m)')}</th><th>{t('h antes (m)')}</th>"
                 f"<th>{t('E / N depois (m)')}</th><th>{t('h depois (m)')}</th><th>{t('σ planta / h (mm)')}</th></tr>"
                 + "".join(tl) + "</table>")
    return (f"<!DOCTYPE html><html lang='{idioma.lang_html()}'><head><meta charset='utf-8'><title>{t('Translação RTK')}</title>"
            f"<style>{CSS}</style></head><body>{''.join(p)}</body></html>")

def html_rede(rede, nome_projeto, sessoes):
    """Relatório do ajuste em rede das bases. rede = gnss_rede.para_pagina(...), com o último ajuste em `ultima`."""
    u, por_id = rede["ultima"], {s["id"]: s for s in sessoes}
    cm = lambda v: "—" if v is None else _num(round(v * 100, 1) + 0.0, 1)  # noqa: E731
    tres = lambda v: "".join(f"<td class='n'>{cm(x)}</td>" for x in (v or [None] * 3))  # noqa: E731
    enh = "<th>E (cm)</th><th>N (cm)</th><th>h (cm)</th>"
    em_uso = all(b.get("fixa") or ((por_id.get(b["id"]) or {}).get("rede") or {}).get("xyz") == b["xyz"]
                 and por_id[b["id"]].get("coord_rovers") == "rede" for b in u["bases"])
    c, b0 = u.get("chi2"), u["bases"][0]
    p = ["<h1>" + t("Ajuste em rede das bases GNSS") + "</h1>",
         "<div class='sub'>" + t("Projeto {projeto} · ajustado em {data} · Vértice", projeto=_e(nome_projeto),
                                 data=_e(u["processada"].replace("T", " "))) + "</div>",
         "<p>" + t("Ajuste por mínimos quadrados dos vetores das bases às estações oficiais, que ficam fixas, com os vetores entre "
                   "as bases que gravaram ao mesmo tempo. Só entram vetores independentes e com solução fixa entre bases.") + "</p>"]
    if u.get("caduca"):
        p.append("<p class='mal'>" + t("As bases mudaram desde o ajuste: ajuste a rede outra vez.") + "</p>")
    linhas = [(t("Referencial"), f"{_e(b0.get('referencial'))} · EPSG {_e(b0.get('epsg'))}"),
              (t("Coordenadas em uso no projeto"), t("sim, aceites") if em_uso else t("não: é só uma proposta")),
              ("σ₀", f"{_num(u.get('sigma0'), 2)} · " + t("{n} graus de liberdade", n=u.get("gl")))]
    if c:
        ok = c["valor"] <= c["sup"]
        linhas.append((t("Teste χ² (95 %)"), f"{_num(c['valor'], 1)} · " + t("limite {v}", v=_num(c["sup"], 1)) + " · "
                       + (t("os vetores concordam") if ok else "<span class='mal'>" + t("os vetores não concordam") + "</span>")))
    p.append("<table>" + _linhas(linhas) + "</table>")
    if any(b.get("fixa") for b in u["bases"]):
        p.append("<p>" + t("As bases com coordenada conhecida ficam fixas; no seu grupo, as estações oficiais só servem de conferência.") + "</p>")
    if c and c["valor"] > c["sup"]:
        p.append("<p class='aviso'>" + t("Pode estar errada uma das triangulações ou um dos vetores entre bases, e a rede espalha esse erro.") + "</p>")
    fracas = [b["nome"] for b in u["bases"] if b.get("fraca")]
    if fracas:
        p.append("<p class='aviso'>" + (t("Nenhuma destas triangulações passa no seu próprio teste: a rede não corrige isso. Reveja-as antes de aceitar.") if len(fracas) == len(u["bases"]) else
                 t("A triangulação destas bases não passa no seu próprio teste, por isso pesa menos na rede: {lista}", lista=_e(", ".join(fracas)))) + "</p>")
    if u.get("fora"):
        p.append("<p class='aviso'>" + t("Ficaram de fora, sem vetor fixo: {lista}", lista=_e(", ".join(u["fora"]))) + "</p>")
    p.append("<h2>" + t("Coordenadas ajustadas") + f"</h2><table><tr><th>{t('Base')}</th><th>E (m)</th><th>N (m)</th><th>h (m)</th>"
             f"<th>{t('σ E / N / h (cm)')}</th><th>{t('rede − triangulação E / N / h (cm)')}</th></tr>" + "".join(
                 f"<tr><th>{_e(b['nome'])}</th><td class='n'>{_num(b['e'])}</td><td class='n'>{_num(b['n'])}</td><td class='n'>{_num(b['h'])}</td>"
                 f"<td class='n'>{t('fixa (conhecida)') if b.get('fixa') else ' / '.join(cm(x) for x in b['sigma_enu'])}</td>"
                 f"<td class='n'>{' / '.join(cm(b['delta'][k]) for k in ('e', 'n', 'h')) if b['delta'] else '—'}</td></tr>" for b in u["bases"]) + "</table>")
    if u.get("reocupacoes"):
        p.append("<h2>" + t("Mesmo ponto em dias diferentes") + "</h2><p>" + t("Diferença entre as triangulações das duas ocupações, "
                 "antes do ajuste. No ajuste são um só ponto.") + f"</p><table><tr><th>{t('Ocupações')}</th>{enh}</tr>" + "".join(
                     f"<tr><th>{_e(' – '.join(r['nomes']))}</th>{tres(r['dif'])}</tr>" for r in u["reocupacoes"]) + "</table>")
    if u["vetores"]:
        p.append("<h2>" + t("Vetores entre bases") + f"</h2><table><tr><th rowspan='2'>{t('Vetor')}</th><th rowspan='2'>{t('Distância')}</th>"
                 f"<th rowspan='2'>{t('Tempo comum')}</th><th colspan='3'>{t('Desencontro das triangulações')}</th><th colspan='3'>{t('Resíduo')}</th></tr>"
                 f"<tr>{enh}{enh}</tr>" + "".join(
                     f"<tr><th>{_e(' – '.join(v['nomes']))}</th><td class='n'>{_num(v['dist_km'], 1)} km</td><td class='n'>{_num(v['comum_s'] / 60, 0)} min</td>"
                     + (tres(v["desencontro"]) + tres(v["residuo"]) if v["usado"] else f"<td colspan='6' class='aviso'>{_e(v.get('erro'))}</td>")
                     + "</tr>" for v in u["vetores"]) + "</table>")
    p.append("<h2>" + t("Vetores às estações oficiais") + f"</h2><table><tr><th>{t('Vetor')}</th>{enh}<th>{t('Resíduo normalizado')}</th></tr>" + "".join(
        f"<tr><th>{_e(l['estacao'])} → {_e(l['nome'])}</th>{tres(l['residuo'])}<td class='n{' mal' if (l['w'] or 0) > 3 else ''}'>{_num(l['w'], 1) if l.get('usado', True) else t('só conferência')}</td></tr>"
        for l in u["longos"]) + "</table>")
    return (f"<!DOCTYPE html><html lang='{idioma.lang_html()}'><head><meta charset='utf-8'><title>{t('Rede de bases')}</title>"
            f"<style>{CSS}</style></head><body>{''.join(p)}</body></html>")


def _antes_depois(x):
    a, d = x.get("antes"), x.get("delta")
    if not (a and d):
        return []
    origem = t("posição usada no campo") if a.get("origem") == "utilizador" else t("posição aproximada do cabeçalho do RINEX")
    return [f"<h2>{t('Antes × depois')}</h2><table><tr><th></th><th>E (m)</th><th>N (m)</th><th>h (m)</th></tr>"
            f"<tr><th>{t('Antes ({origem})', origem=_e(origem))}</th><td class='n'>{_num(a['e'])}</td><td class='n'>{_num(a['n'])}</td>"
            f"<td class='n'>{_num(a['h'])}</td></tr>"
            f"<tr><th>{t('Depois')}</th><td class='n'>{_num(x['e'])}</td><td class='n'>{_num(x['n'])}</td><td class='n'>{_num(x['h'])}</td></tr>"
            f"<tr><th>Δ</th><td class='n'>{_num(d['e'])}</td><td class='n'>{_num(d['n'])}</td><td class='n'>{_num(d['h'])}</td></tr>"
            f"</table><p><b>{t('Δ horizontal: {valor} m', valor=_num(d['horizontal']))}</b></p>"]


def _altitude(x):
    """As linhas da altitude (geoide) para a tabela da coordenada final."""
    import geoide
    a = x.get("altitude")
    if not a:
        return []
    return [(t("Altitude ({datum})", datum=_e(a["datum"])), f"<b>{_num(a['H'])} m</b>"
             + (f" · σ {_mm(a['sigma'])} mm" if a.get("sigma") is not None else "")),
            (t("Ondulação do geoide"), f"{_num(a['n'])} m · {_e(geoide.CITACAO.get(a['modelo'], a['modelo']))}")]


def _final(x, titulo):
    s = x["sigma_enu"]
    return [f"<h2>{_e(titulo)} ({_e(x['referencial'])})</h2><table>" + _linhas([
        (t("Latitude"), _e(gnss_coord.gms(x["lat"]))), (t("Longitude"), _e(gnss_coord.gms(x["lon"]))),
        (t("Altitude elipsoidal"), f"{_num(x['h'])} m"), *_altitude(x),
        ("X / Y / Z", " / ".join(_num(v) for v in x["xyz"]) + " m"),
        (f"E / N (EPSG {x['epsg']})", f"{_num(x['e'])} / {_num(x['n'])} m"),
        ("σ E / N / h", f"{_mm(s[0])} / {_mm(s[1])} / {_mm(s[2])} mm"),
    ]) + "</table>"]


def _partes(x, titulo):
    """Controlo por partes (gnss_partes), se se fez."""
    c = x.get("partes")
    if not c:
        return []
    cm = lambda v: "—" if v is None else _num(v * 100, 1)  # noqa: E731
    p = [f"<h2>{_e(titulo)}</h2><p>" + t("A mesma sessão calculada em {n} partes, com as mesmas opções: diferença de cada uma para o "
                                         "resultado da sessão inteira.", n=len(c["partes"])) + "</p><table><tr><th>"
         + t("Parte (tempo GPS)") + "</th><th>ΔE (cm)</th><th>ΔN (cm)</th><th>Δh (cm)</th></tr>"]
    for v in c["partes"]:
        val = (f"<td colspan='3' class='mal'>{_e(v['erro'])}</td>" if v.get("erro") else
               "".join(f"<td class='n'>{cm(v[k])}</td>" for k in ("e", "n", "h")))
        p.append(f"<tr><td>{_e(v['inicio'].replace('T', ' '))} — {_e(v['fim'].replace('T', ' '))}</td>{val}</tr>")
    p.append("</table>")
    if c.get("planta") is not None:
        p.append("<p><b>" + t("Entre partes: até {p} cm em planta e {h} cm em altura.", p=cm(c["planta"]), h=cm(c["altura"])) + "</b> "
                 + t("Mostra quanto o resultado depende da hora. Não apanha o que é igual em todas as partes, como uma altura de antena errada.")
                 + "</p>")
    return p


def _ppp(q, com_titulo):
    p = []
    if com_titulo:
        p.append("<h2 style='border:0;font-size:13pt;margin-top:8mm'>" + t("PPP (posicionamento por ponto preciso)") + "</h2>")
    o = q.get("opcoes") or {}
    tr = q.get("transformacao") or {}
    pr = tr.get("parametros") or {}
    trio = lambda v: " / ".join(_num(z, 3).rstrip("0").rstrip(idioma.decimal()) for z in v)  # noqa: E731
    p.append("<h2>" + t("PPP — opções e produtos") + "</h2><table>" + _linhas([
        (t("Modo"), t("PPP estático (RTKLIB), ambiguidades flutuantes — o RTKLIB não fixa ambiguidades em PPP")),
        (t("Duração da sessão"), f"{_num(q.get('duracao_h'), 1)} h"),
        (t("Constelações · frequências"), t("{sistemas} · {frequencia} (combinação livre da ionosfera)",
                                            sistemas=_e(_sistemas(int(o.get('navsys') or 0))), frequencia=_e(o.get('frequencia')))),
        (t("Máscara · intervalo"), f"{_num(o.get('elmask'), 0)}° · {_num(o.get('intervalo'), 0)} s"),
        *_janela(q),
        (t("Modelos"), t("Troposfera e gradientes estimados · marés terrestres sólidas · PCV de satélites e recetor (ANTEX igs20) · "
                         "wind-up · eclipses")),
        (t("Produtos do IGS"), "<br>".join(f"{_e(x['nome'])} ({_e(x.get('qualidade'))})" for x in q.get("produtos") or [])),
        (t("Solução"), t("{n} satélites na última época", n=_e(q.get('ns')))),
        *([(t("Convergência"), t("abaixo de 10 cm em planta a partir de {h} h", h=_num(q["convergencia_h"], 2)))]
          if q.get("convergencia_h") is not None else []),
    ]) + "</table>")
    xi = q.get("xyz_itrf2020") or []
    linhas = [(t("Coordenada do PPP"), t("ITRF2020 (IGS20), época {epoca}", epoca=f"{q['epoca']:.4f}".replace(".", idioma.decimal())) + ": "
               + " / ".join(_num(v) for v in xi) + " m"),
              (t("Transformação"), _e(tr.get("nome"))),
              (t("Parâmetros (época {epoca})", epoca=_num(pr.get("epoca"), 1)),
               f"T {trio(pr.get('T') or [])} mm · R {trio(pr.get('R') or [])} mas · D {_num(pr.get('D'), 2)} ppb<br>"
               f"Ṫ {trio(pr.get('dT') or [])} mm/a · Ṙ {trio(pr.get('dR') or [])} mas/a · Ḋ {_num(pr.get('dD'), 2)} ppb/a "
               + t("(convenção vetor-posição)"))]
    if q.get("velocidade_ponto"):
        v = q["velocidade_ponto"]
        linhas += [(t("Modelo de velocidades"), _e(q.get("vemos"))),
                   (t("Velocidade do ponto (N, E)"), t("{n} / {e} mm/ano", n=_mm(v[0]), e=_mm(v[1]))),
                   (t("Tratamento"), t("ITRF2020 levado da época da observação a 2000,4 com a velocidade do ponto e depois "
                                       "transformado para ITRF2000 (= SIRGAS2000), como no IBGE-PPP."))]
    else:
        linhas.append((t("Tratamento"), t("ITRF2020 transformado para ETRF2000 na época da observação (ETRS89).")))
    p.append("<h2>" + t("PPP — referencial e época") + "</h2><table>" + _linhas(linhas) + "</table>")
    c = q.get("correcao") or {}
    if c.get("e") is not None:
        cm = lambda v: _num(v * 100, 1)  # noqa: E731
        p.append("<h2>" + t("PPP — correção pelas estações vizinhas") + "</h2><p>"
                 + t("Diferença entre a coordenada oficial e o PPP de cada estação RBMC no mesmo dia, calculado do mesmo modo. A média, "
                     "pesada pelo inverso da distância, está somada à coordenada do ponto, só em planta.")
                 + "</p><table><tr><th>" + t("Estação") + "</th><th>" + t("Distância") + "</th><th>ΔE (cm)</th><th>ΔN (cm)</th><th>Δh (cm)</th></tr>")
        for v in c["estacoes"]:
            val = (f"<td colspan='3' class='mal'>{_e(v['erro'])}</td>" if v.get("erro") else
                   "".join(f"<td class='n'>{cm(v[k])}</td>" for k in ("e", "n", "h")))
            p.append(f"<tr><td>{_e(v['codigo'])}</td><td class='n'>{_num(v['dist_km'], 1)} km</td>{val}</tr>")
        sem = c["sem_correcao"]
        p.append(f"<tr><th colspan='2'>{t('Correção aplicada')}</th><td class='n'><b>{cm(c['e'])}</b></td><td class='n'><b>{cm(c['n'])}</b></td><td></td></tr></table>"
                 + "<p>" + t("Sem a correção: E {e} · N {n} m", e=_num(sem["e"]), n=_num(sem["n"])) + "</p>")
    p += _final(q, t("PPP — coordenada final"))
    p.append("<p class='cit'>" + (t("Precisões do PPP: em planta, com a incerteza da correção pelas estações vizinhas; em altura, a formal do RTKLIB (otimista).")
                                  if c.get("e") is not None else t("As precisões do PPP são as formais do RTKLIB (otimistas).")) + "</p>")
    p += _partes(q, t("PPP — controlo por partes"))
    p += _antes_depois(q)
    if q.get("avisos"):
        p.append("<h2>" + t("Avisos do PPP") + "</h2><ul>" + "".join(f"<li class='aviso'>{_e(x)}</li>" for x in q["avisos"]) + "</ul>")
    if q.get("vemos"):
        p.append("<p class='cit'>" + t("Velocidades: {modelo} — {citacao}.", modelo=_e(q['vemos']), citacao=_e(gnss_vemos.citacao(q['vemos']))) + "</p>")
    return p


def _triangulacao(b):
    aj = b["ajuste"]
    sirgas = b["rede"] == "RBMC"
    p = []
    p.append("<h2>" + t("Referencial e época") + "</h2><table>" + _linhas([
        (t("Rede de referência"), _e(b["rede"])), (t("Referencial da saída"), _e(b["referencial"])),
        (t("Época da observação"), f"{b['epoca']:.4f}".replace(".", idioma.decimal())),
    ] + ([(t("Modelo de velocidades"), _e(b.get("vemos"))),
          (t("Velocidade do ponto (N, E)"), t("{n} / {e} mm/ano", n=_mm(b['velocidade_ponto'][0]), e=_mm(b['velocidade_ponto'][1]))),
          (t("Tratamento"), t("Estações levadas de 2000,4 à época da observação; ponto devolvido a 2000,4 com a sua velocidade."))]
         if sirgas and b.get("velocidade_ponto") else
         [(t("Tratamento"), t("Coordenadas da ReNEP em {referencial}: sem correção de época.", referencial=_e(b['referencial'])))])) + "</table>")

    o = b.get("opcoes") or {}
    modelos = []
    for v in b.get("vetores") or []:
        ov = v.get("opcoes")
        if ov:
            par = f"{_ionosfera(ov.get('ionoopt'))} · {_troposfera(ov.get('tropopt'))}"
            if par not in [m[1] for m in modelos]:
                modelos.append((v["codigo"], par))
            else:
                modelos = [(m[0] + ", " + v["codigo"], m[1]) if m[1] == par else m for m in modelos]
    p.append("<h2>" + t("Opções do processamento") + "</h2><table>" + _linhas([
        (t("Modo"), t("Estático, solução combinada (para a frente e para trás)")), (t("Frequências"), _e(o.get("frequencia"))),
        (t("Máscara de elevação"), f"{_num(o.get('elmask'), 0)}°"), (t("Constelações"), _e(_sistemas(int(o.get("navsys") or 0)))),
        (t("Ambiguidades"), t("{modo} (limiar do ratio {ratio}; GLONASS sem fixar)", modo=_e(o.get('armode')), ratio=_num(o.get('ratio'), 1))),
        *_janela(b),
        *([(t("Intervalo de cálculo"), f"{_num(o['intervalo'], 0)} s")] if o.get("intervalo") else []),
        *([(t("Ionosfera · troposfera"), "<br>".join(f"{_e(m[1])} ({_e(m[0])})" for m in modelos))] if modelos else
          [(t("Efemérides · troposfera · ionosfera"), t("Transmitidas · Saastamoinen · Klobuchar"))]),
        (t("Efemérides"), t("Transmitidas")), (t("Antenas"), t("ANTEX igs20 do IGS")),
    ]) + "</table>")

    p.append("<h2>" + t("Estações de referência e vetores") + "</h2><table><tr><th>" + t("Estação") + "</th><th>" + t("Distância")
             + "</th><th>" + t("Solução") + "</th><th>" + t("Ratio") + "</th><th>" + t("Satélites") + "</th><th>σ E / N / h (mm)</th><th>"
             + (t("X / Y / Z da estação à época (m)") if sirgas else t("X / Y / Z da estação (m)")) + "</th></tr>")
    for v in b["vetores"]:
        if v["ok"]:
            sol = t("fixa") if v.get("q") == 1 else "<span class='aviso'>" + t("flutuante") + "</span>"
            s = v.get("sigma_enu") or [None] * 3
            sig = " / ".join(_mm(x) for x in s)
        else:
            sol = f"<span class='mal'>{t('sem solução')}</span> {_e(v.get('erro'))}"
            sig = "—"
        xyz = " / ".join(_num(x) for x in v.get("estacao_xyz_epoca") or [])
        p.append(f"<tr><td>{_e(v['codigo'])}</td><td class='n'>{_num(v.get('dist_km'), 1)} km</td><td>{sol}</td>"
                 f"<td class='n'>{_num(v.get('ratio'), 1)}</td><td class='n'>{_e(v.get('ns') if v.get('ns') is not None else '—')}</td>"
                 f"<td class='n'>{sig}</td><td class='n'>{xyz}</td></tr>")
    p.append("</table>")

    p.append("<h2>" + t("Ajuste pelos mínimos quadrados") + "</h2>")
    if not aj.get("redundancia"):
        p.append("<p>" + t("Uma só estação com solução: <b>sem redundância</b> — a coordenada é a do único vetor e as precisões "
                           "são as formais do RTKLIB (otimistas).") + "</p>")
    else:
        qui = aj["chi2"]
        p.append("<table>" + _linhas([
            (t("Vetores · graus de liberdade"), f"{aj['n']} · {aj['gl']}"), (t("σ₀ (desvio-padrão da unidade de peso)"), _num(aj["sigma0"], 3)),
            (t("Teste χ² a 95%"), t("{valor} em [{inf}; {sup}] →", valor=_num(qui['valor'], 2), inf=_num(qui['inf'], 2), sup=_num(qui['sup'], 2))
                                  + " " + (t("passa") if qui["passa"] else t("abaixo (vetores mais coerentes do que as precisões a priori)")
                                          if qui["valor"] < qui["inf"] else "<span class='mal'>" + t("não passa") + "</span>")),
            (t("Precisões a priori"), t("as do RTKLIB mais 5 mm + 0,2 ppm em planta e 10 mm + 0,4 ppm em altura")),
            (t("Precisões finais"), t("covariância do ajuste multiplicada por σ₀² quando σ₀ > 1")),
        ]) + "</table>")
        p.append("<table><tr><th>" + t("Estação") + "</th><th>" + t("Resíduo E / N / h (mm)") + "</th><th>"
                 + t("Normalizado E / N / h") + "</th><th></th></tr>")
        for r in aj["residuos"]:
            w = " / ".join(_num(x, 2) for x in r["w"]) if r.get("w") else "—"
            p.append(f"<tr><td>{_e(r['codigo'])}</td><td class='n'>{' / '.join(_mm(x) for x in r['enu'])}</td>"
                     f"<td class='n'>{w}</td><td>{'<span class=mal>' + t('puxa mal') + '</span>' if r['puxa'] else ''}</td></tr>")
        p.append("</table>")
        if aj.get("nota"):
            p.append(f"<p class='aviso'>{_e(aj['nota'])}</p>")

    p += _final(b, t("Coordenada final"))
    p += _partes(b, t("Controlo por partes"))
    p += _antes_depois(b)
    if b.get("avisos"):
        p.append("<h2>" + t("Avisos") + "</h2><ul>" + "".join(f"<li class='aviso'>{_e(x)}</li>" for x in b["avisos"]) + "</ul>")
    if sirgas and b.get("vemos"):
        p.append("<p class='cit'>" + t("Velocidades: {modelo} — {citacao}.", modelo=_e(b['vemos']), citacao=_e(gnss_vemos.citacao(b['vemos']))) + "</p>")
    return p
