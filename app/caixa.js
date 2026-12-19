// caixa.js — Caixa de corte 3D (v0.1)
// Recorta a nuvem no próprio visualizador: só o que está dentro da caixa fica visível
// (e pickável). A caixa ajusta-se com os manípulos do Potree ou por valores no painel.
// Fica em C:\nuvem\app\ e é incluído no visualizador.html depois do corte.js.

(function () {
  "use strict";

  const PADRAO = { comprimento: 8, largura: 8, altura: 10 };
  let caixa = null;          // Potree.BoxVolume
  let ajustando = false;
  let sincronizar = null;    // intervalo que copia a caixa para os campos durante o ajuste
  let escolher = null;       // { inicio } enquanto se escolhe o centro no 3D

  function esperar() {
    if (window.viewer && window.Potree && window.corte && document.getElementById("ct-bloco")) {
      criarBloco();
    } else {
      setTimeout(esperar, 250);
    }
  }
  esperar();

  // ---------- Interface ----------
  function criarBloco() {
    const s = document.createElement("style");
    s.textContent = `
      #cx-bloco { border-bottom: 1px solid #3a434b; padding: 8px 0 10px; margin-bottom: 4px; }
      #cx-bloco .cx-titulo { color: #aab2ba; margin: 0 0 6px; }
      #cx-bloco button { padding: 6px 8px; border-radius: 4px; border: 1px solid #3a434b;
        background: #2a3138; color: #e6e8ea; cursor: pointer; font: inherit; }
      #cx-bloco button.cx-ativo { background: #f2c200; border-color: #f2c200; color: #1c2126; font-weight: 600; }
      #cx-bloco .cx-grade { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 6px; }
      #cx-bloco .cx-grade4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; margin-top: 6px; }
      #cx-bloco label { color: #aab2ba; font-size: 12px; margin: 0; }
      #cx-bloco label input, #cx-bloco label select { width: 100%; margin-top: 2px; }
      #cx-bloco .cx-ajuda { color: #8b949c; font-size: 12px; margin: 6px 0 0; }
      #cx-controlos[hidden] { display: none; }
    `;
    document.head.appendChild(s);

    const bloco = document.createElement("div");
    bloco.id = "cx-bloco";
    bloco.innerHTML = `
      <p class="cx-titulo">${IDIOMA.t("Caixa de corte 3D")}</p>
      <button id="cx-criar" style="width:100%">${IDIOMA.t("Criar caixa")}</button>
      <p class="cx-ajuda" id="cx-ajuda">${IDIOMA.t("Clique num ponto da nuvem para centrar a caixa. Só o que estiver dentro fica visível e pickável.")}</p>
      <div id="cx-controlos" hidden>
        <div class="cx-grade">
          <button id="cx-ajustar" title="${IDIOMA.t("Mostra os manípulos para mover, esticar e girar a caixa")}">${IDIOMA.t("Ajustar com manípulos")}</button>
          <label>${IDIOMA.t("Mostrar")}
            <select id="cx-mostrar">
              <option value="dentro">${IDIOMA.t("Só o interior")}</option>
              <option value="realcar">${IDIOMA.t("Tudo, realçar interior")}</option>
              <option value="tudo">${IDIOMA.t("Tudo (caixa inativa)")}</option>
            </select>
          </label>
        </div>
        <div class="cx-grade4">
          <label>${IDIOMA.t("Compr. (m)")}<input id="cx-c" type="number" min="0.2" step="0.5"></label>
          <label>${IDIOMA.t("Largura (m)")}<input id="cx-l" type="number" min="0.2" step="0.5"></label>
          <label>${IDIOMA.t("Altura (m)")}<input id="cx-a" type="number" min="0.2" step="0.5"></label>
          <label>${IDIOMA.t("Giro (°)")}<input id="cx-r" type="number" step="5"></label>
        </div>
        <div class="cx-grade">
          <button id="cx-perfil" title="${IDIOMA.t("Abre a janela de perfil ao longo do comprimento da caixa")}">${IDIOMA.t("Perfil pela caixa")}</button>
          <button id="cx-remover">${IDIOMA.t("Remover caixa")}</button>
        </div>
      </div>`;
    document.getElementById("ct-bloco").after(bloco);

    el("cx-criar").addEventListener("click", comecarEscolha);
    el("cx-ajustar").addEventListener("click", () => (ajustando ? pararAjuste() : comecarAjuste()));
    el("cx-mostrar").addEventListener("change", aplicarModo);
    ["cx-c", "cx-l", "cx-a", "cx-r"].forEach((id) => el(id).addEventListener("change", camposParaCaixa));
    el("cx-perfil").addEventListener("click", perfilPelaCaixa);
    el("cx-remover").addEventListener("click", remover);
  }

  // ---------- Criar ----------
  function comecarEscolha() {
    if (escolher) return;
    window.pickerPausado = true;
    escolher = {};
    el("cx-criar").classList.add("cx-ativo");
    el("cx-ajuda").textContent = IDIOMA.t("Clique no centro da caixa. Esc cancela.");
    const tela = viewer.renderer.domElement;
    tela.addEventListener("mousedown", aoPremir);
    tela.addEventListener("mouseup", aoClicar);
    document.addEventListener("keydown", aoEsc, true);
  }

  function pararEscolha() {
    const tela = viewer.renderer.domElement;
    tela.removeEventListener("mousedown", aoPremir);
    tela.removeEventListener("mouseup", aoClicar);
    document.removeEventListener("keydown", aoEsc, true);
    escolher = null;
    window.pickerPausado = ajustando;
    el("cx-criar").classList.remove("cx-ativo");
    el("cx-ajuda").textContent = IDIOMA.t("Clique num ponto da nuvem para centrar a caixa. Só o que estiver dentro fica visível e pickável.");
  }

  function aoEsc(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      pararEscolha();
    }
  }

  function aoPremir(e) {
    if (e.button === 0 && escolher) escolher.inicio = { x: e.clientX, y: e.clientY };
  }

  function aoClicar(e) {
    if (e.button !== 0 || !escolher || !escolher.inicio) return;
    const moveu = Math.hypot(e.clientX - escolher.inicio.x, e.clientY - escolher.inicio.y);
    escolher.inicio = null;
    if (moveu > 4) return; // foi navegação
    const rect = viewer.renderer.domElement.getBoundingClientRect();
    const visiveis = viewer.scene.pointclouds.filter((pc) => pc.visible && !pc.ignorarPick);
    const hit = Potree.Utils.getMousePointCloudIntersection(
      { x: e.clientX - rect.left, y: e.clientY - rect.top },
      viewer.scene.getActiveCamera(), viewer, visiveis, { pickClipped: true });
    if (!hit) return;
    pararEscolha();
    criarCaixa(hit.location);
  }

  function criarCaixa(centro) {
    if (caixa) remover();
    // Alinhada com a câmara: o comprimento fica na horizontal do ecrã
    const d = viewer.scene.view.direction;
    const giro = Math.hypot(d.x, d.y) < 1e-3 ? 0 : Math.atan2(-d.x, d.y);
    caixa = new Potree.BoxVolume();
    caixa.name = IDIOMA.t("Caixa de corte");
    caixa.clip = true;
    caixa.scale.set(PADRAO.comprimento, PADRAO.largura, PADRAO.altura);
    // Centro um pouco acima do ponto clicado, para apanhar o chão e o que está por cima
    caixa.position.set(centro.x, centro.y, centro.z + PADRAO.altura / 2 - 2);
    caixa.rotation.z = giro;
    viewer.scene.addVolume(caixa);
    el("cx-mostrar").value = "dentro";
    aplicarModo();
    caixaParaCampos();
    el("cx-controlos").hidden = false;
    el("cx-criar").textContent = IDIOMA.t("Nova caixa");
    el("cx-ajuda").textContent = IDIOMA.t("Navegue à volta da caixa e pique normalmente. Para mudar a caixa, use os manípulos ou os valores.");
  }

  // ---------- Ajustar ----------
  function comecarAjuste() {
    if (!caixa) return;
    ajustando = true;
    window.pickerPausado = true; // os cliques são para os manípulos, não para criar pontos
    if (viewer.inputHandler && viewer.inputHandler.toggleSelection) {
      if (viewer.inputHandler.deselectAll) viewer.inputHandler.deselectAll();
      viewer.inputHandler.toggleSelection(caixa);
    }
    el("cx-ajustar").textContent = IDIOMA.t("Concluir ajuste");
    el("cx-ajustar").classList.add("cx-ativo");
    el("cx-ajuda").textContent = IDIOMA.t("Arraste as setas para mover, os quadrados para esticar e os arcos para girar. O pick fica em pausa.");
    sincronizar = setInterval(caixaParaCampos, 300);
  }

  function pararAjuste() {
    ajustando = false;
    window.pickerPausado = false;
    if (viewer.inputHandler && viewer.inputHandler.deselectAll) viewer.inputHandler.deselectAll();
    clearInterval(sincronizar);
    caixaParaCampos();
    el("cx-ajustar").textContent = IDIOMA.t("Ajustar com manípulos");
    el("cx-ajustar").classList.remove("cx-ativo");
    el("cx-ajuda").textContent = IDIOMA.t("Navegue à volta da caixa e pique normalmente. Para mudar a caixa, use os manípulos ou os valores.");
  }

  function caixaParaCampos() {
    if (!caixa) return;
    const ativo = document.activeElement;
    const pares = [["cx-c", caixa.scale.x], ["cx-l", caixa.scale.y], ["cx-a", caixa.scale.z],
      ["cx-r", ((caixa.rotation.z * 180) / Math.PI) % 360]];
    pares.forEach(([id, v]) => {
      if (el(id) !== ativo) el(id).value = Number(v).toFixed(id === "cx-r" ? 0 : 2);
    });
  }

  function camposParaCaixa() {
    if (!caixa) return;
    const ler = (id, min, padrao) => {
      const v = Number(el(id).value);
      return Number.isFinite(v) && v >= min ? v : padrao;
    };
    caixa.scale.set(ler("cx-c", 0.2, caixa.scale.x), ler("cx-l", 0.2, caixa.scale.y), ler("cx-a", 0.2, caixa.scale.z));
    const graus = Number(el("cx-r").value);
    if (Number.isFinite(graus)) caixa.rotation.z = (graus * Math.PI) / 180;
    caixa.updateMatrixWorld(true);
  }

  function aplicarModo() {
    const T = Potree.ClipTask;
    const modo = el("cx-mostrar").value;
    if (caixa) caixa.clip = modo !== "tudo";
    viewer.setClipTask(modo === "realcar" ? T.HIGHLIGHT : modo === "tudo" ? T.NONE : T.SHOW_INSIDE);
  }

  // ---------- Perfil e remoção ----------
  function perfilPelaCaixa() {
    if (!caixa) return;
    const ang = caixa.rotation.z, meio = caixa.scale.x / 2;
    const ux = Math.cos(ang), uy = Math.sin(ang);
    const c = caixa.position;
    const z = c.z - caixa.scale.z / 2;
    window.corte.abrirPerfil(
      { x: c.x - ux * meio, y: c.y - uy * meio, z },
      { x: c.x + ux * meio, y: c.y + uy * meio, z },
      Math.min(caixa.scale.y, 20));
  }

  function remover() {
    if (ajustando) pararAjuste();
    if (!caixa) return;
    viewer.scene.removeVolume(caixa);
    caixa = null;
    viewer.setClipTask(Potree.ClipTask.NONE);
    el("cx-controlos").hidden = true;
    el("cx-criar").textContent = IDIOMA.t("Criar caixa");
  }

  function el(id) {
    return document.getElementById(id);
  }
})();
