// topo_cotas.js — Cotas e medições (separador "Cotas" da Superfície)
//   Medir (não deixa nada): distância 2D/3D, desnível, inclinação; com 3+ pontos, perímetro e área. Pode guardar-se como cota.
//   Cotas que ficam no desenho: distância (alinhada, com afastamento), área, ângulo, rumo/azimute e coordenadas.
//   Também: cotas contínuas e de base (em série), raio, diâmetro e chamadas com seta; estilos de cota (altura, casas, pontas, cor);
//   cotas associativas (os pontos apanhados num vértice do CAD acompanham a linha quando ela muda).
//   Os mesmos snaps do CAD. Cada cota gera "primitivas" (linhas, triângulos cheios e textos) que servem para o ecrã e para o DXF.
(function () {
  "use strict";
  const CG = window.CAD_GEO;
  if (!CG || !window.CAD) return;
  const TIPOS = {
    selecionar: { nome: IDIOMA.t("Selecionar"), pts: 0, ajuda: IDIOMA.t("Clique numa cota para a selecionar (Shift + clique junta). Arraste-a: na distância muda o afastamento, nas coordenadas move a etiqueta, nas outras move a cota. Delete apaga.") },
    medir: { nome: IDIOMA.t("Medir"), pts: Infinity, ajuda: IDIOMA.t("Clique os pontos: o painel mostra as medidas. Espaço/Enter termina; Esc limpa. Pode guardar como cota.") },
    distancia: { nome: IDIOMA.t("Distância"), pts: 3, ajuda: IDIOMA.t("Clique os dois pontos e depois onde fica a linha de cota (afastamento).") },
    area: { nome: IDIOMA.t("Área"), pts: Infinity, ajuda: IDIOMA.t("Clique dentro de uma área fechada pelas linhas do CAD; ou clique os vértices do polígono e termine com Espaço/Enter.") },
    angulo: { nome: IDIOMA.t("Ângulo"), pts: 3, ajuda: IDIOMA.t("Clique o vértice, depois um ponto em cada lado (o ângulo mede-se do 1.º para o 2.º, no sentido anti-horário).") },
    inclinacao: { nome: IDIOMA.t("Inclinação"), pts: 2, ajuda: IDIOMA.t("Clique dois pontos 3D, ou clique numa linha 3D do CAD (cada troço fica com a distância e a inclinação). A seta aponta para onde desce.") },
    rumo: { nome: IDIOMA.t("Rumo"), pts: 2, ajuda: IDIOMA.t("Clique o ponto de partida e o de chegada: azimute (ou rumo) e distância.") },
    coord: { nome: IDIOMA.t("Coordenadas"), pts: 2, ajuda: IDIOMA.t("Clique o ponto e depois onde fica a etiqueta.") },
    continua: { nome: IDIOMA.t("Contínua"), pts: 1, ajuda: IDIOMA.t("Continua a última cota de distância (ou a selecionada; clique numa para a escolher): clique cada ponto seguinte. Esc termina.") },
    base: { nome: IDIOMA.t("De base"), pts: 1, ajuda: IDIOMA.t("Todas a partir do mesmo ponto de base (o 1.º da cota de referência), cada uma mais afastada: clique cada ponto. Esc termina.") },
    raio: { nome: IDIOMA.t("Raio"), pts: 2, ajuda: IDIOMA.t("Clique um círculo ou um arco do CAD e depois onde fica o texto.") },
    diametro: { nome: IDIOMA.t("Diâmetro"), pts: 2, ajuda: IDIOMA.t("Clique um círculo ou um arco do CAD e depois onde fica o texto.") },
    chamada: { nome: IDIOMA.t("Chamada"), pts: 2, ajuda: IDIOMA.t("Clique a ponta da seta e depois o cotovelo; escreva o texto (várias linhas: ✎ na lista das cotas).") },
  };
  const ESTILO_PADRAO = IDIOMA.t("Padrão");
  let cotas = [], sel = null, editar = null, pontos = [], cursor = null, medida = null, selCotas = new Set(), arrasto = null, serie = null, alvoCirc = null;
  let opc = { descontarIlhas: false, dec: 2, angulo: "gms", direcao: "azimute", inclinacao: false, perimetro: false, altura: null, cor: "#4fc3f7", camada: "COTAS", mostrar: true,
    term: "obliquo", estilos: {}, estilo: ESTILO_PADRAO };
  try { Object.assign(opc, JSON.parse(localStorage.getItem("cotas_opcoes") || "{}")); } catch (e) {}
  const guardarOpc = () => { try { localStorage.setItem("cotas_opcoes", JSON.stringify(opc)); } catch (e) {} };
  const emCota = () => String(S.ferr).startsWith("cota:");
  const tipo = () => String(S.ferr).split(":")[1];
  const novoId = () => "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const gravar = () => { agendarGravacao(); painel(); desenhar(); };

  /* ---------------------------------------------------------------- formatação */
  // estilo em uso enquanto se calcula uma cota (casas decimais, altura do texto, pontas, cor); "Padrão" = as opções gerais
  let est = null;
  function estiloDe(c) {
    const e = (c?.estilo && opc.estilos?.[c.estilo]) || {};
    return { dec: e.dec ?? opc.dec, altura: e.altura ?? opc.altura, term: e.term ?? opc.term ?? "obliquo", cor: e.cor ?? opc.cor };
  }
  const comEstilo = (c, f) => { const ant = est; est = estiloDe(c); try { return f(); } finally { est = ant; } };
  const corDe = (c) => c.cor || estiloDe(c).cor;
  const estiloNovo = () => (opc.estilo && opc.estilo !== ESTILO_PADRAO && opc.estilos?.[opc.estilo] ? opc.estilo : undefined);
  const num = (v, c = est ? est.dec : opc.dec) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c, useGrouping: false });
  function ang(g) {   // graus decimais -> texto na unidade escolhida
    g = ((g % 360) + 360) % 360;
    if (opc.angulo === "grados") return `${num((g * 400) / 360, 4)} gon`;
    if (opc.angulo === "decimal") return `${num(g, 4)}°`;
    let d = Math.floor(g), m = Math.floor((g - d) * 60), s = Math.round(((g - d) * 60 - m) * 60);
    if (s === 60) { s = 0; m++; } if (m === 60) { m = 0; d++; }
    return `${d}°${String(m).padStart(2, "0")}'${String(s).padStart(2, "0")}"`;
  }
  const azimute = (a, b) => ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360;
  function rumo(az) {   // N 45°00'00" E
    const [q1, q2, v] = az <= 90 ? ["N", "E", az] : az <= 180 ? ["S", "E", 180 - az] : az <= 270 ? ["S", "W", az - 180] : ["N", "W", 360 - az];
    return `${q1} ${ang(v)} ${q2}`;
  }
  const d2 = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const areaPol = (pts) => Math.abs(CG.areaAssinada(pts));

  /* ---------------------------------------------------------------- primitivas de cada cota (linhas e textos) */
  const cfg = () => (typeof REGRAS !== "undefined" && REGRAS?.config) || { escala: 500, altura_texto_mm: 2 };
  const hM = () => (+((est ? est.altura : opc.altura) || cfg().altura_texto_mm || 2)) * (+cfg().escala || 500) / 1000;   // altura do texto em metros
  const legivel = (g) => { g = ((g % 360) + 360) % 360; return g > 90 && g <= 270 ? g - 180 : g; };   // texto nunca de pernas para o ar
  // triângulo cheio de uma seta com a ponta em P, a apontar na direção u (unitária)
  const seta = (P, u, k) => [[P[0], P[1]], [P[0] - u[0] * k - u[1] * k * 0.3, P[1] - u[1] * k + u[0] * k * 0.3], [P[0] - u[0] * k + u[1] * k * 0.3, P[1] - u[1] * k - u[0] * k * 0.3]];
  const pontoCheio = (P, r) => Array.from({ length: 10 }, (_, i) => [P[0] + r * Math.cos((i * Math.PI) / 5), P[1] + r * Math.sin((i * Math.PI) / 5)]);
  const textoDe = (c) => comEstilo(c, () => textoBase(c));
  const primitivas = (c) => comEstilo(c, () => { const pr = primBase(c), h = hM(); for (const t of pr.T) t.h ??= h; return pr; });
  function textoBase(c) {
    if (c.texto) return c.texto;
    if (c.tipo === "raio" || c.tipo === "diametro") return c.raio > 0 ? (c.tipo === "raio" ? `R ${num(c.raio)}` : `Ø ${num(2 * c.raio)}`) : "";
    const p = c.pts, minimo = { distancia: 2, area: 3, angulo: 3, rumo: 2, coord: 1, inclinacao: 2 }[c.tipo] || 1;
    if (!p || p.length < minimo) return "";   // pré-visualização ainda sem pontos suficientes
    if (c.tipo === "distancia") { const d = d2(p[0], p[1]), dz = (p[1][2] ?? 0) - (p[0][2] ?? 0);
      return `${num(d)} m` + (opc.inclinacao && d > 0 ? ` · Δz ${num(dz)} m · ${num((dz / d) * 100, 1)} %` : ""); }
    if (c.tipo === "area") return `A = ${num(CG.areaComIlhas({ pts: p, ilhas: c.ilhas || [] }))} m²` + (opc.perimetro ? `\nP = ${num(CG.perimetro(p))} m` : "");
    if (c.tipo === "angulo") { const a1 = Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]), a2 = Math.atan2(p[2][1] - p[0][1], p[2][0] - p[0][0]);
      return ang((((a2 - a1) * 180) / Math.PI + 360) % 360); }
    if (c.tipo === "inclinacao") { const d = d2(p[0], p[1]), dz = (p[1][2] ?? 0) - (p[0][2] ?? 0);
      return `${num(d)} m · i = ${d > 0 ? num(Math.abs(dz / d) * 100, 2) : "—"} %`; }
    if (c.tipo === "rumo") { const az = azimute(p[0], p[1]); return `${opc.direcao === "rumo" ? rumo(az) : "Az " + ang(az)} · ${num(d2(p[0], p[1]))} m`; }
    if (c.tipo === "coord") { const q = p[0]; return `E ${num(q[0] + S.ox, 3)}\nN ${num(q[1] + S.oy, 3)}\nZ ${num(q[2] ?? 0, opc.dec)}`; }
    return "";
  }
  function primBase(c) {
    const p = c.pts, h = hM(), L = [], T = [], F = [], txt = textoDe(c);
    if (c.tipo === "distancia" && p.length >= 2) {
      const [a, b] = p, o = p[2] ? CG.lado({ pts: [a, b] }, p[2][0], p[2][1]) * (CG.maisProximo({ pts: [a, b] }, p[2][0], p[2][1]).d) : h;
      const len = d2(a, b) || 1, nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len, sg = Math.sign(o) || 1, ext = h * 0.6;
      const A = [a[0] + nx * o, a[1] + ny * o], B = [b[0] + nx * o, b[1] + ny * o];
      L.push([[a[0] + nx * sg * h * 0.3, a[1] + ny * sg * h * 0.3], [A[0] + nx * sg * ext, A[1] + ny * sg * ext]]);
      L.push([[b[0] + nx * sg * h * 0.3, b[1] + ny * sg * h * 0.3], [B[0] + nx * sg * ext, B[1] + ny * sg * ext]]);
      L.push([A, B]);
      const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len, t = h * 0.5, term = est?.term || "obliquo";   // pontas: traço oblíquo, seta ou ponto
      for (const [Q, s] of [[A, -1], [B, 1]]) {
        if (term === "seta") F.push(seta(Q, [ux * s, uy * s], h * 0.9));
        else if (term === "ponto") F.push(pontoCheio(Q, h * 0.22));
        else L.push([[Q[0] - (ux + nx) * t, Q[1] - (uy + ny) * t], [Q[0] + (ux + nx) * t, Q[1] + (uy + ny) * t]]);
      }
      const g = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI, gl = legivel(g), up = gl === g ? 1 : -1;
      T.push({ pos: [(A[0] + B[0]) / 2 + nx * sg * h * 0.7 * (sg * up > 0 ? 1 : 1), (A[1] + B[1]) / 2 + ny * sg * h * 0.7], texto: txt, rot: gl, alinhar: "centro" });
    } else if (c.tipo === "area" && p.length >= 3) {
      L.push([...p.map((q) => [q[0], q[1]]), [p[0][0], p[0][1]]]);
      for (const h of c.ilhas || []) L.push([...h.map((q) => [q[0], q[1]]), [h[0][0], h[0][1]]]);   // as ilhas descontadas
      const ce = CG.centroide(p), naIlha = (c.ilhas || []).some((il) => CG.dentroPol(ce[0], ce[1], il) || CG.maisProximo({ pts: il, fechada: true }, ce[0], ce[1]).d < h * 2);
      const pos = CG.dentroPol(ce[0], ce[1], p) && !naIlha ? ce : (c.seed || ce);   // nunca por cima de uma ilha
      T.push({ pos, texto: txt, rot: 0, alinhar: "centro" });
    } else if (c.tipo === "angulo" && p.length >= 3) {
      const [v, a, b] = p, a1 = Math.atan2(a[1] - v[1], a[0] - v[0]); let da = Math.atan2(b[1] - v[1], b[0] - v[0]) - a1;
      while (da < 0) da += 2 * Math.PI;
      const r = c.r || Math.min(d2(v, a), d2(v, b)) * 0.4 || h * 3;
      L.push(Array.from({ length: 33 }, (_, k) => [v[0] + r * Math.cos(a1 + (da * k) / 32), v[1] + r * Math.sin(a1 + (da * k) / 32)]));
      L.push([[v[0], v[1]], [a[0], a[1]]], [[v[0], v[1]], [b[0], b[1]]]);
      const am = a1 + da / 2;
      T.push({ pos: [v[0] + (r + h * 1.4) * Math.cos(am), v[1] + (r + h * 1.4) * Math.sin(am)], texto: txt, rot: 0, alinhar: "centro" });
    } else if (c.tipo === "inclinacao" && p.length >= 2) {
      let [a, b] = p; const len = d2(a, b) || 1, dz = (b[2] ?? 0) - (a[2] ?? 0);
      if (!c.semLinha) L.push([[a[0], a[1]], [b[0], b[1]]]);
      const g = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI, gl = legivel(g);
      // normal do lado de "cima" do texto (o lado para onde o texto legível aponta)
      const gr = (gl * Math.PI) / 180, ux = Math.cos(gr), uy = Math.sin(gr), nx = -uy, ny = ux;
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      if (Math.abs(dz) > 1e-6) {   // seta para onde desce, logo acima da linha
        const sx = (dz < 0 ? 1 : -1) * (b[0] - a[0]) / len, sy = (dz < 0 ? 1 : -1) * (b[1] - a[1]) / len, k = Math.min(h * 1.6, len * 0.35);
        const ax = mx + nx * h * 0.45, ay = my + ny * h * 0.45, t0 = [ax - sx * k, ay - sy * k], t1 = [ax + sx * k, ay + sy * k], q = h * 0.45;
        L.push([t0, t1], [[t1[0] - sx * q - sy * q * 0.6, t1[1] - sy * q + sx * q * 0.6], t1, [t1[0] - sx * q + sy * q * 0.6, t1[1] - sy * q - sx * q * 0.6]]);
      }
      T.push({ pos: [mx + nx * h * 1.35, my + ny * h * 1.35], texto: txt, rot: gl, alinhar: "centro" });
    } else if (c.tipo === "rumo" && p.length >= 2) {
      const [a, b] = p, len = d2(a, b) || 1, ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len, s = h * 0.9;
      L.push([[a[0], a[1]], [b[0], b[1]]]);
      L.push([[b[0] - ux * s - uy * s * 0.45, b[1] - uy * s + ux * s * 0.45], [b[0], b[1]], [b[0] - ux * s + uy * s * 0.45, b[1] - uy * s - ux * s * 0.45]]);
      const g = (Math.atan2(uy, ux) * 180) / Math.PI;
      T.push({ pos: [(a[0] + b[0]) / 2 - uy * h * 0.8, (a[1] + b[1]) / 2 + ux * h * 0.8], texto: txt, rot: legivel(g), alinhar: "centro" });
    } else if (c.tipo === "coord" && p.length >= 1) {
      const q = p[0], e = p[1] || [q[0] + h * 3, q[1] + h * 3], s = h * 0.5;
      L.push([[q[0] - s, q[1]], [q[0] + s, q[1]]], [[q[0], q[1] - s], [q[0], q[1] + s]], [[q[0], q[1]], [e[0], e[1]]]);
      T.push({ pos: [e[0] + h * 0.4, e[1]], texto: txt, rot: 0, alinhar: "esquerda" });
    } else if ((c.tipo === "raio" || c.tipo === "diametro") && p.length >= 2 && c.raio > 0) {
      const [o, e] = p, r = c.raio, dd = d2(o, e) || 1, ux = (e[0] - o[0]) / dd, uy = (e[1] - o[1]) / dd, P = [o[0] + ux * r, o[1] + uy * r], k = h * 0.9;
      const ini = c.tipo === "diametro" ? [o[0] - ux * r, o[1] - uy * r] : [o[0], o[1]], ex = dd > r ? [e[0], e[1]] : P, dir = ux >= 0 ? 1 : -1;
      L.push([ini, ex, [ex[0] + dir * h * 1.2, ex[1]]]);   // linha pelo centro e patamar horizontal
      F.push(seta(P, [ux, uy], k));
      if (c.tipo === "diametro") F.push(seta(ini, [-ux, -uy], k));
      else L.push([[o[0] - h * 0.3, o[1]], [o[0] + h * 0.3, o[1]]], [[o[0], o[1] - h * 0.3], [o[0], o[1] + h * 0.3]]);   // cruz no centro
      T.push({ pos: [ex[0] + dir * h * 1.6, ex[1]], texto: txt, rot: 0, alinhar: dir > 0 ? "esquerda" : "direita" });
    } else if (c.tipo === "chamada" && p.length >= 2) {
      const [a, b] = p, len = d2(a, b) || 1, dir = b[0] >= a[0] ? 1 : -1, fim = [b[0] + dir * h * 1.2, b[1]];
      L.push([[a[0], a[1]], [b[0], b[1]], fim]);
      F.push(seta([a[0], a[1]], [(a[0] - b[0]) / len, (a[1] - b[1]) / len], h * 0.9));
      T.push({ pos: [fim[0] + dir * h * 0.4, fim[1]], texto: txt, rot: 0, alinhar: dir > 0 ? "esquerda" : "direita" });
    }
    return { L, T, F };
  }

  /* ---------------------------------------------------------------- áreas vivas */
  function recalcularAreas() {
    const linhas = window.CAD.linhas();
    for (const c of cotas) {
      if (c.tipo !== "area" || !c.seed) continue;   // as desenhadas ponto a ponto ficam fixas
      const r = CG.regiaoComIlhasEm(linhas, c.seed[0], c.seed[1]);
      if (r) { c.pts = r.pts.map((q) => [q[0], q[1], q[2] ?? 0]); c.ilhas = opc.descontarIlhas ? r.ilhas.map((h) => h.map((q) => [q[0], q[1], q[2] ?? 0])) : []; c.erro = false; }
      else c.erro = true;   // as linhas deixaram de fechar a área: fica o último contorno
    }
  }
  // cotas associativas: os pontos apanhados num vértice do CAD (e o círculo/arco do raio e do diâmetro) seguem a linha
  const linhaDe = (id) => window.CAD.linhas().find((l) => l.id === id);
  function circuloDaLinha(l, i) {
    if (!l) return null;
    if (l.circulo || i == null) return CG.circuloDe(l);
    const P = l.pts; return P[i] && P[i + 2] ? CG.circuloPor3(P[i], P[i + 1], P[i + 2]) : null;
  }
  const afast = (c) => comEstilo(c, () => { const [a, b, o] = c.pts; return o ? CG.lado({ pts: [a, b] }, o[0], o[1]) * CG.maisProximo({ pts: [a, b] }, o[0], o[1]).d : hM(); });
  const pontoAfast = (a, b, o) => { const len = d2(a, b) || 1; return [(a[0] + b[0]) / 2 - ((b[1] - a[1]) / len) * o, (a[1] + b[1]) / 2 + ((b[0] - a[0]) / len) * o, 0]; };
  function atualizarAssociativas() {
    for (const c of cotas) {
      if (c.assoc) {
        const o = c.tipo === "distancia" && c.pts.length >= 2 ? afast(c) : null; let mudou = false;
        c.assoc.forEach((a, k) => {
          if (!a || !c.pts[k]) return;
          const l = linhaDe(a.id), v = l && l.pts.length === a.n ? l.pts[a.i] : null;
          if (!v) { c.assoc[k] = null; return; }   // o vértice deixou de existir: a cota fica onde está
          if (Math.abs(v[0] - c.pts[k][0]) > 1e-9 || Math.abs(v[1] - c.pts[k][1]) > 1e-9 || Math.abs((v[2] ?? 0) - (c.pts[k][2] ?? 0)) > 1e-9) { c.pts[k] = [v[0], v[1], v[2] ?? 0]; mudou = true; }
        });
        if (mudou && o != null) c.pts[2] = pontoAfast(c.pts[0], c.pts[1], o);   // o afastamento mantém-se
        if (!c.assoc.some(Boolean)) delete c.assoc;
      }
      if (c.circ) {
        const l = linhaDe(c.circ.id), k = l && l.pts.length === c.circ.n ? circuloDaLinha(l, c.circ.i) : null;
        if (!k) { delete c.circ; continue; }
        const dx = k.c[0] - c.pts[0][0], dy = k.c[1] - c.pts[0][1];
        c.pts = [[k.c[0], k.c[1], k.c[2] ?? 0], [c.pts[1][0] + dx, c.pts[1][1] + dy, 0]]; c.raio = k.r;
      }
    }
  }
  window.CAD.aoMudar(() => { recalcularAreas(); atualizarAssociativas(); painel(); });

  /* ---------------------------------------------------------------- desenhar */
  function desenharPrim(pr, cor, realce) {
    ctx.save(); ctx.strokeStyle = cor; ctx.fillStyle = cor; ctx.lineWidth = realce ? 2.4 : 1.2;
    for (const l of pr.L) { ctx.beginPath(); l.forEach((q, i) => { const [x, y] = paraEcra(q[0], q[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); }
    for (const f of pr.F || []) { ctx.beginPath(); f.forEach((q, i) => { const [x, y] = paraEcra(q[0], q[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); ctx.fill(); }
    for (const t of pr.T) {
      const px = Math.max(1, (t.h ?? hM()) * S.cam.esc); if (px < 3) continue;
      const [x, y] = paraEcra(t.pos[0], t.pos[1]), linhas = String(t.texto).split("\n");
      ctx.save(); ctx.translate(x, y); ctx.rotate((-(t.rot || 0) * Math.PI) / 180);
      ctx.font = `${px * 1.38}px Segoe UI, Arial`; ctx.textAlign = t.alinhar === "centro" ? "center" : t.alinhar === "direita" ? "right" : "left"; ctx.textBaseline = "middle";
      ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.85)";
      linhas.forEach((ln, i) => { const yy = (i - (linhas.length - 1) / 2) * px * 1.45; ctx.strokeText(ln, 0, yy); ctx.fillText(ln, 0, yy); });
      ctx.restore();
    }
    ctx.restore();
  }
  const anteriorBase = window.desenharAnalise;
  window.desenharAnalise = () => {
    anteriorBase?.();
    if (!opc.mostrar) return;
    for (const c of cotas) if (c.visivel !== false) desenharPrim(primitivas(c), corDe(c), false);
  };
  const anteriorSobre = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = () => {
    anteriorSobre?.();
    for (const c of cotas) if (selCotas.has(c.id)) desenharPrim(primitivas(c), "#f2c200", true);
    if (!emCota()) return;
    // pré-visualização da cota em curso (ou do medir)
    const t = tipo(), pp = cursor ? [...pontos, [cursor.x, cursor.y, cursor.z]] : pontos;
    if (t === "continua" || t === "base") {
      const ref = refSerie();
      if (ref) desenharPrim(primitivas(ref), "#f2c200", true);
      if (ref && cursor) desenharPrim(primitivas({ tipo: "distancia", pts: proximaEmSerie([cursor.x, cursor.y, cursor.z], ref, t === "base"), estilo: ref.estilo }), "#f2c200", false);
    } else if (t === "medir" || (t === "area" && pontos.length)) {
      if (pp.length >= 2) { ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.setLineDash([6, 4]); ctx.lineWidth = 1.5; ctx.beginPath();
        pp.forEach((q, i) => { const [x, y] = paraEcra(q[0], q[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
        if (t === "area" && pp.length >= 3) ctx.closePath(); ctx.stroke(); ctx.restore(); }
    } else if (pp.length >= (t === "coord" ? 1 : 2)) desenharPrim(primitivas({ tipo: t, pts: pp, estilo: estiloNovo(), raio: alvoCirc?.raio, texto: t === "chamada" ? "…" : undefined }), "#f2c200", false);
    if ((t === "raio" || t === "diametro") && alvoCirc) { ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 2; const [x, y] = paraEcra(pontos[0][0], pontos[0][1]); ctx.beginPath(); ctx.arc(x, y, alvoCirc.raio * S.cam.esc, 0, 2 * Math.PI); ctx.stroke(); ctx.restore(); }
    if (cursor) window.CAD.marcarSnap(cursor);
  };

  /* ---------------------------------------------------------------- selecionar */
  function cotaEm(sx, sy) {
    let melhor = null, dm = 8;
    for (const c of [...cotas].reverse()) {
      if (c.visivel === false || !opc.mostrar) continue;
      const pr = primitivas(c);
      for (const l of pr.L) for (let i = 1; i < l.length; i++) {   // distância às linhas, no ecrã
        const [ax, ay] = paraEcra(l[i - 1][0], l[i - 1][1]), [bx, by] = paraEcra(l[i][0], l[i][1]);
        const vx = bx - ax, vy = by - ay, t = Math.max(0, Math.min(1, ((sx - ax) * vx + (sy - ay) * vy) / (vx * vx + vy * vy || 1)));
        const d = Math.hypot(ax + t * vx - sx, ay + t * vy - sy); if (d < dm) { dm = d; melhor = c; }
      }
      for (const t of pr.T) {   // dentro do retângulo do texto (rodado)
        const px = Math.max(1, (t.h ?? hM()) * S.cam.esc), [X, Y] = paraEcra(t.pos[0], t.pos[1]), a = ((t.rot || 0) * Math.PI) / 180, linhas = String(t.texto).split("\n");
        const dx = sx - X, dy = sy - Y, u = dx * Math.cos(a) - dy * Math.sin(a), v = dx * Math.sin(a) + dy * Math.cos(a);
        const w = px * 0.72 * Math.max(...linhas.map((l) => l.length)), hh = px * 1.45 * linhas.length;
        const dentro = Math.abs(v) <= hh / 2 + 4 && (t.alinhar === "centro" ? Math.abs(u) <= w / 2 + 4 : t.alinhar === "direita" ? u <= 4 && u >= -w - 4 : u >= -4 && u <= w + 4);
        if (dentro) return c;
      }
    }
    return melhor;
  }
  function selecionar(c, juntar) {
    if (juntar) { if (c) selCotas.has(c.id) ? selCotas.delete(c.id) : selCotas.add(c.id); }
    else selCotas = new Set(c ? [c.id] : []);
    sel = selCotas.size === 1 ? [...selCotas][0] : null; painel(); desenhar();
    if (selCotas.size) mensagem(selCotas.size === 1 ? IDIOMA.t("1 cota selecionada: arraste para ajustar; Delete apaga; Shift + clique junta; Esc limpa.") : IDIOMA.t("{n} cotas selecionadas: arraste para ajustar; Delete apaga; Shift + clique junta; Esc limpa.", { n: selCotas.size }));
  }
  // arrastar a cota selecionada (antes do mapa, para a vista não se mover)
  cv.addEventListener("mousedown", (e) => {
    if (!window.SETA?.ativa() || !window.SETA.deixa("cotas") || !selCotas.size || e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey) return;
    const r = cv.getBoundingClientRect(), c = cotaEm(e.clientX - r.left, e.clientY - r.top);
    if (!c || !selCotas.has(c.id)) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const [x, y] = paraMundo(e.clientX - r.left, e.clientY - r.top);
    arrasto = { c, x0: x, y0: y, orig: structuredClone(c.pts), seed: c.seed ? c.seed.slice() : null, moveu: false };
  }, true);
  window.addEventListener("mousemove", (e) => {
    if (!arrasto) return;
    e.stopImmediatePropagation();
    const r = cv.getBoundingClientRect(), [x, y] = paraMundo(e.clientX - r.left, e.clientY - r.top), dx = x - arrasto.x0, dy = y - arrasto.y0, c = arrasto.c, o = arrasto.orig;
    arrasto.moveu = arrasto.moveu || Math.hypot(dx, dy) * S.cam.esc > 3;
    if (c.tipo === "distancia") c.pts = [o[0], o[1], [x, y, 0]];   // o afastamento segue o rato
    else if (["coord", "raio", "diametro"].includes(c.tipo)) c.pts = [o[0], [(o[1] || o[0])[0] + dx, (o[1] || o[0])[1] + dy, 0]];   // só a etiqueta
    else { c.pts = o.map((q) => [q[0] + dx, q[1] + dy, q[2] ?? 0]); if (arrasto.seed) c.seed = [arrasto.seed[0] + dx, arrasto.seed[1] + dy]; }
    desenhar();
  }, true);
  window.addEventListener("mouseup", (e) => { if (!arrasto) return; e.stopImmediatePropagation(); const m = arrasto.moveu, c = arrasto.c; arrasto = null; if (m) { if (c.assoc && !["distancia", "coord", "raio", "diametro"].includes(c.tipo)) delete c.assoc; gravar(); mensagem(IDIOMA.t("Cota ajustada.")); } }, true);
  // as cotas dentro de uma área (locais): inteiras lá dentro ou, com cruzar, também as que tocam nela (topo_seta.js)
  function naArea(P, cruzar) {
    const D = window.CAD.nucleo.dentroDe, lado = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) > 0;
    const corta = (a, b, c, d) => lado(c, d, a) !== lado(c, d, b) && lado(a, b, c) !== lado(a, b, d);
    return !opc.mostrar ? [] : cotas.filter((c) => {
      if (c.visivel === false) return false;
      const pr = primitivas(c), vs = [...pr.L.flat(), ...pr.T.map((t) => t.pos)]; if (!vs.length) return false;
      const dentro = vs.map((q) => D(q[0], q[1], P));
      return dentro.every(Boolean) || (cruzar && (dentro.some(Boolean) || pr.L.some((l) => l.some((q, i) => i && P.some((a, k) => corta(l[i - 1], q, a, P[(k + 1) % P.length]))))));
    }).map((c) => c.id);
  }

  /* ---------------------------------------------------------------- medir */
  function medir(pts) {
    if (pts.length < 2) return null;
    let L2 = 0, L3 = 0;
    for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], d = d2(a, b); L2 += d; L3 += Math.hypot(d, (b[2] ?? 0) - (a[2] ?? 0)); }
    const a = pts[0], b = pts[pts.length - 1], dz = (b[2] ?? 0) - (a[2] ?? 0), dh = d2(a, b);
    return { n: pts.length, L2, L3, dz, inc: dh ? (dz / dh) * 100 : 0, az: azimute(a, b), dh,
             area: pts.length >= 3 ? areaPol(pts) : null, perim: pts.length >= 3 ? L2 + d2(b, a) : null };
  }

  /* ---------------------------------------------------------------- cliques e teclas */
  function criar(t, pts, extra = {}) {
    const c = { id: novoId(), tipo: t, pts: pts.map((q) => [q[0], q[1], q[2] ?? 0]), visivel: true, ...extra };
    const assoc = pts.map((q) => q.a || null); if (assoc.some(Boolean) && !c.assoc) c.assoc = assoc;   // pontos presos a vértices do CAD
    if (!("estilo" in extra) && estiloNovo()) c.estilo = estiloNovo();
    cotas.push(c); sel = c.id; gravar(); mensagem(IDIOMA.t("Cota ({tipo}): {texto}", { tipo: TIPOS[t].nome.toLowerCase(), texto: textoDe(c).replace(/\n/g, " · ") }));
  }
  // cotas em série (contínua e de base): a de referência e a cota seguinte
  function refSerie() {
    const ok = (c) => c && c.tipo === "distancia" && c.pts.length >= 2 && c.visivel !== false;
    const porId = (id) => cotas.find((c) => c.id === id);
    return [porId(serie?.ref), porId(sel), [...cotas].reverse().find(ok)].find(ok) || null;
  }
  function proximaEmSerie(q, ref, base) {
    const o = afast(ref), a = base ? ref.pts[0] : ref.pts[1];
    const o2 = base ? o + (Math.sign(o) || 1) * comEstilo(ref, () => hM() * 2.2) : o;
    const pts = [Object.assign(a.slice(0, 3), { a: ref.assoc?.[base ? 0 : 1] || null }), q, pontoAfast(a, q, o2)];
    return pts;
  }
  // o círculo (ou o arco) do CAD perto do clique, para o raio e o diâmetro
  function circuloEm(x, y) {
    let melhor = null, dm = 8 / S.cam.esc;
    for (const l of window.CAD.linhas()) { if (window.CAD.nucleo?.visivel && !window.CAD.nucleo.visivel(l)) continue;
      const m = CG.maisProximo(l, x, y); if (m && m.d < dm) { dm = m.d; melhor = { l, m }; } }
    if (!melhor) return null;
    const { l, m } = melhor, P = l.pts;
    const i = l.circulo ? null : Math.max(0, Math.min(P.length - 3, m.seg - (m.t < 0.5 ? 1 : 0)));
    const k = circuloDaLinha(l, i);
    return k && k.r < 1e6 ? { ...k, circ: { id: l.id, i, n: P.length }, reta: false } : { reta: true };
  }
  const anteriorClique = window.cliqueAnalise;
  window.cliqueAnalise = (f, x, y, e) => {
    if (!String(f).startsWith("cota:")) return anteriorClique ? anteriorClique(f, x, y, e) : false;
    const r = cv.getBoundingClientRect(), t = tipo();
    if (t === "selecionar") { const c = cotaEm(e.clientX - r.left, e.clientY - r.top); if (c || !e.shiftKey) selecionar(c, e.shiftKey); return true; }
    const p = window.CAD.snap(e.clientX - r.left, e.clientY - r.top), q = Object.assign([p.x, p.y, p.z], { a: p.fonte?.l?.id ? { id: p.fonte.l.id, i: p.fonte.i, n: p.fonte.l.pts.length } : null });
    if (t === "continua" || t === "base") {
      const ci = !p.snap ? cotaEm(e.clientX - r.left, e.clientY - r.top) : null;
      if (ci && ci.tipo === "distancia") { serie = { ref: ci.id }; sel = ci.id; selCotas = new Set([ci.id]); mensagem(IDIOMA.t("{nome}: a partir da cota de {ci}. Clique o ponto seguinte.", { nome: TIPOS[t].nome, ci: textoDe(ci) })); desenhar(); return true; }
      const ref = refSerie();
      if (!ref) { mensagem(IDIOMA.t("Ainda não há cotas de distância: faça uma (Distância) ou clique numa.")); return true; }
      criar("distancia", proximaEmSerie(q, ref, t === "base"), { estilo: ref.estilo });
      serie = { ref: cotas.at(-1).id }; return true;
    }
    if ((t === "raio" || t === "diametro") && !pontos.length) {
      const k = circuloEm(x, y);
      if (!k) { mensagem(IDIOMA.t("Clique em cima de um círculo ou de um arco do CAD.")); return true; }
      if (k.reta) { mensagem(IDIOMA.t("Essa linha é reta ali: escolha um círculo ou um troço em arco.")); return true; }
      alvoCirc = { raio: k.r, circ: k.circ }; pontos = [[k.c[0], k.c[1], k.c[2] ?? 0]];
      mensagem(IDIOMA.t("{nome}: R = {r} m. Clique onde fica o texto.", { nome: TIPOS[t].nome, r: num(k.r) })); desenhar(); return true;
    }
    if (t === "area" && !pontos.length) {   // dentro de uma área fechada pelas linhas do CAD?
      const reg = CG.regiaoComIlhasEm(window.CAD.linhas(), x, y);
      if (reg && !p.snap) { criar("area", reg.pts, { seed: [x, y], ilhas: opc.descontarIlhas ? reg.ilhas.map((h) => h.map((q) => [q[0], q[1], q[2] ?? 0])) : [] }); return true; }
    }
    if (t === "inclinacao" && !pontos.length && (!p.snap || ["meio", "proximo", "perpendicular"].includes(p.tipo))) {
      let melhor = null, dm = 8 / S.cam.esc;
      for (const l of window.CAD.linhas()) { const m = CG.maisProximo(l, x, y); if (m && m.d < dm) { dm = m.d; melhor = l; } }
      if (melhor) {
        const segs = CG.segs(melhor);
        for (const [i, j] of segs) cotas.push({ id: novoId(), tipo: "inclinacao", pts: [melhor.pts[i].slice(), melhor.pts[j].slice()].map((q) => [q[0], q[1], q[2] ?? 0]), semLinha: true, visivel: true });
        gravar(); mensagem(segs.length === 1 ? IDIOMA.t("Inclinação em 1 troço da linha ({camada}).", { camada: melhor.camada }) : IDIOMA.t("Inclinação em {n} troços da linha ({camada}).", { n: segs.length, camada: melhor.camada })); return true;
      }
    }
    if (t === "medir" && medida?.fim) { pontos = []; medida = null; }
    pontos.push(q);
    if (t === "medir") { medida = medir(pontos); painel(); desenhar(); return true; }
    if (pontos.length >= TIPOS[t].pts) {
      const pts = pontos; pontos = [];
      if (t === "raio" || t === "diametro") { const k = alvoCirc; alvoCirc = null; criar(t, pts, { raio: k.raio, circ: k.circ }); return true; }
      if (t === "chamada") {
        window.PEDIR.um(IDIOMA.t("Texto da chamada:"), "").then((r) => {
          const txt = (r || "").trim();
          if (!txt) { mensagem(IDIOMA.t("Chamada cancelada (sem texto).")); desenhar(); return; }
          criar(t, pts, { texto: txt });
        }); return true;
      }
      criar(t, pts); return true;
    }
    mensagem(TIPOS[t].pts === Infinity ? IDIOMA.t("{nome}: ponto {n} de vários.", { nome: TIPOS[t].nome, n: pontos.length }) : IDIOMA.t("{nome}: ponto {n} de {total}.", { nome: TIPOS[t].nome, n: pontos.length, total: TIPOS[t].pts })); desenhar(); return true;
  };
  function terminar() {
    const t = tipo();
    if (t === "area" && pontos.length >= 3) { const pts = pontos; pontos = []; criar("area", pts); return true; }
    if (t === "medir") { if (medida) medida.fim = true; painel(); return true; }
    return false;
  }
  window.addEventListener("mousemove", (e) => {
    if (!emCota()) { if (cursor) { cursor = null; desenharLeve(); } return; }
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (sx < 0 || sy < 0 || sx > r.width || sy > r.height) return;
    cursor = window.CAD.snap(sx, sy);
    $("#coords").textContent = `E ${(cursor.x + S.ox).toFixed(3)}   N ${(cursor.y + S.oy).toFixed(3)}   Z ${Number(cursor.z).toFixed(3)}`;
    if (tipo() === "medir" && pontos.length && !medida?.fim) { const m = medir([...pontos, [cursor.x, cursor.y, cursor.z]]); if (m) { m.provisoria = true; medida = m; painelMedida(); } }
    desenharLeve();
  });
  const anteriorTecla = window.teclaAnalise;
  window.teclaAnalise = (f, e) => {
    if (!emCota()) return anteriorTecla ? anteriorTecla(f, e) : false;
    if (e.key === "Escape") {
      if (pontos.length || medida) { pontos = []; medida = null; alvoCirc = null; painel(); desenhar(); }
      else if (tipo() !== "selecionar") ferramenta("cota:selecionar");
      else selecionar(null, false);
      return true;
    }
    if (e.key === "Delete" && selCotas.size) { const n = selCotas.size; cotas = cotas.filter((c) => !selCotas.has(c.id)); selCotas.clear(); sel = null; gravar(); mensagem(n === 1 ? IDIOMA.t("1 cota apagada.") : IDIOMA.t("{n} cotas apagadas.", { n })); return true; }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault?.(); if (!terminar()) { pontos = []; if (tipo() !== "selecionar") ferramenta("cota:selecionar"); } return true; }
    if (e.key === "Backspace" && pontos.length) { pontos.pop(); medida = medir(pontos); painel(); desenhar(); return true; }
    return anteriorTecla ? anteriorTecla(f, e) : false;
  };
  const anteriorFerr = window.ferramenta;
  window.ferramenta = (f) => { anteriorFerr(f); pontos = []; serie = null; alvoCirc = null; if (!String(f).startsWith("cota:")) { cursor = null; } else { medida = null; mensagem(`${TIPOS[tipo()].nome}: ${TIPOS[tipo()].ajuda}`); } painel(); };

  /* ---------------------------------------------------------------- painel */
  const caixa = document.getElementById("cotas-painel");
  const css = document.createElement("style");
  css.textContent = `
  #cotas-painel { overflow-x: hidden; font-size: 12px; }
  #cotas-painel .ferrs { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 4px; margin-bottom: 6px; }
  #cotas-painel .ferrs button { padding: 4px 2px; font-size: 12px; white-space: nowrap; }
  #cotas-painel .ferrs button[aria-pressed=true] { background: var(--destaque); color: #1c2126; border-color: var(--destaque); }
  #cotas-painel .medida { border: 1px solid var(--destaque); border-radius: 6px; padding: 8px; margin: 6px 0; display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; font-variant-numeric: tabular-nums; }
  #cotas-painel .medida b { text-align: right; } #cotas-painel .medida .bts { grid-column: 1 / -1; display: flex; gap: 4px; flex-wrap: wrap; margin-top: 4px; }
  #cotas-painel .op { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 8px; margin: 6px 0; } #cotas-painel .op label { margin: 0; }
  #cotas-painel .op select, #cotas-painel .op input { width: 100%; min-width: 0; }
  #cotas-painel .ck { display: flex; gap: 4px 12px; flex-wrap: wrap; margin: 4px 0 8px; } #cotas-painel .ck label { margin: 0; display: flex; gap: 4px; align-items: center; }
  #cotas-painel .ct { display: grid; grid-template-columns: 14px minmax(0, 1fr) auto; gap: 6px; align-items: center; padding: 4px 2px; border-bottom: 1px solid var(--linha); }
  #cotas-painel .ct.sel { outline: 1px solid var(--destaque); border-radius: 4px; } #cotas-painel .ct > span:first-of-type { cursor: pointer; } #cotas-painel .ct span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #cotas-painel .ct small { color: var(--suave); } #cotas-painel .ct button { padding: 0 5px; font-size: 12px; } #cotas-painel .ct input[type=checkbox] { margin: 0; }`;
  document.head.appendChild(css);
  function htmlMedida() {
    const m = medida; if (!m) return emCota() && tipo() === "medir" ? `<p class="nota">${IDIOMA.t("Clique o primeiro ponto.")}</p>` : "";
    return `<div class="medida"><span>${IDIOMA.t("Pontos")}</span><b>${m.n}${m.provisoria ? IDIOMA.t(" (+ rato)") : ""}</b>
      <span>${IDIOMA.t("Distância 2D")}</span><b>${num(m.L2, 3)} m</b><span>${IDIOMA.t("Distância 3D")}</span><b>${num(m.L3, 3)} m</b>
      <span>${IDIOMA.t("Desnível (1.º → último)")}</span><b>${num(m.dz, 3)} m</b><span>${IDIOMA.t("Inclinação")}</span><b>${num(m.inc, 2)} %</b>
      <span>${opc.direcao === "rumo" ? IDIOMA.t("Rumo") : IDIOMA.t("Azimute")}</span><b>${opc.direcao === "rumo" ? rumo(m.az) : ang(m.az)}</b>
      ${m.area != null ? `<span>${IDIOMA.t("Perímetro")}</span><b>${num(m.perim, 3)} m</b><span>${IDIOMA.t("Área")}</span><b>${num(m.area, 3)} m²</b>` : ""}
      ${!m.provisoria ? `<span class="bts">${m.n === 2 ? `<button id="ct-gd">${IDIOMA.t("Guardar como cota de distância")}</button><button id="ct-gi">${IDIOMA.t("Guardar como inclinação")}</button>` : ""}${m.n >= 3 ? `<button id="ct-ga">${IDIOMA.t("Guardar como cota de área")}</button>` : ""}</span>` : ""}</div>`;
  }
  function painelMedida() { const b = caixa?.querySelector("#ct-medida"); if (b) { b.innerHTML = htmlMedida(); ligarMedida(); } }
  function ligarMedida() {
    const gd = caixa.querySelector("#ct-gd"); if (gd) gd.onclick = () => { const p = medida.pts || pontos; criar("distancia", p.slice(0, 2)); pontos = []; medida = null; painel(); };
    const gi = caixa.querySelector("#ct-gi"); if (gi) gi.onclick = () => { criar("inclinacao", pontos.slice(0, 2)); pontos = []; medida = null; painel(); };
    const ga = caixa.querySelector("#ct-ga"); if (ga) ga.onclick = () => { criar("area", pontos.slice()); pontos = []; medida = null; painel(); };
  }
  const NOMES = { distancia: "↔", area: "▱", angulo: "∠", rumo: "➚", coord: "⌖", inclinacao: "⟋", raio: "R", diametro: "Ø", chamada: "↖" };
  function painel() {
    if (!caixa) return;
    const t = emCota() ? tipo() : null, E = estiloDe({ estilo: estiloNovo() });
    caixa.innerHTML = `
      <div class="ferrs">${Object.entries(TIPOS).map(([n, d]) => `<button data-ct="${n}" aria-pressed="${t === n}" title="${escapar(d.ajuda)}">${d.nome}</button>`).join("")}</div>
      <p class="nota so-coluna" style="margin:0 0 4px">${t ? escapar(TIPOS[t].ajuda) : IDIOMA.t("Escolha Medir ou um tipo de cota. Os snaps são os do CAD. Esc sai; Espaço/Enter termina.")}</p>
      <div id="ct-medida">${htmlMedida()}</div>
      <div class="op">
        <label title="${IDIOMA.t("As cotas novas usam este estilo; os campos com * mudam o estilo escolhido")}">${IDIOMA.t("Estilo de cota")}<select id="ct-est">${[ESTILO_PADRAO, ...Object.keys(opc.estilos || {})].map((n) => `<option ${n === (opc.estilo || ESTILO_PADRAO) ? "selected" : ""}>${escapar(n)}</option>`).join("")}</select></label>
        <label>${IDIOMA.t("Pontas das cotas *")}<select id="ct-term">${[["obliquo", IDIOMA.t("traço oblíquo")], ["seta", IDIOMA.t("seta")], ["ponto", IDIOMA.t("ponto")]].map(([v, n]) => `<option value="${v}" ${E.term === v ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        <span class="grupo-botoes" style="grid-column:1/-1;display:flex;gap:4px;flex-wrap:wrap"><button id="ct-est-novo" title="${IDIOMA.t("Novo estilo a partir dos valores atuais")}">${IDIOMA.t("Novo estilo")}</button>${opc.estilo && opc.estilo !== ESTILO_PADRAO ? `<button id="ct-est-del">${IDIOMA.t("Apagar estilo")}</button>` : ""}${selCotas.size ? `<button id="ct-est-apl" title="${IDIOMA.t("Põe as cotas selecionadas neste estilo")}">${IDIOMA.t("Aplicar às selecionadas")}</button>` : ""}</span>
        <label>${IDIOMA.t("Casas decimais *")}<input type="number" id="ct-dec" min="0" max="4" value="${E.dec}"></label>
        <label>${IDIOMA.t("Ângulos em")}<select id="ct-ang"><option value="gms" ${opc.angulo === "gms" ? "selected" : ""}>${IDIOMA.t("graus° ' \"")}</option><option value="decimal" ${opc.angulo === "decimal" ? "selected" : ""}>${IDIOMA.t("graus decimais")}</option><option value="grados" ${opc.angulo === "grados" ? "selected" : ""}>${IDIOMA.t("grados (gon)")}</option></select></label>
        <label>${IDIOMA.t("Direção como")}<select id="ct-dir"><option value="azimute" ${opc.direcao !== "rumo" ? "selected" : ""}>${IDIOMA.t("azimute")}</option><option value="rumo" ${opc.direcao === "rumo" ? "selected" : ""}>${IDIOMA.t("rumo (N…E)")}</option></select></label>
        <label>${IDIOMA.t("Altura do texto (mm) *")}<input type="number" id="ct-h" step="0.1" min="0.1" value="${E.altura ?? cfg().altura_texto_mm ?? 2}"></label>
        <label>${IDIOMA.t("Cor *")}<input type="color" id="ct-cor" value="${E.cor}"></label>
        <label>${IDIOMA.t("Camada (DXF)")}<input id="ct-cam" list="ct-camadas" value="${escapar(opc.camada)}"><datalist id="ct-camadas">${((typeof REGRAS !== "undefined" && REGRAS?.camadas) || []).map((c) => `<option value="${escapar(c.nome)}">`).join("")}</datalist></label></div>
      <div class="ck"><label><input type="checkbox" id="ct-mostrar" ${opc.mostrar ? "checked" : ""}> ${IDIOMA.t("Mostrar as cotas")}</label>
        <label><input type="checkbox" id="ct-inc" ${opc.inclinacao ? "checked" : ""}> ${IDIOMA.t("Desnível e inclinação nas distâncias")}</label>
        <label><input type="checkbox" id="ct-per" ${opc.perimetro ? "checked" : ""}> ${IDIOMA.t("Perímetro nas áreas")}</label>
        <label title="${IDIOMA.t("Nas cotas de área criadas com um clique dentro de uma área: desconta as áreas fechadas lá dentro (edifícios…)")}"><input type="checkbox" id="ct-ilhas" ${opc.descontarIlhas ? "checked" : ""}> ${IDIOMA.t("Descontar as áreas fechadas lá dentro")}</label></div>
      ${cotas.map((c) => `<div class="ct ${selCotas.has(c.id) ? "sel" : ""}" data-linha="${c.id}"><input type="checkbox" data-vis="${c.id}" ${c.visivel !== false ? "checked" : ""} title="${IDIOMA.t("Mostrar")}">
        <span title="${escapar(textoDe(c))}">${NOMES[c.tipo] || ""} ${escapar(textoDe(c).replace(/\n/g, " · "))}${c.texto && c.tipo !== "chamada" ? " <small>" + IDIOMA.t("(texto próprio)") + "</small>" : ""}${c.estilo ? ` <small>· ${escapar(c.estilo)}</small>` : ""}${c.assoc || c.circ ? ` <small title="${IDIOMA.t("Acompanha as linhas do CAD")}">${IDIOMA.t("· associativa")}</small>` : ""}${c.tipo === "area" && c.seed ? ` <small title="${IDIOMA.t("Acompanha as linhas do CAD")}">${IDIOMA.t("· viva")}</small>` : ""}${c.erro ? ` <small style="color:#ff8a8a">${IDIOMA.t("· as linhas deixaram de fechar a área")}</small>` : ""}</span>
        <span><button data-ir="${c.id}" title="${IDIOMA.t("Ir para a cota")}">◎</button><button data-ed="${c.id}" title="${IDIOMA.t("Texto próprio (em vez do valor)")}">✎</button><button class="x" data-del="${c.id}" title="${IDIOMA.t("Apagar")}">✕</button></span></div>
        ${editar === c.id ? `<div style="display:grid;gap:4px;margin:4px 0 8px"><label style="margin:0">${IDIOMA.t("Texto próprio (vazio = o valor medido)")}<textarea id="ct-txt" rows="2" style="width:100%;font:inherit">${escapar(c.texto || "")}</textarea></label>
          <div class="grupo-botoes"><button class="principal" id="ct-ok">${IDIOMA.t("Guardar")}</button><button id="ct-x">${IDIOMA.t("Fechar")}</button></div></div>` : ""}`).join("")}
      ${!cotas.length ? `<p class="nota">${IDIOMA.t("Ainda sem cotas.")}</p>` : `<p class="nota">${cotas.length === 1 ? IDIOMA.t("1 cota · sai no DXF da planta, na camada {camada}.", { camada: escapar(opc.camada) }) : IDIOMA.t("{n} cotas · saem no DXF da planta, na camada {camada}.", { n: cotas.length, camada: escapar(opc.camada) })}</p>`}`;
    ligar();
  }
  function ligar() {
    const $c = (s) => caixa.querySelector(s), porId = (id) => cotas.find((c) => c.id === id);
    caixa.querySelectorAll("[data-ct]").forEach((b) => b.onclick = () => { const n = b.dataset.ct; ferramenta(emCota() && tipo() === n ? "cad:selecionar" : "cota:" + n); });
    const muda = (id, k, f = (v) => v) => { const el = $c(id); if (el) el.onchange = () => { opc[k] = f(el.type === "checkbox" ? el.checked : el.value); guardarOpc(); gravar(); }; };
    // os campos do estilo escolhido (no "Padrão" são as opções gerais)
    const mudaE = (id, k, f = (v) => v) => { const el = $c(id); if (el) el.onchange = () => { const alvo = estiloNovo() ? opc.estilos[opc.estilo] : opc; alvo[k] = f(el.value); guardarOpc(); gravar(); }; };
    mudaE("#ct-dec", "dec", (v) => Math.max(0, Math.min(4, +v || 0))); mudaE("#ct-h", "altura", (v) => +v || null); mudaE("#ct-cor", "cor"); mudaE("#ct-term", "term");
    const es = $c("#ct-est"); if (es) es.onchange = () => { opc.estilo = es.value; guardarOpc(); painel(); };
    const en = $c("#ct-est-novo"); if (en) en.onclick = async () => {
      const nome = (await window.PEDIR.um(IDIOMA.t("Nome do novo estilo de cota:"), IDIOMA.t("Estilo {n}", { n: Object.keys(opc.estilos || {}).length + 1 })) || "").trim();
      if (!nome || nome === ESTILO_PADRAO) return;
      const E = estiloDe({ estilo: estiloNovo() }); opc.estilos = { ...(opc.estilos || {}), [nome]: { dec: E.dec, altura: E.altura ?? cfg().altura_texto_mm ?? 2, term: E.term, cor: E.cor } };
      opc.estilo = nome; guardarOpc(); gravar(); mensagem(IDIOMA.t("Estilo de cota “{nome}” criado: as cotas novas usam-no.", { nome }));
    };
    const ed = $c("#ct-est-del"); if (ed) ed.onclick = () => {
      const nome = opc.estilo; delete opc.estilos[nome]; for (const c of cotas) if (c.estilo === nome) delete c.estilo;
      opc.estilo = ESTILO_PADRAO; guardarOpc(); gravar(); mensagem(IDIOMA.t("Estilo “{nome}” apagado: as cotas dele passam ao Padrão.", { nome }));
    };
    const ea = $c("#ct-est-apl"); if (ea) ea.onclick = () => { const n = estiloNovo(); for (const c of cotas) if (selCotas.has(c.id)) { if (n) c.estilo = n; else delete c.estilo; } gravar(); mensagem(selCotas.size === 1 ? IDIOMA.t("1 cota passou ao estilo {estilo}.", { estilo: opc.estilo || ESTILO_PADRAO }) : IDIOMA.t("{n} cotas passaram ao estilo {estilo}.", { n: selCotas.size, estilo: opc.estilo || ESTILO_PADRAO })); };
    muda("#ct-cam", "camada", (v) => String(v).trim().toUpperCase() || "COTAS");
    muda("#ct-mostrar", "mostrar"); muda("#ct-inc", "inclinacao"); muda("#ct-per", "perimetro");
    const ci = $c("#ct-ilhas"); if (ci) ci.onchange = () => { opc.descontarIlhas = ci.checked; guardarOpc(); recalcularAreas(); gravar(); };
    caixa.querySelectorAll("[data-vis]").forEach((x) => x.onchange = () => { porId(x.dataset.vis).visivel = x.checked; gravar(); });
    caixa.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => { cotas = cotas.filter((c) => c.id !== b.dataset.del); selCotas.delete(b.dataset.del); if (sel === b.dataset.del) sel = null; gravar(); });
    caixa.querySelectorAll("[data-linha] > span:first-of-type").forEach((x) => x.onclick = (e) => selecionar(porId(x.parentElement.dataset.linha), e.shiftKey));
    caixa.querySelectorAll("[data-ed]").forEach((b) => b.onclick = () => { editar = editar === b.dataset.ed ? null : b.dataset.ed; selCotas = new Set([b.dataset.ed]); sel = b.dataset.ed; painel(); desenhar(); });
    caixa.querySelectorAll("[data-ir]").forEach((b) => b.onclick = () => {
      const c = porId(b.dataset.ir); sel = c.id; selCotas = new Set([c.id]); const xs = c.pts.map((q) => q[0]), ys = c.pts.map((q) => q[1]);
      S.cam.cx = (Math.min(...xs) + Math.max(...xs)) / 2; S.cam.cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      S.cam.esc = Math.min(S.cam.esc * 4, 0.5 * Math.min(W() / Math.max(1, Math.max(...xs) - Math.min(...xs)), H() / Math.max(1, Math.max(...ys) - Math.min(...ys))));
      painel(); desenhar();
    });
    const ok = $c("#ct-ok"); if (ok) { const c = porId(editar);
      ok.onclick = () => { c.texto = $c("#ct-txt").value.trim() || undefined; if (!c.texto) delete c.texto; editar = null; gravar(); };
      $c("#ct-x").onclick = () => { editar = null; painel(); }; }
    ligarMedida();
  }

  /* ---------------------------------------------------------------- gravar, carregar, desfazer */
  const abs = (q) => [+(q[0] + S.ox).toFixed(4), +(q[1] + S.oy).toFixed(4), +(+(q[2] ?? 0)).toFixed(4)];
  const dadosAnteriores = window.dadosSuperficie;
  window.dadosSuperficie = () => {
    const d = dadosAnteriores();
    d.desenho = { ...(d.desenho || {}), cotasOpc: opc,
      cotas: cotas.map((c) => ({ ...c, pts: c.pts.map(abs), ...(c.seed ? { seed: abs(c.seed) } : {}), ...(c.ilhas ? { ilhas: c.ilhas.map((h) => h.map(abs)) } : {}) })),
      // para o DXF: as linhas e os textos tal como no ecrã
      cotasDxf: opc.mostrar ? cotas.filter((c) => c.visivel !== false).map((c) => { const pr = primitivas(c);
        return { linhas: pr.L.map((l) => l.map((q) => abs(q).slice(0, 2))), textos: pr.T.map((t) => ({ ...t, pos: abs(t.pos).slice(0, 2) })),
          cheios: (pr.F || []).map((f) => f.map((q) => abs(q).slice(0, 2))), cor: corDe(c) }; }) : [],
      cotasCamada: opc.camada, cotasAltura: +(opc.altura || cfg().altura_texto_mm || 2) };
    return d;
  };
  const carregarAnterior = window.carregarSuperficie;
  window.carregarSuperficie = (d) => {
    carregarAnterior(d);
    const dd = d.desenho || {}, loc = (q) => [q[0] - S.ox, q[1] - S.oy, +q[2] || 0];
    if (dd.cotasOpc) opc = { ...opc, ...dd.cotasOpc, estilos: { ...(dd.cotasOpc.estilos || {}) } };
    cotas = (dd.cotas || []).map((c) => ({ ...c, pts: (c.pts || []).map(loc), ...(c.seed ? { seed: loc(c.seed) } : {}), ...(c.ilhas ? { ilhas: c.ilhas.map((h) => h.map(loc)) } : {}) }));
    recalcularAreas(); atualizarAssociativas();
    sel = null; selCotas = new Set(); editar = null; pontos = []; medida = null; painel();
  };
  window.COTAS = {
    // menu do botão direito: cota de área viva de uma polilinha fechada (semente num ponto de dentro)
    areaDeLinha: (l) => {
      const P = l.pts, c = CG.centroide(P); let sem = CG.dentroPol(c[0], c[1], P) ? c : null;
      if (!sem) {   // polígono côncavo: o meio do primeiro troço de dentro, numa horizontal pelo centroide
        const xs = []; P.forEach((p, i) => { const q = P[(i + 1) % P.length]; if ((p[1] > c[1]) !== (q[1] > c[1])) xs.push(p[0] + ((c[1] - p[1]) * (q[0] - p[0])) / (q[1] - p[1])); });
        xs.sort((a, b) => a - b); if (xs.length >= 2) sem = [(xs[0] + xs[1]) / 2, c[1]];
      }
      let reg = sem && CG.regiaoComIlhasEm(window.CAD.linhas(), sem[0], sem[1]);
      const aP = Math.abs(CG.areaAssinada(P));   // outras linhas a cortar a área: fica a da polilinha, fixa
      if (reg && Math.abs(Math.abs(CG.areaAssinada(reg.pts)) - aP) > aP * 0.01) reg = null;
      if (reg) criar("area", reg.pts, { seed: [sem[0], sem[1]], ilhas: opc.descontarIlhas ? reg.ilhas.map((h) => h.map((q) => [q[0], q[1], q[2] ?? 0])) : [] });
      else criar("area", P);
      painel(); desenhar();
    },
    estado: () => ({ cotas, opc }), repor: (v) => { cotas = structuredClone(v.cotas || []); opc = { ...opc, ...(v.opc || {}) }; sel = null; selCotas = new Set(); editar = null; painel(); desenhar(); },
    // para a coluna Propriedades: as cotas escolhidas, o texto, mudar e apagar
    em: cotaEm, naArea, escolher: (ids) => { selCotas = new Set(ids); sel = ids.length === 1 ? ids[0] : null; painel(); desenhar();
      if (ids.length) mensagem(ids.length === 1 ? IDIOMA.t("1 cota selecionada: arraste para ajustar; Delete apaga; Shift + clique junta; Esc limpa.") : IDIOMA.t("{n} cotas selecionadas: arraste para ajustar; Delete apaga; Shift + clique junta; Esc limpa.", { n: ids.length })); },
    selecionadas: () => cotas.filter((c) => selCotas.has(c.id)), texto: (c) => textoDe(c), opcoes: () => opc,
    mudar: (fn) => { for (const c of cotas.filter((x) => selCotas.has(x.id))) fn(c); gravar(); },
    apagarSelecionadas: () => { const n = selCotas.size; cotas = cotas.filter((c) => !selCotas.has(c.id)); selCotas.clear(); sel = null; editar = null; gravar(); mensagem(n === 1 ? IDIOMA.t("1 cota apagada.") : IDIOMA.t("{n} cotas apagadas.", { n })); },
    limpar: () => { if (!selCotas.size) return; selCotas.clear(); sel = null; editar = null; painel(); desenhar(); } };
  painel();
})();
