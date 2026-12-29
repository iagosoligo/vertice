// saidas.js — Menu "Saídas" na barra de cima: todas as exportações da página num só sítio.
//
// Cada saída aponta para o botão que já existe no painel dela (o código da exportação não muda): ao escolher, o
// menu abre o painel certo e carrega nesse botão. Se o botão não estiver disponível (p. ex. "Estrada aberta" sem
// estrada aberta), a saída aparece cinzenta com o que falta fazer. Páginas sem lista própria não mostram o menu.
(function () {
  "use strict";
  const pagina = location.pathname.split("/").pop();
  // { grupo, nome, dica, sel (botão), aba (separador onde está), falta (o que fazer se não houver), visivel (sel que tem de estar à vista) }
  const LISTAS = {
    "topo.html": [
      { grupo: IDIOMA.t("Planta e superfície"), nome: IDIOMA.t("Planta (DXF)"), sel: "#btn-exportar", falta: IDIOMA.t("Abra uma superfície primeiro"),
        dica: IDIOMA.t("Superfície, curvas de nível, pontos e desenho num DXF, para o acabamento no ZWCAD") },
      { grupo: IDIOMA.t("Planta e superfície"), nome: IDIOMA.t("Superfície (LandXML)…"), sel: "#lx-exportar", aba: "superficies", falta: IDIOMA.t("Abra uma superfície primeiro"),
        dica: IDIOMA.t("A superfície (e as outras do projeto) em LandXML") },
      { grupo: IDIOMA.t("Planta e superfície"), nome: IDIOMA.t("Relatório (HTML / PDF)"), sel: "#btn-relatorio", aba: "analise", falta: IDIOMA.t("Abra uma superfície primeiro"),
        dica: IDIOMA.t("Planta, volumes e os perfis guardados, para imprimir em PDF") },
      { grupo: IDIOMA.t("Desenho"), nome: IDIOMA.t("Desenho CAD (DXF)"), sel: "#cad-dxf", aba: "cad", falta: IDIOMA.t("Ainda não há desenho CAD"), dica: IDIOMA.t("As polilinhas, textos e blocos do CAD") },
      { grupo: IDIOMA.t("Desenho"), nome: IDIOMA.t("Google Earth (KML)"), sel: "#cad-kml", aba: "cad", falta: IDIOMA.t("Abra um projeto primeiro."), dica: IDIOMA.t("O desenho, os pontos, os perfis e as curvas do projeto, para abrir no Google Earth") },
      { grupo: IDIOMA.t("Desenho"), nome: IDIOMA.t("Quadro de áreas das parcelas (CSV)"), sel: "#pc-csv", aba: "parcelas", falta: IDIOMA.t("Ainda não há parcelas") },
      { grupo: IDIOMA.t("Perfil aberto"), nome: IDIOMA.t("Perfil (DXF)"), sel: "#perfil-dxf", visivel: "#painel-perfil", falta: IDIOMA.t("Abra ou desenhe um perfil (Perfis)"),
        dica: IDIOMA.t("Longitudinal com guitarra, transversais e planta do eixo") },
      { grupo: IDIOMA.t("Perfil aberto"), nome: IDIOMA.t("Perfil (CSV)"), sel: "#perfil-csv", visivel: "#painel-perfil", falta: IDIOMA.t("Abra ou desenhe um perfil (Perfis)") },
      { grupo: IDIOMA.t("Obra"), nome: IDIOMA.t("Estrada aberta (DXF)"), sel: "#pe-exportar", aba: "obra", falta: IDIOMA.t("Abra uma estrada (Obra)") },
      { grupo: IDIOMA.t("Obra"), nome: IDIOMA.t("Pontos de implantação (CSV / DXF)…"), sel: "#pe-implantacao", aba: "obra", falta: IDIOMA.t("Abra uma estrada (Obra)"),
        dica: IDIOMA.t("Eixo, pontos notáveis, rasante e linhas da secção, para o campo") },
      { grupo: IDIOMA.t("Obra"), nome: IDIOMA.t("Mapa de volumes (CSV)"), sel: "#pe-volumes", aba: "obra", falta: IDIOMA.t("Abra uma estrada com secção (Obra)") },
      { grupo: IDIOMA.t("Obra"), nome: IDIOMA.t("Rotunda aberta (DXF)"), sel: "#ro-dxf", aba: "obra", falta: IDIOMA.t("Abra uma rotunda (Obra)") },
      { grupo: IDIOMA.t("Obra"), nome: IDIOMA.t("Ligação aberta (DXF)"), sel: "#li-dxf", aba: "obra", falta: IDIOMA.t("Abra uma ligação (Obra)") },
      { grupo: IDIOMA.t("Obra"), nome: IDIOMA.t("Superfície da obra (DXF)"), sel: '[data-novo="obra-dxf"]', aba: "obra", falta: IDIOMA.t("Ainda não há obra") },
      { grupo: IDIOMA.t("Drenagem"), nome: IDIOMA.t("Coletor aberto (DXF)"), sel: "#dn-dxf", aba: "obra", falta: IDIOMA.t("Abra um coletor (Obra → Drenagem)") },
      { grupo: IDIOMA.t("Drenagem"), nome: IDIOMA.t("Implantação do coletor (CSV)"), sel: "#dn-csv", aba: "obra", falta: IDIOMA.t("Abra um coletor (Obra → Drenagem)") },
      { grupo: IDIOMA.t("Drenagem"), nome: IDIOMA.t("Planta da drenagem (DXF)"), sel: "#dn-planta", aba: "obra", falta: IDIOMA.t("Ainda não há drenagem") },
    ],
    "visualizador.html": [
      { grupo: IDIOMA.t("Pontos"), nome: IDIOMA.t("Pontos (CSV)"), sel: "#pk-exportar", aba: "lista", falta: IDIOMA.t("Ainda não há pontos"), dica: IDIOMA.t("Os pontos picados, no formato do projeto") },
      { grupo: IDIOMA.t("Pontos"), nome: IDIOMA.t("Pontos selecionados (CSV)"), sel: "#pk-exp-sel", aba: "lista", falta: IDIOMA.t("Selecione pontos na lista primeiro") },
      { grupo: IDIOMA.t("Registo"), nome: IDIOMA.t("Guardar as nuvens movidas…"), sel: '[data-acao="gravar-todas"]', aba: "registo", falta: IDIOMA.t("Nenhuma nuvem está movida"),
        dica: IDIOMA.t("Guarda nuvens novas na posição do registo (as originais ficam como estão)") },
    ],
    "projeto.html": [
      { grupo: IDIOMA.t("Projeto"), nome: IDIOMA.t("Google Earth (KML)"), sel: "#btn-kml", aba: "kml", falta: IDIOMA.t("O projeto ainda não tem nada para o Google Earth") },
      { grupo: IDIOMA.t("Projeto"), nome: IDIOMA.t("Um grupo de pontos (CSV)…"), aba: "grupos", so_abrir: true, dica: IDIOMA.t("Abre os Grupos: cada grupo tem o seu botão CSV") },
    ],
  };
  const lista = LISTAS[pagina];
  const header = document.querySelector("header.barra");
  if (!lista || !header || document.getElementById("saidas-btn")) return;

  const css = document.createElement("style");
  css.textContent = `
  .saidas { position: relative; }
  #saidas-btn { white-space: nowrap; }
  #saidas-menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 1000; min-width: 300px; max-width: min(380px, 92vw);
    max-height: 75vh; overflow-y: auto; background: #242a30; border: 1px solid #343d46; border-radius: 10px; padding: 6px 0;
    box-shadow: 0 12px 30px rgba(0,0,0,.45); font-size: 13px; }
  #saidas-menu h4 { margin: 8px 14px 2px; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: #8b949c; }
  #saidas-menu button { display: block; width: 100%; text-align: left; background: none; border: 0; border-radius: 0; color: #e6e8ea;
    padding: 6px 14px; font: inherit; cursor: pointer; }
  #saidas-menu button:hover:not(.off), #saidas-menu button:focus-visible { background: #2f373e; outline: none; }
  #saidas-menu button small { display: block; color: #8b949c; font-size: 11.5px; margin-top: 1px; }
  #saidas-menu button.off { color: #6c757d; cursor: default; }
  #saidas-menu button.off small { color: #b08a4a; }
  #saidas-aviso { position: fixed; right: 16px; top: 58px; z-index: 1001; max-width: 360px; background: #2b2416; color: #ffcc66;
    border: 1px solid #6b5420; border-radius: 8px; padding: 8px 12px; font-size: 13px; box-shadow: 0 8px 20px rgba(0,0,0,.4); }
  ${pagina === "topo.html" ? "#btn-exportar { display: none !important; }   /* passou para o menu Saídas */" : ""}`;
  document.head.appendChild(css);

  let acoes = header.querySelector(".acoes");
  if (!acoes) { acoes = document.createElement("div"); acoes.className = "acoes"; header.appendChild(acoes); }
  const caixa = document.createElement("div");
  caixa.className = "saidas";
  caixa.innerHTML = `<button id="saidas-btn" class="principal" aria-haspopup="true" aria-expanded="false" title="${IDIOMA.t("Todas as exportações desta página")}">${IDIOMA.t("Saídas ▾")}</button>
    <div id="saidas-menu" role="menu" hidden></div>`;
  acoes.appendChild(caixa);
  const btn = caixa.querySelector("#saidas-btn"), menu = caixa.querySelector("#saidas-menu");
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const alvo = (s) => (s.sel ? document.querySelector(s.sel) : null);
  function pronta(s) {
    if (s.so_abrir) return true;
    const b = alvo(s);
    if (!b || b.disabled || b.hidden) return false;
    if (s.visivel) { const v = document.querySelector(s.visivel); if (!v || v.hidden) return false; }
    return true;
  }
  function desenhar() {
    let grupo = null, html = "";
    lista.forEach((s, i) => {
      if (s.grupo !== grupo) { grupo = s.grupo; html += `<h4>${esc(grupo)}</h4>`; }
      const ok = pronta(s);
      html += `<button role="menuitem" data-i="${i}" class="${ok ? "" : "off"}" ${ok ? "" : 'aria-disabled="true"'} title="${esc(s.dica || "")}">${esc(s.nome)}` +
              (ok ? (s.dica ? `<small>${esc(s.dica)}</small>` : "") : `<small>${esc(s.falta || IDIOMA.t("Ainda não disponível"))}</small>`) + "</button>";
    });
    menu.innerHTML = html;
  }
  function abrirMenu(sim) {
    if (sim) desenhar();
    menu.hidden = !sim;
    btn.setAttribute("aria-expanded", String(sim));
    if (sim) menu.querySelector("button:not(.off)")?.focus();
  }
  btn.addEventListener("click", (e) => { e.stopPropagation(); abrirMenu(menu.hidden); });
  document.addEventListener("click", (e) => { if (!caixa.contains(e.target)) abrirMenu(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { abrirMenu(false); btn.focus(); } });

  // abre o separador onde está o botão (sem recolher a barra lateral se ele já estiver aberto)
  function abrirAba(nome) {                                          // devolve true se trocou de painel
    if (!nome) return false;
    const tab = document.querySelector(`[role=tab][data-aba="${nome}"]`);
    if (!tab) return false;
    const painel = document.querySelector(`[role=tabpanel][data-aba="${nome}"]`);
    const visivel = painel && !painel.hidden && painel.offsetParent !== null;
    if (tab.getAttribute("aria-selected") !== "true" || !visivel) { tab.click(); return true; }
    return false;
  }
  let tAviso = 0;
  function aviso(t) {
    let a = document.getElementById("saidas-aviso");
    if (!a) { a = document.createElement("div"); a.id = "saidas-aviso"; a.setAttribute("role", "status"); document.body.appendChild(a); }
    a.textContent = t; a.hidden = false;
    clearTimeout(tAviso); tAviso = setTimeout(() => { a.hidden = true; }, 4500);
  }
  menu.addEventListener("click", (e) => {
    const it = e.target.closest("button[data-i]");
    if (!it) return;
    const s = lista[Number(it.dataset.i)];
    if (it.classList.contains("off")) { aviso(`${s.nome}: ${s.falta || IDIOMA.t("ainda não disponível")}.`); return; }
    abrirMenu(false);
    const trocou = abrirAba(s.aba);
    if (s.so_abrir) return;
    setTimeout(() => {                                                // o painel pode redesenhar-se ao abrir: dar-lhe tempo
      const b = alvo(s);
      if (!b || b.disabled) return aviso(`${s.nome}: ${s.falta || IDIOMA.t("ainda não disponível")}.`);
      b.scrollIntoView?.({ block: "nearest" });
      if (b.getAttribute("aria-expanded") === "true") return;         // um formulário que já está aberto: não o fechar
      b.click();
    }, trocou ? 300 : 0);
  });
  window.SAIDAS = { abrir: () => abrirMenu(true), lista };
})();
