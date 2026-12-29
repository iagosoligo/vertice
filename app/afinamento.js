// afinamento.js — Afinar e corrigir o solo numa zona, com pré-visualização (v0.1)
// Escolhe-se uma zona no 3D; a janela mostra-a de cima e em corte, com o resultado do
// afinamento (limiares ajustáveis) e das correções por polígono, antes de aplicar à nuvem toda.
// Fica em C:\nuvem\app\ e é incluído no visualizador.html depois do corte.js.

(function () {
  "use strict";

  const PARAMS = new URLSearchParams(location.search);
  const PROJETO = PARAMS.get("projeto");
  const NUVEM = PARAMS.get("nuvem");

  const COR = {
    solo: [214, 128, 64], tirado: [240, 50, 40], recuperado: [60, 140, 255],
    nao_solo: [105, 110, 116], ruido: [230, 40, 230],
  };
  const ACOES = { nao_solo: IDIOMA.t("Tirar do solo"), solo: IDIOMA.t("Passar a solo") };

  const st = {
    nuvens: [], nuvem: null, centro: null, lado: 40,
    dados: null, resumo: null, zona: null,
    modoCor: "mudancas", ferr: "navegar",
    cam: { cx: 0, cy: 0, esc: 10 },
    corte: null, largCorte: 0.5,
    desenho: null, rato: null,
    correcoes: [], alterado: false,
    pedido: 0, temporizador: null,
  };
  let escolher = null;   // à espera do clique no 3D

  function esperar() {
    if (window.viewer && window.Potree && document.getElementById("pj-bloco")) iniciar();
    else setTimeout(esperar, 250);
  }
  esperar();

  async function iniciar() {
    try {
      if (PROJETO) {
        const p = await (await fetch("/api/projetos/" + encodeURIComponent(PROJETO))).json();
        st.nuvens = (p.nuvens || []).filter((n) => !(p.faltam || []).includes(n));
      } else if (NUVEM) {
        st.nuvens = [NUVEM];
      }
    } catch (e) { return; }
    if (!st.nuvens.length) return;
    criarBloco();
    criarJanela();
  }

  // ================================================================ bloco no painel
  function criarBloco() {
    estilo(`
      #af-bloco { border-bottom: 1px solid #3a434b; padding: 8px 0 10px; margin-bottom: 4px; }
      #af-bloco .af-titulo { color: #aab2ba; margin: 0 0 6px; }
      #af-bloco button { padding: 6px 8px; border-radius: 4px; border: 1px solid #3a434b;
        background: #2a3138; color: #e6e8ea; cursor: pointer; font: inherit; width: 100%; }
      #af-bloco button.af-ativo { background: #f2c200; border-color: #f2c200; color: #1c2126; font-weight: 600; }
      #af-bloco .af-linha { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 6px; }
      #af-bloco label { color: #aab2ba; font-size: 12px; margin: 0; }
      #af-bloco select { width: 100%; margin-top: 2px; }
      #af-ajuda { color: #8b949c; font-size: 12px; margin: 6px 0 0; }
    `);
    const bloco = document.createElement("div");
    bloco.id = "af-bloco";
    bloco.innerHTML = `
      <p class="af-titulo">${IDIOMA.t("Afinar e corrigir o solo")}</p>
      <div class="af-linha">
        <label>${IDIOMA.t("Zona")}<select id="af-lado">
          <option value="20">20 × 20 m</option><option value="40" selected>40 × 40 m</option>
          <option value="80">80 × 80 m</option><option value="150">150 × 150 m</option></select></label>
        <label ${st.nuvens.length > 1 ? "" : "hidden"}>${IDIOMA.t("Nuvem")}<select id="af-nuvem">
          ${st.nuvens.map((n) => `<option value="${escapar(n)}">${escapar(limpo(n))}</option>`).join("")}</select></label>
      </div>
      <button id="af-escolher">${IDIOMA.t("Escolher zona")}</button>
      <p id="af-ajuda">${IDIOMA.t("Clique depois no 3D, no centro da zona a verificar. Vê o resultado do afinamento e corrige com polígonos antes de aplicar à nuvem toda.")}</p>`;
    const antes = document.getElementById("ct-bloco") || document.getElementById("cr-bloco") || document.getElementById("pj-bloco");
    antes.after(bloco);
    el("af-escolher").addEventListener("click", () => (escolher ? pararEscolha() : comecarEscolha()));
  }

  function comecarEscolha() {
    escolher = { inicio: null };
    window.pickerPausado = true;
    el("af-escolher").classList.add("af-ativo");
    el("af-ajuda").textContent = IDIOMA.t("Clique no 3D, no centro da zona. Esc cancela.");
    const tela = viewer.renderer.domElement;
    tela.addEventListener("mousedown", aoPremir3D);
    tela.addEventListener("mouseup", aoClicar3D);
    document.addEventListener("keydown", aoEsc3D, true);
  }
  function pararEscolha() {
    const tela = viewer.renderer.domElement;
    tela.removeEventListener("mousedown", aoPremir3D);
    tela.removeEventListener("mouseup", aoClicar3D);
    document.removeEventListener("keydown", aoEsc3D, true);
    escolher = null;
    window.pickerPausado = false;
    el("af-escolher").classList.remove("af-ativo");
    el("af-ajuda").textContent = IDIOMA.t("Clique depois no 3D, no centro da zona a verificar. Vê o resultado do afinamento e corrige com polígonos antes de aplicar à nuvem toda.");
  }
  function aoEsc3D(e) { if (e.key === "Escape") { e.preventDefault(); pararEscolha(); } }
  function aoPremir3D(e) { if (e.button === 0 && escolher) escolher.inicio = { x: e.clientX, y: e.clientY }; }
  function aoClicar3D(e) {
    if (e.button !== 0 || !escolher || !escolher.inicio) return;
    const moveu = Math.hypot(e.clientX - escolher.inicio.x, e.clientY - escolher.inicio.y);
    escolher.inicio = null;
    if (moveu > 4) return;   // foi navegação
    const p = pontoNo3D(e);
    if (!p) return;
    pararEscolha();
    abrirZona(el("af-nuvem").value, p, Number(el("af-lado").value));
  }
  // Com a câmara ortográfica (vista Planta) o Potree não acerta na nuvem; aí usa-se o plano à cota média
  function pontoNo3D(e) {
    const tela = viewer.renderer.domElement, r = tela.getBoundingClientRect();
    const cam = viewer.scene.getActiveCamera();
    const visiveis = viewer.scene.pointclouds.filter((pc) => pc.visible);
    try {
      const hit = Potree.Utils.getMousePointCloudIntersection(
        { x: e.clientX - r.left, y: e.clientY - r.top }, cam, viewer, visiveis, { pickClipped: true });
      if (hit) return { x: hit.location.x, y: hit.location.y };
    } catch (err) { /* segue para o plano */ }
    const V = cam.position.constructor;
    const nx = ((e.clientX - r.left) / r.width) * 2 - 1, ny = -((e.clientY - r.top) / r.height) * 2 + 1;
    const p0 = new V(nx, ny, -1).unproject(cam), p1 = new V(nx, ny, 1).unproject(cam);
    let zm = 0;
    try { const bb = visiveis[0].boundingBox.clone().applyMatrix4(visiveis[0].matrixWorld); zm = (bb.min.z + bb.max.z) / 2; } catch (err) {}
    const dz = p1.z - p0.z;
    if (Math.abs(dz) < 1e-9) return null;
    const t = (zm - p0.z) / dz;
    return { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t };
  }

  // ================================================================ janela
  function criarJanela() {
    estilo(`
      #af-janela { position: fixed; left: 4vw; top: 5vh; width: 90vw; height: 86vh; z-index: 10002;
        display: flex; flex-direction: column; background: #12161a; border: 1px solid #3a434b; border-radius: 6px;
        color: #e6e8ea; font: 13px/1.4 "Segoe UI", Roboto, Arial, sans-serif; box-shadow: 0 8px 32px rgba(0,0,0,.5);
        resize: both; overflow: hidden; min-width: 640px; min-height: 420px; }
      #af-janela[hidden] { display: none; }
      #af-cab { display: flex; align-items: center; gap: 10px; padding: 7px 10px; background: #1c2126;
        border-bottom: 1px solid #3a434b; cursor: move; user-select: none; }
      #af-cab strong { font-weight: 600; }
      #af-cab .af-estado { color: #9aa3ab; margin-right: auto; }
      #af-cab button { font: inherit; font-size: 12px; color: #e6e8ea; background: #2a3138; border: 1px solid #3a434b;
        border-radius: 4px; padding: 3px 8px; cursor: pointer; }
      #af-corpo { flex: 1; display: grid; grid-template-columns: 1fr 300px; min-height: 0; }
      #af-vistas { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
      .af-area { position: relative; min-height: 0; }
      .af-area canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
      #af-area-planta { flex: 3; }
      #af-area-corte { flex: 2; border-top: 2px solid #3a434b; }
      .af-rotulo { position: absolute; left: 8px; top: 6px; color: #9aa3ab; font-size: 12px; pointer-events: none;
        background: rgba(18,22,26,.75); padding: 1px 6px; border-radius: 3px; }
      #af-ferr { position: absolute; right: 8px; top: 6px; display: flex; gap: 3px; background: rgba(28,33,38,.94);
        border: 1px solid #3a434b; border-radius: 5px; padding: 3px; }
      #af-ferr button { font: inherit; font-size: 12px; color: #e6e8ea; background: transparent; border: 1px solid transparent;
        border-radius: 4px; padding: 3px 8px; cursor: pointer; }
      #af-ferr button[aria-pressed=true] { background: #f2c200; color: #1c2126; font-weight: 600; }
      #af-lado-dir { border-left: 1px solid #3a434b; overflow-y: auto; padding: 10px 12px; background: #1c2126; }
      #af-lado-dir h3 { font-size: 13px; margin: 14px 0 6px; font-weight: 600; }
      #af-lado-dir h3:first-child { margin-top: 0; }
      #af-lado-dir label { display: block; color: #9aa3ab; font-size: 12px; margin: 6px 0 2px; }
      #af-lado-dir input[type=number], #af-lado-dir select { width: 100%; box-sizing: border-box; background: #12161a;
        color: #e6e8ea; border: 1px solid #3a434b; border-radius: 4px; padding: 4px 6px; font: inherit; }
      #af-lado-dir .af-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      #af-lado-dir .af-check { display: flex; gap: 6px; align-items: center; color: #e6e8ea; margin-top: 8px; }
      #af-lado-dir .af-nota { color: #8b949c; font-size: 12px; margin: 4px 0 0; }
      #af-lado-dir button { font: inherit; color: #e6e8ea; background: #2a3138; border: 1px solid #3a434b;
        border-radius: 4px; padding: 6px 8px; cursor: pointer; width: 100%; margin-top: 6px; }
      #af-lado-dir button.af-principal { background: #f2c200; border-color: #f2c200; color: #1c2126; font-weight: 600; }
      #af-lado-dir button:disabled { opacity: .45; cursor: default; }
      #af-legenda span { display: inline-flex; align-items: center; gap: 5px; margin: 2px 10px 2px 0; font-size: 12px; }
      #af-legenda i { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
      #af-resumo { display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; font-size: 12px; }
      #af-resumo dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
      #af-resumo dt { color: #9aa3ab; }
      #af-lista .af-item { display: grid; grid-template-columns: 10px 1fr 20px; gap: 6px; align-items: center;
        padding: 3px 0; border-bottom: 1px solid #2a3138; font-size: 12px; }
      #af-lista .af-item i { width: 10px; height: 10px; border-radius: 2px; }
      #af-lista .af-item button { width: auto; margin: 0; padding: 0; border: 0; background: none; color: #8b949c; }
      #af-lista .af-item button:hover { color: #ff6b6b; }
      #af-rodape { padding: 4px 10px; color: #9aa3ab; font-size: 12px; border-top: 1px solid #3a434b; background: #1c2126;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    `);
    const j = document.createElement("div");
    j.id = "af-janela";
    j.hidden = true;
    j.innerHTML = `
      <div id="af-cab"><strong id="af-titulo">${IDIOMA.t("Afinar e corrigir")}</strong><span class="af-estado" id="af-estado"></span>
        <button id="af-outra" title="${IDIOMA.t("Escolher outra zona no 3D")}">${IDIOMA.t("Outra zona")}</button>
        <button id="af-fechar" title="${IDIOMA.t("Fechar")}">✕</button></div>
      <div id="af-corpo">
        <div id="af-vistas">
          <div class="af-area" id="af-area-planta"><canvas id="af-planta"></canvas>
            <span class="af-rotulo">${IDIOMA.t("De cima")}</span>
            <div id="af-ferr">
              <button data-ferr="navegar" aria-pressed="true" title="${IDIOMA.t("Arrastar move; a roda faz zoom (N)")}">${IDIOMA.t("Navegar")}</button>
              <button data-ferr="corte" aria-pressed="false" title="${IDIOMA.t("Arraste para traçar a linha do corte (C)")}">${IDIOMA.t("Corte")}</button>
              <button data-ferr="nao_solo" aria-pressed="false" title="${IDIOMA.t("Desenhe um polígono: o solo lá dentro deixa de ser solo (T)")}">${IDIOMA.t("Tirar do solo")}</button>
              <button data-ferr="solo" aria-pressed="false" title="${IDIOMA.t("Desenhe um polígono: o que estiver perto do terreno passa a solo (S)")}">${IDIOMA.t("Passar a solo")}</button>
            </div></div>
          <div class="af-area" id="af-area-corte" hidden><canvas id="af-corte"></canvas><span class="af-rotulo" id="af-rot-corte">${IDIOMA.t("Corte")}</span></div>
        </div>
        <div id="af-lado-dir">
          <h3>${IDIOMA.t("Afinamento")}</h3>
          <div class="af-2">
            <div><label for="af-limiar">${IDIOMA.t("Acima do terreno (cm)")}</label><input id="af-limiar" type="number" min="3" max="100" step="1" value="15"></div>
            <div><label for="af-recuperar">${IDIOMA.t("Recuperar até (cm)")}</label><input id="af-recuperar" type="number" min="0" max="20" step="0.5" value="4"></div>
          </div>
          <label for="af-verde">${IDIOMA.t("Sensibilidade ao verde")}</label><input id="af-verde" type="number" min="0.01" max="1" step="0.01" value="0.08">
          <label class="af-check"><input type="checkbox" id="af-cor" checked> ${IDIOMA.t("Usar a cor (vegetação)")}</label>
          <p class="af-nota">${IDIOMA.t("O resultado atualiza sozinho ao mudar os valores.")}</p>

          <h3>${IDIOMA.t("Ver")}</h3>
          <select id="af-modo"><option value="mudancas">${IDIOMA.t("O que muda")}</option><option value="resultado">${IDIOMA.t("Classificação final")}</option><option value="rgb">${IDIOMA.t("Cor real")}</option></select>
          <div id="af-legenda" style="margin-top:6px"></div>
          <label for="af-larg">${IDIOMA.t("Largura do corte (m)")}</label><input id="af-larg" type="number" min="0.05" max="5" step="0.05" value="0.5">

          <h3>${IDIOMA.t("Nesta zona")}</h3>
          <dl id="af-resumo"></dl>

          <h3>${IDIOMA.t("Correções por polígono")}</h3>
          <div id="af-altura-linha"><label for="af-altura">${IDIOMA.t("\"Passar a solo\" até (cm acima do terreno)")}</label>
            <input id="af-altura" type="number" min="2" max="500" step="5" value="30"></div>
          <div id="af-lista"></div>
          <button id="af-guardar" disabled>${IDIOMA.t("Guardar correções")}</button>
          <p class="af-nota">${IDIOMA.t("Ao guardar, as correções passam a valer nos keypoints e no afinamento da nuvem toda.")}</p>

          <h3>${IDIOMA.t("Nuvem toda")}</h3>
          <button id="af-aplicar" class="af-principal">${IDIOMA.t("Afinar a nuvem toda com estes valores")}</button>
          <p class="af-nota" id="af-aplicar-nota">${IDIOMA.t("Leva alguns minutos; acompanhe na página inicial. Parte sempre da classificação original.")}</p>
        </div>
      </div>
      <div id="af-rodape"></div>`;
    document.body.appendChild(j);

    el("af-fechar").addEventListener("click", fechar);
    el("af-outra").addEventListener("click", () => { comecarEscolha(); });
    ["af-limiar", "af-recuperar", "af-verde"].forEach((id) => el(id).addEventListener("input", () => agendar()));
    el("af-cor").addEventListener("change", () => agendar(0));
    el("af-modo").addEventListener("change", () => { st.modoCor = el("af-modo").value; legenda(); invalidar(); desenhar(); });
    el("af-larg").addEventListener("input", () => { st.largCorte = Math.max(0.05, Number(el("af-larg").value) || 0.5); desenharCorte(); });
    el("af-guardar").addEventListener("click", guardarCorrecoes);
    el("af-aplicar").addEventListener("click", aplicarNuvemToda);
    document.querySelectorAll("#af-ferr button").forEach((b) => b.addEventListener("click", () => ferramenta(b.dataset.ferr)));
    arrastarJanela(j, el("af-cab"));
    interacaoPlanta(el("af-planta"));
    new ResizeObserver(() => { invalidar(); desenhar(); }).observe(el("af-vistas"));
    document.addEventListener("keydown", aoTeclar, true);
    legenda();
  }

  async function abrirZona(nuvem, centro, lado) {
    const mesmaNuvem = st.nuvem === nuvem;
    st.nuvem = nuvem; st.centro = centro; st.lado = lado;
    st.dados = null; st.corte = null; st.desenho = null;
    el("af-area-corte").hidden = true;
    el("af-janela").hidden = false;
    el("af-titulo").textContent = IDIOMA.t("Afinar e corrigir — {nuvem}", { nuvem: limpo(nuvem) });
    if (!mesmaNuvem) {
      st.alterado = false;
      try {
        const r = await fetch("/api/correcoes?nuvem=" + encodeURIComponent(nuvem));
        st.correcoes = r.ok ? ((await r.json()).correcoes || []) : [];
      } catch (e) { st.correcoes = []; }
      try {   // os últimos valores usados nesta nuvem
        const f = (await (await fetch("/api/afinar?nuvem=" + encodeURIComponent(nuvem))).json()).ficha;
        if (f) {
          el("af-limiar").value = Math.round(f.limiar_m * 100);
          el("af-recuperar").value = +(f.recuperar_m * 100).toFixed(1);
          el("af-verde").value = f.verde;
        }
      } catch (e) {}
    }
    listaCorrecoes();
    atualizar(true);
  }

  function fechar() {
    if (st.alterado && !confirm(IDIOMA.t("Há correções por guardar. Fechar e perdê-las?"))) return;
    if (st.alterado) {   // volta à lista guardada
      st.alterado = false; st.nuvem = null;
    }
    el("af-janela").hidden = true;
    st.pedido++;
  }

  // ================================================================ servidor
  function agendar(ms = 400) {
    clearTimeout(st.temporizador);
    st.temporizador = setTimeout(() => atualizar(false), ms);
  }

  async function atualizar(enquadrar) {
    if (!st.nuvem || !st.centro) return;
    const meu = ++st.pedido;
    estado(IDIOMA.t("A calcular…"));
    let r, d;
    try {
      r = await fetch("/api/afinar/zona", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nuvem: st.nuvem, centro: [st.centro.x, st.centro.y], lado: st.lado,
          limiar_cm: Number(el("af-limiar").value), recuperar_cm: Number(el("af-recuperar").value),
          verde: Number(el("af-verde").value), usar_cor: el("af-cor").checked, correcoes: st.correcoes,
        }),
      });
      d = await r.json();
    } catch (e) { estado(IDIOMA.t("O Vértice não respondeu. Feche o programa e volte a abri-lo.")); return; }
    if (meu !== st.pedido) return;
    if (!r.ok) { estado(d.erro || IDIOMA.t("Erro ao calcular.")); return; }
    if (!d.total) { st.dados = null; estado(IDIOMA.t("Não há pontos nesta zona.")); desenhar(); return; }
    st.dados = descodificar(d);
    st.resumo = d.resumo;
    st.zona = d.zona;
    if (enquadrar) enquadrarPlanta();
    invalidar(); desenhar(); desenharCorte(); mostrarResumo();
    const fonte = d.resumo.fonte === "original" ? IDIOMA.t("a partir da classificação original") : IDIOMA.t("a partir da classificação atual");
    estado(IDIOMA.t("{n} pontos", { n: milhar(d.total) }) + (d.enviados < d.total ? " " + IDIOMA.t("(mostrados {n})", { n: milhar(d.enviados) }) : "") + `, ${fonte}.`);
  }

  function descodificar(d) {
    const bytes = (s) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
    const xyz = new Float32Array(bytes(d.xyz).buffer);
    const antes = bytes(d.antes), depois = bytes(d.depois), rgb = bytes(d.rgb), n = d.enviados;
    // ordem de desenho: o que não é solo primeiro; o solo e as mudanças por cima, do mais baixo para o mais alto
    const peso = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const terreno = antes[i] === 2 || depois[i] === 2;
      peso[i] = (terreno ? 1e6 : 0) + xyz[3 * i + 2];
    }
    const ordemSolo = Array.from({ length: n }, (_, i) => i).sort((a, b) => peso[a] - peso[b]);
    const ordemAltura = Array.from({ length: n }, (_, i) => i).sort((a, b) => xyz[3 * a + 2] - xyz[3 * b + 2]);
    return { n, origem: d.origem, xyz, antes, depois, rgb, ordemSolo, ordemAltura };
  }

  // ================================================================ cores
  function corPonto(D, i) {
    const a = D.antes[i], b = D.depois[i];
    if (st.modoCor === "rgb") return [D.rgb[3 * i], D.rgb[3 * i + 1], D.rgb[3 * i + 2]];
    if (b === 7) return COR.ruido;
    if (st.modoCor === "resultado") return b === 2 ? COR.solo : COR.nao_solo;
    if (a === 2 && b === 2) return COR.solo;
    if (a === 2) return COR.tirado;
    if (b === 2) return COR.recuperado;
    return COR.nao_solo;
  }
  function legenda() {
    const item = (c, t) => `<span><i style="background:rgb(${c.join(",")})"></i>${t}</span>`;
    el("af-legenda").innerHTML = st.modoCor === "mudancas"
      ? item(COR.solo, IDIOMA.t("Solo (fica)")) + item(COR.tirado, IDIOMA.t("Deixa de ser solo")) + item(COR.recuperado, IDIOMA.t("Passa a solo")) + item(COR.nao_solo, IDIOMA.t("Não é solo")) + item(COR.ruido, IDIOMA.t("Ruído"))
      : st.modoCor === "resultado" ? item(COR.solo, IDIOMA.t("Solo")) + item(COR.nao_solo, IDIOMA.t("Não é solo")) + item(COR.ruido, IDIOMA.t("Ruído"))
      : `<span class="af-nota">${IDIOMA.t("As cores da própria nuvem.")}</span>`;
  }
  function mostrarResumo() {
    const r = st.resumo; if (!r) return;
    el("af-resumo").innerHTML = `
      <dt>${IDIOMA.t("Solo antes")}</dt><dd>${milhar(r.solo_antes)}</dd>
      <dt style="color:rgb(${COR.tirado})">${IDIOMA.t("Deixam de ser solo")}</dt><dd>${milhar(r.tirados)}</dd>
      <dt style="color:rgb(${COR.recuperado})">${IDIOMA.t("Passam a solo")}</dt><dd>${milhar(r.recuperados)}</dd>
      <dt>${IDIOMA.t("Mudados pelas correções")}</dt><dd>${milhar(r.pelas_correcoes)}</dd>
      <dt>${IDIOMA.t("Solo depois")}</dt><dd>${milhar(r.solo_depois)}</dd>
      ${r.cor ? "" : `<dt style="grid-column:1/-1">${IDIOMA.t("Sem cor: o filtro do verde não é usado.")}</dt>`}`;
  }

  // ================================================================ vista de cima
  let base = null;
  function invalidar() { base = null; }
  function tamanho(c) {
    const dpr = window.devicePixelRatio || 1, r = c.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return dpr;
  }
  function enquadrarPlanta() {
    const c = el("af-planta"), dpr = tamanho(c);
    const [x0, y0, x1, y1] = st.zona;
    st.cam.cx = (x0 + x1) / 2; st.cam.cy = (y0 + y1) / 2;
    st.cam.esc = Math.min(c.width / (x1 - x0), c.height / (y1 - y0)) * 0.94 / dpr;
  }
  // coordenadas reais <-> píxeis da vista de cima (píxeis CSS)
  function paraEcra(x, y) {
    const c = el("af-planta"), dpr = window.devicePixelRatio || 1;
    return [(x - st.cam.cx) * st.cam.esc + c.width / dpr / 2, c.height / dpr / 2 - (y - st.cam.cy) * st.cam.esc];
  }
  function paraMundo(sx, sy) {
    const c = el("af-planta"), dpr = window.devicePixelRatio || 1;
    return [(sx - c.width / dpr / 2) / st.cam.esc + st.cam.cx, (c.height / dpr / 2 - sy) / st.cam.esc + st.cam.cy];
  }

  function desenhar() {
    const c = el("af-planta");
    if (!c || el("af-janela").hidden) return;
    const dpr = tamanho(c), W = c.width, H = c.height, g = c.getContext("2d");
    const chave = [W, H, st.cam.cx, st.cam.cy, st.cam.esc, st.modoCor, st.dados ? st.dados.n : 0, st.dados && st.dados.xyz.length, st.versao || 0].join("|");
    if (!base || base.chave !== chave) {
      const img = g.createImageData(W, H), px = img.data;
      for (let k = 3; k < px.length; k += 4) { px[k - 3] = 18; px[k - 2] = 22; px[k - 1] = 26; px[k] = 255; }
      const D = st.dados;
      if (D) {
        const [ox, oy] = D.origem, esc = st.cam.esc * dpr, cx = W / 2 - (st.cam.cx - ox) * esc, cy = H / 2 + (st.cam.cy - oy) * esc;
        const t = Math.max(1, Math.min(4, Math.round(esc * 0.12)));
        const ordem = st.modoCor === "rgb" ? D.ordemAltura : D.ordemSolo;
        for (let k = 0; k < ordem.length; k++) {
          const i = ordem[k];
          const sx = Math.round(D.xyz[3 * i] * esc + cx), sy = Math.round(cy - D.xyz[3 * i + 1] * esc);
          if (sx < 0 || sy < 0 || sx >= W - t || sy >= H - t) continue;
          const [r, gg, b] = corPonto(D, i);
          for (let dy = 0; dy < t; dy++) {
            let o = ((sy + dy) * W + sx) * 4;
            for (let dx = 0; dx < t; dx++, o += 4) { px[o] = r; px[o + 1] = gg; px[o + 2] = b; }
          }
        }
      }
      base = { chave, img };
    }
    g.putImageData(base.img, 0, 0);
    g.save(); g.scale(dpr, dpr);
    desenharSobreposicoes(g);
    g.restore();
  }

  function desenharSobreposicoes(g) {
    const linha = (pts, fechar, cor, larg, tracejado, preencher) => {
      if (pts.length < 2) return;
      g.beginPath();
      pts.forEach((p, i) => { const [x, y] = paraEcra(p[0], p[1]); i ? g.lineTo(x, y) : g.moveTo(x, y); });
      if (fechar) g.closePath();
      if (preencher) { g.fillStyle = preencher; g.fill(); }
      g.setLineDash(tracejado ? [6, 4] : []); g.strokeStyle = cor; g.lineWidth = larg; g.stroke(); g.setLineDash([]);
    };
    if (st.zona) {   // limites da zona
      const [x0, y0, x1, y1] = st.zona;
      linha([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true, "rgba(242,194,0,.6)", 1, true);
    }
    for (const c of st.correcoes) {
      const cor = c.acao === "solo" ? "#4cd964" : "#ff5c8a";
      linha(c.poligono, true, cor, 1.8, false, c.acao === "solo" ? "rgba(76,217,100,.10)" : "rgba(255,92,138,.10)");
    }
    if (st.corte) {
      linha([st.corte.a, st.corte.b], false, "#7FB8FF", 2, false);
      const n = normal(), h = st.largCorte / 2, { a, b } = st.corte;
      linha([[a[0] + n[0] * h, a[1] + n[1] * h], [b[0] + n[0] * h, b[1] + n[1] * h], [b[0] - n[0] * h, b[1] - n[1] * h], [a[0] - n[0] * h, a[1] - n[1] * h]], true, "rgba(127,184,255,.5)", 1, true);
      for (const [p, t] of [[a, "A"], [b, "B"]]) {
        const [x, y] = paraEcra(p[0], p[1]);
        g.fillStyle = "#7FB8FF"; g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.fill();
        g.fillStyle = "#12161a"; g.font = "bold 10px Segoe UI, Arial"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(t, x, y + 0.5);
      }
    }
    if (st.desenho) {
      const cor = st.desenho.acao === "solo" ? "#4cd964" : "#ff5c8a";
      const pts = st.rato && st.desenho.tipo !== "corte" ? [...st.desenho.pts, st.rato] : st.desenho.pts;
      linha(pts, st.desenho.tipo === "poligono" && pts.length > 2, st.desenho.tipo === "corte" ? "#7FB8FF" : cor, 2, true);
      g.fillStyle = cor;
      for (const p of st.desenho.pts) { const [x, y] = paraEcra(p[0], p[1]); g.fillRect(x - 3, y - 3, 6, 6); }
    }
  }

  // ================================================================ corte
  function normal() {
    const { a, b } = st.corte, dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    return [-dy / L, dx / L];
  }
  function desenharCorte() {
    const area = el("af-area-corte");
    if (!st.corte || !st.dados) { area.hidden = true; return; }
    area.hidden = false;
    const c = el("af-corte"), dpr = tamanho(c), W = c.width, H = c.height, g = c.getContext("2d");
    const D = st.dados, [ox, oy, oz] = D.origem, { a, b } = st.corte;
    const ux = b[0] - a[0], uy = b[1] - a[1], L = Math.hypot(ux, uy), u = [ux / L, uy / L], n = normal(), h = st.largCorte / 2;
    const sel = [];
    let zmin = Infinity, zmax = -Infinity;
    for (let i = 0; i < D.n; i++) {
      const px = D.xyz[3 * i] + ox - a[0], py = D.xyz[3 * i + 1] + oy - a[1];
      const s = px * u[0] + py * u[1], o = px * n[0] + py * n[1];
      if (s < 0 || s > L || Math.abs(o) > h) continue;
      const z = D.xyz[3 * i + 2];
      sel.push([i, s, z, o]);
      if (D.antes[i] === 2 || D.depois[i] === 2) { if (z < zmin) zmin = z; if (z > zmax) zmax = z; }
    }
    if (!isFinite(zmin)) { for (const p of sel) { zmin = Math.min(zmin, p[2]); zmax = Math.max(zmax, p[2]); } }
    const img = g.createImageData(W, H), px = img.data;
    for (let k = 3; k < px.length; k += 4) { px[k - 3] = 18; px[k - 2] = 22; px[k - 1] = 26; px[k] = 255; }
    const margem = 0.6, zr = Math.max(zmax - zmin, 1) + 2 * margem;
    const escH = (W - 60 * dpr) / L;
    // exagero vertical "redondo" (1, 2, 5 ou 10×) para o terreno ocupar a altura da vista
    const quer = ((H - 30 * dpr) / zr) / escH;
    const exagero = [10, 5, 2, 1].find((v) => v <= quer) || 1;
    const escV = Math.min(escH * exagero, (H - 30 * dpr) / zr);
    const esc = escH;
    const x0 = 40 * dpr, yBase = H - 20 * dpr - ((H - 30 * dpr) - zr * escV) / 2;
    sel.sort((p, q) => {   // o que está mais perto da linha desenha-se por cima; o solo por último
      const tp = D.antes[p[0]] === 2 || D.depois[p[0]] === 2, tq = D.antes[q[0]] === 2 || D.depois[q[0]] === 2;
      return (tp - tq) || (Math.abs(q[3]) - Math.abs(p[3]));
    });
    const t = Math.max(1, Math.round(dpr * 1.5));
    for (const [i, s, z] of sel) {
      const sx = Math.round(x0 + s * esc), sy = Math.round(yBase - (z - zmin + margem) * escV);
      if (sx < 0 || sy < 0 || sx >= W - t || sy >= H - t) continue;
      const [r, gg, bb] = corPonto(D, i);
      for (let dy = 0; dy < t; dy++) { let o = ((sy + dy) * W + sx) * 4; for (let dx = 0; dx < t; dx++, o += 4) { px[o] = r; px[o + 1] = gg; px[o + 2] = bb; } }
    }
    g.putImageData(img, 0, 0);
    // escala de cotas
    g.save(); g.scale(dpr, dpr); g.fillStyle = "#9aa3ab"; g.font = "11px Segoe UI, Arial"; g.textAlign = "right"; g.textBaseline = "middle";
    const passo = passoBonito((zr) / 5);
    for (let z = Math.ceil((zmin - margem) / passo) * passo; z <= zmax + margem; z += passo) {
      const y = (yBase - (z - zmin + margem) * escV) / dpr;
      g.fillText((z + oz).toFixed(passo < 1 ? 1 : 0), 36, y);
      g.strokeStyle = "rgba(255,255,255,.06)"; g.beginPath(); g.moveTo(40, y); g.lineTo(W / dpr, y); g.stroke();
    }
    g.restore();
    const ex = escV / escH;
    el("af-rot-corte").textContent = IDIOMA.t("Corte A→B: {l} m × {w} m", { l: fmt(L, 1), w: fmt(st.largCorte, 2) }) + " · " +
      (ex > 1.05 ? IDIOMA.t("exagero vertical ×{e}", { e: fmt(ex, ex % 1 ? 1 : 0) }) : IDIOMA.t("mesma escala na horizontal e na vertical"));
  }
  function passoBonito(alvo) { const p = 10 ** Math.floor(Math.log10(alvo || 1)), m = alvo / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; }

  // ================================================================ interação
  function ferramenta(f) {
    st.ferr = f; st.desenho = null;
    document.querySelectorAll("#af-ferr button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.ferr === f));
    el("af-planta").style.cursor = f === "navegar" ? "grab" : "crosshair";
    rodape({
      navegar: IDIOMA.t("Arraste para mover a vista; a roda faz zoom. O botão direito também move a vista em qualquer ferramenta."),
      corte: IDIOMA.t("Arraste de A para B para traçar a linha do corte."),
      nao_solo: IDIOMA.t("Clique os vértices à volta do que está mal como solo. Duplo clique ou Enter fecha; Backspace apaga o último vértice; Esc cancela."),
      solo: IDIOMA.t("Clique os vértices à volta do terreno que ficou de fora. Duplo clique ou Enter fecha; Backspace apaga o último vértice; Esc cancela."),
    }[f]);
    desenhar();
  }

  function interacaoPlanta(c) {
    let arr = null;
    const pos = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    c.addEventListener("mousedown", (e) => {
      const [sx, sy] = pos(e), [wx, wy] = paraMundo(sx, sy);
      if (e.button === 0 && st.ferr === "corte") { st.desenho = { tipo: "corte", pts: [[wx, wy], [wx, wy]] }; arr = { corte: true }; return; }
      arr = { x: e.clientX, y: e.clientY, cx: st.cam.cx, cy: st.cam.cy, moveu: false, clique: e.button === 0 };
    });
    window.addEventListener("mousemove", (e) => {
      if (el("af-janela").hidden) return;
      const [sx, sy] = pos(e), [wx, wy] = paraMundo(sx, sy);
      if (arr && arr.corte) { st.desenho.pts[1] = [wx, wy]; desenhar(); return; }
      if (arr) {
        const dx = e.clientX - arr.x, dy = e.clientY - arr.y;
        if (Math.hypot(dx, dy) > 4) arr.moveu = true;
        const podeMover = !arr.clique || st.ferr === "navegar";
        if (arr.moveu && podeMover) { st.cam.cx = arr.cx - dx / st.cam.esc; st.cam.cy = arr.cy + dy / st.cam.esc; desenhar(); }
        return;
      }
      if (e.target !== c) return;
      st.rato = [wx, wy];
      if (st.desenho) desenhar();
      if (st.dados) rodapeCoordenadas(wx, wy);
    });
    window.addEventListener("mouseup", (e) => {
      const a = arr; arr = null;
      if (!a) return;
      if (a.corte) {
        const [p, q] = st.desenho.pts; st.desenho = null;
        if (Math.hypot(q[0] - p[0], q[1] - p[1]) >= 0.5) { st.corte = { a: p, b: q }; desenharCorte(); }
        desenhar(); return;
      }
      if (a.moveu || !a.clique || e.target !== c) return;
      if (st.ferr === "nao_solo" || st.ferr === "solo") {
        const [sx, sy] = pos(e), p = paraMundo(sx, sy);
        if (!st.desenho) st.desenho = { tipo: "poligono", acao: st.ferr, pts: [] };
        const u = st.desenho.pts[st.desenho.pts.length - 1];
        if (!u || Math.hypot(u[0] - p[0], u[1] - p[1]) * st.cam.esc > 3) st.desenho.pts.push(p);
        desenhar();
      }
    });
    c.addEventListener("dblclick", (e) => { if (st.desenho && st.desenho.tipo === "poligono") { e.preventDefault(); fecharPoligono(); } });
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      const [sx, sy] = pos(e), [wx, wy] = paraMundo(sx, sy);
      st.cam.esc *= e.deltaY < 0 ? 1.2 : 1 / 1.2;
      const [wx2, wy2] = paraMundo(sx, sy);
      st.cam.cx += wx - wx2; st.cam.cy += wy - wy2;
      desenhar();
    }, { passive: false });
  }

  function aoTeclar(e) {
    if (el("af-janela").hidden || ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (st.desenho && st.desenho.tipo === "poligono") {
      if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); fecharPoligono(); return; }
      if (e.key === "Backspace") { e.preventDefault(); e.stopPropagation(); st.desenho.pts.pop(); desenhar(); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); st.desenho = null; desenhar(); rodape(IDIOMA.t("Polígono cancelado.")); return; }
    }
    const atalhos = { n: "navegar", c: "corte", t: "nao_solo", s: "solo" };
    if (atalhos[k] && !e.ctrlKey && !e.metaKey) { e.stopPropagation(); ferramenta(atalhos[k]); }
  }

  // ================================================================ correções
  function fecharPoligono() {
    const d = st.desenho;
    if (!d || d.pts.length < 3) { rodape(IDIOMA.t("O polígono precisa de pelo menos 3 vértices.")); return; }
    const c = { id: "c" + Date.now().toString(36), acao: d.acao, poligono: d.pts.map((p) => [p[0], p[1], 0]),
                criada_em: new Date().toISOString().slice(0, 19) };
    if (d.acao === "solo") c.altura = Math.min(Math.max(Number(el("af-altura").value) || 30, 2), 500) / 100;
    st.correcoes.push(c);
    st.desenho = null; st.alterado = true;
    listaCorrecoes(); desenhar();
    rodape(IDIOMA.t("{acao}: polígono acrescentado. O resultado já o inclui; guarde para ficar a valer.", { acao: ACOES[c.acao] }));
    atualizar(false);
  }
  function listaCorrecoes() {
    const dentro = (c) => {
      if (!st.zona) return true;
      const [x0, y0, x1, y1] = st.zona;
      return c.poligono.some((p) => p[0] >= x0 - 20 && p[0] <= x1 + 20 && p[1] >= y0 - 20 && p[1] <= y1 + 20);
    };
    const itens = st.correcoes.map((c, i) => ({ c, i })).filter(({ c }) => dentro(c));
    el("af-lista").innerHTML = itens.length ? itens.map(({ c, i }) => `
      <div class="af-item"><i style="background:${c.acao === "solo" ? "#4cd964" : "#ff5c8a"}"></i>
        <span>${ACOES[c.acao]}${c.acao === "solo" ? `, até ${Math.round((c.altura || 0.3) * 100)} cm` : ""}</span>
        <button data-apagar="${i}" title="${IDIOMA.t("Apagar esta correção")}">✕</button></div>`).join("")
      : `<p class="af-nota">${IDIOMA.t("Sem correções nesta zona.")}</p>`;
    el("af-lista").querySelectorAll("[data-apagar]").forEach((b) => b.addEventListener("click", () => {
      st.correcoes.splice(Number(b.dataset.apagar), 1); st.alterado = true; listaCorrecoes(); desenhar(); atualizar(false);
    }));
    el("af-guardar").disabled = !st.alterado;
    el("af-guardar").textContent = st.alterado ? IDIOMA.t("Guardar correções") : IDIOMA.t("Correções guardadas");
  }
  async function guardarCorrecoes() {
    try {
      const r = await fetch("/api/correcoes", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nuvem: st.nuvem, correcoes: st.correcoes }) });
      const d = await r.json();
      if (!r.ok) { rodape(d.erro || IDIOMA.t("Não foi possível guardar.")); return false; }
      st.alterado = false; listaCorrecoes();
      rodape(IDIOMA.t("Correções guardadas ({n}). No 3D, o painel \"Corrigir classificação\" mostra-as depois de recarregar a página.", { n: d.total }));
      return true;
    } catch (e) { rodape(IDIOMA.t("Não foi possível guardar: o Vértice não respondeu. Feche o programa e volte a abri-lo.")); return false; }
  }
  async function aplicarNuvemToda() {
    if (st.alterado && !(await guardarCorrecoes())) return;
    const pAf = { nuvem: limpo(st.nuvem), limiar: el("af-limiar").value, rec: el("af-recuperar").value };
    if (!confirm((el("af-cor").checked ? IDIOMA.t("Afinar a nuvem {nuvem} toda com {limiar} cm, recuperar até {rec} cm e o filtro do verde?", pAf)
      : IDIOMA.t("Afinar a nuvem {nuvem} toda com {limiar} cm, recuperar até {rec} cm?", pAf)) + " " + IDIOMA.t("As correções guardadas também entram."))) return;
    try {
      const r = await fetch("/api/afinar", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nuvem: st.nuvem, limiar_cm: Number(el("af-limiar").value), recuperar_cm: Number(el("af-recuperar").value),
                               verde: Number(el("af-verde").value), usar_cor: el("af-cor").checked }) });
      const d = await r.json();
      if (!r.ok) { el("af-aplicar-nota").textContent = d.erro || IDIOMA.t("Não foi possível iniciar."); return; }
      el("af-aplicar-nota").innerHTML = IDIOMA.t("A afinar a nuvem toda. Acompanhe na {pagina}; quando terminar, recarregue esta página para ver a nuvem nova.",
        { pagina: `<a href="/app/inicio.html" style="color:#f2c200">${IDIOMA.t("página inicial")}</a>` });
    } catch (e) { el("af-aplicar-nota").textContent = IDIOMA.t("O Vértice não respondeu. Feche o programa e volte a abri-lo."); }
  }

  // ================================================================ utilidades
  function rodapeCoordenadas(wx, wy) {
    rodape(`E ${fmt(wx, 2)}  N ${fmt(wy, 2)}` + (st.desenho && st.desenho.tipo === "poligono" ? " · " + IDIOMA.t("{n} vértice(s)", { n: st.desenho.pts.length }) : ""));
  }
  function arrastarJanela(janela, pega) {
    let ini = null;
    pega.addEventListener("mousedown", (e) => {
      if (e.target.closest("button")) return;
      const r = janela.getBoundingClientRect(); ini = { x: e.clientX, y: e.clientY, l: r.left, t: r.top }; e.preventDefault();
    });
    window.addEventListener("mousemove", (e) => {
      if (!ini) return;
      janela.style.left = Math.max(0, ini.l + e.clientX - ini.x) + "px"; janela.style.top = Math.max(0, ini.t + e.clientY - ini.y) + "px";
    });
    window.addEventListener("mouseup", () => (ini = null));
  }
  function estado(t) { el("af-estado").textContent = t; }
  function rodape(t) { el("af-rodape").textContent = t; }
  function milhar(n) { return Number(n).toLocaleString("pt-PT"); }
  function fmt(x, c = 2) { return Number(x).toLocaleString("pt-PT", { minimumFractionDigits: c, maximumFractionDigits: c }); }
  function limpo(n) { return String(n).replace(/\.copc\.laz$/i, ""); }
  function escapar(t) { return String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
  function estilo(css) { const s = document.createElement("style"); s.textContent = css; document.head.appendChild(s); }
  function el(id) { return document.getElementById(id); }
})();
