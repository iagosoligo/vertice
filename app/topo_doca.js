// topo_doca.js — Doca em baixo do mapa (como a dos perfis) para os gráficos e editores visuais que ficam pequenos no painel
// da direita: o perfil longitudinal da drenagem, o perfil de uma linha (Ajustes), a zona de um grupo de pontos.
// DOCA.abrir({ id, titulo, html | no, aoFechar, aoMudar }): "no" é um elemento que já existe (volta ao sítio ao fechar).
(function () {
  "use strict";
  const el = document.createElement("div"); el.id = "doca"; el.hidden = true;
  el.innerHTML = `<div class="doca-puxa" title="${IDIOMA.t("Arraste para mudar a altura")}"></div>
    <div class="doca-cab"><strong id="doca-titulo"></strong><span class="doca-esp"></span><button id="doca-fechar">${IDIOMA.t("Fechar")}</button></div>
    <div id="doca-corpo"></div>`;
  (document.getElementById("vista") || document.body).appendChild(el);
  const css = document.createElement("style");
  css.textContent = `#doca { position: absolute; left: 0; right: 0; bottom: 0; height: 40%; min-height: 180px; z-index: 6; display: flex; flex-direction: column;
      background: var(--fundo-2, #1c2126); border-top: 1px solid var(--linha, #343d46); box-shadow: 0 -6px 18px rgba(0,0,0,.35); }
    #doca[hidden] { display: none; }
    #vista:has(#ferramentas:not([hidden])) #doca { left: var(--ferr-w); }
    #doca .doca-puxa { height: 6px; cursor: ns-resize; flex: none; }
    #doca .doca-puxa:hover { background: rgba(242,194,0,.35); }
    #doca .doca-cab { display: flex; align-items: center; gap: 10px; padding: 2px 12px 6px; border-bottom: 1px solid var(--linha-suave, #2b333b); }
    #doca .doca-cab strong { font: 600 14px/1.2 var(--letra-titulo, "Segoe UI", Arial); } #doca .doca-esp { flex: 1; }
    #doca-corpo { flex: 1; min-height: 0; overflow: auto; padding: 6px 12px; }
    #doca-corpo > svg, #doca-corpo > canvas { display: block; width: 100%; height: 100%; }`;
  document.head.appendChild(css);
  let atual = null;
  const corpo = el.querySelector("#doca-corpo");
  function abrir(o) {
    if (atual && atual.id !== o.id) fechar();
    el.querySelector("#doca-titulo").textContent = o.titulo || "";
    if (o.no) {
      if (!atual || atual.no !== o.no) { const ph = document.createComment("doca"); o.no.parentNode?.insertBefore(ph, o.no); corpo.innerHTML = ""; corpo.appendChild(o.no); atual = { ...o, ph }; }
      else atual = { ...atual, ...o };
    } else { corpo.innerHTML = o.html || ""; atual = { ...(atual?.id === o.id ? atual : {}), ...o }; }
    el.hidden = false; requestAnimationFrame(() => atual?.aoMudar?.());
    return corpo;
  }
  function fechar(id) {
    if (!atual || (id && atual.id !== id)) return;
    const a = atual; atual = null;
    if (a.no && a.ph?.parentNode) { a.ph.parentNode.insertBefore(a.no, a.ph); a.ph.remove(); }
    corpo.innerHTML = ""; el.hidden = true; a.aoFechar?.();
  }
  el.querySelector("#doca-fechar").onclick = () => fechar();
  // mudar a altura arrastando a borda de cima
  const puxa = el.querySelector(".doca-puxa");
  puxa.addEventListener("pointerdown", (e) => {
    const y0 = e.clientY, h0 = el.getBoundingClientRect().height, pai = el.parentElement.getBoundingClientRect().height; puxa.setPointerCapture(e.pointerId);
    const mv = (ev) => { el.style.height = Math.max(160, Math.min(pai - 60, h0 + (y0 - ev.clientY))) + "px"; atual?.aoMudar?.(); };
    const up = () => { puxa.removeEventListener("pointermove", mv); puxa.removeEventListener("pointerup", up); };
    puxa.addEventListener("pointermove", mv); puxa.addEventListener("pointerup", up);
  });
  window.DOCA = { abrir, fechar, corpo: () => corpo, aberta: (id) => atual?.id === id };
})();
