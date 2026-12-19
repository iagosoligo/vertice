// topo_rotundas.js — Rotundas no separador Superfície: anel, ramos ligados às estradas, altimetria em plano,
// superfície de projeto (referência para volumes), DXF e KML. Geometria em rotunda_geo.js.

(function () {
  "use strict";
  const RG = window.ROTUNDA_GEO, G = window.ESTRADA_GEO, AN = window.ANALISE, A = AN.A;
  const fmt = (v, c = 2) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
  const num = (t) => parseFloat(String(t).replace(",", "."));

  let rotundas = [];   // guardadas (coordenadas locais): { id, nome, centro, Re, anel, galgavel, comprimento, plano, transversal, ramos }
  let atual = null, geo = null;

  /* ---------------------------------------------------------------- painel e lista */
  const css = document.createElement("style");
  css.textContent = `
  #painel-rotunda { position: absolute; top: 56px; right: 12px; width: 560px; max-height: calc(100% - 80px); overflow-y: auto; z-index: 6;
    background: rgba(28,33,38,.97); border: 1px solid var(--linha); border-radius: 8px; padding: 10px 12px; font-size: 13px; }
  #painel-rotunda h4 { margin: 12px 0 6px; font-size: 13px; color: var(--destaque); }
  #painel-rotunda .cab { display: flex; gap: 6px; align-items: center; }
  #painel-rotunda .cab strong { font-size: 14px; }
  #painel-rotunda input, #painel-rotunda select { font: inherit; font-size: 12px; color: var(--texto); background: #12161a; border: 1px solid var(--linha);
    border-radius: 3px; padding: 2px 4px; }
  #painel-rotunda .grelha { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px 8px; }
  #painel-rotunda .grelha label { display: flex; flex-direction: column; color: var(--suave); font-size: 12px; gap: 2px; }
  #painel-rotunda .grelha input { width: 100%; text-align: right; }
  #painel-rotunda table { width: 100%; border-collapse: collapse; }
  #painel-rotunda th { color: var(--suave); font-weight: 500; font-size: 11px; text-align: left; padding: 2px; }
  #painel-rotunda td { padding: 1px 2px; }
  #painel-rotunda td input { width: 100%; text-align: right; }
  #painel-rotunda td select { width: 100%; min-width: 120px; }
  #painel-rotunda.recolhido > :not(.cab) { display: none; }
  #painel-rotunda.recolhido { width: auto; }
  #painel-rotunda button { font-size: 12px; padding: 2px 8px; }
  #painel-rotunda button.x { color: #ff8a8a; padding: 0 6px; }
  #painel-rotunda .acoes { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; align-items: center; }
  #painel-rotunda .nota { color: var(--suave); font-size: 12px; margin: 4px 0; }
  #painel-rotunda .avisos { color: #FF8A8A; font-size: 12px; margin-top: 6px; }
  #painel-rotunda .avisos:empty { display: none; }`;
  document.head.appendChild(css);
  const painel = document.createElement("div");
  painel.id = "painel-rotunda"; painel.hidden = true;
  $("#ed-ponto").parentElement.appendChild(painel);

  const caixaLista = document.createElement("div");
  caixaLista.innerHTML = `<h3>${IDIOMA.t("Rotundas")}</h3>
    <p class="nota" style="margin-top:0">${IDIOMA.t("Anel, ramos ligados às estradas e superfície de projeto.")}</p>
    <div class="grupo-botoes"><button id="btn-rotunda-nova">${IDIOMA.t("Nova rotunda")}</button></div>
    <div class="lista-perfis" id="lista-rotundas"></div>`;
  $("#lista-estradas").parentElement.after(caixaLista);

  /* ---------------------------------------------------------------- utilidades */
  const local = (rot, x, y) => [x - rot.centro[0], y - rot.centro[1]];      // relativo ao centro
  const doCentro = (rot, p) => [p[0] + rot.centro[0], p[1] + rot.centro[1]];
  function estradas() { return window.ESTRADAS?.lista?.() || []; }
  function estradaPorId(id) {
    const a = window.ESTRADAS?.atual?.();
    return a?.id === id ? a : estradas().find((e) => e.id === id) || null;
  }
  // onde o eixo de uma estrada atravessa o círculo de raio R à volta do centro: [{ d, xy, az (direção da estrada) }]
  // (uma estrada que passa pela rotunda atravessa-o duas vezes: dá dois ramos)
  function cruzamentos(est, rot, R) {
    const g = G.diretriz(est.pis, est.pk0); if (g.erro) return [];
    const f = (d) => { const p = G.avaliarDiretriz(g.els, d); return { p, v: Math.hypot(p.xy[0] - rot.centro[0], p.xy[1] - rot.centro[1]) - R }; };
    const out = [];
    let ant = f(0), dAnt = 0;
    for (let d = 0.5; dAnt < g.comprimento - 1e-9; d += 0.5) {
      const dd = Math.min(d, g.comprimento), cur = f(dd);
      if (ant.v * cur.v <= 0 && !(ant.v === 0 && out.length)) {   // bissecção
        let a = dAnt, b = dd;
        for (let k = 0; k < 40; k++) { const m = (a + b) / 2; if (f(a).v * f(m).v <= 0) b = m; else a = m; }
        const r = f((a + b) / 2); out.push({ d: (a + b) / 2, xy: r.p.xy, az: r.p.az });
      }
      ant = cur; dAnt = dd;
    }
    return out;
  }
  const angDe = (rot, xy) => { const [x, y] = local(rot, ...xy); return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360; };
  const difAng = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  // o cruzamento de um ramo: o que fica mais perto do azimute do ramo
  function cruzamentoDoRamo(est, rot, q, R) {
    const cs = cruzamentos(est, rot, R); if (!cs.length) return null;
    return cs.reduce((m, c) => (difAng(angDe(rot, c.xy), q.az) < difAng(angDe(rot, m.xy), q.az) ? c : m));
  }

  /* ---------------------------------------------------------------- cálculo e painel */
  function recalcular() {
    if (!atual) return;
    geo = RG.geometria(atual);
    desenharPainel();
    desenhar();
    autoguardar();
  }
  const LISTA = () => rotundas, DEFINIR = (l) => { rotundas = l; }, PREFIXO = "r";
  // gestor da obra (topo_obra.js): mostrar/esconder, cor, nome, duplicar, apagar
  function alterar(id, campos) {
    const x = LISTA().find((o) => o.id === id); if (!x) return;
    Object.assign(x, campos); if (atual?.id === id) Object.assign(atual, campos);
    agendarGravacao(); desenharLista(); if (atual?.id === id) desenharPainel(); desenhar(); AN.preencherReferencias?.();
  }
  function apagar(id) {
    if (atual?.id === id) fechar();
    DEFINIR(LISTA().filter((o) => o.id !== id));
    agendarGravacao(); desenharLista(); desenhar(); AN.preencherReferencias?.(); window.ESTRADAS?.atual?.() && window.ESTRADAS.recalcular();
  }
  function duplicar(id) {
    const x = LISTA().find((o) => o.id === id); if (!x) return;
    let nome = x.nome + IDIOMA.t(" (cópia)"), k = 2; while (LISTA().some((o) => o.nome === nome)) nome = IDIOMA.t("{nome} (cópia {k})", { nome: x.nome, k: k++ });
    LISTA().push({ ...structuredClone(x), id: PREFIXO + Date.now().toString(36), nome });
    agendarGravacao(); desenharLista();
  }
  // cada alteração fica guardada na lista da obra
  function autoguardar() {
    if (!atual) return;
    const copia = structuredClone(atual), i = LISTA().findIndex((o) => o.id === atual.id);
    if (i >= 0) LISTA()[i] = { ...LISTA()[i], ...copia }; else LISTA().push({ visivel: true, ...copia });
    agendarGravacao(); desenharLista(); window.OBRA?.atualizar();
  }

  function desenharPainel() {
    if (!atual) { painel.hidden = true; return; }
    painel.hidden = false;
    const r = atual, p = r.plano || (r.plano = { z0: 0, i: 0, dir: 0 });
    const opcoesEstradas = (sel) => `<option value="">—</option>` + estradas().map((e) => `<option value="${escapar(e.id)}" ${e.id === sel ? "selected" : ""}>${escapar(e.nome)}</option>`).join("");
    const linhas = r.ramos.map((q, i) => `<tr>
      <td class="nota">${i + 1}</td>
      <td><select data-ramo="${i}:estrada" aria-label="${IDIOMA.t("Estrada ligada ao ramo {n}", { n: i + 1 })}">${opcoesEstradas(q.estrada)}</select></td>
      ${["az", "entrada", "saida", "ilheu"].map((k) => `<td><input data-ramo="${i}:${k}" value="${q[k] ?? ""}" aria-label="${IDIOMA.t("{k} do ramo {n}", { k, n: i + 1 })}"></td>`).join("")}
      <td><select data-ramo="${i}:ilheuForma" aria-label="${IDIOMA.t("Forma do ilhéu do ramo {n}", { n: i + 1 })}" ${q.ilheu ? "" : `disabled title="${IDIOMA.t("Sem ilhéu (largura 0)")}"`}>
        <option value="arredondado" ${q.ilheuForma !== "triangular" ? "selected" : ""}>${IDIOMA.t("arredondado")}</option><option value="triangular" ${q.ilheuForma === "triangular" ? "selected" : ""}>${IDIOMA.t("triangular")}</option></select></td>
      ${["Rentrada", "Rsaida"].map((k) => `<td><input data-ramo="${i}:${k}" value="${q[k] ?? ""}" aria-label="${IDIOMA.t("{k} do ramo {n}", { k, n: i + 1 })}"></td>`).join("")}
      <td style="white-space:nowrap">${q.estrada ? `<button data-rasante="${i}" title="${IDIOMA.t("Põe um PIV na estrada, no bordo do anel, à cota da rotunda")}">${IDIOMA.t("Rasante")}</button>` : ""}
        <button class="x" data-tirar-ramo="${i}" aria-label="${IDIOMA.t("Tirar ramo {n}", { n: i + 1 })}">✕</button></td></tr>`).join("");
    painel.innerHTML = `
      <div class="cab"><strong>${IDIOMA.t("Rotunda")}</strong><input id="ro-nome" value="${escapar(r.nome)}" style="width:170px" aria-label="${IDIOMA.t("Nome da rotunda")}">
        <span style="margin-left:auto"></span><button id="ro-recolher" aria-expanded="${!painel.classList.contains("recolhido")}" title="${IDIOMA.t("Recolher o painel para ver a rotunda")}">${painel.classList.contains("recolhido") ? "▾" : "▴"}</button>
        <button id="ro-fechar" aria-label="${IDIOMA.t("Fechar")}">✕</button></div>
      <h4>${IDIOMA.t("Anel")}</h4>
      <div class="grelha">
        <label>${IDIOMA.t("Centro E")}<input data-campo="cx" value="${(r.centro[0] + S.ox).toFixed(3)}"></label>
        <label>${IDIOMA.t("Centro N")}<input data-campo="cy" value="${(r.centro[1] + S.oy).toFixed(3)}"></label>
        <label>${IDIOMA.t("Raio exterior (m)")}<input data-campo="Re" value="${r.Re}"></label>
        <label>${IDIOMA.t("Largura do anel (m)")}<input data-campo="anel" value="${r.anel}"></label>
        <label>${IDIOMA.t("Galgável (m)")}<input data-campo="galgavel" value="${r.galgavel}"></label>
        <label>${IDIOMA.t("Ramos: comprimento (m)")}<input data-campo="comprimento" value="${r.comprimento}"></label>
        <label>${IDIOMA.t("Ilha central: raio")}<input value="${geo && !geo.erro ? fmt(geo.Rg) : "—"}" disabled></label>
        <label>${IDIOMA.t("Eixo do anel: raio")}<input value="${geo && !geo.erro ? fmt((geo.Re + geo.Ri) / 2) : "—"}" disabled></label>
      </div>
      <h4>${IDIOMA.t("Altimetria")}</h4>
      <div class="grelha">
        <label>${IDIOMA.t("Cota no centro")}<input data-plano="z0" value="${p.z0}"></label>
        <label>${IDIOMA.t("Inclinação do plano (%)")}<input data-plano="i" value="${p.i}"></label>
        <label>${IDIOMA.t("Desce para (°, de E)")}<input data-plano="dir" value="${p.dir}"></label>
        <label>${IDIOMA.t("Transversal p/ fora (%)")}<input data-campo="transversal" value="${r.transversal}"></label>
        <label title="${IDIOMA.t("Ao longo do bordo exterior: a parte da secção da estrada de cada ramo para fora do bordo (lancil, passeio, valeta…) e o talude até ao terreno; sem estrada, só o talude com as inclinações ao lado")}"><input type="checkbox" data-talude="ativos" ${opcTal(r).ativos ? "checked" : ""}> ${IDIOMA.t("Secção do bordo")}</label>
        <label>${IDIOMA.t("Aterro (H:1)")}<input data-talude="aterro" value="${opcTal(r).aterro}"></label>
        <label>${IDIOMA.t("Escavação (H:1)")}<input data-talude="escavacao" value="${opcTal(r).escavacao}"></label>
      </div>
      <div class="acoes"><button id="ro-ajustar">${IDIOMA.t("Ajustar ao terreno")}</button>
        <span class="nota">${IDIOMA.t("com inclinação máxima de")} <input id="ro-imax" value="3" style="width:38px"> %</span></div>
      <h4>${IDIOMA.t("Ramos")} <span class="nota">${IDIOMA.t("(a entrada fica à direita de quem chega)")}</span></h4>
      <table><thead><tr><th>#</th><th>${IDIOMA.t("Estrada")}</th><th>${IDIOMA.t("Az (°)")}</th><th>${IDIOMA.t("Entrada")}</th><th>${IDIOMA.t("Saída")}</th><th>${IDIOMA.t("Ilhéu")}</th><th title="${IDIOMA.t("Forma do ilhéu separador")}">${IDIOMA.t("Forma")}</th><th>${IDIOMA.t("R entr.")}</th><th>${IDIOMA.t("R saída")}</th><th></th></tr></thead>
        <tbody>${linhas}</tbody></table>
      <div class="acoes"><button id="ro-ramo">${IDIOMA.t("+ Ramo")}</button><button id="ro-ramos-estradas">${IDIOMA.t("Ramos das estradas que chegam")}</button></div>
      <p class="nota">${IDIOMA.t("Ao escolher a estrada de um ramo, o azimute e as larguras vêm da diretriz e da secção tipo dela. “Rasante” põe um PIV nessa estrada, no bordo do anel, à cota da rotunda.")}</p>
      <div class="avisos">${(geo?.erro ? [geo.erro] : geo?.avisos || []).map((a) => `<div>${escapar(a)}</div>`).join("")}</div>
      <div class="acoes" style="margin-top:10px">
        <button class="principal" id="ro-guardar">${IDIOMA.t("Guardar rotunda")}</button><button id="ro-dxf">${IDIOMA.t("Exportar DXF")}</button>
        <button id="ro-impl" title="${IDIOMA.t("Centro, bordos, anel, concordâncias e ramos, em CSV e DXF, para o campo")}">${IDIOMA.t("Pontos de implantação…")}</button>
        ${rotundas.some((x) => x.id === r.id) ? `<button class="perigo" id="ro-apagar">${IDIOMA.t("Apagar")}</button>` : ""}</div>`;
    ligarPainel();
  }

  function ligarPainel() {
    const r = atual;
    $("#ro-nome").onchange = (e) => { r.nome = e.target.value.trim() || r.nome; };
    $("#ro-fechar").onclick = fechar;
    $("#ro-recolher").onclick = () => { painel.classList.toggle("recolhido"); desenharPainel(); };
    painel.querySelectorAll("[data-campo]").forEach((inp) => inp.onchange = () => {
      const k = inp.dataset.campo, v = num(inp.value); if (!isFinite(v)) return;
      if (k === "cx") r.centro[0] = v - S.ox; else if (k === "cy") r.centro[1] = v - S.oy; else r[k] = v;
      setTimeout(recalcular, 0);
    });
    painel.querySelectorAll("[data-talude]").forEach((inp) => inp.onchange = () => {
      r.taludes = { ...(r.taludes || {}) }; const k = inp.dataset.talude;
      if (k === "ativos") r.taludes.ativos = inp.checked; else { const v = num(inp.value); if (isFinite(v) && v > 0) r.taludes[k] = v; }
      setTimeout(recalcular, 0);
    });
    painel.querySelectorAll("[data-plano]").forEach((inp) => inp.onchange = () => { const v = num(inp.value); if (isFinite(v)) { r.plano[inp.dataset.plano] = v; setTimeout(recalcular, 0); } });
    painel.querySelectorAll("[data-ramo]").forEach((inp) => inp.onchange = () => {
      const [i, k] = inp.dataset.ramo.split(":"), q = r.ramos[+i];
      if (k === "estrada") { q.estrada = inp.value || null; if (q.estrada) ligarEstrada(q); }
      else if (k === "ilheuForma") q.ilheuForma = inp.value;
      else { const v = num(inp.value); q[k] = isFinite(v) ? v : 0; }
      setTimeout(recalcular, 0);
    });
    painel.querySelectorAll("[data-tirar-ramo]").forEach((b) => b.onclick = () => { r.ramos.splice(+b.dataset.tirarRamo, 1); setTimeout(recalcular, 0); });
    painel.querySelectorAll("[data-rasante]").forEach((b) => b.onclick = () => ajustarRasante(r.ramos[+b.dataset.rasante]));
    $("#ro-ramo").onclick = () => {
      // no meio do maior intervalo entre ramos
      const azs = r.ramos.map((q) => ((+q.az % 360) + 360) % 360).sort((a, b) => a - b);
      let az = 90;
      if (azs.length) { let mg = -1; azs.forEach((a, k) => { const b = k + 1 < azs.length ? azs[k + 1] : azs[0] + 360; if (b - a > mg) { mg = b - a; az = (a + (b - a) / 2) % 360; } }); }
      r.ramos.push({ az: +az.toFixed(1), entrada: 4, saida: 4, ilheu: 0, Rentrada: 15, Rsaida: 20, estrada: null });
      setTimeout(recalcular, 0);
    };
    $("#ro-ramos-estradas").onclick = () => {
      let n = 0;
      n = ramosDasEstradas(r);
      mensagem(n ? (n === 1 ? IDIOMA.t("1 ramo acrescentado a partir das estradas que chegam à rotunda.") : IDIOMA.t("{n} ramos acrescentados a partir das estradas que chegam à rotunda.", { n })) : IDIOMA.t("Nenhuma estrada guardada chega ao círculo dos ramos desta rotunda."), !n);
      setTimeout(recalcular, 0);
    };
    $("#ro-ajustar").onclick = () => ajustarAoTerreno(num($("#ro-imax").value) || 3);
    $("#ro-guardar").onclick = guardar;
    $("#ro-dxf").onclick = exportarDXF;
    $("#ro-impl").onclick = () => window.IMPLANTACAO?.abrir("rotunda");
    const ap = $("#ro-apagar");
    if (ap) ap.onclick = () => { if (confirm(IDIOMA.t("Apagar a rotunda “{nome}”?", { nome: r.nome }))) { rotundas = rotundas.filter((x) => x.id !== r.id); agendarGravacao(); fechar(); desenharLista(); } };
  }

  /* ---------------------------------------------------------------- ramos ligados a estradas */
  function ligarEstrada(q, c) {
    const e = estradaPorId(q.estrada), r = atual; if (!e) return;
    // sem cruzamento dado: o que fica mais perto do azimute atual do ramo
    c = c || cruzamentoDoRamo(e, r, q, r.Re + (r.comprimento || 20)) || cruzamentoDoRamo(e, r, q, r.Re);
    if (!c) { mensagem(IDIOMA.t("A estrada “{nome}” não chega à rotunda (não atravessa o círculo dos ramos).", { nome: e.nome }), true); return; }
    const [x, y] = local(r, ...c.xy);
    q.az = +(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360).toFixed(2);
    // a estrada vai para a rotunda (entra) ou sai dela?
    const u = [x, y].map((v) => v / Math.hypot(x, y)), entra = Math.cos(c.az) * u[0] + Math.sin(c.az) * u[1] < 0;
    const lg = window.SECCAO?.larguras(e, c.d + (e.pk0 || 0));
    if (lg) { q.entrada = +(entra ? lg.direita : lg.esquerda).toFixed(2); q.saida = +(entra ? lg.esquerda : lg.direita).toFixed(2); }
  }
  // um ramo por cada vez que o eixo de uma estrada atravessa o círculo dos ramos (sem repetir os que já existem)
  function ramosDasEstradas(r) {
    let n = 0;
    for (const e of estradas()) for (const c of cruzamentos(e, r, r.Re + (r.comprimento || 20))) {
      const az = angDe(r, c.xy);
      if (r.ramos.some((q) => q.estrada === e.id && difAng(q.az, az) < 5)) continue;
      const q = { az, entrada: 4, saida: 4, ilheu: 0, Rentrada: 15, Rsaida: 20, estrada: e.id };
      ligarEstrada(q, c); r.ramos.push(q); n++;
    }
    return n;
  }
  function ajustarRasante(q) {
    const e = estradaPorId(q.estrada), r = atual; if (!e || !geo || geo.erro) return;
    const c = cruzamentoDoRamo(e, r, q, r.Re);
    if (!c) { mensagem(IDIOMA.t("A estrada não chega ao bordo do anel."), true); return; }
    const [x, y] = local(r, ...c.xy), z = +cotaR(r, geo, x, y).toFixed(3);
    const piv = e.pivs.find((v) => Math.abs(v.d - c.d) < 3);
    if (piv) piv.z = z; else { e.pivs.push({ d: c.d, z, R: 0 }); e.pivs.sort((a, b) => a.d - b.d); }
    // a estrada guardada e a que estiver aberta são cópias: atualizar as duas
    const guardada = estradas().find((x2) => x2.id === e.id);
    if (guardada && guardada !== e) guardada.pivs = structuredClone(e.pivs);
    if (window.ESTRADAS.atual()?.id === e.id) window.ESTRADAS.recalcular();
    agendarGravacao();
    mensagem(IDIOMA.t("Rasante de “{nome}”: PIV no PK {n} à cota {z} (bordo do anel).", { nome: e.nome, n: AN.pk(c.d + (e.pk0 || 0)), z: fmt(z, 3) }));
  }
  function ajustarAoTerreno(imax) {
    const r = atual, ix = AN.terrenoTin().ix; if (!ix || !geo || geo.erro) return;
    const am = [];
    for (let k = 0; k < 72; k++) {
      const t = (k * Math.PI) / 36;
      for (const R of [geo.Rg, (geo.Rg + geo.Re) / 2, geo.Re]) {
        const x = R * Math.cos(t), y = R * Math.sin(t), z = AN.avaliar(ix, x + r.centro[0], y + r.centro[1]);
        if (z === z) am.push([x, y, z]);
      }
    }
    const p = RG.ajustarPlano(am, imax);
    if (!p) { mensagem(IDIOMA.t("Não há terreno suficiente debaixo da rotunda para ajustar o plano."), true); return; }
    r.plano = { z0: p.z0, i: p.i, dir: p.dir };
    recalcular();
    mensagem(IDIOMA.t("Plano ajustado ao terreno: cota {z0} no centro, {i} % a descer para {dir}°", { z0: fmt(p.z0, 3), i: fmt(p.i, 2), dir: fmt(p.dir, 0) }) + (p.limitado ? ` (limitado a ${imax} %).` : "."));
  }

  /* ---------------------------------------------------------------- ações */
  function colocar(x, y) {
    atual = { id: "r" + Date.now().toString(36), nome: IDIOMA.t("Rotunda {n}", { n: rotundas.length + 1 }), centro: [x, y], Re: 20, anel: 7, galgavel: 1.5,
              comprimento: 20, transversal: 2, plano: { z0: 0, i: 0, dir: 0 }, ramos: [] };
    geo = RG.geometria(atual);
    ajustarAoTerreno(3);
    ramosDasEstradas(atual);
    recalcular();
    mensagem(atual.ramos.length ? IDIOMA.t("Rotunda criada com {n} ramos das estradas que chegam. Ajuste o raio, o anel e os ramos no painel.", { n: atual.ramos.length }) : IDIOMA.t("Rotunda criada. Ajuste o raio, o anel e os ramos no painel."));
  }
  function guardar() {
    if (!atual) return;
    autoguardar(); desenharPainel(); AN.preencherReferencias?.();
    mensagem(IDIOMA.t("Rotunda “{nome}” guardada (as alterações também se guardam sozinhas).", { nome: atual.nome }));
  }
  function abrir(id) { const r = rotundas.find((x) => x.id === id); if (r) { r.visivel = true; atual = structuredClone(r); painel.classList.remove("recolhido"); recalcular(); } }
  function fechar() { atual = null; geo = null; painel.hidden = true; desenhar(); window.OBRA?.atualizar(); }
  function desenharLista() {
    $("#lista-rotundas").innerHTML = rotundas.map((r) => `<div class="item-perfil"><span>${escapar(r.nome)}<small>${IDIOMA.t("R {Re} m · {ramos} ramos", { Re: fmt(r.Re, 1), ramos: r.ramos.length })}</small></span>
      <button data-rotunda="${escapar(r.id)}">${IDIOMA.t("Abrir")}</button><span></span></div>`).join("");
    $("#lista-rotundas").querySelectorAll("[data-rotunda]").forEach((b) => b.onclick = () => abrir(b.dataset.rotunda));
  }

  /* ---------------------------------------------------------------- cota dos ramos ligados a estradas */
  // O ramo passa gradualmente da cota do plano da rotunda (no anel) para a cota da estrada (na boca), ponto a ponto
  // através do ramo (com a inclinação transversal da estrada): sem degrau entre a rotunda e a estrada.
  const cacheCorr = new Map();
  function correcoesRamos(r, g) {
    const lista = window.ESTRADAS?.lista?.() || [], aberta = window.ESTRADAS?.atual?.();
    const est = (id) => (aberta?.id === id ? aberta : lista.find((e) => e.id === id));
    const chave = JSON.stringify([r, r.ramos.map((q) => est(q.estrada) || null)]);
    const c = cacheCorr.get(r.id); if (c && c.chave === chave) return c.v;
    const v = [];
    g.ramos.forEach((gq, k) => {
      const q = r.ramos[k], e = q?.estrada && est(q.estrada); if (!e || !window.SECCAO?.cotaProjeto) return;
      const geo = G.diretriz(e.pis, e.pk0); if (geo.erro) return;
      const M = [(gq.fimS[0] + gq.fimE[0]) / 2, (gq.fimS[1] + gq.fimE[1]) / 2], Rm = Math.hypot(M[0], M[1]); if (Rm < 1e-6) return;
      const u = [M[0] / Rm, M[1] / Rm], n = [-u[1], u[0]], w = Math.hypot(gq.fimS[0] - gq.fimE[0], gq.fimS[1] - gq.fimE[1]) / 2 + 1;
      // a estrada cruza a boca: o cruzamento mais próximo do centro da boca
      const R = r.Re + (r.comprimento || 20), Mw = doCentro(r, M);
      let melhor = null, dm = Infinity;
      for (const cz of cruzamentos(e, r, R)) { const pt = G.avaliarDiretriz(geo.els, cz.d).xy, d = Math.hypot(pt[0] - Mw[0], pt[1] - Mw[1]); if (d < dm) { dm = d; melhor = cz.d; } }
      if (melhor === null || dm > w + 2) return;
      const pos = G.avaliarDiretriz(geo.els, melhor), nL = [-Math.sin(pos.az), Math.cos(pos.az)];
      const amostras = [];   // diferença estrada − plano, de metro a metro através da boca
      for (let l = -w; l <= w + 1e-9; l += 1) {
        const P = [M[0] + n[0] * l, M[1] + n[1] * l], Pw = doCentro(r, P), o = -((Pw[0] - pos.xy[0]) * nL[0] + (Pw[1] - pos.xy[1]) * nL[1]);
        const zE = window.SECCAO.cotaProjeto(e, melhor, o), zP = RG.cota(r, g, P[0], P[1]);
        amostras.push([l, isFinite(zE) && isFinite(zP) ? zE - zP : 0]);
      }
      v.push({ u, n, Rm, w, amostras, est: e, d: melhor, pos });
    });
    cacheCorr.set(r.id, { chave, v }); return v;
  }
  function correcao(r, g, x, y) {   // x, y relativos ao centro da rotunda
    for (const c of correcoesRamos(r, g)) {
      const al = x * c.u[0] + y * c.u[1], la = x * c.n[0] + y * c.n[1];
      if (al <= r.Re || al > c.Rm + 0.5 || Math.abs(la) > c.w + 0.5) continue;
      const t = Math.min(1, (al - r.Re) / Math.max(1e-6, c.Rm - r.Re)), A = c.amostras;
      let dz = A[0][1];
      for (let i = 1; i < A.length; i++) if (la <= A[i][0] || i === A.length - 1) { const f = Math.max(0, Math.min(1, (la - A[i - 1][0]) / (A[i][0] - A[i - 1][0] || 1))); dz = A[i - 1][1] + f * (A[i][1] - A[i - 1][1]); break; }
      return t * dz;
    }
    return 0;
  }
  const campoAj = (r, x, y) => window.AJUSTES?.campo?.("rotunda", r.id, x, y) || 0;   // pontos de controlo (Obra → Ajustes)
  const cotaR = (r, g, x, y) => RG.cota(r, g, x, y) + correcao(r, g, x, y) + campoAj(r, x, y);

  /* ---------------------------------------------------------------- taludes */
  // Do contorno exterior (arcos do anel e concordâncias das esquinas; as bocas dos ramos ficam de fora, porque aí a estrada
  // continua com os seus próprios taludes), perpendicular ao contorno e para fora, até encontrar o terreno das estradas:
  // aterro (pavimento acima do terreno, a descer) ou escavação (abaixo, a subir), com as inclinações da rotunda (H:V).
  const cacheTal = new Map();
  const opcTal = (r) => ({ ativos: r.taludes?.ativos !== false, aterro: +(r.taludes?.aterro) || 1.5, escavacao: +(r.taludes?.escavacao) || 1, max: 80 });
  function taludes(r, g) {
    // secção do bordo: ao longo do bordo exterior (anel e concordâncias; as bocas dos ramos ficam de fora), a parte da
    // secção da estrada do ramo mais próximo para fora do bordo (lancil, passeio, valeta…) e o talude até ao terreno
    const o = opcTal(r); if (!o.ativos || !g || g.erro || !window.SECCAO?.varrerBordo) return null;
    if (!AN.terrenoTin?.()?.ix) return null;
    const cor = correcoesRamos(r, g);
    const chave = JSON.stringify(r) + "|" + S.tri.length + "|" + S.pontos.length + "|" + JSON.stringify(cor.map((c) => [c.est, c.d]));
    const c0 = cacheTal.get(r.id); if (c0 && c0.chave === chave) return c0.v;
    const ct = RG.contorno(g, 1), n = ct.length; if (n < 3) return null;
    const boca = new Set();
    for (const q of g.ramos) { const i = ct.indexOf(q.fimS), j = ct.indexOf(q.fimE); if (i < 0 || j < 0) continue; for (let k = i; k !== j; k = (k + 1) % n) boca.add(k); }
    const area = ct.reduce((s, p, i) => { const q = ct[(i + 1) % n]; return s + p[0] * q[1] - q[0] * p[1]; }, 0), ccw = area > 0;
    const fallback = { fixos: [], tal: { corte: o.escavacao, aterro: o.aterro, arredondamento: 1 } };
    const perfilDe = (B) => {
      if (!cor.length) return fallback;
      const ang = Math.atan2(B[1], B[0]); let best = null, bd = Infinity;
      for (const c of cor) { let d = Math.abs(ang - Math.atan2(c.u[1], c.u[0])); if (d > Math.PI) d = 2 * Math.PI - d; if (d < bd) { bd = d; best = c; } }
      const W = doCentro(r, B), nL = [-Math.sin(best.pos.az), Math.cos(best.pos.az)];
      const oo = -((W[0] - best.pos.xy[0]) * nL[0] + (W[1] - best.pos.xy[1]) * nL[1]);
      return window.SECCAO.perfilBordo(best.est, best.d, oo > 0 ? 1 : -1) || fallback;
    };
    // troços entre bocas (sem bocas: o contorno inteiro, fechado)
    const ini = boca.size ? [...boca].find((k) => !boca.has((k + 1) % n)) + 1 : 0, troços = [];
    let atualT = [];
    for (let s0 = 0; s0 <= n; s0++) {
      const i = (ini + s0) % n; atualT.push(i);
      if (boca.has(i) || s0 === n) { if (atualT.length > 1) troços.push(atualT); atualT = [i]; if (boca.has(i)) atualT = []; }
    }
    const v = { linhas: [], marcas: [], pontos: [], tri: [] };
    for (const tr of troços) {
      const pfs = [], cam = tr.map((i, q) => {
        const ant = q > 0 ? ct[tr[q - 1]] : ct[i], seg = q + 1 < tr.length ? ct[tr[q + 1]] : ct[i];
        let tx = seg[0] - ant[0], ty = seg[1] - ant[1]; const L = Math.hypot(tx, ty) || 1; tx /= L; ty /= L;
        const B = ct[i]; pfs.push(perfilDe(B));
        return { p: doCentro(r, B), z: cotaR(r, g, B[0], B[1]), n: ccw ? [ty, -tx] : [-ty, tx], t: q };
      });
      const res = window.SECCAO.varrerBordo(cam, (t) => pfs[t]);
      if (!res) continue;
      const base = v.pontos.length; v.pontos.push(...res.pontos); res.tri.forEach((t) => v.tri.push(t.map((q) => q + base)));
      v.linhas.push(...res.linhas); v.marcas.push(...res.marcas);
    }
    cacheTal.set(r.id, { chave, v }); return v;
  }

  /* ---------------------------------------------------------------- superfície de projeto */
  function superficie(id) {
    const r = atual?.id === id ? atual : rotundas.find((x) => x.id === id); if (!r) return null;
    const g = RG.geometria(r); if (g.erro) return null;
    const m = RG.malha(r, g), t = taludes(r, g);
    for (const p of m.pontos) p[2] += correcao(r, g, p[0], p[1]) + campoAj(r, p[0], p[1]);   // ramos: até à cota da estrada na boca
    const pontos = m.pontos.map((p, i) => [String(i), p[0] + r.centro[0] + S.ox, p[1] + r.centro[1] + S.oy, p[2]]), tris = m.tri.slice();
    if (t) { const b0 = pontos.length; t.pontos.forEach((p, i) => pontos.push([String(b0 + i), p[0] + S.ox, p[1] + S.oy, p[2]])); t.tri.forEach((q) => tris.push(q.map((k) => k + b0))); }
    return { pontos, triangulos: tris };
  }
  function opcoesReferencia() { return rotundas.map((r) => ({ id: r.id, nome: IDIOMA.t("Rotunda · ") + r.nome })); }

  /* ---------------------------------------------------------------- desenho no mapa */
  window.desenharRotundas = (traco) => {
    const todas = [...rotundas.filter((r) => r.id !== atual?.id), ...(atual ? [atual] : [])];
    for (const r of todas) {
      if (r !== atual && r.visivel === false) continue;   // escondida no gestor da obra
      const g = r === atual ? geo : RG.geometria(r); if (!g || g.erro) continue;
      const aberta = r === atual, abs = (p) => doCentro(r, p);
      const cor = r.cor || (aberta ? "#FF6B6B" : "rgba(255,107,107,.6)");
      traco([...RG.contorno(g, 1).map(abs), abs(RG.contorno(g, 1)[0])], false, cor, aberta ? 2.2 : 1.4);
      const tl = taludes(r, g);
      if (tl) {
        for (const [a, b] of tl.marcas) traco([a, b], false, "rgba(230,232,234,.25)", 1);
        for (const l of tl.linhas) { const [cor, larg, tr] = window.SECCAO.estiloLinha(l.codigo); ctx.save(); ctx.setLineDash(tr); traco(l.pts.map((p) => [p[0], p[1]]), false, cor, larg); ctx.restore(); }
      }
      const circ = (R, c, l, tr) => { const pts = Array.from({ length: 121 }, (_, k) => abs([R * Math.cos(k * Math.PI / 60), R * Math.sin(k * Math.PI / 60)]));
        ctx.save(); if (tr) ctx.setLineDash([6, 5]); traco(pts, false, c, l); ctx.restore(); };
      circ(g.Ri, cor, aberta ? 1.6 : 1); circ(g.Rg, "rgba(230,232,234,.6)", 1);
      if (aberta) circ((g.Re + g.Ri) / 2, "rgba(230,232,234,.35)", 1, true);
      for (const q of g.ramos) {
        if (q.ilheu) traco([...q.ilheu.map(abs), abs(q.ilheu[0])], false, "rgba(230,232,234,.8)", 1);
        if (aberta) {
          ctx.save(); ctx.setLineDash([4, 4]); traco([abs([g.Re * q.u[0], g.Re * q.u[1]]), abs([(g.Re + g.Lr) * q.u[0], (g.Re + g.Lr) * q.u[1]])], false, "rgba(230,232,234,.5)", 1); ctx.restore();
          const [x, y] = paraEcra(...abs([(g.Re + g.Lr + 2) * q.u[0], (g.Re + g.Lr + 2) * q.u[1]]));
          ctx.fillStyle = "#e6e8ea"; ctx.font = "12px Segoe UI, Arial"; ctx.textAlign = "center"; ctx.fillText(String(q.i + 1), x, y);
        }
      }
      const [cx, cy] = paraEcra(...r.centro);
      ctx.strokeStyle = cor; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(cx - 6, cy); ctx.lineTo(cx + 6, cy); ctx.moveTo(cx, cy - 6); ctx.lineTo(cx, cy + 6); ctx.stroke();
    }
  };

  /* ---------------------------------------------------------------- DXF */
  async function exportarDXF() {
    const r = atual; if (!r || !geo || geo.erro) return;
    const g = geo, abs = (p) => { const q = doCentro(r, p); return [q[0] + S.ox, q[1] + S.oy]; };
    const lado = (c) => c && { F: abs(c.F), R: c.R, T1: abs(c.T1), T2: abs(c.T2) };
    const m = RG.malha(r, g); for (const p of m.pontos) p[2] += correcao(r, g, p[0], p[1]) + campoAj(r, p[0], p[1]);
    const cotas = [];
    for (let k = 0; k < 12; k++) for (const R of [g.Ri, g.Re]) {
      const t = (k * Math.PI) / 6, x = R * Math.cos(t), y = R * Math.sin(t);
      // só no pavimento: no bordo exterior, fora das bocas dos ramos
      if (R === g.Re && !g.arcos.some((a) => { let tt = t; while (tt < a.a0) tt += 2 * Math.PI; return tt <= a.a1; }) && g.ramos.length) continue;
      cotas.push([...abs([x, y]), cotaR(r, g, x, y)]);
    }
    for (const q of g.ramos) for (const p of [q.fimE, q.fimS]) cotas.push([...abs(p), cotaR(r, g, ...p)]);
    const corpo = { ...CTX, rotunda: {
      nome: r.nome, centro: abs([0, 0]), Re: g.Re, Ri: g.Ri, Rg: g.Rg, Lr: g.Lr, plano: r.plano, transversal: r.transversal,
      arcos: g.arcos.map((a) => ({ a0: (a.a0 * 180) / Math.PI, a1: (a.a1 * 180) / Math.PI })),
      ramos: g.ramos.map((q) => ({ n: q.i + 1, az: q.az, entrada: q.entrada, saida: q.saida, Rentrada: q.Rentrada, Rsaida: q.Rsaida,
        ent: lado(q.ent), sai: lado(q.sai), fimE: abs(q.fimE), fimS: abs(q.fimS), ilheu: q.ilheu ? q.ilheu.map(abs) : null,
        eixo: [abs([g.Re * q.u[0], g.Re * q.u[1]]), abs([(g.Re + g.Lr) * q.u[0], (g.Re + g.Lr) * q.u[1]])] })),
      cotas, faces: [...m.tri.map((t) => t.map((i) => [...abs([m.pontos[i][0], m.pontos[i][1]]), m.pontos[i][2]])),
        ...((taludes(r, g) || {}).tri || []).map((t) => t.map((i) => { const q = taludes(r, g).pontos[i]; return [q[0] + S.ox, q[1] + S.oy, q[2]]; }))],
      taludes: ((taludes(r, g) || {}).linhas || []).map((l) => ({ codigo: l.codigo, pts: l.pts.map((p) => [p[0] + S.ox, p[1] + S.oy, p[2]]) })),
      marcas_talude: ((taludes(r, g) || {}).marcas || []).map(([a, b]) => [[a[0] + S.ox, a[1] + S.oy], [b[0] + S.ox, b[1] + S.oy]]),
    } };
    try {
      const res = await pedir("/api/topo/rotunda-dxf", corpo);
      mensagem(IDIOMA.t("Gravado {arquivo} (rotunda em coordenadas reais, com a superfície de projeto). Use \"Abrir pasta\".", { arquivo: res.arquivo }));
    } catch (e) { mensagem(IDIOMA.t("Não foi possível exportar a rotunda: ") + e.message, "erro"); }
  }

  /* ---------------------------------------------------------------- gravar com a superfície */
  const dadosAnteriores = window.dadosSuperficie;
  window.dadosSuperficie = () => ({ ...dadosAnteriores(),
    rotundas: rotundas.map((r) => {
      const g = RG.geometria(r);
      return { ...r, centro: [r.centro[0] + S.ox, r.centro[1] + S.oy],
               // contorno em coordenadas reais, para o KML
               contorno: g.erro ? [] : RG.contorno(g, 2).map((p) => [+(p[0] + r.centro[0] + S.ox).toFixed(3), +(p[1] + r.centro[1] + S.oy).toFixed(3)]) };
    }) });
  const carregarAnterior = window.carregarSuperficie;
  window.carregarSuperficie = (d) => {
    carregarAnterior(d);
    rotundas = (Array.isArray(d.rotundas) ? d.rotundas : []).map((r) => ({ ...r, contorno: undefined, centro: [r.centro[0] - S.ox, r.centro[1] - S.oy] }));
    atual = null; painel.hidden = true; desenharLista();
  };

  $("#btn-rotunda-nova").onclick = () => {
    fechar(); ferramenta("perfil"); A.desenho = { tipo: "rotunda", pts: [] };
    mensagem(IDIOMA.t("Clique no centro da nova rotunda."));
  };
  // troços de uma estrada dentro do círculo dos ramos das rotundas ligadas a ela (aí a estrada não tem secção)
  function intervalos(est) {
    const out = [];
    for (const r of [...rotundas.filter((x) => x.id !== atual?.id), ...(atual ? [atual] : [])]) {
      if (!r.ramos.some((q) => q.estrada === est.id)) continue;
      const g = G.diretriz(est.pis, est.pk0); if (g.erro) continue;
      const R = r.Re + (r.comprimento || 20);
      const ds = [0, ...cruzamentos(est, r, R).map((c) => c.d), g.comprimento];
      for (let k = 0; k + 1 < ds.length; k++) {
        const m = G.avaliarDiretriz(g.els, (ds[k] + ds[k + 1]) / 2).xy;
        if (Math.hypot(m[0] - r.centro[0], m[1] - r.centro[1]) < R) out.push([ds[k], ds[k + 1]]);
      }
    }
    return out;
  }
  // desfazer/refazer (topo_historico.js): repõe a lista e reabre o que estava aberto, se ainda existir
  function repor(lista) {
    const id = atual?.id; rotundas = structuredClone(lista);
    if (id && rotundas.some((x) => x.id === id)) abrir(id); else if (atual) fechar();
    desenharLista(); desenhar(); window.OBRA?.atualizar();
  }
  // cotas para a vista do pavimento (Ajustes): o bordo exterior e o interior do anel, com as cotas da superfície
  function cotasVista(r) {
    const g = RG.geometria(r); if (g.erro) return null;
    const ext = RG.contorno(g, 1).map((p) => [...doCentro(r, p), cotaR(r, g, p[0], p[1])]);
    const Ri = r.Re - r.anel, int = Array.from({ length: 96 }, (_, k) => { const a = (k / 96) * 2 * Math.PI, p = [Ri * Math.cos(a), Ri * Math.sin(a)]; return [...doCentro(r, p), cotaR(r, g, p[0], p[1])]; });
    return { ext, int, centro: r.centro };
  }
  window.ROTUNDAS = { cotasVista, repor, colocar, superficie, opcoesReferencia, intervalos, lista: () => rotundas, atual: () => atual,
                      abrir, fechar, alterar, apagar, duplicar, nova: () => $("#btn-rotunda-nova").click() };
})();
