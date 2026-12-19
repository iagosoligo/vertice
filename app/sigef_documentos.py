r"""sigef_documentos.py — SIGEF: documentos do imóvel (requerimentos, declarações) a partir de modelos Word.

Os modelos são .docx normais com campos {{assim}} no texto (ex.: {{proprietario.nome}}, {{area}}, {{rt.registro}});
ficam em %APPDATA%\Vertice\modelos_documentos\ (fora do programa: são do escritório; editam-se no Word e podem
acrescentar-se outros). Ao gerar, cada campo troca-se pelo valor do imóvel, da parcela escolhida, dos dados para
documentos e do responsável técnico (⚙ perfil), mantendo a formatação do texto à volta. O Word às vezes parte um
{{campo}} em vários pedaços (ao corrigir ortografia, por exemplo): a troca é feita no texto do parágrafo inteiro, por
isso continua a funcionar. Saem em <saídas>\SIGEF\Documentos\ (.docx e, se pedido, PDF pelo Word instalado).
Rotas: /api/sigef/documentos/modelos, /api/sigef/documentos/gerar, /api/sigef/documentos/pasta.
"""
import html
import idioma
import re
import subprocess
import zipfile
from datetime import date
from pathlib import Path

import projeto_dados
import sigef

PASTA_MODELOS = sigef.PASTA_UTILIZADOR / "modelos_documentos"
MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]
RE_CAMPO = re.compile(r"\{\{\s*([A-Za-z0-9_.]+)\s*\}\}")
PARTES_XML = re.compile(r"word/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$")

# campo → descrição (aparece na lista de campos da página, traduzida; dentro do documento fica em pt-BR)
nt = lambda frase: frase                              # só marca a frase para o extrator dos idiomas
CAMPOS = {
    "proprietario.nome": nt("Nome do proprietário (detentor)"), "proprietario.cpf": nt("CPF/CNPJ do proprietário"),
    "proprietario.rg": nt("RG"), "proprietario.nacionalidade": nt("Nacionalidade"), "proprietario.estado_civil": nt("Estado civil"),
    "proprietario.profissao": nt("Profissão"), "proprietario.pai": nt("Nome do pai"), "proprietario.mae": nt("Nome da mãe"),
    "proprietario.endereco": nt("Residência (ex.: Bairro Correntes, Município de Munhoz, Estado de Minas Gerais)"),
    "outros_proprietarios": nt("Outros proprietários (separados por vírgula)"),
    "denominacao": nt("Denominação do imóvel"), "matricula": nt("Matrícula"), "cns": nt("CNS do cartório"),
    "codigo_incra": nt("Código do imóvel (SNCR/INCRA)"), "comarca": nt("Comarca"), "art": nt("ART"),
    "tipo_imovel": nt("Rural ou Urbano"), "finalidade": nt("Finalidade (ex.: Retificação de Área)"),
    "rua": nt("Rua / logradouro (ex.: Zona Rural)"), "bairro": nt("Bairro"), "cidade": nt("Município do imóvel"), "uf": nt("UF"),
    "parcela": nt("Nome da parcela"), "area": nt("Área medida (ha no rural, m² no urbano)"), "area_ha": nt("Área medida em ha"),
    "area_m2": nt("Área medida em m²"), "perimetro": nt("Perímetro (m)"), "area_registrada": nt("Área registrada na matrícula"),
    "diferenca": nt("Diferença de área (medida − registrada)"), "aumento_diminuicao": nt("AUMENTO ou DIMINUIÇÃO"),
    "valor": nt("Valor do imóvel (R$)"), "confinante_publico": nt("Confinante público (rua, estrada…)"),
    "confrontantes": nt("Confrontantes da parcela (separados por ;)"),
    "rt.nome": nt("Responsável técnico: nome"), "rt.titulo": nt("Título (ex.: Engenheiro Agrimensor)"),
    "rt.registro": nt("Registo profissional (ex.: CREA 432507MG)"), "rt.cpf": nt("CPF do RT"), "rt.rg": nt("RG do RT"),
    "rt.nacionalidade": nt("Nacionalidade do RT"), "rt.endereco": nt("Endereço do RT"),
    "cidade_assinatura": nt("Cidade onde se assina"), "data_extenso": nt("Data por extenso (ex.: 10 de março de 2026)"),
    "data": nt("Data (dd/mm/aaaa)"), "empresa.nome": nt("Empresa"), "empresa.endereco": nt("Endereço da empresa"),
    "empresa.telefone": nt("Telefone da empresa"), "empresa.email": nt("Email da empresa"),
}


# ---------------------------------------------------------------- trocar texto num .docx sem estragar a formatação
_RE_PAR = re.compile(r"<w:p[ >].*?</w:p>", re.S)
_RE_T = re.compile(r"<w:t(?:\s[^>]*)?>([^<]*)</w:t>|<w:t\s*/>")


def trocar_no_xml(xml, trocas):
    """trocas(texto do parágrafo) → [(início, fim, novo)] sem sobreposições. O texto novo vai para o pedaço (w:t) onde
    a troca começa (fica com a formatação desse pedaço); o resto do texto antigo sai dos pedaços seguintes."""
    def num_par(m):
        par = m.group(0)
        segs = [(t.start(), t.end(), html.unescape(t.group(1) or "")) for t in _RE_T.finditer(par)]
        if not segs:
            return par
        texto = "".join(s[2] for s in segs)
        lista = sorted(trocas(texto) or [], key=lambda t: t[0])
        if not lista:
            return par
        dono = [k for k, s in enumerate(segs) for _ in s[2]]
        novos, pos = [""] * len(segs), 0
        for ini, fim, novo in lista:
            if ini < pos:
                continue
            for i in range(pos, ini):
                novos[dono[i]] += texto[i]
            alvo = dono[ini] if ini < len(dono) else len(segs) - 1
            novos[alvo] += novo
            pos = fim
        for i in range(pos, len(texto)):
            novos[dono[i]] += texto[i]
        saida, ultimo = [], 0
        for (ini, fim, _), t in zip(segs, novos):
            saida.append(par[ultimo:ini])
            saida.append(f'<w:t xml:space="preserve">{html.escape(t, quote=False)}</w:t>')
            ultimo = fim
        saida.append(par[ultimo:])
        return "".join(saida)
    return _RE_PAR.sub(num_par, xml)


def trocar_no_docx(origem, destino, trocas):
    """Copia o .docx trocando o texto nas partes com texto (corpo, cabeçalhos, rodapés, notas)."""
    with zipfile.ZipFile(origem) as zi, zipfile.ZipFile(destino, "w", zipfile.ZIP_DEFLATED) as zo:
        for item in zi.infolist():
            dados = zi.read(item.filename)
            if PARTES_XML.search(item.filename):
                dados = trocar_no_xml(dados.decode("utf-8"), trocas).encode("utf-8")
            zo.writestr(item, dados)


def campos_do_docx(arq):
    achados = set()
    with zipfile.ZipFile(arq) as z:
        for n in z.namelist():
            if PARTES_XML.search(n):
                x = z.read(n).decode("utf-8")
                for par in _RE_PAR.findall(x):
                    t = "".join(html.unescape(s.group(1) or "") for s in _RE_T.finditer(par))
                    achados.update(m.group(1) for m in RE_CAMPO.finditer(t))
    return sorted(achados)


# ---------------------------------------------------------------- valores dos campos
def _br(v, casas):
    s = f"{v:,.{casas}f}"
    return s.replace(",", "X").replace(".", ",").replace("X", ".")


def _num(t):
    """Número escrito à brasileira, tolerando a unidade e espaços: "05,6979ha", "1.234,5 m²", "25.2371"."""
    s = re.sub(r"[^0-9,.\-]", "", str(t or "").replace("²", ""))
    if not s:
        return None
    if "," in s:                                   # vírgula decimal: os pontos são de milhar
        s = s.replace(".", "").replace(",", ".")
    elif s.count(".") == 1 and len(s.split(".")[1]) != 3:   # "25.2371": ponto decimal
        pass
    else:                                          # "1.234.567": pontos de milhar
        s = s.replace(".", "")
    try:
        return float(s)
    except ValueError:
        return None


def data_extenso(d):
    return f"{d.day:02d} de {MESES[d.month - 1]} de {d.year}"


def valores(pid, indice_parcela=0, quando=None):
    import perfil
    import sigef_saidas

    imovel, parcelas, _ = sigef_saidas.preparar(pid)
    if not parcelas:
        raise ValueError(idioma.t("O imóvel ainda não tem parcelas."))
    por_id = [q for q in parcelas if isinstance(indice_parcela, str) and q.get("id") == indice_parcela]   # o id da parcela ou a posição
    if not por_id and isinstance(indice_parcela, str) and not indice_parcela.isdigit():
        raise ValueError(idioma.t("A parcela escolhida não tem 3 vértices ou mais."))
    p = por_id[0] if por_id else parcelas[min(max(int(indice_parcela or 0) if str(indice_parcela or 0).isdigit() else 0, 0), len(parcelas) - 1)]
    doc = imovel.get("doc") if isinstance(imovel.get("doc"), dict) else {}
    pf = perfil.ler()
    prof, emp = pf.get("profissional") or {}, pf.get("empresa") or {}
    rural = (doc.get("tipo_imovel") or "Rural").lower().startswith("r")
    area = p["area"]
    reg = _num(doc.get("area_registrada"))                  # na unidade do tipo: ha no rural, m² no urbano
    reg_m2 = None if reg is None else (reg * 10000 if rural else reg)
    fmt_area = (lambda m2: f"{_br(m2 / 10000, 4)} ha") if rural else (lambda m2: f"{_br(m2, 2)} m²")
    mun = (imovel.get("municipios") or "").split(";")[0].strip()
    m = re.match(r"^(.*?)[\s\-/]+([A-Za-z]{2})$", mun)
    cidade, uf = (m.group(1).strip(), m.group(2).upper()) if m else (mun, "")
    confs, vistos = [], set()
    for l in p["linhas"]:
        c = l.get("conf") or {}
        chave = c.get("id") or c.get("descritivo")
        if chave and chave not in vistos:
            vistos.add(chave)
            confs.append(" | ".join(x for x in (c.get("descritivo"), c.get("matricula") and f"Matrícula {c['matricula']}") if x))
    quando = quando or date.today()
    v = {
        "proprietario.nome": imovel.get("nome") or "", "proprietario.cpf": imovel.get("cpf") or "",
        "outros_proprietarios": ", ".join(sigef_saidas.outros_proprietarios(imovel)),
        "denominacao": imovel.get("denominacao") or "", "matricula": imovel.get("matricula") or "",
        "cns": imovel.get("cns") or "", "codigo_incra": imovel.get("codigo_incra") or "",
        "comarca": imovel.get("comarca") or doc.get("cidade") or cidade, "art": imovel.get("art") or "",
        "tipo_imovel": doc.get("tipo_imovel") or "Rural", "finalidade": doc.get("finalidade") or "",
        "rua": doc.get("rua") or ("Zona Rural" if rural else ""), "bairro": doc.get("bairro") or "",
        "cidade": doc.get("cidade") or cidade, "uf": doc.get("uf") or uf,
        "parcela": p["nome"], "area": fmt_area(area), "area_ha": f"{_br(area / 10000, 4)} ha", "area_m2": f"{_br(area, 2)} m²",
        "perimetro": f"{_br(p['perimetro'], 2)} m",
        "area_registrada": fmt_area(reg_m2) if reg_m2 is not None else "",
        "diferenca": fmt_area(abs(area - reg_m2)) if reg_m2 is not None else "",
        "aumento_diminuicao": ("AUMENTO" if area >= reg_m2 else "DIMINUIÇÃO") if reg_m2 is not None else "",
        "valor": doc.get("valor") or "", "confinante_publico": doc.get("confinante_publico") or "",
        "confrontantes": "; ".join(confs),
        "rt.nome": prof.get("nome") or "", "rt.titulo": prof.get("titulo") or "", "rt.registro": prof.get("registro") or "",
        "rt.cpf": prof.get("cpf") or "", "rt.rg": prof.get("rg") or "", "rt.nacionalidade": prof.get("nacionalidade") or "",
        "rt.endereco": prof.get("endereco") or "",
        "cidade_assinatura": doc.get("cidade_assinatura") or prof.get("cidade") or cidade,
        "data_extenso": data_extenso(quando), "data": quando.strftime("%d/%m/%Y"),
        "empresa.nome": emp.get("nome") or "", "empresa.endereco": emp.get("endereco") or "",
        "empresa.telefone": emp.get("telefone") or "", "empresa.email": emp.get("email") or "",
    }
    for k in ("rg", "nacionalidade", "estado_civil", "profissao", "pai", "mae", "endereco"):
        v[f"proprietario.{k}"] = doc.get(k) or ""
    return v, imovel, p


# ---------------------------------------------------------------- rotas
def _modelos():
    PASTA_MODELOS.mkdir(parents=True, exist_ok=True)
    return sorted((a for a in PASTA_MODELOS.glob("*.docx") if not a.name.startswith("~$")), key=lambda a: a.name.lower())


def listar(pedido):
    lista = []
    for a in _modelos():
        try:
            lista.append({"arquivo": a.name, "nome": a.stem, "campos": campos_do_docx(a)})
        except (zipfile.BadZipFile, KeyError, UnicodeDecodeError):
            lista.append({"arquivo": a.name, "nome": a.stem, "campos": [], "erro": "Não é um .docx válido."})
    out = {"pasta": str(PASTA_MODELOS), "modelos": lista, "campos": {k: idioma.t(v) for k, v in CAMPOS.items()}}
    # com o projeto: os campos que ainda estão sem valor (para a janela pedir antes de gerar) e os valores atuais
    if pedido.get("projeto") and projeto_dados.existe(str(pedido["projeto"])):
        try:
            val, _, _ = valores(str(pedido["projeto"]), pedido.get("parcela") or 0)
            out["vazios"] = sorted(k for k, v in val.items() if not v)
        except ValueError:
            out["vazios"] = []
    return 200, out


def _slug(t):
    import unicodedata
    t = "".join(c for c in unicodedata.normalize("NFD", str(t)) if unicodedata.category(c) != "Mn")
    return re.sub(r"[^A-Za-z0-9]+", "_", t).strip("_")[:60] or "documento"


def _pdf_pelo_word(docx, pdf):
    return converter_pelo_word(docx, pdf, 17)


def converter_pelo_word(origem, destino, formato):
    """Abre `origem` (.docx ou .html) no Word instalado (COM, pelo PowerShell) e grava `destino` no formato do Word
    (16 = .docx, 17 = PDF). Devolve None ou o erro."""
    ps = ("$ErrorActionPreference='Stop'; $w=New-Object -ComObject Word.Application; $w.Visible=$false; $w.DisplayAlerts=0; "
          "try { $d=$w.Documents.Open($env:VDOCX, $false, $true); "
          "if ([int]$env:VFMT -eq 17) { $d.ExportAsFixedFormat($env:VPDF, 17) } else { $d.SaveAs2($env:VPDF, [int]$env:VFMT) }; "
          "$d.Close($false) } finally { $w.Quit() }")
    import os
    docx, pdf = origem, destino
    if Path(pdf).exists():
        try:
            Path(pdf).unlink()
        except PermissionError:
            return f"{Path(pdf).name} está aberto noutro programa"
    env = {**os.environ, "VDOCX": str(docx), "VPDF": str(pdf), "VFMT": str(formato)}
    try:
        r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], env=env, capture_output=True,
                           text=True, timeout=120, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.TimeoutExpired) as e:
        return str(e)
    return None if r.returncode == 0 and Path(pdf).is_file() else (r.stderr or r.stdout or "o Word não respondeu").strip()[:300]


def gerar(pedido):
    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    nomes = [str(x) for x in pedido.get("modelos") or []]
    modelos = {a.name: a for a in _modelos()}
    escolhidos = [modelos[n] for n in nomes if n in modelos]
    if not escolhidos:
        return 400, {"erro": idioma.t("Escolha pelo menos um modelo.")}
    try:
        quando = date.fromisoformat(str(pedido.get("data"))) if pedido.get("data") else date.today()
    except ValueError:
        quando = date.today()
    # várias parcelas de uma vez (escolhidas com Ctrl): um conjunto de documentos por parcela, com o nome dela no arquivo
    refs = [str(x) for x in pedido.get("parcelas") or []] or [pedido.get("parcela") or 0]
    pasta = projeto_dados.pasta_saidas(pid) / "SIGEF" / "Documentos"
    pasta.mkdir(parents=True, exist_ok=True)
    feitos, vazios, desconhecidos, erros_pdf = [], set(), set(), []
    for ref in refs:
        try:
            val, imovel, p = valores(pid, ref, quando)
        except ValueError as e:
            return 400, {"erro": str(e)}
        base = _slug(imovel.get("denominacao") or p["nome"]) + (f"_{_slug(p['nome'])}" if len(refs) > 1 else "")
        r = _gerar_documentos_parcela(escolhidos, val, pasta, base, pedido.get("pdf"), feitos, vazios, desconhecidos, erros_pdf)
        if r:
            return r
    return 200, {"pasta": str(pasta), "feitos": feitos, "vazios": sorted(vazios), "desconhecidos": sorted(desconhecidos),
                 "erros_pdf": erros_pdf, "descricoes": {k: idioma.t(CAMPOS[k]) if k in CAMPOS else k for k in vazios}}


def _gerar_documentos_parcela(escolhidos, val, pasta, base, pdf, feitos, vazios, desconhecidos, erros_pdf):
    """Os modelos escolhidos preenchidos com os valores de uma parcela. Devolve None ou a resposta de erro."""

    def trocas(texto):
        res = []
        for m in RE_CAMPO.finditer(texto):
            k = m.group(1)
            if k not in val:
                desconhecidos.add(k)
                continue
            if not val[k]:
                vazios.add(k)
            res.append((m.start(), m.end(), val[k] or f"[{CAMPOS.get(k, k)}]"))
        return res

    for a in escolhidos:
        destino = pasta / f"{_slug(a.stem)}_{base}.docx"
        try:
            trocar_no_docx(a, destino, trocas)
        except PermissionError:
            return 409, {"erro": idioma.t("Não consegui gravar {nome}: está aberto no Word?", nome=destino.name)}
        feitos.append(destino.name)
        if pdf:
            erro = _pdf_pelo_word(destino, destino.with_suffix(".pdf"))
            if erro:
                erros_pdf.append(f"{destino.name}: {erro}")
            else:
                feitos.append(destino.with_suffix(".pdf").name)
    return None


def abrir_pasta(pedido):
    import os
    alvo = PASTA_MODELOS
    if pedido.get("projeto"):
        alvo = projeto_dados.pasta_saidas(str(pedido["projeto"])) / "SIGEF" / "Documentos"
    alvo.mkdir(parents=True, exist_ok=True)
    os.startfile(str(alvo))      # noqa: S606 — abrir a pasta no Explorador, a pedido do utilizador
    return 200, {"ok": True}


ROTAS = {"/api/sigef/documentos/modelos": listar, "/api/sigef/documentos/gerar": gerar,
         "/api/sigef/documentos/pasta": abrir_pasta}
