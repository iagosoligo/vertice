// topo_vista.js — Gabinete: zoom por janela, zoom anterior e vistas guardadas (fase 4 do Gabinete tipo CAD).
//   - Zoom janela (ZJ / ZW): dois cliques (ou carregar e arrastar) definem o retângulo a enquadrar; não muda a ferramenta.
//   - Zoom anterior (ZA / ZP): volta às vistas por onde se passou (as que ficaram paradas meio segundo), até 50.
//   - Vistas guardadas (VISTA): nome + centro e escala; ficam no projeto (desenho.vistas, coordenadas absolutas).
//   Botão "Zoom" na secção Vista da fita, com um menu; também na linha de comando.
(function () {
  "use strict";
  if (typeof S === "undefined" || typeof cv === "undefined") return;

  /* ---------------------------------------------------------------- histórico da câmara (zoom anterior) */
  const historico = [];
  let estavel = null, candidato = null, repor = false;
  const camIgual = (a, b) => a && b && Math.abs(a.cx - b.cx) < 1e-9 && Math.abs(a.cy - b.cy) < 1e-9 && Math.abs(a.esc - b.esc) < 1e-12;
  const camAtual = () => ({ cx: S.cam.cx, cy: S.cam.cy, esc: S.cam.esc });
  setInterval(() => {
    if (!(S.cam?.esc > 0)) return;
    const c = camAtual();
    if (!estavel) { estavel = c; return; }
    if (camIgual(c, estavel)) { candidato = null; return; }
    if (!camIgual(c, candidato)) { candidato = c; return; }   // ainda a mexer: espera que pare
    if (!repor) { historico.push(estavel); if (historico.length > 50) historico.shift(); }
    repor = false; estavel = c; candidato = null;
  }, 250);
  function irPara(c) { S.cam.cx = c.cx; S.cam.cy = c.cy; S.cam.esc = c.esc; desenhar(); }
  function zoomAnterior() {
    const atual = camAtual();
    while (historico.length && camIgual(historico.at(-1), atual)) historico.pop();
    const c = historico.pop();
    if (!c) { mensagem(IDIOMA.t("Não há vista anterior.")); return false; }
    repor = true; estavel = c; candidato = null; irPara(c);
    mensagem(historico.length ? IDIOMA.t("Zoom anterior (mais {n}).", { n: historico.length }) : IDIOMA.t("Zoom anterior.")); return true;
  }

  /* ---------------------------------------------------------------- zoom por janela */
  let janela = null;   // { a: [x, y] | null, b: [x, y] | null, arrastou }
  const enquadrar = (x0, y0, x1, y1) => {
    const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0); if (!(w > 1e-6 || h > 1e-6)) return;
    S.cam.cx = (x0 + x1) / 2; S.cam.cy = (y0 + y1) / 2;
    S.cam.esc = Math.min(W() / Math.max(w, 1e-6), H() / Math.max(h, 1e-6)) * 0.95; desenhar();
  };
  function zoomJanela() {
    janela = { a: null, b: null }; cv.style.cursor = "crosshair";
    mensagem(IDIOMA.t("Zoom janela: clique um canto e depois o canto oposto (ou carregue e arraste). Esc cancela.")); desenharLeve();
  }
  const ptRato = (e) => { const r = cv.getBoundingClientRect(); return paraMundo(e.clientX - r.left, e.clientY - r.top); };
  let engolir = 0;   // o mouseup e o click que se seguem ao fim da janela não chegam às ferramentas
  function acabarJanela(cancelar) {
    const j = janela; janela = null; cv.style.cursor = ""; engolir = Date.now();
    if (!cancelar && j?.a && j?.b) { enquadrar(j.a[0], j.a[1], j.b[0], j.b[1]); mensagem(IDIOMA.t("Zoom janela.")); }
    else { mensagem(cancelar ? IDIOMA.t("Zoom janela cancelado.") : ""); desenharLeve(); }
  }
  // em captura, antes do mapa e das ferramentas: enquanto a janela está ativa, os cliques são dela
  window.addEventListener("mousedown", (e) => {
    if (!janela || e.button !== 0 || e.target !== cv) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const p = ptRato(e);
    if (!janela.a) { janela.a = p; janela.b = p; janela.sx = e.clientX; janela.sy = e.clientY; janela.premido = true; }
    else { janela.b = p; acabarJanela(false); }
  }, true);
  window.addEventListener("mousemove", (e) => {
    if (!janela?.a) return;
    janela.b = ptRato(e);
    if (janela.premido && Math.hypot(e.clientX - janela.sx, e.clientY - janela.sy) > 6) janela.arrastou = true;
    desenharLeve();
  }, true);
  window.addEventListener("mouseup", (e) => {
    if (!janela && Date.now() - engolir < 600 && e.button === 0) { e.stopImmediatePropagation(); return; }
    if (!janela?.a || e.button !== 0) return;
    e.stopImmediatePropagation();
    janela.premido = false;
    if (janela.arrastou) { janela.b = ptRato(e); acabarJanela(false); }
  }, true);
  ["click", "dblclick"].forEach((t) => window.addEventListener(t, (e) => { if (e.target !== cv) return; if (janela || Date.now() - engolir < 600) { e.stopImmediatePropagation(); engolir = t === "click" ? 0 : engolir; } }, true));
  window.addEventListener("keydown", (e) => {
    if (!janela || e.key !== "Escape") return;
    e.stopImmediatePropagation(); e.preventDefault(); acabarJanela(true);
  }, true);
  const sobreAntes = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = () => {
    sobreAntes?.();
    if (!janela?.a || !janela.b) return;
    const [x0, y0] = paraEcra(janela.a[0], janela.a[1]), [x1, y1] = paraEcra(janela.b[0], janela.b[1]);
    ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.setLineDash([6, 4]); ctx.lineWidth = 1.2; ctx.fillStyle = "rgba(242,194,0,.06)";
    ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); ctx.restore();
  };

  /* ---------------------------------------------------------------- vistas guardadas */
  let vistas = [];   // [{ nome, e, n, esc }] (centro em coordenadas absolutas)
  const gravarVistas = () => { agendarGravacao?.(); };
  function guardarVista(nome) {
    if (nome == null) { window.PEDIR.um(IDIOMA.t("Nome da vista:"), IDIOMA.t("Vista {n}", { n: vistas.length + 1 })).then((n) => { if (n) guardarVista(n); }); return null; }
    nome = String(nome).trim();
    if (!nome) return null;
    const v = { nome, e: +(S.cam.cx + S.ox).toFixed(3), n: +(S.cam.cy + S.oy).toFixed(3), esc: S.cam.esc };
    const i = vistas.findIndex((x) => x.nome.toLowerCase() === nome.toLowerCase());
    if (i >= 0) vistas[i] = v; else vistas.push(v);
    gravarVistas(); mensagem(IDIOMA.t("Vista “{nome}” guardada.", { nome })); return v;
  }
  function abrirVista(nome) {
    const v = vistas.find((x) => x.nome.toLowerCase() === String(nome).trim().toLowerCase());
    if (!v) { mensagem(IDIOMA.t("Não há nenhuma vista “{nome}”.", { nome })); return false; }
    irPara({ cx: v.e - S.ox, cy: v.n - S.oy, esc: v.esc }); mensagem(IDIOMA.t("Vista “{nome}”.", { nome: v.nome })); return true;
  }
  function apagarVista(nome) { vistas = vistas.filter((x) => x.nome !== nome); gravarVistas(); }

  const dadosAntes = window.dadosSuperficie;
  window.dadosSuperficie = () => { const d = dadosAntes(); d.desenho = { ...(d.desenho || {}), vistas }; return d; };
  const carregarAntes = window.carregarSuperficie;
  window.carregarSuperficie = (d) => { carregarAntes(d); vistas = Array.isArray(d?.desenho?.vistas) ? d.desenho.vistas.filter((v) => v && v.nome) : []; };

  /* ---------------------------------------------------------------- botão "Zoom" na fita (secção Vista) e menu */
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const css = document.createElement("style");
  css.textContent = `
  #vista-menu { position: fixed; z-index: 60; min-width: 220px; background: var(--fundo-2, #1c2126); border: 1px solid var(--linha, #3a4148);
    border-radius: 6px; box-shadow: 0 6px 18px rgba(0,0,0,.45); padding: 4px; font-size: 12.5px; }
  #vista-menu button { display: flex; width: 100%; gap: 8px; align-items: center; justify-content: space-between; text-align: left; background: none;
    border: 0; color: var(--texto, #e6e8ea); padding: 5px 8px; border-radius: 4px; cursor: pointer; font: inherit; }
  #vista-menu button:hover { background: rgba(76,157,255,.16); } #vista-menu kbd { color: var(--suave, #8a939b); font: 11px Consolas, monospace; }
  #vista-menu hr { border: 0; border-top: 1px solid var(--linha, #3a4148); margin: 4px 2px; }
  #vista-menu .vg { display: flex; gap: 2px; } #vista-menu .vg button:first-child { flex: 1; } #vista-menu .vg .x { flex: none; width: auto; color: var(--suave, #8a939b); }
  #vista-menu .vazio { color: var(--suave, #8a939b); padding: 4px 8px; }`;
  document.head.appendChild(css);
  let menu = null;
  function fecharMenu() { menu?.remove(); menu = null; }
  function abrirMenu(ancora) {
    fecharMenu();
    menu = document.createElement("div"); menu.id = "vista-menu"; menu.setAttribute("role", "menu");
    menu.innerHTML = `<button data-a="janela">${IDIOMA.t("Zoom janela")}<kbd>${"ZJ"}</kbd></button>
      <button data-a="anterior" ${historico.length ? "" : "disabled style='opacity:.5'"}>${IDIOMA.t("Zoom anterior")}<kbd>${"ZA"}</kbd></button>
      <button data-a="tudo">${IDIOMA.t("Ver tudo")}<kbd>Z</kbd></button><hr>
      <button data-a="guardar">${IDIOMA.t("Guardar a vista atual…")}<kbd>${"VISTA"}</kbd></button>
      ${vistas.length ? vistas.map((v, i) => `<div class="vg"><button data-v="${i}" title="${IDIOMA.t("Ir para a vista")}">◱ ${esc(v.nome)}</button><button class="x" data-x="${i}" title="${IDIOMA.t("Apagar a vista")}">✕</button></div>`).join("")
        : `<div class="vazio">${IDIOMA.t("Ainda sem vistas guardadas.")}</div>`}`;
    document.body.appendChild(menu);
    const r = ancora.getBoundingClientRect(), mw = menu.offsetWidth;
    menu.style.left = `${Math.max(4, Math.min(innerWidth - mw - 4, r.right - mw))}px`; menu.style.top = `${r.bottom + 4}px`;
    menu.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.x != null) { apagarVista(vistas[+b.dataset.x].nome); abrirMenu(ancora); return; }
      fecharMenu();
      if (b.dataset.v != null) abrirVista(vistas[+b.dataset.v].nome);
      else ({ janela: zoomJanela, anterior: zoomAnterior, tudo: () => document.getElementById("btn-ajustar")?.click(), guardar: () => guardarVista() })[b.dataset.a]?.();
    };
  }
  document.addEventListener("mousedown", (e) => { if (menu && !menu.contains(e.target) && !e.target.closest("#vista-zoom")) fecharMenu(); }, true);
  window.addEventListener("keydown", (e) => { if (menu && e.key === "Escape") { e.stopImmediatePropagation(); fecharMenu(); } }, true);
  function botao() {
    const bts = document.querySelector("#ferramentas .fita-vista .fita-bts");
    if (!bts || document.getElementById("vista-zoom")) return;
    const b = document.createElement("button");
    b.type = "button"; b.id = "vista-zoom"; b.title = IDIOMA.t("Zoom janela, zoom anterior, ver tudo e vistas guardadas");
    b.innerHTML = `<svg class="fita-ic" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M3 8a5 5 0 1 0 10 0 5 5 0 1 0-10 0M12 12l5 5M6 6h4v4H6z"/></svg><span class="fita-nome" data-curto="Zoom">${IDIOMA.t("Zoom")}</span>`;
    b.onclick = () => (menu ? fecharMenu() : abrirMenu(b));
    bts.prepend(b);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", botao); else botao();

  window.VISTA = { zoomJanela, zoomAnterior, guardarVista, abrirVista, apagarVista, lista: () => vistas, historico: () => historico.length,
                   emJanela: () => !!janela };
})();
