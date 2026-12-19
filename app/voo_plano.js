/* voo_plano.js — separador Fotogrametria > Planear (servidor: voo_plano.py) e mapa de fundo.
 *
 * Usa o mapa da página (cv, ctx, vista, ecra, mundo, desenhar de fotogrametria.js).
 * Fundo: mosaicos de satélite (Esri) ou mapa (OpenStreetMap), postos no sistema do projeto com os
 * polinómios que o servidor calcula (/api/plano/geo), sem bibliotecas de projeções.
 * Planear: desenhar área ou corredor, descolagem e pontos de apoio; os cálculos são todos do
 * servidor (/api/plano/calcular), para o que se vê ser o que vai para o KMZ.
 */
"use strict";

/* ================================================================ mapa de fundo */
const Fundo = (() => {
  const FONTES = {
    satelite: { url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
                max: 19, credito: "Imagens © Esri, Maxar, Earthstar Geographics" },
    mapa: { url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, max: 19, credito: IDIOMA.t("© colaboradores do OpenStreetMap") },
  };
  let fonte = (() => { try { return localStorage.getItem("vertice:fundo") ?? "satelite"; } catch { return "satelite"; } })();
  let geo = null, aPedir = false;
  const cache = new Map();
  const termos = (u, v) => [1, u, v, u * u, u * v, v * v, u ** 3, u * u * v, u * v * v, v ** 3];
  const soma = (c, t) => c.reduce((s, ci, i) => s + ci * t[i], 0);
  function paraLL(x, y) {
    const t = termos((x - geo.x0) / 10000, (y - geo.y0) / 10000);
    return [geo.lon0 + soma(geo.para_ll[0], t), geo.lat0 + soma(geo.para_ll[1], t)];
  }
  function paraXY(lon, lat) {
    const t = termos((lon - geo.lon0) * 10, (lat - geo.lat0) * 10);
    return [geo.x0 + soma(geo.para_xy[0], t), geo.y0 + soma(geo.para_xy[1], t)];
  }
  async function referencia(params) {
    if (aPedir) return null;
    aPedir = true;
    try {
      const r = await pedir("/api/plano/geo?" + Q(params || {}));
      if (r.ok) geo = r;
      return r;
    } catch { return null; } finally { aPedir = false; }
  }
  function tile(z, x, y) {
    const chave = `${fonte}/${z}/${x}/${y}`;
    let img = cache.get(chave);
    if (!img) {
      img = new Image();
      img.onload = () => desenhar();
      img.src = FONTES[fonte].url(z, x, y);
      cache.set(chave, img);
      if (cache.size > 600) cache.delete(cache.keys().next().value);
    }
    return img.complete && img.naturalWidth ? img : null;
  }
  function desenhar_() {
    $("#fundo-credito").textContent = fonte && geo ? FONTES[fonte].credito : "";
    if (!fonte || !cv.width) return;
    if (!geo) { referencia({ x: vista.cx, y: vista.cy }); return; }
    if (Math.hypot(vista.cx - geo.x0, vista.cy - geo.y0) > 10000) referencia({ x: vista.cx, y: vista.cy });
    const F = FONTES[fonte];
    const cantos = [[0, 0], [cv.width, 0], [0, cv.height], [cv.width, cv.height]].map(([a, b]) => paraLL(...mundo(a, b)));
    const lons = cantos.map((c) => c[0]), lats = cantos.map((c) => c[1]);
    const latm = (Math.min(...lats) + Math.max(...lats)) / 2;
    const mpp = 1 / vista.esc;                                     // metros por píxel do ecrã
    let z = Math.round(Math.log2(156543.034 * Math.cos(latm * Math.PI / 180) / mpp));
    z = Math.max(2, Math.min(F.max, z));
    const n = 2 ** z;
    const tx = (lon) => Math.floor((lon + 180) / 360 * n);
    const ty = (lat) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n); };
    const x0 = tx(Math.min(...lons)), x1 = tx(Math.max(...lons)), y0 = ty(Math.max(...lats)), y1 = ty(Math.min(...lats));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 120) return;               // vista enorme: não carregar centenas de mosaicos
    const lonDe = (x) => x / n * 360 - 180;
    const latDe = (y) => { const r = Math.PI - 2 * Math.PI * y / n; return 180 / Math.PI * Math.atan(0.5 * (Math.exp(r) - Math.exp(-r))); };
    ctx.save();
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const img = tile(z, x, y);
      if (!img) continue;
      const p0 = ecra(...paraXY(lonDe(x), latDe(y))), p1 = ecra(...paraXY(lonDe(x + 1), latDe(y))), p2 = ecra(...paraXY(lonDe(x), latDe(y + 1)));
      ctx.setTransform((p1[0] - p0[0]) / 256, (p1[1] - p0[1]) / 256, (p2[0] - p0[0]) / 256, (p2[1] - p0[1]) / 256, p0[0], p0[1]);
      ctx.drawImage(img, -0.4, -0.4, 256.8, 256.8);                  // um pouco a mais: sem frestas entre mosaicos
    }
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "rgba(18,22,26,.28)";                            // escurecer um pouco: o desenho lê-se melhor
    ctx.fillRect(0, 0, cv.width, cv.height);
  }
  $("#fundo").value = fonte;
  $("#fundo").onchange = () => { fonte = $("#fundo").value; try { localStorage.setItem("vertice:fundo", fonte); } catch {} desenhar(); };
  return { desenhar: desenhar_, referencia, paraLL, get geo() { return geo; } };
})();
window.Fundo = Fundo;

/* ================================================================ planeamento */
const Plano = (() => {
  let base = null;          // /api/plano/lista: drones, padrões, terrenos
  let plano = null;         // o plano aberto
  let r = null;             // o resultado do cálculo
  let ferramenta = null;    // "desenhar" | "descolagem" | "gcp" | null
  let agarrado = null;      // { tipo: "v" | "gcp" | "desc", i }
  let rato = null;          // posição do rato (mundo) para o elástico do desenho
  let tCalc = null, tGravar = null;
  let fonteCad = null;      // { origem, linhas: [{ camada, cor, pts: [[x, y]], fechada }] } para escolher a geometria
  let pairCad = null;       // a linha debaixo do rato
  const CORES = ["#4fc3f7", "#7fd18b", "#ce93d8", "#ff8a65", "#80cbc4", "#f48fb1", "#aed581"];   // missões (a área é amarela)
  const ativo = () => !document.querySelector('[role=tabpanel][data-aba="planear"]').hidden && !$("#lateral").hasAttribute("data-recolhido");
  const par = () => ({ ...(base?.padroes || {}), ...(plano?.parametros || {}) });

  /* ---------------------------------------------------------------- abrir / listar */
  async function entrar() {
    $("#plano-ferramentas").hidden = false;
    $("#vazio").hidden = true; $("#acoes-vista").hidden = false; $("#legenda").hidden = true;
    $("#cartao-foto").hidden = true;
    if (!base) {
      try { base = await pedir("/api/plano/lista?" + Q({})); } catch (e) { estado(e.message, true); return; }
      preencherDrones();
      $("#pl-terreno").innerHTML = base.terrenos.map((t) => `<option value="${esc(t.id)}">${esc(t.nome)}</option>`).join("");
      if (base.planos.length) await abrir(base.planos[0].id, true);
    }
    desenharLista();
    if (!plano) {
      const g = Fundo.geo || await Fundo.referencia({});
      if (g?.ok) { vista.cx = g.x0; vista.cy = g.y0; vista.esc = (devicePixelRatio || 1) * 0.6; $("#pl-ir").hidden = true; }
      else $("#pl-ir").hidden = false;
    }
    desenhar();
  }
  function sair() { $("#plano-ferramentas").hidden = true; usarFerramenta(null); $("#plano-dica").textContent = ""; desenharPaineis(); desenhar(); }

  function desenharLista() {
    const l = base?.planos || [];
    $("#pl-lista").innerHTML = l.length ? l.map((p) => `<div class="voo" data-pl="${esc(p.id)}" aria-current="${plano?.id === p.id}">
      <b>${esc(p.nome)}</b><small>${p.tipo === "corredor" ? "Corredor" : "Área"}${p.exportado_em ? " · exportado " + esc(p.exportado_em.replace("T", " ")) : ""}</small></div>`).join("")
      : `<p class="nota">${IDIOMA.t("Ainda não há planos. Escolha \"Nova área\" ou \"Novo corredor\" e desenhe no mapa.")}</p>`;
    for (const el of document.querySelectorAll("[data-pl]")) el.onclick = () => abrir(el.dataset.pl);
  }
  async function abrir(id, semVista = false) {
    try { plano = (await pedir("/api/plano/ler?" + Q({ plano: id }))).plano; } catch (e) { estado(e.message, true); return; }
    r = null; desenharLista(); desenharEditor();
    if (!semVista || plano.geometria.length) ajustarAoPlano();
    calcular();
  }
  function novo(tipo) {
    const n = (base?.planos || []).length + 1;
    plano = { nome: `${tipo === "corredor" ? "Corredor" : "Área"} ${n}`, tipo, geometria: [], descolagem: null,
              parametros: { ...(base?.padroes || {}) }, gcps: [] };
    r = null; desenharLista(); desenharEditor(); usarFerramenta("desenhar");
  }
  $("#pl-nova-area").onclick = () => novo("area");
  $("#pl-novo-corredor").onclick = () => novo("corredor");
  $("#pl-ir-bt").onclick = async () => {
    const lat = parseFloat($("#pl-lat").value.replace(",", ".")), lon = parseFloat($("#pl-lon").value.replace(",", "."));
    if (!isFinite(lat) || !isFinite(lon)) { estado(IDIOMA.t("Latitude e longitude em graus decimais."), true); return; }
    const g = await Fundo.referencia({ lat, lon });
    if (g?.ok) { vista.cx = g.x0; vista.cy = g.y0; vista.esc = (devicePixelRatio || 1) * 0.6; $("#pl-ir").hidden = true; desenhar(); }
  };

  /* ---------------------------------------------------------------- drones */
  function preencherDrones() {
    // drones agrupados pela app que voa a missão; os do utilizador num grupo à parte
    const atual = plano?.parametros?.drone;
    const grupos = Object.entries(base.apps).filter(([a]) => a !== "nenhuma").map(([a, app]) => {
      const l = Object.entries(base.drones).filter(([k, d]) => d.app === a && !d.meu && (!d.oculto || k === atual));
      return l.length ? `<optgroup label="${esc(app.nome)}">` + l.map(([k, d]) => `<option value="${k}">${esc(d.nome)}</option>`).join("") + `</optgroup>` : "";
    });
    const meus = Object.entries(base.drones).filter(([, d]) => d.meu);
    if (meus.length) grupos.push(`<optgroup label="Os meus drones">` + meus.map(([k, d]) => `<option value="${k}">${esc(d.nome)}</option>`).join("") + `</optgroup>`);
    $("#pl-drone").innerHTML = grupos.join("");
  }
  function abrirFormDrone(id) {
    const d = id ? base.drones[id] : null;
    $("#pl-drone-form").hidden = false; $("#dr-erro").textContent = ""; $("#dr-apagar").hidden = !d;
    $("#pl-drone-form").dataset.id = id || "";
    const res = d ? Object.values(d.resolucoes)[0] : null;
    $("#dr-nome").value = d?.nome || ""; $("#dr-w").value = res?.[0] || ""; $("#dr-h").value = res?.[1] || "";
    $("#dr-fov").value = d && !d.sensor_mm ? d.fov_diag : ""; $("#dr-bat").value = d?.bateria_min || "";
    $("#dr-sensor").value = d?.sensor_mm || ""; $("#dr-focal").value = d?.focal_mm || "";
    $("#dr-app").value = d?.app || "nenhuma"; $("#dr-mec").checked = !!d?.mecanico;
    $("#dr-nome").focus();
  }
  $("#pl-drone-novo").onclick = () => abrirFormDrone(null);
  $("#pl-drone-editar").onclick = () => abrirFormDrone(plano?.parametros?.drone);
  $("#dr-cancelar").onclick = () => { $("#pl-drone-form").hidden = true; };
  $("#dr-gravar").onclick = async () => {
    const n = (id) => { const x = parseFloat(String($(id).value).replace(",", ".")); return isFinite(x) ? x : null; };
    try {
      const r_ = await pedir("/api/plano/drone", { drone: { id: $("#pl-drone-form").dataset.id || null, nome: $("#dr-nome").value.trim(),
        w: n("#dr-w"), h: n("#dr-h"), fov_diag: n("#dr-fov"), sensor_mm: n("#dr-sensor"), focal_mm: n("#dr-focal"),
        bateria_min: n("#dr-bat"), app: $("#dr-app").value, mecanico: $("#dr-mec").checked } });
      base.drones = (await pedir("/api/plano/lista?" + Q({}))).drones;
      $("#pl-drone-form").hidden = true;
      if (plano) { lerEditor(); plano.parametros.drone = r_.id; plano.parametros.resolucao = "x"; }
      preencherDrones(); desenharEditor(); if (plano) mudou();
    } catch (e) { $("#dr-erro").textContent = e.message; }
  };
  $("#dr-apagar").onclick = async () => {
    const id = $("#pl-drone-form").dataset.id;
    if (!id || !confirm(IDIOMA.t("Apagar o drone \"{nome}\"? Os planos que o usam passam ao Mini 4 Pro.", { nome: base.drones[id]?.nome }))) return;
    await pedir("/api/plano/drone/apagar", { id }).catch((e) => estado(e.message, true));
    base.drones = (await pedir("/api/plano/lista?" + Q({}))).drones;
    $("#pl-drone-form").hidden = true;
    if (plano?.parametros?.drone === id) { plano.parametros.drone = "mini4pro"; plano.parametros.resolucao = "48"; mudou(); }
    preencherDrones(); desenharEditor();
  };

  /* ---------------------------------------------------------------- editor (parâmetros) */
  function desenharEditor() {
    $("#pl-editor").hidden = !plano;
    if (!plano) return;
    const p = par();
    document.querySelectorAll("#pl-editor .so-area").forEach((el) => (el.hidden = plano.tipo !== "area"));
    document.querySelectorAll("#pl-editor .so-corredor").forEach((el) => (el.hidden = plano.tipo !== "corredor"));
    $("#pl-nome").value = plano.nome;
    $("#pl-drone").value = p.drone;
    const d = base.drones[p.drone] || base.drones.mini4pro;
    $("#pl-res").innerHTML = Object.entries(d.resolucoes).map(([k, v]) => `<option value="${k}">${k === "x" ? "Personalizada" : k + " MP"} (${v[0]} × ${v[1]})</option>`).join("");
    $("#pl-res").value = d.resolucoes[p.resolucao] ? p.resolucao : Object.keys(d.resolucoes)[0];
    $("#pl-drone-editar").hidden = !d.meu;
    const cam = Object.values(d.resolucoes)[0];
    $("#pl-app").textContent = `${cam[0]} × ${cam[1]} px · ` + IDIOMA.t("{g}° na diagonal", { g: num(d.fov_diag, 1) }) + " · " + (d.mecanico ? IDIOMA.t("obturador mecânico") : IDIOMA.t("obturador eletrónico"));
    // exportar para: a app do drone por defeito; Litchi e "só planear" servem qualquer drone; Pilot 2 só os de empresa
    const opcoes = [["", IDIOMA.t("Automático: {app}", { app: base.apps[d.app]?.nome || "—" })], ["fly", "DJI Fly (KMZ)"], ["litchi", "Litchi (CSV)"],
                    ...(d.pilot2 ? [["pilot2", "DJI Pilot 2 (KMZ)"]] : []), ["nenhuma", IDIOMA.t("Nenhuma (só planear)")]];
    $("#pl-exp-para").innerHTML = opcoes.map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join("");
    $("#pl-exp-para").value = opcoes.some(([k]) => k === (p.exportar_para || "")) ? (p.exportar_para || "") : "";
    mostrarApp(r?.app || (p.exportar_para || d.app));
    for (const b of document.querySelectorAll("#pl-modo button")) b.setAttribute("aria-pressed", b.dataset.v === p.modo_altura);
    $("#pl-c-gsd").hidden = p.modo_altura !== "gsd"; $("#pl-c-alt").hidden = p.modo_altura !== "altura";
    const v = { "#pl-gsd": p.gsd_cm, "#pl-alt": p.altura, "#pl-frontal": p.frontal, "#pl-lateral": p.lateral, "#pl-dir": p.direcao ?? "",
                "#pl-larg": p.largura, "#pl-margem": p.margem, "#pl-vel": p.velocidade, "#pl-paragem": p.paragem_s, "#pl-pitch": p.pitch,
                "#pl-gcp-esp": p.gcp_espaco };
    for (const [id, x] of Object.entries(v)) $(id).value = x ?? "";
    $("#pl-terreno").value = p.terreno || "";
    $("#pl-cruzada").checked = !!p.cruzada;
    $("#pl-disparo").value = p.disparo === "distancia" ? "andamento" : (p.disparo || "parado");
    const andam = $("#pl-disparo").value === "andamento";
    $("#pl-c-int").hidden = !andam;
    $("#pl-paragem").closest(".campo").hidden = andam;
    const intPadrao = (d.intervalo_s || {})[$("#pl-res").value] ?? Object.values(d.intervalo_s || {})[0];
    $("#pl-int").value = p.intervalo_s ?? ""; $("#pl-int").placeholder = intPadrao != null ? IDIOMA.t("{n} (este drone)", { n: intPadrao }) : "2";
    $("#pl-geo-nota").textContent = plano.tipo === "area"
      ? (plano.geometria.length >= 3 ? IDIOMA.t("{n} vértices. Arraste para mexer; Ctrl+clique num lado acrescenta; botão direito apaga.", { n: plano.geometria.length }) : IDIOMA.t("Desenhe a área no mapa."))
      : (plano.geometria.length >= 2 ? IDIOMA.t("Eixo com {n} vértices. Arraste para mexer; botão direito apaga.", { n: plano.geometria.length }) : IDIOMA.t("Desenhe o eixo do corredor no mapa."));
    desenharGcps();
  }
  function lerEditor() {
    const n = (id) => { const x = parseFloat(String($(id).value).replace(",", ".")); return isFinite(x) ? x : null; };
    const p = plano.parametros = { ...par() };
    p.drone = $("#pl-drone").value; p.resolucao = $("#pl-res").value;
    p.gsd_cm = n("#pl-gsd"); p.altura = n("#pl-alt"); p.frontal = n("#pl-frontal"); p.lateral = n("#pl-lateral");
    p.direcao = n("#pl-dir"); p.largura = n("#pl-larg"); p.margem = n("#pl-margem"); p.velocidade = n("#pl-vel");
    p.paragem_s = n("#pl-paragem"); p.pitch = n("#pl-pitch"); p.gcp_espaco = n("#pl-gcp-esp");
    p.terreno = $("#pl-terreno").value; p.cruzada = $("#pl-cruzada").checked; p.disparo = $("#pl-disparo").value;
    p.exportar_para = $("#pl-exp-para").value;
    p.intervalo_s = n("#pl-int");
    plano.nome = $("#pl-nome").value.trim() || plano.nome;
  }
  for (const id of ["#pl-nome", "#pl-drone", "#pl-res", "#pl-gsd", "#pl-alt", "#pl-frontal", "#pl-lateral", "#pl-dir", "#pl-larg", "#pl-margem",
                    "#pl-vel", "#pl-paragem", "#pl-pitch", "#pl-terreno", "#pl-cruzada", "#pl-disparo", "#pl-exp-para", "#pl-gcp-esp", "#pl-int"])
    $(id).addEventListener("change", () => { if (!plano) return; lerEditor(); if (id === "#pl-drone" || id === "#pl-disparo" || id === "#pl-res") desenharEditor(); mudou(); });
  for (const b of document.querySelectorAll("#pl-modo button"))
    b.onclick = () => {
      if (!plano) return;
      lerEditor();
      // manter o mesmo voo ao trocar: a altura ou o GSD calculados passam para o outro campo
      if (r?.ok) { plano.parametros.altura = r.altura; plano.parametros.gsd_cm = r.gsd_cm; }
      plano.parametros.modo_altura = b.dataset.v; desenharEditor(); mudou();
    };

  /* ---------------------------------------------------------------- cálculo e gravação */
  function mudou(gravarJa = false) {
    clearTimeout(tCalc); tCalc = setTimeout(calcular, 200);
    clearTimeout(tGravar); tGravar = setTimeout(gravar, gravarJa ? 50 : 900);
  }
  async function calcular() {
    if (!plano) return;
    try { r = await pedir("/api/plano/calcular", { projeto: PID, plano }); } catch (e) { r = null; estado(e.message, true); }
    desenharResultado(); desenhar();
  }
  async function gravar() {
    if (!plano || (plano.tipo === "area" ? plano.geometria.length < 3 : plano.geometria.length < 2)) return;
    try {
      const g = await pedir("/api/plano/gravar", { projeto: PID, plano });
      const novo = !plano.id;
      plano.id = g.plano.id;
      if (novo || !base.planos.some((p) => p.id === plano.id)) base = { ...base, planos: (await pedir("/api/plano/lista?" + Q({}))).planos };
      else base.planos = base.planos.map((p) => p.id === plano.id ? { ...p, nome: plano.nome } : p);
      desenharLista();
    } catch (e) { estado(e.message, true); }
  }
  function mostrarApp(app) {
    const a = base.apps[app] || {};
    $("#pl-exportar").textContent = a.formato === "csv" ? "Exportar CSV (Litchi), KML, DXF e pontos"
      : a.formato === "kmz" ? `Exportar KMZ (${a.nome}), KML, DXF e pontos` : "Exportar KML, DXF e pontos";
    document.querySelectorAll("[data-so-app]").forEach((el) => (el.hidden = el.dataset.soApp !== app));
  }
  function desenharResultado() {
    if (r?.app) mostrarApp(r.app);
    const el = $("#pl-stat");
    if (!r?.ok) {
      el.innerHTML = ""; $("#pl-missoes").innerHTML = "";
      $("#pl-avisos").textContent = (r?.avisos || [IDIOMA.t("Desenhe a área ou o corredor no mapa.")]).join(" ");
      $("#pl-exportar").disabled = true; return;
    }
    const linhas = [
      [IDIOMA.t("Altura acima do solo"), `${num(r.altura, 0)} m`], ["GSD", `${num(r.gsd_cm, 2)} cm/pixel`],
      [IDIOMA.t("Pegada de cada foto"), `${num(r.pegada[0], 0)} × ${num(r.pegada[1], 0)} m`],
      [IDIOMA.t("Linhas / fotos"), IDIOMA.t("{n} linhas a {e} m · {f} fotos a {ef} m", { n: r.linhas.length, e: num(r.espacamento_linhas, 1), f: r.fotos, ef: num(r.espacamento_fotos, 1) })],
      r.andamento ? [IDIOMA.t("Em andamento"), IDIOMA.t("{v} m/s · uma foto a cada {s} s · {n} waypoints", { v: num(r.velocidade, 1), s: num(r.segundos_por_foto, 1), n: r.waypoints_n })]
                  : [IDIOMA.t("Paradas"), IDIOMA.t("{n} waypoints (um por foto)", { n: r.waypoints_n })],
      r.area_ha != null ? [IDIOMA.t("Área"), `${num(r.area_ha, 2)} ha`] : [IDIOMA.t("Eixo"), `${num(r.comprimento_m, 0)} m`],
      [IDIOMA.t("Tempo total (estimado)"), r.missoes.length > 1 ? IDIOMA.t("{min} min em {n} missões", { min: num(r.minutos_total, 0), n: r.missoes.length })
        : IDIOMA.t("{min} min em 1 missão", { min: num(r.minutos_total, 0) })],
      [IDIOMA.t("Altura dos waypoints"), r.altura_min === r.altura_max ? `${num(r.altura_min, 0)} m` : IDIOMA.t("{a} a {b} m (relevo)", { a: num(r.altura_min, 0), b: num(r.altura_max, 0) })],
    ];
    if (r.direcao != null) linhas.push([IDIOMA.t("Direção das linhas"), `${num(r.direcao, 0)}°` + (par().direcao == null ? " " + IDIOMA.t("(automática)") : "")]);
    el.innerHTML = linhas.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join("");
    $("#pl-missoes").innerHTML = r.missoes.map((m, i) => `<div class="pl-miss"><i style="background:${CORES[i % CORES.length]}"></i>
      <span>${IDIOMA.t("Missão {i}: {n} fotos · {min} min · {km} km", { i: i + 1, n: m.fotos ?? m.n, min: num(m.minutos, 0), km: num(m.distancia_m / 1000, 2) })}</span></div>`).join("");
    $("#pl-avisos").textContent = r.avisos.join(" ");
    $("#pl-exportar").disabled = false;
  }

  /* ---------------------------------------------------------------- pontos de apoio */
  function desenharGcps() {
    const l = plano?.gcps || [];
    $("#pl-gcp-n").textContent = l.length || "";
    $("#pl-gcps").innerHTML = l.map((g, i) => `<div class="pl-gcp" data-i="${i}"><span><b>${esc(g.nome)}</b>
      <small style="color:var(--suave)">${num(g.x, 1)} · ${num(g.y, 1)}${g.z != null ? " · Z " + num(g.z, 1) : ""}</small></span>
      <select data-papel><option value="apoio"${g.papel === "apoio" ? " selected" : ""}>${IDIOMA.t("apoio")}</option>
      <option value="verificacao"${g.papel === "verificacao" ? " selected" : ""}>${IDIOMA.t("verificação")}</option></select>
      <button class="mini fantasma" data-tirar title="${IDIOMA.t("Apagar")}">✕</button></div>`).join("");
    for (const el of document.querySelectorAll(".pl-gcp")) {
      const i = +el.dataset.i;
      el.querySelector("[data-papel]").onchange = (e) => { l[i].papel = e.target.value; renomear(); desenharGcps(); desenhar(); mudou(); };
      el.querySelector("[data-tirar]").onclick = () => { l.splice(i, 1); renomear(); desenharGcps(); desenhar(); mudou(); };
    }
  }
  function renomear() {           // PA1, PA2... e PV1, PV2... pela ordem da lista
    let a = 0, v = 0;
    for (const g of plano.gcps) g.nome = g.papel === "apoio" ? `PA${++a}` : `PV${++v}`;
  }
  $("#pl-gcp-sugerir").onclick = async () => {
    if (!plano) return;
    lerEditor();
    if (plano.gcps.length && !confirm(IDIOMA.t("Substituir os pontos de apoio atuais pela distribuição sugerida?"))) return;
    try { plano.gcps = (await pedir("/api/plano/sugerir-gcps", { projeto: PID, plano })).gcps; }
    catch (e) { estado(e.message, true); return; }
    desenharGcps(); desenhar(); mudou();
  };

  /* ---------------------------------------------------------------- exportar */
  $("#pl-exportar").onclick = async () => {
    clearTimeout(tGravar); await gravar();
    if (!plano?.id) return;
    try {
      const e = await pedir("/api/plano/exportar", { projeto: PID, plano: plano.id });
      $("#pl-export-nota").textContent = `${e.ficheiros.join(", ")} · em ${e.pasta}. ${e.como}`;
      $("#pl-abrir").hidden = false;
      base.planos = (await pedir("/api/plano/lista?" + Q({}))).planos; desenharLista();
    } catch (e) { estado(e.message, true); }
  };
  $("#pl-abrir").onclick = () => pedir("/api/plano/abrir", { projeto: PID, plano: plano.id }).catch((e) => estado(e.message, true));
  $("#pl-apagar").onclick = async () => {
    if (!plano) return;
    if (plano.id && !confirm(IDIOMA.t("Apagar o plano \"{nome}\"? (os ficheiros já exportados ficam)", { nome: plano.nome }))) return;
    if (plano.id) await pedir("/api/plano/apagar", { projeto: PID, plano: plano.id }).catch(() => {});
    plano = null; r = null; base.planos = (await pedir("/api/plano/lista?" + Q({}))).planos;
    desenharLista(); desenharEditor(); desenhar();
  };

  /* ---------------------------------------------------------------- ferramentas no mapa */
  function usarFerramenta(f) {
    if (f === "desenhar" && plano && plano.geometria.length && !confirm(IDIOMA.t("Desenhar de novo? A geometria atual é substituída."))) f = null;
    if (f === "desenhar" && plano) { plano.geometria = []; r = null; desenharResultado(); }
    ferramenta = f;
    for (const b of document.querySelectorAll("#plano-ferramentas [data-ferr]")) b.setAttribute("aria-pressed", b.dataset.ferr === f);
    $("#plano-dica").textContent = {
      desenhar: plano?.tipo === "corredor" ? IDIOMA.t("Clique ao longo do eixo; duplo clique ou Enter termina; Esc cancela") : IDIOMA.t("Clique nos vértices; duplo clique, Enter ou clique no 1.º termina; Esc cancela"),
      descolagem: IDIOMA.t("Clique no sítio da descolagem"), gcp: IDIOMA.t("Clique para pôr um ponto de apoio (Shift+clique: de verificação)"),
      cad: IDIOMA.t("{origem}: clique numa linha aberta (eixo de corredor) ou dentro de uma linha fechada (área). Esc sai", { origem: fonteCad?.origem || "CAD" }) }[f] || "";
    pairCad = null;
    cv.style.cursor = f ? "crosshair" : "";
    desenhar();
  }
  for (const b of document.querySelectorAll("#plano-ferramentas [data-ferr]"))
    b.onclick = () => {
      if (b.dataset.ferr === "cad") { ferramenta === "cad" ? usarFerramenta(null) : escolherDoCad(); return; }
      if (!plano) { estado(IDIOMA.t("Crie ou abra um plano primeiro."), true); return; }
      usarFerramenta(ferramenta === b.dataset.ferr ? null : b.dataset.ferr);
    };
  /* ---------------------------------------------------------------- geometria do CAD, de um DXF ou de um KML */
  async function escolherDoCad() {
    try { fonteCad = { origem: IDIOMA.t("CAD do projeto"), linhas: (await pedir("/api/plano/cad?" + Q({}))).linhas }; }
    catch (e) { estado(e.message, true); return; }
    if (!fonteCad.linhas.length) { estado(IDIOMA.t("O CAD do projeto ainda não tem linhas (Superfície > CAD). Pode usar um DXF ou KML."), true); fonteCad = null; return; }
    mostrarFonte();
  }
  function mostrarFonte() {
    usarFerramenta("cad");
    // se as linhas não estão à vista, enquadrá-las
    const pts = fonteCad.linhas.flatMap((l) => l.pts);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const [ax, ay] = mundo(0, cv.height), [bx, by] = mundo(cv.width, 0);
    const visivel = pts.some(([x, y]) => x > ax && x < bx && y > ay && y < by);
    if (!visivel) {
      vista.cx = (Math.min(...xs) + Math.max(...xs)) / 2; vista.cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      vista.esc = Math.min(cv.width / (Math.max(...xs) - Math.min(...xs) + 100), cv.height / (Math.max(...ys) - Math.min(...ys) + 100)) || 1;
    }
    estado(IDIOMA.t("{n} linhas de {origem}: escolha uma no mapa.", { n: fonteCad.linhas.length, origem: fonteCad.origem }));
    desenhar();
  }
  $("#pl-do-cad").onclick = escolherDoCad;
  $("#pl-de-ficheiro").onclick = () => $("#pl-ficheiro").click();
  $("#pl-ficheiro").onchange = async () => {
    const f = $("#pl-ficheiro").files[0];
    $("#pl-ficheiro").value = "";
    if (!f) return;
    const b64 = await new Promise((ok) => { const r_ = new FileReader(); r_.onload = () => ok(String(r_.result).split(",")[1]); r_.readAsDataURL(f); });
    try {
      if (/\.dxf$/i.test(f.name)) {
        const d = await pedir("/api/topo/dxf-ler", { conteudo: b64, nome: f.name });     // o mesmo leitor do CAD da Superfície
        const cores = Object.fromEntries((d.camadas || []).map((c) => [c.nome, c.cor]));
        fonteCad = { origem: f.name, linhas: (d.linhas || []).filter((l) => !l.bloco && l.pts.length >= 2)
          .map((l) => ({ camada: l.camada, cor: cores[l.camada] || "#e6e8ea", pts: l.pts.map((q) => [q[0], q[1]]), fechada: !!l.fechada })) };
      } else {
        fonteCad = { origem: f.name, linhas: (await pedir("/api/plano/kml", { projeto: PID, conteudo: b64 })).linhas };
      }
    } catch (e) { estado(e.message, true); return; }
    if (!fonteCad.linhas.length) { estado(IDIOMA.t("O ficheiro não tem linhas que sirvam."), true); fonteCad = null; return; }
    mostrarFonte();
  };
  function simplificar(pts, tol) {          // Douglas-Peucker: os arcos do CAD chegam com centenas de vértices
    if (pts.length <= 2) return pts.slice();
    const [a, b] = [pts[0], pts[pts.length - 1]];
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    let iMax = 0, dMax = -1;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = L ? Math.abs(dy * pts[i][0] - dx * pts[i][1] + b[0] * a[1] - b[1] * a[0]) / L : Math.hypot(pts[i][0] - a[0], pts[i][1] - a[1]);
      if (d > dMax) { dMax = d; iMax = i; }
    }
    if (dMax <= tol) return [a, b];
    return [...simplificar(pts.slice(0, iMax + 1), tol).slice(0, -1), ...simplificar(pts.slice(iMax), tol)];
  }
  function linhaDebaixo(px, py) {
    if (!fonteCad) return null;
    const k = devicePixelRatio || 1;
    let melhor = null, dmin = 8 * k;
    for (const l of fonteCad.linhas) {
      const P = l.pts.map((p) => ecra(p[0], p[1]));
      const segs = l.fechada ? [...P, P[0]] : P;
      for (let i = 0; i < segs.length - 1; i++) {
        const [ax, ay] = segs[i], [bx, by] = segs[i + 1];
        const L2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1, t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / L2));
        const d = Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay)));
        if (d < dmin) { dmin = d; melhor = l; }
      }
    }
    if (melhor) return melhor;
    // dentro de uma linha fechada: a mais pequena que contém o ponto
    const [x, y] = mundo(px, py);
    let menor = null, amin = Infinity;
    for (const l of fonteCad.linhas) {
      if (!l.fechada || l.pts.length < 3) continue;
      let dentro = false;
      for (let i = 0, j = l.pts.length - 1; i < l.pts.length; j = i++) {
        const [xi, yi] = l.pts[i], [xj, yj] = l.pts[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
      }
      if (!dentro) continue;
      const area = Math.abs(l.pts.reduce((s_, p, i) => { const q = l.pts[(i + 1) % l.pts.length]; return s_ + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
      if (area < amin) { amin = area; menor = l; }
    }
    return menor;
  }
  function aplicarLinha(l) {
    const tipo = l.fechada ? "area" : "corredor";
    let pts = l.pts.map((p) => [p[0], p[1]]);
    if (tipo === "area" && pts.length > 3 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 0.01) pts.pop();
    const antes = pts.length;
    pts = simplificar(tipo === "area" ? [...pts, pts[0]] : pts, tipo === "area" ? 0.3 : 0.5);
    if (tipo === "area") pts.pop();
    if (tipo === "area" ? pts.length < 3 : pts.length < 2) { estado(IDIOMA.t("Essa linha é pequena demais."), true); return; }
    if (!plano) {
      const n = (base?.planos || []).length + 1;
      plano = { nome: l.camada ? `${l.camada} ${n}` : (tipo === "corredor" ? IDIOMA.t("Corredor {n}", { n }) : IDIOMA.t("Área {n}", { n })), tipo, geometria: [], descolagem: null,
                parametros: { ...(base?.padroes || {}) }, gcps: [] };
    } else if (plano.geometria.length && !confirm(plano.tipo === "corredor" ? IDIOMA.t("Substituir a linha do corredor do plano \"{nome}\" por esta linha?", { nome: plano.nome })
      : IDIOMA.t("Substituir a área do plano \"{nome}\" por esta linha?", { nome: plano.nome }))) return;
    const mudouTipo = plano.tipo !== tipo;
    plano.tipo = tipo; plano.geometria = pts; r = null;
    $("#dica").hidden = true;
    usarFerramenta(null); desenharLista(); desenharEditor(); ajustarAoPlano(); mudou(true);
    const de = fonteCad.origem + (l.camada ? " (" + l.camada + ")" : "");
    estado((tipo === "area" ? IDIOMA.t("Área de {fonte}: {antes} → {n} vértices", { fonte: de, antes, n: pts.length }) : IDIOMA.t("Eixo do corredor de {fonte}: {antes} → {n} vértices", { fonte: de, antes, n: pts.length })) +
           (mudouTipo ? ". " + (tipo === "area" ? IDIOMA.t("O plano passou a área.") : IDIOMA.t("O plano passou a corredor.")) : "."));
  }

  function terminarDesenho() {
    const min = plano.tipo === "area" ? 3 : 2;
    if (plano.geometria.length >= min) { usarFerramenta(null); desenharEditor(); mudou(true); }
  }

  const pos = (e) => { const k = devicePixelRatio || 1; return [e.offsetX * k, e.offsetY * k]; };
  function perto(px, py) {
    if (!plano) return null;
    const k = devicePixelRatio || 1, lim = 9 * k;
    const d = (x, y) => { const [a, b] = ecra(x, y); return Math.hypot(a - px, b - py); };
    for (let i = 0; i < (plano.gcps || []).length; i++) if (d(plano.gcps[i].x, plano.gcps[i].y) < lim) return { tipo: "gcp", i };
    const desc = plano.descolagem || r?.descolagem;
    if (desc && d(desc[0], desc[1]) < lim) return { tipo: "desc" };
    for (let i = 0; i < plano.geometria.length; i++) if (d(...plano.geometria[i]) < lim) return { tipo: "v", i };
    return null;
  }
  function agarrar(e) {
    if (!plano || ferramenta === "desenhar" || ferramenta === "cad") return false;
    const [px, py] = pos(e);
    const h = perto(px, py);
    if (e.button === 2) return !!h;                 // o botão direito trata-se no contextmenu
    if (h) { agarrado = h; return true; }
    return false;
  }
  function mover(e) {
    if (!agarrado) return false;
    const [x, y] = mundo(...pos(e));
    if (agarrado.tipo === "v") plano.geometria[agarrado.i] = [x, y];
    else if (agarrado.tipo === "gcp") { plano.gcps[agarrado.i].x = x; plano.gcps[agarrado.i].y = y; plano.gcps[agarrado.i].z = null; }
    else plano.descolagem = [x, y];
    agarrado.moveu = true;
    desenhar();
    clearTimeout(tCalc); tCalc = setTimeout(calcular, 120);
    return true;
  }
  function largar() {
    if (!agarrado) return false;
    const a = agarrado; agarrado = null;
    if (a.moveu) { desenharGcps(); mudou(); }
    return true;
  }
  function pairar(e) {
    const [px, py] = pos(e);
    rato = mundo(px, py);
    if (ferramenta === "desenhar") { desenhar(); return; }
    if (ferramenta === "cad") {
      const l = linhaDebaixo(px, py);
      if (l !== pairCad) { pairCad = l; desenhar(); }
      const dica = $("#dica");
      dica.hidden = !l;
      if (l) {
        dica.style.left = e.offsetX + 14 + "px"; dica.style.top = e.offsetY + 10 + "px";
        dica.textContent = `${l.camada || IDIOMA.t("sem camada")} · ` + IDIOMA.t("{n} vértices", { n: l.pts.length }) + " · " + (l.fechada ? IDIOMA.t("fechada → área") : IDIOMA.t("aberta → eixo do corredor"));
      }
      return;
    }
    const h = ferramenta ? null : perto(px, py);
    cv.style.cursor = ferramenta ? "crosshair" : h ? "grab" : "";
    const dica = $("#dica");
    if (h?.tipo === "gcp") {
      const g = plano.gcps[h.i];
      dica.hidden = false; dica.style.left = e.offsetX + 14 + "px"; dica.style.top = e.offsetY + 10 + "px";
      dica.textContent = `${g.nome} · ${g.papel === "apoio" ? IDIOMA.t("apoio") : IDIOMA.t("verificação")} · ` + IDIOMA.t("arraste para mudar; botão direito apaga");
    } else dica.hidden = true;
  }
  function clique(e) {
    if (ferramenta === "cad") { if (pairCad) aplicarLinha(pairCad); return; }
    if (!plano) return;
    const [x, y] = mundo(...pos(e));
    if (ferramenta === "desenhar") {
      const g = plano.geometria;
      if (plano.tipo === "area" && g.length >= 3) {
        const [a, b] = ecra(...g[0]), [px, py] = pos(e);
        if (Math.hypot(a - px, b - py) < 10 * (devicePixelRatio || 1)) { terminarDesenho(); return; }
      }
      const ult = g[g.length - 1];
      if (ult) {                                   // o duplo clique para terminar não deixa um vértice repetido
        const [a, b] = ecra(...ult), [px, py] = pos(e);
        if (Math.hypot(a - px, b - py) < 6 * (devicePixelRatio || 1)) return;
      }
      g.push([x, y]); desenhar(); return;
    }
    if (ferramenta === "descolagem") { plano.descolagem = [x, y]; usarFerramenta(null); mudou(); return; }
    if (ferramenta === "gcp") {
      plano.gcps.push({ nome: "", x, y, z: null, papel: e.shiftKey ? "verificacao" : "apoio" });
      renomear(); desenharGcps(); desenhar(); mudou(); return;
    }
    if (e.ctrlKey && plano.tipo === "area" && plano.geometria.length >= 3) {    // Ctrl+clique num lado: novo vértice
      const [px, py] = pos(e), g = plano.geometria;
      let melhor = null;
      for (let i = 0; i < g.length; i++) {
        const [ax, ay] = ecra(...g[i]), [bx, by] = ecra(...g[(i + 1) % g.length]);
        const L2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1, t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / L2));
        const d = Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay)));
        if (d < 10 * (devicePixelRatio || 1) && (!melhor || d < melhor.d)) melhor = { d, i };
      }
      if (melhor) { g.splice(melhor.i + 1, 0, [x, y]); desenharEditor(); mudou(); }
    }
  }
  cv.addEventListener("dblclick", (e) => { if (ativo() && ferramenta === "desenhar") { e.preventDefault(); terminarDesenho(); } });
  cv.addEventListener("contextmenu", (e) => {
    if (!ativo() || !plano) return;
    e.preventDefault();
    const h = perto(...pos(e));
    if (h?.tipo === "gcp") { plano.gcps.splice(h.i, 1); renomear(); desenharGcps(); }
    else if (h?.tipo === "v" && plano.geometria.length > (plano.tipo === "area" ? 3 : 2)) { plano.geometria.splice(h.i, 1); desenharEditor(); }
    else return;
    desenhar(); mudou();
  });
  document.addEventListener("keydown", (e) => {
    if (!ativo() || e.target.closest("input, select, textarea")) return;
    if (ferramenta === "desenhar" && e.key === "Enter") terminarDesenho();
    else if (ferramenta === "desenhar" && e.key === "Backspace") { plano.geometria.pop(); desenhar(); }
    else if (e.key === "Escape") usarFerramenta(null);
    else return;
    e.preventDefault();
  });

  /* ---------------------------------------------------------------- desenho */
  function ajustarAoPlano() {
    const pts = [...(plano?.geometria || []), ...(plano?.gcps || []).map((g) => [g.x, g.y])];
    if (!pts.length) return;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const m = 60 + (plano.tipo === "corredor" ? (par().largura || 40) : 0);
    vista.cx = (Math.min(...xs) + Math.max(...xs)) / 2; vista.cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    vista.esc = Math.min(cv.width / (Math.max(...xs) - Math.min(...xs) + 2 * m), cv.height / (Math.max(...ys) - Math.min(...ys) + 2 * m)) || 1;
  }
  function desvio(eixo, d) {              // o mesmo que _desvio() no servidor: só para desenhar a faixa
    return eixo.map((p, i) => {
      const a = eixo[Math.max(0, i - 1)], b = eixo[Math.min(eixo.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      return [p[0] - dy / L * d, p[1] + dx / L * d];
    });
  }
  function caminho(pts, fechar) {
    ctx.beginPath();
    pts.forEach((p, i) => { const [a, b] = ecra(p[0], p[1]); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); });
    if (fechar) ctx.closePath();
  }
  function desenhar_() {
    const k = devicePixelRatio || 1;
    if (ferramenta === "cad" && fonteCad) {
      ctx.lineJoin = "round";
      for (const l of fonteCad.linhas) {
        caminho(l.pts, l.fechada);
        ctx.strokeStyle = l.cor || "#e6e8ea"; ctx.globalAlpha = 0.85; ctx.lineWidth = 1.3 * k; ctx.stroke(); ctx.globalAlpha = 1;
      }
      if (pairCad) {
        caminho(pairCad.pts, pairCad.fechada);
        if (pairCad.fechada) { ctx.fillStyle = "rgba(242,194,0,.15)"; ctx.fill(); }
        ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 3.5 * k; ctx.stroke();
      }
    }
    if (!plano) return;
    const g = plano.geometria;
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    if ($("#ver-pontos").checked && typeof pontos !== "undefined") {      // pontos do projeto, para orientar o desenho
      ctx.fillStyle = "rgba(230,232,234,.75)";
      for (const q of pontos) { const [a, b] = ecra(q.x, q.y); if (a > -4 && b > -4 && a < cv.width + 4 && b < cv.height + 4) ctx.fillRect(a - 1.5 * k, b - 1.5 * k, 3 * k, 3 * k); }
    }
    // área ou corredor
    if (plano.tipo === "area" && g.length) {
      caminho(ferramenta === "desenhar" && rato ? [...g, rato] : g, ferramenta !== "desenhar");
      ctx.fillStyle = "rgba(242,194,0,.10)"; if (ferramenta !== "desenhar") ctx.fill();
      ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 2 * k; ctx.stroke();
    } else if (plano.tipo === "corredor" && g.length) {
      const eixo = ferramenta === "desenhar" && rato ? [...g, rato] : g;
      if (eixo.length >= 2) {
        const L = (par().largura || 40) / 2;
        caminho([...desvio(eixo, L), ...desvio(eixo, -L).reverse()], true);
        ctx.fillStyle = "rgba(242,194,0,.08)"; ctx.fill();
        ctx.setLineDash([6 * k, 5 * k]); ctx.strokeStyle = "rgba(242,194,0,.7)"; ctx.lineWidth = 1.2 * k; ctx.stroke(); ctx.setLineDash([]);
      }
      caminho(eixo, false); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 2 * k; ctx.stroke();
    }
    // linhas de voo e fotos, por missão
    if (r?.ok && ferramenta !== "desenhar") {
      r.missoes.forEach((m, i) => {
        const wps = r.waypoints.slice(m.inicio, m.inicio + m.n), cor = CORES[i % CORES.length];
        caminho(wps.map((w) => [w.x, w.y]), false);
        ctx.strokeStyle = cor; ctx.globalAlpha = 0.85; ctx.lineWidth = 1.4 * k; ctx.stroke(); ctx.globalAlpha = 1;
        ctx.fillStyle = cor;
        const linhasM = new Set(wps.map((w) => w.linha));
        const fotos = r.andamento ? (r.fotos_pos || []).filter((f) => linhasM.has(f.linha)) : wps;
        if (vista.esc / k > 0.08) for (const w of fotos) { const [a, b] = ecra(w.x, w.y); ctx.fillRect(a - 1.6 * k, b - 1.6 * k, 3.2 * k, 3.2 * k); }
      });
    }
    // vértices
    for (const p of g) {
      const [a, b] = ecra(p[0], p[1]);
      ctx.fillStyle = "#1c2126"; ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 2 * k;
      ctx.fillRect(a - 4 * k, b - 4 * k, 8 * k, 8 * k); ctx.strokeRect(a - 4 * k, b - 4 * k, 8 * k, 8 * k);
    }
    // descolagem
    const desc = plano.descolagem || r?.descolagem;
    if (desc) {
      const [a, b] = ecra(desc[0], desc[1]);
      ctx.beginPath(); ctx.arc(a, b, 10 * k, 0, 7); ctx.fillStyle = "rgba(28,33,38,.9)"; ctx.fill();
      ctx.strokeStyle = plano.descolagem ? "#fff" : "rgba(255,255,255,.5)"; ctx.lineWidth = 2 * k; ctx.stroke();
      ctx.fillStyle = "#fff"; ctx.font = `700 ${11 * k}px Segoe UI, sans-serif`; ctx.textAlign = "center"; ctx.fillText("H", a, b + 4 * k);
    }
    // pontos de apoio
    ctx.font = `600 ${12 * k}px Segoe UI, sans-serif`; ctx.textAlign = "left";
    for (const p of plano.gcps || []) {
      const [a, b] = ecra(p.x, p.y), rr = 7 * k;
      ctx.beginPath();
      if (p.papel === "apoio") { ctx.moveTo(a, b - rr); ctx.lineTo(a + rr, b + rr * 0.8); ctx.lineTo(a - rr, b + rr * 0.8); }
      else { ctx.moveTo(a, b - rr); ctx.lineTo(a + rr, b); ctx.lineTo(a, b + rr); ctx.lineTo(a - rr, b); }
      ctx.closePath(); ctx.fillStyle = p.papel === "apoio" ? "#ff8a65" : "#4fc3f7"; ctx.fill();
      ctx.strokeStyle = "#1c2126"; ctx.lineWidth = 1.5 * k; ctx.stroke();
      ctx.strokeStyle = "rgba(18,22,26,.9)"; ctx.lineWidth = 3 * k; ctx.strokeText(p.nome, a + rr + 3 * k, b + 4 * k);
      ctx.fillStyle = "#e6e8ea"; ctx.fillText(p.nome, a + rr + 3 * k, b + 4 * k);
    }
  }

  /* ---------------------------------------------------------------- entrar e sair do separador */
  let estavaAtivo = false;
  const observar = () => {
    const a = ativo();
    if (a && !estavaAtivo) entrar();
    else if (!a && estavaAtivo) sair();
    estavaAtivo = a;
  };
  new MutationObserver(observar).observe(document.querySelector('[role=tabpanel][data-aba="planear"]'), { attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(observar).observe($("#lateral"), { attributes: true, attributeFilter: ["data-recolhido"] });
  setTimeout(observar, 0);

  /* ---------------------------------------------------------------- o planeamento passou para o Planeador de Voos */
  // "Levar os planos deste projeto" só aparece se houver planos; sem o módulo Voos, o Planear antigo fica aberto
  pedir("/api/plano/lista?" + Q({})).then((l) => {
    if (!l.planos?.length) return;
    $("#pl-levar-planos").href = "/app/voos.html?importar_planos=" + encodeURIComponent(PID);
    $("#pl-levar-planos").hidden = false;
  }).catch(() => { /* sem projeto ou sem planos: fica só o "Abrir" */ });
  const semVoos = () => { if (document.documentElement.classList.contains("sem-voos")) $("#pl-antigo").open = true; };
  semVoos();
  new MutationObserver(semVoos).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

  return { ativo, desenhar: desenhar_, agarrar, mover, largar, pairar, clique, ajustar: ajustarAoPlano };
})();
window.Plano = Plano;

// "Ver tudo" no separador Planear enquadra o plano
$("#btn-ajustar").addEventListener("click", (e) => {
  if (!Plano.ativo()) return;
  e.stopImmediatePropagation(); Plano.ajustar(); desenhar();
}, true);
