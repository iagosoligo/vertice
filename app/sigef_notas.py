r"""sigef_notas.py — Notas devolutivas dos cartórios (separador SIGEF, painel "Nota devolutiva": sigef_notas.js).

As notas ficam no sigef.json do projeto (sig.notas: cartório, protocolo, data, prazo, texto e as exigências com o tipo,
o estado e a resposta); aqui só se guarda o ficheiro original da nota (projetos\<id>\sigef_notas\<nota>.<ext>) e se gera o
ofício de resposta (HTML → PDF pelo Edge/Chrome e .docx pelo Word, em saidas\<id>\SIGEF\). Textos do ofício em pt-BR.
Rotas: POST /api/sigef/nota/arquivo, /api/sigef/nota/oficio, /api/sigef/nota/abrir.
"""
import base64
import idioma
import html
import json
import os
import re
from datetime import date
from pathlib import Path

import projeto_dados

MAX_BYTES = 60 * 1024 * 1024
EXTENSOES = (".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".txt")
ESTADOS = {"aberta": "Em andamento", "feita": "Atendida", "nao_aplica": "Não se aplica"}
_ID = re.compile(r"^[A-Za-z0-9_-]{1,40}$")


def _sig(pid):
    arq = projeto_dados.pasta(pid) / "sigef.json"
    try:
        d = json.loads(arq.read_text("utf-8"))
    except (OSError, ValueError):
        d = {}
    return d if isinstance(d, dict) else {}


def _nota(pid, nid):
    return next((n for n in _sig(pid).get("notas") or [] if isinstance(n, dict) and n.get("id") == nid), None)


def guardar_arquivo(pedido):
    """{projeto, nota, nome, dados (base64)} → grava o original da nota; devolve {arquivo} (nome dentro de sigef_notas)."""
    pid, nid = str(pedido.get("projeto") or ""), str(pedido.get("nota") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    ext = os.path.splitext(str(pedido.get("nome") or ""))[1].lower()
    if not _ID.match(nid) or ext not in EXTENSOES:
        return 400, {"erro": idioma.t("Nota ou tipo de ficheiro inválido (PDF, imagem ou texto).")}
    try:
        dados = base64.b64decode(str(pedido.get("dados") or ""))
    except (ValueError, TypeError):
        return 400, {"erro": idioma.t("Ficheiro inválido.")}
    if not dados or len(dados) > MAX_BYTES:
        return 400, {"erro": idioma.t("Ficheiro vazio ou maior que 60 MB.")}
    pasta = projeto_dados.pasta(pid) / "sigef_notas"
    pasta.mkdir(exist_ok=True)
    for velho in pasta.glob(nid + ".*"):            # um original por nota
        velho.unlink(missing_ok=True)
    (pasta / (nid + ext)).write_bytes(dados)
    return 200, {"arquivo": nid + ext}


def abrir(pedido):
    """{projeto, arquivo} → abre o original da nota no programa do Windows."""
    pid, nome = str(pedido.get("projeto") or ""), os.path.basename(str(pedido.get("arquivo") or ""))
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    arq = projeto_dados.pasta(pid) / "sigef_notas" / nome
    if not nome or not arq.is_file():
        return 404, {"erro": idioma.t("O original desta nota não está guardado.")}
    if hasattr(os, "startfile"):
        os.startfile(str(arq))  # noqa: S606 — ficheiro do próprio projeto
    return 200, {"ok": True}


def _data_extenso(d):
    import sigef_saidas
    return f"{d.day} de {sigef_saidas.MESES[d.month - 1]} de {d.year}"


def html_oficio(imovel, nota, perfil_dados, logo, hoje=None):
    """O ofício de resposta à nota: cabeçalho do ⚙ perfil, destinatário, referência, cada exigência com o atendimento,
    os anexos numerados (de todas as exigências), data e assinatura."""
    e = lambda s: html.escape(str(s or ""))
    emp, prof = (perfil_dados or {}).get("empresa") or {}, (perfil_dados or {}).get("profissional") or {}
    hoje = hoje or date.today()
    municipios = [m.strip() for m in re.split(r"[;\n]", imovel.get("municipios") or "") if m.strip()]
    doc = imovel.get("doc") or {}
    cidade = doc.get("cidade_assinatura") or prof.get("cidade") or (re.sub(r"-[A-Z]{2}$", "", municipios[0]).strip() if municipios else "")
    ref = []
    if nota.get("protocolo"):
        ref.append(f"protocolo nº {e(nota['protocolo'])}")
    if nota.get("data"):
        ref.append(f"de {e(nota['data'])}")
    exig, anexos = [], []
    for x in nota.get("exigencias") or []:
        est = x.get("estado") or "aberta"
        resp = (x.get("resposta") or "").strip()
        if est == "nao_aplica":
            atend = f"<b>Não se aplica.</b> {e(resp)}"
        elif resp:
            atend = f"<b>Atendimento:</b> {e(resp)}"
        else:
            atend = "<b>Atendimento:</b> em andamento."
        anexos.extend(a for a in (x.get("anexos") or []) if str(a).strip())
        exig.append(f'<div class="ex"><p class="n">Exigência {e(x.get("n"))}</p><p class="txt">{e(x.get("texto"))}</p><p>{atend}</p></div>')
    cab_emp = "".join(f"<p>{e(x)}</p>" for x in [*(emp.get("endereco") or "").splitlines(), emp.get("telefone"), emp.get("email"), emp.get("site")] if x and x.strip())
    lista_anexos = "".join(f"<p>{i}. {e(a)}</p>" for i, a in enumerate(anexos, 1))
    return f"""<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Resposta à nota devolutiva – {e(imovel.get("denominacao"))}</title>
<style>
  @page {{ size: A4; margin: 18mm 20mm 20mm; }}
  body {{ font: 11pt/1.45 Calibri, "Segoe UI", Arial, sans-serif; color: #111; margin: 0; }}
  table.cab {{ width: 100%; border-collapse: collapse; }}
  table.cab td {{ border-bottom: 1px solid #222; padding: 0 0 10px; vertical-align: middle; }}
  td.emp {{ text-align: right; font: 600 11pt/1.5 "Times New Roman", serif; }}
  td.emp p {{ margin: 0; }}
  p.emp-nome {{ font-size: 17pt; font-weight: 700; }}
  h1 {{ font-size: 12.5pt; text-align: center; margin: 18px 0 12px; letter-spacing: .04em; }}
  .ref p {{ margin: 0; }}
  .texto {{ text-align: justify; margin: 12px 0; }}
  .ex {{ margin: 0 0 12px; page-break-inside: avoid; }}
  .ex p {{ margin: 0 0 3px; text-align: justify; }}
  .ex .n {{ font-weight: 700; }}
  .ex .txt {{ font-style: italic; color: #333; }}
  .anexos p {{ margin: 0; }}
  .assinatura {{ margin-top: 40px; text-align: center; }}
  .assinatura .linha {{ width: 320px; margin: 40px auto 4px; border-top: 1px solid #111; }}
  .assinatura p {{ margin: 0; }}
</style></head><body>
<table class="cab"><tr><td>{f'<img src="{logo}" alt="" style="max-height:80px">' if logo else ""}</td><td class="emp" align="right">{f'<p class="emp-nome">{e(emp.get("nome"))}</p>' if emp.get("nome") else ""}{cab_emp}</td></tr></table>
<h1>RESPOSTA À NOTA DEVOLUTIVA</h1>
<div class="ref">
<p><b>Ao:</b> {e(nota.get("cartorio") or "Oficial do Registro de Imóveis")}</p>
<p><b>Ref.:</b> Nota devolutiva{(" – " + ", ".join(ref)) if ref else ""}</p>
<p><b>Imóvel:</b> {e(imovel.get("denominacao"))}{f" – Matrícula nº {e(imovel.get('matricula'))}" if imovel.get("matricula") else ""}{f" – {e(', '.join(municipios))}" if municipios else ""}</p>
</div>
<p class="texto">Prezado(a) Senhor(a) Oficial,</p>
<p class="texto">Em atenção à nota devolutiva{(" referente ao " + ", ".join(ref)) if ref else ""}, apresentamos abaixo o atendimento de cada uma das exigências formuladas:</p>
{"".join(exig)}
{f'<div class="anexos"><p><b>Documentos anexos:</b></p>{lista_anexos}</div>' if anexos else ""}
<p class="texto">Colocamo-nos à disposição para quaisquer esclarecimentos.</p>
<div class="assinatura"><p>{e(cidade + ", " if cidade else "")}{_data_extenso(hoje)}.</p>
<div class="linha"></div><p><b>{e(prof.get("nome") or "Responsável técnico")}</b></p>{"".join(f"<p>{e(x)}</p>" for x in (prof.get("titulo"), prof.get("registro")) if x)}</div>
</body></html>"""


def oficio(pedido):
    """{projeto, nota, pdf=True, docx=True} → grava o ofício em saidas\\<id>\\SIGEF\\; {feitos: [caminhos], avisos, pasta}."""
    import perfil
    import sigef_saidas

    pid, nid = str(pedido.get("projeto") or ""), str(pedido.get("nota") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    sig = _sig(pid)
    nota = next((n for n in sig.get("notas") or [] if isinstance(n, dict) and n.get("id") == nid), None)
    if not nota:
        return 404, {"erro": idioma.t("Nota não encontrada: salve o SIGEF (Ctrl+S) e tente de novo.")}
    imovel = sig.get("imovel") or {}
    pasta = projeto_dados.pasta_saidas(pid) / "SIGEF"
    pasta.mkdir(parents=True, exist_ok=True)
    base = sigef_saidas._slug(imovel.get("denominacao") or imovel.get("matricula") or "imovel")
    nome = f"{base}_resposta_nota_{sigef_saidas._slug(nota.get('protocolo') or nid)}"
    arq = pasta / f"{nome}.html"
    try:
        arq.write_text(html_oficio(imovel, nota, perfil.ler(), perfil.logo_data_url()), "utf-8")
    except PermissionError:
        return 409, {"erro": idioma.t("Não consegui gravar o ofício: está aberto noutro programa?")}
    feitos, avisos = [str(arq)], []
    if pedido.get("docx", True):
        import sigef_documentos
        erro = sigef_documentos.converter_pelo_word(arq, pasta / f"{nome}.docx", 16)
        if erro:
            avisos.append(idioma.t("Ofício em .docx: {erro}", erro=erro))
        else:
            feitos.append(str(pasta / f"{nome}.docx"))
    if pedido.get("pdf", True):
        import voos_relatorio
        erro = voos_relatorio.html_para_pdf(arq, pasta / f"{nome}.pdf")
        if erro:
            avisos.append(idioma.t("Ofício em PDF: {erro}", erro=erro))
        else:
            feitos.append(str(pasta / f"{nome}.pdf"))
    return 200, {"feitos": feitos, "avisos": avisos, "pasta": str(pasta)}


ROTAS = {"/api/sigef/nota/arquivo": guardar_arquivo, "/api/sigef/nota/oficio": oficio, "/api/sigef/nota/abrir": abrir}
