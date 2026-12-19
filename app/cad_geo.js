// cad_geo.js — Geometria das ferramentas CAD (sem dependências; testável com node)
// Uma linha é { pts: [[x, y, z], ...], fechada }. As cotas acompanham: interpoladas ao longo dos segmentos.
(function (raiz) {
  "use strict";
  const segs = (l) => { const s = []; for (let i = 1; i < l.pts.length; i++) s.push([i - 1, i]); if (l.fechada && l.pts.length > 2) s.push([l.pts.length - 1, 0]); return s; };
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (a[2] ?? 0) + ((b[2] ?? 0) - (a[2] ?? 0)) * t];
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const cruz = (ax, ay, bx, by) => ax * by - ay * bx;

  // interseção de dois segmentos: { t, u, p } (t em ab, u em cd) ou null
  function intersecao(a, b, c, d, folga = 1e-9) {
    const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1], den = cruz(rx, ry, sx, sy);
    if (Math.abs(den) < 1e-12) return null;
    const t = cruz(c[0] - a[0], c[1] - a[1], sx, sy) / den, u = cruz(c[0] - a[0], c[1] - a[1], rx, ry) / den;
    if (t < -folga || t > 1 + folga || u < -folga || u > 1 + folga) return null;
    return { t, u, p: lerp(a, b, t) };
  }
  // interseção das retas (infinitas) ab e cd
  function intersecaoRetas(a, b, c, d) {
    const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1], den = cruz(rx, ry, sx, sy);
    if (Math.abs(den) < 1e-12) return null;
    const t = cruz(c[0] - a[0], c[1] - a[1], sx, sy) / den;
    return { t, p: [a[0] + rx * t, a[1] + ry * t] };
  }
  // ponto da linha mais perto de (x, y): { seg, t, p, d, s (distância ao longo da linha) }
  function maisProximo(l, x, y) {
    let m = null, acc = 0;
    for (const [i, j] of segs(l)) {
      const a = l.pts[i], b = l.pts[j], vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy || 1e-12;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / L2)), p = lerp(a, b, t), d = Math.hypot(p[0] - x, p[1] - y);
      if (!m || d < m.d) m = { seg: i, t, p, d, s: acc + t * Math.sqrt(L2) };
      acc += Math.sqrt(L2);
    }
    return m;
  }
  const comprimento = (l) => segs(l).reduce((s, [i, j]) => s + dist(l.pts[i], l.pts[j]), 0);
  // ponto à distância s ao longo da linha
  function pontoEm(l, s) {
    let acc = 0;
    for (const [i, j] of segs(l)) { const L = dist(l.pts[i], l.pts[j]); if (s <= acc + L + 1e-9) return lerp(l.pts[i], l.pts[j], L ? (s - acc) / L : 0); acc += L; }
    return l.pts[l.fechada ? 0 : l.pts.length - 1].slice();
  }
  // troço de uma linha aberta entre as distâncias s0 < s1 (com os vértices pelo meio)
  function troco(l, s0, s1) {
    const out = [pontoEm(l, s0)]; let acc = 0;
    for (const [i, j] of segs(l)) { const L = dist(l.pts[i], l.pts[j]); acc += L; if (acc > s0 + 1e-9 && acc < s1 - 1e-9) out.push(l.pts[j].slice()); }
    out.push(pontoEm(l, s1));
    return out.filter((p, k, a) => !k || dist(p, a[k - 1]) > 1e-9);
  }

  /* ---------------------------------------------------------------- offset */
  // paralela à distância d (positiva: à esquerda do sentido da linha); cantos em esquadria
  function offset(l, d) {
    const P = l.pts, n = P.length, S = segs(l);
    const desl = S.map(([i, j]) => { const a = P[i], b = P[j], L = dist(a, b) || 1, nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
      return [[a[0] + nx * d, a[1] + ny * d, a[2]], [b[0] + nx * d, b[1] + ny * d, b[2]]]; });
    const out = [];
    for (let k = 0; k < n; k++) {
      const antes = l.fechada ? desl[(k - 1 + S.length) % S.length] : desl[k - 1], depois = desl[k] && (l.fechada || k < n - 1) ? desl[k] : null;
      if (antes && depois) { const r = intersecaoRetas(antes[0], antes[1], depois[0], depois[1]); out.push(r ? [r.p[0], r.p[1], P[k][2]] : depois[0]); }
      else out.push(depois ? depois[0] : antes[1]);
    }
    return { pts: out, fechada: l.fechada };
  }
  // lado de (x, y) em relação ao segmento mais próximo: +1 esquerda, -1 direita
  function lado(l, x, y) {
    const m = maisProximo(l, x, y), [i, j] = segs(l).find(([a]) => a === m.seg), a = l.pts[i], b = l.pts[j];
    return cruz(b[0] - a[0], b[1] - a[1], x - a[0], y - a[1]) >= 0 ? 1 : -1;
  }

  /* ---------------------------------------------------------------- trim */
  // distâncias (ao longo de l) onde as outras linhas a cortam
  function cortes(l, outras) {
    const out = []; let acc = 0;
    for (const [i, j] of segs(l)) {
      const a = l.pts[i], b = l.pts[j], L = dist(a, b);
      for (const o of outras) for (const [p, q] of segs(o)) { const r = intersecao(a, b, o.pts[p], o.pts[q]); if (r) out.push(acc + r.t * L); }
      acc += L;
    }
    return [...new Set(out.map((v) => +v.toFixed(9)))].sort((a, b) => a - b);
  }
  // corta o troço de l onde se clicou (sc = distância ao longo de l) até aos cortes mais próximos; devolve as linhas que ficam
  function trim(l, sc, cs) {
    const L = comprimento(l), dentro = cs.filter((s) => s > 1e-6 && s < L - 1e-6);
    if (!l.fechada) {
      const s0 = Math.max(0, ...dentro.filter((s) => s < sc)), s1 = Math.min(L, ...dentro.filter((s) => s > sc));
      if (s0 === 0 && s1 === L) return null;   // nada a cortar
      const r = [];
      if (s0 > 1e-6) r.push({ pts: troco(l, 0, s0), fechada: false });
      if (s1 < L - 1e-6) r.push({ pts: troco(l, s1, L), fechada: false });
      return r;
    }
    if (dentro.length < 2) return null;   // fechada: precisa de dois cortes; fica o resto, aberto, de s1 até s0 (dando a volta)
    const antes = dentro.filter((s) => s < sc), depois = dentro.filter((s) => s > sc);
    const s0 = antes.length ? antes.at(-1) : dentro.at(-1), s1 = depois.length ? depois[0] : dentro[0];
    const aberta = { pts: [...l.pts, l.pts[0].slice()], fechada: false };   // percorre a fechada como aberta
    const pts = s1 < s0 ? troco(aberta, s1, s0) : [...troco(aberta, s1, L), ...troco(aberta, 0, s0).slice(1)];
    return [{ pts, fechada: false }];
  }

  /* ---------------------------------------------------------------- fillet */
  // arco de concordância de raio R entre as retas a1-a2 e b1-b2 (a2 e b2 do lado do canto), do lado dos pontos de referência
  function concordancia(a1, a2, b1, b2, R, n = 16) {
    const r = intersecaoRetas(a1, a2, b1, b2); if (!r) return null;
    const X = r.p, ua = [a1[0] - X[0], a1[1] - X[1]], ub = [b1[0] - X[0], b1[1] - X[1]];
    const la = Math.hypot(...ua), lb = Math.hypot(...ub); if (!la || !lb) return null;
    ua[0] /= la; ua[1] /= la; ub[0] /= lb; ub[1] /= lb;
    const ang = Math.acos(Math.max(-1, Math.min(1, ua[0] * ub[0] + ua[1] * ub[1])));
    if (ang < 1e-6 || Math.PI - ang < 1e-6) return null;
    const T = R / Math.tan(ang / 2);   // distância do canto aos pontos de tangência
    const t1 = [X[0] + ua[0] * T, X[1] + ua[1] * T], t2 = [X[0] + ub[0] * T, X[1] + ub[1] * T];
    const bis = [ua[0] + ub[0], ua[1] + ub[1]], lbis = Math.hypot(...bis), dc = R / Math.sin(ang / 2);
    const C = [X[0] + bis[0] / lbis * dc, X[1] + bis[1] / lbis * dc];
    const a0 = Math.atan2(t1[1] - C[1], t1[0] - C[0]); let da = Math.atan2(t2[1] - C[1], t2[0] - C[0]) - a0;
    while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    const arco = Array.from({ length: n + 1 }, (_, k) => [C[0] + R * Math.cos(a0 + (da * k) / n), C[1] + R * Math.sin(a0 + (da * k) / n)]);
    return { X, T, t1, t2, C, arco, ta: T / la, tb: T / lb };
  }

  /* ---------------------------------------------------------------- regiões fechadas (parcelas) */
  // Grafo plano das linhas, partidas nas interseções; as faces são os contornos fechados. A região que contém (x, y)
  // é a face interior (área positiva) mais pequena que o contém. Pontas soltas (linhas que não fecham) são ignoradas.
  // os símbolos dos vértices que vêm do SIGEF (círculos e triângulos nas camadas SIGEF_VERTICE_* e
  // SIGEF_SERVIDAO_PONTOS) não são limites: se entrassem, o contorno dava a volta a cada círculo
  const SIMBOLO = /^SIGEF_(VERTICE_|SERVIDAO_PONTOS$)/;
  function grafo(linhas, tol = 1e-4) {
    const S = [];
    for (const l of linhas) if (!SIMBOLO.test(String(l.camada || ""))) for (const [i, j] of segs(l)) S.push([l.pts[i], l.pts[j]]);
    const cortesSeg = S.map(() => [0, 1]);
    for (let a = 0; a < S.length; a++) for (let b = a + 1; b < S.length; b++) {
      const r = intersecao(S[a][0], S[a][1], S[b][0], S[b][1], 1e-7);
      if (r) { cortesSeg[a].push(Math.min(1, Math.max(0, r.t))); cortesSeg[b].push(Math.min(1, Math.max(0, r.u))); }
    }
    const nos = [], idx = new Map(), chave = (p) => `${Math.round(p[0] / tol)},${Math.round(p[1] / tol)}`;
    const no = (p) => { const k = chave(p); if (!idx.has(k)) { idx.set(k, nos.length); nos.push([p[0], p[1], p[2] ?? 0]); } return idx.get(k); };
    const arestas = new Set(), adj = new Map();
    S.forEach(([A, B], k) => {
      const ts = [...new Set(cortesSeg[k].map((t) => +t.toFixed(10)))].sort((p, q) => p - q);
      for (let i = 1; i < ts.length; i++) {
        const u = no(lerp(A, B, ts[i - 1])), v = no(lerp(A, B, ts[i])); if (u === v) continue;
        const key = u < v ? `${u}-${v}` : `${v}-${u}`; if (arestas.has(key)) continue;
        arestas.add(key);
        for (const [p, q] of [[u, v], [v, u]]) { if (!adj.has(p)) adj.set(p, []); adj.get(p).push(q); }
      }
    });
    // vizinhos de cada nó por ângulo (sentido anti-horário)
    for (const [p, l] of adj) l.sort((a, b) => Math.atan2(nos[a][1] - nos[p][1], nos[a][0] - nos[p][0]) - Math.atan2(nos[b][1] - nos[p][1], nos[b][0] - nos[p][0]));
    return { nos, adj };
  }
  const areaAssinada = (pts) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  const dentroPol = (x, y, pol) => { let d = false; for (let i = 0, j = pol.length - 1; i < pol.length; j = i++) {
    const [xi, yi] = pol[i], [xj, yj] = pol[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d; } return d; };
  function faces(g) {
    const vistas = new Set(), out = [];
    for (const [u, viz] of g.adj) for (const v of viz) {
      if (vistas.has(`${u}>${v}`)) continue;
      const face = []; let a = u, b = v, guarda = 0;
      while (!vistas.has(`${a}>${b}`) && guarda++ < 100000) {
        vistas.add(`${a}>${b}`); face.push(a);
        // em b, a seguir à aresta que volta para a, o vizinho imediatamente antes no sentido anti-horário (a face fica à esquerda)
        const l = g.adj.get(b), k = l.indexOf(a), c = l[(k - 1 + l.length) % l.length];
        a = b; b = c;
      }
      out.push(face);
    }
    return out;
  }
  // tira as "pontas" (ida e volta pela mesma aresta): ... A B A ... -> ... A ...
  function semPontas(ids) {
    let f = ids.slice(), mudou = true;
    while (mudou && f.length > 2) {
      mudou = false;
      for (let i = 0; i < f.length; i++) {
        const a = f[(i - 1 + f.length) % f.length], c = f[(i + 1) % f.length];
        if (a === c) { const j = (i + 1) % f.length; f = f.filter((_, k) => k !== i && k !== j); mudou = true; break; }
      }
    }
    return f;
  }
  function regiaoEm(linhas, x, y) {
    const g = grafo(linhas); let melhor = null, am = Infinity;
    for (const f of faces(g)) {
      const ids = semPontas(f); if (ids.length < 3) continue;
      const pts = ids.map((i) => g.nos[i]), a = areaAssinada(pts);
      if (a > 1e-9 && a < am && dentroPol(x, y, pts)) { am = a; melhor = pts; }
    }
    return melhor;
  }
  // região com ilhas: o contorno (como regiaoEm) e as ilhas lá dentro — áreas fechadas que não tocam o contorno
  // (outro "pedaço" do desenho), sem contar as que estão dentro de outra ilha. Se o ponto cair dentro de uma ilha,
  // a região é a própria ilha.
  function regiaoComIlhasEm(linhas, x, y) {
    const g = grafo(linhas), fs = [];
    for (const f of faces(g)) {
      const ids = semPontas(f); if (ids.length < 3) continue;
      const pts = ids.map((i) => g.nos[i]), a = areaAssinada(pts);
      if (a > 1e-9) fs.push({ ids: new Set(ids), pts, a });
    }
    const fora = fs.filter((f) => dentroPol(x, y, f.pts)).sort((p, q) => p.a - q.a)[0];
    if (!fora) return null;
    // ilhas: faces dentro do contorno, que não partilham vértices com ele e não contêm o ponto
    const cand = fs.filter((f) => f !== fora && f.a < fora.a && ![...f.ids].some((i) => fora.ids.has(i))
      && f.pts.every((q) => dentroPol(q[0], q[1], fora.pts)) && !dentroPol(x, y, f.pts));
    // só as de fora (uma ilha dentro de outra ilha não se desconta duas vezes)
    const ilhas = cand.filter((f) => !cand.some((o) => o !== f && o.a > f.a && f.pts.every((q) => dentroPol(q[0], q[1], o.pts))));
    // a mesma ilha pode aparecer em várias faces (subdividida): fica a de fora de cada grupo de vértices ligados
    const vistas = []; const unicas = [];
    for (const f of ilhas.sort((p, q) => q.a - p.a)) { if (vistas.some((v) => [...f.ids].some((i) => v.has(i)))) continue; vistas.push(f.ids); unicas.push(f); }
    return { pts: fora.pts, ilhas: unicas.map((f) => f.pts) };
  }
  const areaComIlhas = (r) => Math.abs(areaAssinada(r.pts)) - (r.ilhas || []).reduce((s, h) => s + Math.abs(areaAssinada(h)), 0);
  // ponto para a etiqueta: o centroide se ficar dentro; senão, o ponto dado
  function centroide(pts) {
    let A = 0, cx = 0, cy = 0;
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length], c = p[0] * q[1] - q[0] * p[1]; A += c; cx += (p[0] + q[0]) * c; cy += (p[1] + q[1]) * c; });
    return A ? [cx / (3 * A), cy / (3 * A)] : pts[0];
  }
  const perimetro = (pts) => pts.reduce((s, p, i) => s + dist(p, pts[(i + 1) % pts.length]), 0);

  // círculo de uma polilinha "circulo" (72 vértices): centro (média) e raio (distância média)
  function circuloDe(l) {
    const P = l?.pts || []; if (P.length < 3) return null;
    const c = [0, 0, 0]; for (const q of P) { c[0] += q[0]; c[1] += q[1]; c[2] += q[2] ?? 0; } c[0] /= P.length; c[1] /= P.length; c[2] /= P.length;
    const r = P.reduce((s, q) => s + Math.hypot(q[0] - c[0], q[1] - c[1]), 0) / P.length;
    return r > 0 ? { c, r } : null;
  }
  // círculo que passa por três pontos (arcos desenhados como polilinha): { c, r }; null se estiverem alinhados
  function circuloPor3(a, b, q) {
    const ax = b[0] - a[0], ay = b[1] - a[1], bx = q[0] - a[0], by = q[1] - a[1], d = 2 * (ax * by - ay * bx);
    const esc = Math.max(Math.hypot(ax, ay), Math.hypot(bx, by)) || 1;
    if (Math.abs(d) < 1e-9 * esc * esc) return null;
    const k1 = ax * ax + ay * ay, k2 = bx * bx + by * by, ux = (by * k1 - ay * k2) / d, uy = (ax * k2 - bx * k1) / d;
    return { c: [a[0] + ux, a[1] + uy, a[2] ?? 0], r: Math.hypot(ux, uy) };
  }
  // os pontos de tangência das retas que saem de p e tocam o círculo (c, r); [] se p estiver dentro
  function tangentes(p, c, r) {
    const dx = p[0] - c[0], dy = p[1] - c[1], d2 = dx * dx + dy * dy;
    if (d2 <= r * r * (1 + 1e-9)) return [];
    const a = Math.atan2(dy, dx), b = Math.acos(r / Math.sqrt(d2));
    return [a + b, a - b].map((g) => [c[0] + r * Math.cos(g), c[1] + r * Math.sin(g)]);
  }
  // projeção de q na reta que passa em o com a direção u (unitária): { p, t (ao longo), d (distância à reta) }
  function projetarReta(o, u, q) {
    const t = (q[0] - o[0]) * u[0] + (q[1] - o[1]) * u[1], p = [o[0] + u[0] * t, o[1] + u[1] * t];
    return { p, t, d: Math.hypot(q[0] - p[0], q[1] - p[1]) };
  }
  // ângulo polar "preso": o múltiplo de inc (graus, a contar do Este no sentido direto) mais perto da direção o→q
  function anguloPolar(o, q, inc) {
    const g = (Math.atan2(q[1] - o[1], q[0] - o[0]) * 180) / Math.PI;
    return (((Math.round(g / inc) * inc) % 360) + 360) % 360;
  }

  /* ---------------------------------------------------------------- edição (fase 2) */
  // alongar uma linha aberta numa ponta (noInicio) por delta metros: positivo prolonga o troço da ponta, negativo
  // encurta (pode comer troços inteiros). null se ficasse sem comprimento.
  function alongar(pts, noInicio, delta) {
    let P = (noInicio ? pts.slice().reverse() : pts.slice()).map((q) => q.slice());
    if (P.length < 2) return null;
    if (delta >= 0) {
      const a = P[P.length - 2], b = P[P.length - 1], L = dist(a, b); if (!(L > 1e-12)) return null;
      const t = 1 + delta / L; P[P.length - 1] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (a[2] ?? 0) + ((b[2] ?? 0) - (a[2] ?? 0)) * t];
    } else {
      let falta = -delta;
      while (P.length >= 2) {
        const a = P[P.length - 2], b = P[P.length - 1], L = dist(a, b);
        if (falta < L - 1e-9) { P[P.length - 1] = lerp(b, a, falta / L); falta = 0; break; }
        falta -= L; P.pop();
      }
      if (P.length < 2 || falta > 1e-9) return null;
    }
    return noInicio ? P.reverse() : P;
  }
  // pontos ao longo de uma linha às distâncias dadas: { p, ang (graus, do Este, sentido direto: a direção da linha) }
  function pontosAoLongo(l, distancias) {
    const ss = segs(l), out = [];
    for (const s of distancias) {
      let acc = 0, feito = false;
      for (const [i, j] of ss) {
        const a = l.pts[i], b = l.pts[j], L = dist(a, b);
        if (s <= acc + L + 1e-9) { out.push({ s, p: lerp(a, b, L ? (s - acc) / L : 0), ang: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI }); feito = true; break; }
        acc += L;
      }
      if (!feito && ss.length) { const [i, j] = ss[ss.length - 1], a = l.pts[i], b = l.pts[j]; out.push({ s, p: b.slice(), ang: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI }); }
    }
    return out;
  }
  // distâncias para dividir em n partes iguais (n − 1 pontos; fechada: n pontos, a começar no 1.º vértice) ou a cada "passo"
  function distanciasDivisao(L, { partes, passo, fechada }) {
    const out = [];
    if (partes >= 2) for (let k = fechada ? 0 : 1; k < partes; k++) out.push((L * k) / partes);
    else if (passo > 0) for (let s = passo; s < L - 1e-9; s += passo) out.push(s);
    return out;
  }
  // alinhar: a transformação que leva s1 → d1 e (rodando, e se escalar também à escala) s2 → d2
  function alinhamento(s1, d1, s2, d2, escalar) {
    let rot = 0, k = 1;
    if (s2 && d2) {
      const a1 = Math.atan2(s2[1] - s1[1], s2[0] - s1[0]), a2 = Math.atan2(d2[1] - d1[1], d2[0] - d1[0]);
      rot = ((a2 - a1) * 180) / Math.PI;
      const Ls = dist(s1, s2), Ld = dist(d1, d2); if (escalar && Ls > 1e-12) k = Ld / Ls;
    }
    const r = (rot * Math.PI) / 180, c = Math.cos(r), sn = Math.sin(r);
    const f = (q) => { const dx = (q[0] - s1[0]) * k, dy = (q[1] - s1[1]) * k; return [d1[0] + dx * c - dy * sn, d1[1] + dx * sn + dy * c, ...(q.length > 2 ? [q[2]] : [])]; };
    return { f, rot, k };
  }
  // chanfro no vértice P entre os troços P→Pa e P→Pb: os dois pontos que o substituem (a d1 e d2 de P), ou null
  function chanfro(Pa, P, Pb, d1, d2) {
    const La = dist(P, Pa), Lb = dist(P, Pb);
    if (!(d1 > 0 && d2 > 0) || d1 > La + 1e-9 || d2 > Lb + 1e-9) return null;
    return [lerp(P, Pa, d1 / La), lerp(P, Pb, d2 / Lb)];
  }
  // linhas repetidas (os mesmos vértices, pela mesma ordem ou ao contrário; fechadas a começar em qualquer vértice):
  // os ids a apagar (fica a primeira de cada grupo). tol em metros.
  function linhasRepetidas(linhas, tol = 1e-3) {
    const igual = (a, b) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol && Math.abs((a[2] ?? 0) - (b[2] ?? 0)) <= tol;
    const mesmos = (A, B) => A.length === B.length && A.every((p, i) => igual(p, B[i]));
    function iguais(l1, l2) {
      if (!!l1.fechada !== !!l2.fechada || l1.pts.length !== l2.pts.length) return false;
      const A = l1.pts, B = l2.pts;
      if (!l1.fechada) return mesmos(A, B) || mesmos(A, B.slice().reverse());
      for (let k = 0; k < B.length; k++) if (igual(A[0], B[k])) {
        const R = [...B.slice(k), ...B.slice(0, k)], V = [R[0], ...R.slice(1).reverse()];
        if (mesmos(A, R) || mesmos(A, V)) return true;
      }
      return false;
    }
    const fora = [];
    linhas.forEach((l, i) => { if (!fora.includes(l.id) && linhas.slice(0, i).some((o) => !fora.includes(o.id) && o.camada === l.camada && iguais(o, l))) fora.push(l.id); });
    return fora;
  }
  // vértices seguidos repetidos (a menos de tol): a lista limpa (fechada: também o último igual ao primeiro)
  function semVerticesRepetidos(pts, fechada, tol = 1e-3) {
    const out = pts.filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > tol);
    while (fechada && out.length > 1 && Math.hypot(out[0][0] - out.at(-1)[0], out[0][1] - out.at(-1)[1]) <= tol) out.pop();
    return out;
  }

  const API = { segs, lerp, dist, intersecao, intersecaoRetas, maisProximo, comprimento, pontoEm, troco, offset, lado, cortes, trim, concordancia,
                grafo, faces, regiaoEm, regiaoComIlhasEm, areaComIlhas, areaAssinada, dentroPol, centroide, perimetro,
                circuloDe, circuloPor3, tangentes, projetarReta, anguloPolar,
                alongar, pontosAoLongo, distanciasDivisao, alinhamento, chanfro, linhasRepetidas, semVerticesRepetidos };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else raiz.CAD_GEO = API;
})(typeof window !== "undefined" ? window : globalThis);
