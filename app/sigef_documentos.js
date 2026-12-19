// sigef_documentos.js — SIGEF: secção "Documentos" no painel da esquerda: dados que só os requerimentos e as
// declarações pedem (guardados no imóvel, em imovel.doc) e o botão "Gerar documentos…" (modelos .docx com {{campos}},
// preenchidos pelo servidor: sigef_documentos.py). Não mexe no sigef.js: põe a secção depois da do imóvel sempre que o
// painel é redesenhado. Textos em português do Brasil (como o resto da página).
(function () {
  "use strict";
  const P = () => window.SIGEF_PAGINA;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let aberto = false;

  // [chave, rótulo, exemplo, largura (1 = meia linha)]; os exemplos são do que se escreve nos documentos (em
  // português do Brasil, a língua dos documentos), por isso não se traduzem
  const IMOVEL = [
    ["tipo_imovel", IDIOMA.t("Tipo do imóvel"), "", 1], ["finalidade", IDIOMA.t("Finalidade"), "Retificação de Área", 1],
    ["area_registrada", IDIOMA.t("Área registrada na matrícula (ha no rural, m² no urbano)"), "25,2371", 2],
    ["rua", IDIOMA.t("Rua / logradouro"), "Zona Rural", 1], ["bairro", IDIOMA.t("Bairro"), "Bom Jardim", 1],
    ["cidade", IDIOMA.t("Município do imóvel"), IDIOMA.t("(do campo Município(s))"), 1], ["uf", "UF", "MG", 1],
    ["valor", IDIOMA.t("Valor do imóvel (R$)"), "1.134.000,00", 1], ["cidade_assinatura", IDIOMA.t("Cidade da assinatura"), IDIOMA.t("(a do ⚙ perfil)"), 1],
    ["confinante_publico", IDIOMA.t("Confinante público (dispensa de anuência)"), "Rua Prefeito …", 2],
  ];
  const DONO = [
    ["rg", "RG", "", 1], ["nacionalidade", IDIOMA.t("Nacionalidade"), "brasileiro", 1],
    ["estado_civil", IDIOMA.t("Estado civil"), "casado", 1], ["profissao", IDIOMA.t("Profissão"), "agricultor", 1],
    ["pai", IDIOMA.t("Nome do pai"), "", 1], ["mae", IDIOMA.t("Nome da mãe"), "", 1],
    ["endereco", IDIOMA.t("Residência"), "Bairro Correntes, Município de Munhoz, Estado de Minas Gerais", 2],
  ];

  // onde se guarda cada campo que a janela "Gerar documentos" pede: imóvel (sigef.json), dados para documentos
  // (imovel.doc) ou ⚙ perfil (profissional/empresa). Os calculados (diferença, aumento/diminuição) vêm da área registrada.
  const IMOVEL_TOPO = { "proprietario.nome": "nome", "proprietario.cpf": "cpf", denominacao: "denominacao", matricula: "matricula",
    cns: "cns", codigo_incra: "codigo_incra", comarca: "comarca", art: "art", outros_proprietarios: "outros" };
  const EXEMPLO = Object.fromEntries([...IMOVEL.map((c) => [c[0], c[2]]), ...DONO.map((c) => ["proprietario." + c[0], c[2]]),
    ["rt.titulo", "Engenheiro Agrimensor"], ["rt.registro", "CREA-MG 432507"]]);
  function destino(k) {
    if (k === "diferenca" || k === "aumento_diminuicao") return { onde: "doc", chave: "area_registrada" };
    if (IMOVEL_TOPO[k]) return { onde: "imovel", chave: IMOVEL_TOPO[k] };
    if (IMOVEL.some((c) => c[0] === k)) return { onde: "doc", chave: k };
    if (k.startsWith("proprietario.") && DONO.some((c) => "proprietario." + c[0] === k)) return { onde: "doc", chave: k.slice(13) };
    if (k.startsWith("rt.")) return { onde: "perfil", grupo: "profissional", chave: k.slice(3) };
    if (k.startsWith("empresa.")) return { onde: "perfil", grupo: "empresa", chave: k.slice(8) };
    return null;
  }

  function campoHtml([k, rot, ex], doc) {
    if (k === "tipo_imovel") return `<label class="campo">${rot}<select data-doc="${k}">${["Rural", "Urbano"].map((t) => `<option value="${t}" ${(doc[k] || "Rural") === t ? "selected" : ""}>${IDIOMA.t(t === "Rural" ? "Rural" : "Urbano")}</option>`).join("")}</select></label>`;
    return `<label class="campo">${rot}<input type="text" data-doc="${k}" value="${esc(doc[k] || "")}" placeholder="${esc(ex)}"${k === "finalidade" ? ' list="doc-finalidades"' : ""}></label>`;
  }
  function linhas(lista, doc) {
    const out = []; let par = [];
    for (const c of lista) {
      if (c[3] === 2) { if (par.length) { out.push(`<div class="linha-campos">${par.join("")}</div>`); par = []; } out.push(campoHtml(c, doc)); continue; }
      par.push(campoHtml(c, doc));
      if (par.length === 2) { out.push(`<div class="linha-campos">${par.join("")}</div>`); par = []; }
    }
    if (par.length) out.push(`<div class="linha-campos">${par.join("")}</div>`);
    return out.join("");
  }

  function secao() {
    const p = P(); if (!p?.estado) return;
    const ancora = document.querySelector('[data-im="municipios"]')?.closest("section");
    if (!ancora || document.getElementById("sec-documentos")) return;
    const doc = p.estado().imovel?.doc || {};
    const s = document.createElement("section");
    s.id = "sec-documentos";
    s.innerHTML = `<h2>${IDIOMA.t("Documentos")}</h2>
      <details class="dobra" ${aberto ? "open" : ""}><summary>${IDIOMA.t("Dados para requerimentos e declarações")}</summary>
        ${linhas(IMOVEL, doc)}
        <div class="subt">${IDIOMA.t("Proprietário (o nome e o CPF são os do detentor, acima)")}</div>
        ${linhas(DONO, doc)}
        <datalist id="doc-finalidades"><option>Retificação de Área</option><option>Georreferenciamento</option><option>Usucapião</option><option>Desmembramento</option><option>Unificação</option></datalist>
      </details>
      <div class="botoes"><button class="mini principal" id="doc-gerar" title="${IDIOMA.t("Requerimentos e declarações a partir dos modelos Word (.docx com {{campos}})")}">${IDIOMA.t("Gerar documentos…")}</button></div>
      <p class="tenue">${IDIOMA.t("O responsável técnico (nome, CPF, RG, CREA, endereço) vem das configurações ⚙.")}</p>`;
    ancora.after(s);
    s.querySelector("details").addEventListener("toggle", (e) => { aberto = e.target.open; });
    s.querySelectorAll("[data-doc]").forEach((i) => i.onchange = () => {
      const st = p.estado(); p.instantaneo();
      st.imovel = { ...st.imovel, doc: { ...(st.imovel.doc || {}), [i.dataset.doc]: i.value.trim() } };
      p.mudou();
    });
    s.querySelector("#doc-gerar").onclick = dialogo;
  }

  async function dialogo() {
    const p = P();
    let info;
    try {
      await window.SIGEF?.gravar?.();                 // os campos vazios leem o imóvel salvo
    } catch (e) { p.aviso(e.message, "erro"); return; }
    // parcelas: uma, as escolhidas com Ctrl na página (um conjunto de documentos por parcela) ou todas
    const parcelas = (p.estado().parcelas || []).filter((q) => (q.vertices || []).length >= 3);
    const esc_ = (p.escolhidas?.() || []).filter((id) => parcelas.some((q) => q.id === id));
    const todas = parcelas.filter((q) => !q.atual).length ? parcelas.filter((q) => !q.atual) : parcelas;   // sem a situação atual
    const idsDe = (v) => (v === "@esc" ? esc_ : v === "@todas" ? todas.map((q) => q.id) : [v]);
    const inicial = esc_.length > 1 ? "@esc" : esc_[0] || todas[0]?.id || "";
    try { info = await p.pedir("/api/sigef/documentos/modelos", { projeto: p.pid, parcela: idsDe(inicial)[0] || 0 }); }
    catch (e) { p.aviso(e.message, "erro"); return; }
    const d = document.createElement("dialog");
    d.style.width = "min(640px, 96vw)";
    const hoje = new Date(); const iso = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`;
    d.innerHTML = `<h2>${IDIOMA.t("Gerar documentos")}</h2>
      ${info.modelos.length ? `<div style="max-height:200px;overflow:auto;margin:4px 0 8px">${info.modelos.map((m, i) => `<label class="check" style="margin:3px 0"><input type="checkbox" data-mod="${i}" ${m.erro ? "disabled" : ""}> ${esc(m.nome)} <span class="tenue">${m.erro ? esc(m.erro) : IDIOMA.t("({n} campos)", { n: m.campos.length })}</span></label>`).join("")}</div>`
        : `<div class="alerta">${IDIOMA.t("Ainda não há modelos na pasta. Coloque lá arquivos .docx com campos como {{proprietario.nome}} ou {{area}} (veja a lista de campos).")}</div>`}
      <div class="linha-campos">
        <label class="campo">${IDIOMA.t("Parcela")}<select id="doc-parcela">${esc_.length > 1 ? `<option value="@esc">${IDIOMA.t("As {n} escolhidas (um conjunto por parcela)", { n: esc_.length })}</option>` : ""}${todas.length > 1 ? `<option value="@todas">${IDIOMA.t("Todas as parcelas ({n}, um conjunto por parcela)", { n: todas.length })}</option>` : ""}${parcelas.map((q) => `<option value="${esc(q.id)}">${esc(q.nome)}${q.atual ? " " + IDIOMA.t("(situação atual)") : ""}</option>`).join("")}</select></label>
        <label class="campo">${IDIOMA.t("Data dos documentos")}<input type="date" id="doc-data" value="${iso}"></label>
      </div>
      <div id="doc-faltam"></div>
      <label class="check"><input type="checkbox" id="doc-pdf"> ${IDIOMA.t("Também em PDF (pelo Word instalado neste computador)")}</label>
      <div id="doc-res" style="margin-top:8px"></div>
      <details class="dobra"><summary>${IDIOMA.t("Lista de campos para os modelos")}</summary>
        <div style="max-height:220px;overflow:auto"><table class="vert" style="width:100%;white-space:normal">${Object.entries(info.campos).map(([k, v]) => `<tr><td style="white-space:nowrap"><code>{{${esc(k)}}}</code></td><td style="white-space:normal">${esc(v)}</td></tr>`).join("")}</table></div>
        <p class="tenue">${esc(IDIOMA.t("Escreva o campo no Word exatamente assim, com as chaves duplas. Pasta dos modelos: {pasta}", { pasta: info.pasta }))}</p>
      </details>
      <div class="botoes" style="justify-content:space-between;margin-top:8px"><button id="doc-modelos">${IDIOMA.t("Abrir pasta dos modelos")}</button>
        <span style="display:flex;gap:6px"><button id="doc-fechar">${IDIOMA.t("Fechar")}</button><button id="doc-ok" class="principal" ${info.modelos.length ? "" : "disabled"}>${IDIOMA.t("Gerar")}</button></span></div>`;
    document.body.appendChild(d);
    d.querySelector("#doc-parcela").value = inicial;
    const q = (x) => d.querySelector(x);
    const fechar = () => { d.close(); d.remove(); };
    q("#doc-fechar").onclick = fechar;
    d.addEventListener("cancel", (e) => { e.preventDefault(); fechar(); });
    // campos sem valor nos modelos marcados: pedem-se aqui (guardam-se no imóvel, nos dados para documentos ou no ⚙)
    let vazios = new Set(info.vazios || []);
    const valoresPedidos = {};
    function faltam() {
      d.querySelectorAll("[data-falta]").forEach((i) => { valoresPedidos[i.dataset.falta] = i.value; });
      const usados = new Set([...d.querySelectorAll("[data-mod]:checked")].flatMap((c) => info.modelos[+c.dataset.mod].campos));
      const pedir = new Map(), outros = [];
      for (const k of usados) {
        if (!vazios.has(k)) continue;
        const dst = destino(k);
        if (!dst) { outros.push(k); continue; }
        const chave = dst.onde === "perfil" ? `${dst.grupo}.${dst.chave}` : `${dst.onde}.${dst.chave}`;
        if (!pedir.has(chave)) pedir.set(chave, { k: dst.chave === "area_registrada" ? "area_registrada" : k, dst });
      }
      const caixa = q("#doc-faltam");
      if (!pedir.size && !outros.length) { caixa.innerHTML = usados.size ? `<div class="alerta ok">${IDIOMA.t("Todos os campos dos modelos marcados têm valor.")}</div>` : ""; return; }
      caixa.innerHTML = `<div class="alerta" style="display:block">
        ${pedir.size ? `${IDIOMA.t("<b>Faltam preencher {n} campo(s)</b> usados nos modelos marcados (ficam salvos para as próximas vezes):", { n: pedir.size })}
        <div class="linha-campos" style="flex-wrap:wrap">${[...pedir].map(([ch, { k, dst }]) => `<label class="campo" style="min-width:45%">${esc(info.campos[k] || k)}${dst.onde === "perfil" ? " <span class=\"tenue\">(⚙)</span>" : ""}
          <input type="text" data-falta="${esc(ch)}" value="${esc(valoresPedidos[ch] || "")}" placeholder="${esc(EXEMPLO[k] || "")}"></label>`).join("")}</div>` : ""}
        ${outros.length ? `<p class="tenue" style="margin:4px 0 0">${IDIOMA.t("Sem valor e sem campo para digitar aqui: {lista}.", { lista: outros.map((k) => esc(info.campos[k] || k)).join("; ") })}</p>` : ""}</div>`;
    }
    async function gravarFaltas() {
      const st = p.estado(), perfil = {}; let im = null;
      d.querySelectorAll("[data-falta]").forEach((i) => {
        const v = i.value.trim(); if (!v) return;
        const [onde, chave] = [i.dataset.falta.slice(0, i.dataset.falta.indexOf(".")), i.dataset.falta.slice(i.dataset.falta.indexOf(".") + 1)];
        if (onde === "profissional" || onde === "empresa") (perfil[onde] ||= {})[chave] = v;
        else {
          im ||= { ...st.imovel, doc: { ...(st.imovel?.doc || {}) } };
          if (onde === "doc") im.doc[chave] = v; else im[chave] = v;
        }
      });
      if (im) { p.instantaneo(); p.estado().imovel = im; p.mudou(); }
      if (Object.keys(perfil).length) {
        const r = await fetch("/api/perfil", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(perfil) });
        const j = await r.json(); if (!r.ok || j.erro) throw new Error(j.erro || IDIOMA.t("Não foi possível salvar o perfil."));
      }
    }
    d.querySelectorAll("[data-mod]").forEach((c) => c.addEventListener("change", faltam));
    q("#doc-parcela").onchange = async () => {
      try { vazios = new Set((await p.pedir("/api/sigef/documentos/modelos", { projeto: p.pid, parcela: idsDe(q("#doc-parcela").value)[0] || 0 })).vazios || []); faltam(); }
      catch (e) { p.aviso(e.message, "erro"); }
    };
    q("#doc-modelos").onclick = () => p.pedir("/api/sigef/documentos/pasta", {}).catch((e) => p.aviso(e.message, "erro"));
    q("#doc-ok").onclick = async () => {
      const modelos = [...d.querySelectorAll("[data-mod]:checked")].map((c) => info.modelos[+c.dataset.mod].arquivo);
      if (!modelos.length) { q("#doc-res").innerHTML = `<div class="alerta">${IDIOMA.t("Escolha pelo menos um modelo.")}</div>`; return; }
      q("#doc-ok").disabled = true; q("#doc-res").innerHTML = `<p class="tenue">${q("#doc-pdf").checked ? IDIOMA.t("Gerando (o PDF pelo Word pode levar alguns segundos por documento)…") : IDIOMA.t("Gerando…")}</p>`;
      try {
        await gravarFaltas();
        await window.SIGEF?.gravar?.();               // os documentos leem o imóvel salvo
        const r = await p.pedir("/api/sigef/documentos/gerar", { projeto: p.pid, modelos, parcelas: idsDe(q("#doc-parcela").value), data: q("#doc-data").value, pdf: q("#doc-pdf").checked });
        q("#doc-res").innerHTML = `<div class="alerta ok">${esc(IDIOMA.t("{n} arquivo(s) em {pasta}:", { n: r.feitos.length, pasta: r.pasta }))}<br>${r.feitos.map(esc).join("<br>")}</div>
          ${r.vazios.length ? `<div class="alerta">${IDIOMA.t("Campos sem valor (ficaram entre colchetes no documento): {lista}.", { lista: r.vazios.map((k) => esc(r.descricoes[k] || k)).join("; ") })}</div>` : ""}
          ${r.desconhecidos.length ? `<div class="alerta">${IDIOMA.t("Campos que o programa não conhece (ficaram como estavam): {lista}.", { lista: r.desconhecidos.map((k) => `{{${esc(k)}}}`).join(", ") })}</div>` : ""}
          ${r.erros_pdf.length ? `<div class="alerta">PDF: ${r.erros_pdf.map(esc).join("<br>")}</div>` : ""}
          <div class="botoes"><button class="mini" id="doc-abrir">${IDIOMA.t("Abrir a pasta")}</button></div>`;
        vazios = new Set(r.vazios); faltam();
        q("#doc-abrir").onclick = () => p.pedir("/api/sigef/documentos/pasta", { projeto: p.pid }).catch((e) => p.aviso(e.message, "erro"));
      } catch (e) {
        q("#doc-res").innerHTML = `<div class="alerta">${esc(e.message)}</div>`;
      } finally { q("#doc-ok").disabled = false; }
    };
    d.showModal();
  }

  let pendente = false;
  new MutationObserver(() => { if (pendente) return; pendente = true; setTimeout(() => { pendente = false; secao(); }, 30); })
    .observe(document.body, { childList: true, subtree: true });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", secao); else secao();
})();
