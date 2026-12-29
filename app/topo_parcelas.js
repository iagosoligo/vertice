// topo_parcelas.js — Parcelas (separador "Parcelas" da Superfície), à maneira das parcels do Civil 3D
//   - criar: ferramenta "＋ Parcela" e clique dentro de uma área fechada pelas linhas do CAD (uma linha fechada ou várias
//     que se cruzam); o contorno encontra-se sozinho (CAD_GEO.regiaoEm);
//   - "vivas": cada parcela guarda o ponto onde se clicou e volta a encontrar o contorno sempre que as linhas mudam;
//   - etiqueta (nome, área, perímetro, anotação) mostrável por parcela ou em todas; preenchimento e cor por parcela;
//   - lista com total das áreas e quadro de áreas em CSV; guardam-se com o desenho (obra.json) e saem no DXF.
(function () {
  "use strict";
  const CG = window.CAD_GEO;
  if (!CG || !window.CAD) return;
  const CORES = ["#4fc3f7", "#81c784", "#ffb74d", "#ba68c8", "#f06292", "#4db6ac", "#fff176", "#9575cd"];
  let parcelas = [], sel = null, editar = null;
  let opc = { mostrar: true, campos: { nome: true, area: true, perimetro: false, anotacao: true }, unidade: "m2", decimais: 2 };

  const num = (v, c) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
  // a área desconta as ilhas (edifícios ou outras áreas fechadas dentro da parcela)
  const area = (p) => (p.pts?.length >= 3 ? CG.areaComIlhas({ pts: p.pts, ilhas: p.ilhas || [] }) : 0);
  const perim = (p) => (p.pts?.length >= 3 ? CG.perimetro(p.pts) : 0);
  const txtArea = (a) => (opc.unidade === "ha" ? IDIOMA.t("{n} ha", { n: num(a / 10000, Math.max(4, opc.decimais)) }) : `${num(a, opc.decimais)} m²`);
  // a etiqueta: onde o utilizador a pôs (arrastada) ou o centro da parcela, se cair dentro (e fora das ilhas)
  const posEtiqueta = (p) => {
    if (p.etqPos) return p.etqPos;
    // o centro, se ficar dentro da parcela e com folga das ilhas (um ponto sobre a aresta de uma ilha não serve)
    const folga = ((typeof REGRAS !== "undefined" && REGRAS?.config?.altura_texto_mm) || 2) * ((typeof REGRAS !== "undefined" && REGRAS?.config?.escala) || 500) / 1000 * 2;
    const c = CG.centroide(p.pts), naIlha = (p.ilhas || []).some((il) => CG.dentroPol(c[0], c[1], il) || CG.maisProximo({ pts: il, fechada: true }, c[0], c[1]).d < folga);
    return CG.dentroPol(c[0], c[1], p.pts) && !naIlha ? c : p.seed;
  };
  const z3 = (q) => [q[0], q[1], q[2] ?? 0];
  // linhas fechadas do CAD dentro do contorno da parcela (candidatas a descontar: edifícios, tanques, canteiros…)
  const dentroDaParcela = (p) => !p.pts ? [] : window.CAD.linhas().filter((l) => l.fechada && l.pts.length >= 3
    && l.pts.every((q) => CG.dentroPol(q[0], q[1], p.pts)) && Math.abs(CG.areaAssinada(l.pts)) < Math.abs(CG.areaAssinada(p.pts)) - 1e-6);
  // as ilhas descontadas: só as que o utilizador marcou (e que ainda existem e estão dentro)
  const ilhasDe = (p) => dentroDaParcela(p).filter((l) => (p.descontar || []).includes(l.id)).map((l) => l.pts.map(z3));
  function textoEtiqueta(p) {
    const l = [];
    if (opc.campos.nome) l.push(p.nome);
    if (opc.campos.area) l.push(txtArea(area(p)));
    if (opc.campos.perimetro) l.push(`P = ${num(perim(p), 2)} m`);
    if (opc.campos.anotacao && p.anotacao) l.push(...String(p.anotacao).split(/\r?\n/).filter(Boolean));
    return l;
  }
  const gravar = () => { agendarGravacao(); painel(); desenhar(); };

  /* ---------------------------------------------------------------- recalcular (as linhas mudaram) */
  function recalcular() {
    const linhas = window.CAD.linhas();
    for (const p of parcelas) {
      if (p.linha) {   // parcela ligada a uma polilinha do CAD: o contorno é a própria linha
        const l = linhas.find((q) => q.id === p.linha);
        if (l && l.fechada && l.pts.length >= 3) { p.pts = l.pts.map(z3); p.erro = false; const c = CG.centroide(p.pts); if (CG.dentroPol(c[0], c[1], p.pts)) p.seed = c; }
        else p.erro = true;
        p.ilhas = ilhasDe(p); continue;
      }
      const r = CG.regiaoComIlhasEm(linhas, p.seed[0], p.seed[1]);
      if (r) { p.pts = r.pts.map(z3); p.erro = false; } else p.erro = true;
      // parcela unida (topo_divisao.js): a região de cada semente a mais junta-se ao contorno
      if (r && p.sementes?.length && window.DIVISAO_GEO) for (const s of p.sementes) {
        if (CG.dentroPol(s[0], s[1], p.pts)) continue;
        const r2 = CG.regiaoComIlhasEm(linhas, s[0], s[1]), u = r2 && window.DIVISAO_GEO.uniaoPts(p.pts, r2.pts.map(z3));
        if (u && !u.erro) p.pts = u.anel.map(z3); else p.erro = true;
      }
      p.ilhas = ilhasDe(p);   // sem contorno: fica o último
    }
  }
  window.CAD.aoMudar(() => { recalcular(); painel(); });

  /* ---------------------------------------------------------------- ferramenta */
  const anteriorClique = window.cliqueAnalise;
  window.cliqueAnalise = (f, x, y, e) => {
    if (f !== "cad:parcela") return anteriorClique ? anteriorClique(f, x, y, e) : false;
    // dentro de uma parcela que já existe: seleciona-a
    const ja = parcelas.filter((p) => p.pts && CG.dentroPol(x, y, p.pts)).sort((a, b) => area(a) - area(b))[0];
    const r = CG.regiaoComIlhasEm(window.CAD.linhas(), x, y);
    if (ja && (!r || Math.abs(CG.areaComIlhas(r) - area(ja)) < 1e-6)) { sel = ja.id; editar = null; painel(); desenhar(); mensagem(IDIOMA.t("Parcela “{nome}” selecionada.", { nome: ja.nome })); return true; }
    if (!r) { mensagem(IDIOMA.t("Esse sítio não está dentro de uma área fechada pelas linhas do CAD (verifique se as linhas se tocam ou cruzam)."), true); return true; }
    let n = parcelas.length + 1; while (parcelas.some((p) => p.nome === IDIOMA.t("Parcela {n}", { n }))) n++;
    const p = { id: "pc" + Date.now().toString(36), nome: IDIOMA.t("Parcela {n}", { n }), seed: [x, y], pts: r.pts.map(z3), ilhas: [], descontar: [],
                anotacao: "", cor: CORES[parcelas.length % CORES.length], preenchimento: "solido", etiqueta: true, visivel: true };
    parcelas.push(p); sel = p.id; gravar();
    const nd = dentroDaParcela(p).length;
    mensagem(IDIOMA.t("{nome}: {area}, perímetro {per} m.", { nome: p.nome, area: txtArea(area(p)), per: num(perim(p), 2) }) + (nd ? " " + (nd === 1 ? IDIOMA.t("Tem 1 área fechada lá dentro: para descontar, ✎ na lista.") : IDIOMA.t("Tem {n} áreas fechadas lá dentro: para descontar, ✎ na lista.", { n: nd })) : "") + " " + IDIOMA.t("Clique noutra área para mais uma parcela."));
    return true;
  };

  /* ---------------------------------------------------------------- parcelas por polilinha (escolher ou desenhar) */
  function novaParcela(extra) {
    let n = parcelas.length + 1; while (parcelas.some((p) => p.nome === IDIOMA.t("Parcela {n}", { n }))) n++;
    const p = { id: "pc" + Date.now().toString(36), nome: IDIOMA.t("Parcela {n}", { n }), ilhas: [], descontar: [], anotacao: "", cor: CORES[parcelas.length % CORES.length],
                preenchimento: "solido", etiqueta: true, visivel: true, ...extra };
    parcelas.push(p); sel = p.id; recalcular(); gravar();
    mensagem(IDIOMA.t("{nome}: {p}, perímetro {p2} m (ligada à polilinha: acompanha-a se a editar).", { nome: p.nome, p: txtArea(area(p)), p2: num(perim(p), 2) }));
    return p;
  }
  let desenho = null, ratoP = null;
  const clique2 = window.cliqueAnalise;
  window.cliqueAnalise = (f, x, y, e) => {
    if (f === "cad:parcela-linha") {
      const r0 = cv.getBoundingClientRect(), sx = e.clientX - r0.left, sy = e.clientY - r0.top; let melhor = null, dm = 10;
      for (const l of window.CAD.linhas()) {
        if (!l.fechada || l.pts.length < 3) continue;
        for (let i = 0; i < l.pts.length; i++) { const a = paraEcra(l.pts[i][0], l.pts[i][1]), b = paraEcra(l.pts[(i + 1) % l.pts.length][0], l.pts[(i + 1) % l.pts.length][1]);
          const vx = b[0] - a[0], vy = b[1] - a[1], t = Math.max(0, Math.min(1, ((sx - a[0]) * vx + (sy - a[1]) * vy) / (vx * vx + vy * vy || 1))), d = Math.hypot(a[0] + t * vx - sx, a[1] + t * vy - sy);
          if (d < dm) { dm = d; melhor = l; } }
      }
      if (!melhor) { mensagem(IDIOMA.t("Clique em cima de uma polilinha fechada do CAD."), true); return true; }
      const ja = parcelas.find((p) => p.linha === melhor.id); if (ja) { sel = ja.id; painel(); desenhar(); mensagem(IDIOMA.t("Essa polilinha já é a “{nome}”.", { nome: ja.nome })); return true; }
      const c = CG.centroide(melhor.pts); novaParcela({ linha: melhor.id, seed: [c[0], c[1]] }); return true;
    }
    if (f === "cad:parcela-desenhar") { (desenho = desenho || []).push([x, y]); desenharLeve(); return true; }
    return clique2 ? clique2(f, x, y, e) : false;
  };
  function acabarDesenho() {
    const P = desenho; desenho = null; ratoP = null;
    if (!P || P.length < 3) { mensagem(IDIOMA.t("Uma parcela precisa de pelo menos 3 vértices."), true); desenharLeve(); return; }
    const e = window.CAD.estado(); e.camadas = e.camadas || [];
    if (!e.camadas.some((c) => c.nome === "PARCELAS")) e.camadas.push({ nome: "PARCELAS", cor: "#81c784", tipo: "continua", visivel: true });
    const zs = (x, y) => { try { const z = typeof zSuperficie === "function" ? zSuperficie(x, y) : NaN; return z === z ? z : 0; } catch (er) { return 0; } };
    const id = "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 4);
    e.linhas.push({ id, camada: "PARCELAS", pts: P.map((q) => [q[0], q[1], zs(q[0], q[1])]), fechada: true });
    window.CAD.repor(e); agendarGravacao();
    const c = CG.centroide(P); novaParcela({ linha: id, seed: [c[0], c[1]] });
  }
  cv.addEventListener("dblclick", (ev) => { if (S.ferr !== "cad:parcela-desenhar") return; ev.stopImmediatePropagation(); ev.preventDefault(); if (desenho?.length > 3) desenho.pop(); acabarDesenho(); }, true);
  cv.addEventListener("mousemove", (ev) => { if (S.ferr === "cad:parcela-desenhar" && desenho) { const r0 = cv.getBoundingClientRect(); ratoP = paraMundo(ev.clientX - r0.left, ev.clientY - r0.top); desenharLeve(); } });
  document.addEventListener("keydown", (ev) => {
    if (S.ferr !== "cad:parcela-desenhar" || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) return;
    if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ev.stopImmediatePropagation(); acabarDesenho(); }
    else if (ev.key === "Backspace" && desenho?.length) { ev.preventDefault(); ev.stopImmediatePropagation(); desenho.pop(); desenharLeve(); }
    else if (ev.key === "Escape") { ev.stopImmediatePropagation(); desenho = null; ferramenta("cad:selecionar"); }
  }, true);
  const sobre2 = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = (...a) => {
    if (sobre2) sobre2(...a);
    if (S.ferr !== "cad:parcela-desenhar" || !desenho?.length) return;
    const P = [...desenho, ...(ratoP ? [ratoP] : [])];
    ctx.save(); ctx.strokeStyle = "#81c784"; ctx.fillStyle = "rgba(129,199,132,.15)"; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.beginPath();
    P.forEach((q, i) => { const [sx, sy] = paraEcra(q[0], q[1]); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); }); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  };

  /* ---------------------------------------------------------------- arrastar a etiqueta */
  let arrastoEtq = null;
  const etiquetaEm = (sx, sy) => parcelas.find((p) => p._caixa && p.visivel !== false && p.etiqueta !== false && opc.mostrar
    && Math.abs(sx - p._caixa.x) <= p._caixa.w && Math.abs(sy - p._caixa.y) <= p._caixa.h);
  cv.addEventListener("mousedown", (e) => {
    if (S.ferr !== "cad:parcela" || e.button !== 0) return;
    const r = cv.getBoundingClientRect(), p = etiquetaEm(e.clientX - r.left, e.clientY - r.top); if (!p) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const [x, y] = paraMundo(e.clientX - r.left, e.clientY - r.top), [ex, ey] = posEtiqueta(p);
    arrastoEtq = { p, dx: ex - x, dy: ey - y, moveu: false }; sel = p.id;
  }, true);
  window.addEventListener("mousemove", (e) => {
    if (!arrastoEtq) { if (S.ferr === "cad:parcela") { const r = cv.getBoundingClientRect(); cv.style.cursor = etiquetaEm(e.clientX - r.left, e.clientY - r.top) ? "move" : ""; } return; }
    e.stopImmediatePropagation();
    const r = cv.getBoundingClientRect(), [x, y] = paraMundo(e.clientX - r.left, e.clientY - r.top);
    arrastoEtq.p.etqPos = [x + arrastoEtq.dx, y + arrastoEtq.dy]; arrastoEtq.moveu = true; desenhar();
  }, true);
  window.addEventListener("mouseup", (e) => {
    if (!arrastoEtq) return; e.stopImmediatePropagation();
    const a = arrastoEtq; arrastoEtq = null; cv.style.cursor = "";
    if (a.moveu) { gravar(); mensagem(IDIOMA.t("Etiqueta de “{nome}” mudada de sítio (Repor posição no editor da parcela).", { nome: a.p.nome })); } else { painel(); desenhar(); }
  }, true);

  /* ---------------------------------------------------------------- desenhar */
  const anel = (pts) => { pts.forEach((q, i) => { const [x, y] = paraEcra(q[0], q[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); };
  const tracar = (pts, ilhas) => { ctx.beginPath(); anel(pts); for (const h of ilhas || []) anel(h); };
  const padroes = new Map();
  function padrao(tipo, cor) {
    const k = tipo + cor; if (padroes.has(k)) return padroes.get(k);
    const c = document.createElement("canvas"); c.width = c.height = 12; const g = c.getContext("2d");
    g.strokeStyle = cor; g.lineWidth = 1; g.beginPath(); g.moveTo(0, 12); g.lineTo(12, 0); g.moveTo(-6, 6); g.lineTo(6, -6); g.moveTo(6, 18); g.lineTo(18, 6);
    if (tipo === "cruzado") { g.moveTo(0, 0); g.lineTo(12, 12); g.moveTo(-6, 6); g.lineTo(6, 18); g.moveTo(6, -6); g.lineTo(18, 6); }
    g.stroke(); const p = ctx.createPattern(c, "repeat"); padroes.set(k, p); return p;
  }
  const anteriorBase = window.desenharAnalise;
  window.desenharAnalise = () => {
    // as parcelas por baixo das linhas do CAD (que são desenhadas pelo anterior)
    for (const p of parcelas) {
      if (p.visivel === false || !p.pts) continue;
      ctx.save(); tracar(p.pts, p.ilhas);
      if (p.preenchimento === "solido") { ctx.globalAlpha = 0.16; ctx.fillStyle = p.cor; ctx.fill("evenodd"); }
      else if (p.preenchimento === "diagonal" || p.preenchimento === "cruzado") { ctx.globalAlpha = 0.55; ctx.fillStyle = padrao(p.preenchimento, p.cor); ctx.fill("evenodd"); }
      ctx.restore();
    }
    anteriorBase?.();
    if (!opc.mostrar) return;
    const cfg = (typeof REGRAS !== "undefined" && REGRAS?.config) || { altura_texto_mm: 2, escala: 500 };
    const hpx = Math.max(10, Math.min(28, (cfg.altura_texto_mm || 2) * (cfg.escala || 500) / 1000 * S.cam.esc * 1.2));
    for (const p of parcelas) {
      if (p.visivel === false || p.etiqueta === false || !p.pts) continue;
      const linhas = textoEtiqueta(p); if (!linhas.length) continue;
      const [x, y] = paraEcra(...posEtiqueta(p));
      ctx.save(); ctx.font = `600 ${Math.round(hpx * 1.1)}px Segoe UI, Arial`;
      p._caixa = { x, y, w: Math.max(...linhas.map((t) => ctx.measureText(t).width)) / 2 + 6, h: (linhas.length * hpx * 1.25) / 2 + 4 };
      ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.85)";
      linhas.forEach((t, i) => {
        const yy = y + (i - (linhas.length - 1) / 2) * hpx * 1.25;
        ctx.font = `${i === 0 && opc.campos.nome ? "600 " : ""}${Math.round(i === 0 && opc.campos.nome ? hpx * 1.1 : hpx)}px Segoe UI, Arial`;
        ctx.strokeText(t, x, yy); ctx.fillStyle = p.erro ? "#ff8a8a" : p.cor; ctx.fillText(t, x, yy);
      });
      ctx.restore();
    }
  };
  let realceIlha = null;   // linha do CAD realçada no editor (passar o rato)
  const anteriorSobre = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = () => {
    anteriorSobre?.();
    const p = parcelas.find((q) => q.id === sel);
    if (p?.pts) { ctx.save(); ctx.strokeStyle = p.cor; ctx.lineWidth = 3.5; ctx.setLineDash([8, 4]); tracar(p.pts, p.ilhas); ctx.stroke(); ctx.restore(); }
    const li = realceIlha && window.CAD.linhas().find((l) => l.id === realceIlha);
    if (li) { ctx.save(); ctx.fillStyle = "rgba(242,194,0,.25)"; ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 3; tracar(li.pts); ctx.fill(); ctx.stroke(); ctx.restore(); }
  };

  /* ---------------------------------------------------------------- painel */
  const caixa = document.getElementById("parcelas-painel");
  const css = document.createElement("style");
  css.textContent = `
  #parcelas-painel .pc { display: grid; grid-template-columns: 14px 22px minmax(0, 1fr) auto; gap: 6px; align-items: center; padding: 5px 4px; border-bottom: 1px solid var(--linha); font-size: 12px; }
  #parcelas-painel .pc.sel { outline: 1px solid var(--destaque); border-radius: 5px; }
  #parcelas-painel .pc input[type=color] { width: 20px; height: 20px; padding: 0; border: 1px solid #3a434b; background: none; }
  #parcelas-painel .pc input[type=checkbox] { margin: 0; }
  #parcelas-painel .pc b { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #parcelas-painel .pc small { color: var(--suave); } #parcelas-painel .pc .erro { color: #ff8a8a; }
  #parcelas-painel .pc .bts { display: flex; gap: 2px; } #parcelas-painel .pc button { padding: 0 5px; font-size: 12px; }
  #parcelas-painel .pc button[aria-pressed=true] { color: var(--destaque); border-color: var(--destaque); }
  #parcelas-painel .ed { border: 1px dashed var(--destaque); border-radius: 6px; padding: 8px; margin: 4px 0 8px; display: grid; gap: 6px; font-size: 12px; }
  #parcelas-painel .ed label { margin: 0; } #parcelas-painel .ed textarea { width: 100%; font: inherit; }
  #parcelas-painel .op { display: flex; gap: 4px 12px; flex-wrap: wrap; font-size: 12px; margin: 0 0 8px; } #parcelas-painel .op label { margin: 0; display: flex; gap: 4px; align-items: center; }
  #parcelas-painel .total { font-size: 13px; margin: 8px 0; } #parcelas-painel .total b { color: var(--destaque); }`;
  document.head.appendChild(css);
  function painel() {
    if (!caixa) return;
    const ativo = S.ferr === "cad:parcela", vis = parcelas.filter((p) => p.visivel !== false);
    caixa.innerHTML = `
      <div class="grupo-botoes" style="margin-bottom:6px"><button class="${ativo ? "principal" : ""}" id="pc-ferr" aria-pressed="${ativo}" title="${IDIOMA.t("Clique dentro de uma área fechada pelas linhas do CAD")}">${IDIOMA.t("＋ Parcela")}</button>
        <button class="${S.ferr === "cad:parcela-linha" ? "principal" : ""}" id="pc-linha" title="${IDIOMA.t("Clique numa polilinha fechada do CAD: a parcela fica ligada a ela")}">${IDIOMA.t("Escolher polilinha")}</button>
        <button class="${S.ferr === "cad:parcela-desenhar" ? "principal" : ""}" id="pc-desenhar" title="${IDIOMA.t("Clique os vértices; Enter ou duplo clique termina (cria a polilinha na camada PARCELAS)")}">${IDIOMA.t("Desenhar")}</button>
        <button class="${S.ferr === "cad:desmembrar" ? "principal" : ""}" id="pc-desmembrar" ${parcelas.length ? "" : "disabled"} title="${IDIOMA.t("Dividir uma parcela em duas: pela linha da divisória ou pela área (DES)")}">${IDIOMA.t("Desmembrar")}</button>
        <button class="${S.ferr === "cad:unir" ? "principal" : ""}" id="pc-unir" ${parcelas.length > 1 ? "" : "disabled"} title="${IDIOMA.t("Juntar duas parcelas vizinhas numa só (UNI)")}">${IDIOMA.t("Unir")}</button>
        <button id="pc-csv" ${parcelas.length ? "" : "disabled"}>${IDIOMA.t("Quadro de áreas (CSV)")}</button></div>
      <p class="nota" style="margin:0 0 8px">${ativo ? IDIOMA.t("Clique <b>dentro de uma área fechada</b> pelas linhas do CAD (uma linha fechada ou várias que se cruzam). Clicar numa parcela que já existe seleciona-a. Esc termina.")
        : IDIOMA.t("As parcelas seguem as linhas do CAD: se as linhas mudarem, o contorno e a área atualizam-se sozinhos.")}</p>
      <div class="op"><label><input type="checkbox" id="pc-mostrar" ${opc.mostrar ? "checked" : ""}> ${IDIOMA.t("Etiquetas")}</label>
        ${[["nome", IDIOMA.t("nome")], ["area", IDIOMA.t("área")], ["perimetro", IDIOMA.t("perímetro")], ["anotacao", IDIOMA.t("anotação")]].map(([k, r]) => `<label><input type="checkbox" data-campo="${k}" ${opc.campos[k] ? "checked" : ""}> ${r}</label>`).join("")}
        <label>${IDIOMA.t("em")} <select id="pc-un"><option value="m2" ${opc.unidade === "m2" ? "selected" : ""}>m²</option><option value="ha" ${opc.unidade === "ha" ? "selected" : ""}>${IDIOMA.t("ha")}</option></select></label>
        <label>${IDIOMA.t("decimais")} <input type="number" id="pc-dec" min="0" max="4" value="${opc.decimais}" style="width:44px"></label></div>
      <div class="total">${vis.length} ${vis.length === 1 ? IDIOMA.t("parcela visível") : IDIOMA.t("parcelas visíveis")} · total <b>${txtArea(vis.reduce((s, p) => s + area(p), 0))}</b></div>
      ${parcelas.map((p) => `
        <div class="pc ${p.id === sel ? "sel" : ""}">
          <input type="checkbox" data-vis="${p.id}" ${p.visivel !== false ? "checked" : ""} title="${IDIOMA.t("Mostrar")}">
          <input type="color" data-cor="${p.id}" value="${p.cor}" title="${IDIOMA.t("Cor")}">
          <span><b>${escapar(p.nome)}</b><small>${txtArea(area(p))} · P ${num(perim(p), 2)} m${p.ilhas?.length ? " · " + (p.ilhas.length === 1 ? IDIOMA.t("1 área descontada") : IDIOMA.t("{n} áreas descontadas", { n: p.ilhas.length })) : ""}</small>${p.erro ? `<small class="erro"> ${IDIOMA.t("· as linhas deixaram de fechar a área (fica o último contorno)")}</small>` : ""}</span>
          <span class="bts"><button data-etq="${p.id}" aria-pressed="${p.etiqueta !== false}" title="${IDIOMA.t("Mostrar a etiqueta desta parcela")}">E</button>
            <button data-ir="${p.id}" title="${IDIOMA.t("Ir para a parcela")}">◎</button><button data-ed="${p.id}" title="${IDIOMA.t("Nome, anotação e preenchimento")}">✎</button>
            <button class="x" data-del="${p.id}" title="${IDIOMA.t("Apagar a parcela (as linhas ficam)")}">✕</button></span>
        </div>
        ${editar === p.id ? `<div class="ed">
          <label>${IDIOMA.t("Nome")}<input id="pe-nome" value="${escapar(p.nome)}"></label>
          <label>${IDIOMA.t("Anotação")}<textarea id="pe-anot" rows="2" placeholder="${IDIOMA.t("ex.: Lote A · proprietário · artigo matricial")}">${escapar(p.anotacao || "")}</textarea></label>
          ${(() => { const cand = dentroDaParcela(p); if (!cand.length) return `<span class="nota">${IDIOMA.t("Sem áreas fechadas dentro desta parcela (nada a descontar).")}</span>`;
            const bruta = Math.abs(CG.areaAssinada(p.pts));
            return `<div><b style="font-size:12px">${IDIOMA.t("Áreas a descontar")}</b> <span class="nota">${IDIOMA.t("(linhas fechadas lá dentro; passe o rato para as ver)")}</span>
              ${cand.map((l) => `<label style="margin:2px 0;display:flex;gap:6px;align-items:center" data-ilha="${escapar(l.id)}">
                <input type="checkbox" data-desc="${escapar(l.id)}" ${(p.descontar || []).includes(l.id) ? "checked" : ""}>
                <span>${escapar(l.camada)}${l.hatch ? IDIOMA.t(" (com hatch)") : ""} · ${txtArea(Math.abs(CG.areaAssinada(l.pts)))}</span></label>`).join("")}
              <span class="nota">${IDIOMA.t("Área bruta {bruta} · descontado {n} ·", { bruta: txtArea(bruta), n: txtArea(bruta - area(p)) })} <b>${IDIOMA.t("área {p}", { p: txtArea(area(p)) })}</b></span></div>`; })()}
          <label>${IDIOMA.t("Preenchimento")}<select id="pe-pre">${[["nenhum", IDIOMA.t("Nenhum")], ["solido", IDIOMA.t("Cor (transparente)")], ["diagonal", IDIOMA.t("Diagonal")], ["cruzado", IDIOMA.t("Cruzado")]].map(([v, r]) => `<option value="${v}" ${p.preenchimento === v ? "selected" : ""}>${r}</option>`).join("")}</select></label>
          ${p.etqPos ? `<button id="pe-etq" title="${IDIOMA.t("A etiqueta volta ao centro da parcela")}">${IDIOMA.t("Repor posição da etiqueta")}</button>` : `<span class="nota">${IDIOMA.t("Com a ferramenta ＋ Parcela, arraste a etiqueta para a mudar de sítio.")}</span>`}
          <div class="grupo-botoes"><button class="principal" id="pe-ok">${IDIOMA.t("Guardar")}</button><button id="pe-x">${IDIOMA.t("Fechar")}</button></div></div>` : ""}`).join("")}
      ${!parcelas.length ? `<p class="nota">${IDIOMA.t("Ainda sem parcelas. Desenhe os limites no separador CAD (ou use linhas que já lá estão) e clique em ＋ Parcela.")}</p>` : ""}`;
    ligar();
  }
  function ligar() {
    const $c = (s) => caixa.querySelector(s), porId = (id) => parcelas.find((p) => p.id === id);
    $c("#pc-ferr").onclick = () => ferramenta(S.ferr === "cad:parcela" ? "cad:selecionar" : "cad:parcela");
    $c("#pc-linha").onclick = () => ferramenta(S.ferr === "cad:parcela-linha" ? "cad:selecionar" : "cad:parcela-linha");
    $c("#pc-desenhar").onclick = () => { desenho = null; ferramenta(S.ferr === "cad:parcela-desenhar" ? "cad:selecionar" : "cad:parcela-desenhar"); };
    $c("#pc-csv").onclick = csv;
    $c("#pc-desmembrar").onclick = () => ferramenta(S.ferr === "cad:desmembrar" ? "cad:selecionar" : "cad:desmembrar");
    $c("#pc-unir").onclick = () => ferramenta(S.ferr === "cad:unir" ? "cad:selecionar" : "cad:unir");
    $c("#pc-mostrar").onchange = (e) => { opc.mostrar = e.target.checked; gravar(); };
    caixa.querySelectorAll("[data-campo]").forEach((x) => x.onchange = () => { opc.campos[x.dataset.campo] = x.checked; gravar(); });
    $c("#pc-un").onchange = (e) => { opc.unidade = e.target.value; gravar(); };
    $c("#pc-dec").onchange = (e) => { opc.decimais = Math.max(0, Math.min(4, +e.target.value || 0)); gravar(); };
    caixa.querySelectorAll("[data-vis]").forEach((x) => x.onchange = () => { porId(x.dataset.vis).visivel = x.checked; gravar(); });
    caixa.querySelectorAll("[data-cor]").forEach((x) => x.onchange = () => { porId(x.dataset.cor).cor = x.value; padroes.clear(); gravar(); });
    caixa.querySelectorAll("[data-etq]").forEach((b) => b.onclick = () => { const p = porId(b.dataset.etq); p.etiqueta = p.etiqueta === false; gravar(); });
    caixa.querySelectorAll("[data-ir]").forEach((b) => b.onclick = () => {
      const p = porId(b.dataset.ir); if (!p?.pts) return; sel = p.id;
      const xs = p.pts.map((q) => q[0]), ys = p.pts.map((q) => q[1]);
      S.cam.cx = (Math.min(...xs) + Math.max(...xs)) / 2; S.cam.cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      S.cam.esc = 0.7 * Math.min(W() / Math.max(1, Math.max(...xs) - Math.min(...xs)), H() / Math.max(1, Math.max(...ys) - Math.min(...ys)));
      painel(); desenhar();
    });
    caixa.querySelectorAll("[data-ed]").forEach((b) => b.onclick = () => { editar = editar === b.dataset.ed ? null : b.dataset.ed; sel = b.dataset.ed; painel(); desenhar(); });
    caixa.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => {
      const p = porId(b.dataset.del); if (!p) return;
      apagarParcela(p);
    });
    const ok = $c("#pe-ok");
    if (ok) {
      const p = porId(editar);
      ok.onclick = () => { p.nome = $c("#pe-nome").value.trim() || p.nome; p.anotacao = $c("#pe-anot").value.trim(); p.preenchimento = $c("#pe-pre").value; editar = null; gravar(); };
      $c("#pe-x").onclick = () => { editar = null; painel(); };
      const pe = $c("#pe-etq"); if (pe) pe.onclick = () => { delete p.etqPos; gravar(); };
      caixa.querySelectorAll("[data-desc]").forEach((x) => x.onchange = () => {
        const set = new Set(p.descontar || []); x.checked ? set.add(x.dataset.desc) : set.delete(x.dataset.desc);
        p.descontar = [...set]; p.ilhas = ilhasDe(p); gravar();
      });
      caixa.querySelectorAll("[data-ilha]").forEach((x) => { x.onmouseenter = () => { realceIlha = x.dataset.ilha; desenharLeve(); }; x.onmouseleave = () => { realceIlha = null; desenharLeve(); }; });
    }
  }
  function csv() {
    const n = (v, c) => v.toFixed(c).replace(".", ",");
    const linhas = ["parcela;area_m2;area_ha;perimetro_m;anotacao", ...parcelas.map((p) => [p.nome, n(area(p), 2), n(area(p) / 10000, 4), n(perim(p), 2), String(p.anotacao || "").replace(/[\r\n;]+/g, " ")].join(";")),
      ["TOTAL", n(parcelas.reduce((s, p) => s + area(p), 0), 2), n(parcelas.reduce((s, p) => s + area(p), 0) / 10000, 4), "", ""].join(";")];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + linhas.join("\r\n") + "\r\n"], { type: "text/csv" }));
    a.download = `${(S.nome || "obra").replace(/[^\w\-]+/g, "_")}_quadro_de_areas.csv`; a.click(); URL.revokeObjectURL(a.href);
    mensagem(IDIOMA.t("Quadro de áreas com {parcelas} parcelas.", { parcelas: parcelas.length }));
  }

  // a ferramenta muda: o painel acompanha; Esc termina
  const anteriorFerr = window.ferramenta;
  window.ferramenta = (f) => { anteriorFerr(f); if (f === "cad:parcela") mensagem(IDIOMA.t("＋ Parcela: clique dentro de uma área fechada pelas linhas do CAD."));
    if (f === "cad:parcela-linha") mensagem(IDIOMA.t("Escolher polilinha: clique numa polilinha fechada do CAD; a parcela fica ligada a ela."));
    if (f === "cad:parcela-desenhar") mensagem(IDIOMA.t("Desenhar parcela: clique os vértices; Enter, espaço ou duplo clique termina; Backspace tira o último; Esc cancela.")); painel(); };
  const anteriorTecla = window.teclaAnalise;
  window.teclaAnalise = (f, e) => {
    if (f === "cad:parcela" && e.key === "Escape") { ferramenta("cad:selecionar"); return true; }
    if (f === "cad:parcela" && e.key === "Delete" && sel) { parcelas = parcelas.filter((p) => p.id !== sel); sel = null; gravar(); return true; }
    return anteriorTecla ? anteriorTecla(f, e) : false;
  };

  /* ---------------------------------------------------------------- gravar com o desenho */
  const abs = (q) => [+(q[0] + S.ox).toFixed(4), +(q[1] + S.oy).toFixed(4), +(+(q[2] ?? 0)).toFixed(4)];
  const dadosAnteriores = window.dadosSuperficie;
  window.dadosSuperficie = () => {
    const d = dadosAnteriores();
    d.desenho = { ...(d.desenho || {}), parcelasOpc: opc,
      parcelas: parcelas.map(({ _caixa, ...p }) => ({ ...p, seed: abs(p.seed), ...(p.sementes?.length ? { sementes: p.sementes.map(abs) } : {}), pts: (p.pts || []).map(abs), ilhas: (p.ilhas || []).map((h) => h.map(abs)),
        ...(p.etqPos ? { etqPos: abs(p.etqPos) } : {}),
        // para o DXF: a área, o perímetro e a etiqueta como está no ecrã
        area: area(p), perimetro: perim(p), pos: p.pts ? abs(posEtiqueta(p)) : abs(p.seed), texto: opc.mostrar && p.etiqueta !== false ? textoEtiqueta(p) : [] })) };
    return d;
  };
  const carregarAnterior = window.carregarSuperficie;
  window.carregarSuperficie = (d) => {
    carregarAnterior(d);
    const dd = d.desenho || {};
    if (dd.parcelasOpc) opc = { ...opc, ...dd.parcelasOpc, campos: { ...opc.campos, ...(dd.parcelasOpc.campos || {}) } };
    const loc = (q) => [q[0] - S.ox, q[1] - S.oy, +q[2] || 0];
    parcelas = (dd.parcelas || []).map((p) => ({ ...p, seed: loc(p.seed), ...(p.sementes?.length ? { sementes: p.sementes.map(loc) } : {}), pts: (p.pts || []).map(loc), ilhas: (p.ilhas || []).map((h) => h.map(loc)),
      ...(p.etqPos ? { etqPos: loc(p.etqPos).slice(0, 2) } : {}), area: undefined, perimetro: undefined, pos: undefined, texto: undefined }));
    recalcular(); sel = null; editar = null; painel();
  };
  // desfazer/refazer: só o que o utilizador define (o contorno volta a encontrar-se a partir das linhas)
  function apagarParcela(p) {
    window.HISTORICO.apagar(IDIOMA.t("Parcela “{nome}” apagada; as linhas do CAD ficam.", { nome: p.nome }), () => { parcelas = parcelas.filter((q) => q !== p); if (sel === p.id) sel = null; gravar(); desenhar(); });
  }
  window.PARCELAS = {
    // menu do botão direito: parcela ligada a uma polilinha fechada do CAD (como "Escolher polilinha")
    daLinha: (l) => { const ja = parcelas.find((p) => p.linha === l.id); if (ja) { sel = ja.id; painel(); desenhar(); mensagem(IDIOMA.t("Essa polilinha já é a “{nome}”.", { nome: ja.nome })); return ja; }
      const c = CG.centroide(l.pts); return novaParcela({ linha: l.id, seed: [c[0], c[1]] }); },
    lista: () => parcelas,                                // com os polígonos (coordenadas locais), para topo_sigef.js
    estado: () => ({ opc, parcelas: parcelas.map(({ id, nome, seed, sementes, anotacao, cor, preenchimento, etiqueta, visivel, etqPos, descontar, linha }) => ({ id, nome, seed, sementes, anotacao, cor, preenchimento, etiqueta, visivel, etqPos, descontar, linha })) }),
    repor: (v) => { const pts = new Map(parcelas.map((p) => [p.id, p.pts])); opc = structuredClone(v.opc);
      parcelas = structuredClone(v.parcelas).map((p) => ({ ...p, pts: pts.get(p.id) || null })); recalcular(); sel = null; editar = null; painel(); desenhar(); },
    // para topo_divisao.js (desmembrar e unir): a escolhida, nova parcela (sem a pôr na lista), juntar/tirar e voltar a calcular
    selecionada: () => parcelas.find((p) => p.id === sel) || null,
    apagarSelecionada: () => { const p = parcelas.find((q) => q.id === sel); if (p) apagarParcela(p); },
    selecionar: (id) => { sel = id; editar = null; painel(); desenhar(); },
    nova: (extra) => { let n = parcelas.length + 1; while (parcelas.some((p) => p.nome === IDIOMA.t("Parcela {n}", { n }))) n++;
      return { id: "pc" + Date.now().toString(36) + Math.random().toString(36).slice(2, 4), nome: IDIOMA.t("Parcela {n}", { n }), ilhas: [], descontar: [], anotacao: "",
        cor: CORES[parcelas.length % CORES.length], preenchimento: "solido", etiqueta: true, visivel: true, ...extra }; },
    inserirDepois: (ref, p) => { const i = parcelas.indexOf(ref); parcelas.splice(i < 0 ? parcelas.length : i + 1, 0, p); },
    tirar: (id) => { parcelas = parcelas.filter((p) => p.id !== id); if (sel === id) sel = null; },
    atualizar: () => { recalcular(); gravar(); },
    area, txtArea };
  painel();
})();
