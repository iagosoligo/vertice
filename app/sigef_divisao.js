// sigef_divisao.js — SIGEF: desmembrar uma parcela em duas e unir duas parcelas vizinhas (botões na barra do mapa).
//   Desmembrar (D): escolhe-se a parcela e
//     - "Pela linha": clica-se o 1.º ponto da divisa no contorno (vértice ou lado), os pontos do meio (opcionais, dentro
//       da parcela; agarram nos pontos do levantamento) e o último no contorno;
//     - "Pela área": escreve-se a área da parte nova e clica-se no lado (divisa paralela a ele) ou no vértice (a divisa
//       sai dele e roda). A área pedida é a do SGL (a do memorial): converte-se para o plano UTM pela razão das duas.
//     Ao confirmar: os pontos novos num lado entram também nas parcelas vizinhas com esse lado; a parte maior fica com o
//     nome e o número; a outra é uma parcela nova. Na divisa: o tipo de limite escolhido e, como confrontante, a outra.
//     Ou pela linha do Gabinete (botão direito numa linha aberta do CAD → "Desmembrar no SIGEF com esta linha"): a página
//     abre com ?divisa=1 e o Desmembrar já preenchido (DG.porLinha).
//     - "Em várias parcelas" (loteamento): clicam-se as duas pontas da frente (o acesso) no contorno; "cortes ao longo da
//       frente" divide em N parcelas iguais ou com as áreas da lista (a última é o resto), com cortes perpendiculares à
//       frente ou paralelos a um lado (DG.emLotes); "a partir de um ponto de trás" faz uma parcela com a área pedida, com
//       a divisa do ponto de trás até ao sítio da frente que a dá (DG.porTras), e continua para a seguinte.
//   Unir (U): escolhe-se uma parcela e depois a vizinha; fica a primeira, com o contorno das duas. Os vértices que só
//     estavam na divisa saem (os sem código apagam-se; os com código ficam na lista e avisa-se).
// Geometria em parcela_divisao_geo.js. Mudanças com desfazer (instantaneo). Textos em português do Brasil.
(function () {
  "use strict";
  const P = () => window.SIGEF_PAGINA;
  const DG = window.DIVISAO_GEO, G = window.SIGEF_GEO;
  if (!DG || !G) return;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LOCALE = ["en", "es"].includes(IDIOMA.atual) ? IDIOMA.locale : "pt-BR";   // números como no idioma
  const num = (v, c = 2) => Number(v).toLocaleString(LOCALE, { minimumFractionDigits: c, maximumFractionDigits: c });
  const lerNum = (t) => { const s = String(t || "").trim(); if (!s) return NaN; return parseFloat(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s); };

  let modo = null;          // null | "desmembrar" | "unir"
  let d = null;             // estado do desmembrar
  let rato = null;          // [x, y] absolutos
  let caixa = null;
  let unirA = null;         // id da 1.ª parcela no unir

  const V = (id) => P().estado().vertices[id];
  const anelXY = (p) => p.vertices.map((id) => [V(id).e, V(id).n]);
  const parcelaEm = (x, y) => [...P().estado().parcelas].reverse().find((p) => !p.atual && p.vertices.length >= 3 && p.vertices.every(V) && DG.dentro(x, y, anelXY(p)));
  const fator = (p) => { const c = P().calculo(p); return c && c.areaUtm > 0 ? c.area / c.areaUtm : 1; };   // SGL / UTM

  /* ---------------------------------------------------------------- caixa de opções (por cima do mapa) */
  function abrirCaixa(html) {
    fecharCaixa();
    caixa = document.createElement("div");
    caixa.id = "div-caixa";
    caixa.style.cssText = "position:absolute;left:12px;top:56px;z-index:5;width:min(330px,90%);max-height:calc(100% - 80px);overflow:auto;padding:10px 12px;border:1px solid var(--linha);border-radius:8px;background:var(--fundo-2);box-shadow:0 6px 20px rgba(0,0,0,.35);font-size:13px";
    caixa.innerHTML = html;
    document.getElementById("mapa-caixa").appendChild(caixa);
    return caixa;
  }
  function fecharCaixa() { caixa?.remove(); caixa = null; }
  function dica(t) { const el = document.getElementById("dica"); if (el) { el.textContent = t; el.hidden = !t; } }
  function botoes() {
    document.getElementById("f-desmembrar")?.classList.toggle("ativo", modo === "desmembrar");
    document.getElementById("f-unir")?.classList.toggle("ativo", modo === "unir");
  }
  function sair() { modo = null; d = null; unirA = null; fecharCaixa(); dica(""); botoes(); P().desenhar(); }

  /* ---------------------------------------------------------------- desmembrar */
  function comecarDesmembrar() {
    sair(); P().ferramenta("selecionar");
    modo = "desmembrar"; botoes();
    const p = P().parcelaSel();
    if (p && !p.atual) escolherParcela(p);
    else dica(IDIOMA.t("Desmembrar: clique dentro da parcela a dividir (Esc cancela)."));
    P().desenhar();
  }
  function escolherParcela(p) {
    const lim = Object.entries(G.LIMITES).map(([k, v]) => `<option value="${k}" ${k === "LA6" ? "selected" : ""}>${k} – ${esc(IDIOMA.t(v))}</option>`).join("");
    const ultimo = Math.max(0, ...P().estado().parcelas.map((q, i) => parseInt(q.numero || String(i + 1), 10) || 0));
    d = { p: p.id, como: "linha", pts: [], area: "", ref: "lado", alvoIdx: null, res: null, k: fator(p),
          fr: [], lmodo: "cortes", ldir: "perp", dirV: null, tras: null };
    abrirCaixa(`<h3 style="margin:0 0 6px;font-size:14px">${esc(IDIOMA.t("Desmembrar: {nome}", { nome: p.nome }))}</h3>
      <div style="display:flex;gap:12px;margin-bottom:6px"><label class="check"><input type="radio" name="dv-como" value="linha" checked> ${IDIOMA.t("Pela linha")}</label>
        <label class="check"><input type="radio" name="dv-como" value="area"> ${IDIOMA.t("Pela área")}</label>
        <label class="check" title="${IDIOMA.t("Loteamento: várias parcelas ao longo de uma frente (o acesso)")}"><input type="radio" name="dv-como" value="lotes"> ${IDIOMA.t("Em várias parcelas")}</label></div>
      <div id="dv-lotes" hidden>
        <label class="campo">${IDIOMA.t("Como")}<select id="dv-lmodo"><option value="cortes">${IDIOMA.t("cortes ao longo da frente (várias parcelas)")}</option><option value="tras">${IDIOMA.t("a partir de um ponto de trás (uma parcela de cada vez)")}</option></select></label>
        <div id="dv-lcortes">
          <div class="linha-campos"><label class="campo">${IDIOMA.t("N.º de parcelas")}<input type="number" id="dv-ln" min="2" step="1" value="2"></label>
            <label class="campo">${IDIOMA.t("Cortes")}<select id="dv-ldir"><option value="perp">${IDIOMA.t("perpendiculares à frente")}</option><option value="lado">${IDIOMA.t("paralelos a um lado")}</option></select></label></div>
          <label class="campo" title="${IDIOMA.t("Uma área por linha, pela ordem ao longo da frente; a última parcela é o que sobra. Em branco: o n.º de parcelas, todas iguais.")}">${IDIOMA.t("Áreas (uma por linha; em branco = iguais)")}<textarea id="dv-lareas" rows="3" placeholder="${IDIOMA.t("em branco: parcelas iguais")}"></textarea></label>
        </div>
        <div class="linha-campos"><label class="campo" id="dv-ltras-c" hidden>${IDIOMA.t("Área da parcela nova")}<input type="text" id="dv-larea"></label>
          <label class="campo">${IDIOMA.t("Unidade")}<select id="dv-lun"><option value="m2">m²</option><option value="ha">ha</option></select></label>
          <label class="campo" title="${IDIOMA.t("Avisa das parcelas com menos frente do que isto")}">${IDIOMA.t("Testada mínima (m)")}<input type="text" id="dv-ltest" placeholder="${IDIOMA.t("opcional")}"></label></div>
        <label class="check" id="dv-lresto-c" title="${IDIOMA.t("Desmarcado: a última parcela (o que sobra) fica com o nome e o número da parcela de origem")}"><input type="checkbox" id="dv-lresto" checked> ${IDIOMA.t("A última parcela (o resto) também segue a sequência de nomes")}</label>
      </div>
      <div id="dv-area" hidden>
        <div class="linha-campos"><label class="campo">${IDIOMA.t("Área da parte nova (ha)")}<input type="text" id="dv-ha" placeholder="${IDIOMA.num(2.5, 4)}"></label>
          <label class="campo">${IDIOMA.t("Divisa")}<select id="dv-ref"><option value="lado">${IDIOMA.t("paralela a um lado")}</option><option value="vertice">${IDIOMA.t("a partir de um ponto (vértice ou lado)")}</option></select></label></div>
      </div>
      <p id="dv-instr" class="tenue" style="margin:4px 0"></p>
      <div class="linha-campos"><label class="campo">${IDIOMA.t("Nome da parcela nova")}<input type="text" id="dv-nome" value="${esc(IDIOMA.t("Parcela {n}", { n: P().estado().parcelas.length + 1 }))}"></label>
        <label class="campo">${IDIOMA.t("Número")}<input type="text" id="dv-num" value="${String(ultimo + 1).padStart(3, "0")}"></label></div>
      <div class="linha-campos"><label class="campo">${IDIOMA.t("Limite na divisa")}<select id="dv-lim">${lim}</select></label>
        <label class="campo" title="${IDIOMA.t("Tipo dos vértices novos que não caem num ponto do levantamento")}">${IDIOMA.t("Vértices novos")}<select id="dv-tipo">${Object.entries(G.TIPOS_VERTICE).map(([k, v]) => `<option value="${k}" ${k === "V" ? "selected" : ""} title="${esc(IDIOMA.t(v))}">${k}</option>`).join("")}</select></label></div>
      ${P().estado().parcelas.some((q) => q.atual && (q.partes || []).includes(p.id)) ? `<p class="tenue" style="margin:4px 0">${esc(IDIOMA.t("A parte nova junta-se às partes de {nome}.", { nome: P().estado().parcelas.find((q) => q.atual && (q.partes || []).includes(p.id)).nome }))}</p>`
        : `<label class="check" title="${IDIOMA.t("A parcela como está agora fica guardada (não entra na planilha nem nos memoriais, a não ser que a escolha): serve para a planta da situação atual × pretendida")}"><input type="checkbox" id="dv-atual" checked> ${IDIOMA.t("Guardar a parcela de agora como situação atual")}</label>`}
      <div id="dv-res" style="margin:6px 0"></div>
      <div class="botoes" style="justify-content:flex-end;gap:6px"><button id="dv-x">${IDIOMA.t("Cancelar")}</button><button id="dv-ok" class="principal" disabled>${IDIOMA.t("Desmembrar")}</button></div>`);
    const q = (s) => caixa.querySelector(s);
    caixa.querySelectorAll("[name=dv-como]").forEach((r) => r.onchange = () => { d.como = r.value; d.pts = []; d.alvoIdx = null; q("#dv-area").hidden = d.como !== "area"; q("#dv-lotes").hidden = d.como !== "lotes"; recalcular(); });
    const lmodo = () => { d.lmodo = q("#dv-lmodo").value; q("#dv-lcortes").hidden = d.lmodo !== "cortes"; q("#dv-ltras-c").hidden = d.lmodo !== "tras"; q("#dv-lresto-c").hidden = d.lmodo !== "cortes"; };
    q("#dv-lmodo").onchange = () => { lmodo(); d.tras = null; recalcular(); };
    q("#dv-ldir").onchange = () => { d.ldir = q("#dv-ldir").value; d.dirV = null; recalcular(); };
    for (const id of ["#dv-ln", "#dv-lareas", "#dv-larea", "#dv-ltest"]) q(id).oninput = recalcular;
    q("#dv-lun").onchange = recalcular;
    lmodo();
    q("#dv-ha").oninput = () => { d.area = q("#dv-ha").value; recalcular(); };
    q("#dv-ref").onchange = () => { d.ref = q("#dv-ref").value; d.alvoIdx = null; recalcular(); };
    q("#dv-x").onclick = sair;
    q("#dv-ok").onclick = confirmar;
    recalcular();
  }
  // posição de um clique: no contorno (vértice / lado) ou dentro (ponto do meio)
  function agarrar(p, sx, sy) {
    const pts = anelXY(p), pr = P();
    let melhor = null, dm = 10;
    pts.forEach((q, i) => { const [x, y] = pr.ecra(q[0], q[1]), dd = Math.hypot(x - sx, y - sy); if (dd < dm) { dm = dd; melhor = { tipo: "contorno", pos: { i, t: 0 }, xy: q }; } });
    if (melhor) return melhor;
    const [x, y] = pr.terreno(sx, sy), nc = DG.noContorno(pts, x, y);
    if (nc.d * pr.escala() < 8) return { tipo: "contorno", pos: DG.normalizar(pts, { i: nc.i, t: nc.t }), xy: nc.p };
    // dentro: agarra num vértice do imóvel ou num ponto do levantamento
    let alvo = null; dm = 10;
    for (const v of Object.values(pr.estado().vertices)) { const [a, b] = pr.ecra(v.e, v.n), dd = Math.hypot(a - sx, b - sy); if (dd < dm) { dm = dd; alvo = [v.e, v.n]; } }
    for (const o of pr.pontos()) { const [a, b] = pr.ecra(o.x, o.y), dd = Math.hypot(a - sx, b - sy); if (dd < dm) { dm = dd; alvo = [o.x, o.y]; } }
    const xy = alvo || [x, y];
    return DG.dentro(xy[0], xy[1], pts) ? { tipo: "meio", xy } : null;
  }
  function cliqueDesmembrar(sx, sy) {
    const pr = P(), [x, y] = pr.terreno(sx, sy);
    if (!d) { const p = parcelaEm(x, y); if (!p) { pr.aviso(IDIOMA.t("Clique dentro de uma parcela.")); return; } pr.selecionar(p.id); escolherParcela(p); pr.desenhar(); return; }
    const p = pr.estado().parcelas.find((q) => q.id === d.p); if (!p) { sair(); return; }
    if (d.como === "lotes") { cliqueLotes(p, sx, sy, x, y); return; }
    if (d.como === "area") {
      const pts = anelXY(p);
      if (d.ref === "vertice") {
        let m = -1, dm = 12; pts.forEach((q, i) => { const [a, b] = pr.ecra(q[0], q[1]), dd = Math.hypot(a - sx, b - sy); if (dd < dm) { dm = dd; m = i; } });
        if (m >= 0) { d.alvoIdx = m; d.alvoT = 0; }
        else {   // um ponto no meio de um lado: a divisa sai dali (o vértice novo entra nesse lado ao desmembrar)
          const nc = DG.noContorno(pts, x, y);
          if (nc.d * pr.escala() > 12) { pr.aviso(IDIOMA.t("Clique num vértice ou num lado da parcela.")); return; }
          const pos = DG.normalizar(pts, { i: nc.i, t: nc.t }, 0.01); d.alvoIdx = pos.i; d.alvoT = pos.t;
        }
      } else {
        const nc = DG.noContorno(pts, x, y);
        if (nc.d * pr.escala() > 12) { pr.aviso(IDIOMA.t("Clique num lado da parcela.")); return; }
        d.alvoIdx = nc.i;
      }
      recalcular(); return;
    }
    if (d.res?.ok) return;                                  // a linha já está fechada: confirmar ou cancelar
    const g = agarrar(p, sx, sy);
    if (!g) { pr.aviso(IDIOMA.t("Clique no contorno da parcela (vértice ou lado) ou, para os pontos do meio, dentro dela.")); return; }
    if (!d.pts.length && g.tipo !== "contorno") { pr.aviso(IDIOMA.t("A divisa começa no contorno da parcela: clique num vértice ou num lado.")); return; }
    d.pts.push(g); recalcular();
  }
  // loteamento: 1.º e 2.º cliques = pontas da frente (no contorno); depois o lado da direção dos cortes ou o ponto de trás
  function noContornoClique(p, sx, sy, x, y) {
    const pts = anelXY(p), pr = P();
    let m = null, dm = 10; pts.forEach((q) => { const [a, b] = pr.ecra(q[0], q[1]), dd = Math.hypot(a - sx, b - sy); if (dd < dm) { dm = dd; m = q; } });
    if (m) return [m[0], m[1]];
    const nc = DG.noContorno(pts, x, y);
    return nc.d * pr.escala() <= 10 ? nc.p : null;
  }
  function cliqueLotes(p, sx, sy, x, y) {
    const pr = P();
    if (d.fr.length < 2 || (d.lmodo === "cortes" && (d.ldir !== "lado" || d.dirV))) {
      const xy = noContornoClique(p, sx, sy, x, y);
      if (!xy) { pr.aviso(IDIOMA.t("Clique no contorno da parcela (num vértice ou num lado).")); return; }
      if (d.fr.length >= 2) d.fr = [];                     // já estava tudo: começa uma frente nova
      d.fr.push(xy); recalcular(); return;
    }
    if (d.lmodo === "cortes") {                            // o lado que dá a direção dos cortes
      const pts = anelXY(p), nc = DG.noContorno(pts, x, y);
      if (nc.d * pr.escala() > 12) { pr.aviso(IDIOMA.t("Clique no lado da parcela a que os cortes ficam paralelos.")); return; }
      const a = pts[nc.i], b = pts[(nc.i + 1) % pts.length]; d.dirV = [b[0] - a[0], b[1] - a[1]]; d.dirLado = [a, b];
      recalcular(); return;
    }
    const xy = noContornoClique(p, sx, sy, x, y);
    if (!xy) { pr.aviso(IDIOMA.t("Clique o ponto de trás no contorno da parcela (num vértice ou num lado).")); return; }
    d.tras = xy; recalcular();
  }
  const lerAreas = (t) => String(t || "").split(/[\n;]+/).map((s) => s.trim()).filter(Boolean).map(lerNum);
  // as parcelas do loteamento, em coordenadas locais (origem no 1.º vértice: as contas ficam pequenas) e de volta
  function calcularLotes(p) {
    const q = (s) => caixa.querySelector(s), k = d.k || 1, pts = anelXY(p), o = pts[0];
    const L = (a) => [a[0] - o[0], a[1] - o[1]], Abs = (a) => [a[0] + o[0], a[1] + o[1]], ptsL = pts.map(L);
    const pos = (xy) => { const l = L(xy), nc = DG.noContorno(ptsL, l[0], l[1]); return DG.normalizar(ptsL, { i: nc.i, t: nc.t }); };
    const un = q("#dv-lun").value === "ha" ? 10000 : 1, totalS = DG.area(ptsL) * k;
    if (d.fr.length < 2) return { instr: d.fr.length ? IDIOMA.t("Clique a outra ponta da frente (o acesso das parcelas), também no contorno.") : IDIOMA.t("Clique a 1.ª ponta da frente (o acesso das parcelas) no contorno: as parcelas contam-se a partir dela.") };
    const a = pos(d.fr[0]), b = pos(d.fr[1]);
    let r, instr;
    if (d.lmodo === "cortes") {
      if (d.ldir === "lado" && !d.dirV) return { instr: IDIOMA.t("Clique no lado da parcela a que os cortes ficam paralelos.") };
      const lista = lerAreas(q("#dv-lareas").value);
      let areasS;
      if (lista.length) { if (lista.some((v) => !(v > 0))) return { erro: IDIOMA.t("Há uma área que não é um número (uma por linha).") }; areasS = lista.map((v) => v * un); }
      else {
        const n = parseInt(q("#dv-ln").value, 10);
        if (!(n >= 2)) return { erro: IDIOMA.t("O n.º de parcelas tem de ser 2 ou mais.") };
        const cada = Math.round(totalS / n); areasS = Array(n - 1).fill(cada);
      }
      r = DG.emLotes(ptsL, a, b, areasS.map((v) => v / k), { dir: d.ldir === "lado" ? d.dirV : null });
      if (r.erro) return { erro: r.erro };
      instr = IDIOMA.t("Confira as parcelas e clique em Desmembrar. Clicar no contorno começa uma frente nova; Backspace desfaz o último clique.");
      return { instr, lotes: [...r.lotes, { ...r.resto, resto: true }].map((l) => ({ ...l, pts: l.pts.map(Abs), A: l.A && Abs(l.A), B: l.B && Abs(l.B), teste: l.teste && Abs(l.teste) })), frente: r.frente.map(Abs) };
    }
    const v = lerNum(q("#dv-larea").value);
    if (!(v > 0)) return { instr: IDIOMA.t("Escreva a área da parcela nova.") };
    if (!d.tras) return { instr: IDIOMA.t("Clique o ponto de trás no contorno: a divisa sai dele e acaba na frente, no ponto que dá a área.") };
    r = DG.porTras(ptsL, a, b, pos(d.tras), (v * un) / k);
    if (r.erro) return { erro: r.erro };
    instr = IDIOMA.t("Confira e clique em Desmembrar: em seguida, pode clicar o ponto de trás da parcela seguinte. Clicar em outro ponto do contorno muda o ponto de trás.");
    return { instr, X: Abs(r.X), frente: DG.frenteEntre(ptsL, a, b).map(Abs),
      lotes: [{ pts: r.lote.map(Abs), area: r.area, testada: r.testada, A: Abs(DG.pontoEm(ptsL, r.b)), B: Abs(DG.pontoEm(ptsL, r.a)), teste: Abs(r.teste) },
              { pts: r.resto.map(Abs), area: DG.area(r.resto), testada: null, resto: true }] };
  }
  // divisa pela área a partir de um ponto do contorno: num vértice, porVertice; a meio de um lado, o ponto entra no anel
  // como vértice provisório e as posições do resultado voltam ao anel da parcela
  function porPonto(pts, i, t, alvo) {
    if (!t) return DG.porVertice(pts, i, alvo);
    const aum = [...pts.slice(0, i + 1), DG.pontoEm(pts, { i, t }), ...pts.slice(i + 1)];
    const r = DG.porVertice(aum, i + 1, alvo); if (r.erro) return r;
    const volta = (pos) => { const xy = DG.pontoEm(aum, pos), nc = DG.noContorno(pts, xy[0], xy[1]); return DG.normalizar(pts, { i: nc.i, t: nc.t }); };
    return { ...r, a: volta(r.a), b: volta(r.b) };
  }
  function recalcular() {
    if (!d || !caixa) return;
    const pr = P(), p = pr.estado().parcelas.find((q) => q.id === d.p); if (!p) return;
    const pts = anelXY(p), q = (s) => caixa.querySelector(s), k = d.k || 1;
    d.res = null;
    let instr = "";
    if (d.como === "lotes") {
      const r = calcularLotes(p);
      instr = r.instr || "";
      d.res = r.erro ? { erro: r.erro } : r.lotes ? { ok: true, lotes: r.lotes, frente: r.frente, X: r.X } : null;
      q("#dv-instr").textContent = instr;
      if (d.res?.erro) q("#dv-res").innerHTML = `<div class="alerta">${esc(d.res.erro)}</div>`;
      else if (d.res?.ok) {
        const tmin = lerNum(q("#dv-ltest").value), un = q("#dv-lun").value;
        const txt = (a) => (un === "ha" ? `${num(a / 10000, 4)} ha` : `${num(a, 2)} m²`);
        const linhas = d.res.lotes.map((l, i) => {
          const curta = tmin > 0 && l.testada != null && l.testada < tmin;
          return `<div${curta ? ' style="color:#ffb74d"' : ""}>${l.resto ? (d.lmodo === "tras" ? IDIOMA.t("Fica") : IDIOMA.t("{n} (o resto)", { n: i + 1 })) : d.lmodo === "tras" ? IDIOMA.t("Nova") : i + 1}: <b>${txt(l.area * k)}</b>${l.testada != null ? " · " + IDIOMA.t("testada {d} m", { d: num(l.testada, 2) }) + (curta ? " " + IDIOMA.t("(menos que a mínima)") : "") : ""}</div>`;
        }).join("");
        q("#dv-res").innerHTML = `<div class="alerta ok" style="display:block">${linhas}<span class="tenue">${IDIOMA.t("Áreas no SGL (como no memorial), aproximadas até confirmar. Testadas planas, ao longo da frente.")}</span></div>`;
      } else q("#dv-res").innerHTML = "";
      q("#dv-ok").disabled = !d.res?.ok;
      dica(IDIOMA.t("Desmembrar: {instrucao} Esc cancela.", { instrucao: instr }));
      pr.desenhar();
      return;
    }
    if (d.como === "linha") {
      const ult = d.pts[d.pts.length - 1];
      if (!d.pts.length) instr = IDIOMA.t("Clique o 1.º ponto da divisa no contorno (num vértice ou num lado).");
      else if (d.pts.length === 1 || ult.tipo !== "contorno") instr = IDIOMA.t("Clique os pontos do meio (opcional, dentro da parcela) e o último ponto no contorno. Backspace desfaz.");
      if (d.pts.length >= 2 && ult.tipo === "contorno") {
        const a = d.pts[0].pos, b = ult.pos, meio = d.pts.slice(1, -1).map((g) => g.xy);
        const erro = DG.divisoriaValida(pts, a, b, meio);
        if (erro) d.res = { erro };
        else {
          const p1 = DG.caminho(pts, a, b).concat([...meio].reverse()), p2 = DG.caminho(pts, b, a).concat(meio);
          d.res = { ok: true, a, b, meio, partes: [p1, p2], nova: DG.area(p1) <= DG.area(p2) ? 0 : 1 };
        }
        instr = IDIOMA.t("Confira as áreas e clique em Desmembrar (Backspace desfaz o último ponto).");
      }
    } else {
      const ha = lerNum(d.area);
      if (!(ha > 0)) instr = IDIOMA.t("Escreva a área da parte nova (ha).");
      else if (d.alvoIdx === null) instr = d.ref === "lado" ? IDIOMA.t("Clique no lado da parcela: a divisa fica paralela a ele, e a parte nova do lado dele.") : IDIOMA.t("Clique no vértice ou num ponto de um lado de onde sai a divisa (a parte nova fica a seguir a ele, no sentido do contorno).");
      else {
        const alvo = (ha * 10000) / k;
        const r = d.ref === "lado" ? DG.porParalela(pts, d.alvoIdx, alvo) : porPonto(pts, d.alvoIdx, d.alvoT || 0, alvo);
        if (r.erro) d.res = { erro: r.erro };
        else {
          const p1 = DG.caminho(pts, r.a, r.b), p2 = DG.caminho(pts, r.b, r.a);
          d.res = { ok: true, a: r.a, b: r.b, meio: [], partes: [p1, p2], nova: r.nova, dist: r.distancia };
        }
        instr = IDIOMA.t("Pode mudar a área ou clicar noutro lado/vértice. Confira e clique em Desmembrar.");
      }
    }
    q("#dv-instr").textContent = instr;
    if (d.res?.erro) q("#dv-res").innerHTML = `<div class="alerta">${esc(d.res.erro)}</div>`;
    else if (d.res?.ok) {
      const an = DG.area(d.res.partes[d.res.nova]) * k, ar = DG.area(d.res.partes[1 - d.res.nova]) * k;
      q("#dv-res").innerHTML = `<div class="alerta ok" style="display:block">${IDIOMA.t("Parte nova: <b>{a} ha</b> · fica: <b>{b} ha</b>", { a: num(an / 10000, 4), b: num(ar / 10000, 4) })}${d.res.dist != null ? " · " + IDIOMA.t("a {d} m do lado", { d: num(d.res.dist, 2) }) : ""}<br><span class="tenue">${IDIOMA.t("Áreas no SGL (como no memorial), aproximadas até confirmar.")}</span></div>`;
    } else q("#dv-res").innerHTML = "";
    q("#dv-ok").disabled = !d.res?.ok;
    dica(IDIOMA.t("Desmembrar: {instrucao} Esc cancela.", { instrucao: instr }));
    pr.desenhar();
  }
  // corta a parcela p pela divisa A–(meio)–B (coordenadas absolutas); escolher([anel1, anel2] em xy) → índice da parte
  // que passa a parcela nova (antes = true: a nova fica antes de p na lista). Devolve {nova, nomeFica, nDiv} ou null.
  // nomeVizinho: o confrontante da parcela nova na divisa (por omissão, a que fica)
  function cortar(p, A, B, meioXY, escolher, nomeNova, numNova, tipo, lim, mae, antes = false, nomeVizinho = null) {
    const pr = P(), sig = pr.estado();
    const novoVert = (x, y, hAuto) => {
      const antes = new Set(Object.keys(sig.vertices)), id = pr.verticeNoSitio(x, y), v = sig.vertices[id];
      if (!antes.has(id) && v.ponto == null && !v.codigo && !v.certificado) { v.tipo = tipo; if (v.h == null && hAuto != null) v.h = hAuto; }
      return id;
    };
    // os pontos da divisa que caem num lado: vértice novo nesse lado, nesta parcela e nas vizinhas que têm o mesmo lado
    const noContorno = (xy) => {
      const pts = anelXY(p), nc = DG.noContorno(pts, xy[0], xy[1]), pos = DG.normalizar(pts, { i: nc.i, t: nc.t });
      if (pos.t === 0) return p.vertices[pos.i];
      const u = p.vertices[pos.i], w = p.vertices[(pos.i + 1) % p.vertices.length], vu = V(u), vw = V(w);
      const h = vu.h != null && vw.h != null ? Math.round((vu.h + (vw.h - vu.h) * pos.t) * 1000) / 1000 : null;
      const id = novoVert(nc.p[0], nc.p[1], h);
      for (const q of sig.parcelas) {
        const n = q.vertices.length;
        for (let k = 0; k < n; k++) {
          const a = q.vertices[k], b = q.vertices[(k + 1) % n];
          if ((a === u && b === w) || (a === w && b === u)) {
            q.vertices.splice(k + 1, 0, id);
            q.lados = { ...(q.lados || {}) }; if (q.lados[a]) q.lados[id] = { ...q.lados[a] };
            break;
          }
        }
      }
      return id;
    };
    const idA = noContorno(A), idB = noContorno(B);
    // altitude dos pontos interiores: interpolada ao longo da divisa (a área SGL depende dela); sem pontas com h, a média da parcela
    const hs = p.vertices.map((id) => V(id).h).filter((h) => h != null), hMedia = hs.length ? hs.reduce((s, h) => s + h, 0) / hs.length : null;
    const hA = V(idA).h ?? hMedia, hB = V(idB).h ?? hMedia, linha = [A, ...meioXY, B], acum = [0];
    for (let k = 1; k < linha.length; k++) acum.push(acum[k - 1] + Math.hypot(linha[k][0] - linha[k - 1][0], linha[k][1] - linha[k - 1][1]));
    const hEm = (k) => (hA == null || hB == null ? null : Math.round((hA + (hB - hA) * (acum[k] / (acum[acum.length - 1] || 1))) * 1000) / 1000);
    const meioIds = meioXY.map(([x, y], k) => novoVert(x, y, hEm(k + 1)));
    const R = p.vertices, ia = R.indexOf(idA), ib = R.indexOf(idB);
    if (ia < 0 || ib < 0) return null;
    const [r1, r2] = DG.separar(R, ia, ib, meioIds);
    const partes = [r1, r2];
    const iNova = escolher(partes.map((r) => r.map((id) => [V(id).e, V(id).n])));
    const anelNova = partes[iNova], anelFica = partes[1 - iNova];
    // lados: os do contorno de antes ficam; os da divisa levam o limite escolhido e a outra parcela como confrontante
    const naAntiga = new Set(R.map((id, k) => id + "\u0000" + R[(k + 1) % R.length]));
    sig.confrontantes = sig.confrontantes || [];
    const confPara = (nome) => {
      let c = sig.confrontantes.find((x) => x.descritivo === nome && (x.matricula || "") === (sig.imovel.matricula || ""));
      if (!c) { c = { id: pr.novoId("c"), descritivo: nome, cns: sig.imovel.cns || "", matricula: sig.imovel.matricula || "", cpf: "" }; sig.confrontantes.push(c); }
      return c.id;
    };
    const ladosDe = (anel, outroNome) => {
      const l = {}, n = anel.length, cid = confPara(outroNome);
      for (let k = 0; k < n; k++) {
        const u = anel[k], w = anel[(k + 1) % n];
        l[u] = naAntiga.has(u + "\u0000" + w) ? { ...((p.lados || {})[u] || {}) } : { limite: lim, conf: cid };
      }
      return l;
    };
    const nomeFica = p.nome;
    const nova = { id: pr.novoId("p"), nome: nomeNova, numero: numNova, vertices: anelNova, lados: ladosDe(anelNova, nomeVizinho || nomeFica) };
    p.vertices = anelFica; p.lados = ladosDe(anelFica, nomeNova);
    sig.parcelas.splice(sig.parcelas.indexOf(p) + (antes ? 0 : 1), 0, nova);
    if (mae) mae.partes = [...(mae.partes || []), nova.id];
    return { nova, nomeFica, nDiv: meioIds.length + 2 };
  }
  // a parte de um corte que tem o ponto q dentro (a outra, se nenhuma o tiver, a de área mais perto de alvo)
  const parteCom = (q, alvo) => (rs) => (DG.dentro(q[0], q[1], rs[0]) ? 0 : DG.dentro(q[0], q[1], rs[1]) ? 1 : Math.abs(DG.area(rs[0]) - alvo) <= Math.abs(DG.area(rs[1]) - alvo) ? 0 : 1);
  function confirmar() {
    const pr = P(), sig = pr.estado(), p = sig.parcelas.find((q) => q.id === d?.p);
    if (!p || !d.res?.ok) return;
    const tipo = caixa.querySelector("#dv-tipo").value, lim = caixa.querySelector("#dv-lim").value;
    const nomeNova = caixa.querySelector("#dv-nome").value.trim() || IDIOMA.t("Parcela {n}", { n: sig.parcelas.length + 1 }), numNova = caixa.querySelector("#dv-num").value.trim();
    const copia = JSON.stringify(sig);
    pr.instantaneo();
    // situação atual: a parcela como está agora fica guardada (antes das partes); um 2.º desmembramento de uma parte
    // junta a parte nova à mesma situação atual
    let mae = sig.parcelas.find((q) => q.atual && (q.partes || []).includes(p.id));
    if (!mae && caixa.querySelector("#dv-atual")?.checked) {
      mae = { id: pr.novoId("p"), nome: IDIOMA.t("{nome} – situação atual", { nome: p.nome }), numero: p.numero || "", vertices: [...p.vertices],
              lados: JSON.parse(JSON.stringify(p.lados || {})), atual: true, partes: [p.id] };
      sig.parcelas.splice(sig.parcelas.indexOf(p), 0, mae);
    }
    const falhou = () => {     // repõe tudo como estava (o instantâneo do desfazer fica, mas aponta para o mesmo estado)
      const v = JSON.parse(copia); for (const k of Object.keys(sig)) delete sig[k]; Object.assign(sig, v);
      pr.mudou(); pr.aviso(IDIOMA.t("Não consegui pôr os pontos da divisa no contorno. Nada mudou."), "erro");
    };
    if (d.como === "lotes") {
      const lotes = d.res.lotes.filter((l) => !l.resto), k = d.k || 1, tras = d.lmodo === "tras";
      const seq = !tras && caixa.querySelector("#dv-lresto")?.checked, nomeOrig = p.nome;
      const nomes = DG.nomesEmSequencia(nomeNova, numNova, lotes.length + (seq ? 1 : 0));
      if (seq) { const u = nomes[nomes.length - 1]; p.nome = u.nome; p.numero = u.numero; }
      const criadas = [];
      for (const [i, l] of lotes.entries()) {
        const vizinho = !tras && i + 1 < lotes.length ? nomes[i + 1].nome : null;     // nos cortes, a divisa fica com a parcela seguinte
        const r = cortar(p, l.A, l.B, [], parteCom(l.teste, l.area), nomes[i].nome, nomes[i].numero, tipo, lim, mae, true, vizinho);
        if (!r) { falhou(); return; }
        criadas.push(r.nova);
      }
      const cont = tras ? { fr: [d.res.X, d.fr[1]], area: caixa.querySelector("#dv-larea").value, un: caixa.querySelector("#dv-lun").value,
                            test: caixa.querySelector("#dv-ltest").value, prox: DG.nomesEmSequencia(nomeNova, numNova, 2)[1],
                            lim, tipo } : null;
      sair(); pr.mudou();
      if (cont) {             // continua: a frente passa a ir do fim desta parcela à mesma ponta; falta o ponto de trás
        pr.selecionar(p.id); modo = "desmembrar"; botoes(); escolherParcela(p);
        const q = (s) => caixa.querySelector(s);
        caixa.querySelector("[name=dv-como][value=lotes]").checked = true; d.como = "lotes"; q("#dv-area").hidden = true; q("#dv-lotes").hidden = false;
        q("#dv-lmodo").value = "tras"; q("#dv-lmodo").onchange(); d.fr = cont.fr; d.tras = null;
        q("#dv-larea").value = cont.area; q("#dv-lun").value = cont.un; q("#dv-ltest").value = cont.test;
        q("#dv-nome").value = cont.prox.nome; q("#dv-num").value = cont.prox.numero; q("#dv-lim").value = cont.lim; q("#dv-tipo").value = cont.tipo;
        recalcular();
        pr.aviso(IDIOMA.t("{nome} criada com {area} m². Clique o ponto de trás da parcela seguinte (Esc termina).", { nome: criadas[0].nome, area: num(DG.area(anelXY(criadas[0])) * k, 2) }), "ok");
        return;
      }
      pr.selecionar(criadas[0]?.id);
      pr.aviso(IDIOMA.t("{nome} dividida em {n} parcelas ({lista} e {ultima}).", { nome: nomeOrig, n: lotes.length + 1, lista: criadas.map((c) => c.nome).join(", "), ultima: p.nome })
        + (mae ? " " + IDIOMA.t("A situação atual ficou em «{nome}».", { nome: mae.nome }) : "") + " " + IDIOMA.t("Confira os vértices novos e os confrontantes."), "ok");
      return;
    }
    const pts0 = anelXY(p), A = DG.pontoEm(pts0, d.res.a), B = DG.pontoEm(pts0, d.res.b), meioXY = d.res.meio;
    const escolher = d.como === "area" ? () => d.res.nova : (rs) => (DG.area(rs[0]) <= DG.area(rs[1]) ? 0 : 1);
    const r = cortar(p, A, B, meioXY, escolher, nomeNova, numNova, tipo, lim, mae);
    if (!r) { falhou(); return; }
    const { nova, nomeFica, nDiv } = r;
    sair(); pr.mudou(); pr.selecionar(nova.id);
    pr.aviso(IDIOMA.t("{fica} desmembrada: {nova} criada ({n} vértices na divisa).", { fica: nomeFica, nova: nova.nome, n: nDiv })
      + (mae ? " " + IDIOMA.t("A situação atual ficou em «{nome}».", { nome: mae.nome }) : "") + " " + IDIOMA.t("Confira os vértices novos (tipo, método, sigmas) e os confrontantes."), "ok");
  }

  /* ---------------------------------------------------------------- unir */
  function comecarUnir() {
    sair(); P().ferramenta("selecionar");
    modo = "unir"; botoes();
    const p0 = P().parcelaSel(), p = p0 && !p0.atual ? p0 : null;
    unirA = p ? p.id : null;
    dica(p ? IDIOMA.t("Unir: clique na parcela vizinha a juntar com {nome} (Esc cancela).", { nome: p.nome }) : IDIOMA.t("Unir: clique na primeira parcela (fica com o nome e o número dela)."));
    P().desenhar();
  }
  function cliqueUnir(sx, sy) {
    const pr = P(), [x, y] = pr.terreno(sx, sy), q = parcelaEm(x, y);
    if (!q) { pr.aviso(IDIOMA.t("Clique dentro de uma parcela.")); return; }
    if (!unirA) { unirA = q.id; pr.selecionar(q.id); dica(IDIOMA.t("Unir: clique na parcela vizinha a juntar com {nome} (Esc cancela).", { nome: q.nome })); pr.desenhar(); return; }
    if (q.id === unirA) return;
    const sig = pr.estado(), p = sig.parcelas.find((o) => o.id === unirA);
    const r = DG.uniao(p.vertices, q.vertices, (id) => [V(id).e, V(id).n]);
    if (r.erro) { pr.aviso(r.erro, "erro"); return; }
    let anel = r.anel;
    if (DG.areaAssinada(anelXY(p)) < 0) anel = [...anel].reverse();         // mantém o sentido da primeira
    const kA = fator(p), aTot = DG.area(anel.map((id) => [V(id).e, V(id).n])) * kA;
    if (!confirm(IDIOMA.t("Unir {a} a {b}?\nFica {b}, com {area} ha ({n} vértices; {m} saem da divisa).", { a: q.nome, b: p.nome, area: num(aTot / 10000, 4), n: anel.length, m: r.tirados.length }))) return;
    pr.instantaneo();
    const ladoDe = (o, u, w) => { const n = o.vertices.length; for (let k = 0; k < n; k++) { const a = o.vertices[k], b = o.vertices[(k + 1) % n];
      if (a === u && b === w) return (o.lados || {})[a]; if (a === w && b === u) return (o.lados || {})[a]; } return null; };
    const lados = {};
    anel.forEach((u, k) => { const w = anel[(k + 1) % anel.length], l = ladoDe(p, u, w) || ladoDe(q, u, w); if (l) lados[u] = { ...l }; });
    p.vertices = anel; p.lados = lados;
    sig.parcelas.splice(sig.parcelas.indexOf(q), 1);
    // os vértices que saíram: apagam-se se não estão em mais nada e não têm código
    const usados = new Set(sig.parcelas.flatMap((o) => o.vertices));
    let apagados = 0, ficam = 0;
    for (const id of r.tirados) { if (usados.has(id)) continue; if (V(id)?.codigo) ficam++; else { delete sig.vertices[id]; apagados++; } }
    sair(); pr.mudou(); pr.selecionar(p.id);
    pr.aviso(`${q.nome} unida a ${p.nome}.${apagados ? ` ${apagados} vértice(s) da divisa apagado(s).` : ""}${ficam ? ` ${ficam} vértice(s) com código ficaram na lista, sem parcela.` : ""}`, "ok");
  }

  /* ---------------------------------------------------------------- desenho por cima do mapa */
  function desenhar(ctx) {
    if (!modo) return;
    const pr = P(), sig = pr.estado();
    const linha = (pts, fechar) => { ctx.beginPath(); pts.forEach((q, i) => { const [x, y] = pr.ecra(q[0], q[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); if (fechar) ctx.closePath(); };
    ctx.save();
    if (modo === "unir" && unirA) { const p = sig.parcelas.find((o) => o.id === unirA); if (p) { linha(anelXY(p), true); ctx.fillStyle = "rgba(255,213,79,.18)"; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = "#ffd54f"; ctx.stroke(); } }
    if (modo === "desmembrar" && d) {
      const p = sig.parcelas.find((o) => o.id === d.p);
      if (p) {
        const pts = anelXY(p);
        linha(pts, true); ctx.lineWidth = 3; ctx.strokeStyle = "#ffd54f"; ctx.stroke();
        if (d.res?.ok && d.como !== "lotes") {
          d.res.partes.forEach((pt, i) => { linha(pt, true); ctx.fillStyle = i === d.res.nova ? "rgba(79,195,247,.30)" : "rgba(129,199,132,.18)"; ctx.fill(); });
          const div = [DG.pontoEm(pts, d.res.a), ...d.res.meio, DG.pontoEm(pts, d.res.b)];
          linha(div, false); ctx.setLineDash([8, 5]); ctx.lineWidth = 2.5; ctx.strokeStyle = "#ff7043"; ctx.stroke(); ctx.setLineDash([]);
          ctx.font = "600 12px Segoe UI, Arial"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          d.res.partes.forEach((pt, i) => {
            const c = pt.reduce((s, q) => [s[0] + q[0] / pt.length, s[1] + q[1] / pt.length], [0, 0]), [x, y] = pr.ecra(c[0], c[1]);
            const t = (i === d.res.nova ? IDIOMA.t("nova: {a} ha", { a: num(DG.area(pt) * (d.k || 1) / 10000, 4) }) : IDIOMA.t("fica: {a} ha", { a: num(DG.area(pt) * (d.k || 1) / 10000, 4) }));
            ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.7)"; ctx.strokeText(t, x, y); ctx.fillStyle = "#fff"; ctx.fillText(t, x, y);
          });
        } else if (d.como === "linha" && d.pts.length) {
          const l = d.pts.map((g) => g.xy); if (rato) l.push(rato);
          linha(l, false); ctx.setLineDash([6, 4]); ctx.lineWidth = 2; ctx.strokeStyle = "#ff7043"; ctx.stroke(); ctx.setLineDash([]);
        }
        if (d.como === "lotes") desenharLotes(ctx, linha);
        if (d.como === "linha") for (const g of d.pts) { const [x, y] = pr.ecra(g.xy[0], g.xy[1]); ctx.beginPath(); ctx.arc(x, y, 5, 0, 2 * Math.PI); ctx.fillStyle = g.tipo === "contorno" ? "#ff7043" : "#ffd54f"; ctx.fill(); }
        if (d.como === "area" && d.alvoIdx !== null) {
          const a = DG.pontoEm(pts, { i: d.alvoIdx, t: d.ref === "lado" ? 0 : d.alvoT || 0 });
          if (d.ref === "lado") { linha([a, pts[(d.alvoIdx + 1) % pts.length]], false); ctx.lineWidth = 6; ctx.strokeStyle = "rgba(79,195,247,.8)"; ctx.stroke(); }
          else { const [x, y] = pr.ecra(a[0], a[1]); ctx.beginPath(); ctx.arc(x, y, 9, 0, 2 * Math.PI); ctx.lineWidth = 3; ctx.strokeStyle = "#4fc3f7"; ctx.stroke(); }
        }
      }
    }
    ctx.restore();
  }

  function desenharLotes(ctx, linha) {
    const pr = P(), k = d.k || 1, bola = (q, r, cor) => { const [x, y] = pr.ecra(q[0], q[1]); ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fillStyle = cor; ctx.fill(); };
    if (d.res?.ok) {
      d.res.lotes.forEach((l, i) => { linha(l.pts, true); ctx.fillStyle = l.resto ? "rgba(129,199,132,.18)" : i % 2 ? "rgba(79,195,247,.22)" : "rgba(79,195,247,.36)"; ctx.fill(); });
      for (const l of d.res.lotes) if (l.A) { linha([l.A, l.B], false); ctx.setLineDash([8, 5]); ctx.lineWidth = 2.5; ctx.strokeStyle = "#ff7043"; ctx.stroke(); ctx.setLineDash([]); }
      linha(d.res.frente, false); ctx.lineWidth = 6; ctx.strokeStyle = "rgba(255,213,79,.75)"; ctx.stroke();
      ctx.font = "600 12px Segoe UI, Arial"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      d.res.lotes.forEach((l, i) => {
        const c = l.pts.reduce((s, q) => [s[0] + q[0] / l.pts.length, s[1] + q[1] / l.pts.length], [0, 0]), [x, y] = pr.ecra(c[0], c[1]);
        const t = `${d.lmodo === "tras" ? (l.resto ? "fica" : "nova") : i + 1}: ${num(l.area * k, 0)} m²`;
        ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.7)"; ctx.strokeText(t, x, y); ctx.fillStyle = "#fff"; ctx.fillText(t, x, y);
      });
    }
    d.fr.forEach((q, i) => bola(q, 6, i ? "#ffd54f" : "#ff7043"));
    if (d.dirLado && d.ldir === "lado" && d.dirV) { linha(d.dirLado, false); ctx.lineWidth = 6; ctx.strokeStyle = "rgba(79,195,247,.8)"; ctx.stroke(); }
    if (d.tras) bola(d.tras, 6, "#4fc3f7");
  }

  /* ---------------------------------------------------------------- divisa vinda do Gabinete */
  // "Desmembrar no SIGEF com esta linha" (botão direito numa linha aberta do CAD, topo_sigef.js): a linha chega por
  // localStorage e a página abre com ?divisa=1. Escolhe-se a parcela que ela atravessa (a de mais comprimento dentro) e
  // o Desmembrar "pela linha" fica preenchido: falta conferir as áreas, o nome e confirmar.
  const LIMITE_DA_CAMADA = [[/CERCA|VEDA/i, "LA1"], [/MURO/i, "LA2"], [/ESTRADA|CAMINHO|RUA/i, "LA3"], [/VALA/i, "LA4"],
    [/CANAL/i, "LA5"], [/RIO|CORREGO|CÓRREGO|RIBEIR|CURSO|AGUA|ÁGUA/i, "LN1"], [/CUMEADA/i, "LN2"], [/GROTA/i, "LN3"]];
  function divisaDoGabinete(tentativas = 0) {
    const url = new URLSearchParams(location.search);
    if (!url.has("divisa")) return;
    const pr = P();
    if (!pr?.estado || !document.getElementById("lista-parcelas") || !document.getElementById("f-desmembrar") || (!pr.estado().parcelas?.length && tentativas < 25)) {
      if (tentativas < 100) setTimeout(() => divisaDoGabinete(tentativas + 1), 200);
      return;
    }
    url.delete("divisa");
    history.replaceState(null, "", location.pathname + "?" + url);
    const chave = "vertice_divisa_sigef_" + pr.pid;
    let linha = null;
    try { linha = JSON.parse(localStorage.getItem(chave) || "null"); localStorage.removeItem(chave); } catch (e) { linha = null; }
    if (!(linha?.pts?.length >= 2)) { pr.aviso(IDIOMA.t("Não chegou a linha do Gabinete."), "erro"); return; }
    const ok = [], erros = [];
    const lx = linha.pts.map((q) => q[0]), ly = linha.pts.map((q) => q[1]);
    for (const p of pr.estado().parcelas) {
      if (p.atual || p.vertices.length < 3 || !p.vertices.every(V)) continue;
      const pts = anelXY(p), r = DG.porLinha(pts, linha.pts);
      if (!r.erro) { ok.push({ p, r, pts }); continue; }
      const px = pts.map((q) => q[0]), py = pts.map((q) => q[1]);            // só os erros das parcelas por onde a linha passa
      if (Math.max(...lx) >= Math.min(...px) - 10 && Math.min(...lx) <= Math.max(...px) + 10 && Math.max(...ly) >= Math.min(...py) - 10 && Math.min(...ly) <= Math.max(...py) + 10)
        erros.push(`${p.nome}: ${r.erro}`);
    }
    if (!ok.length) {
      pr.enquadrar(linha.pts);
      pr.aviso(erros.length ? IDIOMA.t("Não consegui desmembrar com a linha do Gabinete.") + " " + erros.join(" ") : IDIOMA.t("A linha do Gabinete não passa por nenhuma parcela do imóvel."), "erro");
      return;
    }
    ok.sort((x, y) => y.r.dentro - x.r.dentro);
    const { p, r, pts } = ok[0];
    sair(); pr.ferramenta("selecionar");
    modo = "desmembrar"; botoes();
    pr.selecionar(p.id); escolherParcela(p);
    d.pts = [{ tipo: "contorno", pos: r.a, xy: DG.pontoEm(pts, r.a) }, ...r.meio.map((xy) => ({ tipo: "meio", xy })), { tipo: "contorno", pos: r.b, xy: DG.pontoEm(pts, r.b) }];
    const lim = LIMITE_DA_CAMADA.find(([re]) => re.test(linha.camada || ""));
    if (lim && caixa.querySelector("#dv-lim")) caixa.querySelector("#dv-lim").value = lim[1];
    pr.enquadrar(pts);
    recalcular();
    pr.aviso((linha.camada ? IDIOMA.t("Divisa pela linha do Gabinete (camada {camada}) em {nome}", { camada: linha.camada, nome: p.nome }) : IDIOMA.t("Divisa pela linha do Gabinete em {nome}", { nome: p.nome }))
      + (ok.length > 1 ? " " + IDIOMA.t("(também atravessa {lista}: escolhi a de mais linha por dentro)", { lista: ok.slice(1).map((o) => o.p.nome).join(", ") }) : "") + ". " + IDIOMA.t("Confira as áreas, o nome e clique em Desmembrar."), "ok");
  }

  /* ---------------------------------------------------------------- ligar à página */
  function iniciar() {
    const pr = P(), cv = document.getElementById("mapa"), conf = document.getElementById("f-conf");
    if (!pr || !cv || !conf || document.getElementById("f-desmembrar")) return;
    const mk = (id, txt, tit, fn) => { const b = document.createElement("button"); b.id = id; b.textContent = txt; b.title = tit; b.onclick = () => (modo && b.classList.contains("ativo") ? sair() : fn()); return b; };
    const bU = mk("f-unir", IDIOMA.t("Unir"), IDIOMA.t("Unir duas parcelas vizinhas numa só (U)"), comecarUnir);
    const bD = mk("f-desmembrar", IDIOMA.t("Desmembrar"), IDIOMA.t("Desmembrar uma parcela em duas: pela linha da divisa ou pela área (D)"), comecarDesmembrar);
    conf.after(bD); bD.after(bU);
    for (const id of ["f-selecionar", "f-parcela", "f-conf"]) document.getElementById(id)?.addEventListener("click", () => { if (modo) sair(); });
    cv.addEventListener("mousedown", (e) => {
      if (!modo || e.button !== 0) return;
      e.stopImmediatePropagation(); e.preventDefault();
      const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
      if (modo === "desmembrar") cliqueDesmembrar(sx, sy); else cliqueUnir(sx, sy);
    }, true);
    cv.addEventListener("mousemove", (e) => {
      if (modo !== "desmembrar" || !d || d.como !== "linha" || !d.pts.length) return;
      const r = cv.getBoundingClientRect(); rato = P().terreno(e.clientX - r.left, e.clientY - r.top); P().desenhar();
    });
    window.addEventListener("keydown", (e) => {
      const aEscrever = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "");
      if (!modo) {
        if (aEscrever || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key.toLowerCase() === "d") { e.preventDefault(); comecarDesmembrar(); }
        else if (e.key.toLowerCase() === "u") { e.preventDefault(); comecarUnir(); }
        return;
      }
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); sair(); return; }
      if (aEscrever) return;
      if (e.key === "Backspace" && d?.como === "linha" && d.pts.length) { e.preventDefault(); e.stopImmediatePropagation(); d.pts.pop(); recalcular(); }
      else if (e.key === "Backspace" && d?.como === "lotes" && (d.tras || d.dirV || d.fr.length)) {
        e.preventDefault(); e.stopImmediatePropagation();
        if (d.tras) d.tras = null; else if (d.dirV) d.dirV = null; else d.fr.pop();
        recalcular();
      }
      else if (e.key === "Enter" && d?.res?.ok) { e.preventDefault(); e.stopImmediatePropagation(); confirmar(); }
    }, true);
    window.SIGEF_DIVISAO = { desenhar, desmembrar: comecarDesmembrar, unir: comecarUnir, sair };
    divisaDoGabinete();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar); else iniciar();
})();
