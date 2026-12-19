// topo_navegacao.js — A Superfície em 5 grupos: Dados · Terreno · Desenho · Análise · Obra.
//
// É uma camada por cima do que já existia: os 11 painéis da barra lateral (e os botões deles, escondidos) continuam
// no sítio, com os mesmos data-aba, e os módulos que os abrem sozinhos (CAD, Cotas, menu Saídas, subabas.js…)
// funcionam como antes. Aqui:
//   - a barra lateral mostra 5 grupos; em cima do painel, os separadores do grupo aberto;
//   - cada separador abre o painel de sempre (pelo botão escondido, para os ouvintes de clique correrem);
//   - as ferramentas do mapa mostram só as do separador (Triangulação → Edição, CAD, Cotas, Perfis); nos outros,
//     só Navegar. Os atalhos de teclado não mudam;
//   - a Obra mostra um tipo de cada vez (estradas, rotundas, ligações, drenagem, ajustes);
//   - quando outro código abre um painel, o grupo e o separador acompanham (evento "subaba").
(function () {
  "use strict";
  const lateral = document.getElementById("lateral");
  const rail = lateral && lateral.querySelector(".rail[data-subabas]");
  const painel = lateral && lateral.querySelector(".painel-lateral");
  if (!rail || !painel || rail.dataset.grupos) return;
  rail.dataset.grupos = "1";

  const GRUPOS = [
    { id: "dados", nome: IDIOMA.t("Dados"), icone: "pontos", dica: IDIOMA.t("Pontos e grupos de pontos do projeto"),
      subs: [{ id: "pontos", nome: IDIOMA.t("Pontos"), aba: "pontos" }, { id: "grupos", nome: IDIOMA.t("Grupos"), aba: "grupos" }] },
    { id: "terreno", nome: IDIOMA.t("Terreno"), icone: "superficies", dica: IDIOMA.t("Superfícies, triangulação, curvas de nível e ortofoto"),
      subs: [{ id: "sups", nome: IDIOMA.t("Superfícies"), aba: "superficies" }, { id: "tri", nome: IDIOMA.t("Triangulação"), aba: "terreno", ferr: "superficie" },
             { id: "ver", nome: IDIOMA.t("Ver"), aba: "desenho" }] },
    { id: "desenho", nome: IDIOMA.t("Desenho"), icone: "cad", dica: IDIOMA.t("Desenho CAD, cotas e parcelas"),
      subs: [{ id: "cad", nome: "CAD", aba: "cad", ferr: "cad" }, { id: "cotas", nome: IDIOMA.t("Cotas"), aba: "cotas", ferr: "cotas" },
             { id: "parcelas", nome: IDIOMA.t("Parcelas"), aba: "parcelas", ferr: "parcelas" }] },
    { id: "analise", nome: IDIOMA.t("Análise"), icone: "analise", dica: IDIOMA.t("Comparar superfícies, volumes, perfis e relatório"),
      subs: [{ id: "volumes", nome: IDIOMA.t("Volumes"), aba: "analise" }, { id: "perfis", nome: IDIOMA.t("Perfis"), aba: "perfis", ferr: "perfis" }] },
    { id: "obra", nome: IDIOMA.t("Obra"), icone: "obra", dica: IDIOMA.t("Estradas, rotundas, ligações, drenagem e ajustes"),
      subs: [{ id: "estradas", nome: IDIOMA.t("Estradas"), aba: "obra", obra: "estrada" }, { id: "rotundas", nome: IDIOMA.t("Rotundas"), aba: "obra", obra: "rotunda" },
             { id: "ligacoes", nome: IDIOMA.t("Ligações"), aba: "obra", obra: "ligacao" }, { id: "drenagem", nome: IDIOMA.t("Drenagem"), aba: "obra", obra: "drenagem" },
             { id: "ajustes", nome: IDIOMA.t("Ajustes"), aba: "obra", obra: "ajustes" }] },
  ];
  const original = (aba) => rail.querySelector(`[role=tab][data-aba="${aba}"]`);
  const subVisivel = (s) => { const b = original(s.aba); return !!b && !b.hidden; };
  const guardar = (k, v) => { try { sessionStorage.setItem("nav:" + k, v); } catch (e) { /* nada */ } };
  const lembrar = (k) => { try { return sessionStorage.getItem("nav:" + k); } catch (e) { return null; } };

  /* ---------------------------------------------------------------- estilo */
  const css = document.createElement("style");
  css.textContent = `
  #lateral .rail > [role=tab] { display: none !important; }            /* os 11 de sempre: ficam, escondidos */
  #ferramentas .ferr-abas { display: none !important; }                /* as ferramentas seguem o separador */
  #lateral .rail button.rail-grupo[aria-pressed=true] { color: var(--destaque); background: var(--destaque-suave); }
  #lateral .rail button.rail-grupo[aria-pressed=true]::before { content: ""; position: absolute; left: -6px; top: 8px; bottom: 8px;
    width: 3px; border-radius: 0 3px 3px 0; background: var(--destaque); }
  #nav-subs { position: sticky; top: 0; z-index: 4; display: flex; flex-wrap: wrap; gap: 0 2px; min-height: 40px; box-sizing: border-box;
    padding: 6px 10px 0; background: var(--fundo-2); border-bottom: 1px solid var(--linha); }
  #nav-subs .nav-grupo { width: 100%; font-size: 10.5px; font-weight: 600; letter-spacing: .07em; text-transform: uppercase; color: var(--suave); padding: 0 4px; }
  #nav-subs button { background: none; border: 0; border-radius: 0; padding: 5px 8px 7px; color: var(--suave); font: 600 12.5px var(--letra, "Segoe UI"), sans-serif; }
  #nav-subs button:hover { color: var(--texto); }
  #nav-subs button[aria-selected=true] { color: var(--texto); box-shadow: inset 0 -2px 0 var(--destaque); }
  .painel-lateral .titulo-painel { top: 58px; }
  #ferr-titulo { padding: 2px 6px 8px; font-size: 12px; font-weight: 600; color: var(--destaque); white-space: normal; }
  #ferr-vazio { margin: 2px 6px 8px; font-size: 12px; line-height: 1.45; color: var(--suave); white-space: normal; }`;
  document.head.appendChild(css);

  /* ---------------------------------------------------------------- barra lateral: 5 grupos */
  const botoes = {};
  const antes = rail.querySelector(".espaco") || null;
  for (const g of GRUPOS) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "rail-grupo"; b.dataset.grupo = g.id; b.title = g.dica; b.setAttribute("aria-pressed", "false");
    const svg = original(g.icone)?.querySelector("svg");
    b.innerHTML = (svg ? svg.outerHTML : "") + `<span>${g.nome}</span>`;
    b.addEventListener("click", () => irGrupo(g.id, true));
    rail.insertBefore(b, antes);
    botoes[g.id] = b;
  }
  const faixa = document.createElement("div");
  faixa.id = "nav-subs"; faixa.setAttribute("role", "tablist"); faixa.setAttribute("aria-label", IDIOMA.t("Separadores do grupo"));
  painel.insertBefore(faixa, painel.firstChild);

  /* ---------------------------------------------------------------- ferramentas do mapa */
  const ferramentas = document.getElementById("ferramentas");
  const titulo = document.createElement("div"); titulo.id = "ferr-titulo";
  const vazio = document.createElement("p"); vazio.id = "ferr-vazio"; vazio.hidden = true;
  vazio.textContent = IDIOMA.t("Este separador não tem ferramentas no mapa: trabalha-se no painel.");
  if (ferramentas) { const abas = ferramentas.querySelector(".ferr-abas"); ferramentas.insertBefore(titulo, abas || ferramentas.firstChild); titulo.after(vazio); }
  function aplicarFerr(g, s) {
    if (!ferramentas) return;
    titulo.textContent = `${g.nome} · ${s.nome}`;
    vazio.hidden = !!s.ferr;
    if (s.ferr) {
      const grupo = ferramentas.querySelector(`.ferr-grupo[data-grupo="${s.ferr}"]`);
      const ativaAqui = grupo && grupo.querySelector('button[aria-pressed="true"]');
      const aba = ferramentas.querySelector(`[data-grupo-aba="${s.ferr}"]`);
      // Edição, CAD e Cotas: repõe a última ferramenta do grupo (como ao clicar no grupo). Perfis: só mostra as
      // ferramentas (a de desenhar começava um perfil ao primeiro clique no mapa).
      if (!ativaAqui && aba && s.ferr !== "perfis") aba.click();
      else {
        if (!ativaAqui && (s.ferr === "perfis" || s.ferr === "parcelas") && typeof window.ferramenta === "function"
            && ferramentas.querySelector('.ferr-grupo button[aria-pressed="true"]')) window.ferramenta("mover");
        ferramentas.querySelectorAll(".ferr-grupo").forEach((p) => { p.hidden = p.dataset.grupo !== s.ferr; });
      }
      return;
    }
    ferramentas.querySelectorAll(".ferr-grupo").forEach((p) => { p.hidden = true; });
    const ativa = ferramentas.querySelector('.ferr-grupo button[aria-pressed="true"]');
    if (ativa && typeof window.ferramenta === "function") window.ferramenta("mover");   // uma ferramenta escondida não fica ativa
    ferramentas.querySelectorAll(".ferr-grupo").forEach((p) => { p.hidden = true; });  // ferramenta() mostra o grupo dela: voltar a esconder
  }

  /* ---------------------------------------------------------------- Obra: um tipo de cada vez */
  function aplicarObra(tipo) {
    const gestor = document.getElementById("obra-gestor"), aj = document.getElementById("obra-ajustes"), dr = document.getElementById("obra-drenagem");
    const lista = ["estrada", "rotunda", "ligacao"].includes(tipo);
    if (gestor) gestor.style.display = lista || !tipo ? "" : "none";
    if (aj) aj.style.display = !tipo || tipo === "ajustes" ? "" : "none";
    if (dr) dr.style.display = !tipo || tipo === "drenagem" ? "" : "none";
    window.OBRA?.filtrar?.(lista ? tipo : null);
  }

  /* ---------------------------------------------------------------- estado e desenho */
  let atual = { g: null, s: null };
  const grupoDe = (id) => GRUPOS.find((g) => g.id === id);
  function desenhar() {
    for (const g of GRUPOS) {
      botoes[g.id].hidden = !g.subs.some(subVisivel);
      botoes[g.id].setAttribute("aria-pressed", String(g.id === atual.g));
    }
    const g = grupoDe(atual.g);
    faixa.innerHTML = "";
    if (!g) return;
    const nome = document.createElement("div"); nome.className = "nav-grupo"; nome.textContent = g.nome; faixa.appendChild(nome);
    for (const s of g.subs.filter(subVisivel)) {
      const b = document.createElement("button");
      b.type = "button"; b.setAttribute("role", "tab"); b.textContent = s.nome;
      b.setAttribute("aria-selected", String(s.id === atual.s));
      b.addEventListener("click", () => irSub(g.id, s.id));
      faixa.appendChild(b);
    }
  }
  let aMudar = false;
  function irSub(gid, sid, alternar = false) {
    const g = grupoDe(gid), s = g && g.subs.find((x) => x.id === sid && subVisivel(x));
    if (!s) return;
    const orig = original(s.aba), mesmo = atual.g === gid && atual.s === sid;
    atual = { g: gid, s: sid };
    guardar("grupo", gid); guardar("sub:" + gid, sid);
    aMudar = true;
    try {
      if (orig.getAttribute("aria-selected") === "true") {
        if (alternar && mesmo) orig.click();                            // o grupo aberto outra vez: recolhe / abre o painel
        else window.Subabas?.mostrar(s.aba);                            // já é o painel: só garantir que está aberto
      } else orig.click();                                              // os ouvintes de clique (CAD, Cotas) correm
    } finally { aMudar = false; }
    if (s.obra) aplicarObra(s.obra); else if (s.aba !== "obra") aplicarObra(null);
    aplicarFerr(g, s);
    desenhar();
  }
  function irGrupo(gid, doRail = false) {
    const g = grupoDe(gid);
    if (!g) return;
    const visiveis = g.subs.filter(subVisivel);
    if (!visiveis.length) return;
    const lembrado = atual.g === gid ? atual.s : lembrar("sub:" + gid);
    const s = visiveis.find((x) => x.id === lembrado) || visiveis[0];
    irSub(gid, s.id, doRail);
  }
  // outro código abriu um painel (Saídas, CAD, "ver no separador"…): o grupo e o separador acompanham
  rail.addEventListener("subaba", (e) => {
    if (aMudar) return;
    const aba = e.detail;
    const cur = grupoDe(atual.g)?.subs.find((x) => x.id === atual.s);
    if (cur && cur.aba === aba) return;
    let alvo = null;
    for (const g of GRUPOS) for (const s of g.subs) if (!alvo && s.aba === aba) alvo = { g, s };
    if (!alvo) return;
    const lembrado = lembrar("sub:" + alvo.g.id), s = alvo.g.subs.find((x) => x.id === lembrado && x.aba === aba) || alvo.s;
    atual = { g: alvo.g.id, s: s.id };
    guardar("grupo", alvo.g.id); guardar("sub:" + alvo.g.id, s.id);
    if (s.obra) aplicarObra(s.obra); else aplicarObra(null);
    aplicarFerr(alvo.g, s);
    desenhar();
  });

  /* ---------------------------------------------------------------- arranque */
  function arrancar() {
    const sel = rail.querySelector('[role=tab][aria-selected="true"]');
    const aba = sel ? sel.dataset.aba : "superficies";
    const gLembrado = lembrar("grupo");
    let alvo = null;
    for (const g of GRUPOS) for (const s of g.subs) if (s.aba === aba && (!alvo || g.id === gLembrado)) alvo = { g, s };
    alvo = alvo || { g: GRUPOS[1], s: GRUPOS[1].subs[0] };
    const lembrado = lembrar("sub:" + alvo.g.id), s = alvo.g.subs.find((x) => x.id === lembrado && x.aba === aba) || alvo.s;
    atual = { g: alvo.g.id, s: s.id };
    if (s.obra) aplicarObra(s.obra);
    aplicarFerr(alvo.g, s);
    desenhar();
  }
  // os painéis de Pontos e Grupos escondem-se sem projeto; a Obra monta-se depois: refazer quando mudarem
  const vigia = new MutationObserver(() => desenhar());               // só os botões de sempre (os nossos mudariam em ciclo)
  rail.querySelectorAll("[role=tab][data-aba]").forEach((b) => vigia.observe(b, { attributes: true, attributeFilter: ["hidden"] }));
  setTimeout(arrancar, 0);
  // ao carregar uma superfície, a página escolhe a ferramenta inicial (Virar aresta) e mostra o grupo dela:
  // voltar a pôr as ferramentas de acordo com o separador aberto
  const reaplicar = () => setTimeout(() => { const g = grupoDe(atual.g), s = g && g.subs.find((y) => y.id === atual.s); if (s) aplicarFerr(g, s); }, 0);
  for (const nome of ["mostrarEditor", "carregarSuperficie"]) {       // mostrarEditor() é quem escolhe "Virar aresta"
    const antes = window[nome];
    if (typeof antes === "function") window[nome] = function (...x) { const r = antes.apply(this, x); reaplicar(); return r; };
  }
  window.NAVEGACAO = { irGrupo, irSub, atual: () => ({ ...atual }) };
})();
