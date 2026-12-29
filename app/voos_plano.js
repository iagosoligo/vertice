/* voos_plano.js — Planeador de Voos: sub-separador "Plano de voo" (página voos.html; servidor: voos.py + voo_plano.py).
 *
 * Cada voo da Preparação pode ter um plano (voo.plano: parâmetros, descolagem e pontos de apoio, em WGS84). O motor é
 * o do Fotogrametria › Planear (voo_plano.py): drone, GSD ou altura, sobreposições, linhas, fotos, missões, baterias.
 * O servidor calcula no sistema do projeto ligado ou num automático (PT-TM06 / UTM) e devolve tudo também em WGS84
 * para desenhar aqui, por cima do mesmo mapa (ganchos do voos.js: window.VOOS). O plano grava-se com o projeto
 * (Gravar); Exportar põe o KMZ/CSV das missões, o KML, o DXF e os pontos de apoio na pasta do voo.
 */
"use strict";
(() => {
  const V = window.VOOS;
  if (!V) return;
  const $ = (s) => document.querySelector(s);
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (x, c = 0) => (x == null || !isFinite(x) ? "—" : Number(x).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c }));
  const CORES = ["#4fc3f7", "#7fd18b", "#ce93d8", "#ff8a65", "#80cbc4", "#f48fb1", "#aed581"];   // missões (as do Planear)
  const painel = $("#plano-voos");

  const css = document.createElement("style");
  css.textContent = `
  #plano-voos .vp-stat { display: grid; grid-template-columns: auto 1fr; gap: 3px 12px; font-size: var(--t-s); margin: 0; }
  #plano-voos .vp-stat dt { color: var(--suave); } #plano-voos .vp-stat dd { margin: 0; text-align: right; font-weight: 600; }
  #plano-voos .vp-miss { display: flex; gap: 6px; align-items: center; font-size: var(--t-xs); padding: 3px 0; border-bottom: 1px solid var(--linha-suave); }
  #plano-voos .vp-miss i { width: 10px; height: 10px; border-radius: 2px; display: inline-block; flex: none; }
  #plano-voos .vp-gcp { display: grid; grid-template-columns: 1fr auto auto; gap: 6px; align-items: center; font-size: var(--t-s); padding: 3px 0; border-bottom: 1px solid var(--linha-suave); }
  #plano-voos .vp-gcp select { padding: 2px 4px; font-size: var(--t-xs); }
  #plano-voos .seg { display: inline-flex; border: 1px solid var(--linha); border-radius: 6px; overflow: hidden; margin-top: 8px; }
  #plano-voos .seg button { border: 0; border-radius: 0; padding: 4px 10px; background: transparent; }
  #plano-voos .seg button[aria-pressed=true] { background: var(--destaque-suave); color: var(--destaque); }
  #plano-voos .aviso-plano { color: #ffb347; font-size: var(--t-s); margin: 8px 0 0; }
  #plano-voos .drone-form { border: 1px solid var(--destaque-linha); border-radius: 6px; padding: 8px 10px; margin-top: 8px; }`;
  document.head.appendChild(css);

  let opcoes = null, opcoesDe = null;        // /api/voos/plano/opcoes (drones, apps, padrões, terrenos) e de que projeto ligado
  let r = null, rChave = null;               // último cálculo e a chave do que foi calculado
  let chave = null, tCalc = null, nPedido = 0;
  let ferr = null, agarrado = null;          // ferramenta no mapa ("desc" | "gcp") e ponto a arrastar
  let vooPainel = null;                      // voo cujo formulário está montado
  let estadoPainel = null;                   // o que o painel mostra: "" | "<voo>:sem" | "<voo>:plano"
  const eArea = (v) => v.tipo === "area";
  const temGeo = (v) => v.linha.length > (eArea(v) ? 2 : 1);
  const estadoAgora = () => { const s = atual(); return !projeto() ? null : !s ? "" : s.voo.id + (temGeo(s.voo) ? ":plano" : ":sem") + (eArea(s.voo) ? ":area" : ""); };

  const projeto = () => V.projeto();
  const atual = () => V.voo();               // { bloco, voo } ou null
  const parDe = (v) => ({ ...(opcoes?.padroes || {}), largura: larguraInicial(), ...(v.plano?.parametros || {}) });
  function larguraInicial() {                // a faixa de fotos começa do corredor das autorizações (40 a 200 m)
    return Math.max(40, Math.min(200, Math.round(2 * (projeto()?.meia_largura || 20))));
  }
  function garantirPlano(v) {
    if (!v.plano) v.plano = { parametros: { largura: larguraInicial() }, descolagem: null, gcps: [], exportado_em: null };
    return v.plano;
  }

  async function carregarOpcoes() {
    const pid = projeto()?.ligacao?.projeto || "";
    if (opcoes && opcoesDe === pid) return;
    try {
      opcoes = await V.pedir("/api/voos/plano/opcoes" + (pid ? "?projeto=" + encodeURIComponent(pid) : ""));
      opcoesDe = pid; vooPainel = null;
    } catch (e) { V.avisar(IDIOMA.t("Não foi possível ler as opções do plano: ") + e.message, "erro"); }
  }

  /* ---------------------------------------------------------------- painel */
  function listaVoos(sel) {
    const ops = [];
    for (const b of projeto()?.blocos || []) for (const v of b.voos) {
      ops.push(`<option value="${esc(v.id)}"${v.id === sel ? " selected" : ""}>${esc(V.nomeVoo(b, v) || IDIOMA.t("(sem nome)"))}${v.plano ? " ✓" : ""}</option>`);
      for (const q of v.partes?.lista || [])                         // as partes de um voo partido, logo a seguir ao voo
        ops.push(`<option value="${esc(q.id)}"${q.id === sel ? " selected" : ""}>↳ ${esc(V.nomeVoo(b, q))}${q.plano?.exportado_em ? " ✓" : ""}</option>`);
    }
    return `<label class="campo">${IDIOMA.t("Voo")}<select id="vp-voo"><option value="">${IDIOMA.t("— escolha um voo —")}</option>${ops.join("")}</select></label>`;
  }
  function montar() {
    const s = atual();
    estadoPainel = opcoes ? estadoAgora() : null;
    if (!projeto()) { painel.innerHTML = ""; vooPainel = null; return; }
    if (!opcoes) { painel.innerHTML = `<section><p class="suave">${IDIOMA.t("A carregar…")}</p></section>`; return; }
    if (!s) {
      painel.innerHTML = `<section><h2>${IDIOMA.t("Plano de voo")}</h2>${listaVoos("")}<p class="suave" id="vp-msg">${IDIOMA.t("Escolha um voo na lista ou no mapa.")}</p></section>`;
      vooPainel = null; ligarLista(); return;
    }
    const { bloco, voo } = s;
    if (!temGeo(voo)) {
      painel.innerHTML = `<section><h2>${IDIOMA.t("Plano de voo")}</h2>${listaVoos(voo.id)}<p class="suave" id="vp-msg">${IDIOMA.t("Desenhe primeiro o eixo ou a área na Preparação.")}</p></section>`;
      vooPainel = null; ligarLista(); return;
    }
    const lig = projeto().ligacao?.projeto, area = eArea(voo);
    painel.innerHTML = `<section><h2>${IDIOMA.t("Plano de voo")}</h2>${listaVoos(voo.id)}
        <p class="suave" style="margin:6px 0 0">${esc(V.nomeVoo(bloco, voo))}</p>
        <p class="tenue" id="vp-sistema"></p></section>
      <section><h2>${IDIOMA.t("Drone")}</h2>
        <div class="linha-campos">
          <label class="campo">${IDIOMA.t("Modelo")}<select id="vp-drone"></select></label>
          <label class="campo">${IDIOMA.t("Fotos")}<select id="vp-res"></select></label>
        </div>
        <p class="tenue" id="vp-camara"></p>
        <div class="botoes" style="margin-top:4px"><button class="mini" id="vp-drone-novo">${IDIOMA.t("Novo drone…")}</button><button class="mini" id="vp-drone-editar" hidden>${IDIOMA.t("Editar este drone…")}</button></div>
        <div class="drone-form" id="vp-drone-form" hidden>
          <label class="campo">${IDIOMA.t("Nome")}<input type="text" id="dr-nome" placeholder="${IDIOMA.t("Ex.: Autel EVO II Pro")}"></label>
          <div class="linha-campos"><label class="campo">${IDIOMA.t("Imagem: largura (px)")}<input type="number" id="dr-w"></label><label class="campo">${IDIOMA.t("Imagem: altura (px)")}<input type="number" id="dr-h"></label></div>
          <p class="tenue" style="margin:6px 0 0">${IDIOMA.t("O campo de visão diagonal")} <b>${IDIOMA.t("ou")}</b> ${IDIOMA.t("a largura do sensor e a focal real.")}</p>
          <div class="linha-campos"><label class="campo">${IDIOMA.t("Campo de visão diagonal (°)")}<input type="number" id="dr-fov" step="0.1"></label><label class="campo">${IDIOMA.t("Bateria útil (min)")}<input type="number" id="dr-bat"></label></div>
          <div class="linha-campos"><label class="campo">${IDIOMA.t("Largura do sensor (mm)")}<input type="number" id="dr-sensor" step="0.01"></label><label class="campo">${IDIOMA.t("Focal real (mm)")}<input type="number" id="dr-focal" step="0.01"></label></div>
          <div class="linha-campos"><label class="campo">${IDIOMA.t("Voa com")}<select id="dr-app"><option value="nenhuma">${IDIOMA.t("Nenhuma (só planear)")}</option><option value="litchi">${IDIOMA.t("Litchi (CSV)")}</option><option value="fly">${IDIOMA.t("DJI Fly (KMZ)")}</option></select></label>
            <label class="campo"><span>&nbsp;</span><span style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="dr-mec"> ${IDIOMA.t("Obturador mecânico")}</span></label></div>
          <p class="aviso-plano" id="dr-erro"></p>
          <div class="botoes"><button class="mini principal" id="dr-gravar">${IDIOMA.t("Guardar drone")}</button><button class="mini" id="dr-cancelar">${IDIOMA.t("Cancelar")}</button><button class="mini perigo" id="dr-apagar" hidden>${IDIOMA.t("Apagar")}</button></div>
        </div>
        <label class="campo">${IDIOMA.t("Exportar para")}<select id="vp-exp-para"></select></label>
      </section>
      <section><h2>${IDIOMA.t("Voo")}</h2>
        <div class="seg" id="vp-modo"><button type="button" data-v="gsd">${IDIOMA.t("GSD")}</button><button type="button" data-v="altura">${IDIOMA.t("Altura")}</button></div>
        <div class="linha-campos">
          <label class="campo" id="vp-c-gsd">${IDIOMA.t("GSD (cm/pixel)")}<input type="number" id="vp-gsd" step="0.1" min="0.3"></label>
          <label class="campo" id="vp-c-alt">${IDIOMA.t("Altura acima do solo (m)")}<input type="number" id="vp-alt" step="1" min="10"></label>
          <label class="campo" title="${IDIOMA.t("Largura da faixa a fotografar (a do corredor das autorizações é outra)")}"${area ? " hidden" : ""}>${IDIOMA.t("Largura da faixa (m)")}<input type="number" id="vp-larg" step="1" min="5"></label>
        </div>
        <div class="linha-campos"${area ? "" : " hidden"}>
          <label class="campo" title="${IDIOMA.t("Vazia: a do lado mais comprido da área")}"${area ? "" : " hidden"}>${IDIOMA.t("Direção das linhas (°)")}<input type="number" id="vp-dir" step="1" min="0" max="360" placeholder="${IDIOMA.t("automática")}"></label>
          <label class="campo"${area ? "" : " hidden"}><span>&nbsp;</span><span style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="vp-cruzada"> ${IDIOMA.t("Grelha cruzada")}</span></label>
        </div>
        <div class="linha-campos">
          <label class="campo">${IDIOMA.t("Sobreposição frontal (%)")}<input type="number" id="vp-frontal" min="50" max="95"></label>
          <label class="campo">${IDIOMA.t("Sobreposição lateral (%)")}<input type="number" id="vp-lateral" min="30" max="95"></label>
        </div>
        <div class="linha-campos">
          <label class="campo">${IDIOMA.t("Velocidade (m/s)")}<input type="number" id="vp-vel" step="0.5" min="1" max="15"></label>
          <label class="campo" id="vp-c-paragem">${IDIOMA.t("Paragem por foto (s)")}<input type="number" id="vp-paragem" step="0.5" min="0"></label>
          <label class="campo">${IDIOMA.t("Margem nas pontas (m)")}<input type="number" id="vp-margem" step="1" min="0"></label>
        </div>
        <label class="campo">${IDIOMA.t("Fotos")}<select id="vp-disparo"><option value="parado">${IDIOMA.t("Paradas em cada foto (mais lento, mais nítido)")}</option><option value="andamento">${IDIOMA.t("Em andamento, por distância (mais rápido)")}</option></select></label>
        <label class="campo" id="vp-c-int">${IDIOMA.t("Intervalo mínimo entre fotos da câmara (s)")}<input type="number" id="vp-int" step="0.1" min="0.3"></label>
        <label class="campo" title="${lig ? IDIOMA.t("Superfícies e pontos do projeto ligado") : IDIOMA.t("Ligue um projeto do Vértice (definições do projeto) para seguir o relevo")}">${IDIOMA.t("Seguir o terreno")}<select id="vp-terreno"${lig ? "" : " disabled"}></select></label>
        <label class="campo">${IDIOMA.t("Gimbal (°)")}<input type="number" id="vp-pitch" min="-90" max="0" step="5"></label>
      </section>
      <section><h2>${IDIOMA.t("Resultado")}</h2><dl class="vp-stat" id="vp-stat"></dl><div id="vp-missoes" style="margin-top:8px"></div><p class="aviso-plano" id="vp-avisos"></p></section>
      <section><h2>${IDIOMA.t("Descolagem e pontos de apoio")} <span class="chip" id="vp-gcp-n"></span></h2>
        <div class="botoes" style="margin-top:0">
          <button class="mini" id="vp-f-desc" title="${IDIOMA.t("Clique no mapa no sítio de onde o drone descola")}">${IDIOMA.t("H Descolagem")}</button>
          <button class="mini" id="vp-f-gcp" title="${IDIOMA.t("Clique no mapa para poe um ponto de apoio (Shift: de verificação)")}">${IDIOMA.t("▲ Ponto de apoio")}</button>
        </div>
        <div class="linha-campos">
          <label class="campo">${IDIOMA.t("Espaçamento (m)")}<input type="number" id="vp-gcp-esp" step="10" min="50"></label>
          <label class="campo"><span>&nbsp;</span><button class="mini" id="vp-gcp-sugerir" style="width:100%">${IDIOMA.t("Sugerir distribuição")}</button></label>
        </div>
        <div id="vp-gcps" style="margin-top:6px"></div>
        <p class="tenue" style="margin-top:6px">${IDIOMA.t("Arraste a descolagem e os pontos no mapa; botão direito apaga um ponto.")}</p>
      </section>
      <section><h2>${IDIOMA.t("Exportar")}</h2>
        <div class="botoes" style="margin-top:0"><button class="principal" id="vp-exportar">${IDIOMA.t("Exportar")}</button><button id="vp-abrir">${IDIOMA.t("Abrir a pasta do voo")}</button></div>
        <p class="suave" id="vp-export-nota" style="margin-top:8px"></p>
      </section>`;
    vooPainel = voo.id;
    ligarLista(); ligarFormulario(); preencher(); desenharResultado();
  }
  function ligarLista() {
    const sel = $("#vp-voo");
    if (!sel) return;
    sel.onchange = () => {
      const id = sel.value;
      V.selecionar(id ? { tipo: V.parteDe(id) ? "parte" : "voo", id } : null);
      const s = atual();
      if (s && temGeo(s.voo)) V.enquadrar(s.voo.linha);
    };
  }

  function preencherDrones(p) {
    const grupos = Object.entries(opcoes.apps).filter(([a]) => a !== "nenhuma").map(([a, app]) => {
      const l = Object.entries(opcoes.drones).filter(([k, d]) => d.app === a && !d.meu && (!d.oculto || k === p.drone));
      return l.length ? `<optgroup label="${esc(app.nome)}">` + l.map(([k, d]) => `<option value="${k}">${esc(d.nome)}</option>`).join("") + "</optgroup>" : "";
    });
    const meus = Object.entries(opcoes.drones).filter(([, d]) => d.meu);
    if (meus.length) grupos.push(`<optgroup label="${IDIOMA.t("Os meus drones")}">` + meus.map(([k, d]) => `<option value="${k}">${esc(d.nome)}</option>`).join("") + "</optgroup>");
    $("#vp-drone").innerHTML = grupos.join("");
  }
  function preencher() {                       // valores do plano nos campos (menos no que tem o cursor)
    const s = atual();
    if (!s || vooPainel !== s.voo.id) return;
    const p = parDe(s.voo), foco = document.activeElement;
    const poe = (id, x) => { const el = $(id); if (el && el !== foco) el.value = x ?? ""; };
    preencherDrones(p);
    const d = opcoes.drones[p.drone] || opcoes.drones.mini4pro;
    poe("#vp-drone", opcoes.drones[p.drone] ? p.drone : "mini4pro");
    $("#vp-res").innerHTML = Object.entries(d.resolucoes).map(([k, v]) => `<option value="${k}">${k === "x" ? IDIOMA.t("Personalizada") : k + " MP"} (${v[0]} × ${v[1]})</option>`).join("");
    poe("#vp-res", d.resolucoes[p.resolucao] ? p.resolucao : Object.keys(d.resolucoes)[0]);
    $("#vp-drone-editar").hidden = !d.meu;
    const cam = Object.values(d.resolucoes)[0];
    $("#vp-camara").textContent = (d.mecanico ? IDIOMA.t("{w} × {h} px · {fov}° na diagonal · obturador mecânico", { w: cam[0], h: cam[1], fov: num(d.fov_diag, 1) })
      : IDIOMA.t("{w} × {h} px · {fov}° na diagonal · obturador eletrónico", { w: cam[0], h: cam[1], fov: num(d.fov_diag, 1) }));
    const exp = [["", IDIOMA.t("Automático: {app}", { app: opcoes.apps[d.app]?.nome || "—" })], ["fly", "DJI Fly (KMZ)"], ["litchi", "Litchi (CSV)"],
                 ...(d.pilot2 ? [["pilot2", "DJI Pilot 2 (KMZ)"]] : []), ["nenhuma", IDIOMA.t("Nenhuma (só planear)")]];
    $("#vp-exp-para").innerHTML = exp.map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join("");
    poe("#vp-exp-para", exp.some(([k]) => k === (p.exportar_para || "")) ? (p.exportar_para || "") : "");
    for (const b of document.querySelectorAll("#vp-modo button")) b.setAttribute("aria-pressed", String(b.dataset.v === p.modo_altura));
    $("#vp-c-gsd").hidden = p.modo_altura !== "gsd"; $("#vp-c-alt").hidden = p.modo_altura !== "altura";
    const valores = { "#vp-gsd": p.gsd_cm, "#vp-alt": p.altura, "#vp-larg": p.largura, "#vp-frontal": p.frontal, "#vp-lateral": p.lateral,
                      "#vp-vel": p.velocidade, "#vp-paragem": p.paragem_s, "#vp-margem": p.margem, "#vp-pitch": p.pitch, "#vp-gcp-esp": p.gcp_espaco,
                      "#vp-int": p.intervalo_s };
    for (const [id, x] of Object.entries(valores)) poe(id, x);
    poe("#vp-dir", p.direcao); $("#vp-cruzada").checked = !!p.cruzada;
    poe("#vp-disparo", p.disparo === "distancia" ? "andamento" : (p.disparo || "parado"));
    const andam = $("#vp-disparo").value === "andamento";
    $("#vp-c-int").hidden = !andam; $("#vp-c-paragem").hidden = andam;
    const intPadrao = (d.intervalo_s || {})[$("#vp-res").value] ?? Object.values(d.intervalo_s || {})[0];
    $("#vp-int").placeholder = intPadrao != null ? `${intPadrao} (este drone)` : "2";
    $("#vp-terreno").innerHTML = (opcoes.terrenos || []).map((t) => `<option value="${esc(t.id)}">${esc(t.nome)}</option>`).join("");
    poe("#vp-terreno", p.terreno || "");
    $("#vp-f-desc").classList.toggle("ativo", ferr === "desc");
    $("#vp-f-gcp").classList.toggle("ativo", ferr === "gcp");
    desenharGcps(s.voo);
  }
  function lerFormulario(v) {
    const n = (id) => { const x = parseFloat(String($(id).value).replace(",", ".")); return isFinite(x) ? x : null; };
    const p = garantirPlano(v).parametros = { ...parDe(v) };
    p.drone = $("#vp-drone").value; p.resolucao = $("#vp-res").value;
    p.gsd_cm = n("#vp-gsd"); p.altura = n("#vp-alt"); p.largura = n("#vp-larg"); p.frontal = n("#vp-frontal"); p.lateral = n("#vp-lateral");
    p.velocidade = n("#vp-vel"); p.paragem_s = n("#vp-paragem"); p.margem = n("#vp-margem"); p.pitch = n("#vp-pitch");
    p.gcp_espaco = n("#vp-gcp-esp"); p.intervalo_s = n("#vp-int");
    if (eArea(v)) { p.direcao = n("#vp-dir"); p.cruzada = $("#vp-cruzada").checked; }
    p.disparo = $("#vp-disparo").value; p.exportar_para = $("#vp-exp-para").value;
    p.terreno = $("#vp-terreno").disabled ? "" : $("#vp-terreno").value;
    for (const k of Object.keys(p)) if (!(k in (opcoes?.padroes || {}))) delete p[k];
  }
  function ligarFormulario() {
    for (const el of painel.querySelectorAll("input[id^=vp-], select[id^=vp-]")) {
      if (el.id === "vp-voo") continue;
      el.addEventListener("change", () => {
        const s = atual(); if (!s) return;
        V.mudar(() => lerFormulario(s.voo));
        if (["vp-drone", "vp-res", "vp-disparo"].includes(el.id)) preencher();
      });
    }
    for (const b of painel.querySelectorAll("#vp-modo button")) b.onclick = () => {
      const s = atual(); if (!s) return;
      V.mudar(() => {
        lerFormulario(s.voo);
        const p = s.voo.plano.parametros;
        if (r?.ok && rChave === chaveDe(s.voo)) { p.altura = r.altura; p.gsd_cm = r.gsd_cm; }   // o mesmo voo no outro campo
        p.modo_altura = b.dataset.v;
      });
      preencher();
    };
    $("#vp-f-desc").onclick = () => usarFerramenta(ferr === "desc" ? null : "desc");
    $("#vp-f-gcp").onclick = () => usarFerramenta(ferr === "gcp" ? null : "gcp");
    $("#vp-gcp-sugerir").onclick = sugerirGcps;
    $("#vp-exportar").onclick = exportar;
    $("#vp-abrir").onclick = abrirPasta;
    // drones do utilizador (os mesmos do Fotogrametria › Planear)
    $("#vp-drone-novo").onclick = () => formDrone(null);
    $("#vp-drone-editar").onclick = () => formDrone(parDe(atual().voo).drone);
    $("#dr-cancelar").onclick = () => { $("#vp-drone-form").hidden = true; };
    $("#dr-gravar").onclick = gravarDrone;
    $("#dr-apagar").onclick = apagarDrone;
  }
  function formDrone(id) {
    const d = id ? opcoes.drones[id] : null, res = d ? Object.values(d.resolucoes)[0] : null;
    $("#vp-drone-form").hidden = false; $("#vp-drone-form").dataset.id = id || ""; $("#dr-erro").textContent = ""; $("#dr-apagar").hidden = !d;
    $("#dr-nome").value = d?.nome || ""; $("#dr-w").value = res?.[0] || ""; $("#dr-h").value = res?.[1] || "";
    $("#dr-fov").value = d && !d.sensor_mm ? d.fov_diag : ""; $("#dr-bat").value = d?.bateria_min || "";
    $("#dr-sensor").value = d?.sensor_mm || ""; $("#dr-focal").value = d?.focal_mm || "";
    $("#dr-app").value = d?.app || "nenhuma"; $("#dr-mec").checked = !!d?.mecanico;
    $("#dr-nome").focus();
  }
  async function gravarDrone() {
    const n = (id) => { const x = parseFloat(String($(id).value).replace(",", ".")); return isFinite(x) ? x : null; };
    try {
      const g = await V.pedir("/api/plano/drone", { drone: { id: $("#vp-drone-form").dataset.id || null, nome: $("#dr-nome").value.trim(),
        w: n("#dr-w"), h: n("#dr-h"), fov_diag: n("#dr-fov"), sensor_mm: n("#dr-sensor"), focal_mm: n("#dr-focal"),
        bateria_min: n("#dr-bat"), app: $("#dr-app").value, mecanico: $("#dr-mec").checked } });
      opcoes = null; await carregarOpcoes();
      const s = atual();
      if (s) V.mudar(() => { lerFormulario(s.voo); s.voo.plano.parametros.drone = g.id; s.voo.plano.parametros.resolucao = "x"; });
      montar();
    } catch (e) { $("#dr-erro").textContent = e.message; }
  }
  async function apagarDrone() {
    const id = $("#vp-drone-form").dataset.id;
    if (!id || !confirm(IDIOMA.t("Apagar o drone \"{nome}\"? Os planos que o usam passam ao Mini 4 Pro.", { nome: opcoes.drones[id]?.nome }))) return;
    try { await V.pedir("/api/plano/drone/apagar", { id }); } catch (e) { V.avisar(e.message, "erro"); return; }
    opcoes = null; await carregarOpcoes();
    const s = atual();
    if (s?.voo.plano?.parametros?.drone === id) V.mudar(() => { s.voo.plano.parametros.drone = "mini4pro"; s.voo.plano.parametros.resolucao = "48"; });
    montar();
  }

  /* ---------------------------------------------------------------- pontos de apoio e descolagem */
  function renomear(gcps) { let a = 0, v = 0; for (const g of gcps) g.nome = g.papel === "apoio" ? `PA${++a}` : `PV${++v}`; }
  function desenharGcps(voo) {
    const l = voo.plano?.gcps || [];
    $("#vp-gcp-n").textContent = l.length ? String(l.length) : "";
    $("#vp-gcps").innerHTML = l.map((g, i) => `<div class="vp-gcp" data-i="${i}"><span><b>${esc(g.nome)}</b>
      <small class="tenue">${g.lat.toFixed(6)}, ${g.lon.toFixed(6)}${g.z != null ? " · Z " + num(g.z, 1) : ""}</small></span>
      <select data-papel><option value="apoio"${g.papel === "apoio" ? " selected" : ""}>${IDIOMA.t("apoio")}</option><option value="verificacao"${g.papel === "verificacao" ? " selected" : ""}>${IDIOMA.t("verificação")}</option></select>
      <button class="mini fantasma" data-tirar title="${IDIOMA.t("Apagar")}">✕</button></div>`).join("");
    for (const el of painel.querySelectorAll(".vp-gcp")) {
      const i = +el.dataset.i;
      el.querySelector("[data-papel]").onchange = (e) => V.mudar(() => { voo.plano.gcps[i].papel = e.target.value; renomear(voo.plano.gcps); });
      el.querySelector("[data-tirar]").onclick = () => V.mudar(() => { voo.plano.gcps.splice(i, 1); renomear(voo.plano.gcps); });
    }
  }
  async function sugerirGcps() {
    const s = atual(); if (!s) return;
    if (s.voo.plano?.gcps?.length && !confirm(IDIOMA.t("Substituir os pontos de apoio atuais pela distribuição sugerida?"))) return;
    V.mudar(() => lerFormulario(s.voo));
    try {
      const g = await V.pedir("/api/voos/plano/gcps", { projeto: projeto(), voo: s.voo.id });
      V.mudar(() => { garantirPlano(s.voo).gcps = g.gcps; });
    } catch (e) { V.avisar(e.message, "erro"); }
  }
  function usarFerramenta(f) {
    ferr = f;
    const dica = $("#dica");
    dica.hidden = !f;
    dica.textContent = f === "desc" ? IDIOMA.t("Clique no sítio de onde o drone vai descolar · Esc cancela")
      : f === "gcp" ? IDIOMA.t("Clique para poe pontos de apoio (Shift: de verificação) · Esc termina") : "";
    $("#mapa").classList.toggle("desenhar", !!f);
    if ($("#vp-f-desc")) { $("#vp-f-desc").classList.toggle("ativo", f === "desc"); $("#vp-f-gcp").classList.toggle("ativo", f === "gcp"); }
  }
  const pontoDe = (px, py) => V.mundo(px, py).map((x) => +x.toFixed(7));
  function debaixo(voo, px, py) {              // ponto de apoio ou descolagem debaixo do rato
    const pl = voo.plano;
    const l = pl?.gcps || [];
    for (let i = l.length - 1; i >= 0; i--) { const [x, y] = V.ecra(l[i].lon, l[i].lat); if (Math.hypot(px - x, py - y) <= 9) return { tipo: "gcp", i }; }
    const d = pl?.descolagem;
    if (d) { const [x, y] = V.ecra(d[0], d[1]); if (Math.hypot(px - x, py - y) <= 11) return { tipo: "desc" }; }
    return null;
  }
  function rato(tipo, px, py, e) {
    const s = atual();
    if (tipo === "esc") { if (ferr) { usarFerramenta(null); return true; } return false; }
    if (!s || !temGeo(s.voo)) return false;
    const voo = s.voo;
    if (tipo === "down") {
      if (ferr === "desc") { V.mudar(() => { garantirPlano(voo).descolagem = pontoDe(px, py); }); usarFerramenta(null); return true; }
      if (ferr === "gcp") {
        V.mudar(() => { const pl = garantirPlano(voo); pl.gcps.push({ nome: "", lon: 0, lat: 0, z: null, papel: e.shiftKey ? "verificacao" : "apoio" });
          const g = pl.gcps[pl.gcps.length - 1]; [g.lon, g.lat] = pontoDe(px, py); renomear(pl.gcps); });
        return true;
      }
      const a = debaixo(voo, px, py);
      if (!a) return false;
      agarrado = { ...a, antes: a.tipo === "gcp" ? [voo.plano.gcps[a.i].lon, voo.plano.gcps[a.i].lat] : [...voo.plano.descolagem], moveu: false };
      return true;
    }
    if (tipo === "move" && agarrado) {
      const q = pontoDe(px, py);
      if (agarrado.tipo === "gcp") { const g = voo.plano.gcps[agarrado.i]; g.lon = q[0]; g.lat = q[1]; } else voo.plano.descolagem = q;
      agarrado.moveu = true; return true;
    }
    if (tipo === "up" && agarrado) {
      const a = agarrado; agarrado = null;
      if (!a.moveu) return true;
      const fim = pontoDe(px, py);
      const poe = (c) => { if (a.tipo === "gcp") { const g = voo.plano.gcps[a.i]; g.lon = c[0]; g.lat = c[1]; } else voo.plano.descolagem = c; };
      poe(a.antes); V.mudar(() => poe(fim));    // o desfazer volta ao sítio de antes de arrastar
      return true;
    }
    if (tipo === "hover") {
      const a = debaixo(voo, px, py);
      $("#mapa").style.cursor = a ? "move" : ferr ? "" : $("#mapa").style.cursor;
      return !!a;
    }
    if (tipo === "menu") {
      const a = debaixo(voo, px, py);
      if (a?.tipo === "gcp") V.mudar(() => { voo.plano.gcps.splice(a.i, 1); renomear(voo.plano.gcps); });
      return true;
    }
    return false;
  }

  /* ---------------------------------------------------------------- cálculo */
  const chaveDe = (voo) => { const p = projeto(); return JSON.stringify([voo.id, voo.linha, voo.plano?.parametros, voo.plano?.descolagem, p.ligacao, p.sistema, p.meia_largura]); };
  function talvezCalcular() {
    const s = atual();
    const k = s && temGeo(s.voo) ? chaveDe(s.voo) : null;
    if (k === chave) return;
    chave = k; clearTimeout(tCalc);
    if (!k) { r = null; rChave = null; desenharResultado(); return; }
    tCalc = setTimeout(calcular, 300);
  }
  async function calcular() {
    const s = atual();
    if (!s || !temGeo(s.voo)) return;
    const n = ++nPedido, k = chaveDe(s.voo);
    try {
      const res = await V.pedir("/api/voos/plano/calcular", { projeto: projeto(), voo: s.voo.id });
      if (n !== nPedido) return;              // já há um pedido mais recente
      r = res; rChave = k;
    } catch (e) { if (n === nPedido) { r = { ok: false, avisos: [e.message] }; rChave = k; } }
    desenharResultado(); V.pedirDesenho();
  }
  function desenharResultado() {
    const el = $("#vp-stat");
    if (!el) return;
    const s = atual();
    const valido = r && s && rChave === chaveDe(s.voo);
    $("#vp-sistema").textContent = valido && r.epsg ? (projeto().ligacao?.projeto ? IDIOMA.t("Sistema EPSG {epsg} (do projeto ligado)", { epsg: r.epsg }) : projeto().sistema ? IDIOMA.t("Sistema EPSG {epsg}", { epsg: r.epsg }) : IDIOMA.t("Sistema EPSG {epsg} (automático)", { epsg: r.epsg })) : "";
    const app = valido ? opcoes.apps[r.app] : null;
    $("#vp-exportar").textContent = app?.formato === "csv" ? IDIOMA.t("Exportar CSV (Litchi), KML, DXF e pontos")
      : app?.formato === "kmz" ? IDIOMA.t("Exportar KMZ ({app}), KML, DXF e pontos", { app: app.nome }) : IDIOMA.t("Exportar KML, DXF e pontos");
    if (!valido || !r.ok) {
      el.innerHTML = ""; $("#vp-missoes").innerHTML = "";
      $("#vp-avisos").textContent = valido ? (r.avisos || []).join(" ") : IDIOMA.t("A calcular…");
      $("#vp-exportar").disabled = true; return;
    }
    const linhas = [
      [IDIOMA.t("Altura acima do solo"), `${num(r.altura)} m`], ["GSD", `${num(r.gsd_cm, 2)} cm/pixel`],
      [IDIOMA.t("Pegada de cada foto"), `${num(r.pegada[0])} × ${num(r.pegada[1])} m`],
      [IDIOMA.t("Linhas / fotos"), IDIOMA.t("{l} linhas a {el} m · {f} fotos a {ef} m", { l: r.linhas.length, el: num(r.espacamento_linhas, 1), f: r.fotos, ef: num(r.espacamento_fotos, 1) })],
      r.andamento ? [IDIOMA.t("Em andamento"), IDIOMA.t("{v} m/s · uma foto a cada {s} s · {w} waypoints", { v: num(r.velocidade, 1), s: num(r.segundos_por_foto, 1), w: r.waypoints_n })]
                  : [IDIOMA.t("Paradas"), IDIOMA.t("{w} waypoints (um por foto)", { w: r.waypoints_n })],
      ...(eArea(s.voo) ? [[IDIOMA.t("Área"), `${num(r.area_ha, 2)} ha`], [IDIOMA.t("Direção das linhas"), `${num(r.direcao)}°${parDe(s.voo).direcao == null ? " " + IDIOMA.t("(automática)") : ""}`]]
                       : [[IDIOMA.t("Eixo"), `${num(r.comprimento_m)} m`]]),
      [IDIOMA.t("Tempo total (estimado)"), r.missoes.length > 1 ? IDIOMA.t("{min} min em {n} missões", { min: num(r.minutos_total), n: r.missoes.length })
        : IDIOMA.t("{min} min em {n} missão", { min: num(r.minutos_total), n: r.missoes.length })],
      [IDIOMA.t("Altura dos waypoints"), r.altura_min === r.altura_max ? `${num(r.altura_min)} m` : IDIOMA.t("{min} a {max} m (relevo)", { min: num(r.altura_min), max: num(r.altura_max) })],
    ];
    el.innerHTML = linhas.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join("");
    $("#vp-missoes").innerHTML = r.missoes.map((m, i) => `<div class="vp-miss"><i style="background:${CORES[i % CORES.length]}"></i>
      <span>${IDIOMA.t("Missão {n}: {f} fotos · {min} min · {km} km", { n: i + 1, f: m.fotos ?? m.n, min: num(m.minutos), km: num(m.distancia_m / 1000, 2) })}</span></div>`).join("");
    $("#vp-avisos").textContent = (r.avisos || []).join(" ");
    $("#vp-exportar").disabled = false;
  }

  /* ---------------------------------------------------------------- exportar */
  async function exportar() {
    const s = atual(); if (!s) return;
    const b = $("#vp-exportar"); b.disabled = true;
    try {
      if (V.sujo() || !s.voo.pasta) await V.gravar();
      const s2 = atual();
      if (V.sujo() || !s2?.voo.pasta) { V.avisar(IDIOMA.t("O projeto não ficou guardado; nada foi exportado."), "erro"); return; }
      const e = await V.pedir("/api/voos/plano/exportar", { pasta: V.pasta(), voo: s2.voo.id });
      V.mudar(() => { garantirPlano(s2.voo).exportado_em = e.exportado_em; });
      const nota = $("#vp-export-nota");
      if (nota) nota.textContent = `${e.ficheiros.join(", ")} · ${e.como}`;
      V.avisar(IDIOMA.t("Plano exportado: {n} ficheiros na pasta do voo.", { n: e.ficheiros.length }), "ok");
    } catch (e) { V.avisar(IDIOMA.t("Não foi possível exportar: ") + e.message, "erro", 10000); }
    finally { if ($("#vp-exportar")) desenharResultado(); }
  }
  function abrirPasta() {
    const s = atual();
    if (!s?.voo.pasta || !s.bloco.pasta || (s.pai && !s.pai.pasta)) { V.avisar(IDIOMA.t("Guarde primeiro o projeto (a pasta do voo ainda não existe).")); return; }
    const sub = s.pai ? `${s.bloco.pasta}/${s.pai.pasta}/${s.voo.pasta}` : `${s.bloco.pasta}/${s.voo.pasta}`;   // uma parte: subpasta do voo
    V.pedir("/api/voos/abrir-pasta", { pasta: V.pasta(), sub }).catch((e) => V.avisar(e.message, "erro"));
  }

  /* ---------------------------------------------------------------- desenho por cima do mapa */
  function porCima(ctx) {
    const s = atual();
    if (!s || !temGeo(s.voo)) return;
    const voo = s.voo;
    const traco = (pts, fechar) => { ctx.beginPath(); pts.forEach((c, i) => { const [x, y] = V.ecra(c[0], c[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); if (fechar) ctx.closePath(); };
    ctx.save(); ctx.setLineDash([]); ctx.lineJoin = "round"; ctx.lineCap = "round";
    if (r?.ok && rChave === chaveDe(voo)) {
      traco(r.faixa_ll, true); ctx.fillStyle = "rgba(242,194,0,.10)"; ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = "rgba(242,194,0,.7)"; ctx.stroke();
      r.missoes.forEach((m, i) => {           // o caminho do drone, por missão
        const pts = r.waypoints_ll.slice(m.inicio, m.inicio + m.n);
        if (pts.length < 2) return;
        traco(pts); ctx.lineWidth = 2; ctx.strokeStyle = CORES[i % CORES.length]; ctx.stroke();
      });
      if (V.mPorPx(voo.linha[0][1]) < 1.2) {  // as fotos só com zoom
        ctx.fillStyle = "rgba(255,255,255,.85)";
        for (const f of r.fotos_ll) { const [x, y] = V.ecra(f[0], f[1]); ctx.beginPath(); ctx.arc(x, y, 2, 0, 2 * Math.PI); ctx.fill(); }
      }
    }
    const desc = voo.plano?.descolagem || (r?.ok && rChave === chaveDe(voo) ? r.descolagem_ll : null);
    if (desc) {
      const [x, y] = V.ecra(desc[0], desc[1]);
      ctx.beginPath(); ctx.arc(x, y, 10, 0, 2 * Math.PI); ctx.fillStyle = voo.plano?.descolagem ? "#f2c200" : "rgba(242,194,0,.55)"; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = "#1c2126"; ctx.stroke();
      ctx.fillStyle = "#1c2126"; ctx.font = '700 12px "Segoe UI", sans-serif'; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("H", x, y + 0.5);
    }
    for (const g of voo.plano?.gcps || []) {
      const [x, y] = V.ecra(g.lon, g.lat);
      ctx.beginPath();
      if (g.papel === "apoio") { ctx.moveTo(x, y - 8); ctx.lineTo(x + 7, y + 5); ctx.lineTo(x - 7, y + 5); }
      else { ctx.moveTo(x, y - 8); ctx.lineTo(x + 7, y); ctx.lineTo(x, y + 8); ctx.lineTo(x - 7, y); }
      ctx.closePath(); ctx.fillStyle = g.papel === "apoio" ? "#4fc3f7" : "#7fd18b"; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = "#1c2126"; ctx.stroke();
      ctx.font = '600 11px "Segoe UI", sans-serif'; ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.7)"; ctx.strokeText(g.nome, x + 10, y); ctx.fillStyle = "#fff"; ctx.fillText(g.nome, x + 10, y);
    }
    ctx.restore();
  }

  /* ---------------------------------------------------------------- ligação ao voos.js */
  async function atualizar() {
    if (V.modo() !== "plano") return;
    const pid = projeto()?.ligacao?.projeto || "";
    if (!opcoes || opcoesDe !== pid) { await carregarOpcoes(); montar(); }
    if (estadoAgora() !== estadoPainel || !$("#vp-voo")) montar();
    else preencher();
    talvezCalcular(); desenharResultado();
  }
  V.desenharPorCima(porCima);
  V.ratoMapa(rato);
  V.aoAtualizar(() => { atualizar(); });
  V.aoMudarModo((m) => { if (m !== "plano") { usarFerramenta(null); return; } estadoPainel = null; atualizar(); });
  window.VOOS_PLANO = { recalcular: () => { chave = null; talvezCalcular(); }, resultado: () => r };
})();
