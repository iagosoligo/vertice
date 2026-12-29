"""voos_relatorio.py — relatório do planeamento de um bloco (separador Voos).

A página (voos.js) tira as imagens do mapa (a geral do bloco e uma por voo) e manda-as; aqui junta-se
tudo num HTML só, pronto a imprimir, gravado na pasta do bloco: "<bloco> - relatório.html". Se o
computador tiver o Edge ou o Chrome, sai também o PDF ao lado.

Conteúdo: resumo do bloco, mapa geral, quadro dos voos, autorizações por concelho, pedidos do cliente
e uma folha por voo (mapa, comprimento, concelhos e freguesias, zonas UAS e coordenadas dos vértices).
"""
import math
import os
import re
import shutil
import subprocess
import tempfile
from datetime import datetime
from html import escape as esc
from pathlib import Path

import voos
import idioma
from idioma import t

MAX_IMAGEM = 6_000_000      # caracteres de cada imagem (data URL); acima disto fica de fora
RE_IMAGEM = re.compile(r"^data:image/(jpeg|png);base64,[A-Za-z0-9+/=]+$")


def nomes_relatorio(nome_do_bloco):   # os mesmos nomes que o voos.py muda/apaga com o bloco
    return voos.relatorios_do_bloco(nome_do_bloco)


def _num(v, casas=0):
    """1 234,5 (à portuguesa; com ponto em inglês)."""
    return f"{float(v):,.{casas}f}".replace(",", " ").replace(".", idioma.decimal())


def _metros(m):
    return f"{_num(m / 1000, 2)} km" if m >= 1000 else f"{_num(m)} m"


def _dist_ponto_linha_m(p, linha):
    """Distância (m) de um ponto [lon, lat] a uma linha, num plano local."""
    kx = 111320.0 * math.cos(math.radians(p[1]))
    ky = 110540.0
    melhor = float("inf")
    for a, b in zip(linha, linha[1:]):
        ax, ay = (a[0] - p[0]) * kx, (a[1] - p[1]) * ky
        bx, by = (b[0] - p[0]) * kx, (b[1] - p[1]) * ky
        dx, dy = bx - ax, by - ay
        q = dx * dx + dy * dy
        t = 0.0 if q == 0 else max(0.0, min(1.0, -(ax * dx + ay * dy) / q))
        melhor = min(melhor, math.hypot(ax + t * dx, ay + t * dy))
    return melhor


def _dentro_anel_voos(p, anel):
    """Ponto [lon, lat] dentro do polígono (anel sem o ponto de fecho)?"""
    dentro = False
    for a, b in zip(anel, anel[1:] + anel[:1]):
        if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]):
            dentro = not dentro
    return dentro


def _e_area(voo):
    return voo.get("tipo") == "area"


def _cobre(voo, pedido, meia):
    linha = voo["linha"]
    if _e_area(voo):
        return len(linha) > 2 and any(_dentro_anel_voos(c, linha) or _dist_ponto_linha_m(c, linha + linha[:1]) <= meia + 5
                                      for c in pedido["coords"])
    return len(linha) > 1 and any(_dist_ponto_linha_m(c, linha) <= meia + 5 for c in pedido["coords"])


def _ha(m2):
    return f"{_num(m2 / 10000, 2)} ha"


def _imagem(valor):
    return valor if isinstance(valor, str) and len(valor) <= MAX_IMAGEM and RE_IMAGEM.match(valor) else ""


def _figura(imagem, legenda):
    if not imagem:
        return ""
    return f'<figure><img src="{imagem}" alt=""><figcaption>{esc(legenda)}</figcaption></figure>'


def _alturas(z):
    u = "ft" if z.get("uom") == "FT" else "m"
    inf = "?" if z.get("inferior") is None else z["inferior"]
    sup = "?" if z.get("superior") is None else z["superior"]
    if z.get("superior") is None and z.get("inferior") is not None:
        return t("acima de {inf} {u} {ref}", inf=inf, u=u, ref=z.get('ref_inf') or '').strip()
    return t("{inf} a {sup} {u} {ref}", inf=inf, sup=sup, u=u, ref=z.get('ref_sup') or '').strip()


def _restricao_txt(z):
    """Os textos das zonas vêm em português (ficam assim no ficheiro das zonas); traduzem-se ao escrever."""
    return t(str(z["restricao_txt"]))


def _razao_txt(z):
    return ", ".join(t(x) for x in str(z.get("razao") or "").split(", ")) if z.get("razao") else ""


def _ponta(titulo, ponto, local):
    if local and not local.get("freguesia"):                      # Brasil: município (UF)
        onde = f" · {esc(local['concelho'])} ({esc(local['distrito'])})"
    else:
        onde = f" · {esc(local['freguesia'])} ({esc(local['concelho'])})" if local else ""
    return f"<dt>{titulo}</dt><dd>{ponto[1]:.6f}, {ponto[0]:.6f}{onde}</dd>"


ESTILO = """
*{box-sizing:border-box}
body{font:10.5pt/1.45 "Segoe UI",Arial,sans-serif;color:#1b2126;margin:0;background:#eef1f3}
main{max-width:210mm;margin:0 auto;background:#fff;padding:14mm 14mm 18mm}
header{border-bottom:3px solid #f2c200;padding-bottom:8px;margin-bottom:14px}
header p{margin:0;color:#59636c}
.sobre{font-size:9pt;letter-spacing:.08em;text-transform:uppercase;color:#59636c;margin:0}
h1{font-size:21pt;margin:2px 0 4px;line-height:1.15}
h2{font-size:13.5pt;margin:20px 0 8px;padding-bottom:3px;border-bottom:1px solid #d5dadd}
h3{font-size:11pt;margin:14px 0 5px}
.cartoes{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:12px 0}
.cartoes div{border:1px solid #d5dadd;border-radius:6px;padding:7px 9px}
.cartoes b{display:block;font-size:14pt;line-height:1.2}
.cartoes span{font-size:8.5pt;color:#59636c}
table{border-collapse:collapse;width:100%;font-size:9pt;margin:4px 0 8px}
th,td{border:1px solid #d5dadd;padding:3px 6px;text-align:left;vertical-align:top}
th{background:#f1f3f4;font-weight:600}
td.n,th.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
table.coords td{font-variant-numeric:tabular-nums;white-space:nowrap}
figure{margin:8px 0 10px}
figure img{display:block;width:100%;border:1px solid #c4cace;border-radius:4px}
figcaption{font-size:8.5pt;color:#59636c;margin-top:3px}
.dados{display:grid;grid-template-columns:auto 1fr;gap:2px 14px;margin:6px 0}
.dados dt{color:#59636c}.dados dd{margin:0}
.aviso{border-left:4px solid #e08a00;background:#fff6e0;padding:5px 9px;margin:6px 0;font-size:9.5pt}
.aviso.grave{border-color:#d42020;background:#fde8e8}
.cor{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px}
.suave{color:#59636c}
.voo{break-before:page;page-break-before:always}
.voo h2{margin-top:2px}
footer{margin-top:22px;padding-top:6px;border-top:1px solid #d5dadd;font-size:8pt;color:#59636c}
@page{size:A4;margin:12mm}
@media print{body{background:#fff}main{max-width:none;padding:0}figure,tr,.cartoes,.aviso{break-inside:avoid}h2,h3{break-after:avoid}}
@media screen{.voo{margin-top:26px;padding-top:10px;border-top:2px dashed #d5dadd}}
"""


def html_relatorio(projeto, bloco, imagens):
    """O HTML completo do relatório de um bloco. imagens: {"geral": dataURL, "voos": {id: dataURL}}."""
    meia = float(projeto["meia_largura"])
    nb = voos.nome_bloco(bloco)
    imagens = imagens if isinstance(imagens, dict) else {}
    img_voos = imagens.get("voos") if isinstance(imagens.get("voos"), dict) else {}
    numero = lambda v: f"{int(bloco.get('numero') or 0):02d}.{int(v.get('numero') or 0):02d}"   # noqa: E731
    estado = lambda v: t(voos.ESTADOS_TXT[v.get("estado")]) if v.get("estado") in voos.ESTADOS_TXT else v.get("estado") or ""  # noqa: E731
    fichas = []          # (voo, nome, loc | None)
    for voo in sorted(bloco["voos"], key=lambda v: int(v.get("numero") or 0)):
        loc = voos.localizar(voo["linha"], meia, voo.get("tipo", "corredor"), voos.pais_voos(projeto)) if voos.voo_tem_geometria(voo) else None
        fichas.append((voo, voos.nome_voo(projeto, bloco, voo), loc))
    com_eixo = [f for f in fichas if f[2]]
    total = sum(f[2]["comprimento_m"] for f in com_eixo if not _e_area(f[0]))
    total_area = sum(f[2].get("area_m2") or 0 for f in com_eixo if _e_area(f[0]))
    ha_areas = " · " + t("{area} em áreas", area=_ha(total_area)) if any(_e_area(f[0]) for f in com_eixo) else ""
    pares, zonas_bloco = {}, {}
    for voo, _nome, loc in com_eixo:
        for c in loc["concelhos"]:
            p = pares.setdefault((c["distrito"], c["concelho"]), {"voos": [], "metros": 0.0, "corredor": []})
            p["voos"].append(numero(voo))
            p["metros"] += c["metros"]
            p["area_m2"] = p.get("area_m2", 0.0) + (c.get("area_m2") or 0)
        for c in loc["concelhos_corredor"]:
            p = pares.setdefault((c["distrito"], c["concelho"]), {"voos": [], "metros": 0.0, "corredor": []})
            p["corredor"].append(numero(voo))
        for z in loc["zonas"]:
            if z["restricao"] != "NO_RESTRICTION":
                zonas_bloco.setdefault(z["id"], {"z": z, "voos": []})["voos"].append(numero(voo))
    n_aut = sum(len(f[2]["concelhos"]) for f in com_eixo)
    pais = voos.pais_voos(projeto)
    br = pais == "BR"                                              # municípios do IBGE no lugar dos concelhos
    conc, Conc = (t("municípios"), t("Municípios")) if br else (t("concelhos"), t("Concelhos"))
    pedidos = bloco["pedidos"]
    cobertura = [(p, [numero(v) for v, _n, _l in com_eixo if _cobre(v, p, meia)]) for p in pedidos]
    n_cobertos = sum(1 for _p, c in cobertura if c)
    sem_eixo = len(fichas) - len(com_eixo)
    cliente = t("Cliente: {codigo} ·", codigo=esc(str(projeto['codigo']))) + " " if projeto.get("codigo") else ""
    hoje = datetime.now()
    if pais == "PT":
        cartao3 = (f'<div><b>{len(pares)}</b><span>' + t("concelho(s) · {n} autorização(ões), uma por voo e concelho", n=n_aut)
                   + '</span></div>')
    elif br and pares:
        cartao3 = f'<div><b>{len(pares)}</b><span>' + t("município(s) · {n} zona(s) UAS com restrição", n=len(zonas_bloco)) + '</span></div>'
    else:
        cartao3 = f'<div><b>{sum(len(f[2]["zonas"]) for f in com_eixo)}</b><span>' + t("zona(s) UAS tocadas pelos voos") + '</span></div>'

    s = [f"""<!DOCTYPE html><html lang="{idioma.lang_html()}"><head><meta charset="utf-8"><title>{t("{bloco} — planeamento de voos", bloco=esc(nb))}</title>
<style>{ESTILO}</style></head><body><main>
<header><p class="sobre">{t("Planeamento de voos · {projeto}", projeto=esc(str(projeto.get('nome') or '')))}</p>
<h1>{t("Bloco {bloco}", bloco=esc(nb))}</h1>
<p>{cliente}{t("Corredor de {m} m para cada lado do eixo", m=_num(meia))} · {idioma.data(hoje)}</p></header>
<div class="cartoes">
<div><b>{len(fichas)}</b><span>{t("voo(s) ({n} sem eixo)", n=sem_eixo) if sem_eixo else t("voo(s)")}</span></div>
<div><b>{_metros(total)}</b><span>{t("de eixo no total")}{ha_areas}</span></div>
{cartao3}
<div><b>{t("{n} de {total}", n=n_cobertos, total=len(pedidos))}</b><span>{t("pedidos do cliente cobertos")}</span></div>
</div>"""]
    if total:
        s.append('<p class="suave">' + t("Área dos corredores (comprimento × {largura} m): cerca de {area} ha.",
                                         largura=_num(2 * meia), area=_num(total * 2 * meia / 10000, 1)) + '</p>')
    s.append(_figura(_imagem(imagens.get("geral")),
                     t("Bloco {bloco}: eixos dos voos (amarelo) e pedidos do cliente (verde: cobertos; vermelho: por cobrir).", bloco=nb)))

    # quadro dos voos
    s.append(f'<h2>{t("Voos")}</h2><table><thead><tr><th>{t("N.º")}</th><th>{t("Voo")}</th><th class="n">{t("Comprimento")}</th>'
             f'<th class="n">{t("Vértices")}</th><th>{Conc}</th><th>{t("Zonas UAS com restrição")}</th><th>{t("Estado")}</th></tr></thead><tbody>')
    for voo, nome, loc in fichas:
        if not loc:
            s.append(f'<tr><td>{numero(voo)}</td><td>{esc(nome)}</td><td colspan="5" class="suave">{t("sem eixo desenhado")}</td></tr>')
            continue
        zr = [z for z in loc["zonas"] if z["restricao"] != "NO_RESTRICTION"]
        concelhos = ", ".join(c["concelho"] for c in loc["concelhos"]) or "—"
        medida = _ha(loc.get("area_m2") or 0) if _e_area(voo) else _metros(loc["comprimento_m"])
        s.append(f'<tr><td>{numero(voo)}</td><td>{esc(nome)}</td><td class="n">{medida}</td>'
                 f'<td class="n">{len(voo["linha"])}</td><td>{esc(concelhos)}</td>'
                 f'<td>{len(zr) or "—"}</td><td>{esc(estado(voo))}</td></tr>')
    s.append(f'</tbody><tfoot><tr><th colspan="2">{t("Total")}</th><th class="n">{_metros(total)}</th><th colspan="4"></th></tr></tfoot></table>')

    # concelhos (autorizações) / municípios
    if pares:
        s.append((f'<h2>{t("Municípios")}</h2><table><thead><tr><th>UF</th><th>{t("Município")}</th><th>{t("Voos")}</th>' if br else
                  f'<h2>{t("Concelhos (pedidos de autorização)")}</h2><table><thead><tr><th>{t("Distrito")}</th><th>{t("Concelho")}</th><th>{t("Voos")}</th>')
                 + f'<th class="n">{t("Extensão de eixo / área") if ha_areas else t("Extensão de eixo")}</th><th>{t("Só o corredor toca")}</th></tr></thead><tbody>')
        for (distrito, concelho), p in sorted(pares.items()):
            s.append(f'<tr><td>{esc(distrito)}</td><td>{esc(concelho)}</td><td>{esc(", ".join(p["voos"]) or "—")}</td>'
                     f'<td class="n">{_extensao_concelho_voos(p)}</td>'
                     f'<td>{esc(", ".join(p["corredor"]) or "—")}</td></tr>')
        s.append("</tbody></table>")

    # zonas UAS do bloco
    if zonas_bloco:
        s.append(f'<h2>{t("Zonas UAS com restrição")}</h2><table><thead><tr><th>{t("Zona")}</th><th>{t("Restrição")}</th>'
                 f'<th>{t("Alturas")}</th><th>{t("Motivo")}</th><th>{t("Voos")}</th></tr></thead><tbody>')
        for q in sorted(zonas_bloco.values(), key=lambda q: str(q["z"]["nome"])):
            z = q["z"]
            s.append(f'<tr><td><i class="cor" style="background:#{esc(str(z["cor"]))}"></i>{esc(str(z["nome"]))}</td>'
                     f'<td>{esc(_restricao_txt(z))}</td><td>{esc(_alturas(z))}</td><td>{esc(_razao_txt(z))}</td>'
                     f'<td>{esc(", ".join(q["voos"]))}</td></tr>')
        s.append("</tbody></table>")

    # pedidos do cliente
    if pedidos:
        s.append(f'<h2>{t("Pedidos do cliente")}</h2><table><thead><tr><th>{t("Pedido")}</th><th>{t("Tipo")}</th>'
                 f'<th>{t("Ficheiro")}</th><th>{t("Coberto por")}</th></tr></thead><tbody>')
        for p, cob in cobertura:
            tipo = t("Ponto") if len(p["coords"]) == 1 else t("Linha de {comprimento}", comprimento=_metros(voos.comprimento_m(p['coords'])))
            s.append(f'<tr><td>{esc(str(p["nome"]))}</td><td>{tipo}</td><td>{esc(str(p.get("origem") or ""))}</td>'
                     f'<td>{esc(", ".join(cob)) if cob else "<b>" + t("por cobrir") + "</b>"}</td></tr>')
        s.append("</tbody></table>")

    # uma folha por voo
    maximo = float(projeto.get("max_m") or 0)
    for voo, nome, loc in com_eixo:
        linha = voo["linha"]
        comp = loc["comprimento_m"]
        area = _e_area(voo)
        s.append(f'<section class="voo"><p class="sobre">{t("Bloco {bloco}", bloco=esc(nb))}</p><h2>{esc(nome)}</h2>')
        s.append(_figura(_imagem(img_voos.get(voo["id"])),
                         t("Área do voo e margem de {m} m à volta.", m=_num(meia)) if area else
                         t("Eixo do voo (ponta verde: vértice 1; ponta vermelha: último) e corredor de {m} m por lado.", m=_num(meia))))
        cob = [str(p["nome"]) for p in pedidos if _cobre(voo, p, meia)]
        notas = str(voo.get("notas") or "").strip()
        if area:
            geral = (f'<dt>{t("Área")}</dt><dd><b>{_ha(loc.get("area_m2") or 0)}</b> · {t("{n} vértices", n=len(linha))}</dd>'
                     f'<dt>{t("Perímetro")}</dt><dd>{_metros(loc.get("perimetro_m") or 0)}</dd>'
                     f'<dt>{t("Margem")}</dt><dd>{t("{m} m à volta da área", m=_num(meia))}</dd>')
        else:
            geral = (f'<dt>{t("Comprimento do eixo")}</dt><dd><b>{_metros(comp)}</b> ({_num(comp)} m) · {t("{n} vértices", n=len(linha))}</dd>'
                     f'<dt>{t("Corredor")}</dt><dd>'
                     + t("{m} m por lado ({largura} m de largura) · cerca de {area} ha", m=_num(meia), largura=_num(2 * meia),
                         area=_num(comp * 2 * meia / 10000, 1)) + '</dd>'
                     + _ponta(t("Início"), linha[0], loc.get("inicio")) + _ponta(t("Fim"), linha[-1], loc.get("fim")))
        s.append('<dl class="dados">' + geral
                 + f'<dt>{t("Estado")}</dt><dd>{esc(estado(voo))}</dd>'
                 f'<dt>{t("Pedidos cobertos")}</dt><dd>{esc(", ".join(cob)) or t("nenhum")}</dd>'
                 + (f'<dt>{t("Notas")}</dt><dd>{esc(notas)}</dd>' if notas else "") + "</dl>")
        if maximo and comp > maximo and not area:
            s.append('<p class="aviso">' + t("O eixo passa do máximo definido para um voo ({maximo}).", maximo=_metros(maximo)) + '</p>')
        if len(loc["concelhos"]) > 1:
            s.append('<p class="aviso">' + (t("Passa por {n} {concelhos}.", n=len(loc["concelhos"]), concelhos=conc) if br else
                                            t("Passa por {n} {concelhos}: é preciso uma autorização por concelho.",
                                              n=len(loc["concelhos"]), concelhos=conc)) + '</p>')
        if loc["concelhos_corredor"]:
            toca = ", ".join(c["concelho"] for c in loc["concelhos_corredor"])
            s.append('<p class="aviso">' + (t("A área não entra, mas a margem toca em: {lista}.", lista=esc(toca)) if area else
                                            t("O eixo não entra, mas o corredor toca em: {lista}.", lista=esc(toca))) + '</p>')
        h = voos.voos_zonas.altura_do_voo(voo)
        proibidas = [z for z in loc["zonas"] if z["restricao"] == "PROHIBITED" and voos.voos_zonas.voo_na_zona(z, h) is not False]
        if proibidas:
            s.append('<p class="aviso grave">' + (t("O corredor entra em {n} zona(s) UAS proibida(s) a {h} m de altura.", n=len(proibidas), h=_num(h))
                                                  if h is not None else t("O corredor entra em {n} zona(s) UAS proibida(s).", n=len(proibidas))) + '</p>')
        acima = [z for z in loc["zonas"] if z["restricao"] != "PROHIBITED" and (z.get("inferior_m") or 0) > 0
                 and voos.voos_zonas.voo_na_zona(z, h)]
        if acima:
            s.append('<p class="aviso">' + t("A {h} m de altura o voo passa o limite de {n} zona(s): {lista}.", h=_num(h), n=len(acima),
                                             lista=esc(", ".join(str(z["nome"]) for z in acima[:4])) + (" …" if len(acima) > 4 else "")) + '</p>')
        partes = (voo.get("partes") or {}).get("lista") or []
        if partes:
            s.append(f'<h3>{t("Partes ({n})", n=len(partes))}</h3><table><thead><tr><th>{t("N.º")}</th><th class="n">{t("Minutos")}</th>'
                     f'<th class="n">{t("Linhas")}</th><th>{t("Estado")}</th></tr></thead><tbody>')
            for q in partes:
                s.append(f'<tr><td>{numero(voo)}.{int(q.get("numero") or 0):02d}</td><td class="n">{_num(q.get("minutos") or 0, 1)}</td>'
                         f'<td class="n">{int(q.get("linhas_n") or 0)}</td><td>{esc(estado(q))}</td></tr>')
            s.append('</tbody></table><p class="suave">' + t("Minutos de cada parte sem a ida e volta desde a descolagem.") + '</p>')
        if br and loc["concelhos"]:
            s.append(f'<h3>{t("Municípios")}</h3>')
            s.append(f'<table><thead><tr><th>UF</th><th>{t("Município")}</th><th class="n">{t("Extensão")}</th></tr></thead><tbody>')
            for c in loc["concelhos"]:
                s.append(f'<tr><td>{esc(c["distrito"])}</td><td>{esc(c["concelho"])}</td>'
                         f'<td class="n">{_ha(c.get("area_m2") or 0) if area else _metros(c["metros"])}</td></tr>')
            s.append("</tbody></table>")
        elif loc.get("pais", "PT") != "PT":
            pass                                                     # sem limites (ou fora deles) fora de Portugal
        elif loc["concelhos"]:
            s.append(f'<h3>{t("Concelhos e freguesias")}</h3>')
            s.append(f'<table><thead><tr><th>{t("Distrito")}</th><th>{t("Concelho")}</th><th>{t("Freguesias (por ordem)")}</th>'
                     f'<th class="n">{t("Extensão")}</th></tr></thead><tbody>')
            for c in loc["concelhos"]:
                s.append(f'<tr><td>{esc(c["distrito"])}</td><td>{esc(c["concelho"])}</td><td>{esc(", ".join(c["freguesias"]))}</td>'
                         f'<td class="n">{_ha(c.get("area_m2") or 0) if area else _metros(c["metros"])}</td></tr>')
            s.append("</tbody></table>")
        else:
            s.append(f'<h3>{t("Concelhos e freguesias")}</h3>')
            s.append('<p class="suave">' + t("Fora dos limites da CAOP do Continente.") + '</p>')
        s.append(f'<h3>{t("Zonas UAS no corredor")}</h3>')
        if loc["zonas"]:
            col = f'<th>{t("A {h} m", h=_num(h))}</th>' if h is not None else ""
            s.append(f'<table><thead><tr><th>{t("Zona")}</th><th>{t("Restrição")}</th><th>{t("Alturas")}</th>{col}<th>{t("Motivo")}</th></tr></thead><tbody>')
            for z in loc["zonas"]:
                dentro = voos.voos_zonas.voo_na_zona(z, h)
                cel = (f'<td>{t("entra") if dentro else t("por baixo") if dentro is False else "—"}</td>') if h is not None else ""
                s.append(f'<tr><td><i class="cor" style="background:#{esc(str(z["cor"]))}"></i>{esc(str(z["nome"]))}</td>'
                         f'<td>{esc(_restricao_txt(z))}</td><td>{esc(_alturas(z))}</td>{cel}<td>{esc(_razao_txt(z))}</td></tr>')
            s.append("</tbody></table>")
        else:
            s.append('<p class="suave">' + t("Nenhuma zona geográfica UAS toca no corredor.") + '</p>')
        sis = loc.get("sistema") or "PT-TM06"
        s.append(f'<h3>{t("Coordenadas dos vértices ({n})", n=len(linha))}</h3><table class="coords"><thead><tr><th class="n">#</th><th>{t("Latitude")}</th>'
                 f'<th>{t("Longitude")}</th><th>{t("Latitude (GMS)")}</th><th>{t("Longitude (GMS)")}</th><th class="n">{"M" if sis == "PT-TM06" else "E"} ({sis})</th>'
                 f'<th class="n">{"P" if sis == "PT-TM06" else "N"} ({sis})</th><th class="n">{t("Dist. (m)")}</th></tr></thead><tbody>')
        for f in voos.tabela_coordenadas(linha, loc["tm06"]):
            m = f"{f['m']:.2f}" if f["m"] != "" else ""
            p = f"{f['p']:.2f}" if f["p"] != "" else ""
            s.append(f'<tr><td class="n">{f["n"]}</td><td>{f["lat"]:.7f}</td><td>{f["lon"]:.7f}</td><td>{esc(f["lat_gms"])}</td>'
                     f'<td>{esc(f["lon_gms"])}</td><td class="n">{m}</td><td class="n">{p}</td><td class="n">{f["dist"]:.0f}</td></tr>')
        s.append("</tbody></table></section>")

    pais = voos.pais_voos(projeto)
    if pais == "PT":
        edicao = voos.estado_caop().get("edicao") or "CAOP (DGT)"
        s.append('<footer>' + t("Feito no Vértice em {data}. Limites administrativos: {edicao}. Zonas geográficas UAS: ANAC (confirmar "
                                "sempre a informação em vigor antes de voar). Coordenadas em WGS84 e em PT-TM06/ETRS89.",
                                data=f"{idioma.data(hoje)} {hoje:%H:%M}", edicao=esc(str(edicao))) + "</footer></main></body></html>")
    else:
        f = voos.voos_zonas.fonte(pais)
        nota = " " + t(voos.voos_zonas.NOTA_BR) if pais == "BR" else ""
        s.append('<footer>' + t("Feito no Vértice em {data}. Zonas geográficas UAS: {entidade} (confirmar sempre a informação em vigor "
                                "antes de voar).{nota} Coordenadas em WGS84 e em UTM.", data=f"{idioma.data(hoje)} {hoje:%H:%M}",
                                entidade=esc(str(f.get("entidade") or pais)), nota=esc(nota)) + "</footer></main></body></html>")
    return "".join(s)


def _extensao_concelho_voos(p):
    """Extensão de eixo e/ou área de um concelho no quadro das autorizações."""
    if not p["voos"]:
        return "—"
    partes = [_metros(p["metros"])] if p["metros"] or not p.get("area_m2") else []
    if p.get("area_m2"):
        partes.append(_ha(p["area_m2"]))
    return " + ".join(partes)


def _navegador():
    """Edge ou Chrome, para passar o HTML a PDF (None se não houver)."""
    pastas = [os.environ.get(k) for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    for rel in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
        for p in pastas:
            if p and (Path(p) / rel).is_file():
                return str(Path(p) / rel)
    return None


def html_para_pdf(arq_html, arq_pdf):
    """Imprime o HTML para PDF com o Edge/Chrome sem janela. Devolve "" se correu bem, ou o motivo."""
    exe = _navegador()
    if not exe:
        return t("não encontrei o Edge nem o Chrome")
    with tempfile.TemporaryDirectory(prefix="vertice_pdf_", ignore_cleanup_errors=True) as tmp:
        saida = Path(tmp) / "relatorio.pdf"
        try:
            subprocess.run([exe, "--headless", "--disable-gpu", "--no-first-run", "--disable-extensions",
                            f"--user-data-dir={Path(tmp) / 'perfil'}", "--no-pdf-header-footer",
                            f"--print-to-pdf={saida}", Path(arq_html).resolve().as_uri()],
                           timeout=120, capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except (OSError, subprocess.SubprocessError) as e:
            return str(e)
        if not saida.is_file() or saida.stat().st_size < 1000:
            return t("o navegador não gerou o PDF")
        try:
            shutil.copyfile(saida, arq_pdf)
        except OSError as e:
            return t("não consegui guardar o PDF (está aberto?): {erro}", erro=e)
    return ""


def gerar_relatorio(pedido):
    """POST /api/voos/relatorio: {pasta, bloco, imagens, pdf, abrir} -> grava o relatório na pasta do bloco."""
    pasta = Path(str(pedido.get("pasta") or ""))
    codigo, r = voos.ler_projeto(str(pasta))
    if codigo != 200:
        return codigo, r
    projeto = r["projeto"]
    bloco = next((b for b in projeto["blocos"] if b["id"] == pedido.get("bloco")), None)
    if not bloco:
        return 404, {"erro": idioma.t("Bloco não encontrado no projeto guardado: guarde primeiro.")}
    if not bloco.get("pasta") or not (pasta / bloco["pasta"]).is_dir():
        return 409, {"erro": idioma.t("A pasta do bloco ainda não existe: guarde o projeto primeiro.")}
    destino = pasta / bloco["pasta"]
    nome_html, nome_pdf = nomes_relatorio(voos.nome_bloco(bloco))
    try:
        texto = html_relatorio(projeto, bloco, pedido.get("imagens"))
        voos.caminho_longo_voos(destino / nome_html).write_text(texto, encoding="utf-8")
    except OSError as e:
        return 500, {"erro": idioma.t("Não consegui guardar o relatório: {erro}", erro=e)}
    resposta = {"ok": True, "html": f"{bloco['pasta']}/{nome_html}", "pdf": "", "aviso": ""}
    if pedido.get("pdf", True):
        motivo = html_para_pdf(destino / nome_html, destino / nome_pdf)
        if motivo:
            resposta["aviso"] = t("O PDF não foi feito ({motivo}); abra o HTML e imprima para PDF.", motivo=motivo)
        else:
            resposta["pdf"] = f"{bloco['pasta']}/{nome_pdf}"
    if pedido.get("abrir", True):
        try:
            os.startfile(str(destino / (nome_pdf if resposta["pdf"] else nome_html)))   # noqa: S606
        except OSError:
            pass
    return 200, resposta
