// topo_quad.js — Gabinete: menu rápido junto ao cursor (como o "Quad" do BricsCAD), fase 4 do Gabinete tipo CAD.
// No Selecionar do Desenho, parar o cursor meio segundo sobre um objeto que está selecionado mostra, ao lado dele, as
// ações mais usadas (mover, copiar, rodar, escala, espelhar, offset, matriz, alinhar, copiar propriedades, apagar).
// Some ao afastar o cursor, com Esc ou ao clicar noutro sítio. Liga/desliga-se no botão QUAD da barra de estado.
(function () {
  "use strict";
  if (typeof S === "undefined" || typeof cv === "undefined" || !window.CAD) return;
  const ACOES = [
    ["cad:mover", IDIOMA.t("Mover")], ["cad:copiar", IDIOMA.t("Copiar")], ["cad:rodar", IDIOMA.t("Rodar")], ["cad:escala", IDIOMA.t("Escala")],
    ["cad:espelhar", IDIOMA.t("Espelhar")], ["cad:offset", IDIOMA.t("Offset"), (n) => n === 1], ["cad:matriz", IDIOMA.t("Matriz")], ["cad:alinhar", IDIOMA.t("Alinhar")],
    ["cad:copiarprop", IDIOMA.t("Copiar propriedades"), (n) => n === 1], ["apagar", IDIOMA.t("Apagar")],
  ];
  const svg = (d) => `<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="${d}"/></svg>`;
  const PROPRIOS = { apagar: svg("M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11M9 9v5M11 9v5"), "cad:escala": svg("M3 17V9h8v8zM11 9l6-6M13 3h4v4"),
                     "cad:espelhar": svg("M10 2v16M8 5 3 15h5zM12 5l5 10h-5z") };
  const css = document.createElement("style");
  css.textContent = `
  #cad-quad { position: fixed; z-index: 58; display: grid; grid-template-columns: repeat(5, 30px); gap: 2px; padding: 4px;
    background: rgba(28,33,38,.96); border: 1px solid var(--linha, #3a4148); border-radius: 7px; box-shadow: 0 6px 18px rgba(0,0,0,.45); }
  #cad-quad button { width: 30px; height: 28px; padding: 0; display: grid; place-items: center; background: none; border: 1px solid transparent;
    border-radius: 4px; color: var(--texto, #e6e8ea); cursor: pointer; }
  #cad-quad button:hover { background: rgba(76,157,255,.2); border-color: rgba(76,157,255,.5); }
  #cad-quad svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.5; margin: 0; }
  #cad-quad .rot { grid-column: 1 / -1; font: 11px Segoe UI, Arial; color: var(--suave, #8a939b); padding: 0 3px 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }`;
  document.head.appendChild(css);

  let quad = null, tempo = null, ultimo = null;
  const ligado = () => window.CAD.estadoLigado?.("quad") !== false;
  const icone = (f) => document.querySelector(`#ferramentas button[data-ferr="${f}"] svg`)?.outerHTML || PROPRIOS[f] || svg("M4 4h12v12H4z");
  function fechar() { quad?.remove(); quad = null; }
  function abrir(x, y) {
    const ids = window.CAD.selecionados(), n = ids.length;
    fechar();
    quad = document.createElement("div"); quad.id = "cad-quad"; quad.setAttribute("role", "menu");
    const acoes = ACOES.filter(([, , cond]) => !cond || cond(n));
    quad.innerHTML = `<div class="rot">${n} ${n === 1 ? "objeto" : "objetos"}</div>` +
      acoes.map(([f, nome]) => `<button type="button" data-f="${f}" title="${nome}" aria-label="${nome}">${icone(f)}</button>`).join("");
    document.body.appendChild(quad);
    const w = quad.offsetWidth, h = quad.offsetHeight;
    quad.style.left = `${Math.min(innerWidth - w - 6, x + 18)}px`; quad.style.top = `${Math.max(6, Math.min(innerHeight - h - 6, y - h - 10))}px`;
    quad.onmousedown = (e) => e.stopPropagation();
    quad.onclick = (e) => {
      const b = e.target.closest("button[data-f]"); if (!b) return;
      const f = b.dataset.f; fechar();
      if (f === "apagar") document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
      else { const bt = document.querySelector(`#ferramentas button[data-ferr="${f}"]`); if (bt) bt.click(); else window.ferramenta(f); }
    };
  }
  window.addEventListener("mousemove", (e) => {
    if (quad) {   // afastou-se do menu e do sítio onde ele abriu: fecha
      const r = quad.getBoundingClientRect(), dentro = e.clientX >= r.left - 40 && e.clientX <= r.right + 40 && e.clientY >= r.top - 40 && e.clientY <= r.bottom + 40;
      if (!dentro && Math.hypot(e.clientX - ultimo[0], e.clientY - ultimo[1]) > 60) fechar();
      return;
    }
    clearTimeout(tempo);
    if (!ligado() || e.target !== cv || e.buttons || S.ferr !== "cad:selecionar") return;
    const x = e.clientX, y = e.clientY;
    tempo = setTimeout(() => {
      if (S.ferr !== "cad:selecionar" || !ligado()) return;
      const o = window.CAD.preSelecao?.(), ids = window.CAD.selecionados?.() || [];
      if (!o || !ids.includes(o.id)) return;
      ultimo = [x, y]; abrir(x, y);
    }, 500);
  }, true);
  window.addEventListener("mousedown", (e) => { clearTimeout(tempo); if (quad && !quad.contains(e.target)) fechar(); }, true);
  window.addEventListener("keydown", (e) => { if (quad && e.key === "Escape") { e.stopImmediatePropagation(); fechar(); } }, true);
  window.addEventListener("wheel", () => { clearTimeout(tempo); fechar(); }, true);
  window.CAD_QUAD = { abrir, fechar, aberto: () => !!quad };
})();
