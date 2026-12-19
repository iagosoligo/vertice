// topo_satelite.js — Gabinete: imagem de satélite por baixo do desenho (e da ortofoto, se houver).
// Mosaicos da Esri (World Imagery) postos no sistema do projeto com os polinómios de /api/plano/geo (os mesmos do
// fundo da Fotogrametria e do SIGEF): sem bibliotecas de projeções. Só num projeto (é preciso o EPSG dele).
// Opções no separador Terreno → Ver (secção "Satélite"): ligar e opacidade; ficam guardadas neste computador.
// Desenha-se no ecrã a cada pintura, antes da ortofoto (topo.html chama window.desenharFundoSatelite).
(function () {
  "use strict";
  if (typeof CTX === "undefined" || !CTX?.projeto) return;
  const URL_SAT = (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
  const CREDITO = IDIOMA.t("Imagens © Esri, Maxar, Earthstar Geographics");
  const CHAVE = "gabinete_satelite";
  let opc = { ligado: false, opacidade: 70 };
  try { Object.assign(opc, JSON.parse(localStorage.getItem(CHAVE) || "{}")); } catch (e) { /* nada */ }
  const guardar = () => { try { localStorage.setItem(CHAVE, JSON.stringify(opc)); } catch (e) { /* nada */ } };

  let geo = null, aPedir = false, falhou = false;
  const cache = new Map();
  const termos = (u, v) => [1, u, v, u * u, u * v, v * v, u ** 3, u * u * v, u * v * v, v ** 3];
  const soma = (c, t) => c.reduce((s, ci, i) => s + ci * t[i], 0);
  const paraLL = (x, y) => { const t = termos((x - geo.x0) / 10000, (y - geo.y0) / 10000); return [geo.lon0 + soma(geo.para_ll[0], t), geo.lat0 + soma(geo.para_ll[1], t)]; };
  const paraXY = (lon, lat) => { const t = termos((lon - geo.lon0) * 10, (lat - geo.lat0) * 10); return [geo.x0 + soma(geo.para_xy[0], t), geo.y0 + soma(geo.para_xy[1], t)]; };
  // ecrã ↔ coordenadas absolutas do projeto (no editor são locais: x = E − S.ox)
  const absDe = (sx, sy) => { const [x, y] = paraMundo(sx, sy); return [x + S.ox, y + S.oy]; };
  const ecraDe = (e, n) => paraEcra(e - S.ox, n - S.oy);

  async function referencia(e, n) {
    if (aPedir || falhou) return;
    aPedir = true;
    try {
      const r = await fetch(`/api/plano/geo?projeto=${encodeURIComponent(CTX.projeto)}&x=${e}&y=${n}`).then((r) => r.json());
      if (r.ok) { geo = r; desenharLeve(); } else falhou = true;
    } catch (err) { falhou = true; } finally { aPedir = false; }
  }
  function mosaico(z, x, y) {
    const k = `${z}/${x}/${y}`;
    let img = cache.get(k);
    if (!img) {
      img = new Image();
      img.onload = () => desenharLeve();
      img.src = URL_SAT(z, x, y);
      cache.set(k, img);
      if (cache.size > 600) cache.delete(cache.keys().next().value);
    }
    return img.complete && img.naturalWidth ? img : null;
  }

  function desenharFundoSatelite(c) {
    const cred = document.getElementById("sat-credito");
    if (cred) cred.textContent = opc.ligado ? CREDITO : "";
    if (!opc.ligado) return;
    const w = W(), h = H();
    if (!w || !h || !(S.cam.esc > 0)) return;
    const [cx, cy] = absDe(w / 2, h / 2);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    if (!geo || Math.hypot(cx - geo.x0, cy - geo.y0) > 10000) { referencia(cx, cy); if (!geo) return; }   // polinómios: ±15 km
    const cantos = [[0, 0], [w, 0], [0, h], [w, h]].map(([a, b]) => paraLL(...absDe(a, b)));
    const lons = cantos.map((q) => q[0]), lats = cantos.map((q) => q[1]);
    if (lats.some((v) => !Number.isFinite(v) || Math.abs(v) > 85)) return;
    const latm = (Math.min(...lats) + Math.max(...lats)) / 2;
    const mpp = 1 / S.cam.esc / (window.devicePixelRatio || 1);
    const z = Math.max(2, Math.min(19, Math.round(Math.log2(156543.034 * Math.cos(latm * Math.PI / 180) / mpp))));
    const n = 2 ** z;
    const tx = (lon) => Math.floor((lon + 180) / 360 * n);
    const ty = (lat) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n); };
    const x0 = tx(Math.min(...lons)), x1 = tx(Math.max(...lons)), y0 = ty(Math.max(...lats)), y1 = ty(Math.min(...lats));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 150) return;               // vista enorme: não carregar centenas de mosaicos
    const lonDe = (x) => x / n * 360 - 180;
    const latDe = (y) => { const r = Math.PI - 2 * Math.PI * y / n; return 180 / Math.PI * Math.atan(0.5 * (Math.exp(r) - Math.exp(-r))); };
    c.save();
    c.globalAlpha = opc.opacidade / 100;                            // por cima do fundo escuro: menos opacidade = mais escuro
    const base = c.getTransform();
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const img = mosaico(z, x, y);
      if (!img) continue;
      const a = ecraDe(...paraXY(lonDe(x), latDe(y))), b = ecraDe(...paraXY(lonDe(x + 1), latDe(y))), d = ecraDe(...paraXY(lonDe(x), latDe(y + 1)));
      c.setTransform(base.multiply(new DOMMatrix([(b[0] - a[0]) / 256, (b[1] - a[1]) / 256, (d[0] - a[0]) / 256, (d[1] - a[1]) / 256, a[0], a[1]])));
      c.drawImage(img, -0.4, -0.4, 256.8, 256.8);                    // um pouco a mais: sem frestas entre mosaicos
    }
    c.setTransform(base);
    c.restore();
  }

  // a secção "Satélite" no separador Ver, antes da Ortofoto
  function painel() {
    const orto = document.getElementById("btn-orto")?.closest("section");
    if (!orto || document.getElementById("sat-ligar")) return;
    const s = document.createElement("section");
    s.innerHTML = `<h2>${IDIOMA.t("Satélite")}</h2>
      <div class="opcao"><input type="checkbox" id="sat-ligar" ${opc.ligado ? "checked" : ""}><label for="sat-ligar">${IDIOMA.t("Imagem de satélite por baixo do desenho")}</label></div>
      <label for="sat-op">${IDIOMA.t("Opacidade")}</label>
      <input type="range" id="sat-op" min="20" max="100" step="5" value="${opc.opacidade}" style="width:100%">
      <p class="nota" style="margin-top:4px">${IDIOMA.t("Precisa de internet. Posta no sistema do projeto (para conferir, não para medir).")} <span id="sat-credito"></span></p>`;
    orto.before(s);
    s.querySelector("#sat-ligar").onchange = (e) => { opc.ligado = e.target.checked; falhou = false; guardar(); desenharLeve(); };
    s.querySelector("#sat-op").oninput = (e) => { opc.opacidade = +e.target.value; guardar(); desenharLeve(); };
  }

  window.desenharFundoSatelite = desenharFundoSatelite;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", painel); else painel();
})();
