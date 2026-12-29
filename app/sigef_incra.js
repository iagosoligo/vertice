// sigef_incra.js — Separador SIGEF: fundo de satélite e pesquisa de parcelas certificadas no INCRA (sigef_incra.py).
//   - Satélite: mosaicos da Esri postos no sistema do projeto com os polinómios de /api/plano/geo (os mesmos do
//     fundo da Fotogrametria, voo_plano.js); por baixo do desenho, um pouco escurecido.
//   - Pesquisa: código do imóvel (SNCR), código da parcela (certificação), matrícula, nome do imóvel ou "lat, lon";
//     ao escolher um resultado, o mapa vai lá e baixa as certificadas à volta (1 km). Funciona sem pontos nem parcelas:
//     num projeto vazio, o servidor passa o sistema para o UTM SIRGAS 2000 do sítio.
//   - "Certificadas nesta área": baixa as parcelas da vista do mapa e junta-as às que o projeto já tem.
// Textos em português do Brasil (o público do SIGEF). Usa window.SIGEF_PAGINA (sigef.js).
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const P = () => window.SIGEF_PAGINA;

  /* ---------------------------------------------------------------- fundo de satélite */
  const URL_SAT = (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
  const CREDITO = IDIOMA.t("Imagens © Esri, Maxar, Earthstar Geographics");
  const LOCALE = ["en", "es"].includes(IDIOMA.atual) ? IDIOMA.locale : "pt-BR";
  let ligado = false;
  try { ligado = localStorage.getItem("sigef_satelite") === "1"; } catch (e) { /* nada */ }
  let geo = null, aPedir = false;
  const cache = new Map();
  const termos = (u, v) => [1, u, v, u * u, u * v, v * v, u ** 3, u * u * v, u * v * v, v ** 3];
  const soma = (c, t) => c.reduce((s, ci, i) => s + ci * t[i], 0);
  const paraLL = (x, y) => { const t = termos((x - geo.x0) / 10000, (y - geo.y0) / 10000); return [geo.lon0 + soma(geo.para_ll[0], t), geo.lat0 + soma(geo.para_ll[1], t)]; };
  const paraXY = (lon, lat) => { const t = termos((lon - geo.lon0) * 10, (lat - geo.lat0) * 10); return [geo.x0 + soma(geo.para_xy[0], t), geo.y0 + soma(geo.para_xy[1], t)]; };

  async function referencia(x, y) {
    if (aPedir) return;
    aPedir = true;
    try {
      const r = await fetch(`/api/plano/geo?projeto=${encodeURIComponent(P().pid)}&x=${x}&y=${y}`).then((r) => r.json());
      if (r.ok) { geo = r; P().desenhar(); }
    } catch (e) { /* sem servidor: sem fundo */ } finally { aPedir = false; }
  }
  function mosaico(z, x, y) {
    const k = `${z}/${x}/${y}`;
    let img = cache.get(k);
    if (!img) {
      img = new Image();
      img.onload = () => P().desenhar();
      img.src = URL_SAT(z, x, y);
      cache.set(k, img);
      if (cache.size > 600) cache.delete(cache.keys().next().value);
    }
    return img.complete && img.naturalWidth ? img : null;
  }
  function desenharFundo(ctx) {
    const cred = $("#credito-sat");
    if (cred) cred.textContent = ligado ? CREDITO : "";
    const p = P();
    if (!ligado || !p) return;
    const W = p.largura(), H = p.altura();
    if (!W || !H) return;
    const [cx, cy] = p.terreno(W / 2, H / 2);
    if (!geo || Math.hypot(cx - geo.x0, cy - geo.y0) > 10000) { referencia(cx, cy); if (!geo) return; }   // polinómios válidos ±15 km
    const cantos = [[0, 0], [W, 0], [0, H], [W, H]].map(([a, b]) => paraLL(...p.terreno(a, b)));
    const lons = cantos.map((c) => c[0]), lats = cantos.map((c) => c[1]);
    if (lats.some((v) => !Number.isFinite(v) || Math.abs(v) > 85)) return;
    const latm = (Math.min(...lats) + Math.max(...lats)) / 2;
    const mpp = 1 / p.escala() / (window.devicePixelRatio || 1);
    let z = Math.round(Math.log2(156543.034 * Math.cos(latm * Math.PI / 180) / mpp));
    z = Math.max(2, Math.min(19, z));
    const n = 2 ** z;
    const tx = (lon) => Math.floor((lon + 180) / 360 * n);
    const ty = (lat) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n); };
    const x0 = tx(Math.min(...lons)), x1 = tx(Math.max(...lons)), y0 = ty(Math.max(...lats)), y1 = ty(Math.min(...lats));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 150) return;               // vista enorme: não carregar centenas de mosaicos
    const lonDe = (x) => x / n * 360 - 180;
    const latDe = (y) => { const r = Math.PI - 2 * Math.PI * y / n; return 180 / Math.PI * Math.atan(0.5 * (Math.exp(r) - Math.exp(-r))); };
    const base = ctx.getTransform();
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const img = mosaico(z, x, y);
      if (!img) continue;
      const a = p.ecra(...paraXY(lonDe(x), latDe(y))), b = p.ecra(...paraXY(lonDe(x + 1), latDe(y))), c = p.ecra(...paraXY(lonDe(x), latDe(y + 1)));
      ctx.setTransform(base.multiply(new DOMMatrix([(b[0] - a[0]) / 256, (b[1] - a[1]) / 256, (c[0] - a[0]) / 256, (c[1] - a[1]) / 256, a[0], a[1]])));
      ctx.drawImage(img, -0.4, -0.4, 256.8, 256.8);                  // um pouco a mais: sem frestas entre mosaicos
    }
    ctx.setTransform(base);
    ctx.fillStyle = "rgba(18,22,26,.30)";                            // escurecer um pouco: o desenho lê-se melhor
    ctx.fillRect(0, 0, W, H);
  }
  window.SIGEF_FUNDO = { desenhar: desenharFundo, esquecer() { geo = null; } };

  /* ---------------------------------------------------------------- pesquisa */
  let resultados = [], aPesquisar = false;
  function caixaPesquisa() {
    const caixa = document.createElement("div");
    caixa.className = "sobre-mapa"; caixa.id = "pesquisa-incra";
    caixa.innerHTML = `
      <form id="pi-form" autocomplete="off">
        <input id="pi-texto" type="search" placeholder="${IDIOMA.t("Pesquisar no INCRA: SNCR, nome, matrícula, link ou lat, lon")}" title="${IDIOMA.t("Código do imóvel (SNCR, 13 algarismos), código da parcela (certificação) ou o link dela no SIGEF, matrícula, parte do nome do imóvel ou uma coordenada {coord}", { coord: "&quot;-22.27, -46.63&quot;" })}">
        <button class="mini" type="submit" id="pi-ir">${IDIOMA.t("Pesquisar")}</button>
      </form>
      <button class="mini fantasma" id="pi-area" title="${IDIOMA.t("Baixar do INCRA as parcelas certificadas da área à vista (até uns 50 km de lado)")}">${IDIOMA.t("Certificadas nesta área")}</button>
      <div id="pi-res" hidden></div>`;
    // a barra de ferramentas e a pesquisa lado a lado; num mapa estreito a pesquisa passa para baixo
    const topo = document.createElement("div"); topo.id = "topo-mapa";
    const barra = $("#barra-mapa");
    barra.before(topo); topo.append(barra, caixa);
    // o mapa começa por baixo da barra, com a altura que ela tiver (uma ou duas linhas)
    const acertar = () => { topo.parentElement.style.setProperty("--topo-h", topo.offsetHeight + "px"); };   // (o mapa redesenha-se sozinho quando muda de tamanho)
    new ResizeObserver(acertar).observe(topo); acertar();
    $("#pi-form").onsubmit = (e) => { e.preventDefault(); pesquisar(); };
    $("#pi-area").onclick = baixarVista;
    $("#pi-texto").addEventListener("keydown", (e) => { if (e.key === "Escape") { $("#pi-res").hidden = true; e.stopPropagation(); } });
    // as teclas da página (N, C, Ctrl+Z...) não podem disparar enquanto se escreve
    caixa.addEventListener("keydown", (e) => e.stopPropagation());
  }
  function mostrarResultados(r) {
    const el = $("#pi-res");
    el.hidden = false;
    if (!r.resultados.length) { el.innerHTML = `<div class="pi-vazio">${esc(IDIOMA.t("Nada encontrado ({tipo}).", { tipo: r.tipo }))}</div>`; return; }
    el.innerHTML = `<div class="pi-cab">${esc(IDIOMA.t("{n} resultado(s) por {tipo}", { n: r.resultados.length + (r.mais ? "+" : ""), tipo: r.tipo }))}${r.mais ? " · " + IDIOMA.t("refine a pesquisa") : ""}</div>`
      + r.resultados.map((x, i) => `<button type="button" class="pi-item" data-i="${i}"><b>${esc(x.nome)}</b>
        <span>${esc([x.municipio, x.area_ha != null ? Number(x.area_ha).toLocaleString(LOCALE, { maximumFractionDigits: 4 }) + " ha" : "", x.matricula && `Mat. ${x.matricula}`, x.codigo_imovel && `SNCR ${x.codigo_imovel}`, x.status].filter(Boolean).join(" · "))}</span></button>`).join("");
    for (const b of el.querySelectorAll(".pi-item")) b.onclick = () => irPara(resultados[Number(b.dataset.i)]);
  }
  async function pesquisar() {
    const texto = $("#pi-texto").value.trim();
    if (!texto || aPesquisar) return;
    aPesquisar = true; $("#pi-ir").disabled = true; $("#pi-ir").textContent = "…";
    try {
      const r = await P().pedir("/api/sigef/incra/pesquisar", { projeto: P().pid, texto });
      if (r.aviso) { P().aviso(r.aviso, "ok"); window.SIGEF_FUNDO.esquecer(); }
      if (r.tipo === "ponto") {
        $("#pi-res").hidden = true;
        const [x, y] = r.ponto;
        P().origem(x, y);
        P().enquadrar([[x - 400, y - 400], [x + 400, y + 400]]);
        await baixar([x, y, x, y], 1000, false);
        return;
      }
      resultados = r.resultados; mostrarResultados(r);
    } catch (e) { P().aviso(e.message, "erro"); } finally { aPesquisar = false; $("#pi-ir").disabled = false; $("#pi-ir").textContent = IDIOMA.t("Pesquisar"); }
  }
  async function irPara(x) {
    $("#pi-res").hidden = true;
    const [x0, y0, x1, y1] = x.caixa;
    P().origem((x0 + x1) / 2, (y0 + y1) / 2);
    P().enquadrar([[x0, y0], [x1, y1]]);
    await baixar(x.caixa, 1000, true);
    if (x.parcela_codigo) P().selecionarCert(x.parcela_codigo);
  }
  async function baixar(caixa, margem, calado) {
    const b = $("#pi-area"); b.disabled = true;
    P().aviso(IDIOMA.t("Baixando as parcelas certificadas do INCRA…"));
    try {
      const r = await P().pedir("/api/sigef/incra/baixar-area", { projeto: P().pid, caixa, margem });
      await P().carregarCert();
      if (!calado || !r.baixadas) P().aviso(r.baixadas ? IDIOMA.t("{n} parcelas certificadas na área ({novas} novas; {total} no projeto).", { n: r.baixadas.toLocaleString(LOCALE), novas: r.novas, total: r.total.toLocaleString(LOCALE) })
        : IDIOMA.t("O INCRA não tem parcelas certificadas (SIGEF) nesta área."), "ok");
    } catch (e) { P().aviso(e.message, "erro"); } finally { b.disabled = false; }
  }
  function baixarVista() {
    const p = P(), W = p.largura(), H = p.altura();
    const [x0, y1] = p.terreno(0, 0), [x1, y0] = p.terreno(W, H);
    baixar([x0, y0, x1, y1], 0, false);
  }

  /* ---------------------------------------------------------------- arranque */
  function arrancar() {
    if (!P() || !$("#mapa-caixa")) return;
    caixaPesquisa();
    const c = $("#c-satelite");
    if (c) {
      c.checked = ligado;
      c.onchange = () => { ligado = c.checked; try { localStorage.setItem("sigef_satelite", ligado ? "1" : "0"); } catch (e) { /* nada */ } P().desenhar(); };
    }
    if (ligado) P().desenhar();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", arrancar); else arrancar();
})();
