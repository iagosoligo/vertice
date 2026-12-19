// troco_livre.js — Obra → Estrada → "⛓ Troço livre…": encaixar a estrada numa rua existente.
// Clica-se numa polilinha do CAD (desenhada ou importada de DXF). A polilinha passa a PIs da diretriz (troco_livre_geo.js:
// retas e arcos reconhecidos; cada arco é um PI com o seu raio, cada canto sem arco um PI sem raio) e entram dois PIs de
// ligação, um em cada ponta, que deslizam na prolongação da primeira e da última tangente da rua: aí ficam as curvas e
// clotoides que ligam a rua ao resto da estrada (R e A livres). A estrada continua a ser uma lista de PIs, por isso a
// secção tipo, a rasante, a sobreelevação, as ligações, o DXF e a implantação funcionam como sempre.
//
// Dados: estrada.livres = [{ id, linha (id da polilinha no CAD), inv, tol, rCantos, assin }];
//   PIs da rua: { ..., livre: id do troço }; PIs de ligação: { ..., liga: { troco, ponta: "ini" | "fim", s } }
//   (s: distância desde a ponta da rua, ao longo da prolongação; negativa = para dentro da rua).
// A ligação à polilinha é viva: quando ela muda no CAD, os PIs da rua e os de ligação refazem-se (e o que está guardado por
// PK acompanha, como em qualquer mudança de planta). Se a polilinha for apagada, o troço fica como estava.
(function () {
  "use strict";
  const G = window.ESTRADA_GEO, TG = window.TROCO_LIVRE_GEO;
  const FERR = "est:livre";
  const fmt = (v, c = 2) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
  const num = (t) => parseFloat(String(t).replace(",", "."));
  window.MENSAGENS_ANALISE = { ...(window.MENSAGENS_ANALISE || {}),
    [FERR]: IDIOMA.t("Troço livre: clique numa polilinha do CAD (o eixo ou um bordo da rua existente). A estrada passa a segui-la e liga-se ao resto com curvas e clotoides.") };
  const novoId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const linhaCAD = (id) => window.CAD?.linhas?.().find((l) => l.id === id) || null;
  const est = () => window.ESTRADAS?.atual?.();

  /* ---------------------------------------------------------------- geometria da rua (com cache) */
  const cache = new Map();   // id do troço -> { chave, r }
  function rua(tr) {
    const l = linhaCAD(tr.linha); if (!l || l.pts.length < 2) return null;
    const chave = `${TG.assinatura(l.pts, tr.inv)}|${tr.tol}|${tr.rCantos}`, c = cache.get(tr.id);
    if (c && c.chave === chave) return c.r;
    let pts = l.pts.map((q) => [q[0], q[1]]); if (tr.inv) pts.reverse();
    const r = TG.poligonoDaRua(pts, { tol: +tr.tol || 0.02, rCantos: +tr.rCantos || 0 });
    if (!r.erro) { const g = G.diretriz(r.V); let m = 0; const passo = Math.max(1, Math.floor(r.pts.length / 400));
      for (let k = 0; k < r.pts.length; k += passo) m = Math.max(m, G.projetarNaDiretriz(g, r.pts[k][0], r.pts[k][1])?.dist || 0); r.desvio = m; }
    cache.set(tr.id, { chave, r }); return r;
  }
  // a reta onde desliza o PI de ligação i: J = o + u·s
  function linhaLigacao(e, i) {
    const p = e.pis[i]; if (!p?.liga) return null;
    const tr = (e.livres || []).find((t) => t.id === p.liga.troco), r = tr && rua(tr); if (!r || r.erro) return null;
    return TG.linhaDaPonta(r.V, p.liga.ponta);
  }
  const limitarS = (L, s) => Math.max(-(L.max - 0.5), s);

  /* ---------------------------------------------------------------- refazer os PIs do troço a partir da polilinha */
  function aplicarTroco(e, tr) {
    const r = rua(tr); if (!r) return { erro: IDIOMA.t("A polilinha deste troço já não existe no CAD.") }; if (r.erro) return r;
    const P = e.pis, i1 = P.findIndex((p) => p.liga?.troco === tr.id && p.liga.ponta === "ini"), i2 = P.findIndex((p) => p.liga?.troco === tr.id && p.liga.ponta === "fim");
    if (i1 < 0 || i2 <= i1) return { erro: IDIOMA.t("Faltam os PIs de ligação deste troço.") };
    const velhos = P.slice(i1 + 1, i2);
    const run = r.V.slice(1, -1).map((v, k) => ({ id: velhos[k]?.id || window.ESTRADAS.novoIdPI(), x: v.x, y: v.y, R: v.R, A: 0, livre: tr.id }));
    for (const [J, ponta] of [[P[i1], "ini"], [P[i2], "fim"]]) {
      const L = TG.linhaDaPonta(r.V, ponta), s = limitarS(L, +J.liga.s || 0);
      J.liga.s = s; J.x = L.o[0] + L.u[0] * s; J.y = L.o[1] + L.u[1] * s;
    }
    e.pis = [...P.slice(0, i1 + 1), ...run, ...P.slice(i2)];
    tr.assin = TG.assinatura(linhaCAD(tr.linha).pts, tr.inv);
    return r;
  }
  // ao vivo: a polilinha mudou no CAD
  function aoMudarCAD() {
    const aberta = est();
    for (const e of [...(aberta ? [aberta] : []), ...(window.ESTRADAS?.lista?.() || []).filter((x) => x.id !== aberta?.id)]) {
      for (const tr of e.livres || []) {
        const l = linhaCAD(tr.linha); if (!l || TG.assinatura(l.pts, tr.inv) === tr.assin) continue;
        window.ESTRADAS.mudarPlanta(e.id, (x) => { const t = (x.livres || []).find((q) => q.id === tr.id); if (t) aplicarTroco(x, t); });
        mensagem(IDIOMA.t("“{nome}”: o troço livre acompanhou a polilinha.", { nome: e.nome }));
      }
    }
  }
  const ligarCAD = () => { if (window.CAD?.aoMudar) window.CAD.aoMudar(aoMudarCAD); else setTimeout(ligarCAD, 300); };
  ligarCAD();

  /* ---------------------------------------------------------------- inserir uma rua na estrada aberta */
  function posicaoPI(geo, e, i) {   // [d0, d1] do PI no eixo (a curva dele, ou o ponto)
    if (i === 0) return [0, 0]; if (i === e.pis.length - 1) return [geo.comprimento, geo.comprimento];
    const c = geo.curvas.find((q) => q.pi === i); if (c) return [c.d0, c.d1];
    const d = G.projetarNaDiretriz(geo, e.pis[i].x, e.pis[i].y)?.d ?? 0; return [d, d];
  }
  function inserir(e, linha) {
    const geo = G.diretriz(e.pis, e.pk0); if (geo.erro) return { erro: geo.erro };
    const raw = linha.pts.map((q) => [q[0], q[1]]);
    const pa = G.projetarNaDiretriz(geo, ...raw[0]), pb = G.projetarNaDiretriz(geo, ...raw[raw.length - 1]);
    const inv = pa.d > pb.d, dS = Math.min(pa.d, pb.d), dE = Math.max(pa.d, pb.d);
    const tr = { id: novoId("tl"), linha: linha.id, inv, tol: 0.02, rCantos: 0 };
    const r = rua(tr); if (!r || r.erro) return r || { erro: IDIOMA.t("Não consegui ler a polilinha.") };
    const n = e.pis.length;
    let a = 0; while (a < n - 1 && posicaoPI(geo, e, a)[1] < dS - 0.5) a++;            // a..: PIs que saem
    let b = n - 1; while (b > a && posicaoPI(geo, e, b)[0] > dE + 0.5) b--;             // ..b: PIs que saem
    const antes = e.pis.slice(0, a), depois = e.pis.slice(b + 1), saem = e.pis.slice(a, b + 1).filter((p, k) => a + k > 0 && a + k < n - 1 && +p.R > 0);
    if (e.pis.slice(a, b + 1).some((p) => p.livre || p.liga)) return { erro: IDIOMA.t("Essa rua sobrepõe-se a outro troço livre desta estrada. Desligue-o primeiro.") };
    const Li = TG.linhaDaPonta(r.V, "ini"), Lf = TG.linhaDaPonta(r.V, "fim");
    // posição inicial das ligações: onde o alinhamento antigo cruza a prolongação da rua (senão, 20 m)
    const cruza = (P0, P1, L) => {
      if (!P0 || !P1) return null;
      const d = [P1.x - P0.x, P1.y - P0.y], den = d[0] * L.u[1] - d[1] * L.u[0]; if (Math.abs(den) < 1e-9) return null;
      const w = [L.o[0] - P0.x, L.o[1] - P0.y], t = (w[0] * L.u[1] - w[1] * L.u[0]) / den, s = (w[0] * d[1] - w[1] * d[0]) / den;
      return t > 0 && s > 0.5 && s < 500 ? s : null;
    };
    // sem cruzamento: a meio caminho do PI que fica do outro lado (medido ao longo da prolongação), entre 5 e 50 m
    const meio = (P, L) => { const t = (P.x - L.o[0]) * L.u[0] + (P.y - L.o[1]) * L.u[1]; return Math.max(5, Math.min(50, t / 2)); };
    const s1 = antes.length ? cruza(antes[antes.length - 1], e.pis[a], Li) ?? meio(antes[antes.length - 1], Li) : 0;
    const s2 = depois.length ? cruza(depois[0], e.pis[b], Lf) ?? meio(depois[0], Lf) : 0;
    const herda = (q) => (q ? { R: +q.R || 0, A: +q.A || 0, ...(q.A2 !== undefined ? { A2: q.A2 } : {}) } : { R: 0, A: 0 });
    const J1 = { id: window.ESTRADAS.novoIdPI(), x: 0, y: 0, ...(antes.length ? herda(saem[0]) : { R: 0, A: 0 }), liga: { troco: tr.id, ponta: "ini", s: s1 } };
    const J2 = { id: window.ESTRADAS.novoIdPI(), x: 0, y: 0, ...(depois.length ? herda(saem.length > 1 ? saem[saem.length - 1] : null) : { R: 0, A: 0 }), liga: { troco: tr.id, ponta: "fim", s: s2 } };
    e.pis = [...antes, J1, J2, ...depois];
    (e.livres ||= []).push(tr);
    aplicarTroco(e, tr);
    // ligações sem curva herdada: o maior raio que cabe (até 50 m), para não nascerem com um ângulo vivo
    for (const J of [J1, J2]) {
      const i = e.pis.indexOf(J); if (i <= 0 || i >= e.pis.length - 1 || J.R > 0) continue;
      const A = e.pis[i - 1], B = e.pis[i + 1], u = [J.x - A.x, J.y - A.y], v = [B.x - J.x, B.y - J.y];
      const D = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])), t = Math.tan(D / 2); if (t < 1e-3) continue;
      const ponta = J.liga.ponta === "ini" ? Math.max(0, J.liga.s) : Math.max(0, J.liga.s);   // não entrar na rua
      const livre = Math.min(0.45 * Math.hypot(...(J.liga.ponta === "ini" ? u : v)), ponta > 0.5 ? ponta : Infinity, 0.9 * Math.hypot(...(J.liga.ponta === "ini" ? v : u)));
      J.R = Math.max(0, Math.floor(Math.min(50, livre / t)));
    }
    return { r, tr, J1, J2, tirados: b - a + 1 };
  }

  /* ---------------------------------------------------------------- escolher a polilinha no mapa */
  function linhaEm(sx, sy) {
    let melhor = null;
    for (const l of window.CAD?.linhas?.() || []) {
      for (let i = 1; i < l.pts.length; i++) {
        const [ax, ay] = paraEcra(l.pts[i - 1][0], l.pts[i - 1][1]), [bx, by] = paraEcra(l.pts[i][0], l.pts[i][1]);
        const vx = bx - ax, vy = by - ay, t = Math.max(0, Math.min(1, ((sx - ax) * vx + (sy - ay) * vy) / (vx * vx + vy * vy || 1)));
        const d = Math.hypot(ax + t * vx - sx, ay + t * vy - sy);
        if (d < 8 && (!melhor || d < melhor.d)) melhor = { l, d };
      }
    }
    return melhor?.l || null;
  }
  let realce = null;
  cv.addEventListener("mousemove", (e) => {
    if (S.ferr !== FERR) { if (realce) { realce = null; desenharLeve(); } return; }
    const r = cv.getBoundingClientRect(), l = linhaEm(e.clientX - r.left, e.clientY - r.top);
    if (l !== realce) { realce = l; cv.style.cursor = l ? "pointer" : "crosshair"; desenharLeve(); }
  });
  cv.addEventListener("click", (ev) => {
    if (S.ferr !== FERR) return;
    ev.stopImmediatePropagation(); ev.preventDefault();
    const e = est(); if (!e) { mensagem(IDIOMA.t("Abra primeiro a estrada (Obra → Estradas) onde quer encaixar a rua."), true); return; }
    const r0 = cv.getBoundingClientRect(), l = linhaEm(ev.clientX - r0.left, ev.clientY - r0.top);
    if (!l) { mensagem(IDIOMA.t("Clique em cima de uma polilinha do CAD (a rua existente)."), true); return; }
    if (l.fechada) { mensagem(IDIOMA.t("Essa polilinha é fechada: escolha uma aberta (o eixo ou um bordo da rua)."), true); return; }
    if ((e.livres || []).some((t) => t.linha === l.id)) { mensagem(IDIOMA.t("Essa polilinha já é um troço livre desta estrada."), true); return; }
    const res = inserir(e, l);
    if (res?.erro) { mensagem(res.erro, true); return; }
    realce = null; window.ESTRADAS.recalcular();
    const { r } = res, ras = r.arcos.length;
    const raios = r.arcos.map((x) => fmt(x, 1)).join(", ");
    let txt = (ras === 0 ? IDIOMA.t("Troço livre: 0 arcos") : ras === 1 ? IDIOMA.t("Troço livre: 1 arco (R {raios} m)", { raios }) : IDIOMA.t("Troço livre: {n} arcos (R {raios} m)", { n: ras, raios }))
      + (r.cantos ? ", " + (r.cantos === 1 ? IDIOMA.t("1 canto sem arco") : IDIOMA.t("{n} cantos sem arco", { n: r.cantos })) : "")
      + "; " + IDIOMA.t("o eixo fica a {d} cm da polilinha.", { d: fmt((r.desvio || 0) * 100, 1) });
    txt += IDIOMA.t(" Arraste os PIs de ligação (↔) ao longo da tangente e dê-lhes raio e clotoide (◆ e ■).");
    ferramenta("est:editar");
    mensagem(txt, r.cantos ? true : "");
  }, true);
  // por cima: a polilinha por baixo do rato e, na edição, as prolongações onde deslizam os PIs de ligação
  const sobreAnt = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = (...a) => {
    if (sobreAnt) sobreAnt(...a);
    if (S.ferr === FERR && realce) {
      ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 4; ctx.globalAlpha = 0.8; ctx.beginPath();
      realce.pts.forEach((q, k) => { const [x, y] = paraEcra(q[0], q[1]); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); ctx.restore();
    }
    const e = est();
    if ((S.ferr === "est:editar" || S.ferr === FERR) && e?.livres?.length) {
      ctx.save(); ctx.setLineDash([2, 5]); ctx.lineWidth = 1.2; ctx.strokeStyle = "rgba(255,170,80,.75)";
      for (const tr of e.livres) {
        const l = linhaCAD(tr.linha); if (!l) continue;
        ctx.beginPath(); l.pts.forEach((q, k) => { const [x, y] = paraEcra(q[0], q[1]); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke();
      }
      ctx.restore();
    }
  };

  /* ---------------------------------------------------------------- painel (dentro do painel da estrada) */
  function painel(caixa, e) {
    if (!caixa) return;
    const lista = e?.livres || [];
    if (!lista.length) { caixa.innerHTML = ""; return; }
    caixa.innerHTML = `<h4>${IDIOMA.t("Troços livres")} <small>${IDIOMA.t("ruas existentes na diretriz")}</small></h4>` + lista.map((tr) => {
      const l = linhaCAD(tr.linha), r = l ? rua(tr) : null, geo = G.diretriz(e.pis, e.pk0);
      const i1 = e.pis.findIndex((p) => p.liga?.troco === tr.id && p.liga.ponta === "ini"), i2 = e.pis.findIndex((p) => p.liga?.troco === tr.id && p.liga.ponta === "fim");
      const avisos = [];
      if (!l) avisos.push(IDIOMA.t("A polilinha foi apagada no CAD: o troço ficou como estava (desligue-o para editar os PIs à mão)."));
      if (!geo.erro && l) for (const [i, ponta] of [[i1, "ini"], [i2, "fim"]]) {
        const c = geo.curvas.find((q) => q.pi === i), s = e.pis[i]?.liga?.s ?? 0, T = c ? (ponta === "ini" ? c.T2 : c.T) : 0;
        if (T > s + 0.01) avisos.push(ponta === "ini" ? IDIOMA.t("A curva de ligação do início (PI{i}) entra {d} m na rua existente.", { i, d: fmt(T - s, 2) }) : IDIOMA.t("A curva de ligação do fim (PI{i}) entra {d} m na rua existente.", { i, d: fmt(T - s, 2) }));
      }
      if (r?.cantos) avisos.push(r.cantos === 1 ? IDIOMA.t("1 canto sem arco: dê um raio aos cantos ou desenhe a polilinha com arcos.") : IDIOMA.t("{n} cantos sem arco: dê um raio aos cantos ou desenhe a polilinha com arcos.", { n: r.cantos }));
      const resumo = r && !r.erro ? (r.arcos.length === 0 ? IDIOMA.t("0 arcos") : r.arcos.length === 1 ? IDIOMA.t("1 arco (R {raios})", { raios: r.arcos.map((x) => fmt(x, 1)).join(", ") }) : IDIOMA.t("{n} arcos (R {raios})", { n: r.arcos.length, raios: r.arcos.map((x) => fmt(x, 1)).join(", ") }))
        + " · " + IDIOMA.t("desvio {d} cm", { d: fmt((r.desvio || 0) * 100, 1) }) : "";
      return `<div class="pe-livre" data-tr="${tr.id}" style="border:1px solid var(--linha);border-radius:6px;padding:6px 8px;margin:4px 0">
        <div style="display:flex;gap:6px;align-items:center"><b style="flex:1">⛓ PI${i1 + 1}${i2 - 1 > i1 + 1 ? `–PI${i2 - 1}` : ""}${l ? ` · camada ${escapar(l.camada || "")}` : ""}</b>
          <button data-tl-desligar="${tr.id}" title="${IDIOMA.t("Os PIs ficam onde estão e passam a PIs normais")}">${IDIOMA.t("Desligar")}</button></div>
        <div class="pe-nota" style="margin:2px 0">${resumo}</div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;font-size:12px;color:var(--suave)">
          <label title="${IDIOMA.t("Afastamento máximo aceite entre a polilinha e as retas e arcos reconhecidos")}">${IDIOMA.t("Tolerância (m)")} <input data-tl-tol="${tr.id}" value="${tr.tol ?? 0.02}" style="width:52px"></label>
          <label title="${IDIOMA.t("Raio para os cantos sem arco (vazio: cantos vivos). Fica o maior que cabe, até este valor.")}">${IDIOMA.t("Raio nos cantos (m)")} <input data-tl-rc="${tr.id}" value="${tr.rCantos || ""}" placeholder="—" style="width:52px"></label>
          <label>${IDIOMA.t("Ligação início (m)")} <input data-tl-s="${tr.id}:ini" value="${fmt(e.pis[i1]?.liga?.s ?? 0, 2)}" style="width:62px" title="${IDIOMA.t("Distância do PI de ligação à ponta da rua, ao longo da prolongação (negativa: para dentro da rua)")}"></label>
          <label>${IDIOMA.t("Ligação fim (m)")} <input data-tl-s="${tr.id}:fim" value="${fmt(e.pis[i2]?.liga?.s ?? 0, 2)}" style="width:62px"></label></div>
        ${avisos.length ? `<div class="pe-avisos">${avisos.map((a) => `<div>${escapar(a)}</div>`).join("")}</div>` : ""}</div>`;
    }).join("");
    const mudar = (id, fn) => window.ESTRADAS.mudarPlanta(e.id, (x) => { const t = x.livres?.find((q) => q.id === id); if (t) { fn(t, x); aplicarTroco(x, t); } });
    caixa.querySelectorAll("[data-tl-tol]").forEach((i) => i.onchange = () => { const v = num(i.value); if (v > 0.001 && v < 2) mudar(i.dataset.tlTol, (t) => { t.tol = v; }); });
    caixa.querySelectorAll("[data-tl-rc]").forEach((i) => i.onchange = () => { const v = num(i.value); mudar(i.dataset.tlRc, (t) => { t.rCantos = v > 0 ? v : 0; }); });
    caixa.querySelectorAll("[data-tl-s]").forEach((i) => i.onchange = () => {
      const [id, ponta] = i.dataset.tlS.split(":"), v = num(i.value); if (!isFinite(v)) return;
      mudar(id, (t, x) => { const J = x.pis.find((p) => p.liga?.troco === id && p.liga.ponta === ponta); if (J) J.liga.s = v; });
    });
    caixa.querySelectorAll("[data-tl-desligar]").forEach((b) => b.onclick = () => {
      if (!confirm(IDIOMA.t("Desligar este troço? Os PIs ficam onde estão e passam a PIs normais (deixam de acompanhar a polilinha)."))) return;
      const id = b.dataset.tlDesligar;
      window.ESTRADAS.mudarPlanta(e.id, (x) => { for (const p of x.pis) { if (p.livre === id) delete p.livre; if (p.liga?.troco === id) delete p.liga; } x.livres = (x.livres || []).filter((t) => t.id !== id); });
      mensagem(IDIOMA.t("Troço desligado: os PIs passaram a PIs normais."));
    });
  }

  window.TROCO_LIVRE = { painel, linhaLigacao, limitarS, inserir, aplicarTroco, rua };
})();
