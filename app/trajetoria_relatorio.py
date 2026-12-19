"""Relatório da correção da trajetória SLAM (Registo › Trajetória).

relatorio_trajetoria(...) grava projetos/<id>/trajetoria/<leitura> - correção da trajetória.html (e o PDF, se houver
Edge ou Chrome): resumo, tabela por observação (antes e depois), gráfico do erro no tempo e avisos.
"""
import html
import math
from datetime import datetime
from pathlib import Path

import idioma
import projeto_dados
from idioma import t


def _num(v, casas=1):
    return f"{v:,.{casas}f}".replace(",", " ").replace(".", idioma.decimal())


def _cm(v):
    return _num(v * 100, 1)


def _plan(r):
    return math.hypot(r[0], r[1])


def _emq(lista):
    return math.sqrt(sum(v * v for v in lista) / len(lista)) if lista else None


def _hora(t, t0):
    s = max(0.0, float(t) - t0)
    return f"{int(s // 60)}:{int(round(s % 60)):02d}"


def _grafico(modelo):
    """SVG do erro planimétrico ao longo do tempo: antes (vermelho), depois (verde), correção aplicada (tracejado)."""
    rs = modelo.get("residuos") or []
    if not rs:
        return ""
    W, H = 640, 240
    nos = list(modelo.get("nos_t") or [])
    ts = [r["t"] for r in rs] + nos
    t0, t1 = min(ts), max(ts)
    curva = [(t, _plan(d)) for t, d in zip(nos, modelo.get("d") or [])]
    ymax = max([0.01] + [_plan(r["antes"]) for r in rs] + [c[1] for c in curva]) * 1.15
    x = lambda t: 50 + (t - t0) / max(t1 - t0, 1e-9) * (W - 70)
    y = lambda v: H - 30 - v / ymax * (H - 50)
    partes = [f'<svg viewBox="0 0 {W} {H}" width="100%" style="max-width:{W}px" xmlns="http://www.w3.org/2000/svg">',
              f'<line x1="50" y1="{H - 30}" x2="{W - 20}" y2="{H - 30}" stroke="#888"/>',
              f'<line x1="50" y1="15" x2="50" y2="{H - 30}" stroke="#888"/>',
              f'<text x="4" y="22" font-size="11" fill="#555">{_cm(ymax)} cm</text>',
              f'<text x="4" y="{H - 30}" font-size="11" fill="#555">0</text>',
              f'<text x="{W - 90}" y="{H - 8}" font-size="11" fill="#555">{t("tempo →")}</text>']
    if len(curva) > 1:
        pts = " ".join(f"{x(t):.1f},{y(v):.1f}" for t, v in curva)
        partes.append(f'<polyline points="{pts}" fill="none" stroke="#888" stroke-dasharray="5 4"/>')
    for chave, cor in (("antes", "#d33"), ("depois", "#2a2")):
        for r in rs:
            partes.append(f'<circle cx="{x(r["t"]):.1f}" cy="{y(_plan(r[chave])):.1f}" r="4" fill="{cor}">'
                          f'<title>{html.escape(r["nome"])}: {_cm(_plan(r[chave]))} cm</title></circle>')
    partes.append("</svg>")
    return "".join(partes)


def relatorio_trajetoria(projeto, nuvem, modelo, observacoes, corrigida, duracao=None, pdf=True):
    """Grava o relatório da correção de <nuvem> e devolve o caminho do HTML."""
    leitura = nuvem[:-len(".copc.laz")] if nuvem.lower().endswith(".copc.laz") else nuvem
    pasta = projeto_dados.pasta(projeto) / "trajetoria"
    pasta.mkdir(parents=True, exist_ok=True)
    arq = pasta / f"{leitura} - correção da trajetória.html"
    rs = modelo.get("residuos") or []
    t0 = min([r["t"] for r in rs] or [0.0])
    apoio = [r for r in rs if r.get("papel") != "verificacao"]
    verif = [r for r in rs if r.get("papel") == "verificacao"]
    linha = lambda a, b: f"<tr><th>{a}</th><td>{b}</td></tr>"
    emq = lambda lista, k: "—" if not lista else _cm(_emq([math.dist(r[k], (0, 0, 0)) for r in lista])) + " cm"
    resumo = [
        linha(t("Leitura"), html.escape(leitura)),
        linha(t("Nuvem corrigida"), html.escape(corrigida or "—")),
        linha(t("Duração do percurso"), f"{_num(duracao / 60, 1)} min" if duracao else "—"),
        linha(t("Encaixe"), t("rumo + translação (SLAM nivelado)") if modelo.get("modo") == "rumo" else t("6 graus (rotação 3D)")),
        linha(t("Pontos de apoio / verificação"), f"{len(apoio)} / {len(verif)}"),
        linha(t("EMQ dos pontos de apoio — antes / depois"), f"{emq(apoio, 'antes')} / {emq(apoio, 'depois')}"),
        linha(t("EMQ dos pontos de verificação — antes / depois"), f"{emq(verif, 'antes')} / {emq(verif, 'depois')}"),
        linha(t("Maior correção da deriva"), f"{_cm(modelo.get('maior_correcao') or 0)} cm"),
    ]
    espaco = modelo.get("tipo") == "espaco"
    resumo.insert(3, linha(t("Correção"), t("pelo espaço (deformação suave na planta; o mesmo sítio leva sempre a mesma correção)")
                           if espaco else t("pelo tempo (deriva ao longo do percurso)")))
    lig = modelo.get("ligacoes")
    if lig:
        resumo.append(linha(t("Referências"), html.escape(", ".join(modelo.get("referencias") or [])) or "—"))
        resumo.append(linha(t("Ligações às referências — mediana / 90 % antes → depois"),
                            f"{_cm(lig['antes'])} / {_cm(lig.get('antes_p90', 0))} → {_cm(lig['depois'])} / {_cm(lig.get('depois_p90', 0))} cm"
                            " " + t("({n} superfícies)", n=lig['n'])))
    co = modelo.get("coerencia") or {}
    if co.get("antes") and co.get("depois"):
        a, d = co["antes"], co["depois"]
        resumo.append(linha(t("Coerência interna (a mesma superfície noutra passagem) — mediana / acima de 3 cm"),
                            f"{_cm(a['mediana'])} cm / {_num(a['acima_3cm'] * 100, 1)} % → {_cm(d['mediana'])} cm / {_num(d['acima_3cm'] * 100, 1)} %"))
    if modelo.get("theta"):
        resumo.append(linha(t("Maior salto do rumo"), f"{_num(modelo.get('maior_salto_rumo_graus') or 0, 3)}°"))
    celulas = lambda v: "".join(f"<td>{_cm(c)}</td>" for c in v)
    tabela = "".join(
        f"<tr><td>{html.escape(r['nome'])}</td><td>{t('verificação') if r.get('papel') == 'verificacao' else t('apoio')}</td>"
        f"<td>{_hora(r['t'], t0)}</td>{celulas(r['antes'])}{celulas(r['depois'])}"
        f"<td>{_num(r.get('peso', 1), 2)}{' ⚠' if r.get('peso', 1) < 0.5 else ''}</td></tr>" for r in rs)
    avisos = "".join(f'<p class="aviso">{html.escape(a)}</p>' for a in modelo.get("avisos") or [])
    n_obs = len(observacoes or [])
    agora = datetime.now()
    corpo = f"""<!DOCTYPE html>
<html lang="{idioma.atual()}"><head><meta charset="utf-8"><title>{t("Correção da trajetória — {leitura}", leitura=html.escape(leitura))}</title>
<style>
  body {{ font: 13px "Segoe UI", Arial, sans-serif; color: #222; margin: 24px; }}
  h1 {{ font-size: 20px; margin: 0 0 4px; }} h2 {{ font-size: 15px; margin: 22px 0 8px; }}
  .sub {{ color: #666; margin: 0 0 16px; }}
  table {{ border-collapse: collapse; }} th, td {{ border-bottom: 1px solid #ddd; padding: 4px 8px; text-align: right; }}
  table.resumo th {{ text-align: left; font-weight: 600; }} table.obs td:first-child, table.obs td:nth-child(2) {{ text-align: left; }}
  .aviso {{ background: #fff4e0; border-left: 3px solid #f0a020; padding: 6px 10px; margin: 6px 0; }}
  .nota {{ color: #666; font-size: 12px; }}
</style></head><body>
<h1>{t("Correção da trajetória SLAM")}</h1>
<p class="sub">{html.escape(leitura)} · {idioma.data(agora)} {agora.strftime("%H:%M")} · Vértice</p>
<h2>{t("Resumo")}</h2><table class="resumo">{"".join(resumo)}</table>
{avisos}
<h2>{t("Erro planimétrico ao longo do tempo")}</h2>
{_grafico(modelo)}
<p class="nota">{t("Vermelho: erro só com o encaixe rígido. Verde: depois da correção.")}{"" if modelo.get("tipo") == "espaco" else " " + t("Tracejado: a correção aplicada.")}</p>
<h2>{t("Observações ({n})", n=n_obs)}</h2>
<table class="obs"><thead><tr><th>{t("Ponto")}</th><th>{t("Papel")}</th><th>{t("Instante")}</th>
<th>{t("ΔE antes")}</th><th>{t("ΔN antes")}</th><th>{t("ΔZ antes")}</th><th>{t("ΔE depois")}</th><th>{t("ΔN depois")}</th><th>{t("ΔZ depois")}</th><th>{t("Peso")}</th></tr></thead>
<tbody>{tabela}</tbody></table>
<p class="nota">{t("Diferenças em cm (nuvem − ponto da estação). Instante contado a partir da primeira observação.")}
{t("Peso abaixo de 0,5: o ponto não concorda com os outros e pesou pouco no cálculo.")}</p>
</body></html>
"""
    arq.write_text(corpo, encoding="utf-8")
    if pdf:
        import voos_relatorio
        voos_relatorio.html_para_pdf(arq, arq.with_suffix(".pdf"))
    return arq
