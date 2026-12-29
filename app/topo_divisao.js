// topo_divisao.js — Gabinete, Parcelas: desmembrar uma parcela em duas e unir duas parcelas vizinhas.
//   Desmembrar (cad:desmembrar, comando DES): escolhe-se a parcela e
//     - "Pela linha": 1.º ponto no contorno (vértice ou lado), pontos do meio (opcionais; agarram como no CAD) e o
//       último no contorno; os pontos também se escrevem na linha de comando;
//     - "Pela área": área da parte nova (m² ou ha) e clique num lado (divisória paralela) ou num vértice (sai dele);
//     - "Em várias parcelas" (loteamento): clicam-se as pontas da frente (o acesso) no contorno; "cortes ao longo da
//       frente" divide em N parcelas iguais ou com as áreas da lista (a última é o resto), com cortes perpendiculares à
//       frente ou paralelos a um lado (DG.emLotes); "a partir de um ponto de trás" faz uma parcela com a área pedida,
//       com a divisória do ponto de trás até ao sítio da frente que a dá (DG.porTras), e continua para a seguinte.
//     Parcela viva (encontrada pelas linhas): a divisória fica no CAD, polilinha na camada PARCELAS, e cada parte
//     é uma parcela viva (acompanha as linhas). Parcela ligada a uma polilinha: a polilinha passa a ser a parte que
//     fica e a outra parte é uma polilinha nova na mesma camada (ligada à parcela nova).
//   Unir (cad:unir, comando UNI): clica-se a primeira e depois a vizinha; fica a primeira (nome, cor). Viva: fica com
//     as "sementes" das duas (topo_parcelas.js junta as regiões) e pode apagar-se a divisória; ligada a uma
//     polilinha: a polilinha passa a ser o contorno das duas (a polilinha da segunda, se a tinha, sai).
// Geometria em parcela_divisao_geo.js. Coordenadas locais. Desfazer: pelo histórico (CAD + parcelas).
(function () {
  "use strict";
  const DG = window.DIVISAO_GEO, CG = window.CAD_GEO, PC = () => window.PARCELAS;
  if (!DG || !CG || !window.CAD || !window.PARCELAS) return;
  const FERR = ["cad:desmembrar", "cad:unir"];
  const num = (v, c = 2) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
  const lerNum = (t) => { const s = String(t || "").trim(); if (!s) return NaN; return parseFloat(s.includes(",") ? s.replace(/\s|\./g, "").replace(",", ".") : s); };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let d = null;          // desmembrar em curso: {p, como, pts, area, un, ref, alvoIdx, res}
  let unirA = null;      // id da 1.ª parcela no unir
  let rato = null;       // [x, y] locais
  let caixa = null;

  const xy = (q) => [q[0], q[1]];
  const anel = (p) => (p.pts || []).map(xy);
  const porId = (id) => PC().lista().find((p) => p.id === id);
  const parcelaEm = (x, y) => PC().lista().filter((p) => p.visivel !== false && p.pts?.length >= 3 && CG.dentroPol(x, y, p.pts))
    .sort((a, b) => Math.abs(CG.areaAssinada(a.pts)) - Math.abs(CG.areaAssinada(b.pts)))[0];
  const zEm = (x, y) => { try { const z = typeof zSuperficie === "function" ? zSuperficie(x, y) : NaN; return z === z ? z : NaN; } catch (e) { return NaN; } };
  const esc2 = () => S.cam.esc;

  /* ---------------------------------------------------------------- caixa por cima do desenho */
  function abrirCaixa(html) {
    fecharCaixa();
    caixa = document.createElement("div");
    caixa.id = "dv-caixa";
    const vi = document.getElementById("vista"), fe = document.getElementById("ferramentas");
    const topo = vi.classList.contains("com-fita") && fe && !fe.hidden ? Math.round(fe.getBoundingClientRect().bottom - vi.getBoundingClientRect().top) + 12 : 12;
    caixa.style.cssText = `position:absolute;right:12px;top:${topo}px;z-index:20;width:min(320px,90%);max-height:calc(100% - ${topo + 70}px);overflow:auto;padding:10px 12px;border:1px solid var(--linha);border-radius:8px;background:var(--painel, #1e252b);box-shadow:0 6px 20px rgba(0,0,0,.35);font-size:13px`;
    caixa.innerHTML = html;
    document.getElementById("vista").appendChild(caixa);
    ["mousedown", "mouseup", "click", "dblclick", "wheel"].forEach((t) => caixa.addEventListener(t, (e) => e.stopPropagation()));
    return caixa;
  }
  function fecharCaixa() { caixa?.remove(); caixa = null; }
  function limpar() { d = null; unirA = null; rato = null; fecharCaixa(); }

  /* ---------------------------------------------------------------- desmembrar */
  function escolherParcela(p) {
    const un = PC().estado().opc.unidade === "ha" ? "ha" : "m2";
    d = { p: p.id, como: "linha", pts: [], area: "", un, ref: "lado", alvoIdx: null, res: null, fr: [], lmodo: "cortes", ldir: "perp", dirV: null, tras: null };
    abrirCaixa(`<b style="font-size:14px">${IDIOMA.t("Desmembrar: {nome}", { nome: esc(p.nome) })}</b>
      <div style="display:flex;gap:12px;margin:6px 0"><label style="margin:0"><input type="radio" name="dv-como" value="linha" checked> ${IDIOMA.t("Pela linha")}</label>
        <label style="margin:0"><input type="radio" name="dv-como" value="area"> ${IDIOMA.t("Pela área")}</label>
        <label style="margin:0" title="${IDIOMA.t("Loteamento: várias parcelas ao longo de uma frente (o acesso)")}"><input type="radio" name="dv-como" value="lotes"> ${IDIOMA.t("Em várias")}</label></div>
      <div id="dv-lotes" hidden style="display:grid;gap:4px">
        <label style="margin:0">${IDIOMA.t("Como")} <select id="dv-lmodo"><option value="cortes">${IDIOMA.t("cortes ao longo da frente (várias parcelas)")}</option><option value="tras">${IDIOMA.t("a partir de um ponto de trás (uma de cada vez)")}</option></select></label>
        <div id="dv-lcortes" style="display:grid;gap:4px">
          <div style="display:flex;gap:6px"><label style="margin:0;flex:0 0 90px">${IDIOMA.t("N.º de parcelas")}<input type="number" id="dv-ln" min="2" step="1" value="2"></label>
            <label style="margin:0;flex:1 1 auto">${IDIOMA.t("Cortes")}<select id="dv-ldir"><option value="perp">${IDIOMA.t("perpendiculares à frente")}</option><option value="lado">${IDIOMA.t("paralelos a um lado")}</option></select></label></div>
          <label style="margin:0" title="${IDIOMA.t("Uma área por linha, pela ordem ao longo da frente; a última parcela é o que sobra. Em branco: o n.º de parcelas, todas iguais.")}">${IDIOMA.t("Áreas (uma por linha; em branco = iguais)")}<textarea id="dv-lareas" rows="3" placeholder="${IDIOMA.t("em branco: parcelas iguais")}"></textarea></label>
        </div>
        <div style="display:flex;gap:6px"><label style="margin:0;flex:1 1 auto" id="dv-ltras-c" hidden>${IDIOMA.t("Área da parcela nova")}<input type="text" id="dv-larea"></label>
          <label style="margin:0;flex:0 0 70px">${IDIOMA.t("Unidade")}<select id="dv-lun"><option value="m2" ${un === "m2" ? "selected" : ""}>m²</option><option value="ha" ${un === "ha" ? "selected" : ""}>${IDIOMA.t("ha")}</option></select></label>
          <label style="margin:0;flex:1 1 auto" title="${IDIOMA.t("Avisa das parcelas com menos frente do que isto")}">${IDIOMA.t("Testada mínima (m)")}<input type="text" id="dv-ltest" placeholder="${IDIOMA.t("opcional")}"></label></div>
        <label style="margin:0" id="dv-lresto-c" title="${IDIOMA.t("Desmarcado: a última parcela (o que sobra) fica com o nome da parcela de origem")}"><input type="checkbox" id="dv-lresto" checked> ${IDIOMA.t("A última (o resto) também segue a sequência de nomes")}</label>
      </div>
      <div id="dv-area" hidden style="display:grid;gap:4px">
        <label style="margin:0">${IDIOMA.t("Área da parte nova")} <span style="display:flex;gap:4px"><input type="text" id="dv-val" style="flex:1 1 auto;min-width:0;width:auto" placeholder="${un === "ha" ? "0,5000" : "500,00"}">
          <select id="dv-un" style="flex:0 0 70px;width:70px"><option value="m2" ${un === "m2" ? "selected" : ""}>m²</option><option value="ha" ${un === "ha" ? "selected" : ""}>${IDIOMA.t("ha")}</option></select></span></label>
        <label style="margin:0">${IDIOMA.t("Divisória")} <select id="dv-ref"><option value="lado">${IDIOMA.t("paralela a um lado")}</option><option value="vertice">${IDIOMA.t("a partir de um vértice")}</option></select></label>
      </div>
      <p id="dv-instr" class="nota" style="margin:6px 0"></p>
      <label style="margin:0">${IDIOMA.t("Nome da parcela nova")}<input type="text" id="dv-nome" value="${esc(PC().nova().nome)}"></label>
      <div id="dv-res" style="margin:6px 0"></div>
      <div class="grupo-botoes" style="justify-content:flex-end"><button id="dv-x">${IDIOMA.t("Cancelar")}</button><button id="dv-ok" class="principal" disabled>${IDIOMA.t("Desmembrar")}</button></div>`);
    const q = (s) => caixa.querySelector(s);
    caixa.querySelectorAll("[name=dv-como]").forEach((r) => r.onchange = () => { d.como = r.value; d.pts = []; d.alvoIdx = null; q("#dv-area").hidden = d.como !== "area"; q("#dv-lotes").hidden = d.como !== "lotes"; calcular(); });
    const lmodo = () => { d.lmodo = q("#dv-lmodo").value; q("#dv-lcortes").hidden = d.lmodo !== "cortes"; q("#dv-ltras-c").hidden = d.lmodo !== "tras"; q("#dv-lresto-c").hidden = d.lmodo !== "cortes"; };
    q("#dv-lmodo").onchange = () => { lmodo(); d.tras = null; calcular(); };
    q("#dv-ldir").onchange = () => { d.ldir = q("#dv-ldir").value; d.dirV = null; calcular(); };
    for (const id of ["#dv-ln", "#dv-lareas", "#dv-larea", "#dv-ltest"]) q(id).oninput = calcular;
    q("#dv-lun").onchange = calcular;
    lmodo();
    q("#dv-val").oninput = () => { d.area = q("#dv-val").value; calcular(); };
    q("#dv-un").onchange = () => { d.un = q("#dv-un").value; calcular(); };
    q("#dv-ref").onchange = () => { d.ref = q("#dv-ref").value; d.alvoIdx = null; calcular(); };
    q("#dv-x").onclick = () => ferramenta("cad:selecionar");
    q("#dv-ok").onclick = confirmar;
    calcular();
  }
  // um clique (ou ponto escrito): no contorno (vértice / lado) ou dentro (ponto do meio, com o snap do CAD)
  function agarrar(p, sx, sy) {
    const pts = anel(p), c = window.CAD.snap(sx, sy), escrito = c?.snap === "escrito";
    const x = c ? c.x : paraMundo(sx, sy)[0], y = c ? c.y : paraMundo(sx, sy)[1];
    const tolV = escrito ? 1e-3 : 10 / esc2(), tolL = escrito ? 1e-3 : 8 / esc2();
    let iv = -1, dv = tolV; pts.forEach((q, i) => { const dd = Math.hypot(q[0] - x, q[1] - y); if (dd <= dv) { dv = dd; iv = i; } });
    if (iv >= 0) return { tipo: "contorno", pos: { i: iv, t: 0 }, xy: pts[iv], z: p.pts[iv][2] };
    const nc = DG.noContorno(pts, x, y);
    if (nc.d <= tolL) { const pos = DG.normalizar(pts, { i: nc.i, t: nc.t }), a = p.pts[pos.i], b = p.pts[(pos.i + 1) % pts.length];
      return { tipo: "contorno", pos, xy: DG.pontoEm(pts, pos), z: (a[2] ?? 0) + ((b[2] ?? 0) - (a[2] ?? 0)) * pos.t }; }
    return DG.dentro(x, y, pts) ? { tipo: "meio", xy: [x, y], z: c?.z } : null;
  }
  function clique(sx, sy, x, y) {
    if (!d) { const p = parcelaEm(x, y); if (!p) { mensagem(IDIOMA.t("Desmembrar: clique dentro de uma parcela."), true); return; } PC().selecionar(p.id); escolherParcela(p); return; }
    const p = porId(d.p); if (!p) { ferramenta("cad:selecionar"); return; }
    if (d.como === "lotes") { cliqueLotes(p, x, y); return; }
    if (d.como === "area") {
      const pts = anel(p);
      if (d.ref === "vertice") {
        let m = -1, dm = 12 / esc2(); pts.forEach((q, i) => { const dd = Math.hypot(q[0] - x, q[1] - y); if (dd < dm) { dm = dd; m = i; } });
        if (m < 0) { mensagem(IDIOMA.t("Clique num vértice da parcela."), true); return; }
        d.alvoIdx = m;
      } else {
        const nc = DG.noContorno(pts, x, y);
        if (nc.d > 12 / esc2()) { mensagem(IDIOMA.t("Clique num lado da parcela."), true); return; }
        d.alvoIdx = nc.i;
      }
      calcular(); return;
    }
    if (d.res?.ok) return;
    const g = agarrar(p, sx, sy);
    if (!g) { mensagem(IDIOMA.t("Clique no contorno da parcela (vértice ou lado) ou, para os pontos do meio, dentro dela."), true); return; }
    if (!d.pts.length && g.tipo !== "contorno") { mensagem(IDIOMA.t("A divisória começa no contorno da parcela: clique num vértice ou num lado."), true); return; }
    d.pts.push(g); calcular();
  }
  // loteamento: 1.º e 2.º cliques = pontas da frente (no contorno); depois o lado da direção dos cortes ou o ponto de trás
  function noContornoClique(p, x, y) {
    const pts = anel(p);
    let m = null, dm = 10 / esc2(); pts.forEach((q) => { const dd = Math.hypot(q[0] - x, q[1] - y); if (dd < dm) { dm = dd; m = q; } });
    if (m) return [m[0], m[1]];
    const nc = DG.noContorno(pts, x, y);
    return nc.d <= 10 / esc2() ? nc.p : null;
  }
  function cliqueLotes(p, x, y) {
    if (d.fr.length < 2 || (d.lmodo === "cortes" && (d.ldir !== "lado" || d.dirV))) {
      const xy = noContornoClique(p, x, y);
      if (!xy) { mensagem(IDIOMA.t("Clique no contorno da parcela (num vértice ou num lado)."), true); return; }
      if (d.fr.length >= 2) d.fr = [];                     // já estava tudo: começa uma frente nova
      d.fr.push(xy); calcular(); return;
    }
    if (d.lmodo === "cortes") {                            // o lado que dá a direção dos cortes
      const pts = anel(p), nc = DG.noContorno(pts, x, y);
      if (nc.d > 12 / esc2()) { mensagem(IDIOMA.t("Clique no lado da parcela a que os cortes ficam paralelos."), true); return; }
      const a = pts[nc.i], b = pts[(nc.i + 1) % pts.length]; d.dirV = [b[0] - a[0], b[1] - a[1]]; d.dirLado = [a, b];
      calcular(); return;
    }
    const xy = noContornoClique(p, x, y);
    if (!xy) { mensagem(IDIOMA.t("Clique o ponto de trás no contorno da parcela (num vértice ou num lado)."), true); return; }
    d.tras = xy; calcular();
  }
  const lerAreas = (t) => String(t || "").split(/[\n;]+/).map((s) => s.trim()).filter(Boolean).map(lerNum);
  function calcularLotes(p) {
    const q = (s) => caixa.querySelector(s), pts = anel(p);
    const pos = (xy) => { const nc = DG.noContorno(pts, xy[0], xy[1]); return DG.normalizar(pts, { i: nc.i, t: nc.t }); };
    const un = q("#dv-lun").value === "ha" ? 10000 : 1, total = DG.area(pts);
    if (d.fr.length < 2) return { instr: d.fr.length ? IDIOMA.t("Clique a outra ponta da frente (o acesso das parcelas), também no contorno.") : IDIOMA.t("Clique a 1.ª ponta da frente (o acesso das parcelas) no contorno: as parcelas contam-se a partir dela.") };
    const a = pos(d.fr[0]), b = pos(d.fr[1]);
    if (d.lmodo === "cortes") {
      if (d.ldir === "lado" && !d.dirV) return { instr: IDIOMA.t("Clique no lado da parcela a que os cortes ficam paralelos.") };
      const lista = lerAreas(q("#dv-lareas").value);
      let areas;
      if (lista.length) { if (lista.some((v) => !(v > 0))) return { erro: IDIOMA.t("Há uma área que não é um número (uma por linha).") }; areas = lista.map((v) => v * un); }
      else {
        const n = parseInt(q("#dv-ln").value, 10);
        if (!(n >= 2)) return { erro: IDIOMA.t("O n.º de parcelas tem de ser 2 ou mais.") };
        areas = Array(n - 1).fill(Math.round((total / n) * 100) / 100);
      }
      const r = DG.emLotes(pts, a, b, areas, { dir: d.ldir === "lado" ? d.dirV : null });
      if (r.erro) return { erro: r.erro };
      return { instr: IDIOMA.t("Confira as parcelas e clique em Desmembrar (ou Enter). Clicar no contorno começa uma frente nova; Backspace tira o último clique."),
               lotes: [...r.lotes, { ...r.resto, resto: true }], frente: r.frente };
    }
    const v = lerNum(q("#dv-larea").value);
    if (!(v > 0)) return { instr: IDIOMA.t("Escreva a área da parcela nova.") };
    if (!d.tras) return { instr: IDIOMA.t("Clique o ponto de trás no contorno: a divisória sai dele e acaba na frente, no sítio que dá a área.") };
    const r = DG.porTras(pts, a, b, pos(d.tras), v * un);
    if (r.erro) return { erro: r.erro };
    return { instr: IDIOMA.t("Confira e clique em Desmembrar: a seguir pode clicar o ponto de trás da parcela seguinte. Clicar noutro sítio do contorno muda o ponto de trás."),
      X: r.X, frente: DG.frenteEntre(pts, a, b),
      lotes: [{ pts: r.lote, area: r.area, testada: r.testada, A: DG.pontoEm(pts, r.b), B: DG.pontoEm(pts, r.a), teste: r.teste },
              { pts: r.resto, area: DG.area(r.resto), testada: null, resto: true }] };
  }
  function calcular() {
    if (!d || !caixa) return;
    const p = porId(d.p); if (!p?.pts) return;
    const pts = anel(p), q = (s) => caixa.querySelector(s);
    d.res = null; let instr = "";
    if (d.como === "lotes") {
      const r = calcularLotes(p);
      instr = r.instr || "";
      d.res = r.erro ? { erro: r.erro } : r.lotes ? { ok: true, lotes: r.lotes, frente: r.frente, X: r.X } : null;
      q("#dv-instr").textContent = instr;
      const tmin = lerNum(q("#dv-ltest").value);
      q("#dv-res").innerHTML = d.res?.erro ? `<div class="nota" style="color:#ff8a8a">${esc(d.res.erro)}</div>`
        : d.res?.ok ? d.res.lotes.map((l, i) => { const curta = tmin > 0 && l.testada != null && l.testada < tmin;
            return `<div${curta ? ' style="color:#ffb74d"' : ""}>${l.resto ? (d.lmodo === "tras" ? IDIOMA.t("Fica") : IDIOMA.t("{n} (o resto)", { n: i + 1 })) : d.lmodo === "tras" ? IDIOMA.t("Nova") : i + 1}: <b>${PC().txtArea(l.area)}</b>${l.testada != null ? " · " + IDIOMA.t("testada {d} m", { d: num(l.testada) }) + `${curta ? IDIOMA.t(" (menos que a mínima)") : ""}` : ""}</div>`; }).join("") : "";
      q("#dv-ok").disabled = !d.res?.ok;
      mensagem(IDIOMA.t("Desmembrar: ") + instr + IDIOMA.t(" Esc cancela."));
      desenharLeve();
      return;
    }
    if (d.como === "linha") {
      const ult = d.pts[d.pts.length - 1];
      if (!d.pts.length) instr = IDIOMA.t("Clique o 1.º ponto da divisória no contorno (vértice ou lado).");
      else if (d.pts.length === 1 || ult.tipo !== "contorno") instr = IDIOMA.t("Pontos do meio (opcional, dentro da parcela) e o último no contorno. Backspace tira o último.");
      if (d.pts.length >= 2 && ult.tipo === "contorno") {
        const a = d.pts[0].pos, b = ult.pos, meio = d.pts.slice(1, -1).map((g) => g.xy);
        const erro = DG.divisoriaValida(pts, a, b, meio);
        if (erro) d.res = { erro };
        else { const p1 = DG.caminho(pts, a, b).concat([...meio].reverse()), p2 = DG.caminho(pts, b, a).concat(meio);
          d.res = { ok: true, a, b, meio, partes: [p1, p2], nova: DG.area(p1) <= DG.area(p2) ? 0 : 1 }; }
        instr = IDIOMA.t("Confira as áreas e clique em Desmembrar (ou Enter). Backspace tira o último ponto.");
      }
    } else {
      const v = lerNum(d.area), alvo = d.un === "ha" ? v * 10000 : v;
      if (!(alvo > 0)) instr = IDIOMA.t("Escreva a área da parte nova.");
      else if (d.alvoIdx === null) instr = d.ref === "lado" ? IDIOMA.t("Clique no lado: a divisória fica paralela a ele e a parte nova do lado dele.") : IDIOMA.t("Clique no vértice de onde sai a divisória (a parte nova fica a seguir a ele, no sentido do contorno).");
      else {
        const r = d.ref === "lado" ? DG.porParalela(pts, d.alvoIdx, alvo) : DG.porVertice(pts, d.alvoIdx, alvo);
        if (r.erro) d.res = { erro: r.erro };
        else d.res = { ok: true, a: r.a, b: r.b, meio: [], partes: [DG.caminho(pts, r.a, r.b), DG.caminho(pts, r.b, r.a)], nova: r.nova, dist: r.distancia };
        instr = IDIOMA.t("Pode mudar a área ou clicar noutro lado/vértice. Confira e clique em Desmembrar.");
      }
    }
    const tA = (a) => PC().txtArea(a);
    q("#dv-instr").textContent = instr;
    q("#dv-res").innerHTML = d.res?.erro ? `<div class="nota" style="color:#ff8a8a">${esc(d.res.erro)}</div>`
      : d.res?.ok ? `<div>${IDIOMA.t("Parte nova: <b>{nova}</b> · fica: <b>{fica}</b>", { nova: tA(DG.area(d.res.partes[d.res.nova])), fica: tA(DG.area(d.res.partes[1 - d.res.nova])) })}${d.res.dist != null ? " · " + IDIOMA.t("a {d} m do lado", { d: num(d.res.dist) }) : ""}</div>` : "";
    q("#dv-ok").disabled = !d.res?.ok;
    mensagem(IDIOMA.t("Desmembrar: ") + instr + IDIOMA.t(" Esc cancela."));
    desenharLeve();
  }
  // um ponto dentro de cada parte, junto à divisória (para a semente da parcela viva)
  function pontoJunto(parte, div) {
    const [a, b] = [div[0], div[1]], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
    for (const h of [0.05, 0.01, 0.2, 0.002]) for (const s of [1, -1]) { const q = [m[0] + s * nx * h, m[1] + s * ny * h]; if (DG.dentro(q[0], q[1], parte)) return q; }
    return CG.centroide(parte);
  }
  // corta a parcela p pela divisória de r ({a, b, meio, partes, nova}); devolve a parcela nova ou null (e repõe o que
  // estava antes deste corte). antes = true: a nova fica antes de p na lista.
  function cortarG(p, r, nomeNova, meioZ = [], antes = false) {
    const pts = anel(p), n = pts.length;
    const zContorno = (pos) => { const a = p.pts[pos.i], b = p.pts[(pos.i + 1) % n]; return (a[2] ?? 0) + ((b[2] ?? 0) - (a[2] ?? 0)) * pos.t; };
    const A = [...DG.pontoEm(pts, r.a), zContorno(r.a)], B = [...DG.pontoEm(pts, r.b), zContorno(r.b)];
    // altitude dos pontos do meio: o snap (se deu), a superfície, senão interpolada ao longo da divisória
    const linha = [A, ...r.meio.map((m) => [m[0], m[1]]), B], acum = [0];
    for (let k = 1; k < linha.length; k++) acum.push(acum[k - 1] + Math.hypot(linha[k][0] - linha[k - 1][0], linha[k][1] - linha[k - 1][1]));
    for (let k = 1; k < linha.length - 1; k++) {
      let z = meioZ[k - 1]; if (!(z === z) || z == null) z = zEm(linha[k][0], linha[k][1]);
      if (!(z === z)) z = A[2] + (B[2] - A[2]) * (acum[k] / (acum[acum.length - 1] || 1));
      linha[k] = [linha[k][0], linha[k][1], z];
    }
    const comZ = (parte) => parte.map((q) => { const o = p.pts.find((t) => Math.hypot(t[0] - q[0], t[1] - q[1]) < 1e-6) || linha.find((t) => Math.hypot(t[0] - q[0], t[1] - q[1]) < 1e-6);
      return [q[0], q[1], o?.[2] ?? 0]; });
    const iNova = r.nova, parteNova = r.partes[iNova], parteFica = r.partes[1 - iNova];
    const e = window.CAD.estado(), antesCad = structuredClone(e), antesPc = structuredClone(PC().estado());
    e.camadas = e.camadas || [];
    const novaId = () => "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    let nova;
    if (p.linha && e.linhas.some((l) => l.id === p.linha)) {
      // ligada a uma polilinha: esta fica com a parte que fica; a parte nova é outra polilinha na mesma camada
      const l = e.linhas.find((q) => q.id === p.linha), id = novaId();
      l.pts = comZ(parteFica);
      e.linhas.push({ id, camada: l.camada, pts: comZ(parteNova), fechada: true });
      const c = CG.centroide(parteNova);
      nova = PC().nova({ linha: id, seed: [c[0], c[1]], ...(nomeNova ? { nome: nomeNova } : {}) });
    } else {
      // viva: a divisória entra no CAD (camada PARCELAS) e cada parte tem a sua semente
      if (!e.camadas.some((c) => c.nome === "PARCELAS")) e.camadas.push({ nome: "PARCELAS", cor: "#81c784", tipo: "continua", visivel: true });
      e.linhas.push({ id: novaId(), camada: "PARCELAS", pts: linha, fechada: false });
      const sementes = [p.seed, ...(p.sementes || [])].map(xy), divXY = linha.map(xy);
      const para = (parte) => { const ss = sementes.filter((s) => DG.dentro(s[0], s[1], parte)); const j = pontoJunto(parte, divXY); return [j, ...ss]; };
      const sf = para(parteFica), sn = para(parteNova);
      p.seed = sf[0]; p.sementes = sf.slice(1);
      nova = PC().nova({ seed: sn[0], sementes: sn.slice(1), ...(nomeNova ? { nome: nomeNova } : {}) });
      delete p.etqPos;
    }
    PC().inserirDepois(p, nova);
    window.CAD.repor(e);                        // as parcelas voltam a calcular-se (CAD.aoMudar); grava-se só depois de conferir
    // confere: cada parcela tem de ter a área da sua parte
    const bate = (q, parte) => q.pts && !q.erro && Math.abs(Math.abs(CG.areaAssinada(q.pts)) - DG.area(parte)) <= Math.max(0.01, 1e-7 * DG.area(parte));
    if (!bate(p, parteFica) || !bate(nova, parteNova)) {
      window.CAD.repor(antesCad); PC().repor(antesPc);
      return null;
    }
    if (antes) { const L = PC().lista(); L.splice(L.indexOf(nova), 1); L.splice(L.indexOf(p), 0, nova); }
    return nova;
  }
  function confirmar() {
    const p = d && porId(d.p); if (!p || !d.res?.ok) return;
    if (d.como === "lotes") { confirmarLotes(p); return; }
    const nova = cortarG(p, d.res, caixa.querySelector("#dv-nome").value.trim(), d.como === "linha" ? d.pts.slice(1, -1).map((g) => g.z) : []);
    if (!nova) { mensagem(IDIOMA.t("Não consegui dividir esta parcela pelas linhas do CAD (há linhas lá dentro que a partem de outra maneira). Nada mudou."), true); return; }
    PC().atualizar();
    const nomeFica = p.nome, aN = PC().area(nova), aF = PC().area(p);
    ferramenta("cad:selecionar"); PC().selecionar(nova.id);
    mensagem(IDIOMA.t("{fica} desmembrada: {nova} com {an}; fica {af}.", { fica: nomeFica, nova: nova.nome, an: PC().txtArea(aN), af: PC().txtArea(aF) }) + (p.linha ? "" : " " + IDIOMA.t("A divisória está no CAD (camada PARCELAS).")) + " " + IDIOMA.t("Ctrl+Z desfaz."));
  }
  function confirmarLotes(p) {
    const lotes = d.res.lotes.filter((l) => !l.resto), tras = d.lmodo === "tras", q = (s) => caixa.querySelector(s);
    const nome0 = q("#dv-nome").value.trim() || PC().nova().nome, seq = !tras && q("#dv-lresto")?.checked, nomeOrig = p.nome;
    const nomes = DG.nomesEmSequencia(nome0, "", lotes.length + (seq ? 1 : 0));
    const antesCad = structuredClone(window.CAD.estado()), antesPc = structuredClone(PC().estado());
    if (seq) p.nome = nomes[nomes.length - 1].nome;
    const criadas = [];
    for (const [i, l] of lotes.entries()) {
      const pts = anel(p), pos = (xy) => { const nc = DG.noContorno(pts, xy[0], xy[1]); return DG.normalizar(pts, { i: nc.i, t: nc.t }); };
      const a = pos(l.A), b = pos(l.B), partes = [DG.caminho(pts, a, b), DG.caminho(pts, b, a)];
      const nova = cortarG(p, { a, b, meio: [], partes, nova: DG.dentro(l.teste[0], l.teste[1], partes[0]) ? 0 : 1 }, nomes[i].nome, [], true);
      if (!nova) {
        window.CAD.repor(antesCad); PC().repor(antesPc);
        mensagem(IDIOMA.t("Não consegui fazer a parcela {n} pelas linhas do CAD (há linhas lá dentro que a partem de outra maneira). Nada mudou.", { n: i + 1 }), true);
        return;
      }
      criadas.push(nova);
    }
    PC().atualizar();
    if (tras) {             // continua: a frente vai do fim desta parcela à mesma ponta; falta o ponto de trás seguinte
      const cont = { fr: [d.res.X, d.fr[1]], area: q("#dv-larea").value, un: q("#dv-lun").value, test: q("#dv-ltest").value, prox: DG.nomesEmSequencia(nome0, "", 2)[1].nome };
      escolherParcela(p);
      const c = (s) => caixa.querySelector(s);
      caixa.querySelector("[name=dv-como][value=lotes]").checked = true; d.como = "lotes"; c("#dv-area").hidden = true; c("#dv-lotes").hidden = false;
      c("#dv-lmodo").value = "tras"; c("#dv-lmodo").onchange(); d.fr = cont.fr; d.tras = null;
      c("#dv-larea").value = cont.area; c("#dv-lun").value = cont.un; c("#dv-ltest").value = cont.test; c("#dv-nome").value = cont.prox;
      calcular();
      mensagem(IDIOMA.t("{nome} criada com {criadas}. Clique o ponto de trás da parcela seguinte (Esc termina). Ctrl+Z desfaz.", { nome: criadas[0].nome, criadas: PC().txtArea(PC().area(criadas[0])) }));
      return;
    }
    ferramenta("cad:selecionar"); PC().selecionar(criadas[0].id);
    mensagem(IDIOMA.t("{nome} dividida em {n} parcelas ({lista} e {ultima}).", { nome: nomeOrig, n: lotes.length + 1, lista: criadas.map((c) => c.nome).join(", "), ultima: p.nome }) + (p.linha ? "" : " " + IDIOMA.t("As divisórias estão no CAD (camada PARCELAS).")) + " " + IDIOMA.t("Ctrl+Z desfaz."));
  }

  /* ---------------------------------------------------------------- unir */
  async function cliqueUnir(x, y) {
    const q = parcelaEm(x, y);
    if (!q) { mensagem(IDIOMA.t("Unir: clique dentro de uma parcela."), true); return; }
    if (!unirA) { unirA = q.id; PC().selecionar(q.id); mensagem(IDIOMA.t("Unir: clique na parcela vizinha a juntar a {nome} (Esc cancela).", { nome: q.nome })); return; }
    if (q.id === unirA) return;
    const p = porId(unirA); if (!p) { unirA = null; return; }
    const u = DG.uniaoPts(p.pts, q.pts);
    if (u.erro) { mensagem(u.erro, true); return; }
    let aneu = u.anel; if (CG.areaAssinada(p.pts) * CG.areaAssinada(aneu) < 0) aneu = [...aneu].reverse();
    const e = window.CAD.estado();
    const ligP = p.linha && e.linhas.find((l) => l.id === p.linha), ligQ = q.linha && e.linhas.find((l) => l.id === q.linha);
    // linhas do CAD que só fazem a divisa entre as duas (abertas, todas em cima do troço partilhado)
    const naDivisa = (() => {
      const A = p.pts, Bk = new Set(q.pts.map((t) => `${Math.round(t[0] * 1e3)},${Math.round(t[1] * 1e3)}`)), k = (t) => `${Math.round(t[0] * 1e3)},${Math.round(t[1] * 1e3)}`;
      const segs = []; A.forEach((a, i) => { const b = A[(i + 1) % A.length]; if (Bk.has(k(a)) && Bk.has(k(b))) segs.push([a, b]); });
      const perto = (t) => segs.some(([a, b]) => { const vx = b[0] - a[0], vy = b[1] - a[1], tt = Math.max(0, Math.min(1, ((t[0] - a[0]) * vx + (t[1] - a[1]) * vy) / (vx * vx + vy * vy || 1)));
        return Math.hypot(a[0] + tt * vx - t[0], a[1] + tt * vy - t[1]) < 1e-3; });
      return ligP ? [] : e.linhas.filter((l) => !l.fechada && l.pts.length >= 2 && l.pts.every(perto)
        && l.pts.every((t, i) => i === 0 || perto([(t[0] + l.pts[i - 1][0]) / 2, (t[1] + l.pts[i - 1][1]) / 2])));
    })();
    const aTot = Math.abs(CG.areaAssinada(aneu));
    const perg = IDIOMA.t("Unir {q} a {p}?", { q: q.nome, p: p.nome }) + "\n" + IDIOMA.t("Fica {p}, com {area} (área bruta).", { p: p.nome, area: PC().txtArea(aTot) }) + (ligQ && ligP ? "\n" + IDIOMA.t("A polilinha de {q} sai do CAD.", { q: q.nome }) : "");
    const uma = naDivisa.length === 1, r = await window.ESCOLHA(perg + (naDivisa.length ? "\n" + (uma ? IDIOMA.t("No CAD há uma linha que só fazia a divisória entre as duas.") : IDIOMA.t("No CAD há {n} linhas que só faziam a divisória entre as duas.", { n: naDivisa.length })) : ""),
      naDivisa.length ? [{ valor: "apagar", rot: uma ? IDIOMA.t("Unir e apagar a linha") : IDIOMA.t("Unir e apagar as linhas"), principal: true }, { valor: "deixar", rot: uma ? IDIOMA.t("Unir e deixar a linha") : IDIOMA.t("Unir e deixar as linhas") }]
        : [{ valor: "deixar", rot: IDIOMA.t("Unir"), principal: true }]);
    if (!r) return;
    const apagarDiv = r === "apagar";
    if (ligP) {
      // as pontas da divisória (vértices das duas) ficam alinhadas no lado: saem
      const k = (t) => `${Math.round(t[0] * 1e3)},${Math.round(t[1] * 1e3)}`, emP = new Set(p.pts.map(k)), emQ = new Set(q.pts.map(k));
      const alinhado = (a, b, c) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) <= 1e-6 * Math.max(1, Math.hypot(c[0] - a[0], c[1] - a[1])) ** 2;
      let r = aneu;
      for (let i = 0; i < r.length && r.length > 3; ) {
        const a = r[(i - 1 + r.length) % r.length], b = r[i], c = r[(i + 1) % r.length];
        if (emP.has(k(b)) && emQ.has(k(b)) && alinhado(a, b, c)) r = r.filter((_, j) => j !== i); else i++;
      }
      ligP.pts = r.map((t) => [t[0], t[1], t[2] ?? 0]);
      if (ligQ) e.linhas = e.linhas.filter((l) => l !== ligQ);
    } else {
      p.sementes = [...(p.sementes || []), q.seed, ...(q.sementes || [])].map(xy);
      if (apagarDiv) { const fora = new Set(naDivisa.map((l) => l.id)); e.linhas = e.linhas.filter((l) => !fora.has(l.id)); }
      delete p.etqPos;
    }
    PC().tirar(q.id);
    window.CAD.repor(e); PC().atualizar();
    if (!ligP && !p.erro) p.sementes = (p.sementes || []).filter((s) => !CG.dentroPol(s[0], s[1], CG.regiaoComIlhasEm(window.CAD.linhas(), p.seed[0], p.seed[1])?.pts || []));
    PC().atualizar();
    unirA = null; ferramenta("cad:selecionar"); PC().selecionar(p.id);
    mensagem(IDIOMA.t("{q} unida a {p}: {area}.", { q: q.nome, p: p.nome, area: PC().txtArea(PC().area(p)) }) + (apagarDiv ? " " + IDIOMA.t("A divisória saiu do CAD.") : "") + " " + IDIOMA.t("Ctrl+Z desfaz."));
  }

  /* ---------------------------------------------------------------- ferramentas, cliques, teclas, desenho */
  const antesFerr = window.ferramenta;
  window.ferramenta = (f) => {
    const era = S.ferr; antesFerr(f);
    if (FERR.includes(era) && era !== f) limpar();
    if (f === "cad:desmembrar") {
      limpar(); const p = PC().selecionada();
      if (p?.pts) escolherParcela(p); else mensagem(IDIOMA.t("Desmembrar: clique dentro da parcela a dividir (Esc cancela)."));
    }
    if (f === "cad:unir") { limpar(); const p = PC().selecionada(); unirA = p?.id || null;
      mensagem(p ? IDIOMA.t("Unir: clique na parcela vizinha a juntar a {nome} (Esc cancela).", { nome: p.nome }) : IDIOMA.t("Unir: clique na primeira parcela (fica com o nome dela) e depois na vizinha.")); }
    desenharLeve?.();
  };
  const antesClique = window.cliqueAnalise;
  window.cliqueAnalise = (f, x, y, e) => {
    if (!FERR.includes(f)) return antesClique ? antesClique(f, x, y, e) : false;
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (f === "cad:desmembrar") clique(sx, sy, x, y); else cliqueUnir(x, y);
    return true;
  };
  const antesTecla = window.teclaAnalise;
  window.teclaAnalise = (f, e) => {
    if (!FERR.includes(f)) return antesTecla ? antesTecla(f, e) : false;
    if (e.key === "Escape") { ferramenta("cad:selecionar"); return true; }
    if (e.key === "Backspace" && d?.como === "linha" && d.pts.length) { d.pts.pop(); calcular(); return true; }
    if (e.key === "Backspace" && d?.como === "lotes" && (d.tras || d.dirV || d.fr.length)) { if (d.tras) d.tras = null; else if (d.dirV) d.dirV = null; else d.fr.pop(); calcular(); return true; }
    if (e.key === "Enter" && d?.res?.ok) { confirmar(); return true; }
    return antesTecla ? antesTecla(f, e) : false;
  };
  cv.addEventListener("mousemove", (ev) => {
    if (S.ferr !== "cad:desmembrar" || !d || d.como !== "linha" || !d.pts.length || d.res?.ok) return;
    const r = cv.getBoundingClientRect(), c = window.CAD.snap(ev.clientX - r.left, ev.clientY - r.top);
    rato = c ? [c.x, c.y] : paraMundo(ev.clientX - r.left, ev.clientY - r.top); desenharLeve();
  });
  const antesSobre = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = (...a) => {
    antesSobre?.(...a);
    if (!FERR.includes(S.ferr)) return;
    const tracar = (pts, fechar) => { ctx.beginPath(); pts.forEach((q, i) => { const [x, y] = paraEcra(q[0], q[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); if (fechar) ctx.closePath(); };
    ctx.save();
    if (S.ferr === "cad:unir" && unirA) { const p = porId(unirA); if (p?.pts) { tracar(p.pts, true); ctx.fillStyle = "rgba(255,213,79,.18)"; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = "#ffd54f"; ctx.stroke(); } }
    const p = d && porId(d.p);
    if (S.ferr === "cad:desmembrar" && p?.pts) {
      const pts = anel(p);
      tracar(pts, true); ctx.lineWidth = 3; ctx.strokeStyle = "#ffd54f"; ctx.stroke();
      if (d.como === "lotes") {
        if (d.res?.ok) {
          d.res.lotes.forEach((l, i) => { tracar(l.pts, true); ctx.fillStyle = l.resto ? "rgba(129,199,132,.18)" : i % 2 ? "rgba(79,195,247,.22)" : "rgba(79,195,247,.36)"; ctx.fill(); });
          for (const l of d.res.lotes) if (l.A) { tracar([l.A, l.B], false); ctx.setLineDash([8, 5]); ctx.lineWidth = 2.5; ctx.strokeStyle = "#ff7043"; ctx.stroke(); ctx.setLineDash([]); }
          tracar(d.res.frente, false); ctx.lineWidth = 6; ctx.strokeStyle = "rgba(255,213,79,.75)"; ctx.stroke();
          ctx.font = "600 12px Segoe UI, Arial"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          d.res.lotes.forEach((l, i) => {
            const c = CG.centroide(l.pts), [x, y] = paraEcra(c[0], c[1]), t = `${d.lmodo === "tras" ? (l.resto ? "fica" : "nova") : i + 1}: ${PC().txtArea(l.area)}`;
            ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.7)"; ctx.strokeText(t, x, y); ctx.fillStyle = "#fff"; ctx.fillText(t, x, y);
          });
        }
        const bola = (q, r, cor) => { const [x, y] = paraEcra(q[0], q[1]); ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fillStyle = cor; ctx.fill(); };
        d.fr.forEach((q, i) => bola(q, 6, i ? "#ffd54f" : "#ff7043"));
        if (d.dirLado && d.ldir === "lado" && d.dirV) { tracar(d.dirLado, false); ctx.lineWidth = 6; ctx.strokeStyle = "rgba(79,195,247,.8)"; ctx.stroke(); }
        if (d.tras) bola(d.tras, 6, "#4fc3f7");
      } else if (d.res?.ok) {
        d.res.partes.forEach((pt, i) => { tracar(pt, true); ctx.fillStyle = i === d.res.nova ? "rgba(79,195,247,.30)" : "rgba(129,199,132,.18)"; ctx.fill(); });
        tracar([DG.pontoEm(pts, d.res.a), ...d.res.meio, DG.pontoEm(pts, d.res.b)], false); ctx.setLineDash([8, 5]); ctx.lineWidth = 2.5; ctx.strokeStyle = "#ff7043"; ctx.stroke(); ctx.setLineDash([]);
        ctx.font = "600 12px Segoe UI, Arial"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        d.res.partes.forEach((pt, i) => {
          const c = CG.centroide(pt), [x, y] = paraEcra(c[0], c[1]), t = `${i === d.res.nova ? "nova" : "fica"}: ${PC().txtArea(DG.area(pt))}`;
          ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.7)"; ctx.strokeText(t, x, y); ctx.fillStyle = "#fff"; ctx.fillText(t, x, y);
        });
      } else if (d.como === "linha" && d.pts.length) {
        const l = d.pts.map((g) => g.xy); if (rato) l.push(rato);
        tracar(l, false); ctx.setLineDash([6, 4]); ctx.lineWidth = 2; ctx.strokeStyle = "#ff7043"; ctx.stroke(); ctx.setLineDash([]);
      }
      if (d.como === "linha") for (const g of d.pts) { const [x, y] = paraEcra(g.xy[0], g.xy[1]); ctx.beginPath(); ctx.arc(x, y, 5, 0, 2 * Math.PI); ctx.fillStyle = g.tipo === "contorno" ? "#ff7043" : "#ffd54f"; ctx.fill(); }
      if (d.como === "area" && d.alvoIdx !== null) {
        const a = pts[d.alvoIdx];
        if (d.ref === "lado") { tracar([a, pts[(d.alvoIdx + 1) % pts.length]], false); ctx.lineWidth = 6; ctx.strokeStyle = "rgba(79,195,247,.8)"; ctx.stroke(); }
        else { const [x, y] = paraEcra(a[0], a[1]); ctx.beginPath(); ctx.arc(x, y, 9, 0, 2 * Math.PI); ctx.lineWidth = 3; ctx.strokeStyle = "#4fc3f7"; ctx.stroke(); }
      }
    }
    ctx.restore();
  };
  window.DIVISAO_GABINETE = { confirmar, estado: () => ({ d, unirA }) };
})();
