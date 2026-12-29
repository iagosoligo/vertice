// correcao.js — Correção manual da classificação de solo (v0.1)
// Desenha polígonos sobre a nuvem e guarda-os como correções da nuvem onde foram desenhados.
// Fica em C:\nuvem\app\ e é incluído no visualizador.html depois do camadas.js.

(function () {
  "use strict";

  const PARAMS = new URLSearchParams(location.search);
  const PROJETO = PARAMS.get("projeto");
  const NUVEM = PARAMS.get("nuvem");
  const CORES = { nao_solo: "#ff5c8a", solo: "#4cd964", desenho: "#f2c200" };
  const ACOES = { nao_solo: IDIOMA.t("Tirar do solo"), solo: IDIOMA.t("Marcar como solo") };

  let nuvens = [];             // arquivos .copc.laz deste visualizador
  const porNuvem = {};         // arquivo -> [correções]
  const desenhadas = [];       // { nuvem, correcao, medida }
  let desenho = null;          // { medida, origens: [] } enquanto se desenha
  let temporizador = null;

  function esperar() {
    if (window.viewer && window.Potree && document.getElementById("pj-bloco")) {
      iniciar();
    } else {
      setTimeout(esperar, 250);
    }
  }
  esperar();

  async function iniciar() {
    try {
      if (PROJETO) {
        const p = await (await fetch("/api/projetos/" + encodeURIComponent(PROJETO))).json();
        nuvens = (p.nuvens || []).filter((n) => !(p.faltam || []).includes(n));
      } else if (NUVEM) {
        nuvens = [NUVEM];
      }
      await Promise.all(nuvens.map(async (n) => {
        const r = await fetch("/api/correcoes?nuvem=" + encodeURIComponent(n));
        porNuvem[n] = r.ok ? (await r.json()).correcoes || [] : [];
      }));
    } catch (e) {
      return; // sem o servidor.py não há correções
    }
    criarBloco();
    nuvens.forEach((n) => porNuvem[n].forEach((c) => desenharGuardada(n, c)));
    atualizarLista();
    document.addEventListener("keydown", aoTeclar, true);
  }

  // ---------- Interface ----------
  function criarBloco() {
    const css = `
      #cr-bloco { border-bottom: 1px solid #3a434b; padding: 8px 0 10px; margin-bottom: 4px; }
      #cr-bloco summary { cursor: pointer; color: #aab2ba; }
      #cr-bloco summary:hover, #cr-bloco[open] summary { color: #e6e8ea; }
      #cr-bloco .cr-corpo { margin-top: 8px; }
      #cr-bloco button { padding: 6px 8px; border-radius: 4px; border: 1px solid #3a434b;
        background: #2a3138; color: #e6e8ea; cursor: pointer; font: inherit; }
      #cr-bloco button:disabled { opacity: 0.45; cursor: default; }
      #cr-bloco .cr-principal { background: #f2c200; border-color: #f2c200; color: #1c2126; font-weight: 600; }
      #cr-desenhar { width: 100%; }
      #cr-formulario { margin-top: 8px; padding: 8px; border: 1px solid #f2c200; border-radius: 4px; }
      #cr-formulario .cr-acoes { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; margin: 6px 0; }
      #cr-formulario .cr-acoes label { display: flex; gap: 4px; align-items: center; color: #e6e8ea;
        margin: 0; padding: 5px; border: 1px solid #3a434b; border-radius: 4px; cursor: pointer; font-size: 12px; }
      #cr-formulario .cr-acoes label:has(input:checked) { border-color: #f2c200; }
      #cr-formulario .cr-linha { display: flex; align-items: center; gap: 6px; margin-top: 6px; color: #aab2ba; }
      #cr-formulario .cr-linha input, #cr-formulario .cr-linha select { flex: 1; min-width: 0; }
      #cr-formulario .cr-botoes { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 8px; }
      .cr-ajuda { color: #8b949c; font-size: 12px; margin: 6px 0 0; }
      #cr-lista { margin-top: 8px; max-height: 25vh; overflow-y: auto; }
      .cr-item { display: grid; grid-template-columns: 10px 1fr 22px; gap: 6px; align-items: center;
        padding: 3px 0; border-bottom: 1px solid #2a3138; font-size: 12px; }
      .cr-item .cr-cor { width: 10px; height: 10px; border-radius: 2px; }
      .cr-item button { background: none !important; border: none !important; color: #8b949c !important;
        padding: 0 !important; font-size: 14px; }
      .cr-item button:hover { color: #ff6b6b !important; }
      #cr-aplicar { width: 100%; margin-top: 8px; }
      #cr-estado { color: #f2c200; font-size: 12px; margin: 6px 0 0; }
      #cr-estado:empty { display: none; }
    `;
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);

    const bloco = document.createElement("details");
    bloco.id = "cr-bloco";
    bloco.innerHTML = `
      <summary>${IDIOMA.t("Corrigir classificação")} <span id="cr-total"></span></summary>
      <div class="cr-corpo">
        <button id="cr-desenhar">${IDIOMA.t("Desenhar polígono")}</button>
        <p class="cr-ajuda" id="cr-ajuda">${IDIOMA.t("Desenhe à volta do que está mal classificado. As correções já valem para os keypoints.")}</p>
        <div id="cr-formulario" hidden>
          <div class="cr-acoes">
            <label><input type="radio" name="cr-acao" value="nao_solo" checked> ${IDIOMA.t("Tirar do solo")}</label>
            <label><input type="radio" name="cr-acao" value="solo"> ${IDIOMA.t("Marcar como solo")}</label>
          </div>
          <div class="cr-linha" id="cr-linha-altura" hidden>
            <label for="cr-altura">${IDIOMA.t("Até")}</label>
            <input id="cr-altura" type="number" min="2" max="500" step="5" value="30">
            <span>${IDIOMA.t("cm acima do terreno")}</span>
          </div>
          <div class="cr-linha" id="cr-linha-nuvem" ${nuvens.length > 1 ? "" : "hidden"}>
            <label for="cr-nuvem">${IDIOMA.t("Nuvem")}</label>
            <select id="cr-nuvem">${nuvens.map((n) => `<option value="${escapar(n)}">${escapar(limpo(n))}</option>`).join("")}</select>
          </div>
          <div class="cr-botoes">
            <button id="cr-guardar" class="cr-principal">${IDIOMA.t("Guardar")}</button>
            <button id="cr-descartar">${IDIOMA.t("Descartar")}</button>
          </div>
        </div>
        <div id="cr-lista"></div>
        <button id="cr-aplicar" title="${IDIOMA.t("Guarda as correções dentro das nuvens, para a cor por classificação as mostrar")}">${IDIOMA.t("Aplicar às nuvens")}</button>
        <p id="cr-estado"></p>
      </div>`;
    const kp = document.getElementById("cm-bloco");
    (kp || document.getElementById("pj-bloco")).after(bloco);

    el("cr-desenhar").addEventListener("click", () => (desenho ? concluirDesenho() : comecarDesenho()));
    el("cr-guardar").addEventListener("click", guardar);
    el("cr-descartar").addEventListener("click", descartar);
    el("cr-aplicar").addEventListener("click", aplicarNasNuvens);
    document.querySelectorAll("input[name=cr-acao]").forEach((r) =>
      r.addEventListener("change", () => (el("cr-linha-altura").hidden = acaoEscolhida() !== "solo")));
  }

  function atualizarLista() {
    const total = desenhadas.length;
    el("cr-total").textContent = total ? `(${total})` : "";
    el("cr-aplicar").disabled = !total;
    el("cr-lista").innerHTML = "";
    desenhadas.forEach((d, i) => {
      const linha = document.createElement("div");
      linha.className = "cr-item";
      const detalhe = d.correcao.acao === "solo" ? IDIOMA.t(", até {n} cm", { n: Math.round(d.correcao.altura * 100) }) : "";
      const nuvem = nuvens.length > 1 ? `, ${limpo(d.nuvem)}` : "";
      linha.innerHTML = `<span class="cr-cor" style="background:${CORES[d.correcao.acao]}"></span>
        <span>${i + 1}. ${ACOES[d.correcao.acao]}${detalhe}${escapar(nuvem)}</span>
        <button title="${IDIOMA.t("Apagar esta correção")}">✕</button>`;
      linha.querySelector("button").addEventListener("click", () => apagar(d));
      el("cr-lista").appendChild(linha);
    });
  }

  // ---------- Desenho ----------
  function comecarDesenho() {
    if (desenho) return;
    window.pickerPausado = true; // o picker não cria pontos enquanto se desenha
    desenho = { medida: novaMedida(CORES.desenho), origens: [] };
    viewer.renderer.domElement.addEventListener("mouseup", aoClicar);
    viewer.renderer.domElement.addEventListener("mousedown", aoPremir);
    el("cr-desenhar").textContent = IDIOMA.t("Concluir polígono");
    el("cr-desenhar").classList.add("cr-principal");
    el("cr-ajuda").textContent = IDIOMA.t("Clique nos vértices. Enter conclui, Backspace apaga o último, Esc cancela.");
    el("cr-formulario").hidden = true;
  }

  let inicioClique = null;
  function aoPremir(e) {
    if (e.button === 0) inicioClique = { x: e.clientX, y: e.clientY };
  }

  function aoClicar(e) {
    if (e.button !== 0 || !inicioClique || !desenho || desenho.fechado) return;
    const moveu = Math.hypot(e.clientX - inicioClique.x, e.clientY - inicioClique.y);
    inicioClique = null;
    if (moveu > 4) return; // foi navegação
    const rect = viewer.renderer.domElement.getBoundingClientRect();
    const nuvensVisiveis = viewer.scene.pointclouds.filter((pc) => pc.visible && !pc.ignorarPick);
    const hit = Potree.Utils.getMousePointCloudIntersection(
      { x: e.clientX - rect.left, y: e.clientY - rect.top },
      viewer.scene.getActiveCamera(), viewer, nuvensVisiveis, { pickClipped: true });
    if (!hit) return;
    desenho.medida.addMarker(hit.location.clone());
    desenho.origens.push(hit.pointcloud ? hit.pointcloud.name : "");
  }

  function aoTeclar(e) {
    if (!desenho || desenho.fechado) return;
    const alvo = e.target;
    if (alvo && (alvo.tagName === "INPUT" || alvo.tagName === "SELECT")) return;
    if (e.key === "Enter") {
      e.preventDefault();
      concluirDesenho();
    } else if (e.key === "Escape") {
      e.preventDefault();
      descartar();
    } else if (e.key === "Backspace") {
      e.preventDefault();
      const n = desenho.medida.points.length;
      if (n) {
        desenho.medida.removeMarker(n - 1);
        desenho.origens.pop();
      }
    }
  }

  function concluirDesenho() {
    if (!desenho) return;
    if (desenho.medida.points.length < 3) {
      el("cr-ajuda").textContent = IDIOMA.t("Um polígono precisa de pelo menos 3 vértices.");
      return;
    }
    desenho.fechado = true;
    pararCliques();
    // Nuvem sugerida: a mais clicada (num projeto)
    const contagem = {};
    desenho.origens.forEach((o) => (contagem[o] = (contagem[o] || 0) + 1));
    const sugerida = Object.keys(contagem).sort((a, b) => contagem[b] - contagem[a])[0];
    if (sugerida && nuvens.includes(sugerida)) el("cr-nuvem").value = sugerida;
    el("cr-formulario").hidden = false;
    el("cr-desenhar").textContent = IDIOMA.t("Desenhar polígono");
    el("cr-desenhar").classList.remove("cr-principal");
    el("cr-desenhar").disabled = true;
    el("cr-ajuda").textContent = IDIOMA.t("Escolha a ação e guarde. Pode ainda arrastar os vértices.");
  }

  function pararCliques() {
    viewer.renderer.domElement.removeEventListener("mouseup", aoClicar);
    viewer.renderer.domElement.removeEventListener("mousedown", aoPremir);
  }

  function descartar() {
    if (!desenho) return;
    pararCliques();
    viewer.scene.removeMeasurement(desenho.medida);
    desenho = null;
    window.pickerPausado = false;
    el("cr-formulario").hidden = true;
    el("cr-desenhar").textContent = IDIOMA.t("Desenhar polígono");
    el("cr-desenhar").classList.remove("cr-principal");
    el("cr-desenhar").disabled = false;
    el("cr-ajuda").textContent = IDIOMA.t("Desenhe à volta do que está mal classificado. As correções já valem para os keypoints.");
  }

  async function guardar() {
    if (!desenho) return;
    const acao = acaoEscolhida();
    const nuvem = nuvens.length > 1 ? el("cr-nuvem").value : nuvens[0];
    const correcao = {
      id: Date.now().toString(36),
      acao,
      poligono: desenho.medida.points.map((p) => [p.position.x, p.position.y, p.position.z]),
    };
    if (acao === "solo") correcao.altura = Math.max(2, Number(el("cr-altura").value) || 30) / 100;
    porNuvem[nuvem] = [...(porNuvem[nuvem] || []), correcao];
    if (!(await gravar(nuvem))) {
      porNuvem[nuvem].pop();
      return;
    }
    descartar();
    desenharGuardada(nuvem, correcao);
    atualizarLista();
  }

  function desenharGuardada(nuvem, correcao) {
    const medida = novaMedida(CORES[correcao.acao]);
    correcao.poligono.forEach(([x, y, z]) => medida.addMarker(new (vec3())(x, y, z)));
    const d = { nuvem, correcao, medida };
    // Arrastar um vértice de uma correção guardada atualiza-a
    medida.addEventListener("marker_moved", () => {
      correcao.poligono = medida.points.map((p) => [p.position.x, p.position.y, p.position.z]);
      clearTimeout(temporizador);
      temporizador = setTimeout(() => gravar(nuvem), 600);
    });
    desenhadas.push(d);
  }

  async function apagar(d) {
    porNuvem[d.nuvem] = porNuvem[d.nuvem].filter((c) => c !== d.correcao);
    if (!(await gravar(d.nuvem))) return;
    viewer.scene.removeMeasurement(d.medida);
    desenhadas.splice(desenhadas.indexOf(d), 1);
    atualizarLista();
  }

  async function gravar(nuvem) {
    try {
      const r = await fetch("/api/correcoes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nuvem, correcoes: porNuvem[nuvem] }),
      });
      if (!r.ok) throw new Error((await r.json()).erro || r.status);
      return true;
    } catch (e) {
      estado(IDIOMA.t("Não foi possível guardar: {erro}", { erro: e.message }));
      return false;
    }
  }

  // ---------- Aplicar às nuvens (trabalho em segundo plano) ----------
  async function aplicarNasNuvens() {
    const comCorrecoes = nuvens.filter((n) => (porNuvem[n] || []).length);
    if (!comCorrecoes.length) return;
    if (!confirm(IDIOMA.t("Guardar as correções dentro das nuvens? Demora alguns minutos e, no fim, a página recarrega."))) return;
    const r = await fetch("/api/correcoes/aplicar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nuvens: comCorrecoes }),
    });
    const dados = await r.json();
    if (!r.ok) {
      estado(dados.erro || IDIOMA.t("Não foi possível começar."));
      return;
    }
    el("cr-aplicar").disabled = true;
    acompanhar();
  }

  async function acompanhar() {
    let e;
    try {
      e = await (await fetch("/api/processamento")).json();
    } catch (erro) {
      setTimeout(acompanhar, 3000);
      return;
    }
    if (e.estado === "a_processar") {
      const ultima = (e.saida || []).slice(-1)[0] || "";
      estado(IDIOMA.t("A aplicar ({n} s). {ultima}", { n: e.segundos || 0, ultima }));
      setTimeout(acompanhar, 2000);
    } else if (e.estado === "concluido") {
      estado(IDIOMA.t("Correções aplicadas. A recarregar..."));
      await fetch("/api/processamento/limpar", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      setTimeout(() => location.reload(), 800);
    } else {
      estado(IDIOMA.t("Falhou: {erro}", { erro: (e.saida || []).slice(-2).join(" ") || IDIOMA.t("sem mensagem") }));
      el("cr-aplicar").disabled = false;
    }
  }

  // ---------- Utilidades ----------
  function novaMedida(cor) {
    const m = new Potree.Measure();
    m.name = "Correção";
    m.closed = true;
    m.showDistances = false;
    m.showArea = false;
    m.showCoordinates = false;
    m.showAngles = false;
    m.maxMarkers = 200;
    if (m.color && m.color.constructor) m.color = new m.color.constructor(cor);
    viewer.scene.addMeasurement(m);
    return m;
  }

  function vec3() {
    return viewer.scene.getActiveCamera().position.constructor;
  }

  function acaoEscolhida() {
    const r = document.querySelector("input[name=cr-acao]:checked");
    return r ? r.value : "nao_solo";
  }

  function estado(texto) {
    el("cr-estado").textContent = texto;
  }

  function el(id) {
    return document.getElementById(id);
  }

  function limpo(arquivo) {
    return arquivo.replace(/\.copc\.laz$/i, "");
  }

  function escapar(t) {
    return String(t).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
})();
