// topo_fita.js — Gabinete: as ferramentas do mapa numa fita em cima do desenho (à maneira do ZWCAD/AutoCAD), em vez da
// coluna à esquerda. Fase 1 da "barra de comandos tipo CAD" (pedido dos utilizadores do SIGEF).
//
// Não refaz as ferramentas: usa os mesmos botões de #ferramentas (os cliques, o aria-pressed de ferramenta() e os
// atalhos de teclado ficam iguais); só lhes junta um ícone, arruma cada grupo em secções com nome ("Desenhar",
// "Modificar"…) e muda o CSS. Acrescenta o grupo "Parcelas" (＋ Parcela, Da polilinha, Desenhar, Quadro de áreas), que
// usa os botões do painel das parcelas. Um botão no fim troca entre fita e coluna (fica guardado neste computador).
(function () {
  "use strict";
  const vista = document.getElementById("vista");
  const ferr = document.getElementById("ferramentas");
  if (!vista || !ferr || ferr.dataset.fita) return;
  ferr.dataset.fita = "1";
  const CHAVE = "vertice:ferramentas-modo";

  /* ---------------------------------------------------------------- ícones (traço, 20×20) */
  const SETAS = "M10 2v16M2 10h16M10 2 8 4M10 2l2 2M10 18l-2-2M10 18l2-2M2 10l2-2M2 10l2 2M18 10l-2-2M18 10l-2 2";
  const CURSOR = "M5 3l10 6-4.5 1.5L8.5 15z";
  const ICONES = {
    virar: "M3 3h14v14H3zM3 17 17 3", apagar: "M2 16h16L10 3zM8 9l4 4M12 9l-4 4",
    "apagar-pol": "M3 14 5 4l10 2 2 9zM8 8l4 4M12 8l-4 4", "apagar-linha": "M3 14 5 4l10 2 2 9zM3 18h14",
    remover: "M3 17 17 3M10 7a3 3 0 1 0 0 6 3 3 0 1 0 0-6", forcar: "M5 15 15 5M3 15a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
    editar: "M4 16l1-4 8-8 3 3-8 8zM11 6l3 3", perfil: "M2 14l4-5 4 3 4-6 4 4M2 17h16",
    "ferr-p-coord": "M3 5h14M3 10h14M3 15h9", "ferr-p-alin": "M3 16C9 16 8 4 17 4M3 16h.1M17 4h.1",
    "ferr-p-mover": SETAS, "ferr-p-lista": "M7 5h10M7 10h10M7 15h10M3 5h1M3 10h1M3 15h1",
    "cad:selecionar": CURSOR, cad: "M3 15l4-9 5 6 5-8M3 15h.1M7 6h.1M12 12h.1M17 4h.1",
    "cad:hatch": "M3 3h14v14H3zM3 9l6-6M3 15 15 3M9 17l8-8", "cad:bloco": "M10 2l7 4v8l-7 4-7-4V6zM3 6l7 4 7-4M10 10v8",
    "cad:texto": "M4 5V3h12v2M10 3v14M7 17h6", "cad:offset": "M3 12 12 3M8 17l9-9",
    "cad:trim": "M3 15a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 15a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6.5 13.5 15 3M13.5 13.5 5 3",
    "cad:fillet": "M3 3v7a7 7 0 0 0 7 7h7", "cad:juntar": "M8 12l4-4M7 9l-2 2a3 3 0 0 0 4 4l2-2M13 11l2-2a3 3 0 0 0-4-4L9 7",
    "cad:mover": SETAS, "cad:copiar": "M7 7h10v10H7zM13 7V3H3v10h4", "cad:rodar": "M16 10a6 6 0 1 1-2-4.5M16 3v4h-4",
    "cota:selecionar": CURSOR, "cota:medir": "M3 13 13 3l4 4L7 17zM6 10l1.5 1.5M9 7l1.5 1.5M12 4l1.5 1.5",
    "cota:distancia": "M3 6v8M17 6v8M3 10h14M3 10l2-2M3 10l2 2M17 10l-2-2M17 10l-2 2", "cota:area": "M3 15 6 4l9 2 2 9z",
    "cota:angulo": "M3 17h14M3 17 14 4M10 17a7 7 0 0 0-2-5", "cota:inclinacao": "M3 16 17 6v10zM12 16a5 5 0 0 0-1-3",
    "cota:rumo": "M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0M10 5l2 5-2 5-2-5z", "cota:coord": "M10 18s-5-5-5-9a5 5 0 0 1 10 0c0 4-5 9-5 9zM10 9h.1",
    mover: "M7 10V4a1.5 1.5 0 0 1 3 0v5V3a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v7a6 6 0 0 1-6 6c-3 0-4-2-6-5l-1.5-2.5a1.4 1.4 0 0 1 2.4-1.5z",
    "cad:esticar": "M3 3h7v7H3zM10 10l7 7M13 17h4v-4", "cad:matriz": "M3 3h4v4H3zM13 3h4v4h-4zM3 13h4v4H3zM13 13h4v4h-4z",
    "cad:chanfro": "M3 3v9l5 5h9", "cad:alongar": "M2 10h11M13 10l-3-3M13 10l-3 3M16 6v8",
    "cad:alinhar": "M3 15 9 5M11 15l6-10M3 15h8M9 5h8", "cad:dividir": "M2 10h16M6 7v6M10 7v6M14 7v6",
    "cad:copiarprop": "M4 3h10v5H4zM9 8v3M7 11h4v6H7z", "cad:duplicados": "M3 3h9v9H3zM8 8h9v9H8zM10 12l2 2 3-4",
    "cad:selrapida": "M3 4h14l-5 6v6l-4-2v-4z",
    "cota:continua": "M2 6v8M10 6v8M18 6v8M2 10h16", "cota:base": "M3 4v13M17 8v9M11 12v5M3 8h14M3 12h8",
    "cota:raio": "M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0M10 10l5-5M15 5l-3 .5M15 5l-.5 3",
    "cota:diametro": "M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0M5 15 15 5M15 5l-3 .5M15 5l-.5 3M5 15l3-.5M5 15l.5-3",
    "cota:chamada": "M3 17l7-7h7M3 17l1-3M3 17l3-1M11 4h6v4h-6z",
    "cad:parcela": "M3 4h14v12H3zM10 7v6M7 10h6", "cad:parcela-linha": "M3 15 5 4l10 1 2 10zM12 9l5 3-2 .5-1 2z",
    "cad:parcela-desenhar": "M3 15 5 5l7-1M5 16l1-3 7-7 2 2-7 7z", "pc-csv": "M3 4h14v12H3zM3 8h14M3 12h14M8 4v12",
    "cad:desmembrar": "M3 4h14v12H3zM9 2v16", "cad:unir": "M2 5h7v10H2zM11 5h7v10h-7zM8 10h4",
    modo: "M3 3h14v4H3zM3 10h4v7H3zM10 10h7v7h-7z", generico: "M4 4h12v12H4z",
  };
  const icone = (k) => `<svg class="fita-ic" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="${ICONES[k] || ICONES.generico}"/></svg>`;

  /* ---------------------------------------------------------------- secções de cada grupo (nome curto na fita) */
  // [nome da secção, [chaves dos botões: data-ferr ou id]]; botões que não estejam aqui vão para a última secção
  const SECCOES = {
    superficie: [[IDIOMA.t("Triangulação"), ["virar", "apagar", "apagar-pol", "apagar-linha", "forcar"]], [IDIOMA.t("Pontos"), ["remover", "editar"]]],
    perfis: [[IDIOMA.t("Criar"), ["perfil", "ferr-p-coord", "ferr-p-alin"]], [IDIOMA.t("Editar"), ["ferr-p-mover", "ferr-p-lista"]]],
    cad: [[IDIOMA.t("Desenhar"), ["cad", "cad:hatch", "cad:bloco", "cad:texto"]],
          [IDIOMA.t("Modificar"), ["cad:offset", "cad:trim", "cad:fillet", "cad:juntar", "cad:mover", "cad:copiar", "cad:rodar"]],
          [IDIOMA.t("Editar"), ["cad:esticar", "cad:matriz", "cad:chanfro", "cad:alongar", "cad:alinhar", "cad:dividir", "cad:copiarprop", "cad:duplicados", "cad:selrapida"]]],
    cotas: [[IDIOMA.t("Medir"), ["cota:medir"]], [IDIOMA.t("Cotar"), ["cota:distancia", "cota:area", "cota:angulo", "cota:inclinacao", "cota:rumo", "cota:coord"]],
            [IDIOMA.t("Série e anotar"), ["cota:continua", "cota:base", "cota:raio", "cota:diametro", "cota:chamada"]]],
    parcelas: [[IDIOMA.t("Criar"), ["cad:parcela", "cad:parcela-linha", "cad:parcela-desenhar"]], [IDIOMA.t("Dividir"), ["cad:desmembrar", "cad:unir"]], [IDIOMA.t("Saídas"), ["pc-csv"]]],
  };
  const CURTO = { [IDIOMA.t("Apagar triângulos")]: IDIOMA.t("Apagar"), [IDIOMA.t("Apagar por polígono")]: IDIOMA.t("Por polígono"), [IDIOMA.t("Apagar por polilinha")]: IDIOMA.t("Por polilinha"),
    [IDIOMA.t("Virar aresta")]: IDIOMA.t("Virar"), [IDIOMA.t("Tirar ponto")]: IDIOMA.t("Tirar"), [IDIOMA.t("Forçar aresta")]: IDIOMA.t("Forçar"), [IDIOMA.t("Editar ponto")]: IDIOMA.t("Editar"),
    [IDIOMA.t("Por coordenadas…")]: IDIOMA.t("Coordenadas…"), [IDIOMA.t("Por alinhamento…")]: IDIOMA.t("Alinhamento…"), [IDIOMA.t("Mover pontos")]: IDIOMA.t("Mover pontos"), [IDIOMA.t("Lista de perfis")]: IDIOMA.t("Lista") };
  const chave = (b) => b.dataset.ferr || b.id;
  const COMPACTAS = new Set([IDIOMA.t("Editar")]);   // secções de botões pequenos (3 filas, ícone e nome lado a lado)

  /* ---------------------------------------------------------------- grupo Parcelas (usa os botões do painel) */
  function grupoParcelas() {
    const g = document.createElement("div");
    g.className = "ferr-grupo"; g.setAttribute("role", "tabpanel"); g.dataset.grupo = "parcelas"; g.hidden = true;
    const def = [
      ["cad:parcela", "pc-ferr", IDIOMA.t("＋ Parcela"), IDIOMA.t("Clique dentro de uma área fechada pelas linhas do CAD")],
      ["cad:parcela-linha", "pc-linha", IDIOMA.t("Da polilinha"), IDIOMA.t("Clique numa polilinha fechada do CAD: a parcela fica ligada a ela")],
      ["cad:parcela-desenhar", "pc-desenhar", IDIOMA.t("Desenhar"), IDIOMA.t("Clique os vértices; Enter ou duplo clique termina (cria a polilinha na camada PARCELAS)")],
      ["cad:desmembrar", "pc-desmembrar", IDIOMA.t("Desmembrar"), IDIOMA.t("Dividir uma parcela em duas: pela linha da divisória ou pela área (DES)")],
      ["cad:unir", "pc-unir", IDIOMA.t("Unir"), IDIOMA.t("Juntar duas parcelas vizinhas numa só (UNI)")],
      [null, "pc-csv", IDIOMA.t("Quadro de áreas"), IDIOMA.t("Quadro de áreas das parcelas (CSV)")],
    ];
    for (const [f, alvo, txt, tit] of def) {
      const b = document.createElement("button");
      b.type = "button"; b.title = tit; b.textContent = txt;
      if (f) { b.dataset.ferr = f; b.setAttribute("aria-pressed", "false"); } else b.id = "fita-" + alvo;
      b.dataset.fitaChave = f || alvo;
      b.addEventListener("click", () => {
        const o = document.getElementById(alvo);
        if (o && !o.disabled) { o.click(); return; }
        if (f && typeof window.ferramenta === "function") window.ferramenta(S.ferr === f ? "cad:selecionar" : f);
        else window.Subabas?.mostrar?.("parcelas");
      });
      g.appendChild(b);
    }
    return g;
  }
  const ultimoGrupo = [...ferr.querySelectorAll(".ferr-grupo")].pop();
  if (ultimoGrupo && !ferr.querySelector('.ferr-grupo[data-grupo="parcelas"]')) ultimoGrupo.after(grupoParcelas());

  /* ---------------------------------------------------------------- arrumar cada grupo em secções, com ícones */
  function arrumar(g) {
    const secs = SECCOES[g.dataset.grupo];
    const botoes = [...g.querySelectorAll("button")];
    for (const b of botoes) {
      if (b.querySelector(".fita-ic")) continue;
      const k = b.dataset.fitaChave || chave(b);
      const kbd = b.querySelector("kbd");
      const txt = [...b.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
      b.querySelectorAll(":scope > :not(kbd)").forEach((n) => n.remove());
      [...b.childNodes].filter((n) => n.nodeType === 3).forEach((n) => n.remove());
      b.insertAdjacentHTML("afterbegin", `${icone(k)}<span class="fita-nome" data-curto="${(CURTO[txt] || txt).replace(/"/g, "&quot;")}">${txt}</span>`);
      if (kbd) b.appendChild(kbd);
    }
    if (!secs || g.querySelector(".fita-sec")) return;
    g.querySelectorAll(":scope > .sep").forEach((s) => s.remove());
    const usados = new Set();
    const criar = (nome) => {
      const s = document.createElement("div"); s.className = "fita-sec" + (COMPACTAS.has(nome) ? " fita-compacta" : "");
      s.innerHTML = `<div class="fita-bts"></div><div class="fita-rot">${nome}</div>`;
      g.appendChild(s); return s.querySelector(".fita-bts");
    };
    let ultima = null;
    for (const [nome, ks] of secs) {
      const caixa = criar(nome); ultima = caixa;
      for (const k of ks) {
        const b = botoes.find((x) => (x.dataset.fitaChave || chave(x)) === k);
        if (b) { caixa.appendChild(b); usados.add(b); }
      }
    }
    for (const b of botoes) if (!usados.has(b) && ultima) ultima.appendChild(b);       // botões que outros módulos juntem
  }
  ferr.querySelectorAll(".ferr-grupo").forEach(arrumar);

  // a seta (Selecionar), sempre à vista, no princípio (topo_seta.js junta-lhe o filtro)
  const seta = document.getElementById("ferr-seta"), setaSec = document.createElement("div"); setaSec.className = "fita-sec fita-seta";
  setaSec.innerHTML = `<div class="fita-bts"></div><div class="fita-rot">${IDIOMA.t("Selecionar")}</div>`;
  if (seta) {
    seta.textContent = "";
    seta.insertAdjacentHTML("afterbegin", `${icone("cad:selecionar")}<span class="fita-nome" data-curto="${IDIOMA.t("Selecionar")}">${IDIOMA.t("Selecionar")}</span>`);
    ferr.querySelector(".ferr-grupo").before(setaSec); setaSec.querySelector(".fita-bts").append(seta);
  }

  // Navegar e o botão de trocar fita/coluna, numa secção "Vista" no fim
  const nav = ferr.querySelector(':scope > button[data-ferr="mover"]');
  const vistaSec = document.createElement("div"); vistaSec.className = "fita-sec fita-vista";
  vistaSec.innerHTML = `<div class="fita-bts"></div><div class="fita-rot">${IDIOMA.t("Navegação")}</div>`;
  const modoBtn = document.createElement("button");
  modoBtn.type = "button"; modoBtn.id = "fita-modo";
  modoBtn.innerHTML = `${icone("modo")}<span class="fita-nome" data-curto="${IDIOMA.t("Coluna")}">${IDIOMA.t("Coluna")}</span>`;
  if (nav) {
    const kbd = nav.querySelector("kbd"); nav.textContent = "";
    nav.insertAdjacentHTML("afterbegin", `${icone("mover")}<span class="fita-nome" data-curto="${IDIOMA.t("Navegar")}">${IDIOMA.t("Navegar")}</span>`);
    if (kbd) nav.appendChild(kbd);
    vistaSec.querySelector(".fita-bts").append(nav, modoBtn);
  } else vistaSec.querySelector(".fita-bts").append(modoBtn);
  ferr.querySelector(":scope > .ferr-sep")?.remove();
  ferr.appendChild(vistaSec);

  // botões que outros módulos acrescentem mais tarde a um grupo: também levam ícone
  new MutationObserver(() => ferr.querySelectorAll(".ferr-grupo").forEach((g) => {
    if ([...g.querySelectorAll("button")].some((b) => !b.querySelector(".fita-ic"))) arrumar(g);
  })).observe(ferr, { childList: true, subtree: true });

  /* ---------------------------------------------------------------- estilo */
  const css = document.createElement("style");
  css.textContent = `
  .fita-sec { display: contents; } .fita-bts { display: contents; } .fita-rot { display: none; }
  #ferramentas .fita-ic { flex: none; width: 16px; height: 16px; margin-right: 8px; fill: none; stroke: currentColor; stroke-width: 1.5;
    stroke-linecap: round; stroke-linejoin: round; opacity: .85; }
  #ferramentas button .fita-nome { flex: 1; }
  #ferramentas .fita-vista { display: flex; flex-direction: column; gap: 2px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--linha); }
  #ferramentas .fita-vista .fita-bts { display: flex; flex-direction: column; gap: 2px; }
  #ferramentas #fita-modo .fita-nome::after { content: "${IDIOMA.t(" em cima")}"; }

  #vista.com-fita { --fita-h: 68px; }
  #vista.com-fita:has(#ferramentas:not([hidden])) #cv { left: 0; width: 100%; top: var(--fita-h); height: calc(100% - var(--fita-h)); }
  #vista.com-fita:has(#ferramentas:not([hidden])) #painel-perfil, #vista.com-fita:has(#ferramentas:not([hidden])) #doca { left: 0; }
  @media (max-height: 760px) { #vista.com-fita .fita-rot { display: none !important; } }   /* ecrã baixo: sem os nomes das secções */
  #vista.com-fita #ferramentas { right: 0; bottom: auto; width: auto; height: var(--fita-h); flex-direction: row; align-items: stretch; gap: 0;
    padding: 4px 6px 2px; border-right: 0; border-bottom: 1px solid var(--linha); overflow-x: auto; overflow-y: hidden; }
  #vista.com-fita #ferr-titulo { display: none; }
  #vista.com-fita #ferr-vazio { align-self: center; margin: 0 12px; max-width: 360px; }
  #vista.com-fita .ferr-grupo:not([hidden]) { display: flex; flex-direction: row; gap: 0; }
  #vista.com-fita .fita-sec { display: flex; flex-direction: column; padding: 0 6px; border-right: 1px solid var(--linha-suave, var(--linha)); }
  #vista.com-fita .fita-bts { display: flex; flex-direction: row; gap: 1px; flex: 1; }
  #vista.com-fita .fita-rot { display: block; text-align: center; font-size: 10.5px; color: var(--suave); padding-top: 1px; white-space: nowrap; }
  #vista.com-fita .fita-vista { flex-direction: column; margin: 0 0 0 auto; padding: 0 0 0 6px; border: 0; border-left: 1px solid var(--linha-suave, var(--linha)); }
  #vista.com-fita .fita-vista .fita-bts { flex-direction: row; }
  #vista.com-fita #ferramentas button { position: relative; flex-direction: column; justify-content: center; gap: 3px; width: auto; min-width: 54px;
    max-width: 86px; padding: 3px 5px; font-size: 11px; line-height: 1.1; text-align: center; white-space: nowrap; border-color: transparent; background: transparent; }
  #vista.com-fita #ferramentas button:hover:not(:disabled) { background: var(--elevado); }
  #vista.com-fita #ferramentas button[aria-pressed=true] { background: var(--destaque-suave); color: var(--destaque); border-color: transparent; }
  #vista.com-fita #ferramentas .fita-ic { width: 20px; height: 20px; margin: 0; }
  #vista.com-fita #ferramentas button .fita-nome { flex: none; font-size: 0; }
  #vista.com-fita #ferramentas button .fita-nome::before { content: attr(data-curto); font-size: 11px; }
  #vista.com-fita #ferramentas #fita-modo .fita-nome::after { content: ""; }
  #vista.com-fita .fita-compacta { flex: 0 0 auto; }
  #vista.com-fita .fita-compacta .fita-bts { display: grid; grid-template-rows: repeat(3, 1fr); grid-auto-flow: column; grid-auto-columns: max-content; gap: 0 2px; }
  #vista.com-fita #ferramentas .fita-compacta button { flex-direction: row; justify-content: flex-start; gap: 4px; min-width: 0; max-width: none; padding: 0 6px; }
  #vista.com-fita #ferramentas .fita-compacta .fita-ic { width: 14px; height: 14px; }
  #vista.com-fita #ferramentas kbd { position: absolute; top: 2px; right: 3px; margin: 0; padding: 0 2px; font-size: 9px; line-height: 1.2; opacity: .7; }`;
  document.head.appendChild(css);

  /* ---------------------------------------------------------------- modo (fita / coluna) */
  function aplicarModo(fita) {
    vista.classList.toggle("com-fita", fita);
    modoBtn.title = fita ? IDIOMA.t("Pôr as ferramentas numa coluna à esquerda do desenho (como antes)") : IDIOMA.t("Pôr as ferramentas numa fita em cima do desenho, como no CAD");
    modoBtn.querySelector(".fita-nome").dataset.curto = fita ? IDIOMA.t("Coluna") : IDIOMA.t("Fita");
    modoBtn.querySelector(".fita-nome").textContent = fita ? IDIOMA.t("Coluna") : IDIOMA.t("Ferramentas");
    try { localStorage.setItem(CHAVE, fita ? "fita" : "coluna"); } catch (e) { /* nada */ }
    window.dispatchEvent(new Event("resize"));            // o desenho mede o canvas outra vez
  }
  let inicial = "fita";
  try { inicial = localStorage.getItem(CHAVE) || "fita"; } catch (e) { /* nada */ }
  modoBtn.addEventListener("click", () => aplicarModo(!vista.classList.contains("com-fita")));
  aplicarModo(inicial === "fita");
  window.FITA = { aplicarModo, emFita: () => vista.classList.contains("com-fita") };
})();
