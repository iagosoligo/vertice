// diretriz_edicao.js — Obra → Estrada → "Editar no mapa": edição da diretriz em planta, à mão.
//   ● PI: arrastar (com os snaps do CAD); Delete com o rato em cima tira-o (não as pontas).
//   + a meio de cada alinhamento do polígono: arrastar acrescenta um PI nesse sítio.
//   ◆ a meio da curva: arrastar para dentro/fora muda o raio (as tangentes ficam); levá-lo até ao PI tira a curva.
//     Num PI sem raio, o ◆ fica junto ao PI, do lado de dentro: arrastá-lo cria a curva.
//   ■ TS/ST (ou TC/CT): arrastar ao longo da tangente muda o A da clotoide. Curva simétrica (A saída vazio): mudam as duas;
//     com Shift, ou com A saída já escrito, muda só a desse lado.
//   Arredonda o R e o A ao metro; com Ctrl, sem arredondar. Esc cancela o arrasto.
// Durante o arrasto só se mostra a nova diretriz (por cima); ao largar grava-se e recalcula-se tudo. A rasante, os troços e
// variações da secção tipo e os ajustes acompanham a planta (topo_estradas.js → ESTRADA_GEO.remapearPK).
(function () {
  "use strict";
  // mensagens no idioma da interface (no node, sem tradução)
  const IDIOMA = (typeof window !== "undefined" && window.IDIOMA) ||
    { locale: "pt-PT", t: (f, v) => (v ? f.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : f) };
  const G = window.ESTRADA_GEO;
  const FERR = "est:editar";
  const fmt = (v, c = 2) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
  window.MENSAGENS_ANALISE = { ...(window.MENSAGENS_ANALISE || {}),
    [FERR]: IDIOMA.t("Editar a diretriz: arraste os PIs (com snap), o ◆ de uma curva (raio) ou os ■ das clotoides (A); o + a meio de um alinhamento acrescenta um PI; Delete tira o PI por baixo do rato. Ctrl: sem arredondar; Shift numa clotoide: só desse lado.") };

  const est = () => window.ESTRADAS?.atual?.();
  const ativo = () => S.ferr === FERR && !!est();
  const ecra = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const unit = (v) => { const l = Math.hypot(v[0], v[1]); return l > 1e-12 ? [v[0] / l, v[1] / l] : null; };
  let arr = null, sobre = null, previa = null, cacheGeo = { chave: "", geo: null };

  function geoDe(e) {
    const chave = JSON.stringify([e.id, e.pis, e.pk0]);
    if (cacheGeo.chave !== chave) cacheGeo = { chave, geo: G.diretriz(e.pis, e.pk0) };
    return cacheGeo.geo;
  }
  // direção, a partir do PI i, para o lado de dentro da viragem
  function dentro(P, i) {
    const a = unit([P[i].x - P[i - 1].x, P[i].y - P[i - 1].y]), b = unit([P[i + 1].x - P[i].x, P[i + 1].y - P[i].y]);
    return a && b ? unit([b[0] - a[0], b[1] - a[1]]) : null;
  }

  /* ---------------------------------------------------------------- pegas */
  function pegas(e, geo) {
    const P = e.pis, out = [];
    // troço livre: os PIs da rua estão presos à polilinha (bloqueados); os de ligação deslizam na prolongação da rua
    P.forEach((p, i) => out.push({ tipo: "pi", i, x: p.x, y: p.y, ...(p.livre ? { bloq: true } : {}), ...(p.liga ? { liga: true } : {}) }));
    const dentroTroco = (i) => (P[i].liga?.ponta === "ini" || P[i].livre) && (P[i + 1].livre || P[i + 1].liga?.ponta === "fim");
    for (let i = 0; i + 1 < P.length; i++) if (!dentroTroco(i)) out.push({ tipo: "novo", i: i + 1, x: (P[i].x + P[i + 1].x) / 2, y: (P[i].y + P[i + 1].y) / 2 });
    if (geo.erro) return out;
    for (let i = 1; i + 1 < P.length; i++) {
      if (P[i].livre) continue;   // o raio vem da rua
      const c = geo.curvas.find((q) => q.pi === i), b = dentro(P, i);
      if (!b) continue;
      if (c) {
        const arco = geo.els.find((x) => x.tipo === "arco" && x.d0 >= c.d0 - 1e-6 && x.d1 <= c.d1 + 1e-6);
        if (arco) { const m = G.avaliarElemento(arco, arco.L / 2).xy; out.push({ tipo: "raio", i, x: m[0], y: m[1] }); }
        for (const n of geo.notaveis.filter((q) => q.pi === i)) {
          if (n.nome === "TS" || n.nome === "TC") out.push({ tipo: "clot", lado: "entrada", i, x: n.x, y: n.y });
          if (n.nome === "ST" || n.nome === "CT") out.push({ tipo: "clot", lado: "saida", i, x: n.x, y: n.y });
        }
      } else out.push({ tipo: "raio", i, semCurva: true, x: P[i].x + (b[0] * 18) / S.cam.esc, y: P[i].y + (b[1] * 18) / S.cam.esc });
    }
    return out;
  }
  const PRIOR = { pi: 4, clot: 3, raio: 2, novo: 1 };
  function pegaEm(sx, sy) {
    const e = est(); if (!e) return null;
    let melhor = null;
    for (const g of pegas(e, geoDe(e))) {
      const [x, y] = paraEcra(g.x, g.y), d = Math.hypot(x - sx, y - sy);
      if (d > 9) continue;
      // a mais próxima do rato; a prioridade só desempata pegas quase no mesmo sítio (ex.: TS em cima de um PI)
      if (!melhor || d < melhor.d - 2 || (Math.abs(d - melhor.d) <= 2 && PRIOR[g.tipo] > PRIOR[melhor.g.tipo])) melhor = { g, d };
    }
    return melhor?.g || null;
  }

  /* ---------------------------------------------------------------- resolver R e A a partir do rato */
  // a curva do PI i sozinha (o PI anterior e o seguinte como pontas): rápido e independente das outras curvas
  // A2 null: igual à de entrada (simétrica); 0: sem clotoide de saída
  const temA2 = (v) => v !== undefined && v !== null && v !== "";
  function curvaSo(P, i, R, A, A2) {
    const q = (p) => ({ x: p.x, y: p.y, R: 0, A: 0 });
    const g = G.diretriz([q(P[i - 1]), { x: P[i].x, y: P[i].y, R, A, ...(temA2(A2) ? { A2 } : {}) }, q(P[i + 1])]);
    return g.erro ? null : g.curvas[0] || null;
  }
  function bissecao(f, lo, hi, alvo, n = 60) {   // f crescente; devolve x com f(x) ≈ alvo, dentro de [lo, hi]
    if (f(lo) >= alvo) return lo; if (f(hi) <= alvo) return hi;
    for (let k = 0; k < n; k++) { const m = (lo + hi) / 2; if (f(m) < alvo) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  function resolverRaio(P, i, mx, my, fino) {
    const p = P[i], b = dentro(P, i); if (!b) return null;
    const alvo = (mx - p.x) * b[0] + (my - p.y) * b[1];          // afastamento do PI para dentro (= E, a externa)
    if (alvo < 4 / S.cam.esc) return { R: 0 };                     // levado até ao PI: sem curva
    const A = +p.A || 0, A2 = temA2(p.A2) ? +p.A2 : null;
    const E = (R) => { const c = curvaSo(P, i, R, A, A2); return c ? Math.hypot(p.x - c.centro[0], p.y - c.centro[1]) - c.R : 0; };
    // procura em escala logarítmica (raios de 1 m a 100 km)
    const t = bissecao((u) => E(Math.exp(u)), Math.log(1), Math.log(1e5), alvo);
    let R = Math.exp(t); R = fino ? Math.round(R * 100) / 100 : Math.max(1, Math.round(R));
    return { R };
  }
  function resolverA(P, i, lado, mx, my, soEsteLado, fino) {
    const p = P[i], R = +p.R || 0; if (!(R > 0)) return null;
    const uIn = unit([p.x - P[i - 1].x, p.y - P[i - 1].y]), uOut = unit([P[i + 1].x - p.x, P[i + 1].y - p.y]);
    const alvo = lado === "entrada" ? (p.x - mx) * uIn[0] + (p.y - my) * uIn[1] : (mx - p.x) * uOut[0] + (my - p.y) * uOut[1];
    const c0 = curvaSo(P, i, R, 0, null); if (!c0) return null;
    const delta = Math.abs(c0.delta) * Math.PI / 180;
    const A0 = +p.A || 0, A20 = temA2(p.A2) ? +p.A2 : null;
    const sim = A20 === null && !soEsteLado;
    let varia, T, hi;
    if (sim) {   // as duas clotoides iguais
      varia = "A"; hi = 0.995 * R * Math.sqrt(delta);
      T = (A) => { const c = curvaSo(P, i, R, A, null); return c ? (lado === "entrada" ? c.T : c.T2) : 0; };
    } else if (lado === "entrada") {
      const Ao = A20 ?? A0; varia = "A"; hi = 0.995 * R * Math.sqrt(Math.max(0, 2 * (delta - (Ao * Ao) / (2 * R * R))));
      T = (A) => { const c = curvaSo(P, i, R, A, Ao); return c ? c.T : 0; };
    } else {
      const Ao = A0; varia = "A2"; hi = 0.995 * R * Math.sqrt(Math.max(0, 2 * (delta - (Ao * Ao) / (2 * R * R))));
      T = (A2) => { const c = curvaSo(P, i, R, Ao, A2); return c ? c.T2 : 0; };
    }
    let A = hi > 0 ? bissecao(T, 0, hi, alvo) : 0;
    A = fino ? Math.round(A * 100) / 100 : Math.round(A);
    if (A > hi) A = Math.floor(hi * 100) / 100;
    return { varia, A, sim, Ao: varia === "A" ? (sim ? null : (A20 ?? A0)) : A0 };
  }

  /* ---------------------------------------------------------------- arrastar */
  function aplicar(sx, sy, ev) {
    const e = est(), P = structuredClone(arr.pis0), g = arr.g, fino = ev.ctrlKey || ev.metaKey;
    let [mx, my] = paraMundo(sx, sy), info = "";
    arr.snap = null;
    if (g.tipo === "pi" && P[g.i].liga) {   // PI de ligação: só ao longo da prolongação da rua
      const L = window.TROCO_LIVRE?.linhaLigacao?.({ ...e, pis: P }, g.i); if (!L) return;
      const sn = window.CAD?.snap?.(sx, sy); if (sn?.snap) { mx = sn.x; my = sn.y; arr.snap = sn; }
      let sv = (mx - L.o[0]) * L.u[0] + (my - L.o[1]) * L.u[1]; sv = window.TROCO_LIVRE.limitarS(L, fino ? Math.round(sv * 100) / 100 : Math.round(sv * 10) / 10);
      P[g.i].liga = { ...P[g.i].liga, s: sv }; P[g.i].x = L.o[0] + L.u[0] * sv; P[g.i].y = L.o[1] + L.u[1] * sv;
      arr.guia = L;
      const dl = fmt(Math.abs(sv), fino ? 2 : 1), ini = P[g.i].liga.ponta === "ini";
      info = sv >= 0 ? (ini ? IDIOMA.t("PI{i} (ligação ao troço livre): {d} m antes do início da rua", { i: g.i, d: dl }) : IDIOMA.t("PI{i} (ligação ao troço livre): {d} m antes do fim da rua", { i: g.i, d: dl }))
        : (ini ? IDIOMA.t("PI{i} (ligação ao troço livre): {d} m para dentro do início da rua", { i: g.i, d: dl }) : IDIOMA.t("PI{i} (ligação ao troço livre): {d} m para dentro do fim da rua", { i: g.i, d: dl }));
    } else if (g.tipo === "pi") {
      const sn = window.CAD?.snap?.(sx, sy);
      if (sn?.snap) { mx = sn.x; my = sn.y; arr.snap = sn; }
      P[g.i].x = mx; P[g.i].y = my;
      info = `PI${g.i}: E ${fmt(mx + S.ox, 3)}  N ${fmt(my + S.oy, 3)}${arr.snap ? ` (${arr.snap.snap})` : ""}`;
    } else if (g.tipo === "raio") {
      const r = resolverRaio(P, g.i, mx, my, fino); if (!r) return;
      P[g.i].R = r.R;
      if (!r.R) { P[g.i].A = 0; delete P[g.i].A2; }
      info = r.R ? `PI${g.i}: R = ${fmt(r.R, fino ? 2 : 0)} m` : IDIOMA.t("PI{i}: sem curva (largue para tirar o raio)", { i: g.i });
    } else if (g.tipo === "clot") {
      const r = resolverA(P, g.i, g.lado, mx, my, ev.shiftKey, fino); if (!r) return;
      if (r.sim) { P[g.i].A = r.A; delete P[g.i].A2; }
      else if (r.varia === "A") { P[g.i].A = r.A; P[g.i].A2 = r.Ao; }   // A2 = 0: sem clotoide de saída
      else { P[g.i].A2 = r.A; P[g.i].A = r.Ao; }
      const A = +P[g.i].A || 0, A2 = P[g.i].A2;
      info = temA2(A2) ? IDIOMA.t("PI{i}: A entrada {A} · A saída {A2}", { i: g.i, A: fmt(A, fino ? 2 : 0), A2: fmt(+A2, fino ? 2 : 0) }) : IDIOMA.t("PI{i}: A entrada {A} · A saída = entrada", { i: g.i, A: fmt(A, fino ? 2 : 0) });
    }
    const geo = G.diretriz(P, e.pk0);
    if (!geo.erro) {
      const c = geo.curvas.find((q) => q.pi === g.i);
      if (c && g.tipo !== "pi") info += ` · T ${fmt(c.T, 2)}${Math.abs(c.T2 - c.T) > 1e-3 ? `/${fmt(c.T2, 2)}` : ""} m · Δ ${fmt(Math.abs(c.delta), 2)}°`;
      info += IDIOMA.t(" · eixo {comprimento} m", { comprimento: fmt(geo.comprimento) });
      if (geo.avisos.length) info += ` · ⚠ ${geo.avisos[0]}`;
    }
    previa = { pis: P, geo }; arr.moveu = true;
    mensagem(info, geo.erro || geo.avisos.length ? true : "");
    desenharLeve();
  }
  cv.addEventListener("mousedown", (e) => {
    if (!ativo() || e.button !== 0) return;
    const [sx, sy] = ecra(e), g = pegaEm(sx, sy); if (!g) return;   // fora das pegas: o mapa move-se como sempre
    e.stopImmediatePropagation(); e.preventDefault();
    if (g.bloq) { mensagem(IDIOMA.t("PI{i} vem da rua existente (troço livre): para o mudar, edite a polilinha no CAD, ou desligue o troço no painel da estrada.", { i: g.i }), true); return; }
    const pis0 = structuredClone(est().pis);
    let pega = g;
    if (g.tipo === "novo") {   // PI novo a meio do alinhamento, já em arrasto
      pis0.splice(g.i, 0, { id: window.ESTRADAS.novoIdPI?.(), x: g.x, y: g.y, R: 0, A: 0 });
      pega = { tipo: "pi", i: g.i, novo: true };
    }
    arr = { g: pega, pis0, moveu: false, x0: sx, y0: sy };
  }, true);
  window.addEventListener("mousemove", (e) => {
    if (arr) {
      e.stopImmediatePropagation();
      const [sx, sy] = ecra(e);
      if (!arr.moveu && Math.hypot(sx - arr.x0, sy - arr.y0) < 3) return;
      aplicar(sx, sy, e); return;
    }
    if (!ativo()) { if (sobre) { sobre = null; cv.style.cursor = ""; } return; }
    const [sx, sy] = ecra(e), g = pegaEm(sx, sy);
    const k = g ? `${g.tipo}${g.i}${g.lado || ""}` : "", kAnt = sobre ? `${sobre.tipo}${sobre.i}${sobre.lado || ""}` : "";
    if (k !== kAnt) { sobre = g; cv.style.cursor = g ? (g.bloq ? "not-allowed" : g.tipo === "pi" || g.tipo === "novo" ? "move" : "pointer") : "crosshair"; desenharLeve(); }
  }, true);
  window.addEventListener("mouseup", (e) => {
    if (!arr) return;
    e.stopImmediatePropagation();
    const a = arr; arr = null;
    if (!a.moveu || !previa) { previa = null; desenharLeve(); return; }
    const e0 = est(), P = previa.pis; previa = null;
    if (!e0) return;
    if (P.length !== e0.pis.length || JSON.stringify(P) !== JSON.stringify(e0.pis)) {
      e0.pis = P; window.ESTRADAS.recalcular();
      const r = window.ESTRADAS.ultimoRemap?.();
      const g = a.g, oQue = g.tipo === "pi" ? (g.novo ? IDIOMA.t("PI{i} acrescentado", { i: g.i }) : IDIOMA.t("PI{i} movido", { i: g.i })) : g.tipo === "raio" ? (P[g.i].R ? `PI${g.i}: R ${fmt(P[g.i].R, 2)} m` : IDIOMA.t("PI{i}: curva tirada", { i: g.i }))
        : IDIOMA.t("PI{i}: clotoides {A}", { i: g.i, A: fmt(+P[g.i].A || 0, 2) + (temA2(P[g.i].A2) ? " / " + fmt(+P[g.i].A2, 2) : "") });
      let txt = oQue + ".";
      if (r?.zona) {
        const pk = (d) => window.ANALISE?.pk ? window.ANALISE.pk(d + (+e0.pk0 || 0)) : fmt(d + (+e0.pk0 || 0));
        txt += IDIOMA.t(" Planta alterada do PK {zona} ao {zona2}.", { zona: pk(r.zona[0]), zona2: pk(r.zona[1]) });
        if (r.nZona) txt += " " + (r.nZona === 1 ? IDIOMA.t("1 ponto guardado (PIV, troço da secção ou ajuste) ficou nessa zona: confirme-o.") : IDIOMA.t("{n} pontos guardados (PIV, troços da secção ou ajustes) ficaram nessa zona: confirme-os.", { n: r.nZona }));
        else if (r.n) txt += IDIOMA.t(" O que estava a jusante (rasante, secção, ajustes) acompanhou a planta.");
      }
      mensagem(txt + IDIOMA.t(" Ctrl+Z desfaz."), r?.nZona ? true : "");
    }
    desenharLeve();
  }, true);
  // teclas: Esc cancela o arrasto; Delete tira o PI por baixo do rato
  const teclaAnt = window.teclaAnalise;
  window.teclaAnalise = (f, e) => {
    if (f === FERR) {
      const k = e.key;
      if (k === "Escape" && arr) { arr = null; previa = null; mensagem(IDIOMA.t("Arrasto cancelado.")); desenharLeve(); return true; }
      if ((k === "Delete" || k === "Backspace") && sobre?.tipo === "pi") {
        const e0 = est(); if (!e0) return true;
        if (e0.pis[sobre.i]?.livre || e0.pis[sobre.i]?.liga) { mensagem(IDIOMA.t("Os PIs do troço livre e os de ligação não se tiram um a um: desligue o troço no painel da estrada."), true); return true; }
        if (sobre.i === 0 || sobre.i === e0.pis.length - 1) { mensagem(IDIOMA.t("O início e o fim não se tiram (arraste-os)."), true); return true; }
        if (e0.pis.length <= 2) return true;
        const i = sobre.i; sobre = null; e0.pis.splice(i, 1); window.ESTRADAS.recalcular();
        mensagem(IDIOMA.t("PI{i} tirado. Ctrl+Z desfaz.", { i })); return true;
      }
    }
    return teclaAnt ? teclaAnt(f, e) : false;
  };

  /* ---------------------------------------------------------------- desenho (por cima, sem refazer a obra) */
  const sobreAnt = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = (...a) => {
    if (sobreAnt) sobreAnt(...a);
    if (!ativo()) return;
    const e = est(), geo = previa?.geo || geoDe(e), P = previa?.pis || e.pis;
    ctx.save();
    if (previa && !previa.geo.erro) {   // a diretriz nova, por cima da que está gravada
      const pts = G.densificar(previa.geo, Math.max(0.5, 3 / S.cam.esc));
      ctx.beginPath(); pts.forEach((p, k) => { const [x, y] = paraEcra(p[0], p[1]); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.strokeStyle = "rgba(18,22,26,.85)"; ctx.lineWidth = 5; ctx.stroke(); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.setLineDash([6, 5]); ctx.beginPath(); P.forEach((p, k) => { const [x, y] = paraEcra(p.x, p.y); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.strokeStyle = "rgba(242,194,0,.6)"; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
    }
    const foco = arr ? arr.g : sobre;
    const gs = pegas({ ...e, pis: P }, geo), ehSobre = (g) => !!foco && foco.tipo === g.tipo && foco.i === g.i && (foco.lado || "") === (g.lado || "");
    for (const g of gs) {
      if (arr && g.tipo === "novo") continue;   // durante o arrasto, só as pegas que interessam
      const [x, y] = paraEcra(g.x, g.y), real = ehSobre(g);
      ctx.lineWidth = real ? 2.5 : 1.5; ctx.strokeStyle = real ? "#f2c200" : "#e6e8ea"; ctx.fillStyle = "#12161a";
      ctx.beginPath();
      if (g.tipo === "pi" && g.bloq) { ctx.fillStyle = "rgba(255,170,80,.85)"; ctx.strokeStyle = "rgba(18,22,26,.9)"; ctx.lineWidth = 1.5; ctx.arc(x, y, 4.5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); }
      else if (g.tipo === "pi" && g.liga) { ctx.arc(x, y, real ? 7 : 6, 0, 2 * Math.PI); ctx.fill(); ctx.strokeStyle = real ? "#f2c200" : "rgba(255,170,80,1)"; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x - 3, y); ctx.lineTo(x + 3, y); ctx.stroke(); }
      else if (g.tipo === "pi") { ctx.arc(x, y, real ? 7 : 6, 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); }
      else if (g.tipo === "novo") { ctx.strokeStyle = real ? "#f2c200" : "rgba(230,232,234,.7)"; ctx.moveTo(x - 4, y); ctx.lineTo(x + 4, y); ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4); ctx.stroke(); }
      else if (g.tipo === "raio") { const r = real ? 7 : 6; ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); ctx.fill(); if (g.semCurva) ctx.setLineDash([2, 2]); ctx.stroke(); ctx.setLineDash([]); }
      else { const r = real ? 5.5 : 4.5; ctx.rect(x - r, y - r, 2 * r, 2 * r); ctx.fill(); ctx.stroke(); }
    }
    // linha-guia: a tangente onde a clotoide desliza, ou a bissetriz onde o ◆ desliza
    const g = arr?.g || sobre;
    if (g && (g.tipo === "clot" || g.tipo === "raio") && P[g.i - 1] && P[g.i + 1]) {
      const p = P[g.i], [px, py] = paraEcra(p.x, p.y);
      ctx.setLineDash([3, 4]); ctx.strokeStyle = "rgba(242,194,0,.55)"; ctx.lineWidth = 1; ctx.beginPath();
      if (g.tipo === "raio") { const b = dentro(P, g.i); if (b) { ctx.moveTo(px, py); ctx.lineTo(px + b[0] * 400, py - b[1] * 400); } }
      else { const q = g.lado === "entrada" ? P[g.i - 1] : P[g.i + 1], [qx, qy] = paraEcra(q.x, q.y); ctx.moveTo(px, py); ctx.lineTo(qx, qy); }
      ctx.stroke(); ctx.setLineDash([]);
    }
    // PI de ligação (a arrastar ou debaixo do rato): a prolongação da rua onde desliza
    const gl = arr?.g || sobre;
    if (gl?.tipo === "pi" && P[gl.i]?.liga) {
      const L = window.TROCO_LIVRE?.linhaLigacao?.({ ...e, pis: P }, gl.i);
      if (L) { const [ax, ay] = paraEcra(L.o[0] - L.u[0] * L.max, L.o[1] - L.u[1] * L.max), [bx, by] = paraEcra(L.o[0] + L.u[0] * 400, L.o[1] + L.u[1] * 400);
        ctx.setLineDash([6, 4]); ctx.strokeStyle = "rgba(255,170,80,.8)"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); ctx.setLineDash([]); }
    }
    if (arr?.snap) window.CAD?.marcarSnap?.(arr.snap);
    ctx.restore();
  };

  // a ferramenta: marca o botão do painel da estrada e limpa o estado ao sair
  const ferrAnt = window.ferramenta;
  window.ferramenta = function (f) {
    const r = ferrAnt.apply(this, arguments);
    if (f !== FERR) { arr = null; previa = null; sobre = null; }
    const b = document.getElementById("pe-editar-mapa"); if (b) b.setAttribute("aria-pressed", f === FERR);
    if (f === FERR && !est()) mensagem(IDIOMA.t("Abra uma estrada (Obra → Estradas) para editar a diretriz no mapa."), true);
    return r;
  };
  window.DIRETRIZ_EDICAO = { ativo, pegas: () => (est() ? pegas(est(), geoDe(est())) : []), resolverRaio, resolverA };
})();
