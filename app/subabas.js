/* subabas.js: separadores dentro de uma página (Projeto, Nuvens, Superfície, Códigos)
 *
 * Marcação:
 *   <div role="tablist" data-subabas="projeto">
 *     <button role="tab" data-aba="pontos">Pontos <span class="conta" data-espelho="#n-pontos"></span></button>
 *   </div>
 *   <div role="tabpanel" data-aba="pontos">…</div>
 *
 * - Lembra o último separador de cada página (e aceita #aba=pontos no endereço).
 * - Se algum código pedir scrollIntoView de um elemento num separador escondido,
 *   o separador abre-se primeiro (os botões que já existiam continuam a funcionar).
 * - data-espelho copia um número que o código da página já escreve (ex.: #n-pontos).
 * - data-recolher="#alvo": clicar no separador aberto recolhe o painel (barra lateral).
 */
(() => {
  const listas = [...document.querySelectorAll("[role=tablist][data-subabas]")];
  if (!listas.length) return;

  const painelDe = (lista, nome) =>
    document.querySelector(`[role=tabpanel][data-aba="${nome}"][data-de="${lista.dataset.subabas}"]`) ||
    document.querySelector(`[role=tabpanel][data-aba="${nome}"]`);

  function mostrar(lista, nome, { guardar = true, foco = false } = {}) {
    const botoes = [...lista.querySelectorAll("[role=tab]")];
    if (!botoes.some((b) => b.dataset.aba === nome)) nome = botoes[0].dataset.aba;
    for (const b of botoes) {
      const sim = b.dataset.aba === nome;
      b.setAttribute("aria-selected", sim);
      b.tabIndex = sim ? 0 : -1;
      const p = painelDe(lista, b.dataset.aba);
      if (p) p.hidden = !sim;
      if (sim && foco) b.focus();
    }
    const alvo = lista.dataset.recolher && document.querySelector(lista.dataset.recolher);
    if (alvo && alvo.hasAttribute("data-recolhido")) { alvo.removeAttribute("data-recolhido"); avisarTamanho(); }
    if (guardar) try { sessionStorage.setItem("aba:" + lista.dataset.subabas, nome); } catch {}
    lista.dispatchEvent(new CustomEvent("subaba", { detail: nome, bubbles: true }));
  }

  function avisarTamanho() { requestAnimationFrame(() => window.dispatchEvent(new Event("resize"))); }

  for (const lista of listas) {
    for (const b of lista.querySelectorAll("[role=tab]")) {
      const p = painelDe(lista, b.dataset.aba);
      if (p) { p.id ||= "painel-" + b.dataset.aba; b.setAttribute("aria-controls", p.id); }
      b.addEventListener("click", () => {
        const alvo = lista.dataset.recolher && document.querySelector(lista.dataset.recolher);
        if (alvo && b.getAttribute("aria-selected") === "true") {
          alvo.toggleAttribute("data-recolhido");
          b.setAttribute("aria-expanded", !alvo.hasAttribute("data-recolhido"));
          avisarTamanho();
          return;
        }
        mostrar(lista, b.dataset.aba);
      });
    }
    // setas do teclado entre separadores
    lista.addEventListener("keydown", (e) => {
      const vertical = lista.getAttribute("aria-orientation") === "vertical";
      const seg = vertical ? "ArrowDown" : "ArrowRight", ant = vertical ? "ArrowUp" : "ArrowLeft";
      if (![seg, ant, "Home", "End"].includes(e.key)) return;
      const bs = [...lista.querySelectorAll("[role=tab]")].filter((b) => !b.hidden);
      let i = bs.indexOf(document.activeElement);
      if (i < 0) return;
      i = e.key === "Home" ? 0 : e.key === "End" ? bs.length - 1 : (i + (e.key === seg ? 1 : -1) + bs.length) % bs.length;
      e.preventDefault();
      mostrar(lista, bs[i].dataset.aba, { foco: true });
    });

    const doEndereco = (location.hash.match(/aba=([\w-]+)/) || [])[1];
    let guardada = null;
    try { guardada = sessionStorage.getItem("aba:" + lista.dataset.subabas); } catch {}
    mostrar(lista, doEndereco || guardada || lista.querySelector("[role=tab]").dataset.aba, { guardar: false });
  }

  // números nos separadores, copiados de onde a página já os escreve
  for (const s of document.querySelectorAll("[data-espelho]")) {
    const fonte = document.querySelector(s.dataset.espelho);
    if (!fonte) continue;
    const copiar = () => { s.textContent = fonte.textContent.replace(/[()]/g, "").trim(); };
    copiar();
    new MutationObserver(copiar).observe(fonte, { childList: true, characterData: true, subtree: true });
  }

  // abrir o separador certo quando a página quer mostrar algo que está noutro
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (...args) {
    const p = this.closest?.("[role=tabpanel][data-aba]");
    if (p && p.hidden) {
      const lista = listas.find((l) => painelDe(l, p.dataset.aba) === p);
      if (lista) mostrar(lista, p.dataset.aba);
    }
    return original.apply(this, args);
  };

  window.Subabas = {
    mostrar(nome, lista = listas[0]) { mostrar(lista, nome); },
  };
})();
