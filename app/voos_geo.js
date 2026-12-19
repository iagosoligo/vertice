// voos_geo.js — Geometria das ferramentas de desenho do Planeador de Voos (sem dependências; testável com node)
// Encaixe nos vértices e nos lados (em píxeis do ecrã) e dividir um voo por uma reta (em lon/lat, num plano local).
(function (raiz) {
  "use strict";
  const KY = 110540;
  const kx = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);
  const arred = (c) => [+c[0].toFixed(7), +c[1].toFixed(7)];

  // plano local (metros) à volta de o: devolve { para, de }
  function plano(o) {
    const k = kx(o[1]);
    return { para: (c) => [(c[0] - o[0]) * k, (c[1] - o[1]) * KY], de: (p) => arred([o[0] + p[0] / k, o[1] + p[1] / KY]) };
  }

  /* ------------------------------------------------------------ encaixe
     p: [x, y] (píxeis); alvos: { vertices: [[x, y]], lados: [[[x, y], [x, y]]] }; tol: píxeis.
     Um vértice perto ganha sempre a um lado. Devolve { pt, tipo: "vertice"|"lado", d } ou null. */
  function encaixar(p, alvos, tol = 10) {
    let melhor = null;
    for (const v of alvos.vertices || []) {
      const d = Math.hypot(p[0] - v[0], p[1] - v[1]);
      if (d <= tol && (!melhor || d < melhor.d)) melhor = { pt: [v[0], v[1]], tipo: "vertice", d };
    }
    if (melhor) return melhor;
    for (const [a, b] of alvos.lados || []) {
      const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
      const q = [a[0] + t * dx, a[1] + t * dy], d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d <= tol && (!melhor || d < melhor.d)) melhor = { pt: q, tipo: "lado", d };
    }
    return melhor;
  }

  // distância assinada à reta a→b (metros, no plano local); nunca exatamente zero (um ponto na reta conta à esquerda)
  function lados(pts, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    return pts.map((p) => { const s = (dx * (p[1] - a[1]) - dy * (p[0] - a[0])) / L; return Math.abs(s) < 1e-6 ? 1e-6 : s; });
  }
  const areaAss = (anel) => anel.reduce((s, a, i) => { const b = anel[(i + 1) % anel.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;

  /* ------------------------------------------------------------ dividir uma área
     anel: [[lon, lat]] (sem o ponto de fecho); a, b: dois pontos da reta (prolonga-se para os dois lados).
     Devolve os pedaços (anéis [[lon, lat]]), o maior primeiro; um só pedaço (o anel) se a reta não o corta. */
  function cortarPoligono(anel, a, b) {
    if (anel.length < 3) return [anel.map(arred)];
    const P = plano(anel[0]), pts = anel.map(P.para), A = P.para(a), B = P.para(b);
    if (Math.hypot(B[0] - A[0], B[1] - A[1]) < 1e-6) return [anel.map(arred)];
    const s = lados(pts, A, B), dx = B[0] - A[0], dy = B[1] - A[1];
    // nós: os vértices e, onde um lado atravessa a reta, o ponto de corte (com o parâmetro t ao longo da reta)
    const nos = [];
    pts.forEach((p, i) => {
      const j = (i + 1) % pts.length;
      nos.push({ p, vertice: true });
      if ((s[i] > 0) !== (s[j] > 0)) {
        const f = s[i] / (s[i] - s[j]), q = [p[0] + (pts[j][0] - p[0]) * f, p[1] + (pts[j][1] - p[1]) * f];
        nos.push({ p: q, t: (q[0] - A[0]) * dx + (q[1] - A[1]) * dy });
      }
    });
    const cortes = nos.map((n, i) => i).filter((i) => !nos[i].vertice).sort((i, j) => nos[i].t - nos[j].t);
    if (cortes.length < 2) return [anel.map(arred)];
    // os cortes, ordenados ao longo da reta, emparelham-se dois a dois (dentro do polígono entre cada par)
    const par = new Map();
    for (let k = 0; k + 1 < cortes.length; k += 2) { par.set(cortes[k], cortes[k + 1]); par.set(cortes[k + 1], cortes[k]); }
    const visto = new Set(), pedacos = [];
    for (let ini = 0; ini < nos.length; ini++) {
      if (!nos[ini].vertice || visto.has(ini)) continue;
      const pedaco = [];
      let k = ini, guarda = 0;
      do {
        pedaco.push(nos[k].p);
        if (nos[k].vertice) visto.add(k);
        if (!nos[k].vertice && par.has(k)) { k = par.get(k); pedaco.push(nos[k].p); }
        k = (k + 1) % nos.length;
      } while (k !== ini && ++guarda < 4 * nos.length);
      const limpo = pedaco.filter((p, i) => { const q = pedaco[(i + pedaco.length - 1) % pedaco.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.01; });
      if (limpo.length >= 3 && Math.abs(areaAss(limpo)) >= 1) pedacos.push(limpo);
    }
    if (pedacos.length < 2) return [anel.map(arred)];
    pedacos.sort((x, y) => Math.abs(areaAss(y)) - Math.abs(areaAss(x)));
    return pedacos.map((pd) => pd.map(P.de));
  }

  /* ------------------------------------------------------------ dividir um eixo (corredor)
     Parte o eixo em cada ponto onde a reta a→b (prolongada) o atravessa. Devolve os troços pela ordem do eixo;
     um só troço se a reta não o atravessa. Troços com menos de 0,5 m colam-se ao vizinho. */
  function cortarEixo(linha, a, b) {
    if (linha.length < 2) return [linha.map(arred)];
    const P = plano(linha[0]), pts = linha.map(P.para), A = P.para(a), B = P.para(b);
    if (Math.hypot(B[0] - A[0], B[1] - A[1]) < 1e-6) return [linha.map(arred)];
    const s = lados(pts, A, B), trocos = [];
    let atual = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      if ((s[i - 1] > 0) !== (s[i] > 0)) {
        const f = s[i - 1] / (s[i - 1] - s[i]), q = [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f];
        atual.push(q); trocos.push(atual); atual = [q];
      }
      atual.push(pts[i]);
    }
    trocos.push(atual);
    const comp = (l) => l.reduce((m, p, i) => (i ? m + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0);
    const bons = [];
    for (const t of trocos) {
      const ult = bons[bons.length - 1];
      if (ult && (comp(t) < 0.5 || comp(ult) < 0.5)) ult.push(...t.slice(1)); else bons.push(t);
    }
    const limpar = (l) => l.filter((p, i) => !i || Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) > 0.01);
    return bons.map(limpar).map((l) => l.map(P.de));
  }

  /* ------------------------------------------------------------ reta a→b recortada a uma caixa (para a desenhar) */
  function retaNaCaixa(a, b, x0, y0, x1, y1) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    if (!dx && !dy) return null;
    let t0 = -Infinity, t1 = Infinity;
    for (const [p, d, lo, hi] of [[a[0], dx, x0, x1], [a[1], dy, y0, y1]]) {
      if (!d) { if (p < lo || p > hi) return null; continue; }
      let u = (lo - p) / d, v = (hi - p) / d;
      if (u > v) [u, v] = [v, u];
      t0 = Math.max(t0, u); t1 = Math.min(t1, v);
    }
    return t0 <= t1 ? [[a[0] + dx * t0, a[1] + dy * t0], [a[0] + dx * t1, a[1] + dy * t1]] : null;
  }

  /* ------------------------------------------------------------ linhas elétricas (OSM) perto de um voo
     Distâncias em metros num plano local; d = 0 se a linha cruza o eixo/lado ou (área) tem um vértice lá dentro. */
  function distSeg(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
  }
  function cruzamSeg(a, b, c, d) {
    const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
  }
  function dentroAnel(p, anel) {
    let d = false;
    for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
      const [xi, yi] = anel[i], [xj, yj] = anel[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) d = !d;
    }
    return d;
  }
  const caixaDe = (pts) => pts.reduce((c, p) => [Math.min(c[0], p[0]), Math.min(c[1], p[1]), Math.max(c[2], p[0]), Math.max(c[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);

  // geo: eixo ou anel da área ([[lon, lat]]); linhas: [{ id, coords }]; devolve [{ id, d, cruza }] (d ≤ raio_m), por d
  function linhasPerto(geo, area, linhas, raio_m) {
    if (!geo || geo.length < 2) return [];
    const P = plano(geo[0]), g = geo.map(P.para), segs = [];
    for (let i = 1; i < g.length; i++) segs.push([g[i - 1], g[i]]);
    if (area && g.length > 2) segs.push([g[g.length - 1], g[0]]);
    const cx = caixaDe(g), out = [];
    for (const li of linhas || []) {
      const q = li.coords.map(P.para), cq = caixaDe(q);
      if (cq[0] > cx[2] + raio_m || cq[2] < cx[0] - raio_m || cq[1] > cx[3] + raio_m || cq[3] < cx[1] - raio_m) continue;
      let cruza = false, d = Infinity;
      for (let i = 1; i < q.length && !cruza; i++) {
        for (const [a, b] of segs) {
          if (cruzamSeg(a, b, q[i - 1], q[i])) { cruza = true; break; }
          d = Math.min(d, distSeg(q[i - 1], a, b), distSeg(q[i], a, b), distSeg(a, q[i - 1], q[i]), distSeg(b, q[i - 1], q[i]));
        }
      }
      if (cruza) d = 0;
      else if (area && q.some((p) => dentroAnel(p, g))) d = 0;
      if (d <= raio_m) out.push({ id: li.id, d: Math.round(d * 10) / 10, cruza });
    }
    return out.sort((a, b) => a.d - b.d);
  }

  // a linha mais perto de um ponto (a descolagem): { id, d } ou null
  function distPontoLinhas(p, linhas) {
    const P = plano(p);
    let melhor = null;
    for (const li of linhas || []) {
      const q = li.coords.map(P.para);
      for (let i = 1; i < q.length; i++) {
        const d = distSeg([0, 0], q[i - 1], q[i]);
        if (!melhor || d < melhor.d) melhor = { id: li.id, d: Math.round(d * 10) / 10 };
      }
    }
    return melhor;
  }

  /* ------------------------------------------------------------ linhas executadas (voos já voados)
     alvos: [{ id, geo, area }]; linhas: [[[lon, lat]...]] desenhadas por cima do que se voou; meia_m: meia largura do corredor.
     Um voo em área conta se uma linha lhe atravessa um lado ou entra nele; um voo em corredor, se uma linha lhe
     atravessa o eixo ou o acompanha (a menos de meia_m) em pelo menos min_fracao do comprimento.
     Devolve [{ id, motivo: "cruza"|"dentro"|"acompanha", fracao }], pela ordem dos alvos. */
  function voosExecutados(alvos, linhas, meia_m, min_fracao = 0.5) {
    const ls = (linhas || []).filter((l) => l && l.length > 1);
    if (!ls.length) return [];
    const out = [];
    for (const a of alvos || []) {
      if (!a.geo || a.geo.length < (a.area ? 3 : 2)) continue;
      const P = plano(a.geo[0]), g = a.geo.map(P.para), q = ls.map((l) => l.map(P.para));
      const segs = [];
      for (let i = 1; i < g.length; i++) segs.push([g[i - 1], g[i]]);
      if (a.area) segs.push([g[g.length - 1], g[0]]);
      let cruza = false;
      for (const l of q) for (let i = 1; i < l.length && !cruza; i++) for (const [s0, s1] of segs) if (cruzamSeg(s0, s1, l[i - 1], l[i])) { cruza = true; break; }
      if (cruza) { out.push({ id: a.id, motivo: "cruza", fracao: 1 }); continue; }
      if (a.area) { if (q.some((l) => l.some((p) => dentroAnel(p, g)))) out.push({ id: a.id, motivo: "dentro", fracao: 1 }); continue; }
      // corredor: amostras do eixo de ~5 m em 5 m (até 2000) e quantas ficam perto de uma linha
      let total = 0, perto = 0;
      for (const [s0, s1] of segs) {
        const L = Math.hypot(s1[0] - s0[0], s1[1] - s0[1]);
        total += L;
        if (!L) continue;
        const n = Math.max(1, Math.min(2000, Math.round(L / 5)));
        for (let k = 0; k < n; k++) {
          const t = (k + 0.5) / n, p = [s0[0] + (s1[0] - s0[0]) * t, s0[1] + (s1[1] - s0[1]) * t];
          if (q.some((l) => l.some((_, i) => i && distSeg(p, l[i - 1], l[i]) <= meia_m))) perto += L / n;
        }
      }
      const fracao = total ? perto / total : 0;
      if (fracao >= min_fracao) out.push({ id: a.id, motivo: "acompanha", fracao: Math.round(fracao * 1000) / 1000 });
    }
    return out;
  }

  const API = { encaixar, cortarPoligono, cortarEixo, retaNaCaixa, linhasPerto, distPontoLinhas, voosExecutados };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else raiz.VOOS_GEO = API;
})(typeof window !== "undefined" ? window : globalThis);
