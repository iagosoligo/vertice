// perfil.js — Botão ⚙ na barra de cima (todas as páginas; carregado pelo barra.js): o profissional e a empresa que
// assinam os relatórios (memorial do SIGEF e outros). Grava-se em perfil.py (%APPDATA%\Vertice); tudo em branco por
// omissão. Pode haver vários perfis (outros profissionais, trabalhos para terceiros): escolhe-se o ativo na janela, e o
// nome dele aparece ao lado do ⚙ quando há mais de um. Outras páginas podem abrir a janela com window.PERFIL.abrir().
(function () {
  "use strict";
  if (window.PERFIL) return;
  const marca = document.querySelector("header .marca");
  if (!marca) return;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const css = document.createElement("style");
  css.textContent = `
  .perfil-btn { background: none; border: 0; color: var(--suave, #9aa3ab); font-size: 16px; padding: 2px 6px; cursor: pointer; line-height: 1; }
  .perfil-btn:hover { color: var(--texto, #e6e8ea); }
  #perfil-dlg { border: 1px solid var(--linha, #333); border-radius: 10px; background: var(--superficie, #20252a); color: var(--texto, #e6e8ea); padding: 18px 20px; width: min(560px, 94vw); }
  #perfil-dlg::backdrop { background: rgba(10, 12, 14, .6); }
  #perfil-dlg h2 { margin: 0 0 4px; font-size: 17px; }
  #perfil-dlg h3 { margin: 14px 0 0; font-size: 13px; color: var(--suave, #9aa3ab); text-transform: uppercase; letter-spacing: .04em; }
  #perfil-dlg label { display: block; font-size: 12px; color: var(--suave, #9aa3ab); margin-top: 8px; }
  #perfil-dlg label input, #perfil-dlg label textarea { display: block; width: 100%; margin-top: 3px; font: inherit; }
  #perfil-dlg .duas { display: grid; grid-template-columns: 1fr 1fr; gap: 0 10px; }
  #perfil-dlg .logo { display: flex; gap: 12px; align-items: center; margin-top: 8px; }
  #perfil-dlg .logo img { max-width: 160px; max-height: 70px; background: #fff; border-radius: 4px; padding: 4px; }
  #perfil-dlg .botoes { display: flex; gap: 8px; justify-content: flex-end; margin-top: 16px; }
  #perfil-dlg .perfis { display: flex; gap: 6px; align-items: flex-end; margin-top: 10px; }
  #perfil-dlg .perfis label { flex: 1; margin-top: 0; }
  #perfil-dlg .perfis select { display: block; width: 100%; margin-top: 3px; font: inherit; }
  .perfil-ativo { font-size: 12px; color: var(--suave, #9aa3ab); max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; align-self: center; }
  #perfil-dlg .nota { font-size: 12px; color: var(--tenue, #7d868e); margin: 4px 0 0; }`;
  document.head.appendChild(css);
  const btn = document.createElement("button");
  btn.className = "perfil-btn"; btn.type = "button"; btn.textContent = "⚙";
  btn.title = IDIOMA.t("Configurações: profissional e empresa para os relatórios (memoriais…) e módulos à escolha");
  (marca.nextElementSibling?.classList.contains("sobre-btn") ? marca.nextElementSibling : marca).after(btn);

  // nome do perfil ativo ao lado do ⚙ (só quando há mais de um: com um só, a barra fica como sempre)
  const ativoEl = document.createElement("span");
  ativoEl.className = "perfil-ativo"; ativoEl.hidden = true;
  btn.after(ativoEl);
  function mostrarAtivo(r) {
    const lista = r?.perfis || [], a = lista.find((x) => x.id === r?.ativo);
    ativoEl.hidden = lista.length < 2 || !a;
    ativoEl.textContent = a ? a.rotulo : "";
    ativoEl.title = IDIOMA.t("Perfil ativo nos relatórios (troca-se no ⚙)");
  }
  async function pedirPerfil(corpo) {
    const resp = corpo
      ? await fetch("/api/perfil", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) })
      : await fetch("/api/perfil");
    const j = await resp.json(); if (!resp.ok || j.erro) throw new Error(j.erro || IDIOMA.t("Falha ao guardar."));
    mostrarAtivo(j);
    if (corpo) window.dispatchEvent(new CustomEvent("perfil-mudou", { detail: j }));
    return j;
  }
  pedirPerfil().catch(() => {});

  async function abrir() {
    let r = {};
    try { r = await pedirPerfil(); } catch (e) { /* nada */ }
    const d = document.createElement("dialog"); d.id = "perfil-dlg";
    document.body.appendChild(d);
    const q = (s) => d.querySelector(s);
    const fechar = () => { d.close(); d.remove(); };
    d.addEventListener("cancel", (e) => { e.preventDefault(); fechar(); });
    let logo = "", logoMudou = false, mexeu = false;

    function corpoForm() {
      const corpo = { profissional: {}, empresa: {}, credenciado: q("#perfil-cred").value };
      d.querySelectorAll("[data-g]").forEach((i) => { corpo[i.dataset.g][i.dataset.k] = i.value; });
      if (logoMudou) corpo.logo = logo;
      return corpo;
    }
    // ações sobre a lista (novo, duplicar, ativar, apagar); com alterações por gravar, pergunta antes
    async function acao(corpo) {
      try {
        if (mexeu && confirm(IDIOMA.t("Guardar as alterações deste perfil antes de mudar?"))) await pedirPerfil(corpoForm());
        mostrar(await pedirPerfil(corpo));
      } catch (e) { alert(e.message); mostrar(await pedirPerfil().catch(() => r)); }
    }

    function mostrar(estado) {
      r = estado || {};
      const p = r.perfil || { profissional: {}, empresa: {} };
      const lista = r.perfis || [];
      logo = r.logo_dados || ""; logoMudou = false; mexeu = false;
      const campo = (g, k, rot, ph = "") => `<label>${rot}<input type="text" data-g="${g}" data-k="${k}" value="${esc(p[g]?.[k])}" placeholder="${esc(ph)}"></label>`;
      d.innerHTML = `<h2>${IDIOMA.t("Configurações dos relatórios")}</h2>
      <p class="nota">${IDIOMA.t("Aparecem nos memoriais e nos outros relatórios. Ficam neste computador (pasta do utilizador) e podem ficar em branco.")}</p>
      <div class="perfis"><label>${IDIOMA.t("Perfil")}<select id="perfil-lista">${lista.map((x) => `<option value="${esc(x.id)}"${x.id === r.ativo ? " selected" : ""}>${esc(x.rotulo)}</option>`).join("")}</select></label>
        <button type="button" id="perfil-novo" title="${IDIOMA.t("Perfil novo, em branco (outro profissional, trabalho para terceiros…)")}">${IDIOMA.t("Novo")}</button>
        <button type="button" id="perfil-duplicar" title="${IDIOMA.t("Cópia deste perfil (para mudar só o profissional ou só a empresa)")}">${IDIOMA.t("Duplicar")}</button>
        <button type="button" id="perfil-apagar" ${lista.length < 2 ? "disabled" : ""} title="${IDIOMA.t("Apaga este perfil; a numeração dos vértices do código dele fica guardada")}">${IDIOMA.t("Apagar")}</button></div>
      <p class="nota">${IDIOMA.t("O perfil escolhido é o que vale nos relatórios e nos códigos dos vértices do SIGEF, até se escolher outro.")}</p>
      <h3>${IDIOMA.t("Responsável técnico")}</h3>
      ${campo("profissional", "nome", IDIOMA.t("Nome"))}
      <div class="duas">${campo("profissional", "titulo", IDIOMA.t("Título"), "Engenheiro Agrimensor e Cartógrafo")}${campo("profissional", "registro", IDIOMA.t("Registo profissional"), "CREA-SP: 0000000000")}</div>
      <div class="duas">${campo("profissional", "cpf", "CPF")}${campo("profissional", "rg", IDIOMA.t("RG / documento de identidade"))}</div>
      <div class="duas">${campo("profissional", "nacionalidade", IDIOMA.t("Nacionalidade"), "brasileiro")}${campo("profissional", "cidade", IDIOMA.t("Cidade onde assina os documentos"), "Bueno Brandão")}</div>
      ${campo("profissional", "endereco", IDIOMA.t("Endereço (para os requerimentos)"), "Rua …, nº …, Bairro …, Município de …, Estado")}
      <label title="${IDIOMA.t("Cada código tem a sua numeração de vértices (M, P, V), que nunca se repete")}">${IDIOMA.t("Código de credenciado no INCRA (SIGEF)")}<input type="text" id="perfil-cred" maxlength="4" value="${esc(p.credenciado)}" placeholder="${IDIOMA.t("ABCD")}" style="width:8em;text-transform:uppercase"></label>
      <h3>${IDIOMA.t("Empresa")}</h3>
      ${campo("empresa", "nome", IDIOMA.t("Nome"))}
      <label>${IDIOMA.t("Morada (uma linha por linha do cabeçalho)")}<textarea data-g="empresa" data-k="endereco" rows="3">${esc(p.empresa?.endereco)}</textarea></label>
      <div class="duas">${campo("empresa", "telefone", IDIOMA.t("Telefone"))}${campo("empresa", "email", IDIOMA.t("Email"))}</div>
      ${campo("empresa", "site", IDIOMA.t("Site"))}
      <div class="logo"><img id="perfil-logo-img" alt="" ${logo ? `src="${logo}"` : "hidden"}><span>
        <button type="button" id="perfil-logo-esc">${IDIOMA.t("Escolher logotipo…")}</button> <button type="button" id="perfil-logo-tirar" ${logo ? "" : "hidden"}>${IDIOMA.t("Tirar")}</button>
        <input type="file" id="perfil-logo-arq" accept="image/png,image/jpeg,image/svg+xml,image/webp" hidden></span></div>
      <div class="botoes"><button type="button" id="perfil-modulos" title="${IDIOMA.t("Que separadores aparecem (SIGEF, Layout, Fotogrametria, Voos)")}" style="margin-right:auto">${IDIOMA.t("Módulos…")}</button><button type="button" id="perfil-cancelar">${IDIOMA.t("Cancelar")}</button><button type="button" class="principal" id="perfil-gravar">${IDIOMA.t("Guardar")}</button></div>`;
      const img = q("#perfil-logo-img");
      d.querySelectorAll("input[type=text], textarea").forEach((i) => i.addEventListener("input", () => { mexeu = true; }));
      q("#perfil-lista").onchange = (e) => acao({ acao: "ativar", id: e.target.value });
      q("#perfil-novo").onclick = () => acao({ acao: "novo" });
      q("#perfil-duplicar").onclick = () => acao({ acao: "duplicar" });
      q("#perfil-apagar").onclick = () => {
        const a = lista.find((x) => x.id === r.ativo);
        if (!confirm(IDIOMA.t("Apagar o perfil «{nome}»? A numeração dos vértices do código dele fica guardada.", { nome: a ? a.rotulo : "" }))) return;
        mexeu = false; acao({ acao: "apagar", id: r.ativo });
      };
      q("#perfil-cancelar").onclick = fechar;
      q("#perfil-modulos").onclick = () => { fechar(); window.MODULOS?.abrir(); };
      q("#perfil-logo-esc").onclick = () => q("#perfil-logo-arq").click();
      q("#perfil-logo-arq").onchange = (e) => {
        const f = e.target.files[0]; if (!f) return;
        if (f.size > 3 * 1024 * 1024) { alert(IDIOMA.t("Logotipo grande demais (máx. 3 MB).")); return; }
        const lr = new FileReader();
        lr.onload = () => { logo = lr.result; logoMudou = true; mexeu = true; img.src = logo; img.hidden = false; q("#perfil-logo-tirar").hidden = false; };
        lr.readAsDataURL(f);
      };
      q("#perfil-logo-tirar").onclick = () => { logo = ""; logoMudou = true; mexeu = true; img.hidden = true; q("#perfil-logo-tirar").hidden = true; };
      q("#perfil-gravar").onclick = async () => {
        try { await pedirPerfil(corpoForm()); fechar(); } catch (e) { alert(e.message); }
      };
    }
    mostrar(r);
    d.showModal();
  }
  btn.onclick = abrir;
  window.PERFIL = { abrir, atualizar: () => pedirPerfil().catch(() => {}) };
})();
