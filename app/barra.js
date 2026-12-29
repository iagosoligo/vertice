// barra.js — Barra de cima igual em todas as páginas (separadores pela ordem do trabalho).
//
// Carrega-se logo a seguir ao </header> de cada página (antes dos scripts da página, que ainda podem acertar os
// links pelos ids: aba-inicio, aba-projeto, aba-visualizador, aba-registo, aba-superficie, aba-sigef, aba-foto, aba-gnss, aba-voos, aba-regras).
// O projeto (ou a nuvem) aberto passa de página para página: vem do endereço (?projeto= / ?nuvem=) e, nas páginas
// que não o têm (Início, Voos, Biblioteca), lembra-se o último desta sessão. O que não se pode abrir sem projeto
// fica cinzento, com a explicação, em vez de desaparecer.
// À vista ficam as páginas de todos os dias (SEMPRE), as fixadas (📌, guardadas neste computador) e a que está aberta;
// as outras vivem no menu "Mais".
(function () {
  "use strict";
  const t = window.IDIOMA ? IDIOMA.t   // idioma.js (a página carrega-o no <head>); sem ele, a origem
    : (f, v) => Object.entries(v || {}).reduce((s, [k, x]) => s.split("{" + k + "}").join(x), f.replace(/\|[^|]*$/, ""));
  const nav = document.querySelector("header nav.abas");
  if (!nav || nav.dataset.barra) return;
  nav.dataset.barra = "1";
  const PARAMS = new URLSearchParams(location.search);
  const CHAVE = "vertice_contexto";
  let projeto = PARAMS.get("projeto"), nuvem = projeto ? null : PARAMS.get("nuvem");
  try {
    if (projeto || nuvem) sessionStorage.setItem(CHAVE, JSON.stringify(projeto ? { projeto } : { nuvem }));
    else { const c = JSON.parse(sessionStorage.getItem(CHAVE) || "null"); if (c) { projeto = c.projeto || null; nuvem = c.nuvem || null; } }
  } catch (e) { /* sem armazenamento: só o do endereço */ }
  const qs = (o) => { const s = new URLSearchParams(o).toString(); return s ? "?" + s : ""; };
  const ctx = projeto ? { projeto } : nuvem ? { nuvem } : {};
  // precisa: "projeto" (só com projeto), "algo" (projeto ou nuvem), null (abre sempre)
  const ABAS = [
    { id: "aba-inicio", pag: "inicio.html", nome: t("Início"), dica: t("Projetos e nuvens: abrir, criar, processar nuvens, fila de processamento"), leva: {} },
    { id: "aba-projeto", pag: "projeto.html", nome: t("Projeto"), precisa: "projeto", dica: t("O projeto: nuvens, superfícies e saídas, pontos, grupos, verificação, Google Earth"), leva: { projeto } },
    { id: "aba-visualizador", pag: "visualizador.html", nome: t("Visualizador"), precisa: "algo", dica: t("Nuvens em 3D: picar pontos, cortes e solo"), leva: ctx },
    { id: "aba-registo", pag: "registo.html", nome: t("Registo"), precisa: "projeto", dica: t("Registo e georreferenciação de nuvens, e correção da trajetória SLAM"), leva: { projeto } },
    { id: "aba-superficie", pag: "topo.html", nome: t("Gabinete"), dica: t("Trabalho de gabinete: pontos, superfícies, desenho CAD, cotas, parcelas, perfis, volumes e obra (estradas, rotundas, drenagem…)"), leva: ctx },
    { id: "aba-sigef", modulo: "sigef", pag: "sigef.html", nome: t("SIGEF"), precisa: "projeto", dica: t("SIGEF (INCRA, Brasil): parcelas e vértices do imóvel rural, códigos do credenciado, confrontantes e parcelas já certificadas"), leva: { projeto } },
    { id: "aba-layout", modulo: "layout", pag: "layout.html", nome: t("Layout"), precisa: "projeto", dica: t("Layouts de impressão: folhas com desenho, tabelas, textos e imagens, editáveis (PDF e DXF)"), leva: { projeto } },
    { id: "aba-foto", modulo: "fotogrametria", pag: "fotogrametria.html", nome: t("Fotogrametria"), precisa: "projeto", dica: t("Fotogrametria do projeto: planear, voos, apoio, processar, resultados"), leva: { projeto } },
    { id: "aba-gnss", modulo: "gnss", pag: "gnss.html", nome: t("GNSS"), precisa: "projeto", dica: t("Pós-processamento GNSS do projeto: bases, estáticos, RTK"), leva: { projeto } },
    { id: "aba-redes", modulo: "redes", pag: "redes.html", nome: t("Redes"), precisa: "projeto", dica: t("Ajustamento de poligonais e redes por MMQ: estação total, pontos GNSS"), leva: { projeto } },
    { id: "aba-voos", modulo: "voos", pag: "voos.html", nome: t("Planeador de Voos"), dica: t("Preparar e planear voos de drone (à parte dos projetos)"), leva: {} },
    { id: "aba-regras", pag: "regras.html", nome: t("Biblioteca"), dica: t("Biblioteca: códigos de pontos, estilos, blocos e desenho (partilhada por todos os projetos)"), leva: ctx },
  ];
  const aqui = location.pathname.split("/").pop() || "inicio.html";
  const FALTA = { projeto: t("Abra primeiro um projeto (no Início)"), algo: t("Abra primeiro um projeto ou uma nuvem (no Início)") };
  nav.innerHTML = "";
  for (const a of ABAS) {
    const el = document.createElement("a");
    el.id = a.id;
    if (a.modulo) el.dataset.modulo = a.modulo;
    el.textContent = a.nome;
    const pode = !a.precisa || (a.precisa === "projeto" ? !!projeto : !!(projeto || nuvem));
    if (a.pag === aqui) el.setAttribute("aria-current", "page");
    if (pode || a.pag === aqui) { el.href = "/app/" + a.pag + (a.pag === aqui ? location.search : qs(Object.fromEntries(Object.entries(a.leva).filter(([, v]) => v)))); el.title = a.dica; }
    else { el.classList.add("desligado"); el.setAttribute("aria-disabled", "true"); el.title = FALTA[a.precisa] + ". " + a.dica; }
    nav.appendChild(el);
  }
  /* ---- o menu "Mais": as páginas que não estão sempre à vista; o alfinete fixa-as na barra */
  const SEMPRE = ["aba-inicio", "aba-projeto", "aba-visualizador", "aba-superficie", "aba-layout"], CHAVE_FIXAS = "vertice_fixas";
  let fixas = []; try { fixas = JSON.parse(localStorage.getItem(CHAVE_FIXAS) || "[]"); if (!Array.isArray(fixas)) fixas = []; } catch (e) { /* nada */ }
  const links = [...nav.children], outras = links.filter((el) => !SEMPRE.includes(el.id));
  const mais = document.createElement("div"); mais.className = "abas-mais";
  mais.innerHTML = `<button type="button" id="abas-mais" aria-haspopup="true" aria-expanded="false" title="${t("As outras páginas; o alfinete fixa-as na barra")}">${t("Mais")} ▾</button><div class="abas-menu" hidden></div>`;
  const btMais = mais.firstChild, menu = mais.lastChild;
  const naBarra = (el) => SEMPRE.includes(el.id) || fixas.includes(el.id) || el.getAttribute("aria-current") === "page";
  function arrumar() {
    menu.replaceChildren();
    for (const el of links) if (naBarra(el)) nav.appendChild(el);
    nav.appendChild(mais);
    for (const el of outras) {
      const lin = document.createElement("div"); lin.className = "abas-lin"; if (el.dataset.modulo) lin.dataset.modulo = el.dataset.modulo;
      let a = el;
      if (naBarra(el)) { a = el.cloneNode(true); a.removeAttribute("id"); a.removeAttribute("aria-current"); }   // já está na barra: aqui fica uma cópia, para se poder soltar
      const fixa = fixas.includes(el.id), pin = document.createElement("button");
      pin.type = "button"; pin.className = "abas-pin"; pin.dataset.fixar = el.id; pin.setAttribute("aria-pressed", String(fixa)); pin.textContent = "📌";
      pin.title = fixa ? t("Tirar da barra") : t("Fixar na barra"); pin.setAttribute("aria-label", `${pin.title}: ${el.textContent}`);
      pin.onclick = () => { fixas = fixa ? fixas.filter((x) => x !== el.id) : [...fixas, el.id]; try { localStorage.setItem(CHAVE_FIXAS, JSON.stringify(fixas)); } catch (e) { /* nada */ } arrumar(); };
      lin.append(a, pin); menu.appendChild(lin);
    }
  }
  const abrirMais = (sim) => { menu.hidden = !sim; btMais.setAttribute("aria-expanded", String(sim)); };
  btMais.onclick = () => abrirMais(menu.hidden);
  document.addEventListener("pointerdown", (e) => { if (!menu.hidden && !mais.contains(e.target)) abrirMais(false); }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { e.stopImmediatePropagation(); abrirMais(false); btMais.focus(); } }, true);
  arrumar();
  // botão "?" à direita dos separadores: abre o manual no capítulo desta página (manual/capitulos.json)
  if (!document.getElementById("manual-abrir")) {
    const ajuda = document.createElement("a");
    ajuda.id = "manual-abrir"; ajuda.className = "manual-btn"; ajuda.textContent = "?";
    ajuda.title = t("Manual do utilizador"); ajuda.setAttribute("aria-label", t("Manual do utilizador"));
    ajuda.href = "/app/manual.html" + qs({ volta: location.href });
    ajuda.style.cssText = "margin-left:auto;align-self:center;min-width:24px;height:24px;border:1px solid var(--linha);"
      + "border-radius:50%;display:flex;align-items:center;justify-content:center;color:var(--suave);text-decoration:none;font-weight:600";
    ajuda.addEventListener("click", (e) => {
      e.preventDefault();
      fetch("/app/manual/capitulos.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => [])
        .then((caps) => { const c = caps.find((x) => (x.paginas || []).includes(aqui)) || caps[0];
          location.href = "/app/manual.html" + qs(c ? { cap: c.id, volta: location.href } : { volta: location.href }); });
    });
    nav.after(ajuda);
  }
  // um link "desligado" que uma página volte a ligar (pôs-lhe href) deixa de estar cinzento
  nav.addEventListener("click", (e) => { const a = e.target.closest("a.desligado"); if (a && !a.getAttribute("href")) e.preventDefault(); });
  new MutationObserver((ms) => { for (const m of ms) if (m.target.getAttribute && m.target.getAttribute("href")) {
    m.target.classList.remove("desligado"); m.target.removeAttribute("aria-disabled"); } }).observe(nav, { subtree: true, attributes: true, attributeFilter: ["href"] });
  // o projeto lembrado pode ter sido apagado: confirmar e mostrar o nome nas dicas
  if (projeto && !PARAMS.get("projeto")) {
    fetch("/api/projetos").then((r) => r.json()).then((lista) => {
      const p = (lista || []).find((x) => x.id === projeto);
      if (!p) { try { sessionStorage.removeItem(CHAVE); } catch (e) { /* nada */ }
        for (const id of ["aba-projeto", "aba-sigef", "aba-foto", "aba-gnss", "aba-redes"]) { const el = document.getElementById(id); if (el && el.getAttribute("aria-current") !== "page") {
          el.removeAttribute("href"); el.classList.add("desligado"); el.title = FALTA.projeto; } }
        return; }
      for (const id of ["aba-projeto", "aba-visualizador", "aba-sigef", "aba-foto", "aba-gnss", "aba-redes"]) { const el = document.getElementById(id); if (el && !el.classList.contains("desligado")) el.title = `${p.nome} — ${el.title}`; }
    }).catch(() => {});
  }
  window.BARRA = { projeto: () => projeto, nuvem: () => nuvem };
  // módulos à escolha (modulos.js): os desligados já ficam escondidos com a última escolha conhecida, sem piscar
  try { for (const m of JSON.parse(localStorage.getItem("vertice_modulos") || "null")?.desligados || []) document.documentElement.classList.add("sem-" + m); }
  catch (e) { /* sem cópia: aparece tudo até o modulos.js saber */ }
  if (!document.querySelector('script[src="/app/modulos.js"]')) {
    const s = document.createElement("script"); s.src = "/app/modulos.js"; document.head.appendChild(s);
  }
  // A barra passa a duas linhas quando a janela é estreita (muitos separadores): --altura-barra acompanha a altura real,
  // senão o que se encosta por baixo (p. ex. a barra lateral do 3D) fica tapado. A altura mínima continua a de origem.
  const cabeca = nav.closest("header");
  if (cabeca && window.ResizeObserver) {
    const raiz = document.documentElement;
    cabeca.style.minHeight = getComputedStyle(raiz).getPropertyValue("--altura-barra").trim() || "48px";
    new ResizeObserver(() => raiz.style.setProperty("--altura-barra", Math.ceil(cabeca.getBoundingClientRect().height) + "px")).observe(cabeca);
  }

  /* ---- guardar: igual em todas as páginas. As que têm botão (#btn-gravar, #btn-guardar) guardam por ele; as que guardam
     sozinhas podem dizer o estado (ESTADO_GUARDAR) e guardar já o que está à espera (window.guardarPagina). */
  window.ESTADO_GUARDAR = (estado) => {
    let e = document.getElementById("estado-gravar");
    if (!e) { const c = cabeca?.querySelector(".acoes"); if (!c) return; e = document.createElement("span"); e.id = "estado-gravar"; e.className = "estado-auto"; c.prepend(e); }
    e.textContent = estado === "feito" ? t("Guardado às {hora}", { hora: new Date().toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" }) }) : estado === "erro" ? t("Não foi guardado") : t("Alterações por guardar");
    e.classList.toggle("erro", estado === "erro");
  };
  window.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s") return;
    e.preventDefault(); e.stopImmediatePropagation();   // nunca o "guardar página" do browser
    if (document.querySelector("dialog[open]")) return;
    const el = document.activeElement; if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) { el.blur(); el.focus(); }   // o que se está a escrever também conta
    const b = document.getElementById("btn-gravar") || document.getElementById("btn-guardar");
    if (b) { if (!b.disabled) b.click(); } else window.guardarPagina?.();
  }, true);

  // o botão ⚙ das configurações dos relatórios (profissional e empresa), igual em todas as páginas
  if (!document.querySelector('script[src="/app/perfil.js"]')) {
    const s = document.createElement("script"); s.src = "/app/perfil.js"; document.head.appendChild(s);
  }
})();
