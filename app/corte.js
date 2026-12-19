// corte.js — Janela auxiliar de perfil (v0.4: pontas arrastáveis na janela e no 3D em vista Planta)
// Define uma fatia da nuvem (linha de perfil), lê-a em resolução total no
// servidor e mostra-a em 2D, onde se picka com precisão (próximo, mais baixo, mais alto, mediana).
// Fica em C:\nuvem\app\ e é incluído no visualizador.html depois do correcao.js.

(function () {
  "use strict";

  const COR_CLASSE = { 1: [150, 155, 160], 2: [214, 128, 64], 7: [230, 40, 230] };
  const COR_OUTRA = [110, 160, 210];
  const RAIO = 12;          // px: raio de procura do pick
  const MAX_PONTOS = 400000;

  const st = {
    tipo: null,             // "perfil" | "caixa"
    a: null, b: null,       // extremos do eixo (coordenadas reais)
    largura: 0.5,
    comprimento: 6,
    vista: "corte",         // "corte" | "planta"
    cor: "rgba",            // "rgba" | "classe"
    modo: "proximo",        // "proximo" | "baixo" | "alto" | "mediana"
    dados: null,            // fatia recebida
    medida: null,           // eixo desenhado no 3D
    escala: 50, cx: 0, cy: 0,
    candidato: -1,
    rato: null,
    pega: null,             // "a" | "b": ponta do eixo debaixo do rato
    arrastoPonta: null,     // ponta a ser arrastada: { qual, u, v }
  };
  let definir = null;       // { tipo, cliques: [] } enquanto se define no 3D
  let temporizador = null;
  let pedidoAtual = 0;

  function esperar() {
    if (window.viewer && window.Potree && window.picker && document.getElementById("pj-bloco")) {
      iniciar();
    } else {
      setTimeout(esperar, 250);
    }
  }
  esperar();

  window.corte = {
    // Abre o perfil ao longo de a→b com a largura dada (usado pela caixa 3D)
    abrirPerfil(a, b, largura) {
      cancelarDefinicao();
      st.tipo = "perfil";
      st.largura = limitar(largura, 0.05, 20, st.largura);
      el("ct-largura").value = st.largura;
      definirEixo(a, b);
    },
    // O eixo do perfil aberto (para o corte horizontal o desenhar), ou null
    eixo() {
      return st.a && st.b && !el("ct-janela").hidden ? { a: { ...st.a }, b: { ...st.b }, largura: st.largura } : null;
    },
  };

  function iniciar() {
    criarBloco();
    criarJanela();
    arrastarPontas3D();
    window.addEventListener("picker:mudou", desenhar);
    window.addEventListener("resize", () => st.dados && redimensionar());
  }

  // ---------- Bloco no painel ----------
  function criarBloco() {
    const css = `
      #ct-bloco { border-bottom: 1px solid #3a434b; padding: 8px 0 10px; margin-bottom: 4px; }
      #ct-bloco .ct-titulo { color: #aab2ba; margin: 0 0 6px; }
      #ct-bloco .ct-botoes { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      #ct-bloco button { padding: 6px 8px; border-radius: 4px; border: 1px solid #3a434b;
        background: #2a3138; color: #e6e8ea; cursor: pointer; font: inherit; }
      #ct-bloco button.ct-ativo { background: #f2c200; border-color: #f2c200; color: #1c2126; font-weight: 600; }
      #ct-bloco .ct-linha { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 6px; }
      #ct-bloco .ct-linha label { color: #aab2ba; font-size: 12px; margin: 0; }
      #ct-bloco .ct-linha input { width: 100%; margin-top: 2px; }
      #ct-ajuda { color: #8b949c; font-size: 12px; margin: 6px 0 0; }
    `;
    estilo(css);
    const bloco = document.createElement("div");
    bloco.id = "ct-bloco";
    bloco.innerHTML = `
      <p class="ct-titulo">${IDIOMA.t("Perfil")}</p>
      <div class="ct-linha" style="margin-top:0">
        <button id="ct-perfil" title="${IDIOMA.t("Clique em dois pontos para definir a linha do perfil")}">${IDIOMA.t("Desenhar perfil")}</button>
        <label>${IDIOMA.t("Largura (m)")}<input id="ct-largura" type="number" min="0.05" max="20" step="0.05" value="${st.largura}"></label>
      </div>
      <p id="ct-ajuda">${IDIOMA.t("Abre uma janela com a fatia da nuvem em resolução total, para pickar com precisão.")}</p>`;
    const depois = document.getElementById("cr-bloco") || document.getElementById("cm-bloco") ||
      document.getElementById("pj-bloco");
    depois.after(bloco);

    el("ct-perfil").addEventListener("click", () => comecarDefinicao("perfil"));
    el("ct-largura").addEventListener("change", (e) => {
      st.largura = limitar(Number(e.target.value), 0.05, 20, 0.5);
      e.target.value = st.largura;
      if (st.a) carregarDepois();
    });
  }

  // ---------- Definir a fatia no 3D ----------
  function comecarDefinicao(tipo) {
    cancelarDefinicao();
    definir = { tipo, cliques: [] };
    window.pickerPausado = true;
    el("ct-perfil").classList.add("ct-ativo");
    el("ct-ajuda").textContent = tipo === "perfil"
      ? IDIOMA.t("Clique no início e no fim da linha do perfil. Esc cancela.")
      : IDIOMA.t("Clique no centro da caixa. Esc cancela.");
    const tela = viewer.renderer.domElement;
    tela.addEventListener("mousedown", aoPremir3D);
    tela.addEventListener("mouseup", aoClicar3D);
    document.addEventListener("keydown", aoEsc3D, true);
  }

  function cancelarDefinicao() {
    if (!definir) return;
    const tela = viewer.renderer.domElement;
    tela.removeEventListener("mousedown", aoPremir3D);
    tela.removeEventListener("mouseup", aoClicar3D);
    document.removeEventListener("keydown", aoEsc3D, true);
    if (definir.marca) viewer.scene.removeMeasurement(definir.marca);
    definir = null;
    window.pickerPausado = false;
    el("ct-perfil").classList.remove("ct-ativo");
    el("ct-ajuda").textContent = IDIOMA.t("Abre uma janela com a fatia da nuvem em resolução total, para pickar com precisão.");
  }

  function aoEsc3D(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      cancelarDefinicao();
    }
  }

  let inicio3D = null;
  function aoPremir3D(e) {
    if (e.button === 0) inicio3D = { x: e.clientX, y: e.clientY };
  }

  function aoClicar3D(e) {
    if (e.button !== 0 || !inicio3D || !definir) return;
    const moveu = Math.hypot(e.clientX - inicio3D.x, e.clientY - inicio3D.y);
    inicio3D = null;
    if (moveu > 4) return; // foi navegação
    const rect = viewer.renderer.domElement.getBoundingClientRect();
    const hit = Potree.Utils.getMousePointCloudIntersection(
      { x: e.clientX - rect.left, y: e.clientY - rect.top },
      viewer.scene.getActiveCamera(), viewer, camadasVisiveis(), { pickClipped: true });
    if (!hit) return;
    const p = { x: hit.location.x, y: hit.location.y, z: hit.location.z };

    if (definir.tipo === "caixa") {
      // Eixo perpendicular à direção da câmara: o corte fica "de frente"
      const d = viewer.scene.view.direction;
      let rx = d.y, ry = -d.x;
      const n = Math.hypot(rx, ry);
      if (n < 1e-3) {
        rx = 1; ry = 0; // câmara a olhar a pique: corte este-oeste
      } else {
        rx /= n; ry /= n;
      }
      const meio = st.comprimento / 2;
      const a = { x: p.x - rx * meio, y: p.y - ry * meio, z: p.z };
      const b = { x: p.x + rx * meio, y: p.y + ry * meio, z: p.z };
      st.tipo = "caixa";
      cancelarDefinicao();
      definirEixo(a, b);
      return;
    }
    definir.cliques.push(p);
    if (definir.cliques.length === 1) {
      definir.marca = novaMedida([p]);
      el("ct-ajuda").textContent = IDIOMA.t("Agora clique no fim da linha. Esc cancela.");
    } else {
      const [a, b] = definir.cliques;
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.05) return; // os dois cliques no mesmo sítio
      st.tipo = "perfil";
      cancelarDefinicao();
      definirEixo(a, b);
    }
  }

  function definirEixo(a, b) {
    st.a = a;
    st.b = b;
    desenharEixo3D();
    abrirJanela();
    carregar(true);
  }

  function desenharEixo3D() {
    if (st.medida) viewer.scene.removeMeasurement(st.medida);
    st.medida = novaMedida([st.a, st.b]);
    // Arrastar as pontas do eixo no 3D move a fatia
    st.medida.addEventListener("marker_moved", () => {
      const [pa, pb] = st.medida.points.map((q) => q.position);
      st.a = { x: pa.x, y: pa.y, z: pa.z };
      st.b = { x: pb.x, y: pb.y, z: pb.z };
      carregarDepois();
    });
  }

  function novaMedida(pontos) {
    const m = new Potree.Measure();
    m.name = "Corte";
    m.closed = false;
    m.showDistances = false;
    m.showArea = false;
    m.showCoordinates = false;
    m.showAngles = false;
    m.maxMarkers = 2;
    if (m.color && m.color.constructor) m.color = new m.color.constructor("#4fc3f7");
    const V = viewer.scene.getActiveCamera().position.constructor;
    pontos.forEach((p) => m.addMarker(new V(p.x, p.y, p.z)));
    viewer.scene.addMeasurement(m);
    return m;
  }

  // ---------- Pontas do eixo no 3D com a câmara ortográfica (botão Planta) ----------
  // O Potree arrasta os marcadores procurando um ponto da nuvem debaixo do rato, o que falha
  // com a câmara ortográfica. Nessa vista, as pontas do perfil arrastam-se aqui: o rato é
  // projetado no plano horizontal à cota da ponta, por isso a cota mantém-se.
  function arrastarPontas3D() {
    const tela = viewer.renderer.domElement;
    let ativo = null;
    const camara = () => viewer.scene.getActiveCamera();
    const ortografica = () => {
      const c = camara();
      return !!(c && (c.isOrthographicCamera || c.type === "OrthographicCamera"));
    };
    const V = () => camara().position.constructor;
    function noPlano(e, z) {
      const c = camara(), r = tela.getBoundingClientRect();
      const nx = ((e.clientX - r.left) / r.width) * 2 - 1, ny = -((e.clientY - r.top) / r.height) * 2 + 1;
      const Vec = V(), p0 = new Vec(nx, ny, -1).unproject(c), p1 = new Vec(nx, ny, 1).unproject(c);
      const dz = p1.z - p0.z;
      if (Math.abs(dz) < 1e-9) return null;   // câmara deitada: não há interseção com o plano
      const t = (z - p0.z) / dz;
      return { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t };
    }
    function pontaPerto3D(e) {
      if (!st.medida || !st.a || !st.b) return -1;
      const c = camara(), r = tela.getBoundingClientRect(), Vec = V();
      for (const k of [0, 1]) {
        const P = k ? st.b : st.a, v = new Vec(P.x, P.y, P.z).project(c);
        const sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
        if (Math.hypot(sx - e.clientX, sy - e.clientY) <= 14) return k;
      }
      return -1;
    }
    function mover(k, P) {
      const m = st.medida, Vec = V();
      if (m && typeof m.setPosition === "function") m.setPosition(k, new Vec(P.x, P.y, P.z));
      else desenharEixo3D();
    }
    // fase de captura: chega antes do Potree, que assim não começa a mover a câmara
    document.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || e.target !== tela || !ortografica() || definir) return;
      const k = pontaPerto3D(e);
      if (k < 0) return;
      ativo = { k };
      e.stopPropagation(); e.preventDefault();
      rodape(`A mover o ${k ? "fim (B)" : "início (A)"} do perfil…`);
    }, true);
    window.addEventListener("mousemove", (e) => {
      if (!ativo) {
        if (e.target === tela && ortografica() && st.medida && !definir) {
          const k = pontaPerto3D(e);
          tela.style.cursor = k >= 0 ? "move" : "";
        }
        return;
      }
      const P = ativo.k ? st.b : st.a, q = noPlano(e, P.z);
      if (!q) return;
      const novo = { x: q.x, y: q.y, z: P.z };
      if (ativo.k) st.b = novo; else st.a = novo;
      mover(ativo.k, novo);
      e.stopPropagation();
    }, true);
    window.addEventListener("mouseup", (e) => {
      if (!ativo) return;
      ativo = null;
      e.stopPropagation();
      tela.style.cursor = "";
      if (Math.hypot(st.b.x - st.a.x, st.b.y - st.a.y) < 0.3) rodape(IDIOMA.t("O perfil tem de ter pelo menos 30 cm."));
      carregarDepois();
    }, true);
  }

  // ---------- Geometria da fatia ----------
  function eixo() {
    const dx = st.b.x - st.a.x, dy = st.b.y - st.a.y;
    const L = Math.hypot(dx, dy) || 1;
    const u = { x: dx / L, y: dy / L };   // ao longo do eixo
    const n = { x: -u.y, y: u.x };        // para onde se olha no corte
    return { u, n, L };
  }

  function poligono() {
    const { n } = eixo();
    const h = st.largura / 2;
    return [
      [st.a.x + n.x * h, st.a.y + n.y * h],
      [st.b.x + n.x * h, st.b.y + n.y * h],
      [st.b.x - n.x * h, st.b.y - n.y * h],
      [st.a.x - n.x * h, st.a.y - n.y * h],
    ];
  }

  function deslocar(sentido) {
    const { n } = eixo();
    const d = st.largura * sentido;
    st.a = { ...st.a, x: st.a.x + n.x * d, y: st.a.y + n.y * d };
    st.b = { ...st.b, x: st.b.x + n.x * d, y: st.b.y + n.y * d };
    desenharEixo3D();
    carregar(false);
  }

  function inverter() {
    [st.a, st.b] = [st.b, st.a];
    desenharEixo3D();
    calcularVista(true);
    desenhar();
  }

  // ---------- Leitura no servidor ----------
  function carregarDepois() {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => carregar(false), 500);
  }

  async function carregar(enquadrar) {
    const nuvens = camadasVisiveis().map((pc) => pc.name);
    if (!nuvens.length) {
      rodape(IDIOMA.t("Não há camadas ligadas."));
      return;
    }
    const meu = ++pedidoAtual;
    rodape("A ler a fatia...");
    let r, dados;
    try {
      r = await fetch("/api/fatia", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nuvens, poligono: poligono(), max_pontos: MAX_PONTOS }),
      });
      dados = await r.json();
    } catch (e) {
      rodape(IDIOMA.t("Não foi possível ler a fatia. O servidor está ligado?"));
      return;
    }
    if (meu !== pedidoAtual) return; // chegou um pedido mais recente
    if (!r.ok) {
      rodape(dados.erro || IDIOMA.t("Erro ao ler a fatia."));
      return;
    }
    if (!dados.total) {
      st.dados = null;
      desenhar();
      rodape(IDIOMA.t("Nenhum ponto nesta fatia."));
      return;
    }
    st.dados = descodificar(dados);
    calcularVista(enquadrar || !st.jaEnquadrado);
    st.jaEnquadrado = true;
    desenhar();
    rodape(resumo());
  }

  function descodificar(d) {
    const bytes = (s) => {
      const bin = atob(s);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return u8;
    };
    return {
      total: d.total,
      n: d.enviados,
      nuvens: d.nuvens,
      origem: d.origem,
      xyz: new Float32Array(bytes(d.xyz).buffer),
      rgb: bytes(d.rgb),
      classe: bytes(d.classe),
      camada: bytes(d.camada),
    };
  }

  // Coordenadas 2D de cada ponto na vista atual (u = horizontal, v = vertical) e ordem de desenho
  function calcularVista(enquadrar) {
    const D = st.dados;
    if (!D) return;
    const { u, n } = eixo();
    const [ox, oy, oz] = D.origem;
    const ax = st.a.x - ox, ay = st.a.y - oy;
    D.u = new Float32Array(D.n);
    D.v = new Float32Array(D.n);
    const prof = new Float32Array(D.n);
    for (let i = 0; i < D.n; i++) {
      const px = D.xyz[3 * i] - ax, py = D.xyz[3 * i + 1] - ay, pz = D.xyz[3 * i + 2];
      const s = px * u.x + py * u.y;      // estação ao longo do eixo
      const o = px * n.x + py * n.y;      // afastamento lateral
      D.u[i] = s;
      if (st.vista === "corte") {
        D.v[i] = pz;
        prof[i] = -o;                      // os mais afastados desenham-se primeiro
      } else {
        D.v[i] = o;
        prof[i] = pz;                      // de cima: os mais altos por cima
      }
    }
    D.ordem = Array.from({ length: D.n }, (_, i) => i).sort((i, j) => prof[i] - prof[j]);
    D.versao = (D.versao || 0) + 1;
    D.zBase = oz;
    if (enquadrar) enquadrarVista();
  }

  function enquadrarVista() {
    const D = st.dados;
    const { L } = eixo();
    let vmin = Infinity, vmax = -Infinity;
    for (let i = 0; i < D.n; i++) {
      if (D.v[i] < vmin) vmin = D.v[i];
      if (D.v[i] > vmax) vmax = D.v[i];
    }
    if (st.vista === "planta") {
      vmin = -st.largura / 2;
      vmax = st.largura / 2;
    }
    const tela = el("ct-tela");
    const larg = tela.width, alt = tela.height;
    const du = Math.max(L, 0.5) * 1.08, dv = Math.max(vmax - vmin, 0.5) * 1.15;
    st.escala = Math.min(larg / du, alt / dv);
    st.cx = L / 2;
    st.cy = (vmin + vmax) / 2;
  }

  // ---------- Janela ----------
  function criarJanela() {
    estilo(`
      #ct-janela { position: fixed; left: 12px; bottom: 12px; z-index: 10001; width: 620px; height: 380px;
        min-width: 360px; min-height: 240px; resize: both; overflow: hidden; display: flex; flex-direction: column;
        background: #12161a; border: 1px solid #3a434b; border-radius: 6px; color: #e6e8ea;
        font: 13px/1.4 "Segoe UI", Roboto, Arial, sans-serif; box-shadow: 0 6px 24px rgba(0,0,0,.45); }
      #ct-janela[hidden] { display: none; }
      #ct-cabecalho { display: flex; align-items: center; gap: 6px; padding: 6px 8px; cursor: move;
        background: #1c2126; border-bottom: 1px solid #3a434b; user-select: none; }
      #ct-cabecalho strong { font-weight: 600; margin-right: auto; }
      #ct-janela select, #ct-janela button { font: inherit; font-size: 12px; color: #e6e8ea; background: #2a3138;
        border: 1px solid #3a434b; border-radius: 4px; padding: 3px 6px; cursor: pointer; }
      #ct-janela button:hover { border-color: #9aa3ab; }
      #ct-area { position: relative; flex: 1; min-height: 0; }
      #ct-tela { position: absolute; inset: 0; width: 100%; height: 100%; cursor: crosshair; display: block; }
      #ct-rodape { padding: 4px 8px; color: #9aa3ab; font-size: 12px; border-top: 1px solid #3a434b;
        background: #1c2126; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    `);
    const j = document.createElement("div");
    j.id = "ct-janela";
    j.hidden = true;
    j.innerHTML = `
      <div id="ct-cabecalho">
        <strong id="ct-titulo">${IDIOMA.t("Perfil")}</strong>
        <select id="ct-vista" title="${IDIOMA.t("Vista")}"><option value="corte">${IDIOMA.t("Corte")}</option><option value="planta">${IDIOMA.t("Planta")}</option></select>
        <select id="ct-cor" title="${IDIOMA.t("Cor")}"><option value="rgba">${IDIOMA.t("RGB")}</option><option value="classe">${IDIOMA.t("Classe")}</option></select>
        <select id="ct-modo" title="${IDIOMA.t("Como escolher o ponto ao clicar")}">
          <option value="proximo">${IDIOMA.t("Pick: próximo")}</option>
          <option value="baixo">${IDIOMA.t("Pick: mais baixo")}</option>
          <option value="alto">${IDIOMA.t("Pick: mais alto")}</option>
          <option value="mediana">${IDIOMA.t("Pick: mediana")}</option>
        </select>
        <button id="ct-recuar" title="${IDIOMA.t("Recuar a fatia uma largura")}">◀</button>
        <button id="ct-avancar" title="${IDIOMA.t("Avançar a fatia uma largura")}">▶</button>
        <button id="ct-inverter" title="${IDIOMA.t("Ver do outro lado")}">⇄</button>
        <button id="ct-enquadrar" title="${IDIOMA.t("Enquadrar")}">⤢</button>
        <button id="ct-fechar" title="${IDIOMA.t("Fechar")}">✕</button>
      </div>
      <div id="ct-area"><canvas id="ct-tela"></canvas></div>
      <div id="ct-rodape"></div>`;
    document.body.appendChild(j);

    el("ct-vista").addEventListener("change", (e) => { st.vista = e.target.value; calcularVista(true); desenhar(); });
    el("ct-cor").addEventListener("change", (e) => { st.cor = e.target.value; desenhar(); });
    el("ct-modo").addEventListener("change", (e) => { st.modo = e.target.value; desenhar(); });
    el("ct-recuar").addEventListener("click", () => deslocar(-1));
    el("ct-avancar").addEventListener("click", () => deslocar(1));
    el("ct-inverter").addEventListener("click", inverter);
    el("ct-enquadrar").addEventListener("click", () => { if (st.dados) { enquadrarVista(); desenhar(); } });
    el("ct-fechar").addEventListener("click", fecharJanela);
    arrastarJanela(j, el("ct-cabecalho"));
    interacao(el("ct-tela"));
    new ResizeObserver(() => st.dados && redimensionar()).observe(el("ct-area"));
  }

  function abrirJanela() {
    el("ct-janela").hidden = false;
    el("ct-titulo").textContent = st.tipo === "caixa" ? IDIOMA.t("Caixa de corte") : IDIOMA.t("Perfil");
    st.jaEnquadrado = false;
    redimensionar();
  }

  function fecharJanela() {
    el("ct-janela").hidden = true;
    if (st.medida) viewer.scene.removeMeasurement(st.medida);
    st.medida = null;
    st.dados = null;
    st.a = st.b = null;
    pedidoAtual++;
  }

  function redimensionar() {
    const tela = el("ct-tela");
    const area = el("ct-area");
    const dpr = window.devicePixelRatio || 1;
    const larg = Math.max(1, Math.round(area.clientWidth * dpr));
    const alt = Math.max(1, Math.round(area.clientHeight * dpr));
    if (tela.width !== larg || tela.height !== alt) {
      const fator = tela.width ? larg / tela.width : 1;
      tela.width = larg;
      tela.height = alt;
      st.escala *= fator;
    }
    desenhar();
  }

  function arrastarJanela(janela, pega) {
    let ini = null;
    pega.addEventListener("mousedown", (e) => {
      if (e.target.closest("select, button")) return;
      const r = janela.getBoundingClientRect();
      ini = { x: e.clientX, y: e.clientY, l: r.left, t: r.top };
      e.preventDefault();
    });
    window.addEventListener("mousemove", (e) => {
      if (!ini) return;
      janela.style.left = Math.max(0, ini.l + e.clientX - ini.x) + "px";
      janela.style.top = Math.max(0, ini.t + e.clientY - ini.y) + "px";
      janela.style.bottom = "auto";
    });
    window.addEventListener("mouseup", () => (ini = null));
  }

  // ---------- Desenho ----------
  function paraTela(u, v) {
    const t = el("ct-tela");
    return [(u - st.cx) * st.escala + t.width / 2, t.height / 2 - (v - st.cy) * st.escala];
  }

  function paraMundo(px, py) {
    const t = el("ct-tela");
    return [(px - t.width / 2) / st.escala + st.cx, (t.height / 2 - py) / st.escala + st.cy];
  }

  // Os pontos são desenhados numa imagem guardada; mover o rato só redesenha as sobreposições.
  let base = null;
  function invalidar() {
    base = null;
  }

  function desenhar() {
    const tela = el("ct-tela");
    if (!tela || el("ct-janela").hidden) return;
    const ctx = tela.getContext("2d");
    const W = tela.width, H = tela.height;
    const dpr = window.devicePixelRatio || 1;
    if (!base || base.width !== W || base.height !== H || base.chave !== chaveVista()) {
      base = desenharPontos(ctx, W, H, dpr);
    }
    ctx.putImageData(base.img, 0, 0);
    desenharGrelha(ctx, W, H, dpr);
    desenharPontosPicker(ctx, dpr);
    desenharPontas(ctx, W, H, dpr);
    if (!st.pega && !st.arrastoPonta) desenharCursor(ctx, dpr);
  }

  // ---------- Pontas do eixo (início A e fim B), arrastáveis ----------
  // Planta: movem-se livremente. Corte: deslizam ao longo do eixo (encurtar ou prolongar).
  function posPontas() {
    const { L } = eixo();
    return { a: [0, 0], b: [L, 0] };
  }
  function desenharPontas(ctx, W, H, dpr) {
    if (!st.a || !st.dados || st.tipo === "caixa") return;
    const pp = posPontas(), ap = st.arrastoPonta;
    if (ap) pp[ap.qual] = [ap.u, st.vista === "planta" ? ap.v : 0];
    ctx.save();
    ctx.lineWidth = 1.5 * dpr;
    if (st.vista === "planta") {
      const [xa, ya] = paraTela(...pp.a), [xb, yb] = paraTela(...pp.b);
      ctx.strokeStyle = "rgba(79,195,247,.85)"; ctx.setLineDash([6 * dpr, 4 * dpr]);
      ctx.beginPath(); ctx.moveTo(xa, ya); ctx.lineTo(xb, yb); ctx.stroke(); ctx.setLineDash([]);
      for (const q of ["a", "b"]) {
        const [x, y] = paraTela(...pp[q]), ativo = st.pega === q || (ap && ap.qual === q);
        ctx.fillStyle = ativo ? "#f2c200" : "#4fc3f7"; ctx.strokeStyle = "#12161a";
        ctx.beginPath(); ctx.arc(x, y, (ativo ? 8 : 6.5) * dpr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#12161a"; ctx.font = `bold ${10 * dpr}px Segoe UI, Arial, sans-serif`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(q.toUpperCase(), x, y + 0.5 * dpr);
      }
    } else {
      for (const q of ["a", "b"]) {
        const [x] = paraTela(pp[q][0], 0), ativo = st.pega === q || (ap && ap.qual === q);
        ctx.strokeStyle = ativo ? "#f2c200" : "rgba(79,195,247,.7)"; ctx.setLineDash(ativo ? [] : [5 * dpr, 4 * dpr]);
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = ativo ? "#f2c200" : "#4fc3f7";
        const w = 18 * dpr, h = 18 * dpr, y = H - h - 6 * dpr;
        ctx.fillRect(x - w / 2, y, w, h);
        ctx.fillStyle = "#12161a"; ctx.font = `bold ${11 * dpr}px Segoe UI, Arial, sans-serif`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(q.toUpperCase(), x, y + h / 2 + 0.5 * dpr);
      }
    }
    if (ap) {
      const { L } = eixo(), outra = ap.qual === "a" ? pp.b : pp.a;
      const novoL = st.vista === "planta" ? Math.hypot(pp.b[0] - pp.a[0], pp.b[1] - pp.a[1]) : Math.abs(pp.b[0] - pp.a[0]);
      ctx.fillStyle = "#f2c200"; ctx.font = `${12 * dpr}px Segoe UI, Arial, sans-serif`; ctx.textAlign = "left"; ctx.textBaseline = "top";
      ctx.fillText(IDIOMA.t("Comprimento {novoL} m (era {L} m)", { novoL: fmt(novoL, 2), L: fmt(L, 2) }), 10 * dpr, 8 * dpr);
      void outra;
    }
    ctx.restore();
  }
  function pontaPerto(mx, my) {
    if (!st.a || !st.dados || st.tipo === "caixa") return null;
    const dpr = window.devicePixelRatio || 1, pp = posPontas(), t = el("ct-tela");
    for (const q of ["a", "b"]) {
      if (st.vista === "planta") {
        const [x, y] = paraTela(...pp[q]);
        if (Math.hypot(x - mx, y - my) <= 11 * dpr) return q;
      } else {
        const [x] = paraTela(pp[q][0], 0);
        const naPega = Math.abs(x - mx) <= 11 * dpr && my >= t.height - 30 * dpr;
        const naLinha = Math.abs(x - mx) <= 4 * dpr;
        if (naPega || naLinha) return q;
      }
    }
    return null;
  }
  function largarPonta() {
    const ap = st.arrastoPonta; st.arrastoPonta = null;
    if (!ap) return;
    const { u, n } = eixo(), A = st.a;
    const v = st.vista === "planta" ? ap.v : 0;
    const novo = { x: A.x + u.x * ap.u + n.x * v, y: A.y + u.y * ap.u + n.y * v, z: st[ap.qual].z };
    const outro = ap.qual === "a" ? st.b : st.a;
    if (Math.hypot(novo.x - outro.x, novo.y - outro.y) < 0.3) { rodape(IDIOMA.t("O perfil tem de ter pelo menos 30 cm.")); desenhar(); return; }
    const deslocA = ap.qual === "a" ? ap.u : 0;
    st[ap.qual] = novo;
    desenharEixo3D();
    if (st.vista === "corte") {
      // mesma direção: mantém a vista no sítio (a origem das estações passou a ser o novo A)
      st.cx -= deslocA;
      carregar(false);
    } else {
      carregar(true);   // na planta a direção pode ter mudado: enquadra de novo
    }
  }

  function chaveVista() {
    return [st.escala, st.cx, st.cy, st.cor, st.vista, st.dados ? st.dados.n : 0, st.dados ? st.dados.versao : 0].join("|");
  }

  function desenharPontos(ctx, W, H, dpr) {
    const img = ctx.createImageData(W, H);
    const px = img.data;
    for (let i = 0; i < px.length; i += 4) {
      px[i] = 18; px[i + 1] = 22; px[i + 2] = 26; px[i + 3] = 255;
    }
    const D = st.dados;
    const tam = Math.max(2, Math.round(2 * dpr));
    const esc = st.escala, mx = W / 2 - st.cx * esc, my = H / 2 + st.cy * esc;
    if (D && D.u) {
      for (const i of D.ordem) {
        const x = D.u[i] * esc + mx, y = my - D.v[i] * esc;
        if (x < 0 || y < 0 || x >= W - tam || y >= H - tam) continue;
        let c;
        if (st.cor === "classe") c = COR_CLASSE[D.classe[i]] || COR_OUTRA;
        else c = [D.rgb[3 * i], D.rgb[3 * i + 1], D.rgb[3 * i + 2]];
        const x0 = x | 0, y0 = y | 0;
        for (let dy = 0; dy < tam; dy++) {
          let k = ((y0 + dy) * W + x0) * 4;
          for (let dx = 0; dx < tam; dx++, k += 4) {
            px[k] = c[0]; px[k + 1] = c[1]; px[k + 2] = c[2];
          }
        }
      }
    }
    return { img, width: W, height: H, chave: chaveVista() };
  }

  function passoBonito(alvo) {
    const p = Math.pow(10, Math.floor(Math.log10(alvo)));
    for (const m of [1, 2, 5, 10]) if (m * p >= alvo) return m * p;
    return 10 * p;
  }

  function desenharGrelha(ctx, W, H, dpr) {
    if (!st.dados) return;
    const passo = passoBonito(70 * dpr / st.escala);
    ctx.save();
    ctx.font = `${11 * dpr}px Segoe UI, Arial, sans-serif`;
    ctx.fillStyle = "rgba(230,232,234,0.75)";
    ctx.strokeStyle = "rgba(255,255,255,0.07)";
    ctx.lineWidth = 1;
    const [u0, v1] = paraMundo(0, 0);
    const [u1, v0] = paraMundo(W, H);
    const casas = passo < 1 ? (passo < 0.1 ? 2 : 1) : 0;
    for (let v = Math.ceil(v0 / passo) * passo; v <= v1; v += passo) {
      const [, y] = paraTela(0, v);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      const rot = st.vista === "corte" ? (v + st.dados.zBase).toFixed(casas) : v.toFixed(casas);
      ctx.fillText(rot.replace(".", ","), 4 * dpr, y - 3 * dpr);
    }
    for (let u = Math.ceil(u0 / passo) * passo; u <= u1; u += passo) {
      const [x] = paraTela(u, 0);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      ctx.fillText(u.toFixed(casas).replace(".", ","), x + 3 * dpr, H - 4 * dpr);
    }
    ctx.restore();
  }

  // Pontos já pickados que caem dentro da fatia
  function desenharPontosPicker(ctx, dpr) {
    if (!st.a || !st.dados) return;
    const { u, n, L } = eixo();
    const oz = st.dados.origem[2];
    ctx.save();
    ctx.strokeStyle = "#f2c200";
    ctx.fillStyle = "#f2c200";
    ctx.lineWidth = 1.5 * dpr;
    ctx.font = `${11 * dpr}px Segoe UI, Arial, sans-serif`;
    for (const p of window.picker.pontos()) {
      const dx = p.x - st.a.x, dy = p.y - st.a.y;
      const s = dx * u.x + dy * u.y, o = dx * n.x + dy * n.y;
      if (s < -0.5 || s > L + 0.5 || Math.abs(o) > st.largura / 2 + 0.05) continue;
      const [x, y] = paraTela(s, st.vista === "corte" ? p.z - oz : o);
      const r = 5 * dpr;
      ctx.beginPath();
      ctx.moveTo(x - r, y); ctx.lineTo(x + r, y);
      ctx.moveTo(x, y - r); ctx.lineTo(x, y + r);
      ctx.stroke();
      ctx.fillText(`${p.num} ${p.desc}`, x + 6 * dpr, y - 6 * dpr);
    }
    ctx.restore();
  }

  function desenharCursor(ctx, dpr) {
    if (!st.rato || !st.dados) return;
    ctx.save();
    ctx.strokeStyle = "rgba(242,194,0,0.6)";
    ctx.lineWidth = 1 * dpr;
    ctx.beginPath();
    ctx.arc(st.rato.x, st.rato.y, RAIO * dpr, 0, Math.PI * 2);
    ctx.stroke();
    const i = st.candidato;
    if (i >= 0) {
      const [x, y] = paraTela(st.dados.u[i], st.dados.v[i]);
      ctx.strokeStyle = "#f2c200";
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.arc(x, y, 5 * dpr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ---------- Escolha do ponto ----------
  function procurarCandidato(mx, my) {
    const D = st.dados;
    if (!D || !D.u) return -1;
    const dpr = window.devicePixelRatio || 1;
    const R = RAIO * dpr, R2 = R * R;
    const zs = [];
    let melhor = -1, melhorD = Infinity, baixo = -1, alto = -1;
    const t = el("ct-tela");
    const esc = st.escala, ox = t.width / 2 - st.cx * esc, oy = t.height / 2 + st.cy * esc;
    for (let i = 0; i < D.n; i++) {
      const x = D.u[i] * esc + ox, y = oy - D.v[i] * esc;
      const d2 = (x - mx) * (x - mx) + (y - my) * (y - my);
      if (d2 > R2) continue;
      const z = D.xyz[3 * i + 2];
      if (d2 < melhorD) { melhorD = d2; melhor = i; }
      if (baixo < 0 || z < D.xyz[3 * baixo + 2]) baixo = i;
      if (alto < 0 || z > D.xyz[3 * alto + 2]) alto = i;
      zs.push(i);
    }
    if (melhor < 0) return -1;
    if (st.modo === "baixo") return baixo;
    if (st.modo === "alto") return alto;
    if (st.modo === "mediana") {
      zs.sort((i, j) => D.xyz[3 * i + 2] - D.xyz[3 * j + 2]);
      return zs[zs.length >> 1];
    }
    return melhor;
  }

  function interacao(tela) {
    let arrasto = null;
    const pos = (e) => {
      const r = tela.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      return { x: (e.clientX - r.left) * dpr, y: (e.clientY - r.top) * dpr };
    };
    tela.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      const p = pos(e);
      const q = pontaPerto(p.x, p.y);
      if (q) {
        const [u, v] = paraMundo(p.x, p.y);
        st.arrastoPonta = { qual: q, u: st.vista === "planta" ? u : u, v };
        e.preventDefault(); desenhar(); return;
      }
      arrasto = { x: p.x, y: p.y, cx: st.cx, cy: st.cy, moveu: false };
    });
    window.addEventListener("mousemove", (e) => {
      if (el("ct-janela").hidden) return;
      const p = pos(e);
      if (st.arrastoPonta) {
        const [u, v] = paraMundo(p.x, p.y);
        st.arrastoPonta.u = u; st.arrastoPonta.v = v;
        desenhar(); return;
      }
      if (arrasto) {
        const dx = p.x - arrasto.x, dy = p.y - arrasto.y;
        if (Math.hypot(dx, dy) > 4) arrasto.moveu = true;
        if (arrasto.moveu) {
          st.cx = arrasto.cx - dx / st.escala;
          st.cy = arrasto.cy + dy / st.escala;
          st.candidato = -1;
          desenhar();
        }
        return;
      }
      if (e.target !== tela) return;
      st.rato = p;
      st.pega = pontaPerto(p.x, p.y);
      tela.style.cursor = st.pega ? (st.vista === "planta" ? "move" : "ew-resize") : "crosshair";
      if (st.pega) {
        st.candidato = -1; desenhar();
        rodape(st.vista === "planta"
          ? (st.pega === "a" ? IDIOMA.t("Arraste a ponta {p} para mudar o início do perfil.", { p: st.pega.toUpperCase() }) : IDIOMA.t("Arraste a ponta {p} para mudar o fim do perfil.", { p: st.pega.toUpperCase() }))
          : IDIOMA.t("Arraste a ponta {p} para encurtar ou prolongar o perfil.", { p: st.pega.toUpperCase() }));
        return;
      }
      st.candidato = procurarCandidato(p.x, p.y);
      desenhar();
      mostrarCandidato();
    });
    window.addEventListener("mouseup", (e) => {
      if (st.arrastoPonta) { largarPonta(); return; }
      if (!arrasto) return;
      const foiClique = !arrasto.moveu && e.target === tela;
      arrasto = null;
      if (foiClique) pickar();
    });
    tela.addEventListener("mouseleave", () => {
      st.rato = null;
      st.pega = null;
      st.candidato = -1;
      desenhar();
      if (st.dados) rodape(resumo());
    });
    tela.addEventListener("wheel", (e) => {
      e.preventDefault();
      const p = pos(e);
      const [u, v] = paraMundo(p.x, p.y);
      st.escala *= e.deltaY < 0 ? 1.2 : 1 / 1.2;
      const [u2, v2] = paraMundo(p.x, p.y);
      st.cx += u - u2;
      st.cy += v - v2;
      st.candidato = procurarCandidato(p.x, p.y);
      desenhar();
    }, { passive: false });
  }

  function mostrarCandidato() {
    const D = st.dados;
    const i = st.candidato;
    if (!D) return;
    if (i < 0) {
      rodape(resumo());
      return;
    }
    const [ox, oy, oz] = D.origem;
    const x = ox + D.xyz[3 * i], y = oy + D.xyz[3 * i + 1], z = oz + D.xyz[3 * i + 2];
    const desc = window.picker.descricao() || IDIOMA.t("(sem descrição)");
    const nuvem = D.nuvens.length > 1 ? `, ${D.nuvens[D.camada[i]].replace(/\.copc\.laz$/i, "")}` : "";
    rodape(IDIOMA.t("Clique cria \"{desc}\":", { desc }) + ` E ${fmt(x)}  N ${fmt(y)}  Z ${fmt(z)}${nuvem}`);
  }

  function pickar() {
    const D = st.dados;
    const i = st.candidato;
    if (!D || i < 0) return;
    const [ox, oy, oz] = D.origem;
    const ok = window.picker.adicionar({
      x: ox + D.xyz[3 * i],
      y: oy + D.xyz[3 * i + 1],
      z: oz + D.xyz[3 * i + 2],
      origem: D.nuvens[D.camada[i]],
    });
    if (!ok) rodape(IDIOMA.t("Escolha um código ou escreva uma descrição no painel antes de pickar."));
  }

  // ---------- Utilidades ----------
  function resumo() {
    const D = st.dados;
    if (!D) return "";
    const n = D.total.toLocaleString(IDIOMA.locale);
    const amostra = D.n < D.total ? " " + IDIOMA.t("(a mostrar uma amostra de {n})", { n: D.n.toLocaleString(IDIOMA.locale) }) : "";
    const { L } = eixo();
    return IDIOMA.t("{n} pontos", { n }) + amostra + ". " + IDIOMA.t("Fatia de {l} × {w} m. Roda: zoom; arrastar: mover; pontas A e B: arrastar para ajustar o perfil.", { l: fmt(L, 1), w: fmt(st.largura, 2) });
  }

  function camadasVisiveis() {
    return viewer.scene.pointclouds.filter((pc) => pc.visible && !pc.ignorarPick);
  }

  function rodape(texto) {
    el("ct-rodape").textContent = texto;
  }

  function fmt(x, casas = 3) {
    return Number(x).toFixed(casas).replace(".", ",");
  }

  function limitar(v, min, max, padrao) {
    return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : padrao;
  }

  function estilo(css) {
    const s = document.createElement("style");
    s.textContent = css;
    document.head.appendChild(s);
  }

  function el(id) {
    return document.getElementById(id);
  }
})();
