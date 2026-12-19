// trajetoria_mapa.js — Registo › Trajetória: janela flutuante com os pontos da estação sobre a imagem de satélite.
// Serve para conferir o ficheiro dos pontos (caem no sítio?), saber qual alvo é qual ao marcar (clicar num ponto
// escolhe-o como "ponto da estação" do alvo que se está a marcar) e, depois de calcular, ver o caminho do scanner
// já georreferenciado por cima do satélite.
// Satélite: mosaicos da Esri postos no sistema do projeto com os polinómios de /api/plano/geo (como topo_satelite.js).
// Sem internet ou sem sistema no projeto, ficam os pontos sobre fundo liso. Lê o estado por window.TRAJETORIA.
(function () {
  "use strict";
  const PROJETO = new URLSearchParams(location.search).get("projeto");
  const URL_SAT = (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
  const CREDITO = "Imagens © Esri, Maxar, Earthstar Geographics";
  const COR = { apoio: "#ffd84d", verificacao: "#5fd3ff", livre: "#b8c0c8" };
  const T = () => window.TRAJETORIA;

  const v = { aberta: false, e: 0, n: 0, esc: 1, ajustada: false };   // centro (E, N) e escala em px por metro
  let geo = null, aPedir = false, semGeo = false;
  const cache = new Map();

  /* ---------------------------------------------------------------- janela */
  const jan = document.createElement("div");
  jan.id = "tj-mapa-janela";
  jan.hidden = true;
  jan.innerHTML = `<style>
      #tj-mapa-janela { position: fixed; left: 56px; top: 96px; width: 460px; height: 400px; min-width: 260px; min-height: 200px;
        z-index: 10006; display: flex; flex-direction: column; background: var(--superficie, #1c2126); border: 1px solid var(--linha, #3a424a);
        border-radius: 8px; box-shadow: 0 8px 28px rgba(0,0,0,.45); resize: both; overflow: hidden; }
      #tj-mapa-janela[hidden] { display: none; }
      #tj-mapa-cab { display: flex; align-items: center; gap: 8px; padding: 6px 10px; cursor: move; user-select: none;
        border-bottom: 1px solid var(--linha, #3a424a); font-size: 13px; }
      #tj-mapa-cab b { flex: 1; }
      #tj-mapa-cab button { font: inherit; }
      #tj-mapa-tela { flex: 1; display: block; width: 100%; min-height: 0; cursor: grab; background: #20262c; }
      #tj-mapa-rod { font-size: 11px; color: var(--suave, #9aa3ad); padding: 3px 10px; display: flex; gap: 10px; flex-wrap: wrap; }
      #tj-mapa-rod i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 4px; vertical-align: -1px; }
    </style>
    <div id="tj-mapa-cab"><b>${IDIOMA.t("Mapa dos pontos da estação")}</b>
      <button id="tj-mapa-ajustar" class="fantasma" title="${IDIOMA.t("Mostrar todos os pontos")}">⤢</button>
      <button id="tj-mapa-fechar" class="fantasma" title="${IDIOMA.t("Fechar")}">✕</button></div>
    <canvas id="tj-mapa-tela"></canvas>
    <div id="tj-mapa-rod"><span><i style="background:${COR.apoio}"></i>${IDIOMA.t("apoio")}</span><span><i style="background:${COR.verificacao}"></i>${IDIOMA.t("verificação")}</span>
      <span><i style="background:${COR.livre}"></i>${IDIOMA.t("por marcar")}</span><span>${IDIOMA.t("━ caminho (depois de calcular)")}</span><span id="tj-mapa-cred"></span></div>`;
  document.body.appendChild(jan);
  const tela = jan.querySelector("#tj-mapa-tela");

  function abrir() { jan.hidden = false; v.aberta = true; if (!v.ajustada) ajustar(); }
  function fechar() { jan.hidden = true; v.aberta = false; }
  jan.querySelector("#tj-mapa-fechar").onclick = fechar;
  jan.querySelector("#tj-mapa-ajustar").onclick = () => ajustar();

  // arrastar a janela pelo cabeçalho
  jan.querySelector("#tj-mapa-cab").addEventListener("mousedown", (e) => {
    if (e.target.closest("button")) return;
    const r = jan.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const mover = (m) => { jan.style.left = Math.max(0, m.clientX - dx) + "px"; jan.style.top = Math.max(0, m.clientY - dy) + "px"; };
    const largar = () => { removeEventListener("mousemove", mover); removeEventListener("mouseup", largar); };
    addEventListener("mousemove", mover); addEventListener("mouseup", largar);
    e.preventDefault();
  });

  /* ---------------------------------------------------------------- dados */
  function pontos() {
    const est = T() ? T().pontosEstacao() : [], obs = T() ? T().estado().obs : [];
    const papel = (nome) => {
      const os = obs.filter((o) => o.nome === nome);
      return !os.length ? "livre" : os.some((o) => o.papel !== "verificacao") ? "apoio" : "verificacao";
    };
    return est.map((p) => ({ nome: p.nome, E: p.E, N: p.N, papel: papel(p.nome) }));
  }
  function caminho() {                                                // o caminho do scanner com o encaixe calculado
    const e = T() ? T().estado() : null, M = e?.modelo?.M, c = T() ? T().caminhoLocal() : null;
    if (!M || !c || c.length < 2) return [];
    return c.map((p) => [M[0][0] * p[0] + M[0][1] * p[1] + M[0][2] * p[2] + M[0][3], M[1][0] * p[0] + M[1][1] * p[1] + M[1][2] * p[2] + M[1][3]]);
  }

  /* ---------------------------------------------------------------- vista */
  const W = () => tela.clientWidth, H = () => tela.clientHeight;
  const ecra = (E, N) => [W() / 2 + (E - v.e) * v.esc, H() / 2 - (N - v.n) * v.esc];
  const mundo = (sx, sy) => [v.e + (sx - W() / 2) / v.esc, v.n - (sy - H() / 2) / v.esc];
  function ajustar() {
    const xy = pontos().map((p) => [p.E, p.N]).concat(caminho());
    if (!xy.length || !W() || !H()) return;
    const es = xy.map((p) => p[0]), ns = xy.map((p) => p[1]);
    const e0 = Math.min(...es), e1 = Math.max(...es), n0 = Math.min(...ns), n1 = Math.max(...ns);
    v.e = (e0 + e1) / 2; v.n = (n0 + n1) / 2;
    v.esc = Math.min((W() - 60) / Math.max(e1 - e0, 20), (H() - 60) / Math.max(n1 - n0, 20));
    v.ajustada = true;
  }
  tela.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = tela.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const [me, mn] = mundo(sx, sy), f = Math.exp(-e.deltaY * 0.0015);
    v.esc = Math.min(200, Math.max(0.005, v.esc * f));
    const [ne, nn] = mundo(sx, sy);
    v.e += me - ne; v.n += mn - nn;
  }, { passive: false });
  tela.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    const x0 = e.clientX, y0 = e.clientY, ce = v.e, cn = v.n;
    let moveu = false;
    tela.style.cursor = "grabbing";
    const mover = (m) => {
      if (Math.hypot(m.clientX - x0, m.clientY - y0) > 3) moveu = true;
      v.e = ce - (m.clientX - x0) / v.esc; v.n = cn + (m.clientY - y0) / v.esc;
    };
    const largar = (m) => {
      removeEventListener("mousemove", mover); removeEventListener("mouseup", largar);
      tela.style.cursor = "";
      if (!moveu) clicar(m);
    };
    addEventListener("mousemove", mover); addEventListener("mouseup", largar);
    e.preventDefault();
  });
  function clicar(e) {
    const r = tela.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    let melhor = null;
    for (const p of pontos()) {
      const [px, py] = ecra(p.E, p.N), d = Math.hypot(px - sx, py - sy);
      if (d < 14 && (!melhor || d < melhor.d)) melhor = { nome: p.nome, d };
    }
    if (melhor) T().escolherPonto(melhor.nome);
  }

  /* ---------------------------------------------------------------- satélite */
  const termos = (a, b) => [1, a, b, a * a, a * b, b * b, a ** 3, a * a * b, a * b * b, b ** 3];
  const soma = (c, t) => c.reduce((s, ci, i) => s + ci * t[i], 0);
  const paraLL = (x, y) => { const t = termos((x - geo.x0) / 10000, (y - geo.y0) / 10000); return [geo.lon0 + soma(geo.para_ll[0], t), geo.lat0 + soma(geo.para_ll[1], t)]; };
  const paraXY = (lon, lat) => { const t = termos((lon - geo.lon0) * 10, (lat - geo.lat0) * 10); return [geo.x0 + soma(geo.para_xy[0], t), geo.y0 + soma(geo.para_xy[1], t)]; };
  async function referencia(e, n) {
    if (aPedir || semGeo || !PROJETO) return;
    aPedir = true;
    try {
      const r = await fetch(`/api/plano/geo?projeto=${encodeURIComponent(PROJETO)}&x=${e}&y=${n}`).then((r) => r.json());
      if (r.ok) geo = r; else semGeo = true;
    } catch (err) { semGeo = true; } finally { aPedir = false; }
  }
  function mosaico(z, x, y) {
    const k = `${z}/${x}/${y}`;
    let img = cache.get(k);
    if (!img) {
      img = new Image();
      img.src = URL_SAT(z, x, y);
      cache.set(k, img);
      if (cache.size > 400) cache.delete(cache.keys().next().value);
    }
    return img.complete && img.naturalWidth ? img : null;
  }
  function satelite(g) {
    if (!geo || Math.hypot(v.e - geo.x0, v.n - geo.y0) > 10000) { referencia(v.e, v.n); if (!geo) return false; }
    const cantos = [[0, 0], [W(), 0], [0, H()], [W(), H()]].map(([a, b]) => paraLL(...mundo(a, b)));
    const lons = cantos.map((q) => q[0]), lats = cantos.map((q) => q[1]);
    if (lats.some((x) => !Number.isFinite(x) || Math.abs(x) > 85)) return false;
    const latm = (Math.min(...lats) + Math.max(...lats)) / 2;
    const z = Math.max(2, Math.min(19, Math.round(Math.log2(156543.034 * Math.cos(latm * Math.PI / 180) * v.esc * (window.devicePixelRatio || 1)))));
    const n = 2 ** z;
    const tx = (lon) => Math.floor((lon + 180) / 360 * n);
    const ty = (lat) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n); };
    const x0 = tx(Math.min(...lons)), x1 = tx(Math.max(...lons)), y0 = ty(Math.max(...lats)), y1 = ty(Math.min(...lats));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 120) return true;
    const lonDe = (x) => x / n * 360 - 180;
    const latDe = (y) => { const r = Math.PI - 2 * Math.PI * y / n; return 180 / Math.PI * Math.atan(0.5 * (Math.exp(r) - Math.exp(-r))); };
    const base = g.getTransform();
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const img = mosaico(z, x, y);
      if (!img) continue;
      const a = ecra(...paraXY(lonDe(x), latDe(y))), b = ecra(...paraXY(lonDe(x + 1), latDe(y))), d = ecra(...paraXY(lonDe(x), latDe(y + 1)));
      g.setTransform(base.multiply(new DOMMatrix([(b[0] - a[0]) / 256, (b[1] - a[1]) / 256, (d[0] - a[0]) / 256, (d[1] - a[1]) / 256, a[0], a[1]])));
      g.drawImage(img, -0.4, -0.4, 256.8, 256.8);
    }
    g.setTransform(base);
    return true;
  }

  /* ---------------------------------------------------------------- desenho */
  function desenhar() {
    requestAnimationFrame(desenhar);
    if (!v.aberta) return;
    const dpr = window.devicePixelRatio || 1, w = W(), h = H();
    if (!w || !h) return;
    if (tela.width !== Math.round(w * dpr) || tela.height !== Math.round(h * dpr)) { tela.width = Math.round(w * dpr); tela.height = Math.round(h * dpr); }
    if (!v.ajustada) ajustar();
    const g = tela.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#20262c"; g.fillRect(0, 0, w, h);
    const comSat = satelite(g);
    jan.querySelector("#tj-mapa-cred").textContent = comSat ? CREDITO : semGeo ? IDIOMA.t("Sem satélite: o projeto não tem sistema de coordenadas.") : "";
    const cam = caminho();
    if (cam.length > 1) {
      g.beginPath();
      cam.forEach((p, i) => { const [x, y] = ecra(p[0], p[1]); i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.lineWidth = 2; g.strokeStyle = "rgba(120, 200, 255, .9)"; g.stroke();
    }
    g.font = '600 12px "Segoe UI", sans-serif'; g.textBaseline = "middle";
    for (const p of pontos()) {
      const [x, y] = ecra(p.E, p.N);
      g.beginPath(); g.arc(x, y, 5.5, 0, Math.PI * 2);
      g.fillStyle = COR[p.papel]; g.fill(); g.lineWidth = 2; g.strokeStyle = "#111"; g.stroke();
      g.lineWidth = 3; g.strokeStyle = "rgba(0,0,0,.75)"; g.strokeText(p.nome, x + 9, y);
      g.fillStyle = "#fff"; g.fillText(p.nome, x + 9, y);
    }
    // escala gráfica
    const alvo = 80 / v.esc, pot = 10 ** Math.floor(Math.log10(alvo)), m = [1, 2, 5, 10].map((k) => k * pot).filter((k) => k <= alvo).pop() || pot;
    g.fillStyle = "#fff"; g.fillRect(12, h - 14, m * v.esc, 3);
    g.font = "11px 'Segoe UI', sans-serif"; g.fillText(`${m >= 1 ? m : m.toFixed(2)} m`, 12, h - 24);
  }
  requestAnimationFrame(desenhar);

  window.TRAJETORIA_MAPA = {
    abrir, fechar, ajustar,
    estado: () => ({
      aberta: v.aberta, geo: !!geo, largura: W(), altura: H(), caminho: caminho().length,
      pontos: pontos().map((p) => { const [sx, sy] = ecra(p.E, p.N); return { nome: p.nome, papel: p.papel, sx, sy }; }),
    }),
  };
})();
