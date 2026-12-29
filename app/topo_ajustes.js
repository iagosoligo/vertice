// topo_ajustes.js — Obra → Ajustes: edições de pormenor por cima da obra paramétrica.
// Para já: o perfil de uma linha da estrada (lancil, bordo, valeta…): pontos de controlo { d, dz } ao longo da estrada; entre
// o primeiro e o último, a linha sobe/desce dz (interpolado); fora deles, fica como está. O ajuste entra no cálculo da secção
// (seccao_geo: ctx.ajustes): o ponto da linha sobe/desce, o que está para fora vai atrás (o talude recalcula-se) e o pavimento
// entre o eixo e a linha inclina-se. Assim chega à superfície, às linhas, às ligações, às rotundas, à drenagem e aos perfis.
(function () {
  "use strict";
  const G = window.ESTRADA_GEO;
  const fmt = (v, c = 2) => (isFinite(v) ? Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c }) : "—");
  const num = (t) => (String(t).trim() === "" ? null : parseFloat(String(t).replace(",", ".")));
  const pkTxt = (d) => { const v = Math.max(0, d); return `${Math.floor(v / 1000)}+${(v % 1000).toFixed(2).padStart(6, "0")}`; };
  let ajustes = [], aberto = null, versao = 1, semAjustes = false, iMin = 0.5;
  const est = (id) => { const a = window.ESTRADAS?.atual?.(); return a?.id === id ? a : (window.ESTRADAS?.lista?.() || []).find((e) => e.id === id); };
  const ladoTxt = (l) => (l > 0 ? "direita" : "esquerda");

  /* ---------------------------------------------------------------- o que o cálculo das secções pede */
  function em(e, d) {
    if (semAjustes || !ajustes.length) return null;
    const out = [];
    for (const a of ajustes) {
      if (a.ativo === false || a.alvo?.estrada !== e.id || a.pts.length < 2) continue;
      const P = a.pts; if (d < P[0].d || d > P[P.length - 1].d) continue;
      let dz = 0;
      for (let i = 1; i < P.length; i++) if (d <= P[i].d) { const f = (d - P[i - 1].d) / ((P[i].d - P[i - 1].d) || 1); dz = P[i - 1].dz + f * (P[i].dz - P[i - 1].dz); break; }
      if (Math.abs(dz) > 1e-9) out.push({ codigo: a.alvo.codigo, sg: a.alvo.lado, dz });
    }
    return out.length ? out : null;
  }

  /* ---------------------------------------------------------------- pontos de controlo das rotundas e ligações */
  // ajuste { tipo: "ponto", alvo: { tipo: "rotunda"|"ligacao", id }, x, y (relativos ao centro / ao cruzamento), dz, raio }:
  // Δz com influência suave (máxima no ponto, zero no raio); vários pontos juntam-se por média pesada
  function campo(tipo, id, x, y) {
    if (semAjustes) return 0;
    let sz = 0, sw = 0;
    for (const a of ajustes) {
      if (a.ativo === false || a.tipo !== "ponto" || a.alvo.tipo !== tipo || a.alvo.id !== id) continue;
      const R = +a.raio || 10, d = Math.hypot(x - a.x, y - a.y); if (d >= R) continue;
      const f = (1 - (d / R) ** 2) ** 2; sz += f * a.dz; sw += f;
    }
    return sw > 1 ? sz / sw : sz;
  }
  const nomeObra = (o) => (o.tipo === "rotunda" ? window.ROTUNDAS?.lista?.().find((r) => r.id === o.id)?.nome : window.LIGACOES?.lista?.().find((l) => l.id === o.id)?.nome) || `${o.tipo} apagada`;
  // põe a peça à cota zNova no ponto (x, y relativos): acerta o ponto de controlo aí (cria-o) até o campo dar a diferença pedida
  function porCotaObra(o, zAtual, zNova) {
    const alvoDz = campo(o.tipo, o.id, o.rx, o.ry) + (zNova - zAtual);
    let a = ajustes.find((x) => x.tipo === "ponto" && x.alvo.tipo === o.tipo && x.alvo.id === o.id && Math.hypot(x.x - o.rx, x.y - o.ry) < 0.3);
    if (!a) { a = { id: "ap" + Date.now().toString(36) + Math.random().toString(36).slice(2, 4), tipo: "ponto", ativo: true, alvo: { tipo: o.tipo, id: o.id }, x: o.rx, y: o.ry, dz: 0, raio: 10 }; ajustes.push(a); }
    for (let it = 0; it < 6; it++) { const c = campo(o.tipo, o.id, o.rx, o.ry); if (Math.abs(c - alvoDz) < 1e-4) break; a.dz += alvoDz - c; }
    return a;
  }

  /* ---------------------------------------------------------------- a linha (original e ajustada) */
  // pontos da linha [x, y, z, d], por ordem de d (sem ajustes: original; com: ajustada)
  const cacheLinhas = new Map();
  function linhaDe(a, original) {
    const e = est(a.alvo.estrada); if (!e || !window.SECCAO?.linhasEstrada) return [];
    const chave = JSON.stringify([e, a.alvo, window.ROTUNDAS?.lista?.(), window.LIGACOES?.lista?.(), S.tri.length, original ? 0 : versao]);
    const k = a.id + (original ? "|o" : "|a"), c = cacheLinhas.get(k); if (c && c.chave === chave) return c.L;
    semAjustes = !!original;
    let L = [];
    try { L = window.SECCAO.linhasEstrada(e).filter((l) => l.codigo === a.alvo.codigo && l.lado === a.alvo.lado).flatMap((l) => l.pts); }
    finally { semAjustes = false; }
    L.sort((p, q) => p[3] - q[3]); cacheLinhas.set(k, { chave, L }); return L;
  }
  const interp = (L, d, k) => { if (!L.length) return NaN; if (d <= L[0][3]) return L[0][k]; for (let i = 1; i < L.length; i++) if (d <= L[i][3]) { const f = (d - L[i - 1][3]) / ((L[i][3] - L[i - 1][3]) || 1); return L[i - 1][k] + f * (L[i][k] - L[i - 1][k]); } return L[L.length - 1][k]; };
  // comprimento horizontal ao longo da própria linha entre d0 e d1 (a linha não é o eixo: nas curvas difere)
  function comprimentoLinha(L, d0, d1) {
    const pts = [[interp(L, d0, 0), interp(L, d0, 1)], ...L.filter((p) => p[3] > d0 && p[3] < d1).map((p) => [p[0], p[1]]), [interp(L, d1, 0), interp(L, d1, 1)]];
    let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s;
  }

  /* ---------------------------------------------------------------- escolher uma linha no mapa */
  let escolha = null;   // várias linhas no mesmo sítio (ex.: bordo e lancil na mesma vertical): o painel pergunta qual
  function linhasEm(sx, sy) {
    const cands = [];
    for (const e of window.ESTRADAS?.lista?.() || []) {
      if (e.visivel === false || !window.SECCAO?.temSeccao?.(e)) continue;
      for (const l of window.SECCAO.linhasPlanta(e)) for (let i = 1; i < l.pts.length; i++) {
        const [ax, ay] = paraEcra(l.pts[i - 1][0], l.pts[i - 1][1]), [bx, by] = paraEcra(l.pts[i][0], l.pts[i][1]);
        const vx = bx - ax, vy = by - ay, t = Math.max(0, Math.min(1, ((sx - ax) * vx + (sy - ay) * vy) / (vx * vx + vy * vy || 1))), d = Math.hypot(ax + t * vx - sx, ay + t * vy - sy);
        if (d < 10) cands.push({ e, codigo: l.codigo, lado: l.lado, d: l.pts[i - 1][3] + t * (l.pts[i][3] - l.pts[i - 1][3]), dist: d });
      }
    }
    if (!cands.length) return [];
    const dmin = Math.min(...cands.map((c) => c.dist)), vistos = new Set();
    return cands.filter((c) => c.dist <= dmin + 1.5).sort((a, b) => a.dist - b.dist).filter((c) => { const k = `${c.e.id}|${c.codigo}|${c.lado}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
  }
  cv.addEventListener("click", (e) => {
    if (S.ferr !== "aj:linha") return;
    e.stopImmediatePropagation(); e.preventDefault();
    const r = cv.getBoundingClientRect(), ms = linhasEm(e.clientX - r.left, e.clientY - r.top);
    if (!ms.length) { mensagem(IDIOMA.t("Clique em cima de uma linha de uma estrada (lancil, bordo, valeta…)."), true); return; }
    if (ms.length > 1) { escolha = ms; ferramenta("cad:selecionar"); painel(); mensagem(IDIOMA.t("Há várias linhas nesse sítio: escolha no painel qual quer editar.")); return; }
    criarAjuste(ms[0]);
  }, true);
  function criarAjuste(m) {
    escolha = null;
    const geo = G.diretriz(m.e.pis, m.e.pk0), Lt = geo.erro ? m.d + 15 : geo.comprimento;
    let a = ajustes.find((x) => x.alvo.estrada === m.e.id && x.alvo.codigo === m.codigo && x.alvo.lado === m.lado);
    if (a) {   // já há ajuste nesta linha: acrescenta um ponto de controlo aqui (se estiver fora, alarga)
      if (!a.pts.some((p) => Math.abs(p.d - m.d) < 0.5)) { a.pts.push({ d: m.d, dz: em(m.e, m.d)?.find((q) => q.codigo === m.codigo && q.sg === m.lado)?.dz || 0 }); a.pts.sort((p, q) => p.d - q.d); }
    } else {
      a = { id: "aj" + Date.now().toString(36), tipo: "perfil_linha", ativo: true, alvo: { estrada: m.e.id, codigo: m.codigo, lado: m.lado },
            pts: [{ d: Math.max(0, m.d - 15), dz: 0 }, { d: m.d, dz: 0 }, { d: Math.min(Lt, m.d + 15), dz: 0 }] };
      ajustes.push(a);
    }
    aberto = a.id; ferramenta("cad:selecionar"); mudou();
    mensagem(IDIOMA.t("{nome} · {codigo} ({lado}): ajuste o perfil no painel (arraste os pontos no gráfico ou escreva cotas e pendentes). As pontas com Δz = 0 fazem a transição.", { nome: m.e.nome, codigo: m.codigo, lado: ladoTxt(m.lado) }));
  }
  window.MENSAGENS_ANALISE = { ...(window.MENSAGENS_ANALISE || {}), "aj:linha": IDIOMA.t("Clique numa linha de uma estrada (lancil, bordo, valeta…) para editar o perfil dela.") };

  /* ---------------------------------------------------------------- ver e editar cotas e pendentes da obra */
  let ver = false, alvos = { pts: [], segs: [] }, sel = null;
  const dzEm = (a, d) => { const P = a.pts; if (!P.length || d < P[0].d || d > P[P.length - 1].d) return 0;
    for (let i = 1; i < P.length; i++) if (d <= P[i].d) { const f = (d - P[i - 1].d) / ((P[i].d - P[i - 1].d) || 1); return P[i - 1].dz + f * (P[i].dz - P[i - 1].dz); } return 0; };
  // põe a linha (estrada, código, lado) à cota z no ponto d: ponto de controlo no ajuste dessa linha (cria-o se preciso),
  // com transição de 15 m para os lados quando o ponto fica fora do que já estava ajustado
  function porCota(e, codigo, lado, d, zAtual, zNova) {
    let a = ajustes.find((x) => x.alvo.estrada === e.id && x.alvo.codigo === codigo && x.alvo.lado === lado);
    const L = G.diretriz(e.pis, e.pk0).comprimento || d + 15;
    if (!a) { a = { id: "aj" + Date.now().toString(36) + Math.random().toString(36).slice(2, 4), tipo: "perfil_linha", ativo: true, alvo: { estrada: e.id, codigo, lado }, pts: [] }; ajustes.push(a); }
    const dz = dzEm(a, d) + (zNova - zAtual), P = a.pts;
    const k = P.findIndex((p) => Math.abs(p.d - d) < 0.05);
    if (k >= 0) P[k].dz = dz; else P.push({ d, dz });
    if (!P.some((p) => p.d < d - 0.05)) P.push({ d: Math.max(0, d - 15), dz: 0 });
    if (!P.some((p) => p.d > d + 0.05)) P.push({ d: Math.min(L, d + 15), dz: 0 });
    P.sort((p, q) => p.d - q.d); return a;
  }
  function amostrarVista() {   // só o pavimento: bordos e eixo, pontos espaçados no ecrã (≥ 70 px), e transversais
    alvos = { pts: [], segs: [], trans: [] };
    for (const e of window.ESTRADAS?.lista?.() || []) {
      if (e.visivel === false || !window.SECCAO?.temSeccao?.(e)) continue;
      const bordos = window.SECCAO.linhasPlanta(e).filter((l) => /^BORDO_(FAIXA|BERMA)/.test(l.codigo));
      // o bordo do pavimento de cada lado: o mais exterior (berma, se houver)
      const exterior = (lado) => { const ls = bordos.filter((l) => l.lado === lado); return ls.some((l) => l.codigo.startsWith("BORDO_BERMA")) ? ls.filter((l) => l.codigo.startsWith("BORDO_BERMA")) : ls; };
      const linhas = [...exterior(-1), ...exterior(1)];
      // o eixo, nas mesmas distâncias (cota da rasante)
      const geo = G.diretriz(e.pis, e.pk0), ras = geo.erro ? null : G.rasante(e.pivs, geo.comprimento);
      if (ras && !ras.erro && linhas[0]) {
        const ds = [...new Set(linhas.flatMap((l) => l.pts.map((p) => +p[3].toFixed(3))))].sort((a, b) => a - b);
        linhas.push({ codigo: "EIXO", lado: 0, pts: ds.map((d) => { const q = G.avaliarDiretriz(geo.els, d); return [q.xy[0], q.xy[1], ras.cota(d), d]; }) });
      }
      for (const l of linhas) {
        const kept = []; let ult = null;
        l.pts.forEach((p, i) => { const sp = paraEcra(p[0], p[1]); if (!ult || i === l.pts.length - 1 && Math.hypot(sp[0] - ult[0], sp[1] - ult[1]) > 25 || Math.hypot(sp[0] - ult[0], sp[1] - ult[1]) >= 70) { kept.push({ p, i }); ult = sp; } });
        kept.forEach((q, j) => {
          alvos.pts.push({ e, codigo: l.codigo, lado: l.lado, d: q.p[3], x: q.p[0], y: q.p[1], z: q.p[2], eixo: l.codigo === "EIXO" });
          if (j) { const a = kept[j - 1]; let Lh = 0; for (let t = a.i + 1; t <= q.i; t++) Lh += Math.hypot(l.pts[t][0] - l.pts[t - 1][0], l.pts[t][1] - l.pts[t - 1][1]);
            alvos.segs.push({ e, codigo: l.codigo, lado: l.lado, a: alvos.pts[alvos.pts.length - 2], b: alvos.pts[alvos.pts.length - 1], L: Lh, eixo: l.codigo === "EIXO" }); }
        });
      }
      // transversais: em cada ponto do eixo, até ao bordo de cada lado (na mesma distância)
      for (const q of alvos.pts.filter((p) => p.eixo && p.e === e)) for (const lado of [-1, 1]) {
        const ls = linhas.filter((l) => l.lado === lado); let pb = null;
        for (const l of ls) for (const p of l.pts) if (Math.abs(p[3] - q.d) < 0.02) { pb = { p, codigo: l.codigo }; break; }
        if (!pb) continue;
        const dist = Math.hypot(pb.p[0] - q.x, pb.p[1] - q.y);
        alvos.trans.push({ e, lado, d: q.d, eixoP: q, bordo: { e, codigo: pb.codigo, lado, d: q.d, x: pb.p[0], y: pb.p[1], z: pb.p[2] }, dist });
      }
    }
  }
  function desenharVista() {
    if (!ver) return;
    amostrarVista();
    const ocup = new Set(), livre = (x, y) => { const k = Math.floor(x / 46) + "," + Math.floor(y / 15); if (ocup.has(k)) return false; ocup.add(k); return true; };   // números só onde há espaço
    ctx.save(); ctx.font = "10px Segoe UI, Arial"; ctx.textBaseline = "middle";
    for (const s2 of alvos.segs) {
      const [ax, ay] = paraEcra(s2.a.x, s2.a.y), [bx, by] = paraEcra(s2.b.x, s2.b.y), i = s2.L > 1e-6 ? ((s2.b.z - s2.a.z) / s2.L) * 100 : NaN;
      let an = Math.atan2(by - ay, bx - ax); if (an > Math.PI / 2) an -= Math.PI; if (an < -Math.PI / 2) an += Math.PI;
      const ehSel = sel?.tipo === "seg" && sel.s === s2;
      if (!ehSel && !livre((ax + bx) / 2, (ay + by) / 2)) continue;
      ctx.save(); ctx.translate((ax + bx) / 2, (ay + by) / 2); ctx.rotate(an); ctx.textAlign = "center";
      const t = `${fmt(i, 2)} %`; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.9)"; ctx.strokeText(t, 0, -7);
      ctx.fillStyle = ehSel ? "#f2c200" : Math.abs(i) < iMin ? "#ff8a8a" : "#81c784"; ctx.fillText(t, 0, -7); ctx.restore();
    }
    // rotundas e ligações (só para ver): cotas e pendentes ao longo dos bordos e, nas rotundas, transversais do anel
    const rotulo = (txt, x, y, cor, an = 0) => { if (!livre(x, y)) return; ctx.save(); ctx.translate(x, y); ctx.rotate(an); ctx.textAlign = "center"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.9)"; ctx.strokeText(txt, 0, 0); ctx.fillStyle = cor; ctx.fillText(txt, 0, 0); ctx.restore(); };
    const ang = (ax, ay, bx, by) => { let a = Math.atan2(by - ay, bx - ax); if (a > Math.PI / 2) a -= Math.PI; if (a < -Math.PI / 2) a += Math.PI; return a; };
    const contorno = (P, fechado, obra) => {   // obra: { tipo, id, ox, oy } (origem para as coordenadas relativas)
      const kept = []; let ult = null;
      P.forEach((p) => { const sp = paraEcra(p[0], p[1]); if (!ult || Math.hypot(sp[0] - ult[0], sp[1] - ult[1]) >= 70) { kept.push(p); ult = sp; } });
      if (fechado && kept.length > 2) kept.push(kept[0]);
      const alvo = (p) => ({ x: p[0], y: p[1], z: p[2], obra: { tipo: obra.tipo, id: obra.id, rx: p[0] - obra.ox, ry: p[1] - obra.oy } });
      kept.forEach((p, j) => {
        const q = alvo(p); if (!(fechado && j === kept.length - 1)) alvos.pts.push(q);
        if (j) alvos.segs.push({ obra: true, a: alvo(kept[j - 1]), b: q, L: Math.hypot(p[0] - kept[j - 1][0], p[1] - kept[j - 1][1]) });
        const [x, y] = paraEcra(p[0], p[1]); ctx.fillStyle = "#e6e8ea"; ctx.beginPath(); ctx.arc(x, y, 2.5, 0, 2 * Math.PI); ctx.fill(); rotulo(fmt(p[2], 2), x + 20, y + 7, "#9fd3ff");
        if (j) { const a = kept[j - 1], L = Math.hypot(p[0] - a[0], p[1] - a[1]), i = L > 1e-6 ? ((p[2] - a[2]) / L) * 100 : NaN, [ax, ay] = paraEcra(a[0], a[1]);
          rotulo(`${fmt(i, 2)} %`, (ax + x) / 2, (ay + y) / 2 - 7, Math.abs(i) < iMin ? "#ff8a8a" : "#81c784", ang(ax, ay, x, y)); } });
      return kept;
    };
    for (const r of window.ROTUNDAS?.lista?.() || []) {
      if (r.visivel === false) continue; const c = window.ROTUNDAS.cotasVista?.(r); if (!c) continue;
      const ob = { tipo: "rotunda", id: r.id, ox: c.centro[0], oy: c.centro[1] };
      contorno(c.ext, true, ob); const ki = contorno(c.int, true, ob);
      for (const p of ki) {   // transversal: do anel interior ao bordo exterior, na direção do centro
        const ux = p[0] - c.centro[0], uy = p[1] - c.centro[1], ul = Math.hypot(ux, uy) || 1; let best = null, bd = -Infinity;
        for (const q of c.ext) { const vx = q[0] - p[0], vy = q[1] - p[1], al = (vx * ux + vy * uy) / ul, la = Math.abs((vx * uy - vy * ux) / ul); const sc = -la + (al > 0 ? 0 : -1e6); if (sc > bd) { bd = sc; best = q; } }
        if (!best) continue; const [ax, ay] = paraEcra(p[0], p[1]), [bx, by] = paraEcra(best[0], best[1]), L = Math.hypot(best[0] - p[0], best[1] - p[1]), i = L > 1e-6 ? ((best[2] - p[2]) / L) * 100 : NaN;
        ctx.strokeStyle = "rgba(255,107,107,.75)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
        alvos.trans.push({ obra: true, eixoP: { x: p[0], y: p[1], z: p[2] }, bordo: { x: best[0], y: best[1], z: best[2], obra: { ...ob, rx: best[0] - ob.ox, ry: best[1] - ob.oy } }, dist: L });
        const an = ang(ax, ay, bx, by); rotulo(`${fmt(L, 3)} m`, (ax + bx) / 2, (ay + by) / 2 - 7, "#e6e8ea", an); rotulo(`${fmt(i, 2)} %`, (ax + bx) / 2 + 1, (ay + by) / 2 + 7, "#e6e8ea", an);
      }
    }
    for (const lg of window.LIGACOES?.lista?.() || []) {
      if (lg.visivel === false) continue; let a = null; try { a = window.LIGACOES.analisar(lg); } catch (e) { a = null; } if (!a || a.erro) continue;
      for (const b of a.bracos) contorno(b.pol.map((p, k) => [p[0], p[1], b.z[k]]), true, { tipo: "ligacao", id: lg.id, ox: a.X[0], oy: a.X[1] });
    }
    for (const t of alvos.trans) {
      const [ax, ay] = paraEcra(t.eixoP.x, t.eixoP.y), [bx, by] = paraEcra(t.bordo.x, t.bordo.y), ehSel = sel?.tipo === "trans" && sel.t === t;
      ctx.strokeStyle = ehSel ? "#f2c200" : "rgba(255,107,107,.75)"; ctx.lineWidth = ehSel ? 2 : 1; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      if (!ehSel && !livre((ax + bx) / 2, (ay + by) / 2)) continue;
      const i = t.dist > 1e-6 ? ((t.bordo.z - t.eixoP.z) / t.dist) * 100 : NaN;
      let an = Math.atan2(by - ay, bx - ax); if (an > Math.PI / 2) an -= Math.PI; if (an < -Math.PI / 2) an += Math.PI;
      ctx.save(); ctx.translate((ax + bx) / 2, (ay + by) / 2); ctx.rotate(an); ctx.textAlign = "center"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.9)";
      for (const [txt, dy] of [[`${fmt(t.dist, 3)} m`, -7], [`${fmt(i, 2)} %`, 7]]) { ctx.strokeText(txt, 0, dy); ctx.fillStyle = ehSel ? "#f2c200" : "#e6e8ea"; ctx.fillText(txt, 0, dy); }
      ctx.restore();
    }
    for (const q of alvos.pts) {
      const [x, y] = paraEcra(q.x, q.y), ehSel = sel?.tipo === "pt" && sel.q.codigo === q.codigo && sel.q.lado === q.lado && Math.abs(sel.q.d - q.d) < 0.05 && sel.q.e === q.e;
      ctx.fillStyle = ehSel ? "#f2c200" : "#e6e8ea"; ctx.beginPath(); ctx.arc(x, y, ehSel ? 4 : 2.5, 0, 2 * Math.PI); ctx.fill();
      if (!ehSel && !livre(x + 20, y + 7)) continue;
      ctx.textAlign = "left"; const t = fmt(q.z, 2); ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.9)"; ctx.strokeText(t, x + 5, y + 7); ctx.fillStyle = ehSel ? "#f2c200" : "#9fd3ff"; ctx.fillText(t, x + 5, y + 7);
    }
    ctx.restore();
  }
  cv.addEventListener("click", (e) => {
    if (S.ferr !== "aj:editar") return;
    e.stopImmediatePropagation(); e.preventDefault();
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    let melhor = null, dm = 9;
    for (const q of alvos.pts) { if (q.eixo) continue; const [x, y] = paraEcra(q.x, q.y), d = Math.hypot(x - sx, y - sy); if (d < dm) { dm = d; melhor = { tipo: "pt", q }; } }
    if (!melhor) { dm = 7; for (const t of alvos.trans) { const [ax, ay] = paraEcra(t.eixoP.x, t.eixoP.y), [bx, by] = paraEcra(t.bordo.x, t.bordo.y), vx = bx - ax, vy = by - ay;
      const u = Math.max(0, Math.min(1, ((sx - ax) * vx + (sy - ay) * vy) / (vx * vx + vy * vy || 1))), d = Math.hypot(ax + u * vx - sx, ay + u * vy - sy); if (d < dm && u > 0.15 && u < 0.85) { dm = d; melhor = { tipo: "trans", t }; } } }
    if (!melhor) { dm = 7; for (const s2 of alvos.segs) { if (s2.eixo) continue; const [ax, ay] = paraEcra(s2.a.x, s2.a.y), [bx, by] = paraEcra(s2.b.x, s2.b.y), vx = bx - ax, vy = by - ay;
      const t = Math.max(0, Math.min(1, ((sx - ax) * vx + (sy - ay) * vy) / (vx * vx + vy * vy || 1))), d = Math.hypot(ax + t * vx - sx, ay + t * vy - sy); if (d < dm) { dm = d; melhor = { tipo: "seg", s: s2 }; } } }
    sel = melhor; painel(); desenhar();
    if (!melhor) mensagem(IDIOMA.t("Clique num ponto (cota) ou num troço (pendente) das linhas da obra."));
  }, true);
  window.MENSAGENS_ANALISE["aj:editar"] = IDIOMA.t("Clique num ponto para mudar a cota, ou num troço para mudar a pendente. Os números são das linhas da obra (lancil, bordos, valetas…).");
  function editorSel() {
    if (!ver || !sel) return "";
    const pk = (q) => pkTxt(q.d + (q.e.pk0 || 0));
    const ob = sel.tipo === "pt" ? sel.q.obra : sel.tipo === "seg" && sel.s.obra ? sel.s.b.obra : sel.tipo === "trans" && sel.t.obra ? sel.t.bordo.obra : null;
    if (ob) {
      const t1 = `<b>${escapar(nomeObra(ob))}</b>`, bot = `<div class="grupo-botoes"><button class="principal" id="aj-vok">${IDIOMA.t("Aplicar")}</button><button id="aj-vx">${IDIOMA.t("Fechar")}</button></div>`;
      const nota = `<p class="nota">${IDIOMA.t("Fica um ponto de controlo com 10 m de influência (afinável em Ajustes → ✎): a peça muda aí e esbate-se até ao raio.")}</p>`;
      if (sel.tipo === "pt") return `<div class="sel">${t1} <span class="nota">${IDIOMA.t("ponto")}</span><label style="margin:0">${IDIOMA.t("Cota")}<input id="aj-vz" value="${sel.q.z.toFixed(3)}"></label>${bot}${nota}</div>`;
      if (sel.tipo === "trans") { const t = sel.t, i = t.dist > 1e-6 ? ((t.bordo.z - t.eixoP.z) / t.dist) * 100 : 0;
        return `<div class="sel">${t1} <span class="nota">${IDIOMA.t("transversal: anel {z} → bordo {z2} · {dist} m", { z: fmt(t.eixoP.z, 3), z2: fmt(t.bordo.z, 3), dist: fmt(t.dist, 3) })}</span><label style="margin:0">${IDIOMA.t("Inclinação (%)")}<input id="aj-vt" value="${i.toFixed(2)}"></label>${bot}<p class="nota">${IDIOMA.t("Muda a cota do bordo exterior.")}</p></div>`; }
      const s2 = sel.s, i = s2.L > 1e-6 ? ((s2.b.z - s2.a.z) / s2.L) * 100 : 0;
      return `<div class="sel">${t1} <span class="nota">${IDIOMA.t("troço {z} → {z2} · {L} m", { z: fmt(s2.a.z, 3), z2: fmt(s2.b.z, 3), L: fmt(s2.L, 2) })}</span><label style="margin:0">${IDIOMA.t("Pendente (%)")}<input id="aj-vi" value="${i.toFixed(2)}"></label>
        <label style="margin:0">${IDIOMA.t("Recalcular")}<select id="aj-vqual"><option value="fim">${IDIOMA.t("a cota do ponto final")}</option><option value="ini">${IDIOMA.t("a cota do ponto inicial")}</option></select></label>${bot}${nota}</div>`;
    }
    if (sel.tipo === "pt") { const q = sel.q;
      return `<div class="sel"><b>${IDIOMA.t("{nome} · {codigo} ({lado}) · PK {q}", { nome: escapar(q.e.nome), codigo: escapar(q.codigo), lado: ladoTxt(q.lado), q: pk(q) })}</b>
        <label style="margin:0">${IDIOMA.t("Cota")}<input id="aj-vz" value="${q.z.toFixed(3)}"></label>
        <div class="grupo-botoes"><button class="principal" id="aj-vok">${IDIOMA.t("Aplicar")}</button><button id="aj-vx">${IDIOMA.t("Fechar")}</button></div>
        <p class="nota">${IDIOMA.t("A linha passa por esta cota com transição de 15 m para os lados (ajustável em Ajustes → ✎).")}</p></div>`; }
    if (sel.tipo === "trans") { const t = sel.t, i = t.dist > 1e-6 ? ((t.bordo.z - t.eixoP.z) / t.dist) * 100 : 0;
      return `<div class="sel"><b>${IDIOMA.t("{nome} · transversal {lado} · PK {eixoP}", { nome: escapar(t.e.nome), lado: ladoTxt(t.lado), eixoP: pk(t.eixoP) })}</b>
        <span class="nota">${IDIOMA.t("Eixo {z} → {codigo} {z2} · {dist} m", { z: fmt(t.eixoP.z, 3), codigo: escapar(t.bordo.codigo), z2: fmt(t.bordo.z, 3), dist: fmt(t.dist, 3) })}</span>
        <label style="margin:0">${IDIOMA.t("Inclinação (%)")}<input id="aj-vt" value="${i.toFixed(2)}"></label>
        <div class="grupo-botoes"><button class="principal" id="aj-vok">${IDIOMA.t("Aplicar")}</button><button id="aj-vx">${IDIOMA.t("Fechar")}</button></div>
        <p class="nota">${IDIOMA.t("Muda a cota do bordo (o eixo segue a rasante).")}</p></div>`; }
    const s2 = sel.s, i = s2.L > 1e-6 ? ((s2.b.z - s2.a.z) / s2.L) * 100 : 0;
    return `<div class="sel"><b>${escapar(s2.e.nome)} · ${escapar(s2.codigo)} (${ladoTxt(s2.lado)})</b>
      <span class="nota">${IDIOMA.t("PK {a} ({z}) → PK {b} ({z2}) · {L} m", { a: pk(s2.a), z: fmt(s2.a.z, 3), b: pk(s2.b), z2: fmt(s2.b.z, 3), L: fmt(s2.L, 2) })}</span>
      <label style="margin:0">${IDIOMA.t("Pendente (%)")}<input id="aj-vi" value="${i.toFixed(2)}"></label>
      <label style="margin:0">${IDIOMA.t("Recalcular")}<select id="aj-vqual"><option value="fim">${IDIOMA.t("a cota do ponto final")}</option><option value="ini">${IDIOMA.t("a cota do ponto inicial")}</option></select></label>
      <div class="grupo-botoes"><button class="principal" id="aj-vok">${IDIOMA.t("Aplicar")}</button><button id="aj-vx">${IDIOMA.t("Fechar")}</button></div></div>`;
  }
  function ligarSel() {
    const $c = (q) => caixa.querySelector(q), ok = $c("#aj-vok"); if (!ok) return;
    $c("#aj-vx").onclick = () => { sel = null; painel(); desenhar(); };
    ok.onclick = () => {
      const ob = sel.tipo === "pt" ? sel.q.obra : sel.tipo === "seg" && sel.s.obra ? true : sel.tipo === "trans" && sel.t.obra ? true : null;
      if (ob) {
        if (sel.tipo === "pt") { const v = num($c("#aj-vz").value); if (v === null || !isFinite(v)) return; porCotaObra(sel.q.obra, sel.q.z, v); mensagem(IDIOMA.t("Cota {v} em {obra}.", { v: fmt(v, 3), obra: nomeObra(sel.q.obra) })); }
        else if (sel.tipo === "trans") { const v = num($c("#aj-vt").value); if (v === null || !isFinite(v)) return; const t = sel.t, zN = t.eixoP.z + (v / 100) * t.dist; porCotaObra(t.bordo.obra, t.bordo.z, zN); mensagem(IDIOMA.t("Transversal a {v} %: bordo a {zN}.", { v: fmt(v, 2), zN: fmt(zN, 3) })); }
        else { const v = num($c("#aj-vi").value); if (v === null || !isFinite(v)) return; const s2 = sel.s, fim = $c("#aj-vqual").value === "fim";
          const fixo = fim ? s2.a : s2.b, movel = fim ? s2.b : s2.a, zN = fim ? s2.a.z + (v / 100) * s2.L : s2.b.z - (v / 100) * s2.L;
          porCotaObra(fixo.obra, fixo.z, fixo.z); porCotaObra(movel.obra, movel.z, zN); mensagem(fim ? IDIOMA.t("Pendente {v} %: ponto final a {z}.", { v: fmt(v, 2), z: fmt(zN, 3) }) : IDIOMA.t("Pendente {v} %: ponto inicial a {z}.", { v: fmt(v, 2), z: fmt(zN, 3) })); }
        sel = null; mudou(); return;
      }
      if (sel.tipo === "trans") { const v = num($c("#aj-vt").value); if (v === null || !isFinite(v)) return; const t = sel.t, b = t.bordo, zN = t.eixoP.z + (v / 100) * t.dist;
        porCota(b.e, b.codigo, b.lado, b.d, b.z, zN); mensagem(IDIOMA.t("Transversal {lado} a {v} %: {codigo} passa a {zN}.", { lado: ladoTxt(t.lado), v: fmt(v, 2), codigo: b.codigo, zN: fmt(zN, 3) })); }
      else if (sel.tipo === "pt") { const v = num($c("#aj-vz").value); if (v === null || !isFinite(v)) return; const q = sel.q;
        porCota(q.e, q.codigo, q.lado, q.d, q.z, v); mensagem(IDIOMA.t("Cota {v} em {codigo}, PK {n}.", { v: fmt(v, 3), codigo: q.codigo, n: pkTxt(q.d + (q.e.pk0 || 0)) })); }
      else { const v = num($c("#aj-vi").value); if (v === null || !isFinite(v)) return; const s2 = sel.s, fim = $c("#aj-vqual").value === "fim";
        const fixo = fim ? s2.a : s2.b, movel = fim ? s2.b : s2.a, zN = fim ? s2.a.z + (v / 100) * s2.L : s2.b.z - (v / 100) * s2.L;
        porCota(s2.e, s2.codigo, s2.lado, fixo.d, fixo.z, fixo.z);   // o ponto que fica: preso à cota atual
        porCota(s2.e, s2.codigo, s2.lado, movel.d, movel.z, zN);
        mensagem(fim ? IDIOMA.t("Pendente {v} % em {codigo}: ponto final passa a {z}.", { v: fmt(v, 2), codigo: s2.codigo, z: fmt(zN, 3) }) : IDIOMA.t("Pendente {v} % em {codigo}: ponto inicial passa a {z}.", { v: fmt(v, 2), codigo: s2.codigo, z: fmt(zN, 3) })); }
      sel = null; mudou();
    };
  }

  /* ---------------------------------------------------------------- realce no mapa */
  // centro da rotunda ou cruzamento da ligação a que o ponto de controlo está preso (as coordenadas dele são relativas)
  const cacheOrigem = new Map();
  function origemPonto(a) {
    if (a.alvo.tipo === "rotunda") return window.ROTUNDAS?.lista?.().find((x) => x.id === a.alvo.id)?.centro || null;
    const l = window.LIGACOES?.lista?.().find((x) => x.id === a.alvo.id); if (!l) return null;
    const chave = JSON.stringify([l, window.ESTRADAS?.lista?.()]), c = cacheOrigem.get(a.alvo.id);
    if (c && c.chave === chave) return c.o;
    let o = null; try { const an = window.LIGACOES.analisar(l, false); if (an && !an.erro) o = an.X; } catch (e) {}
    cacheOrigem.set(a.alvo.id, { chave, o }); return o;
  }
  function desenharAjustes(traco) {
    for (const a of ajustes) {
      if (a.ativo === false) continue;
      if (a.tipo === "ponto") {   // ponto de controlo: marcador e círculo de influência (relativos à peça)
        const o = origemPonto(a);
        if (!o || arrPlanta?.a === a) continue;   // em arrasto: desenhado por cima (desenharArrastoPlanta)
        const [x, y] = paraEcra(o[0] + a.x, o[1] + a.y), R = (a.raio || 10) * S.cam.esc, ab = a.id === aberto;
        ctx.save(); ctx.strokeStyle = ab ? "#f2c200" : "rgba(242,194,0,.5)"; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.arc(x, y, R, 0, 2 * Math.PI); ctx.stroke();
        ctx.setLineDash([]); ctx.fillStyle = "#f2c200"; ctx.beginPath(); ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.fill(); ctx.restore();
        continue;
      }
      const L = linhaDe(a, false).filter((p) => p[3] >= a.pts[0].d - 1e-6 && p[3] <= a.pts[a.pts.length - 1].d + 1e-6); if (L.length < 2) continue;
      const ab = a.id === aberto;
      traco(L.map((p) => [p[0], p[1]]), false, ab ? "rgba(242,194,0,.85)" : "rgba(242,194,0,.45)", ab ? 5 : 3.5);
      if (ab) for (const q of a.pts) { if (arrPlanta?.q === q) continue; const x = interp(L, q.d, 0), y = interp(L, q.d, 1); if (!isFinite(x)) continue; const [sx, sy] = paraEcra(x, y);
        ctx.save(); ctx.fillStyle = "#12161a"; ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sx, sy, 4, 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); ctx.restore(); }
    }
  }
  window.addEventListener("DOMContentLoaded", () => { const ant = window.desenharRotundas; window.desenharRotundas = (traco) => { if (ant) ant(traco); desenharAjustes(traco); desenharVista(); }; });

  /* ---------------------------------------------------------------- mover em planta */
  // ponto de controlo (rotunda/ligação): arrastar o ponto muda o sítio (com snap); arrastar o círculo muda o raio.
  // perfil de uma linha (aberto no painel): arrastar um ponto de controlo desliza-o ao longo da linha (muda o PK; o Δz vai com ele).
  let arrPlanta = null, engolirClique = false;
  const podeArrastar = () => S.ferr === "mover" || (S.ferr === "cad:selecionar" && window.NAVEGACAO?.atual?.().g === "obra") || S.ferr === "aj:editar";
  const ecraDe = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function alvoPlanta(sx, sy) {
    // perfil de linha aberto: os pontos de controlo dele
    const ab = aberto ? ajustes.find((x) => x.id === aberto && x.tipo !== "ponto" && x.ativo !== false) : null;
    if (ab) {
      const L = linhaDe(ab, true);
      for (let i = 0; i < ab.pts.length; i++) {
        const q = ab.pts[i], x = interp(L, q.d, 0), y = interp(L, q.d, 1); if (!isFinite(x)) continue;
        const [px, py] = paraEcra(x, y); if (Math.hypot(px - sx, py - sy) < 9) return { tipo: "linha", a: ab, i, q, L };
      }
    }
    // pontos de controlo: primeiro o marcador, depois o círculo (o aberto tem prioridade)
    const pontos = ajustes.filter((x) => x.tipo === "ponto" && x.ativo !== false).sort((p, q) => (q.id === aberto) - (p.id === aberto));
    for (const a of pontos) { const o = origemPonto(a); if (!o) continue; const [px, py] = paraEcra(o[0] + a.x, o[1] + a.y); if (Math.hypot(px - sx, py - sy) < 9) return { tipo: "ponto", a, o }; }
    for (const a of pontos) { const o = origemPonto(a); if (!o) continue; const [px, py] = paraEcra(o[0] + a.x, o[1] + a.y);
      if (Math.abs(Math.hypot(px - sx, py - sy) - (a.raio || 10) * S.cam.esc) < 6) return { tipo: "raio", a, o }; }
    return null;
  }
  // d da linha (pontos [x, y, z, d]) mais perto de (x, y), entre dMin e dMax
  function dNaLinha(L, x, y, dMin, dMax) {
    let melhor = null;
    for (let i = 1; i < L.length; i++) {
      const A = L[i - 1], B = L[i]; if (B[3] < dMin || A[3] > dMax) continue;
      const vx = B[0] - A[0], vy = B[1] - A[1], t = Math.max(0, Math.min(1, ((x - A[0]) * vx + (y - A[1]) * vy) / (vx * vx + vy * vy || 1e-12)));
      const dist = Math.hypot(A[0] + t * vx - x, A[1] + t * vy - y), d = A[3] + t * (B[3] - A[3]);
      if (!melhor || dist < melhor.dist) melhor = { d: Math.max(dMin, Math.min(dMax, d)), dist };
    }
    return melhor?.d;
  }
  cv.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || !podeArrastar() || !ajustes.length) return;
    const [sx, sy] = ecraDe(e), alvo = alvoPlanta(sx, sy); if (!alvo) return;
    e.stopImmediatePropagation(); e.preventDefault();
    arrPlanta = { ...alvo, x0: sx, y0: sy, moveu: false };
    if (alvo.tipo !== "linha" && aberto !== alvo.a.id) { aberto = alvo.a.id; painel(); }
  }, true);
  window.addEventListener("mousemove", (e) => {
    if (!arrPlanta) return;
    e.stopImmediatePropagation();
    const [sx, sy] = ecraDe(e), A = arrPlanta;
    if (!A.moveu && Math.hypot(sx - A.x0, sy - A.y0) < 3) return;
    const primeiro = !A.moveu; A.moveu = true;
    let [mx, my] = paraMundo(sx, sy); A.snap = null;
    if (A.tipo === "ponto") {
      const sn = window.CAD?.snap?.(sx, sy); if (sn?.snap) { mx = sn.x; my = sn.y; A.snap = sn; }
      A.nx = mx - A.o[0]; A.ny = my - A.o[1];
      mensagem(`${nomeDe(A.a)}: E ${fmt(mx + S.ox, 3)}  N ${fmt(my + S.oy, 3)}${A.snap ? ` (${A.snap.snap})` : ""} · Δz ${A.a.dz >= 0 ? "+" : ""}${fmt(A.a.dz, 3)}`);
    } else if (A.tipo === "raio") {
      A.nr = Math.max(1, Math.round(Math.hypot(mx - A.o[0] - A.a.x, my - A.o[1] - A.a.y) * (e.ctrlKey ? 100 : 2)) / (e.ctrlKey ? 100 : 2));
      mensagem(IDIOMA.t("{nome}: raio de influência {r} m", { nome: nomeDe(A.a), r: fmt(A.nr, e.ctrlKey ? 2 : 1) }));
    } else {
      const P = A.a.pts, e0 = est(A.a.alvo.estrada), Lt = e0 ? G.diretriz(e0.pis, e0.pk0).comprimento : Infinity;
      const dMin = A.i > 0 ? P[A.i - 1].d + 0.5 : 0, dMax = A.i + 1 < P.length ? P[A.i + 1].d - 0.5 : Lt;
      const d = dNaLinha(A.L, mx, my, dMin, dMax); if (d === undefined) return;
      A.nd = e.ctrlKey ? Math.round(d * 100) / 100 : Math.round(d * 10) / 10;
      mensagem(IDIOMA.t("{nome}: ponto {n} no PK {pk} (era {era}) · Δz {dz}", { nome: nomeDe(A.a), n: A.i + 1, pk: pkTxt(A.nd + (e0?.pk0 || 0)), era: pkTxt(A.q.d + (e0?.pk0 || 0)), dz: (A.q.dz >= 0 ? "+" : "") + fmt(A.q.dz, 3) }));
    }
    if (primeiro) desenhar(); else desenharLeve();   // o ponto antigo sai do desenho de base uma vez; depois só por cima
  }, true);
  window.addEventListener("mouseup", (e) => {
    if (!arrPlanta) return;
    e.stopImmediatePropagation();
    const A = arrPlanta; arrPlanta = null;
    if (!A.moveu) { desenhar(); return; }
    engolirClique = true; setTimeout(() => { engolirClique = false; }, 0);
    if (A.tipo === "ponto" && isFinite(A.nx)) { A.a.x = A.nx; A.a.y = A.ny; mudou(); mensagem(IDIOMA.t("{a}: mudado de sítio. Ctrl+Z desfaz.", { a: nomeDe(A.a) })); }
    else if (A.tipo === "raio" && A.nr) { A.a.raio = A.nr; mudou(); mensagem(IDIOMA.t("{a}: raio de influência {nr} m. Ctrl+Z desfaz.", { a: nomeDe(A.a), nr: fmt(A.nr, 2) })); }
    else if (A.tipo === "linha" && isFinite(A.nd)) { A.q.d = A.nd; A.a.pts.sort((p, q) => p.d - q.d); mudou(); mensagem(IDIOMA.t("{nome}: ponto no PK {pk}. Ctrl+Z desfaz.", { nome: nomeDe(A.a), pk: pkTxt(A.nd + (est(A.a.alvo.estrada)?.pk0 || 0)) })); }
    else desenhar();
  }, true);
  cv.addEventListener("click", (e) => { if (engolirClique) { e.stopImmediatePropagation(); e.preventDefault(); engolirClique = false; } }, true);
  // o cursor diz o que se pode agarrar
  cv.addEventListener("mousemove", (e) => {
    if (arrPlanta || !podeArrastar() || !ajustes.length) return;
    const [sx, sy] = ecraDe(e), al = alvoPlanta(sx, sy);
    const c = al ? (al.tipo === "raio" ? "ew-resize" : "move") : (S.ferr === "mover" ? "grab" : "crosshair");
    if (cv.style.cursor !== c) cv.style.cursor = c;
  });
  // por cima: o ponto na posição nova (sem refazer a obra a cada movimento)
  function desenharArrastoPlanta() {
    const A = arrPlanta; if (!A?.moveu) return;
    ctx.save();
    if (A.tipo === "ponto" || A.tipo === "raio") {
      const x0 = A.o[0] + (A.tipo === "ponto" ? A.nx ?? A.a.x : A.a.x), y0 = A.o[1] + (A.tipo === "ponto" ? A.ny ?? A.a.y : A.a.y);
      const [x, y] = paraEcra(x0, y0), R = (A.tipo === "raio" ? A.nr ?? A.a.raio ?? 10 : A.a.raio || 10) * S.cam.esc;
      ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 2; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.arc(x, y, R, 0, 2 * Math.PI); ctx.stroke();
      ctx.setLineDash([]); ctx.fillStyle = "#f2c200"; ctx.beginPath(); ctx.arc(x, y, 5, 0, 2 * Math.PI); ctx.fill();
      if (A.snap) window.CAD?.marcarSnap?.(A.snap);
    } else if (isFinite(A.nd)) {
      const x = interp(A.L, A.nd, 0), y = interp(A.L, A.nd, 1), [sx, sy] = paraEcra(x, y);
      ctx.fillStyle = "#f2c200"; ctx.strokeStyle = "#12161a"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sx, sy, 6, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }
  const sobreAntAj = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = (...x) => { if (sobreAntAj) sobreAntAj(...x); desenharArrastoPlanta(); };

  /* ---------------------------------------------------------------- painel */
  const caixa = document.createElement("section"); caixa.id = "obra-ajustes";
  const obraPainel = document.querySelector('[role=tabpanel][data-aba="obra"]');
  const dren = document.getElementById("obra-drenagem");
  if (obraPainel) { if (dren) obraPainel.insertBefore(caixa, dren); else obraPainel.appendChild(caixa); }
  function nomeDe(a) { if (a.tipo === "ponto") return IDIOMA.t("{alvo} · ponto de controlo", { alvo: nomeObra(a.alvo) }); const e = est(a.alvo.estrada); return `${e?.nome || IDIOMA.t("estrada apagada")} · ${a.alvo.codigo} (${ladoTxt(a.alvo.lado)})`; }
  function grafico(a, Lo, La) {
    const P = a.pts, d0 = P[0].d, d1 = P[P.length - 1].d, mg = Math.max(5, (d1 - d0) * 0.15), x0 = d0 - mg, x1 = d1 + mg;
    const amostra = (L) => L.filter((p) => p[3] >= x0 && p[3] <= x1);
    const so = amostra(Lo), sa = amostra(La), zs = [...so, ...sa].map((p) => p[2]).filter(isFinite); if (!zs.length) return "";
    let z0 = Math.min(...zs), z1 = Math.max(...zs); const pz = Math.max(0.2, (z1 - z0) * 0.15); z0 -= pz; z1 += pz;
    const W = 1400, H = 320, m = { e: 56, d: 16, c: 18, b: 28 };
    const X = (d) => m.e + ((d - x0) / (x1 - x0)) * (W - m.e - m.d), Y = (z) => H - m.b - ((z - z0) / (z1 - z0)) * (H - m.b - m.c);
    let g = "";
    for (let k = 0; k <= 4; k++) { const z = z0 + ((z1 - z0) * k) / 4; g += `<line x1="${m.e}" x2="${W - m.d}" y1="${Y(z)}" y2="${Y(z)}" stroke="#2b333b"/><text x="${m.e - 4}" y="${Y(z) + 3}" text-anchor="end">${fmt(z, 2)}</text>`; }
    // troços com água parada (pendente abaixo do mínimo) a vermelho, por baixo
    for (let i = 1; i < sa.length; i++) { const Lh = Math.hypot(sa[i][0] - sa[i - 1][0], sa[i][1] - sa[i - 1][1]); if (Lh < 1e-6) continue;
      const ip = (Math.abs(sa[i][2] - sa[i - 1][2]) / Lh) * 100; if (ip < iMin) g += `<rect x="${X(sa[i - 1][3])}" y="${m.c}" width="${Math.max(1, X(sa[i][3]) - X(sa[i - 1][3]))}" height="${H - m.b - m.c}" fill="rgba(255,82,82,.12)"/>`; }
    g += `<polyline points="${so.map((p) => `${X(p[3])},${Y(p[2])}`).join(" ")}" fill="none" stroke="#9aa3ab" stroke-dasharray="5 3"/>`;
    g += `<polyline points="${sa.map((p) => `${X(p[3])},${Y(p[2])}`).join(" ")}" fill="none" stroke="#f2c200" stroke-width="2"/>`;
    // pontos baixos (a água acumula): a linha desce e volta a subir
    for (let i = 1; i + 1 < sa.length; i++) if (sa[i][2] < sa[i - 1][2] - 1e-4 && sa[i][2] < sa[i + 1][2] - 1e-4)
      g += `<text x="${X(sa[i][3])}" y="${Y(sa[i][2]) + 14}" text-anchor="middle" fill="#4fc3f7">▼ ${fmt(sa[i][2], 2)}</text>`;
    // pendentes entre pontos de controlo (ao longo da linha)
    for (let i = 1; i < P.length; i++) {
      const za = interp(Lo, P[i - 1].d, 2) + P[i - 1].dz, zb = interp(Lo, P[i].d, 2) + P[i].dz, Lh = comprimentoLinha(Lo, P[i - 1].d, P[i].d), ip = Lh > 1e-6 ? ((zb - za) / Lh) * 100 : NaN;
      g += `<text x="${(X(P[i - 1].d) + X(P[i].d)) / 2}" y="${m.c + 10}" text-anchor="middle" fill="${Math.abs(ip) < iMin ? "#ff8a8a" : "#e6e8ea"}">${fmt(ip, 2)} %</text>`;
    }
    P.forEach((q, i) => { const z = interp(Lo, q.d, 2) + q.dz;
      g += `<circle data-cp="${i}" cx="${X(q.d)}" cy="${Y(z)}" r="6" fill="#12161a" stroke="#f2c200" stroke-width="2" style="cursor:ns-resize"/>`;
      g += `<text x="${X(q.d)}" y="${H - m.b + 14}" text-anchor="middle">${pkTxt(q.d + (est(a.alvo.estrada)?.pk0 || 0))}</text>`; });
    return { svg: `<svg id="aj-graf" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" style="width:100%;height:100%;background:#12161a;border-radius:6px;font:12px Segoe UI, Arial;fill:#9aa3ab;touch-action:none">${g}</svg>`, X, Y, z0, z1, H, m, W };
  }
  let geomGraf = null, docaFechada = null;
  function painel() {
    const a = aberto ? ajustes.find((x) => x.id === aberto) : null;
    let ed = "";
    if (a && a.tipo === "ponto") {
      ed = `<div class="sel"><div style="display:flex;gap:6px;align-items:center"><b style="flex:1">${escapar(nomeDe(a))}</b><button id="aj-fechar" title="${IDIOMA.t("Fechar")}">✕</button></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 8px"><label style="margin:0">Δz (m)<input id="aj-pdz" value="${a.dz.toFixed(3)}"></label><label style="margin:0">${IDIOMA.t("Raio de influência (m)")}<input id="aj-praio" value="${a.raio || 10}"></label></div>
        <p class="nota">${IDIOMA.t("A cota muda Δz no ponto e esbate-se até zero no raio (no mapa, o círculo tracejado). No mapa, arraste o ponto para o mudar de sítio (com snap) ou o círculo para mudar o raio.")}</p></div>`;
    } else if (a) {
      const Lo = linhaDe(a, true), La = linhaDe(a, false), gr = grafico(a, Lo, La); geomGraf = gr || null;
      const P = a.pts, pk0 = est(a.alvo.estrada)?.pk0 || 0;
      ed = `<div class="sel aj-ed">
        <div style="display:flex;gap:6px;align-items:center"><b style="flex:1">${escapar(nomeDe(a))}</b><button id="aj-fechar" title="${IDIOMA.t("Fechar")}">✕</button></div>
        ${gr ? `<div class="grupo-botoes" style="margin:6px 0"><button id="aj-docar" title="${IDIOMA.t("O gráfico abre-se em baixo, em grande")}">${IDIOMA.t("Gráfico do perfil (em baixo)")}</button></div>` : `<p class="nota">${IDIOMA.t("Sem linha para mostrar (a estrada ou o código mudaram?).")}</p>`}
        <p class="nota" style="margin:2px 0">${IDIOMA.t("Tracejado: a linha original; amarelo: com o ajuste. Arraste os pontos no gráfico. A vermelho, troços abaixo de {iMin} % (a água fica parada); ▼ pontos baixos.", { iMin: fmt(iMin, 1) })}</p>
        <table class="aj-tab"><thead><tr><th>${IDIOMA.t("PK")}</th><th>${IDIOMA.t("Original")}</th><th>${IDIOMA.t("Cota")}</th><th>Δz</th><th></th></tr></thead><tbody>
        ${P.map((q, i) => { const zo = interp(Lo, q.d, 2); const Lh = i + 1 < P.length ? comprimentoLinha(Lo, q.d, P[i + 1].d) : NaN;
          const ip = i + 1 < P.length && Lh > 1e-6 ? (((interp(Lo, P[i + 1].d, 2) + P[i + 1].dz) - (zo + q.dz)) / Lh) * 100 : NaN;
          return `<tr><td><input data-ajd="${i}" value="${pkTxt(q.d + pk0)}" style="width:76px"></td><td>${fmt(zo, 3)}</td>
            <td><input data-ajz="${i}" value="${isFinite(zo) ? (zo + q.dz).toFixed(3) : ""}" style="width:66px"></td><td>${q.dz >= 0 ? "+" : ""}${fmt(q.dz, 3)}</td>
            <td><button data-ajx="${i}" title="${IDIOMA.t("Tirar o ponto")}" ${P.length <= 2 ? "disabled" : ""}>✕</button></td></tr>
            ${i + 1 < P.length ? `<tr class="aj-troco"><td colspan="5">↓ ${fmt(Lh, 2)} m · i <input data-aji="${i}" value="${isFinite(ip) ? ip.toFixed(2) : ""}" style="width:56px"> % <span class="nota">${IDIOMA.t("(muda a cota do ponto seguinte)")}</span></td></tr>` : ""}`; }).join("")}
        </tbody></table>
        <div class="grupo-botoes"><button id="aj-mais" title="${IDIOMA.t("Acrescenta um ponto a meio do troço mais comprido")}">${IDIOMA.t("+ Ponto")}</button><button id="aj-zero" title="${IDIOMA.t("Põe todos os Δz a zero (a linha volta à original)")}">${IDIOMA.t("Repor original")}</button></div>
        <p class="nota">${IDIOMA.t("PK: escreva no formato 1+040.00 ou só em metros, ou arraste os pontos ao longo da linha no mapa (Ctrl: ao centímetro). Para acrescentar um ponto num sítio exato, use a ferramenta e clique na linha no mapa.")}</p></div>`;
    }
    caixa.innerHTML = `<h4><span>${IDIOMA.t("Ajustes")}</span><span>${ajustes.length}</span></h4>
      <label style="display:flex;gap:6px;align-items:center;margin:4px 0"><input type="checkbox" id="aj-ver" ${ver ? "checked" : ""}> ${IDIOMA.t("Ver cotas e pendentes do pavimento (clicar para editar)")}</label>
      ${editorSel()}
      <div class="topo"><button class="principal" id="aj-linha" title="${IDIOMA.t("Clique numa linha de uma estrada (lancil, bordo, valeta…) para editar o perfil dela")}">${IDIOMA.t("Perfil de uma linha")}</button></div>
      ${ajustes.map((x) => `<div class="obj ${x.id === aberto ? "aberto" : ""}"><input type="checkbox" data-ajativo="${x.id}" ${x.ativo !== false ? "checked" : ""} title="${IDIOMA.t("Ativo")}">
        <span class="nome">${escapar(nomeDe(x))} <small class="nota">${x.tipo === "ponto" ? IDIOMA.t("Δz {dz} · raio {r} m", { dz: (x.dz >= 0 ? "+" : "") + fmt(x.dz, 3), r: fmt(x.raio || 10, 1) }) : `${IDIOMA.t("PK {a} a {b}", { a: pkTxt(x.pts[0].d + (est(x.alvo.estrada)?.pk0 || 0)), b: pkTxt(x.pts[x.pts.length - 1].d + (est(x.alvo.estrada)?.pk0 || 0)) })}${est(x.alvo.estrada) ? "" : ` · <b style="color:#ff8a8a">${IDIOMA.t("sem estrada")}</b>`}`}</small></span>
        <button data-ajabrir="${x.id}" title="${IDIOMA.t("Abrir")}">✎</button><button data-ajtirar="${x.id}" title="${IDIOMA.t("Apagar")}">✕</button></div>`).join("")}
      ${escolha ? `<div class="sel"><b>${IDIOMA.t("Que linha quer editar?")}</b> <span class="nota">${IDIOMA.t("(estão no mesmo sítio em planta)")}</span>
        <div class="grupo-botoes">${escolha.map((c, i) => `<button data-ajesc="${i}">${escapar(c.codigo)} (${ladoTxt(c.lado)})</button>`).join("")}<button id="aj-esc-x">${IDIOMA.t("Cancelar")}</button></div></div>` : ""}
      ${ed || (ajustes.length ? "" : `<p class="nota">${IDIOMA.t("Edições de pormenor por cima da obra: o perfil de uma linha (cotas e pendentes do lancil, bordo, valeta…). Os ajustes acompanham as alterações dos parâmetros.")}</p>`)}`;
    ligar(a);
    if (!a || a.tipo === "ponto") window.DOCA?.fechar("aj");
  }
  const lerPK = (t, pk0) => { const s = String(t).trim().replace(",", "."); const m = s.match(/^(\d+)\+(\d+(?:\.\d+)?)$/); const v = m ? +m[1] * 1000 + +m[2] : parseFloat(s); return isFinite(v) ? v - pk0 : null; };
  function ligar(a) {
    const $c = (q) => caixa.querySelector(q);
    $c("#aj-linha").onclick = () => ferramenta("aj:linha");
    $c("#aj-ver").onchange = (e) => { ver = e.target.checked; sel = null; ferramenta(ver ? "aj:editar" : "cad:selecionar"); painel(); desenhar(); };
    ligarSel();
    caixa.querySelectorAll("[data-ajesc]").forEach((b) => b.onclick = () => criarAjuste(escolha[+b.dataset.ajesc]));
    const ex = $c("#aj-esc-x"); if (ex) ex.onclick = () => { escolha = null; painel(); };
    caixa.querySelectorAll("[data-ajativo]").forEach((x) => x.onchange = () => { ajustes.find((q) => q.id === x.dataset.ajativo).ativo = x.checked; mudou(); });
    caixa.querySelectorAll("[data-ajabrir]").forEach((b) => b.onclick = () => { aberto = aberto === b.dataset.ajabrir ? null : b.dataset.ajabrir; painel(); desenhar(); });
    caixa.querySelectorAll("[data-ajtirar]").forEach((b) => b.onclick = () => window.HISTORICO.apagar(IDIOMA.t("Ajuste apagado: a linha volta à original."), () => { ajustes = ajustes.filter((q) => q.id !== b.dataset.ajtirar); if (aberto === b.dataset.ajtirar) aberto = null; mudou(); }));
    if (!a) return;
    if (a.tipo === "ponto") {
      $c("#aj-fechar").onclick = () => { aberto = null; painel(); desenhar(); };
      $c("#aj-pdz").onchange = (e) => { const v = num(e.target.value); if (v !== null && isFinite(v)) { a.dz = v; mudou(); } };
      $c("#aj-praio").onchange = (e) => { const v = num(e.target.value); if (v !== null && v > 0.5) { a.raio = v; mudou(); } };
      return;
    }
    const Lo = linhaDe(a, true), pk0 = est(a.alvo.estrada)?.pk0 || 0;
    $c("#aj-fechar").onclick = () => { aberto = null; painel(); desenhar(); };
    caixa.querySelectorAll("[data-ajz]").forEach((x) => x.onchange = () => { const i = +x.dataset.ajz, v = num(x.value); if (v === null || !isFinite(v)) return; a.pts[i].dz = v - interp(Lo, a.pts[i].d, 2); mudou(); });
    caixa.querySelectorAll("[data-ajd]").forEach((x) => x.onchange = () => { const i = +x.dataset.ajd, v = lerPK(x.value, pk0); if (v === null) return; a.pts[i].d = Math.max(0, v); a.pts.sort((p, q) => p.d - q.d); mudou(); });
    caixa.querySelectorAll("[data-aji]").forEach((x) => x.onchange = () => {
      const i = +x.dataset.aji, v = num(x.value); if (v === null || !isFinite(v)) return;
      const za = interp(Lo, a.pts[i].d, 2) + a.pts[i].dz, Lh = comprimentoLinha(Lo, a.pts[i].d, a.pts[i + 1].d);
      a.pts[i + 1].dz = za + (v / 100) * Lh - interp(Lo, a.pts[i + 1].d, 2); mudou();
    });
    caixa.querySelectorAll("[data-ajx]").forEach((b) => b.onclick = () => { a.pts.splice(+b.dataset.ajx, 1); mudou(); });
    $c("#aj-mais").onclick = () => { let k = 0, Lm = -1; for (let i = 1; i < a.pts.length; i++) if (a.pts[i].d - a.pts[i - 1].d > Lm) { Lm = a.pts[i].d - a.pts[i - 1].d; k = i; }
      a.pts.splice(k, 0, { d: (a.pts[k - 1].d + a.pts[k].d) / 2, dz: (a.pts[k - 1].dz + a.pts[k].dz) / 2 }); mudou(); };
    $c("#aj-zero").onclick = () => { a.pts.forEach((p) => { p.dz = 0; }); mudou(); };
    // o gráfico vai para a doca em baixo (maior); "Gráfico do perfil" volta a abri-la se foi fechada
    const docar = (forcar) => {
      if (!window.DOCA || !geomGraf) return null;
      if (forcar) docaFechada = null;
      if (docaFechada === a.id) return null;
      window.DOCA.abrir({ id: "aj", titulo: IDIOMA.t("Perfil · {nome}", { nome: nomeDe(a) }), html: geomGraf.svg, aoFechar: () => { docaFechada = aberto; } });
      return window.DOCA.corpo();
    };
    const bd = $c("#aj-docar"); if (bd) bd.onclick = () => { docar(true); painel(); };
    const lugar = docar(false);
    // arrastar os pontos no gráfico (só a cota)
    const svg = lugar?.querySelector("#aj-graf") || $c("#aj-graf"); if (!svg || !geomGraf) return;
    let arr = null;
    svg.querySelectorAll("[data-cp]").forEach((c) => c.addEventListener("pointerdown", (e) => { arr = { i: +c.dataset.cp, el: c }; svg.setPointerCapture(e.pointerId); e.preventDefault(); }));
    svg.addEventListener("pointermove", (e) => {
      if (!arr) return; const r = svg.getBoundingClientRect(), y = ((e.clientY - r.top) / r.height) * geomGraf.H;
      const g = geomGraf, z = g.z0 + ((g.H - g.m.b - y) / (g.H - g.m.b - g.m.c)) * (g.z1 - g.z0);
      a.pts[arr.i].dz = z - interp(Lo, a.pts[arr.i].d, 2); arr.el.setAttribute("cy", y); arr.moveu = true;
    });
    svg.addEventListener("pointerup", () => { if (arr?.moveu) mudou(); arr = null; });
  }

  /* ---------------------------------------------------------------- gravar, carregar, desfazer */
  function mudou() {
    versao++; agendarGravacao(); painel(); desenhar();
    window.ESTRADAS?.atual?.() && window.ESTRADAS.recalcular?.();
  }
  const dadosAnteriores = window.dadosSuperficie;
  window.dadosSuperficie = () => ({ ...dadosAnteriores(), ajustes: structuredClone(ajustes) });
  const carregarAnterior = window.carregarSuperficie;
  window.carregarSuperficie = (d) => { ajustes = structuredClone(d?.ajustes || []); aberto = null; versao++; carregarAnterior(d); painel(); };
  // usados por topo_estradas.js quando a diretriz muda em planta: os PK guardados vão para o eixo novo
  const pontosDaEstrada = (id) => ajustes.filter((a) => a.tipo !== "ponto" && a.alvo?.estrada === id).flatMap((a) => a.pts.map((p) => ({ obj: p, campo: "d" })));
  function depoisDeRemapear() { for (const a of ajustes) if (a.tipo !== "ponto") a.pts.sort((p, q) => p.d - q.d); versao++; cacheLinhas.clear(); painel(); }
  window.AJUSTES = { campo, vista: () => alvos, em, versao: () => versao, lista: () => ajustes, estado: () => structuredClone(ajustes), pontosDaEstrada, depoisDeRemapear,
                     repor: (v) => { ajustes = structuredClone(v || []); if (aberto && !ajustes.some((a) => a.id === aberto)) aberto = null; versao++; painel(); desenhar(); },
                     // para a coluna Propriedades: o ajuste aberto, mudar e apagar
                     aberto: () => ajustes.find((a) => a.id === aberto) || null, nome: (a) => nomeDe(a),
                     mudarAberto: (fn) => { const a = ajustes.find((q) => q.id === aberto); if (a) { fn(a); mudou(); } },
                     apagarAberto: () => { if (!aberto) return; ajustes = ajustes.filter((q) => q.id !== aberto); aberto = null; mudou(); } };
  const css = document.createElement("style");
  css.textContent = `#obra-ajustes h4 { display: flex; justify-content: space-between; align-items: center; } #obra-ajustes h4 span:last-child { color: var(--suave); font-weight: 400; }
    #obra-ajustes .obj { display: flex; gap: 4px; align-items: center; } #obra-ajustes .obj .nome { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    #obra-ajustes .obj button { padding: 1px 6px; } #obra-ajustes .aj-tab { width: 100%; border-collapse: collapse; font-size: 12px; margin: 6px 0; }
    #obra-ajustes .aj-tab th { text-align: left; font-weight: 500; color: var(--suave); } #obra-ajustes .aj-tab td { padding: 2px 3px; }
    #obra-ajustes .aj-troco td { color: var(--suave); font-size: 11px; padding-left: 12px; }`;
  document.head.appendChild(css);
  painel();
})();
