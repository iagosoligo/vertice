r"""sigef_saidas.py — Saídas do separador SIGEF: a planilha .ods para o SIGEF e o memorial descritivo (HTML e PDF).

- Planilha: preenche uma cópia do modelo oficial do INCRA (sigef_modelo\sigef_planilha_modelo_1.4_rc5.ods): folha
  "identificacao" e uma folha "perimetro_N" por parcela (vértice, longitude/latitude em GMS "46 38 19,980 W", sigmas,
  altitude, método, tipo de limite e confrontante: CNS, matrícula, descritivo). O resto do modelo fica como está.
- Memorial: um por parcela, no formato do memorial do SIGEF (início no vértice 1, "deste segue confrontando com…",
  azimutes truncados ao minuto, distâncias e área no SGL), com o cabeçalho e a assinatura das configurações do
  profissional (perfil.py); PDF pelo Edge/Chrome sem janela (voos_relatorio.html_para_pdf).
- Tudo vai para <saídas do projeto>\SIGEF\. Os cálculos são os mesmos do sigef_geo.js (conferidos com um memorial real).
"""
import copy
import idioma
import html
import math
import re
import unicodedata
import zipfile
import xml.etree.ElementTree as ET
from datetime import date
from pathlib import Path

import projeto_dados

PASTA_APP = Path(__file__).resolve().parent
MODELO = PASTA_APP / "sigef_modelo" / "sigef_planilha_modelo_1.4_rc5.ods"
A_ELIP, F_ELIP = 6378137.0, 1 / 298.257222101       # GRS80 (SIRGAS 2000)
E2 = F_ELIP * (2 - F_ELIP)
MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]


# ---------------------------------------------------------------- cálculos (como no sigef_geo.js)

def outros_proprietarios(imovel):
    """Os outros proprietários do imóvel: separados por ";" (cada um pode ocupar várias linhas, p. ex. o nome e o CPF
    em baixo) ou, sem nenhum ";", um por linha (como antes)."""
    t = str(imovel.get("outros") or "")
    partes = t.split(";") if ";" in t else t.splitlines()
    return [" ".join(x.split()) for x in partes if x.strip()]

def _ecef(lat, lon, h):
    f, l = math.radians(lat), math.radians(lon)
    n = A_ELIP / math.sqrt(1 - E2 * math.sin(f) ** 2)
    return ((n + h) * math.cos(f) * math.cos(l), (n + h) * math.cos(f) * math.sin(l), (n * (1 - E2) + h) * math.sin(f))


def _sgl(geo):
    o = [sum(p[i] for p in geo) / len(geo) for i in range(3)]
    x0, y0, z0 = _ecef(*o)
    f, l = math.radians(o[0]), math.radians(o[1])
    sf, cf, sl, cl = math.sin(f), math.cos(f), math.sin(l), math.cos(l)
    enu = []
    for p in geo:
        x, y, z = _ecef(*p)
        dx, dy, dz = x - x0, y - y0, z - z0
        enu.append((-sl * dx + cl * dy, -sf * cl * dx - sf * sl * dy + cf * dz))
    return enu


def calcular(geo):
    """geo: [(lat, lon, h)] pela ordem (sentido horário) → área, perímetro e lados (azimute, distância) no SGL."""
    enu = _sgl(geo)
    n = len(enu)
    area = sum(enu[j][0] * enu[i][1] - enu[i][0] * enu[j][1] for i, j in ((i, (i - 1) % n) for i in range(n))) / 2
    lados = []
    for i in range(n):
        a, b = enu[i], enu[(i + 1) % n]
        az = math.degrees(math.atan2(b[0] - a[0], b[1] - a[1])) % 360
        lados.append((az, math.hypot(b[0] - a[0], b[1] - a[1])))
    return abs(area), sum(d for _, d in lados), lados


# ---------------------------------------------------------------- formatos
def _br(v, casas):
    return f"{v:,.{casas}f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _gms_partes(v, casas=3):
    x = abs(v)
    g = int(x); m = int((x - g) * 60); s = round(((x - g) * 60 - m) * 60, casas)
    if s >= 60:
        s -= 60; m += 1
    if m >= 60:
        m -= 60; g += 1
    return g, m, s


def gms_planilha(v, lat):
    """-46.6389 → "46 38 19,980 W" (como na planilha do SIGEF)."""
    g, m, s = _gms_partes(v)
    return f"{g} {m:02d} {s:06.3f}".replace(".", ",") + " " + (("S" if v < 0 else "N") if lat else ("W" if v < 0 else "E"))


def gms_memorial(v):
    """-46.6389 → -46°38'19,980\" (como no memorial do SIGEF)."""
    g, m, s = _gms_partes(v)
    return f"{'-' if v < 0 else ''}{g}°{m:02d}'{s:06.3f}\"".replace(".", ",")


def azimute_memorial(az):
    """Azimute truncado ao minuto: 98°30'."""
    minutos = int(math.floor(az * 60 + 1e-9)) % (360 * 60)
    return f"{minutos // 60}°{minutos % 60:02d}'"


def _slug(s):
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9]+", "_", s).strip("_")[:60] or "imovel"


# ---------------------------------------------------------------- dados do imóvel
def sem_situacao_atual(parcelas, avisos=None):
    """Sem as parcelas da situação atual (guardadas ao desmembrar): só entram nas saídas quando escolhidas.
    Com avisos, devolve também os avisos sem os dessas parcelas."""
    fora = tuple(f"{p['nome']}: " for p in parcelas if p.get("atual"))
    ps = [p for p in parcelas if not p.get("atual")] or parcelas
    if avisos is None:
        return ps
    return ps, [a for a in avisos if not (fora and a.startswith(fora))]


def preparar(pid):
    """Lê o sigef.json e junta, por parcela, os vértices já com geodésicas e os lados calculados."""
    import sigef

    arq = projeto_dados.pasta(pid) / "sigef.json" if projeto_dados.existe(pid) else None
    sig = sigef._ler(arq, {}) if arq else {}
    if not sig.get("parcelas"):
        raise ValueError(idioma.t("Não há parcelas salvas neste projeto."))
    verts = sig.get("vertices") or {}
    ct = sigef._transformacao(sigef._epsg(pid), 4674)
    confs = {c["id"]: c for c in sig.get("confrontantes") or [] if isinstance(c, dict) and c.get("id")}
    parcelas, avisos = [], []
    for i, p in enumerate(sig["parcelas"]):
        vs = [verts[v] for v in p.get("vertices", []) if v in verts]
        if len(vs) < 3:
            continue
        geo = []
        for v in vs:
            lon, lat, *_ = ct.TransformPoint(float(v["e"]), float(v["n"]))
            geo.append((lat, lon, float(v["h"]) if v.get("h") is not None else 0.0))
        area, perim, lados = calcular(geo)
        nome = p.get("nome") or f"Parcela {i + 1}"
        linhas = []
        for k, (v, g, lado) in enumerate(zip(vs, geo, lados)):
            ld = (p.get("lados") or {}).get(v["id"]) or {}
            linhas.append({"codigo": v.get("codigo") or "", "lat": g[0], "lon": g[1], "h": g[2], "sem_h": v.get("h") is None,
                           "e": float(v["e"]), "n": float(v["n"]), "tipo": v.get("tipo") or "P",
                           "sig": v.get("sig") or {}, "metodo": v.get("metodo") or "", "limite": ld.get("limite") or "",
                           "conf": confs.get(ld.get("conf")), "az": lado[0], "dist": lado[1]})
        falta = {"código": sum(not l["codigo"] for l in linhas), "método": sum(not l["metodo"] for l in linhas),
                 "tipo de limite": sum(not l["limite"] for l in linhas), "confrontante": sum(not l["conf"] for l in linhas),
                 "altitude": sum(l["sem_h"] for l in linhas)}
        faltas = [f"{n} sem {k}" for k, n in falta.items() if n]
        if faltas:
            avisos.append(f"{nome}: " + ", ".join(faltas) + ".")
        parcelas.append({"nome": nome, "numero": p.get("numero") or f"{i + 1:03d}", "area": area, "perimetro": perim, "linhas": linhas,
                         "id": p.get("id"), "atual": bool(p.get("atual")), "partes": list(p.get("partes") or [])})
    if not parcelas:
        raise ValueError(idioma.t("Nenhuma parcela com 3 vértices ou mais."))
    return sig.get("imovel") or {}, parcelas, avisos


# ---------------------------------------------------------------- planilha .ods (modelo oficial)
NS = {"table": "urn:oasis:names:tc:opendocument:xmlns:table:1.0", "office": "urn:oasis:names:tc:opendocument:xmlns:office:1.0",
      "text": "urn:oasis:names:tc:opendocument:xmlns:text:1.0", "calcext": "urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0"}
q = lambda ns, t: "{%s}%s" % (NS[ns], t)
LINHA, CELULA, COBERTA = q("table", "table-row"), q("table", "table-cell"), q("table", "covered-table-cell")
REP_L, REP_C = q("table", "number-rows-repeated"), q("table", "number-columns-repeated")


def _pais(raiz):
    return {f: p for p in raiz.iter() for f in p}


def _partir(el, pai, rep_attr, antes):
    """Parte um elemento repetido (n vezes) em: antes, 1 (o pedido) e o resto. Devolve o do meio."""
    n = int(el.get(rep_attr, "1"))
    if n == 1:
        return el
    idx = list(pai).index(el)
    novos = []
    if antes:
        a = copy.deepcopy(el); a.set(rep_attr, str(antes)) if antes > 1 else a.attrib.pop(rep_attr, None); novos.append(a)
    meio = copy.deepcopy(el); meio.attrib.pop(rep_attr, None); novos.append(meio)
    resto = n - antes - 1
    if resto:
        d = copy.deepcopy(el); d.set(rep_attr, str(resto)) if resto > 1 else d.attrib.pop(rep_attr, None); novos.append(d)
    pai.remove(el)
    for k, x in enumerate(novos):
        pai.insert(idx + k, x)
    return meio


def _linha(tabela, r):
    pais = _pais(tabela)
    conta = 0
    for el in list(tabela.iter(LINHA)):
        n = int(el.get(REP_L, "1"))
        if conta + n > r:
            return _partir(el, pais[el], REP_L, r - conta)
        conta += n
    raise ValueError(idioma.t("A folha do modelo não tem a linha {n}.", n=r + 1))


def _celula(linha, c):
    conta = 0
    for el in list(linha):
        if el.tag not in (CELULA, COBERTA):
            continue
        n = int(el.get(REP_C, "1"))
        if conta + n > c:
            return _partir(el, linha, REP_C, c - conta)
        conta += n
    raise ValueError(idioma.t("A linha do modelo não tem a coluna {n}.", n=c + 1))


def _escrever(tabela, r, c, valor):
    cel = _celula(_linha(tabela, r), c)
    for k in [k for k in cel.attrib if k.split("}")[-1] in ("value", "value-type", "string-value", "date-value", "formula", "boolean-value")]:
        del cel.attrib[k]
    for f in list(cel):
        cel.remove(f)
    if valor is None or valor == "":
        return
    if isinstance(valor, (int, float)) and not isinstance(valor, bool):
        cel.set(q("office", "value-type"), "float"); cel.set(q("office", "value"), format(valor, ".12g"))
        cel.set(q("calcext", "value-type"), "float")
        texto = format(valor, ".12g").replace(".", ",")
    else:
        cel.set(q("office", "value-type"), "string"); cel.set(q("calcext", "value-type"), "string")
        texto = str(valor)
    p = ET.SubElement(cel, q("text", "p")); p.text = texto


def _num_ou_texto(s):
    s = str(s or "").strip()
    return int(s) if re.fullmatch(r"\d{1,15}", s) else s


FORM = "urn:oasis:names:tc:opendocument:xmlns:form:1.0"


def _campo_formulario(tabela, nome, valor, mascara=None):
    """Os campos com máscara do modelo (CPF/CNPJ, número da parcela) são controlos de formulário por cima da célula:
    o que se vê (e o que as macros do SIGEF copiam para a célula) é o valor do controlo, não o da célula."""
    for c in tabela.iter("{%s}formatted-text" % FORM):
        if c.get("{%s}name" % FORM) != nome:
            continue
        c.set("{%s}current-value" % FORM, valor)
        if mascara:
            for pr in c.iter("{%s}property" % FORM):
                n = pr.get("{%s}property-name" % FORM)
                if n in mascara:
                    pr.set(q("office", "string-value"), mascara[n])


def _cpf_cnpj(v):
    """CPF (11 algarismos) ou CNPJ (14) com a pontuação da planilha; None se não for nenhum dos dois."""
    d = re.sub(r"\D", "", str(v or ""))
    if len(d) == 11:
        return f"{d[:3]}.{d[3:6]}.{d[6:9]}-{d[9:]}", None
    if len(d) == 14:
        return f"{d[:2]}.{d[2:5]}.{d[5:8]}/{d[8:12]}-{d[12:]}", {"EditMask": "NNLNNNLNNNLNNNNLNN", "LiteralMask": "  .   .   /    -  ",
                                                                  "HelpText": "Entrada formatada para CNPJ: '__.___.___/____-__'"}
    return None, None


def gerar_ods(imovel, parcelas, destino):
    if not MODELO.is_file():
        raise ValueError(idioma.t("Falta o modelo da planilha do SIGEF (sigef_modelo)."))
    with zipfile.ZipFile(MODELO) as z:
        partes = {n: z.read(n) for n in z.namelist()}
    texto = partes["content.xml"].decode("utf-8")
    raiz_orig = re.search(r"<office:document-content\b[^>]*>", texto).group(0)
    for pref, uri in re.findall(r'xmlns:([\w-]+)="([^"]+)"', raiz_orig):
        ET.register_namespace(pref, uri)
    raiz = ET.fromstring(partes["content.xml"])
    folha = {t.get(q("table", "name")): t for t in raiz.iter(q("table", "table"))}
    ident, per1 = folha["identificacao"], folha["perimetro_1"]
    planilha = next(raiz.iter(q("office", "spreadsheet")))
    vazio_per = copy.deepcopy(per1)
    # identificação
    im = imovel
    for r, v in ((1, im.get("natureza_servico") or "Particular"), (4, im.get("tipo_pessoa") or "Física"), (5, im.get("nome")),
                 (6, im.get("cpf")), (9, im.get("denominacao")), (10, im.get("situacao") or "Imóvel Registrado"),
                 (11, im.get("natureza_area") or "Particular"), (12, _num_ou_texto(im.get("codigo_incra"))),
                 (13, im.get("cns")), (14, _num_ou_texto(im.get("matricula")))):
        _escrever(ident, r, 1, v or "")
    doc, mascara = _cpf_cnpj(im.get("cpf"))
    if doc:
        _escrever(ident, 6, 1, doc)
        _campo_formulario(ident, "fieldCPF", doc, mascara)
    for k, m in enumerate([m.strip() for m in re.split(r"[;\n]", im.get("municipios") or "") if m.strip()]):
        _escrever(ident, 16 + k, 0, m); _escrever(ident, 16 + k, 1, m)
    # uma folha de perímetro por parcela
    anterior = per1
    for i, p in enumerate(parcelas):
        if i == 0:
            t = per1
        else:
            t = copy.deepcopy(vazio_per); t.set(q("table", "name"), f"perimetro_{i + 1}")
            planilha.insert(list(planilha).index(anterior) + 1, t)
        anterior = t
        _campo_formulario(t, "fieldParcelNumber", str(p["numero"]).zfill(3)[-3:])
        _escrever(t, 2, 1, p["nome"]); _escrever(t, 3, 1, p["numero"]); _escrever(t, 4, 1, "Externo"); _escrever(t, 8, 1, "Geográfica")
        for k, l in enumerate(p["linhas"]):
            r, s, c = 11 + k, l["sig"], l["conf"] or {}
            sg = lambda x: round(float(x), 2) if isinstance(x, (int, float)) else ""
            for col, v in enumerate((l["codigo"], gms_planilha(l["lon"], False), sg(s.get("lon")), gms_planilha(l["lat"], True),
                                     sg(s.get("lat")), round(l["h"], 3), sg(s.get("h")), l["metodo"], l["limite"],
                                     c.get("cns") or "", _num_ou_texto(c.get("matricula")), c.get("descritivo") or "")):
                _escrever(t, r, col, v)
    corpo = ET.tostring(raiz, encoding="unicode")
    corpo = re.sub(r"^<office:document-content\b[^>]*>", lambda _: raiz_orig, corpo, count=1)
    partes["content.xml"] = ('<?xml version="1.0" encoding="UTF-8"?>\n' + corpo).encode("utf-8")
    tmp = destino.with_name(destino.name + ".tmp")
    with zipfile.ZipFile(tmp, "w") as z:
        z.writestr(zipfile.ZipInfo("mimetype"), partes.pop("mimetype"), compress_type=zipfile.ZIP_STORED)
        for n, b in partes.items():
            if n.startswith("Thumbnails/"):
                continue
            z.writestr(n, b, compress_type=zipfile.ZIP_DEFLATED)
    tmp.replace(destino)
    return destino


# ---------------------------------------------------------------- memorial descritivo
def _coords(l):
    return f"(Long: {gms_memorial(l['lon'])}, Lat: {gms_memorial(l['lat'])}, Altitude: {_br(l['h'], 3)} m)"


def _texto_conf(c):
    return " | ".join(x for x in (c.get("cns") and f"CNS: {c['cns']}", c.get("matricula") and f"Mat. {c['matricula']}", c.get("descritivo")) if x)


def texto_memorial(p):
    ls, n = p["linhas"], len(p["linhas"])
    cod = lambda l: l["codigo"] or "(sem código)"
    partes = [f"Inicia-se a descrição deste perímetro no vértice {cod(ls[0])}, de coordenadas {_coords(ls[0])}"]
    anterior = object()
    for i, l in enumerate(ls):
        seg = ls[(i + 1) % n]
        conf = l["conf"]
        chave = (conf.get("id") or conf.get("descritivo")) if conf else None
        if conf and chave != anterior:
            partes.append(f", deste segue confrontando com ({_texto_conf(conf)}), com azimute de {azimute_memorial(l['az'])} e distância de {_br(l['dist'], 2)} m")
        else:
            partes.append(f", deste, segue com azimute de {azimute_memorial(l['az'])} e distância de {_br(l['dist'], 2)} m")
        anterior = chave
        if i < n - 1:
            partes.append(f" até o vértice {cod(seg)}, de coordenadas {_coords(seg)}")
        else:
            partes.append(f" até o vértice {cod(seg)}, inicial e final desta descrição.")
    return "".join(partes)


FECHO = ("Todas as coordenadas aqui descritas estão georreferenciadas ao Sistema Geodésico Brasileiro, tendo como datum o "
         "SIRGAS2000. A área foi obtida pelas coordenadas cartesianas locais, referenciada ao Sistema Geodésico Local "
         "(SGL-SIGEF). Todos os azimutes foram calculados pela fórmula do Problema Geodésico Inverso (Puissant). Perímetro e "
         "distâncias foram calculados pelas coordenadas cartesianas geocêntricas.")


def html_memorial(imovel, p, perfil_dados, logo, varias, titulo="MEMORIAL DESCRITIVO"):
    e = lambda s: html.escape(str(s or ""))
    emp, prof = perfil_dados.get("empresa") or {}, perfil_dados.get("profissional") or {}
    municipios = [m.strip() for m in re.split(r"[;\n]", imovel.get("municipios") or "") if m.strip()]
    cidade = re.sub(r"-[A-Z]{2}$", "", municipios[0]).strip() if municipios else ""
    hoje = date.today()
    donos = [x for x in [imovel.get("nome")] + outros_proprietarios(imovel) if x and x.strip()]
    denom = imovel.get("denominacao") or ""
    if varias:
        denom = f"{denom} – {p['nome']}" if denom else p["nome"]
    cab_emp = "".join(f"<p>{e(x)}</p>" for x in [*(emp.get("endereco") or "").splitlines(), emp.get("telefone"), emp.get("email"), emp.get("site")] if x and x.strip())
    return f"""<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Memorial descritivo – {e(denom)}</title>
<style>
  @page {{ size: A4; margin: 18mm 20mm 20mm; }}
  body {{ font: 11pt/1.45 Calibri, "Segoe UI", Arial, sans-serif; color: #111; margin: 0; }}
  table.cab, table.dados {{ width: 100%; border-collapse: collapse; }}
  table.cab td {{ border-bottom: 1px solid #222; padding: 0 0 10px; vertical-align: middle; }}
  table.cab img {{ max-height: 80px; max-width: 220px; }}
  td.emp {{ text-align: right; font: 600 11pt/1.5 "Times New Roman", serif; }}
  td.emp p {{ margin: 0; text-align: right; }}
  p.emp-nome {{ font-size: 17pt; font-weight: 700; }}
  table.dados td {{ width: 50%; vertical-align: top; padding: 12px 10px; border-bottom: 1px solid #222; }}
  table.dados p {{ margin: 0; }}
  .donos {{ display: inline-block; vertical-align: top; }}
  h1 {{ font-size: 12.5pt; text-align: center; margin: 16px 0 10px; letter-spacing: .04em; }}
  .texto {{ text-align: justify; text-indent: 2.5em; margin: 0 0 10px; }}
  .assinatura {{ margin-top: 48px; text-align: center; }}
  .assinatura .linha {{ width: 320px; margin: 36px auto 4px; border-top: 1px solid #111; }}
  .assinatura b {{ display: block; }}
  .assinaturas h2 {{ font-size: 10.5pt; margin: 26px 0 0; text-transform: uppercase; letter-spacing: .04em; }}
  table.ass, table.ass1 {{ width: 100%; border-collapse: collapse; page-break-inside: avoid; }}
  table.ass1 {{ width: 60%; margin: 0 auto; }}
  table.ass1 td {{ vertical-align: top; text-align: center; padding: 40px 14px 6px; font-size: 10pt; }}
  table.ass1 p {{ margin: 0; text-align: center; }}
  table.ass1 p.nome {{ border-top: 1px solid #111; padding-top: 3px; font-weight: 700; }}
  table.ass td {{ width: 50%; vertical-align: top; text-align: center; padding: 40px 14px 6px; font-size: 10pt; page-break-inside: avoid; }}
  table.ass p {{ margin: 0; text-align: center; }}
  table.ass p.nome {{ border-top: 1px solid #111; padding-top: 3px; font-weight: 700; }}
</style></head><body>
<table class="cab"><tr><td>{f'<img src="{logo}" alt="" style="max-height:80px">' if logo else ""}</td><td class="emp" align="right">{f'<p class="emp-nome">{e(emp.get("nome"))}</p>' if emp.get("nome") else ""}{cab_emp}</td></tr></table>
<table class="dados"><tr>
  <td><p><b>Imóvel:</b> {e(denom)}</p><p><b>Município:</b> {e(", ".join(municipios))}</p>{f'<p><b>Comarca:</b> {e(imovel.get("comarca"))}</p>' if imovel.get("comarca") else ""}{f'<p><b>Matrícula:</b> {e(imovel.get("matricula"))}</p>' if imovel.get("matricula") else ""}</td>
  <td><p><b>Área:</b> {_br(p["area"] / 10000, 4)} ha</p><p><b>Perímetro:</b> {_br(p["perimetro"], 2)} m</p><p><b>Proprietário{"s" if len(donos) > 1 else ""}:</b> <span class="donos">{"<br>".join(e(x.strip()) for x in donos)}</span></p></td>
</tr></table>
<h1>{e(titulo)}</h1>
<p class="texto">{e(texto_memorial(p))}</p>{_largura_servidao(p, e)}
<p class="texto">{e(FECHO)}</p>
<div class="assinatura"><div>{e(cidade + ", " if cidade else "")}{hoje.day} de {MESES[hoje.month - 1]} de {hoje.year}</div></div>
{_tabela_assinaturas([(prof.get("nome") or "Responsável técnico", [prof.get("titulo"), prof.get("registro")])], e, so=True)}
{_assinaturas_memorial(imovel, p, donos, e)}
</body></html>"""


def _largura_servidao(p, e):
    """Numa servidão: a largura da faixa (em relação ao eixo)."""
    if not p.get("servidao"):
        return ""
    try:
        esq, dir_ = (float(x) for x in p.get("largura") or [])
    except (TypeError, ValueError):
        return ""
    lado = f"{_br(esq, 2)} m para cada lado do eixo" if abs(esq - dir_) < 1e-9 else f"{_br(esq, 2)} m à esquerda e {_br(dir_, 2)} m à direita do eixo"
    return f'<p class="texto">{e(f"A faixa de servidão tem a largura total de {_br(esq + dir_, 2)} m ({lado}).")}</p>'


def _assinaturas_memorial(imovel, p, donos, e):
    """Linhas de assinatura do(s) proprietário(s) e dos confrontantes da parcela (os que têm CPF/CNPJ ou matrícula;
    estradas e rios não assinam), em duas colunas."""
    dono = [(n.strip(), [f"CPF/CNPJ: {imovel['cpf']}" if i == 0 and imovel.get("cpf") else ""]) for i, n in enumerate(donos)]
    confs, vistos = [], set()
    for l in p["linhas"]:
        c = l.get("conf") or {}
        chave = c.get("id") or c.get("descritivo")
        if chave and chave not in vistos and (c.get("cpf") or c.get("matricula")):
            vistos.add(chave)
            confs.append((c.get("descritivo") or "", [c.get("cpf") and f"CPF/CNPJ: {c['cpf']}", c.get("matricula") and f"Matrícula: {c['matricula']}"]))
    out = ""
    if dono:
        out += f'<h2>Proprietário{"s" if len(dono) > 1 else ""}</h2>' + _tabela_assinaturas(dono, e, so=len(dono) == 1)
    if confs:
        out += f'<h2>Confrontantes</h2>' + _tabela_assinaturas(confs, e)
    return f'<div class="assinaturas">{out}</div>' if out else ""


def _tabela_assinaturas(blocos, e, so=False):
    """[(nome, [linhas])] → tabela de duas colunas (ou uma só, ao centro) com a linha de assinatura por cima do nome."""
    def cel(b):
        if not b:
            return "<td></td>"
        nome, linhas = b
        return f'<td><p class="nome">{e(nome)}</p>' + "".join(f"<p>{e(x)}</p>" for x in linhas if x) + "</td>"
    if so:
        return f'<table class="ass1" align="center" width="60%"><tr>{cel(blocos[0])}</tr></table>'
    filas = [blocos[k:k + 2] for k in range(0, len(blocos), 2)]
    return "".join(f'<table class="ass"><tr>{cel(f[0])}{cel(f[1] if len(f) > 1 else None)}</tr></table>' for f in filas)


# ---------------------------------------------------------------- exportar
def exportar(pedido):
    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    try:
        imovel, parcelas, avisos = preparar(pid)
    except ValueError as e:
        return 400, {"erro": str(e)}
    # só as parcelas escolhidas (Ctrl + clique na página); os nomes dos arquivos continuam os de sempre
    varias, total = len(parcelas) > 1, len(parcelas)
    posicao = {p.get("id"): i + 1 for i, p in enumerate(parcelas)}
    pedidas = pedido.get("parcelas")
    if not pedidas and any(p.get("atual") for p in parcelas):
        pedidas = [p["id"] for p in sem_situacao_atual(parcelas)]
        total = len(pedidas)                        # "todas" = todas menos a situação atual (nomes de sempre)
    if pedidas:
        fora = tuple(f"{p['nome']}: " for p in parcelas if p.get("id") not in pedidas)
        avisos = [a for a in avisos if not (fora and a.startswith(fora))]          # os avisos das outras parcelas não interessam
        parcelas = [p for p in parcelas if p.get("id") in pedidas]
        if not parcelas:
            return 400, {"erro": idioma.t("Nenhuma das parcelas escolhidas tem 3 vértices ou mais.")}
    parte = len(parcelas) < total                  # só uma parte: a planilha leva os nomes delas
    pasta = projeto_dados.pasta_saidas(pid) / "SIGEF"
    pasta.mkdir(parents=True, exist_ok=True)
    base = _slug(imovel.get("denominacao") or imovel.get("matricula") or "imovel")
    feitos = []
    if pedido.get("ods", True):
        nome_ods = base + ("_parcelas_" + "_".join(str(posicao[p["id"]]) for p in parcelas)[:60] if parte else "") + "_SIGEF.ods"
        try:
            feitos.append(str(gerar_ods(imovel, parcelas, pasta / nome_ods)))
        except PermissionError:
            return 409, {"erro": idioma.t("Não consegui gravar a planilha: está aberta noutro programa?")}
    if pedido.get("memorial", True):
        import perfil
        import voos_relatorio

        dados_perfil, logo = perfil.ler(), perfil.logo_data_url()
        for p in parcelas:
            nome = base + (f"_{_slug(p['nome'])}" if varias else "") + "_memorial"
            arq = pasta / f"{nome}.html"
            arq.write_text(html_memorial(imovel, p, dados_perfil, logo, varias), "utf-8")
            feitos.append(str(arq))
            if pedido.get("docx", True):                    # para pequenas alterações no Word
                import sigef_documentos
                erro = sigef_documentos.converter_pelo_word(arq, pasta / f"{nome}.docx", 16)
                if erro:
                    avisos.append(idioma.t("Memorial em .docx de {nome}: {erro}", nome=p['nome'], erro=erro))
                else:
                    feitos.append(str(pasta / f"{nome}.docx"))
            if pedido.get("pdf", True):
                erro = voos_relatorio.html_para_pdf(arq, pasta / f"{nome}.pdf")
                if erro:
                    avisos.append(idioma.t("PDF de {nome}: {erro} (ficou o HTML).", nome=p['nome'], erro=erro))
                else:
                    feitos.append(str(pasta / f"{nome}.pdf"))
        # caminhos de servidão (opcionais): um memorial cada, como uma parcela mas sem confrontantes nem códigos do INCRA
        import sigef_servidao
        try:
            servs = sigef_servidao.servidoes(pid)
        except ValueError as e:
            servs = []
            avisos.append(str(e))
        if pedidas:
            servs = [sv for sv in servs if sv.get("parcela") in pedidas]
        for sv in servs:
            nome = base + f"_{_slug(sv['nome'])}_memorial"
            arq = pasta / f"{nome}.html"
            arq.write_text(html_memorial(imovel, sv, dados_perfil, logo, True, "MEMORIAL DESCRITIVO – SERVIDÃO DE PASSAGEM"), "utf-8")
            feitos.append(str(arq))
            if pedido.get("docx", True):
                import sigef_documentos
                erro = sigef_documentos.converter_pelo_word(arq, pasta / f"{nome}.docx", 16)
                if erro:
                    avisos.append(idioma.t("Memorial em .docx de {nome}: {erro}", nome=sv['nome'], erro=erro))
                else:
                    feitos.append(str(pasta / f"{nome}.docx"))
            if pedido.get("pdf", True):
                erro = voos_relatorio.html_para_pdf(arq, pasta / f"{nome}.pdf")
                if erro:
                    avisos.append(idioma.t("PDF de {nome}: {erro} (ficou o HTML).", nome=sv['nome'], erro=erro))
                else:
                    feitos.append(str(pasta / f"{nome}.pdf"))
    plantas = []
    if pedido.get("planta"):
        import sigef_planta
        import sigef_servidao

        try:
            servs_planta = sigef_servidao.servidoes(pid)
        except ValueError:
            servs_planta = []
        grupos = [(p, base + (f"_{_slug(p['nome'])}" if varias else "") + "_planta.dxf", [p.get("id")]) for p in parcelas]
        if pedido.get("juntar") and len(parcelas) > 1:     # todas (ou as escolhidas) numa só folha
            grupos = [(sigef_planta.juntar_parcelas(parcelas), base + ("_parcelas_" + "_".join(str(posicao[p["id"]]) for p in parcelas)[:60]
                                                                         if parte else "_conjunto") + "_planta.dxf", [p.get("id") for p in parcelas])]
        for p, nome, ids_g in grupos:
            try:
                info = sigef_planta.gerar(pid, imovel, p, pasta / nome, varias, pdf=pedido.get("pdf", True),
                                          servidoes=[sv for sv in servs_planta if sv.get("parcela") in ids_g])
            except PermissionError:
                return 409, {"erro": idioma.t("Não consegui gravar {nome}: está aberta no CAD?", nome=nome)}
            feitos.append(str(pasta / nome))
            if info.get("pdf"):
                feitos.append(info["pdf"])
            plantas.append(f"{p['nome']}{' numa só folha' if p.get('_partes') else ''}: folha {info['folha']}, escala 1:{info['escala']}")
            avisos += info.get("avisos", [])
    return 200, {"pasta": str(pasta), "arquivos": feitos, "avisos": avisos, "plantas": plantas}


def _chave_planta_layout(o):
    """Que parcela(s) um layout da planta mostra: o id da parcela ou os ids juntos (várias parcelas numa folha)."""
    return "+".join(sorted(str(x) for x in o["parcelas"])) if o.get("parcelas") else o.get("parcela")


def planta_layout(pedido):
    """A planta de cada parcela (ou só das pedidas) como layout editável na página Layout."""
    import tempfile
    import layout
    import sigef_planta
    import sigef_planta_pdf
    import sigef_planta_layout
    import sigef_servidao

    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    try:
        imovel, parcelas, avisos = preparar(pid)
    except ValueError as e:
        return 400, {"erro": str(e)}
    pedidas = pedido.get("parcelas")
    existentes = {}                                 # parcela → layout a atualizar, sem perder as edições
    if pedido.get("atualizar"):                     # um layout dado (botão da página Layout)
        c, r = layout.ler({"projeto": pid, "id": pedido["atualizar"]})
        if c != 200:
            return c, r
        if (r["layout"].get("origem") or {}).get("tipo") != "sigef_planta":
            return 400, {"erro": idioma.t("Esse layout não é uma planta do SIGEF.")}
        o = r["layout"]["origem"]
        pedidas = o.get("parcelas") or [o.get("parcela")]
        if o.get("parcelas"):                       # layout com várias parcelas numa folha
            pedido = {**pedido, "juntar": True}
        existentes[_chave_planta_layout(o)] = r["layout"]["id"]
    elif pedido.get("atualizar_existentes"):        # o mais recente de cada parcela (botão do SIGEF)
        for l in reversed(layout.listar({"projeto": pid})[1].get("layouts", [])):
            o = l.get("origem") or {}
            if o.get("tipo") == "sigef_planta":
                existentes[_chave_planta_layout(o)] = l["id"]
    if not pedidas:
        parcelas_s, avisos = sem_situacao_atual(parcelas, avisos)
        pedidas = [p["id"] for p in parcelas_s] if len(parcelas_s) < len(parcelas) else None
    escolhidas = [p for p in parcelas if not pedidas or p.get("id") in pedidas]
    if pedidas:                                     # os avisos das outras parcelas não interessam
        fora = tuple(f"{p['nome']}: " for p in parcelas if p not in escolhidas)
        avisos = [a for a in avisos if not (fora and a.startswith(fora))]
    if pedido.get("atualizar") and not escolhidas:
        return 404, {"erro": idioma.t("A parcela desse layout já não existe no SIGEF.")}
    resumos = {}
    try:
        servs = sigef_servidao.servidoes(pid)
    except ValueError:
        servs = []
    ids = []
    grupos = [(p, [p.get("id")]) for p in escolhidas]
    if pedido.get("juntar") and len(escolhidas) > 1:   # todas (ou as escolhidas) num só layout
        grupos = [(sigef_planta.juntar_parcelas(escolhidas), [p.get("id") for p in escolhidas])]
    with tempfile.TemporaryDirectory(prefix="vertice_layout_", ignore_cleanup_errors=True) as tmp:
        for p, ids_g in grupos:
            ch = _chave_planta_layout({"parcela": ids_g[0]} if len(ids_g) == 1 else {"parcelas": ids_g})
            atual = layout.ler({"projeto": pid, "id": existentes[ch]})[1].get("layout") if ch in existentes else None
            # escala do desenho escolhida no layout: None = a do SIGEF; 0 = automática; N = 1:N (fica guardada no layout)
            esc_pedida = pedido.get("escala") if "escala" in pedido else ((atual or {}).get("origem") or {}).get("escala_pedida")
            im_p = imovel
            if esc_pedida is not None:
                try:
                    esc_pedida = max(0, int(str(esc_pedida).split(":")[-1].replace(".", "") or 0))
                except ValueError:
                    esc_pedida = None
            cfg = imovel.get("planta") if isinstance(imovel.get("planta"), dict) else {}
            if esc_pedida is not None:
                im_p = {**imovel, "planta": {**cfg, "escala": esc_pedida or ""}}
            if atual is not None and atual.get("folha") in sigef_planta.FOLHAS:     # a folha do layout manda (pode ter sido trocada lá)
                im_p = {**im_p, "planta": {**(im_p.get("planta") or {}), "folha": atual["folha"]}}
            info = sigef_planta.gerar(pid, im_p, p, Path(tmp) / f"planta{len(ids)}.dxf", len(parcelas) > 1, pdf=False,
                                      servidoes=[sv for sv in servs if sv.get("parcela") in ids_g])
            doc, W, H, para_papel, s = info["_folha"]
            nova = sigef_planta_pdf.elementos_da_folha(doc, W, H, para_papel, s)
            origem = {"tipo": "sigef_planta", "parcela": p.get("id"), **({"parcelas": ids_g} if len(ids_g) > 1 else {}),
                      "escala": info["escala"], "folha": info["folha"],
                      "escala_pedida": esc_pedida, "base": sigef_planta_layout.para_base(nova)}
            if atual is not None:
                ant = atual.get("origem") or {}
                base = ant.get("base") or sigef_planta_layout.para_base(nova)    # layouts antigos, sem base: tudo o que difere é edição
                mudou_esc = ant.get("escala") and ant.get("escala") != info["escala"]
                elems, meus, resumo = sigef_planta_layout.juntar(base, atual.get("elementos") or [], nova,
                                                                 ("desenho", "quadricula", "escala") if mudou_esc else ())
                folha = atual.get("folha") if ant.get("folha") and atual.get("folha") != ant.get("folha") else info["folha"]
                lay = {**atual, "folha": folha, "elementos": elems + meus, "origem": origem}
                if not ant.get("base"):
                    avisos.append(idioma.t("Este layout é anterior à atualização automática: o que difere da planta de agora conta como editado."))
                resumos[p["nome"]] = resumo
            else:
                nome_l = p["nome"] if len(ids_g) == 1 else f"{p['nome']} ({', '.join(q['nome'] for q in p['_partes'])})"
                lay = {"id": "", "nome": f"Planta – {nome_l[:90]}", "folha": info["folha"], "orientacao": "paisagem",
                       "elementos": nova, "origem": origem}
            ids.append(layout.gravar_layout(pid, lay)["id"])
            avisos += info.get("avisos", [])
    return 200, {"layouts": ids, "avisos": avisos, "atualizados": resumos}


def abrir(pedido):
    import os

    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    pasta = projeto_dados.pasta_saidas(pid) / "SIGEF"
    if pedido.get("pasta") == "SIG-RI":
        pasta = pasta / "SIG-RI"
    alvo = Path(str(pedido.get("arquivo") or ""))
    if pedido.get("arquivo"):
        if alvo.parent.resolve() != pasta.resolve() or not alvo.is_file():
            return 400, {"erro": idioma.t("Arquivo inválido.")}
    else:
        alvo = pasta
    if not alvo.exists():
        return 404, {"erro": idioma.t("Ainda não há saídas do SIGEF.")}
    if os.name == "nt":
        os.startfile(alvo)
    return 200, {"ok": True}
