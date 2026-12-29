// zona_keypoints.js — Keypoints só de uma zona da nuvem (separador Camadas do visualizador)
// A zona é um polígono desenhado sobre a nuvem ou a planta da caixa de corte 3D (caixa.js). O servidor corre o
// keypoints.py com --zona (só lê os pontos lá dentro e corta os triângulos de fora); o resultado fica junto dos
// outros keypoints (lista "Keypoints" acima e Gabinete → Nova superfície).

(function () {
  "use strict";

  const PARAMS = new URLSearchParams(location.search);
  const PROJETO = PARAMS.get("projeto");
  const NUVEM = PARAMS.get("nuvem");
  const COR = "#3fb6ff";
  const PESO = { tls: 0, mls: 1, drone: 2 };

  let nuvens = [];          // nuvens do visualizador (pela ordem de prioridade, num projeto)
  let tipos = {};           // nuvem -> tipo (drone, mls, tls)
  let medida = null;        // Potree.Measure da zona (desenhada ou da caixa)
  let desenhando = false;
  let inicioClique = null;
  let seguir = null;        // temporizador que acompanha o trabalho

  function esperar() {
    if (window.viewer && window.Potree && document.getElementById("cm-bloco")) iniciar();
    else setTimeout(esperar, 300);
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
      const todas = await (await fetch("/api/nuvens")).json();
      (Array.isArray(todas) ? todas : []).forEach((t) => (tipos[t.nuvem] = t.tipo));
    } catch (e) {
      if (!nuvens.length) return;
    }
    if (!nuvens.length) return;
    nuvens.sort((a, b) => (PESO[tipos[a]] ?? 1) - (PESO[tipos[b]] ?? 1));
    criarBloco();
    document.addEventListener("keydown", aoTeclar, true);
  }

  // ---------- Interface ----------
  function criarBloco() {
    const s = document.createElement("style");
    s.textContent = `
      #zk-bloco { border-bottom: 1px solid #3a434b; padding: 8px 0 10px; margin-bottom: 4px; }
      #zk-bloco summary { cursor: pointer; color: #aab2ba; }
      #zk-bloco summary:hover, #zk-bloco[open] summary { color: #e6e8ea; }
      #zk-bloco .zk-corpo { margin-top: 8px; }
      #zk-bloco button { padding: 6px 8px; border-radius: 4px; border: 1px solid #3a434b;
        background: #2a3138; color: #e6e8ea; cursor: pointer; font: inherit; }
      #zk-bloco button:disabled { opacity: 0.45; cursor: default; }
      #zk-bloco .zk-principal { background: #f2c200; border-color: #f2c200; color: #1c2126; font-weight: 600; }
      #zk-bloco .zk-grade { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 6px; }
      #zk-bloco label { color: #aab2ba; font-size: 12px; margin: 0; }
      #zk-bloco label input, #zk-bloco label select { width: 100%; margin-top: 2px; box-sizing: border-box; }
      #zk-bloco .zk-ajuda { color: #8b949c; font-size: 12px; margin: 6px 0 0; }
      #zk-estado { color: #f2c200; font-size: 12px; margin: 6px 0 0; white-space: pre-wrap; }
      #zk-estado:empty { display: none; }
      #zk-estado.zk-erro { color: #ff6b6b; }
    `;
    document.head.appendChild(s);

    const bloco = document.createElement("details");
    bloco.id = "zk-bloco";
    bloco.innerHTML = `
      <summary>${IDIOMA.t("Keypoints de uma zona")}</summary>
      <div class="zk-corpo">
        <div class="zk-grade">
          <button id="zk-desenhar" title="${IDIOMA.t("Clique nos vértices sobre a nuvem (melhor em vista de Planta)")}">${IDIOMA.t("Desenhar polígono")}</button>
          <button id="zk-caixa" title="${IDIOMA.t("Usa a planta da caixa de corte 3D (separador Cortes)")}">${IDIOMA.t("Usar a caixa de corte")}</button>
        </div>
        <p class="zk-ajuda" id="zk-ajuda">${IDIOMA.t("Escolha a zona: um polígono sobre a nuvem ou a caixa de corte. Só os pontos lá dentro entram.")}</p>
        <div class="zk-grade">
          <label>${IDIOMA.t("Nome da zona")}<input id="zk-nome" type="text" maxlength="40" value="zona1"></label>
          <label>${IDIOMA.t("Tolerância (cm)")}<input id="zk-tol" type="number" min="0.5" max="100" step="0.5"></label>
          <label>${IDIOMA.t("Pontos")}<select id="zk-classes">
            <option value="solo">${IDIOMA.t("Só o solo (classe 2)")}</option>
            <option value="todos">${IDIOMA.t("Todos menos o ruído")}</option>
          </select></label>
          <label>${IDIOMA.t("Lado máx. do triângulo (m)")}<input id="zk-aresta" type="number" min="1" max="500" step="1" value="20"></label>
        </div>
        <p class="zk-ajuda">${IDIOMA.t("\"Todos menos o ruído\" serve para montes de terras ou nuvens sem a classificação do solo. Tolerância maior = superfície mais simplificada.")}</p>
        <div class="zk-grade">
          <button id="zk-gerar" class="zk-principal" disabled>${IDIOMA.t("Gerar keypoints")}</button>
          <button id="zk-limpar" disabled>${IDIOMA.t("Limpar a zona")}</button>
        </div>
        <p id="zk-estado"></p>
      </div>`;
    document.getElementById("cm-bloco").after(bloco);
    el("zk-tol").value = nuvens.some((n) => tipos[n] === "drone") || !nuvens.some((n) => tipos[n]) ? 5 : 2;
    el("zk-desenhar").addEventListener("click", () => (desenhando ? concluir() : comecar()));
    el("zk-caixa").addEventListener("click", usarCaixa);
    el("zk-limpar").addEventListener("click", limpar);
    el("zk-gerar").addEventListener("click", gerar);
  }

  function atualizar() {
    const n = medida ? medida.points.length : 0;
    el("zk-gerar").disabled = desenhando || n < 3;
    el("zk-limpar").disabled = !medida;
  }

  // ---------- Zona ----------
  function novaMedida() {
    const m = new Potree.Measure();
    m.name = IDIOMA.t("Zona dos keypoints");
    m.closed = true;
    m.showDistances = false;
    m.showArea = true;
    m.showCoordinates = false;
    m.showAngles = false;
    m.maxMarkers = 500;
    if (m.color && m.color.constructor) m.color = new m.color.constructor(COR);
    viewer.scene.addMeasurement(m);
    return m;
  }

  function limpar() {
    if (desenhando) pararCliques();
    desenhando = false;
    if (medida) viewer.scene.removeMeasurement(medida);
    medida = null;
    window.pickerPausado = false;
    el("zk-desenhar").textContent = IDIOMA.t("Desenhar polígono");
    el("zk-desenhar").classList.remove("zk-principal");
    ajuda(IDIOMA.t("Escolha a zona: um polígono sobre a nuvem ou a caixa de corte. Só os pontos lá dentro entram."));
    atualizar();
  }

  function comecar() {
    limpar();
    desenhando = true;
    window.pickerPausado = true;     // o picker não cria pontos enquanto se desenha
    medida = novaMedida();
    viewer.renderer.domElement.addEventListener("mousedown", aoPremir);
    viewer.renderer.domElement.addEventListener("mouseup", aoClicar);
    el("zk-desenhar").textContent = IDIOMA.t("Concluir polígono");
    el("zk-desenhar").classList.add("zk-principal");
    ajuda(IDIOMA.t("Clique nos vértices. Enter conclui, Backspace apaga o último, Esc cancela."));
    atualizar();
  }

  function concluir() {
    if (!desenhando) return;
    if (medida.points.length < 3) {
      ajuda(IDIOMA.t("Um polígono precisa de pelo menos 3 vértices."));
      return;
    }
    desenhando = false;
    pararCliques();
    window.pickerPausado = false;
    el("zk-desenhar").textContent = IDIOMA.t("Desenhar polígono");
    el("zk-desenhar").classList.remove("zk-principal");
    ajuda(IDIOMA.t("Zona com {n} vértices. Ainda pode arrastar os vértices.", { n: medida.points.length }));
    atualizar();
  }

  function pararCliques() {
    viewer.renderer.domElement.removeEventListener("mousedown", aoPremir);
    viewer.renderer.domElement.removeEventListener("mouseup", aoClicar);
  }

  function aoPremir(e) {
    if (e.button === 0) inicioClique = { x: e.clientX, y: e.clientY };
  }

  function aoClicar(e) {
    if (e.button !== 0 || !inicioClique || !desenhando) return;
    const moveu = Math.hypot(e.clientX - inicioClique.x, e.clientY - inicioClique.y);
    inicioClique = null;
    if (moveu > 4) return;           // foi navegação
    const rect = viewer.renderer.domElement.getBoundingClientRect();
    const visiveis = viewer.scene.pointclouds.filter((pc) => pc.visible && !pc.ignorarPick);
    const hit = Potree.Utils.getMousePointCloudIntersection(
      { x: e.clientX - rect.left, y: e.clientY - rect.top },
      viewer.scene.getActiveCamera(), viewer, visiveis, { pickClipped: true });
    if (!hit) return;
    medida.addMarker(hit.location.clone());
    atualizar();
  }

  function aoTeclar(e) {
    if (!desenhando) return;
    const alvo = e.target;
    if (alvo && (alvo.tagName === "INPUT" || alvo.tagName === "SELECT" || alvo.tagName === "TEXTAREA")) return;
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); concluir(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); limpar(); }
    else if (e.key === "Backspace") {
      e.preventDefault(); e.stopPropagation();
      const n = medida.points.length;
      if (n) medida.removeMarker(n - 1);
      atualizar();
    }
  }

  // A planta da caixa de corte: os 4 cantos, rodados como a caixa
  function usarCaixa() {
    const caixas = (viewer.scene.volumes || []).filter((v) => v instanceof Potree.BoxVolume);
    const cx = caixas[caixas.length - 1];
    if (!cx) {
      ajuda(IDIOMA.t("Ainda não há caixa de corte. Crie-a no separador Cortes → Caixa de corte 3D."));
      return;
    }
    limpar();
    const c = cx.position, hx = cx.scale.x / 2, hy = cx.scale.y / 2, a = cx.rotation.z;
    const cos = Math.cos(a), sin = Math.sin(a);
    const V = c.constructor;
    medida = novaMedida();
    [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]].forEach(([u, v]) =>
      medida.addMarker(new V(c.x + u * cos - v * sin, c.y + u * sin + v * cos, c.z - cx.scale.z / 2)));
    ajuda(IDIOMA.t("Zona = planta da caixa ({x} × {y} m). A altura da caixa não conta.", { x: num(cx.scale.x), y: num(cx.scale.y) }));
    atualizar();
  }

  // ---------- Gerar ----------
  async function gerar() {
    if (!medida || medida.points.length < 3) return;
    const tol = parseFloat(el("zk-tol").value);
    if (!(tol >= 0.5 && tol <= 100)) { estado(IDIOMA.t("A tolerância deve estar entre 0,5 e 100 cm."), true); return; }
    const pedido = {
      ...(PROJETO ? { projeto: PROJETO, ordem: nuvens } : { nuvem: NUVEM }),
      zona: medida.points.map((p) => [p.position.x, p.position.y]),
      zona_nome: el("zk-nome").value.trim() || "zona",
      classes: el("zk-classes").value,
      tolerancia_cm: tol,
      malha: 10,
      aresta: parseFloat(el("zk-aresta").value) || 20,
      celula: Math.max(tol / 10, 0.2),
    };
    el("zk-gerar").disabled = true;
    estado(IDIOMA.t("A iniciar…"));
    try {
      const r = await fetch("/api/keypoints", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pedido),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.erro || r.status);
    } catch (e) {
      estado(IDIOMA.t("Não foi possível iniciar: {erro}", { erro: e.message }), true);
      atualizar();
      return;
    }
    acompanhar();
  }

  function acompanhar() {
    clearTimeout(seguir);
    seguir = setTimeout(async () => {
      let e;
      try { e = await (await fetch("/api/processamento")).json(); } catch (err) { return acompanhar(); }
      const linhas = e.saida || [];
      if (e.estado === "a_processar") {
        estado(IDIOMA.t("A gerar keypoints…") + ` ${linhas.slice(-1)[0] || ""}`);
        return acompanhar();
      }
      atualizar();
      if (e.estado === "concluido") {
        estado((e.resumo || linhas.filter((l) => l.startsWith("Concluído")).pop() || IDIOMA.t("Keypoints prontos.")) +
          "\n" + IDIOMA.t("Já estão na lista Keypoints (acima) e no Gabinete → Superfícies → Nova superfície."));
        window.CAMADAS_KP?.recarregar?.();
      } else if (e.estado === "cancelado") {
        estado(IDIOMA.t("Interrompido. Nada foi guardado."), true);
      } else {
        estado(IDIOMA.t("Falhou:\n") + linhas.slice(-4).join("\n"), true);
      }
      fetch("/api/processamento/limpar", { method: "POST" }).catch(() => {});
    }, 1200);
  }

  // ---------- Utilidades ----------
  function el(id) { return document.getElementById(id); }
  function ajuda(t) { el("zk-ajuda").textContent = t; }
  function estado(t, erro) { const p = el("zk-estado"); p.textContent = t; p.classList.toggle("zk-erro", !!erro); }
  function num(v) { return (Math.round(v * 10) / 10).toLocaleString("pt-PT"); }
})();
