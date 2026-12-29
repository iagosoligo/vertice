// horizontal.js — Corte horizontal para pickar (v0.2)
// v0.3: a cota "do chão" do ponto pickado calcula-se no servidor com os pontos reais à volta do clique
//       (plano do solo por patamares, pé da parede, degraus pela regra de cota do código); a grelha da
//       zona fica só para o corte e para a pré-visualização ao passar o rato.
// v0.2: detalhe automático (a zona lê-se leve, com cerca de um ponto por pixel; ao aproximar pede-se
// só a área visível com mais detalhe) e um pedido de cada vez (os seguintes esperam e só vai o último).
// Uma janela com a nuvem vista de cima, só entre duas alturas: as paredes aparecem como linhas
// e as esquinas ficam nítidas. O corte pode ser a cota fixa ou acompanhar o terreno.
// O pick pode encaixar numa parede ou numa esquina e levar a cota do chão.
// Fica em C:\nuvem\app\ e é incluído no visualizador.html depois do afinamento.js.

(function () {
  "use strict";

  const st = {
    centro: null, lado: 30, modo: "terreno", de: 1.0, ate: 1.5,
    dados: null, terreno: null, zona: null, nuvens: [],
    cam: { cx: 0, cy: 0, esc: 10 },
    modoCor: "altura", encaixe: "esquina", cotaDe: "chao", raio: 1.0,
    candidato: null, ferr: "pick", perfilA: null, pedido: 0, rato: null,
    res: null,      // resolução (m) da zona carregada
    planta: null,   // { nome, linhas } da última planta gerada
    fino: null,     // { dados, caixa: [x0, y0, x1, y1] reais, res } — detalhe da área visível
  };
  const fila = { base: null, basePendente: null, fino: false, finoPendente: false, temporizador: 0 };
  let escolher = null;

  function esperar() {
    if (window.viewer && window.Potree && window.picker && document.getElementById("pj-bloco")) iniciar();
    else setTimeout(esperar, 250);
  }
  esperar();
  window.CORTE_HORIZONTAL = { abrir, planta: () => st.planta };   // também para os testes

  function iniciar() {
    criarBloco();
    criarJanela();
    window.addEventListener("picker:mudou", () => desenhar());
  }

  // ================================================================ bloco no painel
  function criarBloco() {
    estilo(`
      #hz-bloco { border-bottom: 1px solid #3a434b; padding: 8px 0 10px; margin-bottom: 4px; }
      #hz-bloco .hz-titulo { color: #aab2ba; margin: 0 0 6px; }
      #hz-bloco button { padding: 6px 8px; border-radius: 4px; border: 1px solid #3a434b;
        background: #2a3138; color: #e6e8ea; cursor: pointer; font: inherit; width: 100%; }
      #hz-bloco button.hz-ativo { background: #f2c200; border-color: #f2c200; color: #1c2126; font-weight: 600; }
      #hz-bloco .hz-linha { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 6px; }
      #hz-bloco label { color: #aab2ba; font-size: 12px; margin: 0; }
      #hz-bloco select { width: 100%; margin-top: 2px; }
      #hz-ajuda { color: #8b949c; font-size: 12px; margin: 6px 0 0; }
    `);
    const b = document.createElement("div");
    b.id = "hz-bloco";
    b.innerHTML = `
      <p class="hz-titulo">${IDIOMA.t("Corte horizontal")}</p>
      <div class="hz-linha">
        <label>${IDIOMA.t("Zona")}<select id="hz-lado"><option value="10">10 × 10 m</option><option value="20">20 × 20 m</option>
          <option value="30" selected>30 × 30 m</option><option value="50">50 × 50 m</option><option value="80">80 × 80 m</option></select></label>
        <label>${IDIOMA.t("Corte")}<select id="hz-modo-bloco"><option value="terreno" selected>${IDIOMA.t("Acima do terreno")}</option><option value="cota">${IDIOMA.t("Cota fixa")}</option></select></label>
      </div>
      <button id="hz-escolher">${IDIOMA.t("Escolher zona")}</button>
      <p id="hz-ajuda">${IDIOMA.t("Vê a nuvem de cima só entre duas alturas: as paredes ficam linhas e as esquinas nítidas, para pickar com a cota do chão.")}</p>`;
    const antes = document.getElementById("af-bloco") || document.getElementById("ct-bloco") || document.getElementById("pj-bloco");
    antes.after(b);
    el("hz-escolher").addEventListener("click", () => (escolher ? pararEscolha() : comecarEscolha()));
  }

  function comecarEscolha() {
    escolher = { inicio: null };
    window.pickerPausado = true;
    el("hz-escolher").classList.add("hz-ativo");
    el("hz-ajuda").textContent = IDIOMA.t("Clique no 3D, no centro da zona (por exemplo, junto ao edifício). Esc cancela.");
    const tela = viewer.renderer.domElement;
    tela.addEventListener("mousedown", premir3D);
    tela.addEventListener("mouseup", clicar3D);
    document.addEventListener("keydown", esc3D, true);
  }
  function pararEscolha() {
    const tela = viewer.renderer.domElement;
    tela.removeEventListener("mousedown", premir3D);
    tela.removeEventListener("mouseup", clicar3D);
    document.removeEventListener("keydown", esc3D, true);
    escolher = null;
    window.pickerPausado = false;
    el("hz-escolher").classList.remove("hz-ativo");
    el("hz-ajuda").textContent = IDIOMA.t("Vê a nuvem de cima só entre duas alturas: as paredes ficam linhas e as esquinas nítidas, para pickar com a cota do chão.");
  }
  function esc3D(e) { if (e.key === "Escape") { e.preventDefault(); pararEscolha(); } }
  function premir3D(e) { if (e.button === 0 && escolher) escolher.inicio = { x: e.clientX, y: e.clientY }; }
  function clicar3D(e) {
    if (e.button !== 0 || !escolher || !escolher.inicio) return;
    const moveu = Math.hypot(e.clientX - escolher.inicio.x, e.clientY - escolher.inicio.y);
    escolher.inicio = null;
    if (moveu > 4) return;
    const p = pontoNo3D(e);
    if (!p) return;
    pararEscolha();
    abrir(p);
  }
  function camadas() { return viewer.scene.pointclouds.filter((pc) => pc.visible && !pc.ignorarPick); }
  function pontoNo3D(e) {
    const tela = viewer.renderer.domElement, r = tela.getBoundingClientRect(), cam = viewer.scene.getActiveCamera();
    try {
      const hit = Potree.Utils.getMousePointCloudIntersection({ x: e.clientX - r.left, y: e.clientY - r.top }, cam, viewer, camadas(), { pickClipped: true });
      if (hit) return { x: hit.location.x, y: hit.location.y, z: hit.location.z };
    } catch (err) {}
    const V = cam.position.constructor;   // câmara ortográfica: plano à cota média da nuvem
    const nx = ((e.clientX - r.left) / r.width) * 2 - 1, ny = -((e.clientY - r.top) / r.height) * 2 + 1;
    const p0 = new V(nx, ny, -1).unproject(cam), p1 = new V(nx, ny, 1).unproject(cam);
    let zm = 0;
    try { const pc = camadas()[0], bb = pc.boundingBox.clone().applyMatrix4(pc.matrixWorld); zm = (bb.min.z + bb.max.z) / 2; } catch (err) {}
    const dz = p1.z - p0.z;
    if (Math.abs(dz) < 1e-9) return null;
    const t = (zm - p0.z) / dz;
    return { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t, z: zm };
  }

  // ================================================================ janela
  function criarJanela() {
    estilo(`
      #hz-janela { position: fixed; left: 6vw; top: 7vh; width: 80vw; height: 80vh; z-index: 10003;
        display: flex; flex-direction: column; background: #12161a; border: 1px solid #3a434b; border-radius: 6px;
        color: #e6e8ea; font: 13px/1.4 "Segoe UI", Roboto, Arial, sans-serif; box-shadow: 0 8px 32px rgba(0,0,0,.5);
        resize: both; overflow: hidden; min-width: 560px; min-height: 380px; }
      #hz-janela[hidden] { display: none; }
      #hz-cab { display: flex; align-items: center; gap: 10px; padding: 7px 10px; background: #1c2126; border-bottom: 1px solid #3a434b; cursor: move; user-select: none; }
      #hz-cab .hz-estado { color: #9aa3ab; margin-right: auto; }
      #hz-cab button { font: inherit; font-size: 12px; color: #e6e8ea; background: #2a3138; border: 1px solid #3a434b; border-radius: 4px; padding: 3px 8px; cursor: pointer; }
      #hz-corpo { flex: 1; display: grid; grid-template-columns: 1fr 260px; min-height: 0; }
      #hz-area { position: relative; min-width: 0; min-height: 0; }
      #hz-area canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; cursor: crosshair; }
      #hz-ferr { position: absolute; right: 8px; top: 6px; display: flex; gap: 3px; background: rgba(28,33,38,.94); border: 1px solid #3a434b; border-radius: 5px; padding: 3px; }
      #hz-ferr button { font: inherit; font-size: 12px; color: #e6e8ea; background: transparent; border: 1px solid transparent; border-radius: 4px; padding: 3px 8px; cursor: pointer; }
      #hz-ferr button[aria-pressed=true] { background: #f2c200; color: #1c2126; font-weight: 600; }
      #hz-lado-dir { border-left: 1px solid #3a434b; overflow-y: auto; padding: 10px 12px; background: #1c2126; }
      #hz-lado-dir h3 { font-size: 13px; margin: 14px 0 6px; font-weight: 600; }
      #hz-lado-dir h3:first-child { margin-top: 0; }
      #hz-lado-dir label { display: block; color: #9aa3ab; font-size: 12px; margin: 6px 0 2px; }
      #hz-lado-dir input[type=number], #hz-lado-dir input[type=text], #hz-lado-dir select { width: 100%; box-sizing: border-box; background: #12161a; color: #e6e8ea; border: 1px solid #3a434b; border-radius: 4px; padding: 4px 6px; font: inherit; }
      #hz-lado-dir .hz-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      #hz-lado-dir .hz-nota { color: #8b949c; font-size: 12px; margin: 4px 0 0; }
      #hz-lado-dir button { font: inherit; color: #e6e8ea; background: #2a3138; border: 1px solid #3a434b; border-radius: 4px; padding: 5px 8px; cursor: pointer; }
      #hz-lado-dir .hz-botoes { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 6px; }
      #hz-codigo { color: #f2c200; font-weight: 600; }
      #hz-rodape { padding: 4px 10px; color: #9aa3ab; font-size: 12px; border-top: 1px solid #3a434b; background: #1c2126; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    `);
    const j = document.createElement("div");
    j.id = "hz-janela";
    j.hidden = true;
    j.innerHTML = `
      <div id="hz-cab"><strong>${IDIOMA.t("Corte horizontal")}</strong><span class="hz-estado" id="hz-estado"></span>
        <button id="hz-outra" title="${IDIOMA.t("Escolher outra zona no 3D")}">${IDIOMA.t("Outra zona")}</button><button id="hz-fechar">✕</button></div>
      <div id="hz-corpo">
        <div id="hz-area"><canvas id="hz-tela"></canvas>
          <div id="hz-ferr">
            <button data-ferr="pick" aria-pressed="true" title="${IDIOMA.t("Clique para pickar (P)")}">${IDIOMA.t("Pickar")}</button>
            <button data-ferr="perfil" aria-pressed="false" title="${IDIOMA.t("Dois cliques abrem o perfil vertical entre eles (V)")}">${IDIOMA.t("Perfil aqui")}</button>
            <button data-ferr="mover" aria-pressed="false" title="${IDIOMA.t("Arrastar move a vista (N)")}">${IDIOMA.t("Navegar")}</button>
          </div></div>
        <div id="hz-lado-dir">
          <h3>${IDIOMA.t("Corte")}</h3>
          <label for="hz-modo">${IDIOMA.t("Altura")}</label>
          <select id="hz-modo"><option value="terreno">${IDIOMA.t("Acima do terreno (segue o declive)")}</option><option value="cota">${IDIOMA.t("Cota fixa (plano)")}</option></select>
          <div class="hz-2">
            <div><label for="hz-de" id="hz-rot-de">${IDIOMA.t("De (m)")}</label><input id="hz-de" type="number" step="0.05"></div>
            <div><label for="hz-ate" id="hz-rot-ate">${IDIOMA.t("Até (m)")}</label><input id="hz-ate" type="number" step="0.05"></div>
          </div>
          <div class="hz-botoes"><button id="hz-baixar" title="${IDIOMA.t("Desce o corte 10 cm")}">${IDIOMA.t("▼ 10 cm")}</button><button id="hz-subir" title="${IDIOMA.t("Sobe o corte 10 cm")}">${IDIOMA.t("▲ 10 cm")}</button></div>
          <label for="hz-detalhe">${IDIOMA.t("Detalhe")}</label>
          <select id="hz-detalhe"><option value="auto" selected>${IDIOMA.t("Automático (mais detalhe ao aproximar)")}</option><option value="rapido">${IDIOMA.t("Rápido (3 cm na zona toda)")}</option><option value="normal">${IDIOMA.t("Normal (1 cm na zona toda, lento)")}</option><option value="maximo">${IDIOMA.t("Máximo (todos os pontos, muito lento)")}</option></select>
          <p class="hz-nota">${IDIOMA.t("A primeira leitura de uma zona demora mais; subir e descer o corte é depois quase imediato.")}</p>
          <label for="hz-cor">${IDIOMA.t("Cor")}</label>
          <select id="hz-cor"><option value="altura">${IDIOMA.t("Altura dentro do corte")}</option><option value="rgb">${IDIOMA.t("Cor real")}</option><option value="classe">${IDIOMA.t("Classificação")}</option></select>

          <h3>${IDIOMA.t("Pick")}</h3>
          <p class="hz-nota" style="margin-top:0">${IDIOMA.t("Código:")} <span id="hz-codigo">—</span> ${IDIOMA.t("(muda-se no painel dos pontos)")}</p>
          <label for="hz-encaixe">${IDIOMA.t("Encaixar")}</label>
          <select id="hz-encaixe"><option value="esquina">${IDIOMA.t("Na esquina (duas paredes)")}</option><option value="parede">${IDIOMA.t("Na parede mais próxima")}</option><option value="livre">${IDIOMA.t("Não encaixar")}</option></select>
          <label for="hz-raio">${IDIOMA.t("Raio de procura (m)")}</label><input id="hz-raio" type="number" min="0.2" max="5" step="0.1" value="1.0">
          <label for="hz-cotade">${IDIOMA.t("Cota do ponto")}</label>
          <select id="hz-cotade"><option value="chao">${IDIOMA.t("Do chão (terreno nesse sítio)")}</option><option value="ponto">${IDIOMA.t("Do ponto da nuvem")}</option><option value="fixa">${IDIOMA.t("Uma cota que escrevo")}</option></select>
          <div id="hz-linha-fixa" hidden><label for="hz-zfixa">${IDIOMA.t("Cota (m)")}</label><input id="hz-zfixa" type="number" step="0.01"></div>
          <p class="hz-nota" id="hz-nota-chao"></p>

          <h3>${IDIOMA.t("Planta para o CAD")}</h3>
          <p class="hz-nota" style="margin-top:0">${IDIOMA.t("Guarda este corte como imagem à escala e DXF, para desenhar por cima.")}</p>
          <label for="hz-pl-area">${IDIOMA.t("Área")}</label>
          <select id="hz-pl-area"><option value="zona">${IDIOMA.t("A zona toda")}</option><option value="vista">${IDIOMA.t("Só o que se vê na janela")}</option></select>
          <div class="hz-2">
            <div><label for="hz-pl-pixel">${IDIOMA.t("Píxel")}</label>
              <select id="hz-pl-pixel"><option value="0.005">5 mm</option><option value="0.01" selected>1 cm</option><option value="0.02">2 cm</option><option value="0.05">5 cm</option></select></div>
            <div><label for="hz-pl-cor">${IDIOMA.t("Cor")}</label>
              <select id="hz-pl-cor"><option value="pb">${IDIOMA.t("Preto sobre branco")}</option><option value="rgb">${IDIOMA.t("Cor real")}</option><option value="altura">${IDIOMA.t("Altura dentro do corte")}</option></select></div>
          </div>
          <label><input type="checkbox" id="hz-pl-paredes" checked> ${IDIOMA.t("Desenhar as paredes")}</label>
          <div id="hz-pl-linha-min"><label for="hz-pl-min">${IDIOMA.t("Parede mais curta (m)")}</label><input id="hz-pl-min" type="number" min="0.1" max="5" step="0.1" value="0.4"></div>
          <label for="hz-pl-nome">${IDIOMA.t("Nome (opcional)")}</label><input id="hz-pl-nome" type="text" maxlength="60" placeholder="${IDIOMA.t("ex.: Piso 0")}">
          <div class="hz-botoes"><button id="hz-pl-gerar">${IDIOMA.t("Gerar")}</button><button id="hz-pl-pasta" disabled>${IDIOMA.t("Abrir a pasta")}</button></div>
          <p class="hz-nota" id="hz-pl-nota" role="status"></p>
        </div>
      </div>
      <div id="hz-rodape"></div>`;
    document.body.appendChild(j);

    el("hz-fechar").addEventListener("click", () => { j.hidden = true; st.pedido++; });
    el("hz-outra").addEventListener("click", comecarEscolha);
    el("hz-modo").addEventListener("change", () => mudarModo(el("hz-modo").value));
    ["hz-de", "hz-ate"].forEach((id) => el(id).addEventListener("change", () => carregar(false)));
    el("hz-baixar").addEventListener("click", () => deslocar(-0.1));
    el("hz-subir").addEventListener("click", () => deslocar(0.1));
    el("hz-detalhe").addEventListener("change", () => { st.fino = null; carregar(false); });
    el("hz-cor").addEventListener("change", () => { st.modoCor = el("hz-cor").value; base = null; desenhar(); });
    el("hz-encaixe").addEventListener("change", () => { st.encaixe = el("hz-encaixe").value; });
    el("hz-raio").addEventListener("change", () => { st.raio = Math.min(Math.max(Number(el("hz-raio").value) || 1, 0.2), 5); });
    el("hz-cotade").addEventListener("change", () => { st.cotaDe = el("hz-cotade").value; el("hz-linha-fixa").hidden = st.cotaDe !== "fixa"; });
    document.querySelectorAll("#hz-ferr button").forEach((b) => b.addEventListener("click", () => ferramenta(b.dataset.ferr)));
    el("hz-pl-paredes").addEventListener("change", () => { el("hz-pl-linha-min").hidden = !el("hz-pl-paredes").checked; });
    el("hz-pl-gerar").addEventListener("click", gerarPlanta);
    el("hz-pl-pasta").addEventListener("click", () => st.planta && pedirPlanta("pasta", { nome: st.planta.nome }).catch((e) => notaPlanta(e.message)));
    arrastarJanela(j, el("hz-cab"));
    interacao(el("hz-tela"));
    new ResizeObserver(() => { base = null; desenhar(); agendarDetalhe(); }).observe(el("hz-area"));
    document.addEventListener("keydown", teclar, true);
    // o eixo do perfil pode mudar (arrastar as pontas): redesenha quando muda
    let eixoAntes = "";
    (function vigiar() {
      requestAnimationFrame(vigiar);
      if (j.hidden || !window.corte || !window.corte.eixo) return;
      const e = JSON.stringify(window.corte.eixo());
      if (e !== eixoAntes) { eixoAntes = e; desenhar(); }
    })();
  }

  function abrir(p) {
    st.centro = p;
    st.lado = Number(el("hz-lado").value);
    mudarModo(el("hz-modo-bloco").value, true);
    st.dados = null; st.terreno = null; st.candidato = null; st.perfilA = null; st.fino = null;
    el("hz-janela").hidden = false;
    el("hz-codigo").textContent = window.picker.descricao() || "— " + IDIOMA.t("escolha um código");
    carregar(true);
  }

  function mudarModo(modo, inicial) {
    const antes = st.modo;
    st.modo = modo;
    el("hz-modo").value = modo;
    el("hz-rot-de").textContent = modo === "terreno" ? IDIOMA.t("De (m acima do chão)") : IDIOMA.t("De (cota)");
    el("hz-rot-ate").textContent = modo === "terreno" ? IDIOMA.t("Até (m acima do chão)") : IDIOMA.t("Até (cota)");
    if (modo === "terreno") { el("hz-de").value = 1.0; el("hz-ate").value = 1.5; }
    else {
      // cota fixa: parte do chão no centro da zona (se já for conhecido) ou do ponto clicado
      const chao = st.terreno ? cotaChao(st.centro.x, st.centro.y) : NaN;
      const ref = isFinite(chao) ? chao : st.centro.z;
      el("hz-de").value = (ref + 1.0).toFixed(2); el("hz-ate").value = (ref + 1.5).toFixed(2);
    }
    if (!inicial && antes !== modo) carregar(false);
  }
  function deslocar(d) {
    el("hz-de").value = (Number(el("hz-de").value) + d).toFixed(2);
    el("hz-ate").value = (Number(el("hz-ate").value) + d).toFixed(2);
    carregar(false);
  }

  const automatico = () => el("hz-detalhe").value === "auto";
  // Zona leve: cerca de um ponto por pixel quando a zona inteira cabe na janela (entre 2 e 10 cm)
  function resolucaoZona() {
    const r = el("hz-tela").getBoundingClientRect(), px = Math.max(200, Math.min(r.width || 0, r.height || 0) * 0.94);
    return Math.min(0.10, Math.max(0.02, 1.2 * st.lado / px));
  }
  function corpoPedido(extra) {
    return { nuvens: camadas().map((pc) => pc.name).filter((n) => /\.copc\.laz$/i.test(n)),
      centro: [st.centro.x, st.centro.y], lado: st.lado, modo: st.modo,
      de: Number(el("hz-de").value), ate: Number(el("hz-ate").value), ...extra };
  }
  async function pedirCorte(corpo) {
    const r = await fetch("/api/fatia/horizontal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.erro || IDIOMA.t("Erro ao ler o corte."));
    return d;
  }
  const seg = (ms) => (ms / 1000).toLocaleString("pt-PT", { maximumFractionDigits: 1 });
  const cm = (m) => m == null ? IDIOMA.t("todos os pontos") : m >= 0.01 ? `${fmt(m * 100, m < 0.1 ? 1 : 0)} cm` : `${fmt(m * 1000, 0)} mm`;

  // Um pedido da zona de cada vez: se chegar outro a meio, fica à espera e só segue o último
  async function carregar(enquadrar) {
    if (!st.centro) return;
    if (fila.base) { fila.basePendente = { enquadrar: enquadrar || (fila.basePendente && fila.basePendente.enquadrar) }; estado(IDIOMA.t("A ler o corte… (a alteração segue a seguir)")); return; }
    const corpo = corpoPedido(automatico() ? { resolucao: resolucaoZona() } : { detalhe: el("hz-detalhe").value });
    if (!corpo.nuvens.length) { estado(IDIOMA.t("Não há nenhuma camada ligada.")); return; }
    if (!(corpo.ate > corpo.de)) { estado(IDIOMA.t("O topo do corte tem de estar acima da base.")); return; }
    const meu = ++st.pedido;
    st.fino = null;   // o detalhe era do corte anterior
    if (st.planta) st.planta.linhas = [];   // e as paredes desenhadas também
    estado(IDIOMA.t("A ler o corte…"));
    const t0 = performance.now();
    let d;
    fila.base = meu;
    try { d = await pedirCorte(corpo); }
    catch (e) { estado(e instanceof TypeError ? IDIOMA.t("O Vértice não respondeu. Feche o programa e volte a abri-lo.") : e.message); d = null; }
    finally {
      fila.base = null;
      if (fila.basePendente) { const p = fila.basePendente; fila.basePendente = null; carregar(p.enquadrar); }
    }
    if (!d || meu !== st.pedido) return;
    const de = corpo.de, ate = corpo.ate;
    st.nuvens = d.nuvens; st.zona = d.zona; st.res = d.resolucao;
    st.terreno = d.terreno ? { ...d.terreno, P: new Float32Array(bytes(d.terreno.grelha).buffer) } : null;
    st.dados = d.total ? descodificar(d) : null;
    el("hz-nota-chao").textContent = !st.terreno ? IDIOMA.t("Sem terreno nesta zona: a cota do chão não está disponível.")
      : (st.terreno.de_solo ? IDIOMA.t("Cota do chão no clique: plano pelos pontos de solo (classe 2) à volta, com todo o detalhe; junto às paredes, o pé da parede.")
                            : IDIOMA.t("A nuvem não tem solo classificado: a cota do chão vem do pé dos objetos ou dos pontos mais baixos.")) + " " +
        IDIOMA.t("Num degrau (lancil, murete), códigos com cota “mais alta” ficam com o lado de cima e “mais baixa” com o de baixo.");
    if (enquadrar) enquadrarVista();
    base = null; desenhar();
    const desc = st.modo === "terreno" ? IDIOMA.t("{de} a {ate} m acima do chão", { de: fmt(de, 2), ate: fmt(ate, 2) }) : IDIOMA.t("cotas {de} a {ate}", { de: fmt(de, 2), ate: fmt(ate, 2) });
    st.estadoBase = (d.total ? IDIOMA.t("{n} pontos entre {desc}", { n: milhar(d.total), desc }) + (d.enviados < d.total ? " " + IDIOMA.t("(mostrados {n})", { n: milhar(d.enviados) }) : "") + "."
      : IDIOMA.t("Nenhum ponto entre {desc}.", { desc })) +
      " " + IDIOMA.t("Zona a {res} em {s} s.", { res: cm(d.resolucao), s: seg(performance.now() - t0) });
    estado(st.estadoBase);
    agendarDetalhe();
  }

  // ---------------------------------------------------------------- planta para o CAD (planta_nuvem.py)
  const PROJETO = new URLSearchParams(location.search).get("projeto") || "";
  function notaPlanta(t) { el("hz-pl-nota").textContent = t; }
  async function pedirPlanta(acao, corpo) {
    let r;
    try { r = await fetch("/api/planta/" + acao, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projeto: PROJETO, ...corpo }) }); }
    catch (e) { throw new Error(IDIOMA.t("O Vértice não respondeu. Feche o programa e volte a abri-lo.")); }
    const d = await r.json();
    if (!r.ok) throw new Error(d.erro);
    return d;
  }
  async function gerarPlanta() {
    if (!st.centro) return;
    const corpo = corpoPedido({ pixel: Number(el("hz-pl-pixel").value), cor: el("hz-pl-cor").value, nome: el("hz-pl-nome").value,
      paredes: el("hz-pl-paredes").checked, minimo: Number(el("hz-pl-min").value) || 0.4 });
    if (el("hz-pl-area").value === "vista") corpo.caixa = vistaVisivel();
    const b = el("hz-pl-gerar"), meu = st.pedido;
    b.disabled = true;
    notaPlanta(IDIOMA.t("A gerar a planta… com um píxel pequeno pode demorar um minuto."));
    try {
      const d = await pedirPlanta("gerar", corpo);
      st.planta = { nome: d.nome, linhas: meu === st.pedido ? d.linhas : [] };   // se o corte mudou entretanto, não se desenham por cima
      el("hz-pl-pasta").disabled = false;
      notaPlanta([IDIOMA.t("Planta “{nome}” guardada.", { nome: d.nome }),
        !corpo.paredes || d.aviso ? "" : d.paredes ? IDIOMA.t("Paredes: {n} linhas, {m} m, desvio médio {mm} mm. Reveja-as: móveis e zonas sem pontos dão linhas a mais ou falhas.",
          { n: d.paredes, m: fmt(d.comprimento, 1), mm: fmt(d.rms * 1000, 0) }) : IDIOMA.t("Não encontrei paredes neste corte."),
        d.arcos ? IDIOMA.t("{n} são pilares ou curvas (círculos e arcos no DXF).", { n: d.arcos }) : "",
        d.aviso, PROJETO ? IDIOMA.t("No Gabinete está em Referências → Plantas da nuvem.") : ""].filter(Boolean).join(" "));
      desenhar();
    } catch (e) { notaPlanta(e.message); }
    finally { b.disabled = false; }
  }

  // ---------------------------------------------------------------- detalhe da área visível
  function vistaVisivel() {
    const c = el("hz-tela"), dpr = window.devicePixelRatio || 1, w = c.width / dpr / 2 / st.cam.esc, h = c.height / dpr / 2 / st.cam.esc;
    return [st.cam.cx - w, st.cam.cy - h, st.cam.cx + w, st.cam.cy + h];
  }
  function agendarDetalhe() {
    clearTimeout(fila.temporizador);
    if (automatico() && st.zona && st.res) fila.temporizador = setTimeout(pedirDetalhe, 350);
  }
  async function pedirDetalhe() {
    if (!automatico() || !st.zona || !st.res || el("hz-janela").hidden) return;
    if (fila.base || fila.fino) { fila.finoPendente = true; return; }
    const quer = Math.max(0.004, 1.2 / st.cam.esc);          // cerca de um ponto por pixel
    if (quer > st.res / 1.4) return;                            // a zona leve já chega a este zoom
    const [v0, v1, v2, v3] = vistaVisivel(), [z0, z1, z2, z3] = st.zona;
    const mx = (v2 - v0) * 0.25, my = (v3 - v1) * 0.25;         // um pouco à volta, para pequenas deslocações
    const caixa = [Math.max(v0 - mx, z0), Math.max(v1 - my, z1), Math.min(v2 + mx, z2), Math.min(v3 + my, z3)];
    if (caixa[2] - caixa[0] < 0.1 || caixa[3] - caixa[1] < 0.1) return;
    const f = st.fino;
    if (f && f.res <= quer * 1.3 && v0 >= f.caixa[0] && v1 >= f.caixa[1] && v2 <= f.caixa[2] && v3 <= f.caixa[3]) return;   // já temos
    const meu = st.pedido, t0 = performance.now();
    fila.fino = true;
    estado((st.estadoBase || "") + ` A ler o detalhe (${cm(quer)})…`);
    let d = null;
    try { d = await pedirCorte(corpoPedido({ caixa, resolucao: quer, terreno: false })); }
    catch (e) { estado((st.estadoBase || "") + " " + IDIOMA.t("Não foi possível ler o detalhe.")); }
    finally {
      fila.fino = false;
      if (fila.finoPendente) { fila.finoPendente = false; agendarDetalhe(); }
    }
    if (!d || meu !== st.pedido) return;
    st.fino = { dados: d.total ? descodificar(d) : null, caixa: d.caixa, res: d.resolucao };
    estado((st.estadoBase || "") + " " + IDIOMA.t("Detalhe a {res}: {n} pontos em {s} s.", { res: cm(d.resolucao), n: milhar(d.total), s: seg(performance.now() - t0) }));
    base = null; desenhar();
  }

  // Os conjuntos de pontos a usar: a zona (sem a parte coberta pelo detalhe) e o detalhe
  function conjuntos() {
    const out = [], f = st.fino && st.fino.dados ? st.fino : null;
    if (st.dados) out.push({ D: st.dados, fora: f ? f.caixa : null });
    if (f) out.push({ D: f.dados, fora: null });
    return out;
  }

  function bytes(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  function descodificar(d) {
    const xyz = new Float32Array(bytes(d.xyz).buffer), rgb = bytes(d.rgb), classe = bytes(d.classe), n = d.enviados;
    let zmin = Infinity, zmax = -Infinity;
    for (let i = 0; i < n; i++) { const z = xyz[3 * i + 2]; if (z < zmin) zmin = z; if (z > zmax) zmax = z; }
    const ordem = Array.from({ length: n }, (_, i) => i).sort((a, b) => xyz[3 * a + 2] - xyz[3 * b + 2]);
    // índice em grelha de 0,5 m, para procurar os pontos à volta do rato depressa
    const cel = 0.5, gx0 = 0, gy0 = 0;
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { if (xyz[3 * i] > mx) mx = xyz[3 * i]; if (xyz[3 * i + 1] > my) my = xyz[3 * i + 1]; }
    const W = Math.floor(mx / cel) + 1, H = Math.floor(my / cel) + 1, grade = new Map();
    for (let i = 0; i < n; i++) {
      const k = Math.floor(xyz[3 * i + 1] / cel) * W + Math.floor(xyz[3 * i] / cel);
      (grade.get(k) || grade.set(k, []).get(k)).push(i);
    }
    return { n, origem: d.origem, xyz, rgb, classe, zmin, zmax, ordem, grade: { cel, W, H, mapa: grade, gx0, gy0 } };
  }

  // ================================================================ terreno e encaixe
  function cotaChao(x, y) {
    const T = st.terreno; if (!T) return NaN;
    const fx = (x - T.x0) / T.cel - 0.5, fy = (y - T.y0) / T.cel - 0.5;
    const i0 = Math.min(Math.max(Math.floor(fx), 0), T.W - 2), j0 = Math.min(Math.max(Math.floor(fy), 0), T.H - 2);
    const ax = Math.min(Math.max(fx - i0, 0), 1), ay = Math.min(Math.max(fy - j0, 0), 1), P = (j, i) => T.P[j * T.W + i];
    return P(j0, i0) * (1 - ax) * (1 - ay) + P(j0, i0 + 1) * ax * (1 - ay) + P(j0 + 1, i0) * (1 - ax) * ay + P(j0 + 1, i0 + 1) * ax * ay;
  }
  function vizinhos(x, y, raio) {   // pontos [x, y, z] reais a menos de raio de (x, y), da zona e do detalhe
    const out = [];
    for (const { D, fora } of conjuntos()) {
      const lx = x - D.origem[0], ly = y - D.origem[1], g = D.grade, r = Math.ceil(raio / g.cel);
      const ci = Math.floor(lx / g.cel), cj = Math.floor(ly / g.cel);
      for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
        if (i < 0 || j < 0 || i >= g.W || j >= g.H) continue;
        const l = g.mapa.get(j * g.W + i); if (!l) continue;
        for (const k of l) {
          const dx = D.xyz[3 * k] - lx, dy = D.xyz[3 * k + 1] - ly;
          if (dx * dx + dy * dy > raio * raio) continue;
          const px = D.xyz[3 * k] + D.origem[0], py = D.xyz[3 * k + 1] + D.origem[1];
          if (fora && px >= fora[0] && px <= fora[2] && py >= fora[1] && py <= fora[3]) continue;
          out.push([px, py, D.xyz[3 * k + 2] + D.origem[2]]);
        }
      }
    }
    return out;
  }
  // Reta por RANSAC (pontos [x, y]); devolve { p: ponto, d: direção unitária, n: inliers } refinada por PCA
  function reta(pts, tol, evitar) {
    if (pts.length < 12) return null;
    let melhor = null;
    for (let it = 0; it < 120; it++) {
      const a = pts[(Math.random() * pts.length) | 0], b = pts[(Math.random() * pts.length) | 0];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
      if (L < 0.15) continue;
      const ux = dx / L, uy = dy / L;
      if (evitar && Math.abs(ux * evitar[0] + uy * evitar[1]) > Math.cos(25 * Math.PI / 180)) continue;   // quase paralela à outra
      let n = 0;
      for (const p of pts) if (Math.abs((p[0] - a[0]) * -uy + (p[1] - a[1]) * ux) <= tol) n++;
      if (!melhor || n > melhor.n) melhor = { a, ux, uy, n };
    }
    if (!melhor || melhor.n < 12) return null;
    const dentro = pts.filter((p) => Math.abs((p[0] - melhor.a[0]) * -melhor.uy + (p[1] - melhor.a[1]) * melhor.ux) <= tol);
    let mx = 0, my = 0; for (const p of dentro) { mx += p[0]; my += p[1]; } mx /= dentro.length; my /= dentro.length;
    let sxx = 0, syy = 0, sxy = 0; for (const p of dentro) { const dx = p[0] - mx, dy = p[1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    return { p: [mx, my], d: [Math.cos(ang), Math.sin(ang)], n: dentro.length, dentro };
  }
  function encaixar(x, y) {
    const res = { x, y, tipo: "livre", retas: [] };
    if (!st.dados || st.encaixe === "livre") return res;
    let pts = vizinhos(x, y, st.raio);
    if (pts.length > 4000) { const passo = pts.length / 4000; pts = Array.from({ length: 4000 }, (_, i) => pts[Math.floor(i * passo)]); }   // RANSAC leve
    const tol = 0.04;
    const r1 = reta(pts, tol);
    if (!r1) return res;
    res.retas.push(r1);
    const projetar = (r) => { const t = (x - r.p[0]) * r.d[0] + (y - r.p[1]) * r.d[1]; return [r.p[0] + r.d[0] * t, r.p[1] + r.d[1] * t]; };
    if (st.encaixe === "esquina") {
      const resto = pts.filter((p) => Math.abs((p[0] - r1.p[0]) * -r1.d[1] + (p[1] - r1.p[1]) * r1.d[0]) > tol * 2);
      const r2 = reta(resto, tol, r1.d);
      if (r2) {
        res.retas.push(r2);
        const den = r1.d[0] * r2.d[1] - r1.d[1] * r2.d[0];
        if (Math.abs(den) > 1e-6) {
          const t = ((r2.p[0] - r1.p[0]) * r2.d[1] - (r2.p[1] - r1.p[1]) * r2.d[0]) / den;
          const ix = r1.p[0] + r1.d[0] * t, iy = r1.p[1] + r1.d[1] * t;
          if (Math.hypot(ix - x, iy - y) <= st.raio * 1.5) return { ...res, x: ix, y: iy, tipo: "esquina" };
        }
      }
    }
    // parede: a reta mais próxima do rato
    const r = res.retas.reduce((m, q) => {
      const d = Math.abs((x - q.p[0]) * -q.d[1] + (y - q.p[1]) * q.d[0]);
      return !m || d < m.dist ? { q, dist: d } : m;
    }, null).q;
    const [px, py] = projetar(r);
    return { ...res, x: px, y: py, tipo: "parede" };
  }
  function cotaPara(c) {
    if (st.cotaDe === "fixa") return Number(el("hz-zfixa").value);
    if (st.cotaDe === "chao") return cotaChao(c.x, c.y);
    if (!st.dados) return NaN;   // do ponto da nuvem mais próximo
    let melhor = null, dm = Infinity;
    for (const p of vizinhos(c.x, c.y, Math.max(st.raio, 0.3))) {
      const d = Math.hypot(p[0] - c.x, p[1] - c.y);
      if (d < dm) { dm = d; melhor = p; }
    }
    return melhor ? melhor[2] : NaN;
  }

  // ================================================================ desenho
  let base = null;
  function tamanho(c) {
    const dpr = window.devicePixelRatio || 1, r = c.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; base = null; }
    return dpr;
  }
  function enquadrarVista() {
    const c = el("hz-tela"), dpr = tamanho(c), [x0, y0, x1, y1] = st.zona;
    st.cam.cx = (x0 + x1) / 2; st.cam.cy = (y0 + y1) / 2;
    st.cam.esc = Math.min(c.width / (x1 - x0), c.height / (y1 - y0)) * 0.94 / dpr;
  }
  function paraEcra(x, y) { const c = el("hz-tela"), dpr = window.devicePixelRatio || 1; return [(x - st.cam.cx) * st.cam.esc + c.width / dpr / 2, c.height / dpr / 2 - (y - st.cam.cy) * st.cam.esc]; }
  function paraMundo(sx, sy) { const c = el("hz-tela"), dpr = window.devicePixelRatio || 1; return [(sx - c.width / dpr / 2) / st.cam.esc + st.cam.cx, (c.height / dpr / 2 - sy) / st.cam.esc + st.cam.cy]; }
  function corPonto(D, i) {
    if (st.modoCor === "rgb") return [D.rgb[3 * i], D.rgb[3 * i + 1], D.rgb[3 * i + 2]];
    if (st.modoCor === "classe") { const c = D.classe[i]; return c === 2 ? [214, 128, 64] : c === 7 ? [230, 40, 230] : c === 6 ? [255, 90, 90] : [170, 176, 182]; }
    const R = st.dados || D, z0 = R.zmin + R.origem[2], z1 = R.zmax + R.origem[2];   // a escala da zona serve também o detalhe
    const t = Math.min(1, Math.max(0, (D.xyz[3 * i + 2] + D.origem[2] - z0) / Math.max(z1 - z0, 1e-6)));   // azul (baixo) → amarelo (alto)
    return [Math.round(60 + 190 * t), Math.round(140 + 90 * t), Math.round(255 - 215 * t)];
  }
  function desenhar() {
    const c = el("hz-tela");
    if (!c || el("hz-janela").hidden) return;
    const dpr = tamanho(c), W = c.width, H = c.height, g = c.getContext("2d");
    const chave = [W, H, st.cam.cx, st.cam.cy, st.cam.esc, st.modoCor, st.dados && st.dados.n, st.pedido, st.fino && st.fino.caixa.join(",")].join("|");
    if (!base || base.chave !== chave) {
      const img = g.createImageData(W, H), px = img.data;
      for (let k = 3; k < px.length; k += 4) { px[k - 3] = 18; px[k - 2] = 22; px[k - 1] = 26; px[k] = 255; }
      for (const { D, fora } of conjuntos()) {
        const esc = st.cam.esc * dpr, cx = W / 2 - (st.cam.cx - D.origem[0]) * esc, cy = H / 2 + (st.cam.cy - D.origem[1]) * esc;
        // tamanho do ponto: o espaçamento dos pontos deste conjunto no ecrã (1 a 3 px)
        const resD = D === st.dados ? (st.res || 0.01) : (st.fino.res || 0.005);
        const t = Math.max(1, Math.min(3, Math.round(esc * resD)));
        const f = fora ? [fora[0] - D.origem[0], fora[1] - D.origem[1], fora[2] - D.origem[0], fora[3] - D.origem[1]] : null;
        for (const i of D.ordem) {
          const lx = D.xyz[3 * i], ly = D.xyz[3 * i + 1];
          if (f && lx >= f[0] && lx <= f[2] && ly >= f[1] && ly <= f[3]) continue;   // aqui manda o detalhe
          const sx = Math.round(lx * esc + cx), sy = Math.round(cy - ly * esc);
          if (sx < 0 || sy < 0 || sx >= W - t || sy >= H - t) continue;
          const [r, gg, b] = corPonto(D, i);
          for (let dy = 0; dy < t; dy++) { let o = ((sy + dy) * W + sx) * 4; for (let dx = 0; dx < t; dx++, o += 4) { px[o] = r; px[o + 1] = gg; px[o + 2] = b; } }
        }
      }
      base = { chave, img };
    }
    g.putImageData(base.img, 0, 0);
    g.save(); g.scale(dpr, dpr);
    sobreposicoes(g);
    g.restore();
  }
  function sobreposicoes(g) {
    const linha = (a, b, cor, larg, tracejado) => {
      const [x1, y1] = paraEcra(a[0], a[1]), [x2, y2] = paraEcra(b[0], b[1]);
      g.setLineDash(tracejado ? [6, 4] : []); g.strokeStyle = cor; g.lineWidth = larg;
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.setLineDash([]);
    };
    if (st.zona) { const [x0, y0, x1, y1] = st.zona; linha([x0, y0], [x1, y0], "rgba(242,194,0,.5)", 1, true); linha([x1, y0], [x1, y1], "rgba(242,194,0,.5)", 1, true); linha([x1, y1], [x0, y1], "rgba(242,194,0,.5)", 1, true); linha([x0, y1], [x0, y0], "rgba(242,194,0,.5)", 1, true); }
    // paredes da planta acabada de gerar
    for (const l of (st.planta && st.planta.linhas) || []) {
      g.strokeStyle = "#ff5c5c"; g.lineWidth = 2; g.beginPath();
      l.pts.forEach((q, i) => { const [x, y] = paraEcra(q[0], q[1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
      if (l.fechada) g.closePath();
      g.stroke();
    }
    // eixo do perfil vertical aberto
    const eixo = window.corte && window.corte.eixo && window.corte.eixo();
    if (eixo) {
      const v = [eixo.a, ...(eixo.meio || []), eixo.b];
      for (let i = 0; i + 1 < v.length; i++) linha([v[i].x, v[i].y], [v[i + 1].x, v[i + 1].y], "#7FB8FF", 2);
      for (const [p, t] of [[eixo.a, "A"], [eixo.b, "B"]]) {
        const [x, y] = paraEcra(p.x, p.y);
        g.fillStyle = "#7FB8FF"; g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2); g.fill();
        g.fillStyle = "#12161a"; g.font = "bold 10px Segoe UI, Arial"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(t, x, y + 0.5);
      }
    }
    if (st.perfilA && st.rato) linha(st.perfilA, st.rato, "#7FB8FF", 2, true);
    // pontos já pickados
    g.font = "11px Segoe UI, Arial"; g.textAlign = "left"; g.textBaseline = "middle";
    for (const p of window.picker.pontosVisiveis()) {
      const [x, y] = paraEcra(p.x, p.y);
      if (x < -20 || y < -20 || x > 5000 || y > 5000) continue;
      g.fillStyle = "#f2c200"; g.strokeStyle = "#12161a"; g.lineWidth = 1.5;
      g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill(); g.stroke();
      g.lineWidth = 3; g.strokeStyle = "rgba(18,22,26,.85)"; g.strokeText(`${p.num} ${p.desc}`, x + 7, y);
      g.fillStyle = "#e6e8ea"; g.fillText(`${p.num} ${p.desc}`, x + 7, y);
    }
    // candidato ao pick: retas encontradas e o ponto encaixado
    const c = st.candidato;
    if (c && st.ferr === "pick") {
      for (const r of c.retas) linha([r.p[0] - r.d[0] * st.raio * 1.5, r.p[1] - r.d[1] * st.raio * 1.5], [r.p[0] + r.d[0] * st.raio * 1.5, r.p[1] + r.d[1] * st.raio * 1.5], "rgba(76,217,100,.9)", 1.5);
      const [x, y] = paraEcra(c.x, c.y);
      g.strokeStyle = c.tipo === "esquina" ? "#ff5c8a" : c.tipo === "parede" ? "#4cd964" : "#ffffff"; g.lineWidth = 2;
      g.beginPath(); g.moveTo(x - 9, y); g.lineTo(x + 9, y); g.moveTo(x, y - 9); g.lineTo(x, y + 9); g.stroke();
      g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.stroke();
      if (st.rato) { const [rx, ry] = paraEcra(st.rato[0], st.rato[1]); g.strokeStyle = "rgba(255,255,255,.25)"; g.lineWidth = 1; g.beginPath(); g.arc(rx, ry, st.raio * st.cam.esc, 0, Math.PI * 2); g.stroke(); }
    }
  }

  // ================================================================ interação
  function ferramenta(f) {
    st.ferr = f; st.perfilA = null; st.candidato = null;
    document.querySelectorAll("#hz-ferr button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.ferr === f));
    el("hz-tela").style.cursor = f === "mover" ? "grab" : "crosshair";
    rodape({ pick: IDIOMA.t("Clique para pickar. A cruz mostra onde o ponto vai ficar: rosa na esquina, verde na parede, branca livre."),
             perfil: IDIOMA.t("Clique em dois pontos para abrir o perfil vertical entre eles."),
             mover: IDIOMA.t("Arraste para mover a vista; a roda faz zoom.") }[f]);
    desenhar();
  }
  function interacao(c) {
    let arr = null;
    const pos = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    c.addEventListener("mousedown", (e) => { arr = { x: e.clientX, y: e.clientY, cx: st.cam.cx, cy: st.cam.cy, moveu: false, esq: e.button === 0 }; });
    window.addEventListener("mousemove", (e) => {
      if (el("hz-janela").hidden) return;
      if (arr) {
        const dx = e.clientX - arr.x, dy = e.clientY - arr.y;
        if (Math.hypot(dx, dy) > 4) arr.moveu = true;
        if (arr.moveu) { st.cam.cx = arr.cx - dx / st.cam.esc; st.cam.cy = arr.cy + dy / st.cam.esc; desenhar(); agendarDetalhe(); }
        return;
      }
      if (e.target !== c) return;
      const [sx, sy] = pos(e), [wx, wy] = paraMundo(sx, sy);
      st.rato = [wx, wy];
      if (st.ferr === "pick") {
        st.candidato = encaixar(wx, wy);
        const z = cotaPara(st.candidato);
        if (!st.pendentes) rodape(`${{ esquina: "Esquina", parede: "Parede", livre: "Livre" }[st.candidato.tipo]}: E ${fmt(st.candidato.x, 3)}  N ${fmt(st.candidato.y, 3)}  Z ${isFinite(z) ? (st.cotaDe === "chao" ? "≈ " : "") + fmt(z, 3) : "—"} (${{ chao: "do chão; a exata calcula-se no clique", ponto: "do ponto", fixa: "fixa" }[st.cotaDe]})`);
      }
      desenhar();
    });
    window.addEventListener("mouseup", (e) => {
      const a = arr; arr = null;
      if (!a || a.moveu || !a.esq || e.target !== c) return;
      const [sx, sy] = pos(e), [wx, wy] = paraMundo(sx, sy);
      if (st.ferr === "pick") pickar(wx, wy);
      else if (st.ferr === "perfil") {
        if (!st.perfilA) { st.perfilA = [wx, wy]; rodape(IDIOMA.t("Agora clique no fim do perfil. Esc cancela.")); }
        else {
          const [ax, ay] = st.perfilA; st.perfilA = null;
          if (Math.hypot(wx - ax, wy - ay) < 0.3) return;
          const za = cotaChao(ax, ay), zb = cotaChao(wx, wy);
          window.corte.abrirPerfil({ x: ax, y: ay, z: isFinite(za) ? za : st.centro.z }, { x: wx, y: wy, z: isFinite(zb) ? zb : st.centro.z }, 1);
          rodape(IDIOMA.t("Perfil aberto. A linha aparece aqui a azul; pode continuar a pickar nas duas janelas."));
        }
        desenhar();
      }
    });
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      const [sx, sy] = pos(e), [wx, wy] = paraMundo(sx, sy);
      st.cam.esc *= e.deltaY < 0 ? 1.2 : 1 / 1.2;
      const [wx2, wy2] = paraMundo(sx, sy);
      st.cam.cx += wx - wx2; st.cam.cy += wy - wy2;
      desenhar();
      agendarDetalhe();
    }, { passive: false });
  }
  // Regra de cota do código (biblioteca → codigos.js): num degrau, "alto" fica com o lado de cima e "baixo" com o de baixo
  function ladoDoCodigo(desc) {
    const cod = (String(desc || "").trim().split(/\s+/)[0] || "").toUpperCase();
    const re = (p) => new RegExp("^" + String(p).toUpperCase().replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
    const r = (window.COTA_PICKER || []).find((x) => (x.codigos || []).some((p) => re(p).test(cod)));
    return r && (r.modo === "alto" || r.modo === "baixo") ? r.modo : null;
  }
  const NOMES_METODO = { solo: IDIOMA.t("cota do solo"), pe: IDIOMA.t("cota do pé da parede"), extrapolado: IDIOMA.t("cota do solo vizinho, extrapolada"), grelha: IDIOMA.t("cota da superfície geral (aproximada)") };

  // Cota exata do chão no clique, calculada no servidor com os pontos reais (todo o detalhe)
  async function cotaExataChao(c) {
    const corpo = { nuvens: camadas().map((pc) => pc.name).filter((n) => /\.copc\.laz$/i.test(n)),
      x: c.x, y: c.y, zref: isFinite(cotaChao(c.x, c.y)) ? cotaChao(c.x, c.y) : null, lado: ladoDoCodigo(window.picker.descricao()) };
    const r = await fetch("/api/fatia/cota-chao", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.erro || IDIOMA.t("Erro ao calcular a cota."));
    return d;
  }

  let filaPick = Promise.resolve();   // os cliques seguem pela ordem, mesmo que o servidor demore
  function pickar(wx, wy) {
    const c = encaixar(wx, wy);
    if (!window.picker.descricao()) { rodape(IDIOMA.t("Escolha um código no painel dos pontos antes de pickar.")); return; }
    if (st.cotaDe !== "chao") {
      const z = cotaPara(c);
      if (!isFinite(z)) { rodape(st.cotaDe === "fixa" ? IDIOMA.t("Escreva a cota que quer usar.") : IDIOMA.t("Não há pontos neste sítio.")); return; }
      criarDoCorte(c, z, st.cotaDe === "fixa" ? IDIOMA.t("cota fixa") : IDIOMA.t("cota do ponto"));
      return;
    }
    st.pendentes = (st.pendentes || 0) + 1;
    rodape(IDIOMA.t("A calcular a cota do chão…"));
    filaPick = filaPick.then(async () => {
      let z, texto;
      try {
        const d = await cotaExataChao(c);
        z = d.z;
        texto = NOMES_METODO[d.metodo] || IDIOMA.t("cota do chão");
        if (d.aviso) texto += ` · ${d.aviso}`;
      } catch (e) {
        z = cotaChao(c.x, c.y);
        texto = IDIOMA.t("cota da superfície geral (o cálculo exato falhou: {erro})", { erro: e.message });
      }
      st.pendentes--;
      if (z == null || !isFinite(z)) { rodape(IDIOMA.t("Não há pontos da nuvem neste sítio para dar a cota.")); return; }
      criarDoCorte(c, z, texto);
    });
  }
  function criarDoCorte(c, z, texto) {
    const ok = window.picker.adicionar({ x: c.x, y: c.y, z, origem: st.nuvens[0] || "" });
    el("hz-codigo").textContent = window.picker.descricao() || "— " + IDIOMA.t("escolha um código");
    if (ok) rodape(c.tipo === "esquina" ? IDIOMA.t("Ponto pickado na esquina com Z {z}, {cota}.", { z: fmt(z, 3), cota: texto })
      : c.tipo === "parede" ? IDIOMA.t("Ponto pickado na parede com Z {z}, {cota}.", { z: fmt(z, 3), cota: texto })
      : IDIOMA.t("Ponto pickado com Z {z}, {cota}.", { z: fmt(z, 3), cota: texto }));
    else rodape(IDIOMA.t("Escolha um código no painel dos pontos antes de pickar."));
    desenhar();
  }
  function teclar(e) {
    if (el("hz-janela").hidden || ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) return;
    if (!el("hz-janela").matches(":hover")) return;   // as teclas só valem com o rato sobre a janela
    const k = e.key.toLowerCase();
    if (k === "escape" && st.perfilA) { st.perfilA = null; desenhar(); e.stopPropagation(); return; }
    const m = { p: "pick", v: "perfil", n: "mover" };
    if (m[k] && !e.ctrlKey) { e.stopPropagation(); e.preventDefault(); ferramenta(m[k]); }
  }

  // ================================================================ utilidades
  function arrastarJanela(janela, pega) {
    let ini = null;
    pega.addEventListener("mousedown", (e) => { if (e.target.closest("button")) return; const r = janela.getBoundingClientRect(); ini = { x: e.clientX, y: e.clientY, l: r.left, t: r.top }; e.preventDefault(); });
    window.addEventListener("mousemove", (e) => { if (!ini) return; janela.style.left = Math.max(0, ini.l + e.clientX - ini.x) + "px"; janela.style.top = Math.max(0, ini.t + e.clientY - ini.y) + "px"; });
    window.addEventListener("mouseup", () => (ini = null));
  }
  function estado(t) { el("hz-estado").textContent = t; }
  function rodape(t) { el("hz-rodape").textContent = t; }
  function milhar(n) { return Number(n).toLocaleString("pt-PT"); }
  function fmt(x, c = 2) { return Number(x).toLocaleString("pt-PT", { minimumFractionDigits: c, maximumFractionDigits: c }); }
  function estilo(css) { const s = document.createElement("style"); s.textContent = css; document.head.appendChild(s); }
  function el(id) { return document.getElementById(id); }
})();
