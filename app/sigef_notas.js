// sigef_notas.js — SIGEF: painel "Nota devolutiva" (botão na barra do mapa). Lê a nota do cartório (PDF/imagem pelo OCR
// do Windows, ou texto colado), parte-a nas exigências (notas_geo.js), mostra para cada uma o que o projeto já tem
// (áreas, confrontantes, pendências, ART…), guarda a resposta, o estado e os anexos e gera o ofício de resposta
// (sigef_notas.py). As notas ficam no sigef.json (sig.notas), gravadas com o resto (Ctrl+S) e com desfazer.
// Nunca mexe no imóvel nem nas parcelas: só em sig.notas. Textos em português do Brasil.
(function () {
  "use strict";
  const PID = new URLSearchParams(location.search).get("projeto");
  const N = window.NOTAS_GEO;
  if (!PID || !N) return;
  const P = () => window.SIGEF_PAGINA;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LOCALE = ["en", "es"].includes(IDIOMA.atual) ? IDIOMA.locale : "pt-BR";   // números como no idioma
  const num = (v, c = 2) => (Number.isFinite(v) ? Number(v).toLocaleString(LOCALE, { minimumFractionDigits: c, maximumFractionDigits: c }) : "—");
  const lerNum = (t) => { const s = String(t ?? "").trim(); if (!s) return NaN; const x = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s; return Number(x); };
  const ESTADOS = { aberta: [IDIOMA.t("Por fazer"), "#ffb74d"], feita: [IDIOMA.t("Respondida"), "#81c784"], nao_aplica: [IDIOMA.t("Não se aplica"), "#90a4ae"] };

  let caixa = null, aberta = false, notaSel = null, exSel = null, aLer = false, fotoTirada = false, adiado = null, ultimaChave = null;
  const sig = () => P().estado();
  const notas = () => { const s = sig(); if (!Array.isArray(s.notas)) s.notas = []; return s.notas; };
  const nota = () => notas().find((n) => n.id === notaSel) || null;
  const exig = () => nota()?.exigencias.find((x) => x.id === exSel) || null;

  // uma alteração do utilizador: instantâneo (para o Ctrl+Z) no começo de cada edição — escrever seguido no mesmo campo
  // é uma edição só (mesma chave); um botão é sempre uma edição nova — depois marcar como mudado
  function alterar(fn, { redesenhar = true, chave = null } = {}) {
    if (!fotoTirada || chave === null || chave !== ultimaChave) { P().instantaneo(); fotoTirada = true; ultimaChave = chave; }
    fn();
    clearTimeout(adiado);
    adiado = setTimeout(() => P().mudou(), 250);
    if (redesenhar) montar();
  }

  /* ---------------------------------------------------------------- caixa */
  function abrir() {
    if (aberta) return fechar();
    window.SIGEF_MATRICULA?.fechar?.();
    aberta = true;
    caixa = document.createElement("div");
    caixa.id = "nota-caixa";
    caixa.style.cssText = "position:absolute;left:12px;top:56px;z-index:6;width:min(860px,95%);max-height:calc(100% - 80px);overflow:auto;padding:10px 12px;"
      + "border:1px solid var(--linha);border-radius:8px;background:var(--superficie, #20252a);box-shadow:0 6px 24px rgba(0,0,0,.4);font-size:var(--t-s, 13px)";
    caixa.addEventListener("focusin", () => { fotoTirada = false; });
    document.getElementById("mapa-caixa").appendChild(caixa);
    document.getElementById("f-nota")?.classList.add("ativo");
    if (!nota()) { const l = notas(); notaSel = l.length ? l[l.length - 1].id : null; }
    montar();
  }
  function fechar() {
    aberta = false; caixa?.remove(); caixa = null;
    document.getElementById("f-nota")?.classList.remove("ativo");
  }

  function montar() {
    if (!caixa) return;
    const n = nota();
    if (n && !n.exigencias.some((x) => x.id === exSel)) exSel = n.exigencias[0]?.id || null;
    const lista = notas();
    const cab = `<h2 style="margin:0 0 6px;display:flex;align-items:center;gap:6px">${IDIOMA.t("Nota devolutiva")}
      ${lista.length > 1 ? `<select id="nt-sel">${lista.map((x) => `<option value="${esc(x.id)}" ${x.id === notaSel ? "selected" : ""}>${esc(rotuloNota(x))}</option>`).join("")}</select>` : ""}
      <span style="flex:1"></span>${n ? `<button class="mini" id="nt-nova" title="${IDIOMA.t("Outra nota (a 2.ª devolução do mesmo processo, por exemplo)")}">${IDIOMA.t("＋ Nota")}</button>
      <button class="mini fantasma" id="nt-apagar" title="${IDIOMA.t("Apagar esta nota (Ctrl+Z desfaz)")}">${IDIOMA.t("Apagar")}</button>` : ""}<button class="mini" id="nt-fechar" title="${IDIOMA.t("Fechar (Esc)")}">✕</button></h2>`;
    caixa.innerHTML = cab + (n ? corpoNota(n) : entrada());
    ligar();
  }
  const rotuloNota = (x) => [x.protocolo ? IDIOMA.t("Prot. {n}", { n: x.protocolo }) : "", x.data, x.cartorio ? x.cartorio.slice(0, 40) : ""].filter(Boolean).join(" · ") || IDIOMA.t("Nota");

  function entrada() {
    return `<p class="tenue" style="margin:4px 0 8px">${IDIOMA.t("Carregue a nota devolutiva do cartório (PDF digitalizado ou foto) ou cole o texto. O Vértice separa as exigências,\n      mostra o que o projeto já tem para cada uma e monta o ofício de resposta.")}</p>
      <div class="botoes"><button class="mini principal" id="nt-pdf" ${aLer ? "disabled" : ""}>${aLer ? IDIOMA.t("Lendo…") : IDIOMA.t("Ler PDF ou imagem…")}</button>
        <input type="file" id="nt-arq" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.bmp" hidden></div>
      <textarea id="nt-texto" rows="10" style="width:100%;margin-top:8px" placeholder="${IDIOMA.t("…ou cole aqui o texto da nota (1) … 2) … 3) …)")}"></textarea>
      <div class="botoes"><button class="mini" id="nt-ler">${IDIOMA.t("Separar as exigências")}</button></div>`;
  }

  function corpoNota(n) {
    const x = exig();
    const faltam = prazoDias(n.prazo);
    const feitas = n.exigencias.filter((e) => e.estado !== "aberta").length;
    return `<div class="linha-campos">
        <label class="campo" style="flex:2">${IDIOMA.t("Cartório")}<input type="text" data-n="cartorio" value="${esc(n.cartorio)}"></label>
        <label class="campo">${IDIOMA.t("Protocolo")}<input type="text" data-n="protocolo" value="${esc(n.protocolo)}"></label>
        <label class="campo">${IDIOMA.t("Data da nota")}<input type="text" data-n="data" value="${esc(n.data)}" placeholder="${IDIOMA.t("dd/mm/aaaa")}"></label>
        <label class="campo" title="${IDIOMA.t("Prazo para responder (à mão: depende do cartório e da lei)")}">${IDIOMA.t("Prazo")}<input type="text" data-n="prazo" value="${esc(n.prazo)}" placeholder="${IDIOMA.t("dd/mm/aaaa")}"></label></div>
      <div class="botoes" style="align-items:center;margin:2px 0 6px">
        <span>${IDIOMA.t("{a}/{b} exigência(s) tratada(s)", { a: feitas, b: n.exigencias.length })}</span>
        ${Number.isFinite(faltam) ? `<span style="color:${faltam < 0 ? "var(--erro,#ff7043)" : faltam <= 5 ? "#ffb74d" : "inherit"}">· ${faltam < 0 ? IDIOMA.t("prazo vencido há {n} dia(s)", { n: -faltam }) : faltam === 0 ? IDIOMA.t("o prazo termina hoje") : IDIOMA.t("faltam {n} dia(s)", { n: faltam })}</span>` : ""}
        <span style="flex:1"></span>
        ${n.arquivo ? `<button class="mini fantasma" id="nt-original" title="${IDIOMA.t("Abrir a nota original")}">${IDIOMA.t("Original")}</button>` : ""}
        ${n.texto ? `<details style="display:inline"><summary class="tenue">${IDIOMA.t("Texto lido")}</summary><textarea readonly rows="8" style="width:100%">${esc(n.texto)}</textarea></details>` : ""}</div>
      <div style="display:grid;grid-template-columns:minmax(200px,34%) 1fr;gap:10px;align-items:start">
        <div><div style="border:1px solid var(--linha);border-radius:6px;max-height:420px;overflow:auto">
          ${n.exigencias.map((e) => `<div class="nt-item" data-ex="${esc(e.id)}" style="padding:6px 8px;cursor:pointer;border-bottom:1px solid var(--linha);${e.id === exSel ? "background:rgba(79,195,247,.14)" : ""}">
            <div style="display:flex;gap:6px;align-items:center"><b>${esc(e.n)}</b><span class="tenue" style="flex:1">${esc(N.TIPOS[e.tipo] || N.TIPOS.outros)}</span>
              <span title="${esc(ESTADOS[e.estado]?.[0])}" style="width:9px;height:9px;border-radius:50%;background:${ESTADOS[e.estado]?.[1] || "#999"}"></span></div>
            <div style="opacity:.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.texto)}</div></div>`).join("")}</div>
          <div class="botoes" style="margin-top:4px"><button class="mini" id="nt-mais">${IDIOMA.t("＋ Exigência")}</button></div></div>
        <div>${x ? detalhe(x) : `<p class="tenue">${IDIOMA.t("Sem exigências.")}</p>`}</div></div>
      <div class="botoes" style="margin-top:10px;border-top:1px solid var(--linha);padding-top:8px">
        <span class="tenue">${IDIOMA.t("O ofício leva cada exigência com a resposta e a lista dos anexos; sai em PDF e Word (saídas do projeto › SIGEF).")}</span><span style="flex:1"></span>
        <button class="mini principal" id="nt-oficio">${IDIOMA.t("Gerar ofício de resposta")}</button></div>
      <div id="nt-feitos"></div>`;
  }

  function detalhe(x) {
    return `<label class="campo">${esc(IDIOMA.t("Exigência {n} (texto da nota)", { n: x.n }))}<textarea data-x="texto" rows="4" style="width:100%">${esc(x.texto)}</textarea></label>
      <div class="linha-campos"><label class="campo">${IDIOMA.t("Tipo")}<select data-x="tipo">${Object.entries(N.TIPOS).map(([k, t]) => `<option value="${k}" ${k === x.tipo ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
        <label class="campo">${IDIOMA.t("Situação")}<select data-x="estado">${Object.entries(ESTADOS).map(([k, [t]]) => `<option value="${k}" ${k === x.estado ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
        <button class="mini fantasma" id="nt-tirar" style="align-self:end" title="${IDIOMA.t("Tirar esta exigência (Ctrl+Z desfaz)")}">${IDIOMA.t("Tirar")}</button></div>
      <div style="margin:6px 0;padding:6px 8px;border:1px solid var(--linha);border-radius:6px;background:rgba(255,255,255,.03)">
        <b>${IDIOMA.t("O que o projeto tem")}</b>${projetoTem(x.tipo)}</div>
      <label class="campo">${IDIOMA.t("Resposta")}<textarea data-x="resposta" rows="4" style="width:100%" placeholder="${IDIOMA.t("O que foi feito / o esclarecimento ao cartório")}">${esc(x.resposta)}</textarea></label>
      <div class="botoes"><button class="mini" id="nt-rascunho" title="${IDIOMA.t("Põe um rascunho de resposta para este tipo de exigência, com os dados do projeto")}">${IDIOMA.t("Usar rascunho")}</button></div>
      <label class="campo">${IDIOMA.t("Anexos desta exigência (um por linha)")}<textarea data-x="anexos" rows="3" style="width:100%" placeholder="Declaração de anuência de …">${esc((x.anexos || []).join("\n"))}</textarea></label>`;
  }

  function prazoDias(t) {
    const m = String(t || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); if (!m) return NaN;
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    return Math.round((new Date(+m[3], +m[2] - 1, +m[1]) - hoje) / 86400000);
  }

  /* ---------------------------------------------------------------- o que o projeto tem */
  const parcelasDoImovel = () => (sig().parcelas || []).filter((p) => !p.atual && p.vertices?.length >= 3);
  function areas() {
    const s = sig(), doc = s.imovel?.doc || {}, urb = /urbano/i.test(doc.tipo_imovel || "");
    const reg = lerNum(doc.area_registrada), regM2 = Number.isFinite(reg) ? (urb ? reg : reg * 10000) : NaN;
    const ps = parcelasDoImovel().map((p) => ({ p, c: P().calculo(p) })).filter((x) => x.c);
    const total = ps.reduce((a, x) => a + x.c.area, 0);
    return { ps, total, regM2, urb };
  }
  const fmtArea = (m2, urb, f = num) => (urb ? `${f(m2)} m²` : `${f(m2 / 10000, 4)} ha`);
  // o rascunho vai para o cartório: números sempre em pt-BR
  const numBR = (v, c = 2) => (Number.isFinite(v) ? Number(v).toLocaleString("pt-BR", { minimumFractionDigits: c, maximumFractionDigits: c }) : "—");
  function confrontantes() {
    const s = sig(), porId = new Map((s.confrontantes || []).map((c) => [c.id, c])), uso = new Map();
    for (const p of parcelasDoImovel()) for (const l of Object.values(p.lados || {})) if (l?.conf && porId.has(l.conf)) {
      const u = uso.get(l.conf) || { c: porId.get(l.conf), lados: 0, parcelas: new Set() };
      u.lados++; u.parcelas.add(p.nome); uso.set(l.conf, u);
    }
    return [...uso.values()];
  }
  function dadosRascunho(tipo) {
    const s = sig(), im = s.imovel || {};
    if (tipo === "area") {
      const a = areas(); if (!a.ps.length) return {};
      const d = Number.isFinite(a.regM2) ? a.total - a.regM2 : NaN;
      return { medida: fmtArea(a.total, a.urb, numBR), registrada: Number.isFinite(a.regM2) ? fmtArea(a.regM2, a.urb, numBR) : "", diferenca: Number.isFinite(d) ? `${d >= 0 ? "+" : "−"}${fmtArea(Math.abs(d), a.urb, numBR)} (${numBR(100 * d / a.regM2, 2)} %)` : "" };
    }
    if (tipo === "anuencia" || tipo === "confrontantes")
      return { lista: confrontantes().map((u) => u.c.descritivo + (u.c.matricula && !/mat/i.test(u.c.descritivo) ? ` – matrícula ${u.c.matricula}` : "")).join("; ") };
    if (tipo === "art") return { art: im.art };
    if (tipo === "certificacao") return { codigo: im.codigo_incra ? `código do imóvel ${im.codigo_incra}` : "" };
    if (tipo === "qualificacao") return { proprietario: im.nome };
    return {};
  }
  function projetoTem(tipo) {
    const s = sig(), im = s.imovel || {}, doc = im.doc || {};
    const falta = (t) => `<span style="color:var(--erro,#ff7043)">${t}</span>`;
    if (tipo === "area") {
      const a = areas();
      if (!a.ps.length) return `<p class="tenue">${IDIOMA.t("Ainda não há parcelas com 3 vértices.")}</p>`;
      const linhas = a.ps.map((x) => `<tr><td>${esc(x.p.nome)}</td><td style="text-align:right">${fmtArea(x.c.area, a.urb)}</td></tr>`).join("");
      const d = Number.isFinite(a.regM2) ? a.total - a.regM2 : NaN;
      return `<table class="vert" style="width:100%;margin-top:4px"><tr><th>${IDIOMA.t("Parcela")}</th><th>${IDIOMA.t("Área no SGL")}</th></tr>${linhas}
        <tr><td><b>${IDIOMA.t("Total medido")}</b></td><td style="text-align:right"><b>${fmtArea(a.total, a.urb)}</b></td></tr>
        <tr><td>${IDIOMA.t("Registrada (Documentos)")}</td><td style="text-align:right">${Number.isFinite(a.regM2) ? fmtArea(a.regM2, a.urb) : falta(IDIOMA.t("não preenchida"))}</td></tr>
        ${Number.isFinite(d) ? `<tr><td>${IDIOMA.t("Diferença")}</td><td style="text-align:right">${d >= 0 ? "+" : "−"}${fmtArea(Math.abs(d), a.urb)} (${num(100 * d / a.regM2, 2)} %)</td></tr>` : ""}</table>
        <p class="tenue" style="margin:4px 0 0">${IDIOMA.t("A descrição da matrícula pode restituir-se no botão \"Matrícula\" para comparar a forma, não só a área.")}</p>`;
    }
    if (tipo === "anuencia" || tipo === "confrontantes") {
      const us = confrontantes();
      if (!us.length) return `<p class="tenue">${IDIOMA.t("Nenhum lado tem confrontante: use a ferramenta Confrontante no mapa.")}</p>`;
      return `<table class="vert" style="width:100%;margin-top:4px"><tr><th>${IDIOMA.t("Confrontante")}</th><th>${IDIOMA.t("Matrícula")}</th><th>CNS</th><th>CPF/CNPJ</th><th>${IDIOMA.t("Lados")}</th></tr>
        ${us.map((u) => `<tr><td>${esc(u.c.descritivo)}</td><td>${u.c.matricula ? esc(u.c.matricula) : falta(IDIOMA.t("falta"))}</td><td>${u.c.cns ? esc(u.c.cns) : falta(IDIOMA.t("falta"))}</td>
          <td>${u.c.cpf ? esc(u.c.cpf) : "—"}</td><td>${u.lados}</td></tr>`).join("")}</table>
        ${doc.confinante_publico ? `<p class="tenue" style="margin:4px 0 0">${esc(IDIOMA.t("Confinante público (dispensa de anuência): {nome}", { nome: doc.confinante_publico }))}</p>` : ""}
        <div class="botoes" style="margin-top:4px"><button class="mini" id="nt-docs" title="${IDIOMA.t("As declarações de anuência pelos modelos Word (secção Documentos)")}">${IDIOMA.t("Gerar documentos…")}</button></div>`;
    }
    if (tipo === "memorial_planta" || tipo === "certificacao") {
      const ps = parcelasDoImovel();
      const pend = ps.map((p) => ({ p, l: P().pendenciasParcela(p) }));
      return `<table class="vert" style="width:100%;margin-top:4px"><tr><th>${IDIOMA.t("Parcela")}</th><th>${IDIOMA.t("Vértices")}</th><th>${IDIOMA.t("Pendências")}</th></tr>
        ${pend.map((x) => `<tr><td>${esc(x.p.nome)}</td><td>${x.p.vertices.length}</td><td>${x.l.length ? falta(x.l.length + " (" + esc(x.l[0].txt) + (x.l.length > 1 ? "…" : "") + ")") : IDIOMA.t("nenhuma")}</td></tr>`).join("")}</table>
        ${tipo === "certificacao" ? `<p style="margin:4px 0 0">${IDIOMA.t("Código do imóvel (SNCR):")} ${im.codigo_incra ? esc(im.codigo_incra) : falta(IDIOMA.t("não preenchido"))}</p>` : ""}
        <div class="botoes" style="margin-top:4px"><button class="mini" data-gerar="memorial">${IDIOMA.t("Gerar memorial")}</button><button class="mini" data-gerar="planta">${IDIOMA.t("Gerar planta")}</button></div>`;
    }
    if (tipo === "art") return `<p style="margin:4px 0 0">${IDIOMA.t("ART do imóvel:")} ${im.art ? esc(im.art) : falta(IDIOMA.t("não preenchida (painel Imóvel)"))}</p>`;
    if (tipo === "ccir_itr") return `<p style="margin:4px 0 0">${IDIOMA.t("Código do imóvel (SNCR/CCIR):")} ${im.codigo_incra ? esc(im.codigo_incra) : falta(IDIOMA.t("não preenchido"))}</p>
      <p class="tenue" style="margin:2px 0 0">${IDIOMA.t("CCIR, ITR e CAR são documentos do proprietário: ponha-os nos anexos.")}</p>`;
    if (tipo === "qualificacao") {
      const campos = [[IDIOMA.t("Nome"), im.nome], ["CPF", im.cpf], ["RG", doc.rg], [IDIOMA.t("Estado civil"), doc.estado_civil], [IDIOMA.t("Profissão"), doc.profissao], [IDIOMA.t("Nacionalidade"), doc.nacionalidade], [IDIOMA.t("Residência"), doc.endereco]];
      return `<table class="vert" style="width:100%;margin-top:4px">${campos.map(([r, v]) => `<tr><td>${r}</td><td>${v ? esc(v) : falta(IDIOMA.t("falta"))}</td></tr>`).join("")}</table>
        <p class="tenue" style="margin:2px 0 0">${IDIOMA.t("Preencha o que falta no painel Imóvel e na secção Documentos.")}</p>`;
    }
    return `<p class="tenue" style="margin:4px 0 0">${IDIOMA.t("Nada do projeto ligado a este tipo.")}</p>`;
  }

  /* ---------------------------------------------------------------- ler a nota */
  function criarNota(texto, extra = {}) {
    const r = N.partirExigencias(texto);
    if (!r.exigencias.length) { P().aviso(IDIOMA.t("Não encontrei exigências neste texto."), "erro"); return null; }
    const id = P().novoId("nota");
    const n = { id, cartorio: r.cabecalho.cartorio, protocolo: r.cabecalho.protocolo, data: r.cabecalho.data, prazo: "", arquivo: "", texto,
      criada: new Date().toISOString().slice(0, 10), ...extra,
      exigencias: r.exigencias.map((e) => ({ id: P().novoId("ex"), n: e.n, texto: e.texto, tipo: N.tipoExigencia(e.texto), estado: "aberta", resposta: "", anexos: [] })) };
    fotoTirada = false;
    alterar(() => { notas().push(n); notaSel = id; exSel = n.exigencias[0].id; });
    P().aviso(IDIOMA.t("{n} exigência(s) separada(s). Confira o texto de cada uma com a nota original. Ctrl+Z desfaz.", { n: n.exigencias.length }), "ok");
    return n;
  }
  async function lerFicheiro(arq) {
    if (!arq) return;
    if (arq.size > 60 * 1024 * 1024) { P().aviso(IDIOMA.t("O arquivo passa de 60 MB."), "erro"); return; }
    aLer = true; montar();
    P().aviso(IDIOMA.t("Lendo {nome} com o reconhecimento de texto do Windows…", { nome: arq.name }));
    try {
      const b64 = await new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = mal; r.readAsDataURL(arq); });
      const r = await P().pedir("/api/sigef/matricula/ocr", { projeto: PID, nome: arq.name, dados: b64 });
      aLer = false;
      const n = criarNota(r.texto);
      if (!n) { montar(); return; }
      try {
        const g = await P().pedir("/api/sigef/nota/arquivo", { projeto: PID, nota: n.id, nome: arq.name, dados: b64 });
        const x = notas().find((y) => y.id === n.id); if (x) { x.arquivo = g.arquivo; P().mudou(); montar(); }
      } catch (e) { P().aviso(IDIOMA.t("A nota foi lida, mas o original não ficou guardado: {erro}", { erro: e.message }), "erro"); }
    } catch (e) { aLer = false; montar(); P().aviso(e.message || String(e), "erro"); }
  }

  /* ---------------------------------------------------------------- ligações */
  function ligar() {
    const q = (s) => caixa.querySelector(s);
    q("#nt-fechar").onclick = fechar;
    const sl = q("#nt-sel"); if (sl) sl.onchange = (e) => { notaSel = e.target.value; exSel = null; montar(); };
    const nv = q("#nt-nova"); if (nv) nv.onclick = () => { notaSel = null; caixa.innerHTML = ""; caixa.innerHTML = `<h2 style="margin:0 0 6px;display:flex">${IDIOMA.t("Nova nota devolutiva")}<span style="flex:1"></span><button class="mini" id="nt-fechar">✕</button></h2>` + entrada(); ligar(); };
    const ap = q("#nt-apagar"); if (ap) ap.onclick = () => {
      if (!confirm(IDIOMA.t("Apagar esta nota e as respostas? (Ctrl+Z desfaz)"))) return;
      fotoTirada = false; alterar(() => { const l = notas(), i = l.findIndex((x) => x.id === notaSel); if (i >= 0) l.splice(i, 1); notaSel = l.length ? l[l.length - 1].id : null; exSel = null; });
    };
    const pdf = q("#nt-pdf"); if (pdf) { pdf.onclick = () => q("#nt-arq").click(); q("#nt-arq").onchange = (e) => lerFicheiro(e.target.files[0]); }
    const ler = q("#nt-ler"); if (ler) ler.onclick = () => criarNota(q("#nt-texto").value);
    const n = nota(); if (!n) return;
    caixa.querySelectorAll("[data-n]").forEach((el) => el.oninput = () => alterar(() => { nota()[el.dataset.n] = el.value.trim(); }, { redesenhar: false, chave: "n:" + el.dataset.n }));
    caixa.querySelectorAll("[data-ex]").forEach((el) => el.onclick = () => { exSel = el.dataset.ex; montar(); });
    caixa.querySelectorAll("[data-x]").forEach((el) => {
      const k = el.dataset.x, ev = el.tagName === "SELECT" ? "onchange" : "oninput";
      el[ev] = () => alterar(() => { const x = exig(); if (x) x[k] = k === "anexos" ? el.value.split("\n").map((t) => t.trim()).filter(Boolean) : el.value; },
        { redesenhar: el.tagName === "SELECT", chave: el.tagName === "SELECT" ? null : `x:${k}:${exSel}` });
    });
    const mais = q("#nt-mais"); if (mais) mais.onclick = () => { fotoTirada = false; alterar(() => { const x = { id: P().novoId("ex"), n: String(nota().exigencias.length + 1), texto: "", tipo: "outros", estado: "aberta", resposta: "", anexos: [] }; nota().exigencias.push(x); exSel = x.id; }); };
    const tirar = q("#nt-tirar"); if (tirar) tirar.onclick = () => { fotoTirada = false; alterar(() => { const l = nota().exigencias, i = l.findIndex((x) => x.id === exSel); if (i >= 0) l.splice(i, 1); exSel = null; }); };
    const ras = q("#nt-rascunho"); if (ras) ras.onclick = () => {
      const x = exig(); if (!x) return;
      const t = N.respostaSugerida(x.tipo, dadosRascunho(x.tipo));
      if (!t) { P().aviso(IDIOMA.t("Não há rascunho para este tipo de exigência.")); return; }
      if (x.resposta && !confirm(IDIOMA.t("Trocar a resposta escrita pelo rascunho?"))) return;
      fotoTirada = false; alterar(() => { x.resposta = t; });
    };
    const docs = q("#nt-docs"); if (docs) docs.onclick = () => { const b = document.getElementById("doc-gerar"); if (b) b.click(); else P().aviso(IDIOMA.t("Abra a secção Documentos no painel da esquerda."), "erro"); };
    caixa.querySelectorAll("[data-gerar]").forEach((b) => b.onclick = () => gerarPeca(b.dataset.gerar));
    const orig = q("#nt-original"); if (orig) orig.onclick = () => P().pedir("/api/sigef/nota/abrir", { projeto: PID, arquivo: n.arquivo }).catch((e) => P().aviso(e.message, "erro"));
    q("#nt-oficio").onclick = gerarOficio;
  }

  function mostrarFeitos(r) {
    const el = caixa?.querySelector("#nt-feitos"); if (!el) return;
    const nome = (f) => f.split(/[\\/]/).pop();
    el.innerHTML = (r.avisos?.length ? `<div class="alerta">${r.avisos.map(esc).join("<br>")}</div>` : "")
      + `<div class="alerta ok">${r.lista.map((f) => `<a href="#" data-arq="${esc(f)}">${esc(nome(f))}</a>`).join("<br>")}</div>`;
    el.querySelectorAll("[data-arq]").forEach((a) => a.onclick = (e) => { e.preventDefault(); P().pedir("/api/sigef/abrir", { projeto: PID, arquivo: a.dataset.arq }).catch((x) => P().aviso(x.message, "erro")); });
  }
  async function gerarPeca(qual) {
    try {
      clearTimeout(adiado); P().mudou();
      await P().gravarSeSujo();
      const r = await P().pedir("/api/sigef/exportar", { projeto: PID, ods: false, memorial: qual === "memorial", planta: qual === "planta" });
      mostrarFeitos({ lista: r.arquivos || [], avisos: r.avisos });
    } catch (e) { P().aviso(e.message || String(e), "erro"); }
  }
  async function gerarOficio() {
    const b = caixa.querySelector("#nt-oficio");
    b.disabled = true; b.textContent = IDIOMA.t("Gerando…");
    try {
      clearTimeout(adiado); P().mudou();
      await P().gravarSeSujo();
      const r = await P().pedir("/api/sigef/nota/oficio", { projeto: PID, nota: notaSel });
      mostrarFeitos({ lista: r.feitos, avisos: r.avisos });
      const abertas = nota()?.exigencias.filter((x) => x.estado === "aberta").length || 0;
      P().aviso(abertas ? IDIOMA.t("Ofício gerado ({n} exigência(s) ainda por fazer: saem como \"em andamento\").", { n: abertas }) : IDIOMA.t("Ofício gerado."), abertas ? "erro" : "ok");
    } catch (e) { P().aviso(e.message || String(e), "erro"); }
    finally { if (b.isConnected) { b.disabled = false; b.textContent = IDIOMA.t("Gerar ofício de resposta"); } }
  }

  /* ---------------------------------------------------------------- ligar à página */
  function iniciar(t = 0) {
    const pr = P(), ref = document.getElementById("f-matricula") || document.getElementById("f-unir") || document.getElementById("f-conf");
    if (!pr || !ref) { if (t < 50) setTimeout(() => iniciar(t + 1), 100); return; }
    if (document.getElementById("f-nota")) return;
    const b = document.createElement("button");
    b.id = "f-nota"; b.textContent = IDIOMA.t("Nota devolutiva");
    b.title = IDIOMA.t("Nota devolutiva do cartório: separar as exigências, ver o que o projeto tem para cada uma e gerar o ofício de resposta");
    b.onclick = abrir;
    ref.after(b);
    window.addEventListener("keydown", (e) => {
      if (!aberta) return;
      if (e.key === "Escape" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) { e.preventDefault(); fechar(); return; }
      // Ctrl+Z / Ctrl+Y fora das caixas de texto: o sig muda de objeto → refazer o painel a partir do novo
      if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key) && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || "")) setTimeout(montar, 0);
    }, true);
    window.SIGEF_NOTAS = { abrir, fechar, criarNota, estado: () => ({ notaSel, exSel }), selecionar(ex) { exSel = ex; montar(); } };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => iniciar()); else iniciar();
})();
