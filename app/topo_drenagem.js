// topo_drenagem.js — Obra → Drenagem: coletores com caixas (troços com inclinações, entregas noutras caixas), sarjetas
// ligadas a caixas, perfil longitudinal, verificação e pontos de implantação. O cálculo está em drenagem_geo.js.
(function () {
  "use strict";
  const DG = window.DRENAGEM_GEO, AN = window.ANALISE;
  const fmt = (v, c = 2) => (isFinite(v) ? Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c }) : "—");
  const num = (t) => (String(t).trim() === "" ? null : parseFloat(String(t).replace(",", ".")));
  const novoId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const COR = "#4fc3f7", COR_SJ = "#81c784", COR_VL = "#ffb74d";
  const corDe = (s) => s.cor || (s.tipo === "valeta" ? COR_VL : COR);
  let tipoDesenho = "coletor";
  // pontos do levantamento que são caixas (o código, na descrição, está na lista das opções)
  function caixasLevantamento() {
    const cods = String(dren.opc.codigosCaixa || "").split(/[,;\s]+/).map((c) => c.trim().toUpperCase()).filter(Boolean);
    return (window.PONTOS?.lista?.() || []).filter((p) => cods.includes(String(p.desc || "").trim().split(/\s+/)[0].toUpperCase()));
  }
  let dren = { opc: { ...DG.OPC }, sistemas: [], sarjetas: [] };
  let atual = null, desenho = null, rato = null, arrasto = null, memo = new Map();

  /* ---------------------------------------------------------------- cotas do projeto */
  let cacheObra = { chave: null, ix: null };
  function ixObra() {
    const L = window.LIGACOES; if (!L?.superficieObra) return null;
    const chave = JSON.stringify([window.ESTRADAS?.lista?.(), window.ROTUNDAS?.lista?.(), L.lista(), S.tri.length]);
    if (cacheObra.chave === chave) return cacheObra.ix;
    let ix = null;
    try {
      const d = L.superficieObra();
      if (d?.triangulos?.length) ix = AN.criarIndice(d.pontos.map((p) => p[1] - S.ox), d.pontos.map((p) => p[2] - S.oy), d.pontos.map((p) => +p[3]), d.triangulos);
    } catch (e) { ix = null; }
    cacheObra = { chave, ix }; return ix;
  }
  function cota(x, y) {   // a da obra (estradas, rotundas, ligações); fora dela, a do terreno
    const io = ixObra(); let z = io ? AN.avaliar(io, x, y) : NaN;
    if (!(z === z)) { const it = AN.terrenoTin?.()?.ix; z = it ? AN.avaliar(it, x, y) : NaN; }
    return z === z ? z : NaN;
  }

  /* ---------------------------------------------------------------- cálculo */
  const sis = (id) => dren.sistemas.find((s) => s.id === id);
  function calc(id, pilha = new Set()) {
    if (memo.has(id)) return memo.get(id);
    const s = sis(id); if (!s || pilha.has(id)) return null;
    pilha.add(id);
    let recetora = null;
    if (s.entrega?.ponto !== undefined) {   // caixa existente do levantamento: a cota é a soleira (ou a tampa menos a profundidade medida)
      const p = (window.PONTOS?.lista?.() || []).find((q) => String(q.num) === String(s.entrega.ponto));
      if (p) recetora = { x: p.e - S.ox, y: p.n - S.oy, soleira: p.z - (+s.entrega.prof || 0), ponto: p.num };
    } else if (s.entrega) {
      const sr = sis(s.entrega.sistema), k = sr ? sr.caixas.findIndex((c) => c.id === s.entrega.caixa) : -1, r = k >= 0 ? calc(sr.id, pilha) : null;
      if (r) recetora = { x: sr.caixas[k].x, y: sr.caixas[k].y, soleira: r.caixas[k].soleira };
    }
    const opc = s.tipo === "valeta" ? { ...dren.opc, prof: dren.opc.profValeta } : dren.opc;
    const r = DG.calcular(s, { cota, opc, recetora });
    r.recetora = recetora; memo.set(id, r); pilha.delete(id); return r;
  }
  function todasCaixas() {   // [{ s, k, c, r }] de todos os sistemas
    const out = []; for (const s of dren.sistemas) { const r = calc(s.id); s.caixas.forEach((c, k) => out.push({ s, k, c, sol: r?.caixas[k]?.soleira })); } return out;
  }
  const caixaPorId = (sid, cid) => { const s = sis(sid), k = s ? s.caixas.findIndex((c) => c.id === cid) : -1; return k >= 0 ? { s, k, c: s.caixas[k], sol: calc(s.id)?.caixas[k]?.soleira } : null; };
  function calcSarjeta(sj) { const cx = sj.liga ? caixaPorId(sj.liga.sistema, sj.liga.caixa) : null; return DG.sarjeta(sj, cx ? { x: cx.c.x, y: cx.c.y, soleira: cx.sol } : null, { cota, opc: dren.opc }); }
  function recalcular() { memo = new Map(); painel(); desenhar(); }
  function gravar() { memo = new Map(); agendarGravacao(); painel(); desenhar(); }

  /* ---------------------------------------------------------------- ferramentas no mapa */
  const emDren = () => typeof S.ferr === "string" && S.ferr.startsWith("dren:");
  function caixaEm(sx, sy, excluir) {
    let melhor = null, dm = 12;
    for (const t of todasCaixas()) { if (t.s.id === excluir || t.s.tipo === "valeta") continue; const [x, y] = paraEcra(t.c.x, t.c.y), d = Math.hypot(x - sx, y - sy); if (d < dm) { dm = d; melhor = t; } }
    for (const p of caixasLevantamento()) { const [x, y] = paraEcra(p.e - S.ox, p.n - S.oy), d = Math.hypot(x - sx, y - sy); if (d < dm) { dm = d; melhor = { ponto: p }; } }
    return melhor;
  }
  const pontoRato = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function pontoSnap(sx, sy) { const p = window.CAD?.snap ? window.CAD.snap(sx, sy) : null; if (p) return [p.x, p.y]; return paraMundo(sx, sy); }
  function terminarDesenho(entrega) {
    const pts = desenho || []; desenho = null;
    if (pts.length + (entrega ? 1 : 0) < 2) { mensagem(IDIOMA.t("Um coletor precisa de pelo menos duas caixas (ou uma caixa e uma entrega)."), true); desenhar(); return; }
    const val = tipoDesenho === "valeta", mesmos = dren.sistemas.filter((x) => (x.tipo === "valeta") === val);
    const nc = mesmos.reduce((a, s) => a + s.caixas.length, 0);
    const s = { id: novoId("dr"), nome: `${val ? IDIOMA.t("Valeta") : IDIOMA.t("Coletor")} ${mesmos.length + 1}`, tipo: val ? "valeta" : "coletor", calculo: "jusante", visivel: true,
                caixas: pts.map((p, k) => ({ id: novoId("cx"), nome: `${val ? "V" : "CX"}${nc + k + 1}`, x: p[0], y: p[1] })), trocos: [] };
    if (entrega) { s.entrega = entrega.ponto ? { ponto: entrega.ponto.num, prof: 0 } : { sistema: entrega.s.id, caixa: entrega.c.id }; s.calculo = "montante"; }
    s.trocos = Array.from({ length: s.caixas.length - (entrega ? 0 : 1) }, () => ({}));
    dren.sistemas.push(s); atual = s.id; ferramenta("dren:editar"); gravar();
    const destino = entrega ? (entrega.ponto ? IDIOMA.t("no ponto {num} do levantamento ({desc})", { num: entrega.ponto.num, desc: entrega.ponto.desc }) : IDIOMA.t("na {nome} ({nome2})", { nome: entrega.c.nome, nome2: entrega.s.nome })) : "";
    mensagem((val ? IDIOMA.t("{nome}: {n} pontos", { nome: s.nome, n: s.caixas.length }) : IDIOMA.t("{nome}: {n} caixas", { nome: s.nome, n: s.caixas.length })) + (entrega ? ", " + IDIOMA.t("entrega {destino}, calculado da entrega para montante", { destino }) : "") + ". " + IDIOMA.t("Ajuste as cotas e as inclinações no painel; arraste os vértices para os mudar de sítio."));
  }
  cv.addEventListener("mousedown", (e) => {
    if (!emDren() || e.button !== 0) return;
    const [sx, sy] = pontoRato(e);
    if (S.ferr === "dren:editar" && atual) {   // arrastar uma caixa do sistema aberto (ou uma sarjeta)
      const s = sis(atual), k = s ? s.caixas.findIndex((c) => { const [x, y] = paraEcra(c.x, c.y); return Math.hypot(x - sx, y - sy) < 10; }) : -1;
      if (k >= 0) { arrasto = { c: s.caixas[k], moveu: false }; e.stopImmediatePropagation(); e.preventDefault(); return; }
    }
    const sj = dren.sarjetas.find((q) => { const [x, y] = paraEcra(q.x, q.y); return Math.hypot(x - sx, y - sy) < 9; });
    if (sj && S.ferr !== "dren:coletor") { arrasto = { c: sj, moveu: false }; e.stopImmediatePropagation(); e.preventDefault(); }
  }, true);
  window.addEventListener("mousemove", (e) => {
    if (arrasto) { const [sx, sy] = pontoRato(e), p = pontoSnap(sx, sy); arrasto.c.x = p[0]; arrasto.c.y = p[1]; arrasto.moveu = true; memo = new Map(); desenhar(); e.stopImmediatePropagation(); return; }
    if (emDren() && S.ferr !== "dren:editar") { rato = pontoRato(e); if (desenho?.length) desenhar(); }
  }, true);
  window.addEventListener("mouseup", (e) => { if (!arrasto) return; const a = arrasto; arrasto = null; e.stopImmediatePropagation(); if (a.moveu) gravar(); }, true);
  cv.addEventListener("click", (e) => {
    if (!emDren() || S.ferr === "dren:editar") return;
    e.stopImmediatePropagation(); e.preventDefault();
    const [sx, sy] = pontoRato(e);
    if (S.ferr === "dren:coletor" || S.ferr === "dren:valeta") {
      const alvo = caixaEm(sx, sy);
      if (alvo && desenho?.length) { terminarDesenho(alvo); return; }   // terminar em cima de uma caixa de outro coletor: entrega
      (desenho = desenho || []).push(pontoSnap(sx, sy));
      mensagem(IDIOMA.t("Caixa {desenho}. Continue a clicar (no sentido do escoamento); duplo clique, Enter ou espaço termina; clique numa caixa de outro coletor para entregar nela; Backspace tira a última.", { desenho: desenho.length }));
      desenhar(); return;
    }
    if (S.ferr === "dren:sarjeta") {
      const p = pontoSnap(sx, sy); let melhor = null, dm = Infinity;
      for (const t of todasCaixas()) { const d = Math.hypot(t.c.x - p[0], t.c.y - p[1]); if (d < dm) { dm = d; melhor = t; } }
      const sj = { id: novoId("sj"), nome: `SJ${dren.sarjetas.length + 1}`, x: p[0], y: p[1], ...(melhor ? { liga: { sistema: melhor.s.id, caixa: melhor.c.id } } : {}) };
      dren.sarjetas.push(sj); gravar();
      const r = calcSarjeta(sj);
      mensagem((melhor ? IDIOMA.t("{nome} ligada à {caixa} ({d} m, {i} %).", { nome: sj.nome, caixa: melhor.c.nome, d: fmt(dm, 1), i: fmt(r.i) }) : IDIOMA.t("{nome} (ainda não há caixas para ligar).", { nome: sj.nome })) + " " + IDIOMA.t("Clique para mais sarjetas; Esc termina."));
    }
  }, true);
  cv.addEventListener("dblclick", (e) => { if (S.ferr !== "dren:coletor" && S.ferr !== "dren:valeta") return; e.stopImmediatePropagation(); e.preventDefault(); if (desenho?.length > 1) desenho.pop(); terminarDesenho(null); }, true);
  document.addEventListener("keydown", (e) => {
    if (!emDren() || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) return;
    const desenhando = S.ferr === "dren:coletor" || S.ferr === "dren:valeta";
    if (desenhando && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopImmediatePropagation(); terminarDesenho(null); }
    else if (desenhando && e.key === "Backspace" && desenho?.length) { e.preventDefault(); e.stopImmediatePropagation(); desenho.pop(); desenhar(); }
    else if (e.key === "Escape") { e.stopImmediatePropagation(); desenho = null; ferramenta(atual ? "dren:editar" : "cad:selecionar"); }
  }, true);
  window.MENSAGENS_ANALISE = { ...(window.MENSAGENS_ANALISE || {}),
    "dren:coletor": IDIOMA.t("Clique as caixas do coletor, da cabeceira para jusante (no sentido do escoamento). Duplo clique, Enter ou espaço termina; terminar em cima de uma caixa de outro coletor faz a entrega nela."),
    "dren:valeta": IDIOMA.t("Clique os pontos da valeta, de montante para jusante (no sentido do escoamento). Duplo clique, Enter ou espaço termina; terminar numa caixa entrega nela."),
    "dren:sarjeta": IDIOMA.t("Clique onde fica a sarjeta: liga-se à caixa mais próxima (pode mudar no painel). Esc termina."),
    "dren:editar": IDIOMA.t("Arraste as caixas do coletor aberto (ou as sarjetas) para as mudar de sítio. As cotas e inclinações editam-se no painel.") };

  /* ---------------------------------------------------------------- pendentes (escoamento superficial) */
  // Uma seta por triângulo (espaçadas no ecrã), na direção da maior pendente (para onde corre a água), com a cor da
  // classe de inclinação; com zoom, o valor em %. Fonte: superfície da obra, terreno ou superfície em edição.
  const PEND_CORES = ["#ff5252", "#f2c200", "#81c784", "#4fc3f7"];
  const pendOpc = () => ({ ativo: false, fonte: "obra", classes: [0.5, 2, 5], ...(dren.opc.pend || {}) });
  function ixPendentes(fonte) {
    if (fonte === "terreno") return AN.terrenoTin?.()?.ix || null;
    if (fonte === "edicao") return AN.indiceAtual?.() || null;
    return ixObra();
  }
  function desenharPendentes() {
    const o = pendOpc(); if (!o.ativo) return;
    const ix = ixPendentes(o.fonte); if (!ix) return;
    const { X, Y, Z, tri } = ix, W = cv.clientWidth || cv.width, H = cv.clientHeight || cv.height, passo = 24, ocup = new Set(), ocupTxt = new Set();
    const cls = (p) => (p < o.classes[0] ? 0 : p < o.classes[1] ? 1 : p < o.classes[2] ? 2 : 3);
    ctx.save(); ctx.lineWidth = 1.4; ctx.font = "10px Segoe UI, Arial"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const [a, b, c] of tri) {
      const cx = (X[a] + X[b] + X[c]) / 3, cy = (Y[a] + Y[b] + Y[c]) / 3, [sx, sy] = paraEcra(cx, cy);
      if (sx < -10 || sy < -10 || sx > W + 10 || sy > H + 10) continue;
      const chave = Math.floor(sx / passo) + "," + Math.floor(sy / passo); if (ocup.has(chave)) continue;
      // plano pelos três vértices: z = z0 + gx·x + gy·y
      const ux = X[b] - X[a], uy = Y[b] - Y[a], uz = Z[b] - Z[a], vx = X[c] - X[a], vy = Y[c] - Y[a], vz = Z[c] - Z[a];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (Math.abs(nz) < 1e-12 || !isFinite(nx + ny)) continue;
      const gx = -nx / nz, gy = -ny / nz, g = Math.hypot(gx, gy), pct = g * 100; ocup.add(chave);
      const cor = PEND_CORES[cls(pct)];
      if (g < 1e-6) { ctx.fillStyle = cor; ctx.beginPath(); ctx.arc(sx, sy, 2, 0, 2 * Math.PI); ctx.fill(); continue; }
      const [ex, ey] = paraEcra(cx - gx / g, cy - gy / g), dx = ex - sx, dy = ey - sy, L = Math.hypot(dx, dy) || 1, ux2 = dx / L, uy2 = dy / L, t = 8;
      ctx.strokeStyle = cor; ctx.fillStyle = cor;
      ctx.beginPath(); ctx.moveTo(sx - ux2 * t, sy - uy2 * t); ctx.lineTo(sx + ux2 * t, sy + uy2 * t); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(sx + ux2 * (t + 3), sy + uy2 * (t + 3)); ctx.lineTo(sx + ux2 * (t - 3) - uy2 * 3.5, sy + uy2 * (t - 3) + ux2 * 3.5);
      ctx.lineTo(sx + ux2 * (t - 3) + uy2 * 3.5, sy + uy2 * (t - 3) - ux2 * 3.5); ctx.closePath(); ctx.fill();
      // o valor, quando o triângulo é grande no ecrã
      const [pa, pb] = [paraEcra(X[a], Y[a]), paraEcra(X[b], Y[b])];
      const chT = Math.floor(sx / 64) + "," + Math.floor(sy / 64);   // os valores mais espaçados do que as setas
      if (Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) > 70 && !ocupTxt.has(chT)) {
        ocupTxt.add(chT);
        const txt = `${fmt(pct, 1)} %`; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.85)"; ctx.strokeText(txt, sx - uy2 * 11, sy + ux2 * 11);
        ctx.fillText(txt, sx - uy2 * 11, sy + ux2 * 11); ctx.lineWidth = 1.4;
      }
    }
    ctx.restore();
  }

  /* ---------------------------------------------------------------- desenho no mapa */
  function seta(a, b, cor) {
    const [x0, y0] = paraEcra(a[0], a[1]), [x1, y1] = paraEcra(b[0], b[1]), mx = (x0 + x1) / 2, my = (y0 + y1) / 2, an = Math.atan2(y1 - y0, x1 - x0);
    if (Math.hypot(x1 - x0, y1 - y0) < 24) return;
    ctx.save(); ctx.translate(mx, my); ctx.rotate(an); ctx.fillStyle = cor; ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-5, -4); ctx.lineTo(-5, 4); ctx.closePath(); ctx.fill(); ctx.restore();
  }
  function desenharDrenagem(traco) {
    desenharPendentes();   // por baixo dos coletores
    ctx.save(); ctx.font = "11px Segoe UI, Arial"; ctx.textBaseline = "bottom"; ctx.textAlign = "left";
    for (const s of dren.sistemas) {
      if (s.visivel === false && s.id !== atual) continue;
      const r = calc(s.id), cor = corDe(s), aberto = s.id === atual, val = s.tipo === "valeta";
      const pts = s.caixas.map((c) => [c.x, c.y]); if (r?.recetora) pts.push([r.recetora.x, r.recetora.y]);
      ctx.save(); if (val) ctx.setLineDash([9, 4]); traco(pts, false, cor, aberto ? 3 : 2); ctx.restore();
      for (let k = 0; k + 1 < pts.length; k++) seta(pts[k], pts[k + 1], cor);
      s.caixas.forEach((c, k) => {
        const [x, y] = paraEcra(c.x, c.y);
        ctx.fillStyle = "#12161a"; ctx.strokeStyle = cor; ctx.lineWidth = aberto ? 2 : 1.5;
        if (val) { ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); }
        else { ctx.fillRect(x - 5, y - 5, 10, 10); ctx.strokeRect(x - 5, y - 5, 10, 10); }
        if (val && !aberto) return;   // valetas fechadas: sem nomes nos vértices (muitos pontos)
        const t = aberto && r ? `${c.nome} · ${val ? "F" : "S"} ${fmt(r.caixas[k].soleira)}` : c.nome;
        ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.85)"; ctx.strokeText(t, x + 7, y - 5); ctx.fillStyle = aberto ? "#e6e8ea" : cor; ctx.fillText(t, x + 7, y - 5);
      });
      if (aberto && r) r.trocos.forEach((t, k) => {   // inclinação no meio de cada troço
        const a = pts[k], b = pts[k + 1]; if (!b) return; const [x, y] = paraEcra((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        const txt = `${fmt(t.i)} %`; ctx.textAlign = "center"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.85)"; ctx.strokeText(txt, x, y - 8);
        ctx.fillStyle = t.i > 1e-6 ? "#ff8a8a" : "#e6e8ea"; ctx.fillText(txt, x, y - 8); ctx.textAlign = "left";
      });
    }
    for (const sj of dren.sarjetas) {
      const cx = sj.liga ? caixaPorId(sj.liga.sistema, sj.liga.caixa) : null;
      if (cx) { ctx.save(); ctx.setLineDash([4, 3]); traco([[sj.x, sj.y], [cx.c.x, cx.c.y]], false, COR_SJ, 1.3); ctx.restore(); }
      const [x, y] = paraEcra(sj.x, sj.y);
      ctx.fillStyle = "#12161a"; ctx.strokeStyle = COR_SJ; ctx.lineWidth = 1.5; ctx.fillRect(x - 6, y - 3.5, 12, 7); ctx.strokeRect(x - 6, y - 3.5, 12, 7);
      ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.85)"; ctx.strokeText(sj.nome, x + 8, y - 4); ctx.fillStyle = COR_SJ; ctx.fillText(sj.nome, x + 8, y - 4);
    }
    // a desenhar um coletor novo
    if (desenho?.length) {
      const cd = S.ferr === "dren:valeta" ? COR_VL : COR, pts = [...desenho]; if (rato && (S.ferr === "dren:coletor" || S.ferr === "dren:valeta")) pts.push(pontoSnap(rato[0], rato[1]));
      ctx.save(); ctx.setLineDash([6, 4]); traco(pts, false, cd, 2); ctx.restore();
      for (const p of desenho) { const [x, y] = paraEcra(p[0], p[1]); ctx.strokeStyle = COR; ctx.lineWidth = 1.5; ctx.strokeRect(x - 5, y - 5, 10, 10); }
    }
    ctx.restore();
  }
  window.addEventListener("DOMContentLoaded", () => {
    const anterior = window.desenharRotundas;
    window.desenharRotundas = (traco) => { if (anterior) anterior(traco); desenharDrenagem(traco); };
  });

  /* ---------------------------------------------------------------- perfil longitudinal (SVG) */
  function perfilSVG(s, r, grande) {
    if (!r || !r.caixas.length) return "";
    const xs = [0]; r.trocos.forEach((t) => xs.push(xs[xs.length - 1] + t.L));
    const zt = r.caixas.map((c) => c.tampa), zs = [...r.caixas.map((c) => c.soleira), ...(r.recetora ? [r.recetora.soleira, r.trocos.at(-1)?.s1] : [])];
    const todas = [...zt, ...zs].filter(isFinite); if (!todas.length) return "";
    const W = grande ? 1400 : 620, H = grande ? 300 : 200, m = { e: 52, d: 16, c: 24, b: 34 }, X1 = Math.max(1, xs[xs.length - 1]);
    let z0 = Math.min(...todas) - 0.3, z1 = Math.max(...todas) + 0.3;
    const X = (d) => m.e + (d / X1) * (W - m.e - m.d), Y = (z) => H - m.b - ((z - z0) / (z1 - z0)) * (H - m.b - m.c);
    let g = "";
    for (let k = 0; k <= 4; k++) { const z = z0 + ((z1 - z0) * k) / 4; g += `<line x1="${m.e}" x2="${W - m.d}" y1="${Y(z)}" y2="${Y(z)}" stroke="#2b333b"/><text x="${m.e - 4}" y="${Y(z) + 3}" text-anchor="end">${fmt(z, 2)}</text>`; }
    const tampa = r.caixas.map((c, k) => isFinite(c.tampa) ? `${X(xs[k])},${Y(c.tampa)}` : "").filter(Boolean).join(" ");
    g += `<polyline points="${tampa}" fill="none" stroke="#9aa3ab" stroke-dasharray="5 3"/>`;
    r.trocos.forEach((t, k) => {
      if (!isFinite(t.s0) || !isFinite(t.s1)) return;
      const cor = t.i > 1e-6 ? "#ff8a8a" : (-t.i < dren.opc.iMin - 1e-6 ? "#f2c200" : (s.cor || COR));
      g += `<line x1="${X(xs[k])}" y1="${Y(t.s0)}" x2="${X(xs[k + 1])}" y2="${Y(t.s1)}" stroke="${cor}" stroke-width="2.5"/>`;
      g += `<text x="${(X(xs[k]) + X(xs[k + 1])) / 2}" y="${(Y(t.s0) + Y(t.s1)) / 2 - 6}" text-anchor="middle" fill="${cor}">${fmt(t.i)} % · ${fmt(t.L, 1)} m</text>`;
    });
    r.caixas.forEach((c, k) => {
      if (!isFinite(c.soleira) || !isFinite(c.tampa)) return;
      g += `<rect x="${X(xs[k]) - 4}" y="${Y(c.tampa)}" width="8" height="${Math.max(1, Y(c.soleira) - Y(c.tampa))}" fill="#1c2126" stroke="${s.cor || COR}"/>`;
      g += `<text x="${X(xs[k])}" y="${Y(c.tampa) - 5}" text-anchor="middle" fill="#e6e8ea">${escapar(s.caixas[k].nome)}</text>`;
      g += `<text x="${X(xs[k])}" y="${H - m.b + 13}" text-anchor="middle">${fmt(c.soleira)}</text><text x="${X(xs[k])}" y="${H - m.b + 25}" text-anchor="middle">p ${fmt(c.prof)}</text>`;
    });
    if (r.recetora) g += `<circle cx="${X(X1)}" cy="${Y(r.recetora.soleira)}" r="4" fill="none" stroke="#e6e8ea"/><text x="${X(X1) - 4}" y="${Y(r.recetora.soleira) + 14}" text-anchor="end">${IDIOMA.t("entrega {soleira}", { soleira: fmt(r.recetora.soleira) })}</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" style="width:100%;height:${grande ? "100%" : "auto"};background:#12161a;border-radius:6px;font:${grande ? 12 : 10}px Segoe UI, Arial;fill:#9aa3ab">${g}</svg>`;
  }

  /* ---------------------------------------------------------------- painel */
  const caixa = document.createElement("section"); caixa.id = "obra-drenagem";
  document.querySelector('[role=tabpanel][data-aba="obra"]')?.appendChild(caixa);
  const CORES = { ok: "#81c784", aviso: "#f2c200", erro: "#ff8a8a" }, ICON = { ok: "✓", aviso: "!", erro: "✕" };
  let mostrarOk = false;
  function contagem(verif) { const n = { erro: 0, aviso: 0 }; (verif || []).forEach((v) => { if (n[v.nivel] !== undefined) n[v.nivel]++; }); return n; }
  function painel() {
    const s = atual ? sis(atual) : null, r = s ? calc(s.id) : null, o = dren.opc;
    const optCaixas = (sel, excluir) => `<option value="">${IDIOMA.t("— nenhuma —")}</option>` + dren.sistemas.filter((x) => x.id !== excluir).map((x) =>
      `<optgroup label="${escapar(x.nome)}">${x.caixas.map((c) => `<option value="${x.id}|${c.id}" ${sel && sel.sistema === x.id && sel.caixa === c.id ? "selected" : ""}>${escapar(c.nome)}</option>`).join("")}</optgroup>`).join("");
    caixa.innerHTML = `
      <h4><span>${IDIOMA.t("Drenagem")}</span><span>${dren.sistemas.length + dren.sarjetas.length}</span></h4>
      <div class="topo"><button class="principal" data-dn="coletor" title="${IDIOMA.t("Clique as caixas no mapa, da cabeceira para jusante")}">${IDIOMA.t("+ Coletor")}</button><button data-dn="valeta" title="${IDIOMA.t("Clique os pontos da valeta, de montante para jusante")}">${IDIOMA.t("+ Valeta")}</button><button data-dn="sarjeta" title="${IDIOMA.t("Clique onde fica a sarjeta: liga à caixa mais próxima")}">${IDIOMA.t("+ Sarjeta")}</button>
        ${dren.sistemas.length || dren.sarjetas.length ? `<button id="dn-planta" title="${IDIOMA.t("Toda a drenagem num DXF: coletores com setas, caixas com tampa e soleira, sarjetas, valetas e etiquetas")}">${IDIOMA.t("DXF da planta")}</button>` : ""}</div>
      ${(() => { const po = pendOpc(); return `<div class="dn-pend">
        <label style="display:flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="dn-pend" ${po.ativo ? "checked" : ""}> ${IDIOMA.t("Pendentes (para onde corre a água)")}</label>
        <select id="dn-pfonte" ${po.ativo ? "" : "disabled"}><option value="obra" ${po.fonte === "obra" ? "selected" : ""}>${IDIOMA.t("da obra")}</option><option value="terreno" ${po.fonte === "terreno" ? "selected" : ""}>${IDIOMA.t("do terreno")}</option><option value="edicao" ${po.fonte === "edicao" ? "selected" : ""}>${IDIOMA.t("da superfície em edição")}</option></select>
        ${po.ativo ? `<div class="dn-leg">
          <span><i style="background:${PEND_CORES[0]}"></i>&lt; <input data-pcl="0" value="${po.classes[0]}"> %</span>
          <span><i style="background:${PEND_CORES[1]}"></i>${IDIOMA.t("até")} <input data-pcl="1" value="${po.classes[1]}"> %</span>
          <span><i style="background:${PEND_CORES[2]}"></i>${IDIOMA.t("até")} <input data-pcl="2" value="${po.classes[2]}"> %</span>
          <span><i style="background:${PEND_CORES[3]}"></i>${IDIOMA.t("mais")}</span></div>
          <p class="nota" style="margin:2px 0 0">${IDIOMA.t("Vermelho: praticamente plano (a água fica parada). Com zoom aparece o valor de cada triângulo.")}</p>` : ""}</div>`; })()}
      ${dren.sistemas.map((x) => { const rr = calc(x.id), n = contagem(rr?.verif); return `<div class="obj ${x.id === atual ? "aberto" : ""}">
        <input type="checkbox" data-dvis="${x.id}" ${x.visivel === false && x.id !== atual ? "" : "checked"} title="${IDIOMA.t("Mostrar no mapa")}">
        <input type="color" data-dcor="${x.id}" value="${escapar(corDe(x))}" title="${IDIOMA.t("Cor no mapa")}">
        <span class="nome">${escapar(x.nome)} <small class="nota">${x.tipo === "valeta" ? IDIOMA.t("valeta") : IDIOMA.t("{n} cx", { n: x.caixas.length })} · ${fmt(rr?.comprimento, 1)} m${x.entrega ? " · " + IDIOMA.t("entrega") : ""}</small>
          ${n.erro ? `<small style="color:${CORES.erro}">${n.erro} ✕</small>` : ""} ${n.aviso ? `<small style="color:${CORES.aviso}">${n.aviso} !</small>` : ""}</span>
        <button data-dabrir="${x.id}" title="${IDIOMA.t("Abrir para editar")}">✎</button><button data-dtirar="${x.id}" title="${IDIOMA.t("Apagar")}">✕</button></div>`; }).join("")}
      ${dren.sarjetas.length ? `<details ${dren.sarjetas.length <= 6 ? "open" : ""}><summary style="cursor:pointer">${IDIOMA.t("Sarjetas ({sarjetas})", { sarjetas: dren.sarjetas.length })}</summary>
        <div class="dn-rolar"><table class="dn-tab"><thead><tr><th>${IDIOMA.t("Nome")}</th><th>${IDIOMA.t("Cota rua")}</th><th>${IDIOMA.t("Prof.")}</th><th>${IDIOMA.t("Liga a")}</th><th>i (%)</th><th></th></tr></thead><tbody>
        ${dren.sarjetas.map((sj, k) => { const rs = calcSarjeta(sj); return `<tr>
          <td><input data-sj="${k}:nome" value="${escapar(sj.nome)}" style="width:42px"></td>
          <td><input data-sj="${k}:cota" value="${sj.cota ?? ""}" placeholder="${fmt(rs.cota)}" style="width:58px"></td>
          <td><input data-sj="${k}:prof" value="${sj.prof ?? ""}" placeholder="${fmt(o.profSarjeta)}" style="width:38px"></td>
          <td><select data-sj="${k}:liga" class="dn-liga">${optCaixas(sj.liga, null)}</select></td>
          <td style="color:${CORES[rs.verif[0]]};white-space:nowrap" title="${IDIOMA.t("Soleira {soleira} · {verif}", { soleira: fmt(rs.soleira), verif: escapar(rs.verif[1]) })}">${fmt(rs.i, 1)} ${ICON[rs.verif[0]]}</td><td><button data-sjtirar="${k}" title="${IDIOMA.t("Apagar")}">✕</button></td></tr>`; }).join("")}
        </tbody></table></div></details>` : ""}
      <details><summary style="cursor:pointer">${IDIOMA.t("Opções da drenagem")}</summary>
        <div class="dn-grelha">
          <label>${IDIOMA.t("Profundidade das caixas (m)")}<input data-opc="prof" value="${o.prof}"></label><label>${IDIOMA.t("Profundidade das sarjetas (m)")}<input data-opc="profSarjeta" value="${o.profSarjeta}"></label>
          <label>${IDIOMA.t("Inclinação mínima (%)")}<input data-opc="iMin" value="${o.iMin}"></label><label>${IDIOMA.t("Inclinação máxima (%)")}<input data-opc="iMax" value="${o.iMax}"></label>
          <label>${IDIOMA.t("Recobrimento mínimo (m)")}<input data-opc="recMin" value="${o.recMin}"></label>
          <label>${IDIOMA.t("Profundidade das valetas (m)")}<input data-opc="profValeta" value="${o.profValeta}"></label><label>${IDIOMA.t("Valetas: pontos de (m)")}<input data-opc="passoValeta" value="${o.passoValeta}"></label>
          <label style="grid-column:1/-1">${IDIOMA.t("Códigos das caixas do levantamento")}<input data-opct="codigosCaixa" value="${escapar(o.codigosCaixa)}" title="${IDIOMA.t("Os pontos com estes códigos (na descrição) servem de caixa de entrega")}"></label></div>
        <p class="nota">${IDIOMA.t("A cota da tampa (e da rua, nas sarjetas) vem da superfície da obra (estradas, rotundas, ligações) ou, fora dela, do terreno; pode sempre escrever-se à mão.")}</p></details>
      ${s ? `<div class="sel dn-ed">
        <div style="display:flex;gap:6px;align-items:center"><input id="dn-nome" value="${escapar(s.nome)}" style="flex:1"><button id="dn-fechar" title="${IDIOMA.t("Fechar")}">✕</button></div>
        <div class="dn-grelha">
          <label>${IDIOMA.t("Cálculo")}<select id="dn-calc"><option value="jusante" ${s.calculo !== "montante" ? "selected" : ""}>${IDIOMA.t("da cabeceira para jusante")}</option><option value="montante" ${s.calculo === "montante" ? "selected" : ""}>${IDIOMA.t("da entrega para montante")}</option></select></label>
          <label>${IDIOMA.t("Entrega na caixa")}<select id="dn-entrega">${optCaixas(s.entrega?.ponto !== undefined ? null : s.entrega, s.id)}
            ${caixasLevantamento().length ? `<optgroup label="${IDIOMA.t("Caixas do levantamento")}">${caixasLevantamento().map((p) => `<option value="pt:${escapar(p.num)}" ${String(s.entrega?.ponto) === String(p.num) ? "selected" : ""}>${escapar(p.num)} · ${escapar(p.desc)}</option>`).join("")}</optgroup>` : ""}</select></label>
          ${s.entrega ? `<label>${IDIOMA.t("Queda na entrega (m)")}<input id="dn-queda" value="${s.queda ?? ""}" placeholder="0,00"></label>` : ""}
          ${s.entrega?.ponto !== undefined ? `<label title="${IDIOMA.t("0: a cota do ponto é a soleira; senão, a cota é a tampa e a soleira fica esta profundidade abaixo")}">${IDIOMA.t("Prof. medida (m)")}<input id="dn-pprof" value="${s.entrega.prof || ""}" placeholder="${IDIOMA.t("0 = soleira")}"></label>` : ""}</div>
        <table class="dn-tab"><thead><tr>${s.tipo === "valeta" ? "<th>" + IDIOMA.t("Ponto") + "</th><th>" + IDIOMA.t("Cota proj.") + "</th><th>" + IDIOMA.t("Prof.") + "</th><th>" + IDIOMA.t("Fundo") + "</th>" : "<th>" + IDIOMA.t("Caixa") + "</th><th>" + IDIOMA.t("Tampa") + "</th><th>" + IDIOMA.t("Prof.") + "</th><th>" + IDIOMA.t("Soleira") + "</th>"}<th></th></tr></thead><tbody>
        ${s.caixas.map((c, k) => { const rc = r?.caixas[k], t = r?.trocos[k]; return `<tr>
            <td><input data-cx="${k}:nome" value="${escapar(c.nome)}" style="width:52px"></td>
            <td><input data-cx="${k}:tampa" value="${c.tampa ?? ""}" placeholder="${fmt(rc?.tampa)}" title="${IDIOMA.t("Vazio: a cota do projeto no sítio")}"></td>
            <td><input data-cx="${k}:prof" value="${c.prof ?? ""}" placeholder="${fmt(rc?.prof)}" ${rc?.fixa ? `disabled title="${IDIOMA.t("A soleira está fixada")}"` : ""}></td>
            <td><input data-cx="${k}:soleira" value="${c.soleira ?? ""}" placeholder="${fmt(rc?.soleira)}" title="${IDIOMA.t("Vazio: calculada; escrita: fixa")}"></td>
            <td><button data-cxtirar="${k}" title="${IDIOMA.t("Tirar a caixa")}" ${s.caixas.length <= 1 ? "disabled" : ""}>✕</button></td></tr>
          ${t ? `<tr class="dn-troco"><td colspan="5">↓ ${fmt(t.L, 2)} m · i <input data-tr="${k}:i" value="${s.trocos[k]?.i ?? ""}" placeholder="${fmt(t.i)}" style="width:58px" title="${IDIOMA.t("Vazio: calculada pelas cotas")}"> %
            ${s.tipo === "valeta" ? "" : `· DN <input data-tr="${k}:dn" value="${s.trocos[k]?.dn ?? ""}" placeholder="${IDIOMA.t("mm")}" style="width:48px">`}${t.paraRecetora ? IDIOMA.t(" · até à entrega") : ""}</td></tr>` : ""}`; }).join("")}
        </tbody></table>
        <p class="nota">${IDIOMA.t("Inclinação negativa = a descer no sentido do escoamento. Escreva a inclinação de um troço para impor a cota seguinte (ou a anterior, no cálculo da entrega para montante); escreva uma soleira para a fixar.")}</p>
        <div class="grupo-botoes" style="margin:6px 0"><button id="dn-perfil" title="${IDIOMA.t("O perfil longitudinal abre-se em baixo, em grande")}">${IDIOMA.t("Perfil longitudinal (em baixo)")}</button></div>
        <label style="display:flex;gap:6px;align-items:center;font-size:12px;margin:6px 0 2px"><input type="checkbox" id="dn-ok" ${mostrarOk ? "checked" : ""}> ${IDIOMA.t("Mostrar também o que cumpre")}</label>
        <div style="font-size:12px;display:grid;gap:2px">${(r?.verif || []).filter((v) => mostrarOk || v.nivel !== "ok").map((v) => `<div style="display:grid;grid-template-columns:14px auto 1fr;gap:6px">
          <b style="color:${CORES[v.nivel]}">${ICON[v.nivel]}</b><span class="nota" style="white-space:nowrap">${escapar(v.onde)}</span><span>${escapar(v.texto)}</span></div>`).join("") || `<span style="color:${CORES.ok}">${IDIOMA.t("Tudo cumpre.")}</span>`}</div>
        <div class="grupo-botoes" style="margin-top:8px"><button class="principal" id="dn-csv">${IDIOMA.t("Implantação (CSV)")}</button><button id="dn-dxf">${"DXF"}</button><button id="dn-mais" title="${IDIOMA.t("Acrescentar caixas no fim do coletor (clique no mapa)")}">${IDIOMA.t("+ Caixas")}</button></div>
      </div>` : `<p class="nota">${IDIOMA.t("Desenhe cada coletor da cabeceira para jusante; termine em cima de uma caixa de outro coletor para entregar nela. As sarjetas ligam-se à caixa mais próxima.")}</p>`}`;
    ligar();
  }
  let docaFechada = null;   // o utilizador fechou a doca deste sistema: não reabre sozinha a cada mudança
  function docaPerfil(forcar) {
    const s = atual ? sis(atual) : null;
    if (!window.DOCA) return;
    if (!s) { window.DOCA.fechar("dren"); return; }
    if (forcar) docaFechada = null;
    if (docaFechada === s.id) return;
    window.DOCA.abrir({ id: "dren", titulo: IDIOMA.t("Perfil longitudinal · {nome}", { nome: s.nome }), html: perfilSVG(s, calc(s.id), true),
                        aoFechar: () => { docaFechada = atual; } });
  }
  function ligar() {
    docaPerfil(false);
    const $c = (q) => caixa.querySelector(q);
    caixa.querySelectorAll("[data-dn]").forEach((b) => b.onclick = () => {
      if (b.dataset.dn === "coletor" || b.dataset.dn === "valeta") { tipoDesenho = b.dataset.dn; desenho = []; ferramenta("dren:" + b.dataset.dn); } else ferramenta("dren:sarjeta");
    });
    caixa.querySelectorAll("[data-dvis]").forEach((x) => x.onchange = () => { const s = sis(x.dataset.dvis); s.visivel = x.checked; gravar(); });
    caixa.querySelectorAll("[data-dcor]").forEach((x) => x.onchange = () => { sis(x.dataset.dcor).cor = x.value; gravar(); });
    caixa.querySelectorAll("[data-dabrir]").forEach((b) => b.onclick = () => {
      atual = atual === b.dataset.dabrir ? null : b.dataset.dabrir; ferramenta(atual ? "dren:editar" : "cad:selecionar");
      const s = sis(atual); if (s?.caixas.length) { const xs = s.caixas.map((c) => c.x), ys = s.caixas.map((c) => c.y); S.cam.cx = (Math.min(...xs) + Math.max(...xs)) / 2; S.cam.cy = (Math.min(...ys) + Math.max(...ys)) / 2; }
      painel(); desenhar();
    });
    caixa.querySelectorAll("[data-dtirar]").forEach((b) => b.onclick = () => {
      const s = sis(b.dataset.dtirar); if (!s) return;
      window.HISTORICO.apagar(IDIOMA.t("Apagado: {lista}.", { lista: s.nome }), () => {
      dren.sistemas = dren.sistemas.filter((x) => x.id !== s.id);
      for (const x of dren.sistemas) if (x.entrega?.sistema === s.id) delete x.entrega;   // quem entregava nele deixa de entregar
      for (const q of dren.sarjetas) if (q.liga?.sistema === s.id) delete q.liga;
      if (atual === s.id) atual = null; gravar();
      });
    });
    caixa.querySelectorAll("[data-opct]").forEach((x) => x.onchange = () => { dren.opc[x.dataset.opct] = x.value; gravar(); });
    const bp = $c("#dn-planta"); if (bp) bp.onclick = exportarPlanta;
    const pendMuda = (k, v) => { dren.opc.pend = { ...pendOpc(), [k]: v }; agendarGravacao(); painel(); desenhar(); };
    $c("#dn-pend").onchange = (e) => {
      pendMuda("ativo", e.target.checked);
      if (e.target.checked && !ixPendentes(pendOpc().fonte)) mensagem(IDIOMA.t("Essa superfície ainda não existe (sem obra desenhada?): escolha outra fonte."), true);
    };
    $c("#dn-pfonte").onchange = (e) => { pendMuda("fonte", e.target.value); if (!ixPendentes(e.target.value)) mensagem(IDIOMA.t("Essa superfície ainda não existe: escolha outra fonte."), true); };
    caixa.querySelectorAll("[data-pcl]").forEach((x) => x.onchange = () => {
      const c = [...pendOpc().classes], v = num(x.value); if (v !== null && isFinite(v) && v >= 0) c[+x.dataset.pcl] = v;
      c.sort((a, b) => a - b); pendMuda("classes", c);
    });
    caixa.querySelectorAll("[data-opc]").forEach((x) => x.onchange = () => { const v = num(x.value); if (v !== null && isFinite(v)) dren.opc[x.dataset.opc] = v; gravar(); });
    caixa.querySelectorAll("[data-sj]").forEach((x) => x.onchange = () => {
      const [k, c] = x.dataset.sj.split(":"), sj = dren.sarjetas[+k];
      if (c === "nome") sj.nome = x.value.trim() || sj.nome;
      else if (c === "liga") { if (x.value) { const [a, b] = x.value.split("|"); sj.liga = { sistema: a, caixa: b }; } else delete sj.liga; }
      else { const v = num(x.value); if (v === null || !isFinite(v)) delete sj[c]; else sj[c] = v; }
      gravar();
    });
    caixa.querySelectorAll("[data-sjtirar]").forEach((b) => b.onclick = () => { dren.sarjetas.splice(+b.dataset.sjtirar, 1); gravar(); });
    const s = atual ? sis(atual) : null; if (!s) return;
    $c("#dn-fechar").onclick = () => { atual = null; ferramenta("cad:selecionar"); painel(); desenhar(); };
    $c("#dn-nome").onchange = (e) => { s.nome = e.target.value.trim() || s.nome; gravar(); };
    $c("#dn-calc").onchange = (e) => { s.calculo = e.target.value; gravar(); };
    $c("#dn-entrega").onchange = (e) => {
      if (e.target.value.startsWith("pt:")) { s.entrega = { ponto: e.target.value.slice(3), prof: 0 }; if (s.trocos.length < s.caixas.length) s.trocos.push({}); }
      else if (e.target.value) { const [a, b] = e.target.value.split("|"); s.entrega = { sistema: a, caixa: b }; if (s.trocos.length < s.caixas.length) s.trocos.push({}); }
      else { delete s.entrega; s.trocos = s.trocos.slice(0, Math.max(0, s.caixas.length - 1)); }
      gravar();
    };
    const pp = $c("#dn-pprof"); if (pp) pp.onchange = () => { const v = num(pp.value); s.entrega.prof = v !== null && isFinite(v) ? v : 0; gravar(); };
    const q = $c("#dn-queda"); if (q) q.onchange = () => { const v = num(q.value); if (v === null || !isFinite(v)) delete s.queda; else s.queda = v; gravar(); };
    caixa.querySelectorAll("[data-cx]").forEach((x) => x.onchange = () => {
      const [k, c] = x.dataset.cx.split(":"), cx = s.caixas[+k];
      if (c === "nome") cx.nome = x.value.trim() || cx.nome;
      else { const v = num(x.value); if (v === null || !isFinite(v)) delete cx[c]; else cx[c] = v; }
      gravar();
    });
    caixa.querySelectorAll("[data-tr]").forEach((x) => x.onchange = () => {
      const [k, c] = x.dataset.tr.split(":"), t = s.trocos[+k] = s.trocos[+k] || {};
      const v = num(x.value); if (v === null || !isFinite(v)) delete t[c]; else t[c] = v;
      gravar();
    });
    caixa.querySelectorAll("[data-cxtirar]").forEach((b) => b.onclick = () => {
      const k = +b.dataset.cxtirar, id = s.caixas[k].id;
      s.caixas.splice(k, 1); s.trocos.splice(Math.min(k, s.trocos.length - 1), 1);
      for (const x of dren.sistemas) if (x.entrega?.caixa === id) delete x.entrega;
      for (const sj of dren.sarjetas) if (sj.liga?.caixa === id) delete sj.liga;
      gravar();
    });
    $c("#dn-perfil").onclick = () => docaPerfil(true);
    $c("#dn-ok").onchange = (e) => { mostrarOk = e.target.checked; painel(); };
    $c("#dn-csv").onclick = () => exportarCSV(s);
    $c("#dn-dxf").onclick = () => exportarDXF(s);
    $c("#dn-mais").onclick = () => {   // continuar o coletor: os pontos novos juntam-se no fim
      tipoDesenho = s.tipo === "valeta" ? "valeta" : "coletor"; desenho = []; ferramenta("dren:" + tipoDesenho);
      mensagem(IDIOMA.t("Clique as caixas novas, a seguir à última; Enter termina."));
      continuar = s.id;
    };
  }
  let continuar = null;   // id do coletor a continuar com "+ Caixas"
  const terminarOriginal = terminarDesenho;
  terminarDesenho = function (entrega) {   // eslint-disable-line no-func-assign
    if (!continuar) return terminarOriginal(entrega);
    const s = sis(continuar); continuar = null; const pts = desenho || []; desenho = null;
    if (!s || !pts.length) { ferramenta("dren:editar"); desenhar(); return; }
    const val = s.tipo === "valeta", nc = dren.sistemas.filter((x) => (x.tipo === "valeta") === val).reduce((a, x) => a + x.caixas.length, 0);
    pts.forEach((p, k) => s.caixas.push({ id: novoId("cx"), nome: `${val ? "V" : "CX"}${nc + k + 1}`, x: p[0], y: p[1] }));
    s.trocos = Array.from({ length: s.caixas.length - (s.entrega ? 0 : 1) }, (_, k) => s.trocos[k] || {});
    if (entrega) { s.entrega = entrega.ponto ? { ponto: entrega.ponto.num, prof: 0 } : { sistema: entrega.s.id, caixa: entrega.c.id }; s.trocos.push({}); }
    ferramenta("dren:editar"); gravar(); mensagem(pts.length === 1 ? IDIOMA.t("{nome}: mais 1 caixa.", { nome: s.nome }) : IDIOMA.t("{nome}: mais {n} caixas.", { nome: s.nome, n: pts.length }));
  };

  /* ---------------------------------------------------------------- implantação */
  const abs = (x, y) => [x + S.ox, y + S.oy];
  function exportarCSV(s) {
    const r = calc(s.id), L = ["Ponto,E,N,Z,Descricao"];
    if (s.tipo === "valeta") {
      for (const q of DG.pontosValeta(s, r, dren.opc.passoValeta, r.recetora)) { const [E, N] = abs(q.x, q.y);
        L.push(`${q.nome},${E.toFixed(3)},${N.toFixed(3)},${q.z.toFixed(3)},"fundo da valeta; d ${q.d.toFixed(2)} m; ${s.nome}"`); }
      L.push("", "Troco,Comprimento (m),Inclinacao (%),Fundo montante,Fundo jusante");
      r.trocos.forEach((t, k) => L.push(`${s.caixas[k].nome}-${t.paraRecetora ? "entrega" : s.caixas[k + 1].nome},${t.L.toFixed(2)},${t.i.toFixed(2)},${t.s0.toFixed(3)},${t.s1.toFixed(3)}`));
      const a = document.createElement("a"); a.download = `${s.nome.replace(/[^\w-]+/g, "_")}_implantacao.csv`;
      a.href = URL.createObjectURL(new Blob(["\ufeff" + L.join("\r\n") + "\r\n"], { type: "text/csv" })); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      mensagem(IDIOMA.t("{nome}: implantação descarregada (fundo da valeta de {passoValeta} em {passoValeta} m e nos vértices).", { nome: s.nome, passoValeta: fmt(dren.opc.passoValeta, 0) })); return;
    }
    s.caixas.forEach((c, k) => { const rc = r.caixas[k], [E, N] = abs(c.x, c.y);
      L.push(`${c.nome},${E.toFixed(3)},${N.toFixed(3)},${rc.soleira.toFixed(3)},"soleira; tampa ${rc.tampa.toFixed(3)}; prof ${rc.prof.toFixed(2)}; ${s.nome}"`); });
    for (const sj of dren.sarjetas.filter((q) => q.liga?.sistema === s.id)) { const rs = calcSarjeta(sj), [E, N] = abs(sj.x, sj.y);
      L.push(`${sj.nome},${E.toFixed(3)},${N.toFixed(3)},${rs.soleira.toFixed(3)},"sarjeta; rua ${rs.cota.toFixed(3)}; prof ${rs.prof.toFixed(2)}; i ${rs.i.toFixed(2)} %"`); }
    L.push("", "Troco,Comprimento (m),Inclinacao (%),Soleira montante,Soleira jusante,DN (mm)");
    r.trocos.forEach((t, k) => L.push(`${s.caixas[k].nome}-${t.paraRecetora ? "entrega" : s.caixas[k + 1].nome},${t.L.toFixed(2)},${t.i.toFixed(2)},${t.s0.toFixed(3)},${t.s1.toFixed(3)},${t.dn || ""}`));
    const a = document.createElement("a"); a.download = `${s.nome.replace(/[^\w-]+/g, "_")}_implantacao.csv`;
    a.href = URL.createObjectURL(new Blob(["\ufeff" + L.join("\r\n") + "\r\n"], { type: "text/csv" })); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    mensagem(IDIOMA.t("{nome}: implantação descarregada (caixas com a cota de soleira, sarjetas e troços).", { nome: s.nome }));
  }
  async function exportarDXF(s) {
    const r = calc(s.id), ent = [], pts = s.caixas.map((c) => abs(c.x, c.y)); if (r.recetora) pts.push(abs(r.recetora.x, r.recetora.y));
    const val = s.tipo === "valeta";
    ent.push({ tipo: "linha", camada: val ? "DRENAGEM_VALETA" : "DRENAGEM_COLETOR", pts });
    if (val) for (const q of DG.pontosValeta(s, r, dren.opc.passoValeta, r.recetora)) ent.push({ tipo: "ponto", camada: "DRENAGEM_VALETA_PONTOS", p: [...abs(q.x, q.y), q.z], rotulo: q.nome });
    else s.caixas.forEach((c, k) => ent.push({ tipo: "ponto", camada: "DRENAGEM_CAIXAS", p: [...abs(c.x, c.y), r.caixas[k].soleira], rotulo: c.nome }));
    r.trocos.forEach((t, k) => { const a = pts[k], b = pts[k + 1];
      ent.push({ tipo: "texto", camada: "DRENAGEM_TEXTO", pos: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], texto: `L=${t.L.toFixed(2)} i=${t.i.toFixed(2)}%${t.dn ? ` DN${t.dn}` : ""}`, esc: 0.8 }); });
    for (const sj of dren.sarjetas.filter((q) => q.liga?.sistema === s.id)) { const rs = calcSarjeta(sj), cx = caixaPorId(sj.liga.sistema, sj.liga.caixa);
      ent.push({ tipo: "ponto", camada: "DRENAGEM_SARJETAS", p: [...abs(sj.x, sj.y), rs.soleira], rotulo: sj.nome });
      if (cx) ent.push({ tipo: "linha", camada: "DRENAGEM_SARJETAS", pts: [abs(sj.x, sj.y), abs(cx.c.x, cx.c.y)] }); }
    try { const res = await pedir("/api/topo/geometria-dxf", { ...CTX, nome: `${s.nome.replace(/[^\w-]+/g, "_")}_drenagem`, entidades: ent });
      mensagem(IDIOMA.t("Guardado {arquivo} (caixas e sarjetas com a cota de soleira, coletor e etiquetas). Use \"Abrir pasta\".", { arquivo: res.arquivo })); }
    catch (e) { mensagem(IDIOMA.t("Não foi possível exportar: ") + e.message, true); }
  }

  /* ---------------------------------------------------------------- DXF da planta (toda a drenagem) */
  async function exportarPlanta() {
    const cfg = (typeof REGRAS !== "undefined" && REGRAS?.config) || {}, h = ((+cfg.altura_texto_mm || 2) * (+cfg.escala || 500)) / 1000;
    const ent = [], rotLeg = (a) => { let g = (a * 180) / Math.PI; if (g > 90) g -= 180; if (g < -90) g += 180; return g; };
    for (const s of dren.sistemas) {
      const r = calc(s.id), val = s.tipo === "valeta", pts = s.caixas.map((c) => abs(c.x, c.y)); if (r?.recetora) pts.push(abs(r.recetora.x, r.recetora.y));
      ent.push({ tipo: "linha", camada: val ? "DRENAGEM_VALETA" : "DRENAGEM_COLETOR", pts });
      r.trocos.forEach((t, k) => {
        const a = pts[k], b = pts[k + 1]; if (!b) return; const az = Math.atan2(b[1] - a[1], b[0] - a[0]), ux = Math.cos(az), uy = Math.sin(az);
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], L = h * 1.2;   // seta no sentido do escoamento
        if (t.L > L * 3) ent.push({ tipo: "linha", camada: val ? "DRENAGEM_VALETA" : "DRENAGEM_COLETOR", pts: [[m[0] + ux * L, m[1] + uy * L], [m[0] - ux * L * 0.6 - uy * L * 0.5, m[1] - uy * L * 0.6 + ux * L * 0.5], [m[0] - ux * L * 0.6 + uy * L * 0.5, m[1] - uy * L * 0.6 - ux * L * 0.5], [m[0] + ux * L, m[1] + uy * L]] });
        const txt = `L=${t.L.toFixed(2)} i=${t.i.toFixed(2)}%${!val && t.dn ? ` DN${t.dn}` : ""}`;
        ent.push({ tipo: "texto", camada: "DRENAGEM_TEXTO", pos: [m[0] - uy * h * 1.2, m[1] + ux * h * 1.2], texto: txt, esc: 0.75, rot: rotLeg(az) });
      });
      s.caixas.forEach((c, k) => {
        const [E, N] = abs(c.x, c.y), rc = r.caixas[k];
        if (val) { if (k === 0 || k === s.caixas.length - 1) ent.push({ tipo: "texto", camada: "DRENAGEM_TEXTO", pos: [E, N + h * 1.3], texto: `${c.nome} F=${rc.soleira.toFixed(2)}`, esc: 0.7 }); return; }
        const q = h * 0.6;   // símbolo da caixa (quadrado) com o nome, a tampa e a soleira
        ent.push({ tipo: "linha", camada: "DRENAGEM_CAIXAS", pts: [[E - q, N - q], [E + q, N - q], [E + q, N + q], [E - q, N + q], [E - q, N - q]] });
        ent.push({ tipo: "texto", camada: "DRENAGEM_CAIXAS", pos: [E, N + q + h * 0.8], texto: c.nome, esc: 0.9 });
        ent.push({ tipo: "texto", camada: "DRENAGEM_COTAS", pos: [E, N - q - h * 0.7], texto: `T=${rc.tampa.toFixed(2)}`, esc: 0.65 });
        ent.push({ tipo: "texto", camada: "DRENAGEM_COTAS", pos: [E, N - q - h * 1.6], texto: `S=${rc.soleira.toFixed(2)}`, esc: 0.65 });
      });
    }
    for (const sj of dren.sarjetas) {
      const rs = calcSarjeta(sj), [E, N] = abs(sj.x, sj.y), cx = sj.liga ? caixaPorId(sj.liga.sistema, sj.liga.caixa) : null, a = h * 0.5, b = h * 0.3;
      ent.push({ tipo: "linha", camada: "DRENAGEM_SARJETAS", pts: [[E - a, N - b], [E + a, N - b], [E + a, N + b], [E - a, N + b], [E - a, N - b]] });
      ent.push({ tipo: "texto", camada: "DRENAGEM_SARJETAS", pos: [E, N + b + h * 0.7], texto: `${sj.nome} S=${rs.soleira.toFixed(2)}`, esc: 0.65 });
      if (cx) { const P = abs(cx.c.x, cx.c.y); ent.push({ tipo: "linha", camada: "DRENAGEM_SARJETAS", pts: [[E, N], P] });
        const az = Math.atan2(P[1] - N, P[0] - E); ent.push({ tipo: "texto", camada: "DRENAGEM_TEXTO", pos: [(E + P[0]) / 2, (N + P[1]) / 2], texto: `i=${rs.i.toFixed(1)}%`, esc: 0.6, rot: rotLeg(az) }); }
    }
    try { const res = await pedir("/api/topo/geometria-dxf", { ...CTX, nome: "drenagem_planta", entidades: ent });
      mensagem(IDIOMA.t("Guardado {arquivo}: toda a drenagem (coletores com setas, caixas com tampa e soleira, sarjetas, valetas e etiquetas). Use \"Abrir pasta\".", { arquivo: res.arquivo })); }
    catch (e) { mensagem(IDIOMA.t("Não foi possível exportar: ") + e.message, true); }
  }

  /* ---------------------------------------------------------------- gravar, carregar, desfazer */
  const dadosAnteriores = window.dadosSuperficie;
  window.dadosSuperficie = () => ({ ...dadosAnteriores(), drenagem: {
    opc: dren.opc,
    sistemas: dren.sistemas.map((s) => ({ ...s, caixas: s.caixas.map((c) => ({ ...c, x: c.x + S.ox, y: c.y + S.oy })) })),
    sarjetas: dren.sarjetas.map((q) => ({ ...q, x: q.x + S.ox, y: q.y + S.oy })) } });
  const carregarAnterior = window.carregarSuperficie;
  window.carregarSuperficie = (d) => {
    carregarAnterior(d);
    const dd = d?.drenagem || {};
    dren = { opc: { ...DG.OPC, ...(dd.opc || {}) },
             sistemas: (dd.sistemas || []).map((s) => ({ ...s, caixas: (s.caixas || []).map((c) => ({ ...c, x: c.x - S.ox, y: c.y - S.oy })) })),
             sarjetas: (dd.sarjetas || []).map((q) => ({ ...q, x: q.x - S.ox, y: q.y - S.oy })) };
    atual = null; memo = new Map(); painel();
  };
  window.DRENAGEM = { estado: () => structuredClone(dren), repor: (v) => { dren = structuredClone(v); if (atual && !sis(atual)) atual = null; memo = new Map(); painel(); desenhar(); },
                      lista: () => dren.sistemas, sarjetas: () => dren.sarjetas, calcular: (id) => calc(id), cota, atualizar: recalcular,
                      // para a coluna Propriedades: o coletor/valeta aberto, mudar e apagar
                      aberto: () => (atual ? sis(atual) || null : null),
                      mudarAberto: (fn) => { const s = atual ? sis(atual) : null; if (s) { fn(s); gravar(); } },
                      apagarAberto: () => {
                        const s = atual ? sis(atual) : null; if (!s) return;
                        dren.sistemas = dren.sistemas.filter((x) => x.id !== s.id);
                        for (const x of dren.sistemas) if (x.entrega?.sistema === s.id) delete x.entrega;
                        for (const q of dren.sarjetas) if (q.liga?.sistema === s.id) delete q.liga;
                        atual = null; ferramenta("cad:selecionar"); gravar();
                      } };

  const css = document.createElement("style");
  css.textContent = `#obra-drenagem .dn-tab { width: 100%; border-collapse: collapse; font-size: 12px; margin: 6px 0; }
    #obra-drenagem .dn-tab th { text-align: left; font-weight: 500; color: var(--suave); padding: 2px 3px; }
    #obra-drenagem .dn-tab td { padding: 2px 3px; } #obra-drenagem .dn-tab input { width: 64px; }
    #obra-drenagem .dn-troco td { color: var(--suave); padding-left: 14px; font-size: 11px; }
    #obra-drenagem .dn-grelha { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 8px; font-size: 12px; margin: 6px 0; }
    #obra-drenagem .dn-grelha label { margin: 0; }
    #obra-drenagem .obj { display: flex; gap: 4px; align-items: center; flex-wrap: nowrap; }
    #obra-drenagem .obj .nome { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    #obra-drenagem .obj input[type=color] { width: 22px; height: 20px; padding: 0; flex: none; border: 1px solid #3a434b; background: none; }
    #obra-drenagem .obj button { padding: 1px 6px; flex: none; }
    #obra-drenagem .dn-liga { width: 64px; }
    #obra-drenagem h4 { display: flex; justify-content: space-between; align-items: center; }
    #obra-drenagem h4 span:last-child { color: var(--suave); font-weight: 400; }
    #obra-drenagem .dn-rolar { overflow-x: auto; }
    #obra-drenagem .dn-pend { display: grid; gap: 4px; margin: 6px 0 8px; padding: 6px 8px; background: #242a30; border-radius: 6px; font-size: 12px; }
    #obra-drenagem .dn-leg { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: center; }
    #obra-drenagem .dn-leg span { display: inline-flex; gap: 4px; align-items: center; }
    #obra-drenagem .dn-leg i { width: 12px; height: 4px; border-radius: 2px; display: inline-block; }
    #obra-drenagem .dn-leg input { width: 34px; padding: 1px 3px; } #obra-drenagem .dn-tab select { font-size: 11px; }`;
  document.head.appendChild(css);
  painel();
})();
