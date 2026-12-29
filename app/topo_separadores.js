// topo_separadores.js — Gabinete: separadores em cima da fita (Pontos · Terreno · Referências · Desenho · Cotas · Parcelas · Análise ·
// Obra), cada um com a sua sub-barra de ferramentas, como no CAD. Passo 1 da disposição tipo CAD (depois: coluna
// Objetos à esquerda; Propriedades e camadas à direita).
//
// Não refaz nada: cada separador vai para o painel certo (window.NAVEGACAO, o trilho da direita acompanha) e mostra
// o grupo de ferramentas dele (os de #ferramentas, arrumados pelo topo_fita.js). Pontos e Obra, que não tinham
// ferramentas no mapa, ganham uma sub-barra com os painéis; Terreno e Análise também levam os painéis e algumas
// ações. Só na fita: na coluna (disposição antiga) não aparece.
(function () {
  "use strict";
  const vista = document.getElementById("vista"), ferr = document.getElementById("ferramentas");
  const N = () => window.NAVEGACAO;
  if (!vista || !ferr || !window.FITA || document.getElementById("fita-separadores")) return;

  // [painel do trilho (grupo, sub), grupo de ferramentas, secções a mais: [nome, [[tipo, alvo, texto, dica, ícone]]]]
  //   tipo "nav": vai para o sub do trilho; "btn": clica um botão da página (pelo id), indo antes ao painel dele
  const SEP = [
    { id: "pontos", nome: IDIOMA.t("Pontos"), g: "dados", grupo: "sep-pontos",
      secs: [[IDIOMA.t("Painel"), [["nav", "pontos", IDIOMA.t("Pontos"), IDIOMA.t("Lista dos pontos: mostrar, importar, digitar, editar"), "pontos"], ["nav", "grupos", IDIOMA.t("Grupos"), IDIOMA.t("Grupos de pontos"), "grupos"]]],
             [IDIOMA.t("Ações"), [["txt", IDIOMA.t("Importar CSV"), IDIOMA.t("Importar"), IDIOMA.t("Importar pontos de um CSV/TXT"), "importar", "pontos"], ["txt", IDIOMA.t("Digitar pontos"), IDIOMA.t("Digitar"), IDIOMA.t("Digitar pontos à mão"), "digitar", "pontos"],
               ["txt", IDIOMA.t("Exportar CSV"), IDIOMA.t("Exportar"), IDIOMA.t("Exportar os pontos em CSV"), "exportar", "pontos"]]]] },
    { id: "terreno", nome: IDIOMA.t("Terreno"), g: "terreno", s: "tri", grupo: "superficie",
      secs: [[IDIOMA.t("Painel"), [["nav", "sups", IDIOMA.t("Superfícies"), IDIOMA.t("Superfícies do projeto"), "sups"], ["nav", "tri", IDIOMA.t("Edição"), IDIOMA.t("Triangulação e edição da superfície"), "retri"], ["nav", "ver", IDIOMA.t("Ver"), IDIOMA.t("Curvas de nível e o que se mostra"), "ver"]]],
             [IDIOMA.t("Ações"), [["btn", "btn-retri", IDIOMA.t("Triangular"), IDIOMA.t("Triangular de novo"), "retri", "tri"]]]] },
    { id: "referencias", nome: IDIOMA.t("Referências"), g: "referencias", s: "lista", grupo: "sep-referencias",
      secs: [[IDIOMA.t("Juntar"), [["btn", "ref-juntar", IDIOMA.t("Ficheiro"), IDIOMA.t("Acrescentar uma imagem, um PDF ou um DXF por baixo do desenho"), "importar", "lista"], ["btn", "btn-orto", IDIOMA.t("Ortofoto"), IDIOMA.t("Escolher a ortofoto do projeto"), "orto", "lista"]]],
             [IDIOMA.t("Ações"), [["btn", "btn-orto-nuvem", IDIOMA.t("Da nuvem"), IDIOMA.t("Tirar uma ortofoto da nuvem de pontos"), "danuvem", "lista"]]]] },
    { id: "desenho", nome: IDIOMA.t("Desenho"), g: "desenho", s: "cad", grupo: "cad" },
    { id: "cotas", nome: IDIOMA.t("Cotas"), g: "desenho", s: "cotas", grupo: "cotas" },
    { id: "parcelas", nome: IDIOMA.t("Parcelas"), g: "desenho", s: "parcelas", grupo: "parcelas" },
    { id: "analise", nome: IDIOMA.t("Análise"), g: "analise", grupo: "perfis",
      secs: [[IDIOMA.t("Painel"), [["nav", "volumes", IDIOMA.t("Volumes"), IDIOMA.t("Comparar superfícies e volumes"), "volumes"], ["nav", "perfis", IDIOMA.t("Perfis"), IDIOMA.t("Lista e opções dos perfis"), "perfis-l"]]],
             [IDIOMA.t("Ações"), [["btn", "btn-poligono", IDIOMA.t("Polígono"), IDIOMA.t("Desenhar o polígono dos volumes"), "poligono", "volumes"], ["btn", "btn-relatorio", IDIOMA.t("Relatório"), IDIOMA.t("Relatório: planta, volumes e perfis"), "relatorio", "volumes"]]]] },
    { id: "obra", nome: IDIOMA.t("Obra"), g: "obra", grupo: "sep-obra",
      secs: [[IDIOMA.t("Painel"), [["nav", "estradas", IDIOMA.t("Estradas"), IDIOMA.t("Estradas: diretriz, rasante, secção tipo"), "estrada"], ["nav", "rotundas", IDIOMA.t("Rotundas"), IDIOMA.t("Rotundas"), "rotunda"],
        ["nav", "ligacoes", IDIOMA.t("Ligações"), IDIOMA.t("Ligações entre estradas"), "ligacao"], ["nav", "drenagem", IDIOMA.t("Drenagem"), IDIOMA.t("Drenagem"), "drenagem"], ["nav", "ajustes", IDIOMA.t("Ajustes"), IDIOMA.t("Ajustes de pormenor"), "ajustes"]]]] },
    // Vista: não muda o painel; mostra/esconde as colunas e a linha de comando
    { id: "vista", nome: IDIOMA.t("Vista"), grupo: "sep-vista",
      secs: [[IDIOMA.t("Ver"), [["btn", "btn-ajustar", IDIOMA.t("Ver tudo"), IDIOMA.t("Ver o desenho todo"), "vertudo"]]],
             [IDIOMA.t("Painéis"), [["fn", "objetos", IDIOMA.t("Objetos"), IDIOMA.t("Mostrar/esconder a coluna Objetos à esquerda (Ctrl+Shift+O)"), "objetos"],
               ["fn", "painel", IDIOMA.t("Painel"), IDIOMA.t("Mostrar/esconder o painel da direita"), "painel"], ["fn", "comando", IDIOMA.t("Comando"), IDIOMA.t("Mostrar/esconder a linha de comando"), "comando"],
               ["fn", "coluna", IDIOMA.t("Coluna"), IDIOMA.t("Voltar às ferramentas numa coluna (disposição antiga)"), "coluna"]]]] },
  ];
  const FN = {
    objetos: () => window.OBJETOS?.alternar(),
    painel: () => document.querySelector('#lateral .rail [role=tab][aria-selected="true"]')?.click(),
    comando: () => document.getElementById("cmd-alternar")?.click(),
    coluna: () => document.getElementById("fita-modo")?.click(),
  };
  let forcado = null;          // "vista": o separador Vista à vista (não corresponde a nenhum painel)
  const ICONES = {
    pontos: "M4 4l3 3M7 4 4 7M13 4l3 3M16 4l-3 3M8 13l3 3M11 13l-3 3", grupos: "M4 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M11 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M7.5 15a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
    sups: "M10 3 2 7l8 4 8-4zM2 10.5l8 4 8-4M2 14l8 4 8-4", ver: "M2 10s3-6 8-6 8 6 8 6-3 6-8 6-8-6-8-6zM7.5 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0",
    importar: "M10 3v9M6 8l4 4 4-4M3 14v3h14v-3", exportar: "M10 12V3M6 7l4-4 4 4M3 14v3h14v-3", digitar: "M2 6h16v9H2zM5 9h1M8 9h1M11 9h1M14 9h1M6 12h8",
    retri: "M3 16 10 4l7 12zM3 16l7-5 7 5M10 4v7", orto: "M3 4h14v12H3zM3 13l4-4 4 4 2-2 4 4M13 7.5a1 1 0 1 0 0 .1",
    danuvem: "M4 5h.1M8 3h.1M12 5h.1M16 3h.1M6 8h.1M10 7h.1M14 8h.1M3 11h14v6H3zM3 15l4-3 3 3 3-2 4 3",
    volumes: "M3 16h14M4 13l4-5 3 2 6-6M4 16v-3M8 16V8M11 16v-6M17 16V4", "perfis-l": "M3 15l4-6 3 3 3-5 4 4M3 17h14",
    poligono: "M4 15 3 6l7-3 7 4-2 9z", relatorio: "M5 2h7l4 4v12H5zM12 2v4h4M8 10h5M8 13h5",
    estrada: "M6 18c0-5 2-11 4-16M14 18c0-5-2-11-4-16M10 6v2M10 11v2M10 16v2", rotunda: "M10 4a6 6 0 1 0 0 12 6 6 0 1 0 0-12M10 1v3M10 16v3M1 10h3M16 10h3",
    ligacao: "M3 17 10 10l7-7M10 10v8M13 3h4v4", drenagem: "M10 2s-5 6-5 10a5 5 0 0 0 10 0c0-4-5-10-5-10z", ajustes: "M4 6h12M4 14h12M8 4v4M13 12v4",
    vertudo: "M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4", objetos: "M3 3h14v14H3zM8 3v14M10 7h5M10 10h5M10 13h3",
    painel: "M3 3h14v14H3zM12 3v14M14 7h1M14 10h1", comando: "M3 4h14v12H3zM6 8l3 2-3 2M10 13h4", coluna: "M3 3h14v14H3zM8 3v14M4 6h2M4 9h2M4 12h2",
  };
  const icone = (k) => `<svg class="fita-ic" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="${ICONES[k] || "M4 4h12v12H4z"}"/></svg>`;

  /* ---------------------------------------------------------------- sub-barras novas (Pontos, Obra) e secções a mais */
  function secao(lista, nome, def) {
    const s = document.createElement("div"); s.className = "fita-sec sep-extra";
    s.innerHTML = `<div class="fita-bts"></div><div class="fita-rot">${nome}</div>`;
    for (const [tipo, alvo, txt, dica, ic, sub] of lista) {
      const b = document.createElement("button");
      b.type = "button"; b.title = dica; b.dataset.sepAcao = alvo;
      b.innerHTML = `${icone(ic)}<span class="fita-nome" data-curto="${txt}">${txt}</span>`;
      b.addEventListener("click", () => {
        if (tipo === "nav") { N()?.irSub(def.g, alvo); return; }
        if (tipo === "fn") { FN[alvo]?.(); return; }
        // "txt": o botão do painel com esse texto (os do painel dos Pontos não têm id)
        const o = tipo === "txt" ? [...document.querySelectorAll(`[role=tabpanel][data-aba="${sub}"] button`)].find((x) => x.textContent.trim().startsWith(alvo))
          : document.getElementById(alvo);
        if (sub && N()?.atual().s !== sub) N()?.irSub(def.g, sub);
        if (o && !o.disabled) o.click(); else window.mensagem?.(IDIOMA.t("“{txt}” não está disponível agora (abra uma superfície?).", { txt }), true);
      });
      s.querySelector(".fita-bts").appendChild(b);
    }
    return s;
  }
  for (const def of SEP) {
    if (!def.secs) continue;
    let g = ferr.querySelector(`.ferr-grupo[data-grupo="${def.grupo}"]`);
    if (!g) {
      g = document.createElement("div"); g.className = "ferr-grupo sep-grupo"; g.dataset.grupo = def.grupo; g.setAttribute("role", "tabpanel"); g.hidden = true;
      (ferr.querySelector(".fita-vista") ? ferr.querySelector(".fita-vista").before(g) : ferr.appendChild(g));
    }
    const primeiro = g.firstChild;
    for (const [nome, lista] of def.secs) g.insertBefore(secao(lista, nome, def), primeiro);
  }

  /* ---------------------------------------------------------------- os separadores */
  const barra = document.createElement("div");
  barra.id = "fita-separadores"; barra.setAttribute("role", "tablist"); barra.setAttribute("aria-label", IDIOMA.t("Separadores de ferramentas"));
  for (const def of SEP) {
    const b = document.createElement("button");
    b.type = "button"; b.setAttribute("role", "tab"); b.dataset.sep = def.id; b.textContent = def.nome;
    b.addEventListener("click", () => ir(def));
    barra.appendChild(b);
  }
  vista.insertBefore(barra, ferr);
  const porId = (id) => SEP.find((d) => d.id === id);

  function ir(def) {
    if (!def.g) { forcado = def.id; mostrarSo(def.grupo); acertar(); return; }
    forcado = null;
    const nav = N(); if (!nav) return;
    if (def.s) nav.irSub(def.g, def.s); else nav.irGrupo(def.g);
    acertar();
  }
  // o separador do painel aberto no trilho (Desenho tem três: CAD, Cotas, Parcelas)
  function doPainel() {
    const a = N()?.atual() || {};
    if (a.g === "desenho") return porId({ cad: "desenho", cotas: "cotas", parcelas: "parcelas" }[a.s] || "desenho");
    return SEP.find((d) => d.g === a.g) || null;
  }
  function mostrarSo(grupo) {
    aAcertar = true;
    try { ferr.querySelectorAll(".ferr-grupo").forEach((g) => { g.hidden = g.dataset.grupo !== grupo; });
      const vazio = document.getElementById("ferr-vazio"); if (vazio) vazio.hidden = true; } finally { aAcertar = false; }
  }
  let aAcertar = false;
  function acertar() {
    if (aAcertar) return;
    aAcertar = true;
    try {
      // Vista fica até se mudar de painel ou se ativar uma ferramenta de outro grupo
      const gv0 = ferr.querySelector(".ferr-grupo:not([hidden])")?.dataset.grupo;
      if (forcado && gv0 && gv0 !== porId(forcado).grupo) forcado = null;
      if (forcado) { barra.querySelectorAll("[data-sep]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.sep === forcado))); return; }
      const def = doPainel();
      const visivel = ferr.querySelector(".ferr-grupo:not([hidden])");
      // um painel sem ferramentas no mapa (Superfícies, Volumes, Pontos, Obra…): a sub-barra do separador fica à vista
      if (def && vista.classList.contains("com-fita") && !visivel) {
        const g = ferr.querySelector(`.ferr-grupo[data-grupo="${def.grupo}"]`);
        if (g) { g.hidden = false; const vazio = document.getElementById("ferr-vazio"); if (vazio) vazio.hidden = true; }
      }
      // o separador marcado: o do grupo de ferramentas à vista (uma ferramenta dada pela linha de comando), senão o do painel
      const gv = ferr.querySelector(".ferr-grupo:not([hidden])")?.dataset.grupo;
      const marcado = (gv && SEP.find((d) => d.grupo === gv)) || def;
      barra.querySelectorAll("[data-sep]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.sep === marcado?.id)));
    } finally { aAcertar = false; }
  }
  // o trilho redesenha a faixa dos seus separadores a cada mudança; as ferramentas mostram/escondem grupos
  const faixa = document.getElementById("nav-subs");
  if (faixa) new MutationObserver(() => { forcado = null; setTimeout(acertar, 0); }).observe(faixa, { childList: true });
  new MutationObserver(() => { if (!aAcertar) setTimeout(acertar, 0); })
    .observe(ferr, { attributes: true, attributeFilter: ["hidden"], subtree: true });
  setTimeout(acertar, 50);

  /* ---------------------------------------------------------------- estilo */
  const css = document.createElement("style");
  css.textContent = `
  #fita-separadores { display: none; }
  #vista.com-fita { --sep-h: 27px; --fita-h: calc(68px + var(--sep-h)); }
  @media (max-height: 760px) { #vista.com-fita { --fita-h: calc(54px + var(--sep-h)); } }
  #vista.com-fita:has(#ferramentas:not([hidden])) #fita-separadores { display: flex; position: absolute; top: 0; left: 0; right: 0; height: var(--sep-h);
    z-index: 6; align-items: flex-end; gap: 1px; padding: 0 8px; box-sizing: border-box; background: var(--campo); border-bottom: 1px solid var(--linha); overflow-x: auto; }
  #fita-separadores button { border: 0; border-radius: 4px 4px 0 0; background: none; padding: 4px 12px 5px; height: auto; color: var(--suave);
    font: 600 12px var(--letra, "Segoe UI"), sans-serif; white-space: nowrap; }
  #fita-separadores button:hover { color: var(--texto); background: var(--elevado); }
  #fita-separadores button[aria-selected=true] { color: var(--texto); background: var(--superficie, var(--painel)); box-shadow: inset 0 2px 0 var(--destaque); }
  #vista.com-fita #ferramentas { top: var(--sep-h); height: calc(var(--fita-h) - var(--sep-h)); }
  #vista:not(.com-fita) #ferramentas .sep-grupo, #vista:not(.com-fita) #ferramentas .sep-extra { display: none !important; }
  /* com os separadores em cima, o trilho de ícones e a sub-barra do painel já não fazem falta (continuam no modo coluna) */
  main:has(#vista.com-fita #ferramentas:not([hidden])) aside#lateral .rail,
  main:has(#vista.com-fita #ferramentas:not([hidden])) #nav-subs { display: none; }
  main:has(#vista.com-fita #ferramentas:not([hidden])) aside#lateral:not([data-recolhido]) { grid-template-columns: var(--lat-w, 318px); }
  main:has(#vista.com-fita #ferramentas:not([hidden])) aside#lateral .painel-lateral .titulo-painel { top: 0; }
  /* a seleção do CAD vê-se e muda-se nas Propriedades (coluna da direita): não repetir no painel */
  main:has(#vista.com-fita #ferramentas:not([hidden])):has(#cd-prop > .cd-corpo:not([hidden])) #cad-painel .sel:is(:has(#cad-sel-cam), :has(#cad-mul-bloco), :has(#cad-tx-t), :has(#cad-ins-exp)) { display: none; }`;
  document.head.appendChild(css);
  window.SEPARADORES = { ir: (id) => { const d = porId(id); if (d) ir(d); }, acertar };
})();
