// registo_seccao.js — Modo registo do visualizador: secções finas e aparência das nuvens (separador Registo).
//
// - Secção vertical (2 cliques no 3D: uma linha) ou fatia horizontal (1 clique num ponto: a cota; zona = a vista),
//   lidas no servidor (registo_seccao.py) JÁ com a posição do registo. Janela 2D com uma cor por nuvem, zoom,
//   arrastar a vista, medir (cola ao ponto mais próximo), afastar a fatia (◀ ▶) e espessura.
// - "Mover aqui": arrastar a nuvem ativa (ou o grupo dela) na própria secção — na vertical ao longo da linha e em Z,
//   na horizontal em E/N (Shift + arrastar roda em torno do centro do grupo); setas = passos finos.
// - "Cor pela distância": os pontos da nuvem ativa (ou do grupo) pintados pela distância à referência mais próxima
//   na secção (verde perto, vermelho longe), com mediana e percentagem dentro do limite.
// - Aparência: cor lisa distinta por nuvem e pontos finos nas outras nuvens (vê-se a ativa através delas; a
//   transparência do Potree soma as cores e fica branca nas nuvens densas). Volta ao que estava ao desligar.
(function () {
  "use strict";
  const G = window.REGISTO_GEO;
  const R = () => window.REGISTO;
  const PALETA = ["#4fc3f7", "#ff8a3d", "#a78bfa", "#4ade80", "#f472b6", "#facc15", "#22d3ee", "#fb7185", "#a3e635", "#e879f9", "#60a5fa", "#fdba74"];
  const fmt = (v, c = 3) => Number(v).toLocaleString("pt-PT", { minimumFractionDigits: c, maximumFractionDigits: c });
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const el = (id) => document.getElementById(id);

  const st = {
    definir: null,              // { tipo: "vertical" | "horizontal", cliques: [] } enquanto se define no 3D
    sec: null,                  // { tipo, a, b, esp } | { tipo, caixa, z0, z1 }
    esp: 0.1,
    dados: null,                // [{ nuvem, uv: Float32Array, cor }]
    chave: "",                  // matrizes usadas na leitura (para reler quando mudam)
    pedido: 0, aLer: false,
    vista: null,                // { s (px/m), cu, cv (centro em u,v) }
    modo: "ver",                // "ver" | "medir" | "mover"
    medida: [],                 // [{u, v}] (até 2)
    arrasto: null,              // { tipo: "vista" | "mover", x0, y0, ... }
    desvio: null,               // pré-visualização do movimento: { du, dv, ang, cu, cv }
    corDist: false, limite: 0.05,
    escondidas: new Set(),
    aparencia: null,            // { edl, mats: { nome: { attr, cor, opacidade } } } enquanto a aparência do registo está ligada
    opacidade: 0.5,
  };
  const corDe = (nome) => { const lista = R().nuvens().map((pc) => pc.name); return PALETA[Math.max(0, lista.indexOf(nome)) % PALETA.length]; };
  const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

  /* ================================================================ painel (dentro do separador Registo) */
  function blocoHtml() {
    const s = st.sec, ap = !!st.aparencia;
    return `<h3>${IDIOMA.t("Ver e comparar")}</h3>
      <div class="rg-linha"><button data-acao="sc-cores" class="${ap ? "rg-ativo" : ""}" title="${IDIOMA.t("Cor lisa por nuvem; as outras nuvens podem ficar com pontos finos (vê-se através delas). Volta ao que estava ao desligar.")}">${IDIOMA.t("◐ Cores por nuvem")}</button>
        ${ap ? `<label>${IDIOMA.t("Outras")}</label><select data-sc="opacidade" title="${IDIOMA.t("Tamanho dos pontos das outras nuvens (a ativa e o grupo dela ficam normais)")}">${[[1, "normais"], [0.5, "finas"], [0.25, "muito finas"]].map(([v, t]) => `<option value="${v}"${v === st.opacidade ? " selected" : ""}>${t}</option>`).join("")}</select>` : ""}</div>
      ${ap ? `<p class="rg-nota">${R().nuvens().map((pc) => `<span style="color:${corDe(pc.name)}">■</span> ${esc(R().limpo(pc.name))}`).join(" · ")}</p>` : ""}
      <div class="rg-linha"><button data-acao="sc-vertical" class="${st.definir && st.definir.tipo === "vertical" ? "rg-ativo" : ""}" title="${IDIOMA.t("Dois cliques no 3D (melhor em Planta): a linha da secção vertical")}">${IDIOMA.t("⟂ Secção vertical")}</button>
        <button data-acao="sc-horizontal" class="${st.definir && st.definir.tipo === "horizontal" ? "rg-ativo" : ""}" title="${IDIOMA.t("Um clique num ponto da nuvem: a fatia horizontal à cota dele, na zona à vista")}">${IDIOMA.t("≡ Fatia horizontal")}</button>
        <label>${IDIOMA.t("Espessura")}</label><select data-sc="esp">${[0.01, 0.02, 0.05, 0.1, 0.2, 0.5].map((v) => `<option value="${v}"${v === st.esp ? " selected" : ""}>${IDIOMA.t("{n} cm", { n: fmt(v * 100, 0) })}</option>`).join("")}</select></div>
      ${s ? `<p class="rg-nota">${s.tipo === "vertical" ? IDIOMA.t("Secção aberta (vertical, {d} m).", { d: fmt(Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]), 1) }) : IDIOMA.t("Secção aberta (horizontal, cota {z}).", { z: fmt((s.z0 + s.z1) / 2, 2) })}</p>` : ""}`;
  }
  function acao(a) {
    if (a === "sc-vertical" || a === "sc-horizontal") {
      const tipo = a === "sc-vertical" ? "vertical" : "horizontal";
      if (st.definir && st.definir.tipo === tipo) { st.definir = null; window.pickerPausado = false; }
      else {
        st.definir = { tipo, cliques: [] }; window.pickerPausado = true;
        R().mensagem(tipo === "vertical" ? IDIOMA.t("Clique no início e no fim da secção (Esc cancela). Arrastar continua a rodar a vista.")
                                         : IDIOMA.t("Clique num ponto à cota da fatia (p. ex. numa parede a meia altura). A zona é a vista atual."));
      }
      R().desenhar();
    } else if (a === "sc-cores") { if (st.aparencia) desligarAparencia(); else ligarAparencia(); R().desenhar(); }
  }
  function alterar(t) {
    const k = t.dataset.sc;
    if (k === "esp") { st.esp = Number(t.value); if (st.sec) { if (st.sec.tipo === "vertical") st.sec.esp = st.esp; else { const z = (st.sec.z0 + st.sec.z1) / 2; st.sec.z0 = z - st.esp / 2; st.sec.z1 = z + st.esp / 2; } ler(); } }
    else if (k === "opacidade") { st.opacidade = Number(t.value); if (st.aparencia) aplicarAparencia(); }
  }

  /* ================================================================ aparência: cor lisa e transparência */
  function ligarAparencia() {
    // (a transparência do Potree soma as cores — com nuvens densas fica tudo branco; pontos finos nas outras nuvens
    //  deixam ver a ativa através delas sem perder o EDL)
    st.aparencia = { mats: {} };
    for (const pc of R().nuvens()) {
      const m = pc.material;
      st.aparencia.mats[pc.name] = { attr: m.activeAttributeName, cor: m.color && m.color.getHexString ? "#" + m.color.getHexString() : null, tamanho: m.size };
    }
    aplicarAparencia();
  }
  function aplicarAparencia() {
    const ativas = new Set(R().ativa() ? R().membrosDe(R().ativa()) : []);
    for (const pc of R().nuvens()) {
      const m = pc.material, x = st.aparencia.mats[pc.name];
      if (!x) { st.aparencia.mats[pc.name] = { attr: m.activeAttributeName, cor: m.color && m.color.getHexString ? "#" + m.color.getHexString() : null, tamanho: m.size }; }
      const base = st.aparencia.mats[pc.name].tamanho;
      m.activeAttributeName = "color";
      if (m.color && m.color.set) m.color.set(corDe(pc.name));
      m.size = ativas.has(pc.name) ? base : base * st.opacidade;            // a ativa (e o grupo) com o tamanho normal
    }
  }
  function desligarAparencia() {
    const a = st.aparencia;
    st.aparencia = null;
    for (const pc of R().nuvens()) {
      const x = a.mats[pc.name];
      if (!x) continue;
      pc.material.size = x.tamanho;
      pc.material.activeAttributeName = x.attr;
      if (x.cor && pc.material.color && pc.material.color.set) pc.material.color.set(x.cor);
    }
  }

  /* ================================================================ definir a secção no 3D */
  function ligarRato() {
    const area = el("potree_render_area");
    let ini = null;
    area.addEventListener("mousedown", (e) => { if (st.definir && e.button === 0) ini = { x: e.clientX, y: e.clientY }; }, true);
    window.addEventListener("mouseup", (e) => {
      if (!st.definir || !ini || e.button !== 0) return;
      const moveu = Math.hypot(e.clientX - ini.x, e.clientY - ini.y) > 4;
      ini = null;
      if (moveu || !area.contains(e.target)) return;
      e.stopPropagation();
      cliqueDefinir(e);
    }, true);
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && st.definir) { st.definir = null; window.pickerPausado = false; R().desenhar(); e.stopPropagation(); }
    }, true);
  }
  function cliqueDefinir(e) {
    const visiveis = R().nuvens().filter((pc) => pc.visible);
    const h = R().pickEm(e, visiveis);
    const z = h ? h.p[2] : R().centroCorpo(R().ativa() || visiveis[0].name)[2];
    const p = h ? h.p : (R().raioPlano(e, z) || null);
    if (!p) return;
    if (st.definir.tipo === "horizontal") {
      if (!h) return R().mensagem(IDIOMA.t("Clique num ponto da nuvem (a cota da fatia vem dele)."), true);
      const caixa = R().zonaVista();
      if (!caixa) return R().mensagem(IDIOMA.t("Não consegui tirar a zona à vista: ponha a vista em Planta e aproxime."), true);
      st.definir = null; window.pickerPausado = false;
      abrir({ tipo: "horizontal", caixa, z0: p[2] - st.esp / 2, z1: p[2] + st.esp / 2 });
      return;
    }
    st.definir.cliques.push([p[0], p[1]]);
    if (st.definir.cliques.length === 1) return R().mensagem(IDIOMA.t("Agora o fim da secção."));
    const [a, b] = st.definir.cliques;
    st.definir = null; window.pickerPausado = false;
    abrir({ tipo: "vertical", a, b, esp: st.esp });
  }

  /* ================================================================ leitura */
  function chaveMatrizes() { return R().nuvens().filter((pc) => pc.visible).map((pc) => pc.name + ":" + R().matriz(pc.name).map((v) => v.toFixed(6)).join(",")).join("|"); }
  function abrir(sec) {
    st.sec = sec; st.vista = null; st.medida = []; st.desvio = null;
    R().mensagem(IDIOMA.t("Secção aberta na janela (pode arrastá-la pelo topo e redimensioná-la pelo canto)."));
    janela();
    ler();
    R().desenhar();
  }
  async function ler() {
    if (!st.sec) return;
    const lista = R().nuvens().filter((pc) => pc.visible);
    if (!lista.length) return estado(IDIOMA.t("Ligue pelo menos uma nuvem."));
    const n = ++st.pedido, chave = chaveMatrizes();
    st.aLer = true; estado(IDIOMA.t("A ler a secção…"));
    let r;
    try {
      const resp = await fetch("/api/registo/seccao", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projeto: R().projeto, ...st.sec, espessura: st.sec.esp,
          nuvens: lista.map((pc) => ({ nuvem: pc.name, matriz: R().matriz(pc.name) })) }) });
      r = await resp.json();
      if (!resp.ok) throw new Error(r.erro || resp.status);
    } catch (e) { if (n === st.pedido) { st.aLer = false; estado(IDIOMA.t("Não foi possível ler a secção: {erro}", { erro: e.message })); } return; }
    if (n !== st.pedido) return;
    st.aLer = false; st.chave = chave;
    st.dados = r.nuvens.map((x) => {
      const bin = atob(x.uv || ""), buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      return { nuvem: x.nuvem, uv: new Float32Array(buf.buffer), total: x.total, erro: x.erro, cor: rgb(corDe(x.nuvem)) };
    });
    st.desvio = null;
    if (!st.vista) enquadrar();
    calcularDistancias();
    legenda();
    desenharSec();
    const tot = st.dados.reduce((s, d) => s + d.uv.length / 2, 0);
    estado(IDIOMA.t("{n} pontos · resolução {r} cm · {s} s", { n: tot.toLocaleString(IDIOMA.locale), r: fmt(r.resolucao * 100, 1), s: fmt(r.tempo, 1) }) +
           (st.dados.some((d) => d.erro) ? " · " + IDIOMA.t("erro a ler: {lista}", { lista: st.dados.filter((d) => d.erro).map((d) => R().limpo(d.nuvem)).join(", ") }) : ""));
  }
  // relê quando as nuvens mexem (ICP, ajuste, Desfazer…) com a janela aberta
  setInterval(() => { if (st.sec && !st.aLer && !st.arrasto && el("sc-janela") && chaveMatrizes() !== st.chave) ler(); }, 1200);

  /* ================================================================ janela 2D */
  function janela() {
    if (el("sc-janela")) { el("sc-janela").style.display = ""; atualizarTitulo(); return; }
    const css = `
      #sc-janela { position: fixed; left: 12px; bottom: 12px; z-index: 10001; width: 720px; height: 400px; min-width: 360px; min-height: 220px;
        background: #15191d; border: 1px solid #3a434b; border-radius: 6px; box-shadow: 0 6px 24px rgba(0,0,0,.5); resize: both; overflow: hidden;
        display: flex; flex-direction: column; font: 12px "Segoe UI", sans-serif; color: #e6e8ea; }
      #sc-topo { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; padding: 4px 6px; background: #1e2429; border-bottom: 1px solid #3a434b; cursor: move; }
      #sc-topo b { margin-right: 6px; }
      #sc-topo button, #sc-topo select { font: inherit; font-size: 12px; padding: 2px 7px; border-radius: 4px; border: 1px solid #3a434b; background: #2a3138; color: #e6e8ea; cursor: pointer; }
      #sc-topo button.sc-on { background: #f2c200; border-color: #f2c200; color: #1c2126; font-weight: 600; }
      #sc-topo .sc-sep { flex: 1; }
      #sc-area { position: relative; flex: 1; }
      #sc-tela { position: absolute; inset: 0; width: 100%; height: 100%; display: block; cursor: grab; outline: none; }
      #sc-leg { position: absolute; right: 6px; top: 6px; background: rgba(21,25,29,.85); padding: 4px 6px; border-radius: 4px; max-width: 45%; }
      #sc-leg label { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
      #sc-info { padding: 3px 6px; color: #aab2ba; border-top: 1px solid #2a3138; min-height: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    `;
    const s = document.createElement("style"); s.textContent = css; document.head.appendChild(s);
    const j = document.createElement("div");
    j.id = "sc-janela";
    j.innerHTML = `<div id="sc-topo"><b id="sc-titulo">${IDIOMA.t("Secção")}</b>
        <button data-sc-acao="recuar" title="${IDIOMA.t("Afastar a fatia para trás (uma espessura)")}">◀</button><button data-sc-acao="avancar" title="${IDIOMA.t("Afastar a fatia para a frente (uma espessura)")}">▶</button>
        <button data-sc-acao="ver" title="${IDIOMA.t("Arrastar = mover a vista; roda = zoom")}">${IDIOMA.t("✋ Ver")}</button>
        <button data-sc-acao="medir" title="${IDIOMA.t("Dois cliques: distância (cola ao ponto mais próximo)")}">${IDIOMA.t("📏 Medir")}</button>
        <button data-sc-acao="mover" title="${IDIOMA.t("Arrastar a nuvem ativa (ou o grupo) nesta secção. Shift + arrastar roda (fatia horizontal). Setas: passos de 1 cm (Shift 1 mm).")}">${IDIOMA.t("✥ Mover aqui")}</button>
        <button data-sc-acao="dist" title="${IDIOMA.t("Pintar a nuvem ativa (ou o grupo) pela distância à referência mais próxima nesta secção")}">${IDIOMA.t("Cor pela distância")}</button>
        <select data-sc-lim title="${IDIOMA.t("Limite da escala de cores")}">${[0.01, 0.02, 0.05, 0.1, 0.2].map((v) => `<option value="${v}"${v === st.limite ? " selected" : ""}>${IDIOMA.t("{n} cm", { n: fmt(v * 100, 0) })}</option>`).join("")}</select>
        <span class="sc-sep"></span>
        <button data-sc-acao="enquadrar" title="${IDIOMA.t("Ver tudo")}">⤢</button><button data-sc-acao="reler" title="${IDIOMA.t("Ler outra vez")}">↻</button><button data-sc-acao="fechar" title="${IDIOMA.t("Fechar")}">✕</button></div>
      <div id="sc-area"><canvas id="sc-tela" tabindex="0"></canvas><div id="sc-leg"></div></div><div id="sc-info"></div>`;
    document.body.appendChild(j);
    j.querySelector("#sc-topo").addEventListener("click", cliqueTopo);
    j.querySelector("[data-sc-lim]").addEventListener("change", (e) => { st.limite = Number(e.target.value); calcularDistancias(); desenharSec(); });
    el("sc-leg").addEventListener("change", (e) => { const n = e.target.dataset.nuvem; if (!n) return; if (e.target.checked) st.escondidas.delete(n); else st.escondidas.add(n); desenharSec(); });
    // arrastar a janela pelo topo
    let mv = null;
    el("sc-topo").addEventListener("mousedown", (e) => { if (e.target.closest("button, select")) return; const r = j.getBoundingClientRect(); mv = { x: e.clientX - r.left, y: e.clientY - r.top }; e.preventDefault(); });
    window.addEventListener("mousemove", (e) => { if (!mv) return; j.style.left = Math.max(0, e.clientX - mv.x) + "px"; j.style.top = Math.max(0, e.clientY - mv.y) + "px"; j.style.bottom = "auto"; });
    window.addEventListener("mouseup", () => { mv = null; });
    new ResizeObserver(() => desenharSec()).observe(el("sc-area"));
    ligarTela();
    atualizarTitulo();
  }
  function atualizarTitulo() {
    const s = st.sec;
    if (!s) return;
    el("sc-titulo").textContent = s.tipo === "vertical" ? IDIOMA.t("Secção vertical · {e} cm", { e: fmt(s.esp * 100, 0) })
      : IDIOMA.t("Fatia horizontal · cota {z} · {e} cm", { z: fmt((s.z0 + s.z1) / 2, 2), e: fmt((s.z1 - s.z0) * 100, 0) });
    for (const b of el("sc-topo").querySelectorAll("[data-sc-acao]")) b.classList.toggle("sc-on", b.dataset.scAcao === st.modo || (b.dataset.scAcao === "dist" && st.corDist));
  }
  function estado(t) { const i = el("sc-info"); if (i) i.textContent = t; }
  function cliqueTopo(e) {
    const b = e.target.closest("[data-sc-acao]");
    if (!b) return;
    const a = b.dataset.scAcao, s = st.sec;
    if (a === "fechar") { el("sc-janela").style.display = "none"; st.sec = null; st.dados = null; R().desenhar(); return; }
    if (a === "ver" || a === "medir" || a === "mover") { st.modo = a; st.medida = []; el("sc-tela").style.cursor = a === "ver" ? "grab" : a === "mover" ? "move" : "crosshair"; }
    if (a === "dist") { st.corDist = !st.corDist; calcularDistancias(); }
    if (a === "enquadrar") enquadrar();
    if (a === "reler") ler();
    if ((a === "recuar" || a === "avancar") && s) {
      const k = a === "avancar" ? 1 : -1, passo = s.tipo === "vertical" ? s.esp : s.z1 - s.z0;
      if (s.tipo === "vertical") {
        const L = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]), n = [-(s.b[1] - s.a[1]) / L, (s.b[0] - s.a[0]) / L];
        s.a = [s.a[0] + n[0] * passo * k, s.a[1] + n[1] * passo * k]; s.b = [s.b[0] + n[0] * passo * k, s.b[1] + n[1] * passo * k];
      } else { s.z0 += passo * k; s.z1 += passo * k; }
      ler();
    }
    atualizarTitulo(); desenharSec();
  }

  // ---- transformação u,v ↔ ecrã
  function tamanho() { const c = el("sc-tela"), r = c.getBoundingClientRect(); return { w: Math.max(1, r.width), h: Math.max(1, r.height) }; }
  function enquadrar() {
    if (!st.dados) return;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const d of st.dados) for (let i = 0; i < d.uv.length; i += 2) { const u = d.uv[i], v = d.uv[i + 1]; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
    if (!isFinite(u0)) { const s = st.sec; u0 = 0; u1 = s.tipo === "vertical" ? Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) : s.caixa[2] - s.caixa[0]; v0 = 0; v1 = 10; }
    const { w, h } = tamanho();
    st.vista = { s: Math.min((w - 20) / Math.max(u1 - u0, 0.1), (h - 20) / Math.max(v1 - v0, 0.1)), cu: (u0 + u1) / 2, cv: (v0 + v1) / 2 };
    desenharSec();
  }
  const paraEcra = (u, v) => { const { w, h } = tamanho(), V = st.vista; return [w / 2 + (u - V.cu) * V.s, h / 2 - (v - V.cv) * V.s]; };
  const deEcra = (x, y) => { const { w, h } = tamanho(), V = st.vista; return [V.cu + (x - w / 2) / V.s, V.cv - (y - h / 2) / V.s]; };

  // ---- desenho (ImageData: rápido com centenas de milhares de pontos)
  function doCorpo() { const a = R().ativa(); return new Set(a ? R().membrosDe(a) : []); }
  function desenharSec() {
    const c = el("sc-tela");
    if (!c || !st.vista) return;
    const { w, h } = tamanho(), dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext("2d"), W = c.width, H = c.height;
    const img = g.createImageData(W, H), px = img.data;
    for (let i = 0; i < px.length; i += 4) { px[i] = 21; px[i + 1] = 25; px[i + 2] = 29; px[i + 3] = 255; }
    const corpo = doCorpo(), V = st.vista, s = V.s * dpr, ox = W / 2 - V.cu * s, oy = H / 2 + V.cv * s, raio = dpr > 1.5 ? 2 : 1;
    const ponto = (x, y, r, gg, b) => {
      for (let dy = 0; dy < raio; dy++) for (let dx = 0; dx < raio; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const k = (yy * W + xx) * 4; px[k] = r; px[k + 1] = gg; px[k + 2] = b;
      }
    };
    const ordem = (st.dados || []).filter((d) => !st.escondidas.has(d.nuvem)).sort((a, b) => corpo.has(a.nuvem) - corpo.has(b.nuvem));   // a ativa por cima
    for (const d of ordem) {
      const mov = corpo.has(d.nuvem) && st.desvio, uv = d.uv;
      let [r, gg, b] = st.corDist && !corpo.has(d.nuvem) ? [120, 126, 132] : d.cor;
      const ca = mov ? Math.cos(st.desvio.ang) : 1, sa = mov ? Math.sin(st.desvio.ang) : 0;
      for (let i = 0, j = 0; i < uv.length; i += 2, j++) {
        let u = uv[i], v = uv[i + 1];
        if (mov) {
          if (st.desvio.ang) { const du = u - st.desvio.cu, dv = v - st.desvio.cv; u = st.desvio.cu + du * ca - dv * sa; v = st.desvio.cv + du * sa + dv * ca; }
          u += st.desvio.du; v += st.desvio.dv;
        }
        if (st.corDist && d.dist) { const c3 = rampa(d.dist[j]); r = c3[0]; gg = c3[1]; b = c3[2]; }
        ponto(Math.round(ox + u * s), Math.round(oy - v * s), r, gg, b);
      }
    }
    g.putImageData(img, 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    reguas(g, w, h);
    if (st.medida.length) {
      const [a, b] = st.medida.map((p) => paraEcra(p.u, p.v));
      g.strokeStyle = "#f2c200"; g.fillStyle = "#f2c200"; g.lineWidth = 1.5;
      for (const p of [a, b].filter(Boolean)) { g.beginPath(); g.arc(p[0], p[1], 4, 0, Math.PI * 2); g.fill(); }
      if (b) {
        g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
        const m = st.medida, du = m[1].u - m[0].u, dv = m[1].v - m[0].v;
        const t = `${fmt(Math.hypot(du, dv) * 100, 1)} cm  (${st.sec.tipo === "vertical" ? "ao longo" : "ΔE"} ${fmt(du * 100, 1)} · ${st.sec.tipo === "vertical" ? "ΔZ" : "ΔN"} ${fmt(dv * 100, 1)})`;
        g.font = '600 12px "Segoe UI", sans-serif'; g.lineWidth = 3; g.strokeStyle = "rgba(0,0,0,.8)";
        g.strokeText(t, (a[0] + b[0]) / 2 + 8, (a[1] + b[1]) / 2 - 8); g.fillText(t, (a[0] + b[0]) / 2 + 8, (a[1] + b[1]) / 2 - 8);
      }
    }
    if (st.desvio) {
      const t = `${st.sec.tipo === "vertical" ? "ao longo" : "E"} ${fmt(st.desvio.du * 100, 1)} cm · ${st.sec.tipo === "vertical" ? "Z" : "N"} ${fmt(st.desvio.dv * 100, 1)} cm` +
                (st.desvio.ang ? ` · ${fmt((st.desvio.ang * 180) / Math.PI, 3)}°` : "");
      g.font = '600 13px "Segoe UI", sans-serif'; g.fillStyle = "#f2c200"; g.fillText(t, 10, h - 10);
    }
  }
  function reguas(g, w, h) {                                        // escala gráfica no canto
    const V = st.vista, alvo = 100 / V.s, pot = Math.pow(10, Math.floor(Math.log10(alvo)));
    const passo = [1, 2, 5, 10].map((k) => k * pot).find((v) => v >= alvo) || pot * 10, comp = passo * V.s;
    g.strokeStyle = "#e6e8ea"; g.lineWidth = 2; g.beginPath(); g.moveTo(10, 14); g.lineTo(10 + comp, 14); g.stroke();
    g.font = '11px "Segoe UI", sans-serif'; g.fillStyle = "#e6e8ea";
    g.fillText(passo >= 1 ? `${fmt(passo, passo < 10 ? 1 : 0)} m` : `${fmt(passo * 100, passo < 0.1 ? 1 : 0)} cm`, 14 + comp, 18);
  }
  function legenda() {
    const l = el("sc-leg");
    if (!l || !st.dados) return;
    const corpo = doCorpo();
    l.innerHTML = st.dados.map((d) => `<label title="${esc(d.nuvem)}"><input type="checkbox" data-nuvem="${esc(d.nuvem)}" ${st.escondidas.has(d.nuvem) ? "" : "checked"}>
      <span style="color:rgb(${d.cor.join(",")})">■</span> ${esc(R().limpo(d.nuvem))}${corpo.has(d.nuvem) ? " ✥" : ""} <span style="color:#8b949c">${(d.uv.length / 2).toLocaleString("pt-PT")}</span></label>`).join("") +
      (st.corDist && st.stats ? `<div style="margin-top:4px;border-top:1px solid #3a434b;padding-top:3px">${IDIOMA.t("Distância (✥ → outras)")}<br>${IDIOMA.t("mediana")} <b>${IDIOMA.t("{n} cm", { n: fmt(st.stats.mediana * 100, 1) })}</b> ${IDIOMA.t("· 90% {n} cm", { n: fmt(st.stats.p90 * 100, 1) })}<br>${fmt(st.stats.dentro * 100, 0)}% a menos de ${fmt(st.limite * 100, 0)} cm
        <div style="height:8px;margin-top:3px;background:linear-gradient(90deg,rgb(40,200,90),rgb(240,210,40),rgb(235,60,50))"></div></div>` : "");
  }

  // ---- distâncias (nuvem ativa / grupo → as outras, no plano da secção)
  function rampa(d) {
    if (!(d >= 0)) return [90, 40, 40];
    const t = Math.min(d / st.limite, 1);
    return t < 0.5 ? [Math.round(40 + 400 * t), Math.round(200 + 20 * t), Math.round(90 - 100 * t)]
                   : [Math.round(240 - 10 * (t - 0.5)), Math.round(210 - 300 * (t - 0.5)), Math.round(40 + 20 * (t - 0.5))];
  }
  function calcularDistancias() {
    st.stats = null;
    if (!st.dados) return;
    for (const d of st.dados) d.dist = null;
    if (!st.corDist) { legenda(); return; }
    const corpo = doCorpo(), refs = st.dados.filter((d) => !corpo.has(d.nuvem) && !st.escondidas.has(d.nuvem)), movs = st.dados.filter((d) => corpo.has(d.nuvem));
    if (!refs.length || !movs.length) { estado(IDIOMA.t("Para a cor pela distância: a nuvem ativa (ou o grupo) e pelo menos outra têm de estar na secção.")); legenda(); return; }
    const cel = Math.max(st.limite, 0.005), grelha = new Map(), k = (i, j) => i * 1000003 + j;
    for (const d of refs) for (let i = 0; i < d.uv.length; i += 2) {
      const key = k(Math.floor(d.uv[i] / cel), Math.floor(d.uv[i + 1] / cel));
      let a = grelha.get(key); if (!a) grelha.set(key, (a = [])); a.push(d.uv[i], d.uv[i + 1]);
    }
    const todas = [];
    for (const d of movs) {
      const n = d.uv.length / 2, dist = new Float32Array(n);
      for (let p = 0; p < n; p++) {
        const u = d.uv[2 * p], v = d.uv[2 * p + 1], ci = Math.floor(u / cel), cj = Math.floor(v / cel);
        let m2 = Infinity;
        for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
          const a = grelha.get(k(ci + di, cj + dj));
          if (!a) continue;
          for (let q = 0; q < a.length; q += 2) { const x = a[q] - u, y = a[q + 1] - v, d2 = x * x + y * y; if (d2 < m2) m2 = d2; }
        }
        dist[p] = m2 === Infinity ? -1 : Math.sqrt(m2);
        if (dist[p] >= 0) todas.push(dist[p]);
      }
      d.dist = dist;
    }
    if (todas.length) {
      todas.sort((a, b) => a - b);
      st.stats = { mediana: todas[Math.floor(todas.length / 2)], p90: todas[Math.floor(todas.length * 0.9)], dentro: todas.filter((x) => x <= st.limite).length / todas.length };
    }
    legenda();
  }

  // ---- rato e teclado na janela
  function maisProximo(x, y) {
    let melhor = null, dm = 10 * 10;
    for (const d of st.dados || []) {
      if (st.escondidas.has(d.nuvem)) continue;
      for (let i = 0; i < d.uv.length; i += 2) { const [sx, sy] = paraEcra(d.uv[i], d.uv[i + 1]), d2 = (sx - x) ** 2 + (sy - y) ** 2; if (d2 < dm) { dm = d2; melhor = { u: d.uv[i], v: d.uv[i + 1] }; } }
    }
    return melhor;
  }
  function ligarTela() {
    const c = el("sc-tela");
    const pos = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener("wheel", (e) => {
      if (!st.vista) return;
      e.preventDefault();
      const [x, y] = pos(e), [u, v] = deEcra(x, y), f = Math.exp(-e.deltaY * 0.0015);
      st.vista.s = Math.min(Math.max(st.vista.s * f, 0.05), 20000);
      const [u2, v2] = deEcra(x, y); st.vista.cu += u - u2; st.vista.cv += v - v2;
      desenharSec();
    }, { passive: false });
    c.addEventListener("mousedown", (e) => {
      if (!st.vista) return;
      c.focus();
      const [x, y] = pos(e);
      if (e.button === 1 || e.button === 2 || st.modo === "ver") { st.arrasto = { tipo: "vista", x0: x, y0: y, cu: st.vista.cu, cv: st.vista.cv }; c.style.cursor = "grabbing"; return; }
      if (st.modo === "medir") {
        const p = maisProximo(x, y) || (([u, v]) => ({ u, v }))(deEcra(x, y));
        st.medida = st.medida.length >= 2 ? [p] : [...st.medida, p];
        desenharSec(); return;
      }
      if (st.modo === "mover") {
        if (!R().ativa()) return estado(IDIOMA.t("Escolha primeiro a nuvem (ou o grupo) a acertar no painel."));
        const [u, v] = deEcra(x, y), c0 = centroSec();
        st.arrasto = { tipo: "mover", u0: u, v0: v, rodar: e.shiftKey && st.sec.tipo === "horizontal", a0: Math.atan2(v - c0[1], u - c0[0]), c0 };
        st.desvio = { du: 0, dv: 0, ang: 0, cu: c0[0], cv: c0[1] };
      }
    });
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    window.addEventListener("mousemove", (e) => {
      const a = st.arrasto;
      if (!a) return;
      const [x, y] = pos(e);
      if (a.tipo === "vista") { st.vista.cu = a.cu - (x - a.x0) / st.vista.s; st.vista.cv = a.cv + (y - a.y0) / st.vista.s; desenharSec(); return; }
      const [u, v] = deEcra(x, y);
      if (a.rodar) st.desvio.ang = Math.atan2(v - a.c0[1], u - a.c0[0]) - a.a0;
      else { st.desvio.du = u - a.u0; st.desvio.dv = v - a.v0; }
      desenharSec();
    });
    window.addEventListener("mouseup", () => {
      const a = st.arrasto;
      if (!a) return;
      st.arrasto = null;
      c.style.cursor = st.modo === "ver" ? "grab" : st.modo === "mover" ? "move" : "crosshair";
      if (a.tipo === "mover") aplicarDesvio();
    });
    c.addEventListener("keydown", (e) => {
      if (st.modo !== "mover" || !st.sec || !R().ativa()) return;
      const p = e.shiftKey ? 0.001 : 0.01, m = { ArrowLeft: [-p, 0], ArrowRight: [p, 0], ArrowUp: [0, p], ArrowDown: [0, -p] }[e.key];
      if (!m) return;
      e.preventDefault(); e.stopPropagation();
      st.desvio = { du: m[0], dv: m[1], ang: 0, cu: 0, cv: 0 };
      aplicarDesvio();
    });
  }
  function centroSec() {                                            // centro do grupo ativo nas coordenadas u,v da secção
    const c = R().centroCorpo(R().ativa()), s = st.sec;
    if (s.tipo === "horizontal") return [c[0] - s.caixa[0], c[1] - s.caixa[1]];
    const L = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]), d = [(s.b[0] - s.a[0]) / L, (s.b[1] - s.a[1]) / L];
    return [(c[0] - s.a[0]) * d[0] + (c[1] - s.a[1]) * d[1], c[2]];
  }
  function aplicarDesvio() {
    const x = st.desvio, s = st.sec;
    if (!x || (!x.du && !x.dv && !x.ang)) { st.desvio = null; desenharSec(); return; }
    let D;
    if (s.tipo === "vertical") {
      const L = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]), d = [(s.b[0] - s.a[0]) / L, (s.b[1] - s.a[1]) / L];
      D = G.translacao(d[0] * x.du, d[1] * x.du, x.dv);
    } else {
      D = G.translacao(x.du, x.dv, 0);
      if (x.ang) { const c = R().centroCorpo(R().ativa()); D = G.mult(D, G.rodarZ((x.ang * 180) / Math.PI, c)); }
    }
    // a pré-visualização fica até chegar a leitura nova (a chave das matrizes muda e relê)
    R().corrigir(D, (s.tipo === "vertical" ? IDIOMA.t("Movido na secção: ao longo {du} cm · Z {dv} cm", { du: fmt(x.du * 100, 1), dv: fmt(x.dv * 100, 1) })
                      : IDIOMA.t("Movido na secção: E {du} cm · N {dv} cm", { du: fmt(x.du * 100, 1), dv: fmt(x.dv * 100, 1) })) +
                    (x.ang ? ` · ${fmt((x.ang * 180) / Math.PI, 3)}°` : "") + ". " + IDIOMA.t("Desfazer volta atrás."));
  }

  /* ================================================================ linha / caixa da secção no 3D */
  function desenharTela() {
    requestAnimationFrame(desenharTela);
    let tela = el("sc-tela3d");
    const area = el("potree_render_area");
    if (!area) return;
    if (!tela) { tela = document.createElement("canvas"); tela.id = "sc-tela3d"; tela.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:6"; area.appendChild(tela); }
    const r = area.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, g = tela.getContext("2d");
    if (tela.width !== Math.round(r.width * dpr) || tela.height !== Math.round(r.height * dpr)) { tela.width = Math.round(r.width * dpr); tela.height = Math.round(r.height * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, r.width, r.height);
    const s = st.sec, def = st.definir && st.definir.cliques.length ? st.definir.cliques : null;
    if (!s && !def) return;
    const cam = viewer.scene.getActiveCamera(), V = cam.position.constructor, v = new V();
    const z = R().ativa() ? R().centroCorpo(R().ativa())[2] : 0;
    const ecra = (p) => { v.set(p[0], p[1], p[2] ?? z).project(cam); return v.z < -1 || v.z > 1 ? null : [(v.x + 1) / 2 * r.width, (1 - v.y) / 2 * r.height]; };
    g.strokeStyle = "#f2c200"; g.lineWidth = 2; g.setLineDash([6, 4]);
    const linha = (ps) => { const q = ps.map(ecra); if (q.some((x) => !x)) return; g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke(); };
    if (def) { const p = ecra(def[0]); if (p) { g.beginPath(); g.arc(p[0], p[1], 5, 0, Math.PI * 2); g.stroke(); } }
    else if (s.tipo === "vertical") linha([s.a, s.b]);
    else linha([[s.caixa[0], s.caixa[1], s.z0], [s.caixa[2], s.caixa[1], s.z0], [s.caixa[2], s.caixa[3], s.z0], [s.caixa[0], s.caixa[3], s.z0], [s.caixa[0], s.caixa[1], s.z0]]);
    g.setLineDash([]);
  }

  function esperar() {
    if (window.viewer && window.REGISTO && window.REGISTO.mensagem && G && el("potree_render_area")) { ligarRato(); requestAnimationFrame(desenharTela); }
    else setTimeout(esperar, 300);
  }
  esperar();
  // a ativa muda → a opacidade e a cor pela distância acompanham
  let ativaAntes = null;
  setInterval(() => {
    const a = window.REGISTO && window.REGISTO.ativa ? window.REGISTO.ativa() : null;
    if (a !== ativaAntes) { ativaAntes = a; if (st.aparencia) aplicarAparencia(); if (st.corDist) { calcularDistancias(); desenharSec(); } else legenda(); }
  }, 500);

  window.REGISTO_SECCAO = { blocoHtml, acao, alterar, st, abrir, ler };
})();
