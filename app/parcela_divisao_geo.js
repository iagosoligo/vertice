// parcela_divisao_geo.js — Geometria para desmembrar e unir parcelas (SIGEF e Gabinete). Sem página: testa-se com node.
//   - posições no contorno: {i, t} = no lado i (do vértice i ao seguinte), à fração t (0 = no vértice i);
//   - separar(): as duas partes de um anel cortado por uma divisória de A a B (com pontos intermédios);
//   - porParalela(): a divisória paralela a um lado que deixa, do lado dele, a área pedida;
//   - porVertice(): a divisória que sai de um vértice fixo e roda até a parte nova ter a área pedida;
//   - divisoriaValida(): a divisória fica dentro da parcela e não corta o contorno pelo meio;
//   - uniao(): o anel de duas parcelas vizinhas (por ids), tirando os vértices que só estavam na divisa;
//   - porLinha(): a divisória a partir de uma linha já desenhada (onde corta o contorno e os vértices de dentro).
//   - emLotes(): várias parcelas ao longo de uma frente (troço do contorno), com cortes paralelos e as áreas pedidas;
//   - porTras(): uma parcela com a área pedida, com a divisa de um ponto de trás até ao sítio da frente que a dá.
// As áreas são planas (no plano das coordenadas dadas); quem chama converte a área pedida (ex.: SGL do SIGEF) para a
// área plana pela razão entre as duas na parcela inteira.
(function (raiz, fabrica) {
  const G = fabrica();
  if (typeof module === "object" && module.exports) module.exports = G;
  else raiz.DIVISAO_GEO = G;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // mensagens no idioma da interface (no node, sem tradução)
  const IDIOMA = (typeof window !== "undefined" && window.IDIOMA) ||
    { locale: "pt-PT", t: (f, v) => (v ? f.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : f) };
  const EPS = 1e-9;
  function areaAssinada(p) {
    let s = 0;
    for (let i = 0, n = p.length; i < n; i++) { const a = p[i], b = p[(i + 1) % n]; s += a[0] * b[1] - b[0] * a[1]; }
    return s / 2;
  }
  const area = (p) => Math.abs(areaAssinada(p));
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const pontoEm = (pts, pos) => lerp(pts[pos.i], pts[(pos.i + 1) % pts.length], pos.t);
  // t perto de 0 ou de 1 passa para o vértice (para não criar vértices a milímetros de outros)
  function normalizar(pts, pos, tolM = 1e-3) {
    const n = pts.length, a = pts[pos.i], b = pts[(pos.i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (pos.t * L <= tolM) return { i: pos.i, t: 0 };
    if ((1 - pos.t) * L <= tolM) return { i: (pos.i + 1) % n, t: 0 };
    return { i: pos.i, t: pos.t };
  }
  const mesma = (a, b) => a.i === b.i && Math.abs(a.t - b.t) < EPS;

  // o lado mais próximo de (x, y): {i, t, d, p}
  function noContorno(pts, x, y) {
    let m = null;
    for (let i = 0, n = pts.length; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n], vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy || 1;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / L2)), p = [a[0] + vx * t, a[1] + vy * t];
      const d = Math.hypot(p[0] - x, p[1] - y);
      if (!m || d < m.d) m = { i, t: t >= 1 ? 0 : t, d, p };
      if (t >= 1 && m.i === i) m.i = (i + 1) % n;
    }
    return m;
  }

  // os pontos do contorno de a até b, para a frente (inclui as duas pontas)
  function caminho(pts, a, b) {
    const n = pts.length, out = [pontoEm(pts, a)];
    if (!(a.i === b.i && b.t > a.t)) {
      let k = (a.i + 1) % n;
      for (let passos = 0; passos <= n; passos++) { out.push(pts[k]); if (k === b.i) break; k = (k + 1) % n; }
    }
    if (b.t > EPS) out.push(pontoEm(pts, b));
    return out;
  }
  // o mesmo, em índices (para anéis de ids): os índices dos vértices entre a e b (a e b têm de ser vértices: t = 0)
  function indicesEntre(n, ia, ib) { const out = [ia]; let k = ia; while (k !== ib) { k = (k + 1) % n; out.push(k); } return out; }

  // as duas partes de um anel genérico (ids ou pontos) cortado de ia a ib (vértices) pela divisória meio (de A para B)
  function separar(anel, ia, ib, meio = []) {
    const n = anel.length;
    const p1 = indicesEntre(n, ia, ib).map((k) => anel[k]).concat([...meio].reverse());
    const p2 = indicesEntre(n, ib, ia).map((k) => anel[k]).concat(meio);
    return [p1, p2];
  }

  /* ---------------------------------------------------------------- validação da divisória */
  function cruzam(p, q, r, s) {      // segmentos pq e rs cruzam-se no interior dos dois
    const d = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const d1 = d(r, s, p), d2 = d(r, s, q), d3 = d(p, q, r), d4 = d(p, q, s);
    const tol = 1e-9 * (Math.abs(d1) + Math.abs(d2) + Math.abs(d3) + Math.abs(d4) + 1);
    return ((d1 > tol && d2 < -tol) || (d1 < -tol && d2 > tol)) && ((d3 > tol && d4 < -tol) || (d3 < -tol && d4 > tol));
  }
  function dentro(x, y, a) {
    let c = false;
    for (let i = 0, j = a.length - 1; i < a.length; j = i++) if ((a[i][1] > y) !== (a[j][1] > y) && x < (a[j][0] - a[i][0]) * (y - a[i][1]) / (a[j][1] - a[i][1]) + a[i][0]) c = !c;
    return c;
  }
  // a: {i,t}, b: {i,t}, meio: [[x,y]...] → null se está bem, ou o texto do problema
  function divisoriaValida(pts, a, b, meio = []) {
    if (mesma(a, b) && !meio.length) return IDIOMA.t("Os dois pontos da divisa são o mesmo.");
    const linha = [pontoEm(pts, a), ...meio, pontoEm(pts, b)], n = pts.length;
    for (let k = 0; k + 1 < linha.length; k++) {
      const p = linha[k], q = linha[k + 1];
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6) return IDIOMA.t("A divisória tem dois pontos seguidos iguais.");
      for (let i = 0; i < n; i++) if (cruzam(p, q, pts[i], pts[(i + 1) % n])) return IDIOMA.t("A divisória corta o contorno da parcela pelo meio.");
      const m = lerp(p, q, 0.5);
      if (!dentro(m[0], m[1], pts) && noContorno(pts, m[0], m[1]).d > 1e-6) return IDIOMA.t("A divisória passa por fora da parcela.");
      if (noContorno(pts, m[0], m[1]).d < 1e-6) return IDIOMA.t("A divisória vai por cima do contorno.");
    }
    for (const m of meio) if (!dentro(m[0], m[1], pts)) return IDIOMA.t("Os pontos do meio da divisória têm de ficar dentro da parcela.");
    return null;
  }

  /* ---------------------------------------------------------------- área pedida */
  // parte do polígono do lado dot(nrm, p) <= s (Sutherland–Hodgman; a área está certa também em não convexos)
  function cortarMeioPlano(pts, nrm, s) {
    const out = [], n = pts.length, f = (p) => nrm[0] * p[0] + nrm[1] * p[1] - s;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n], fa = f(a), fb = f(b);
      if (fa <= 0) out.push(a);
      if ((fa < 0 && fb > 0) || (fa > 0 && fb < 0)) out.push(lerp(a, b, fa / (fa - fb)));
    }
    return out;
  }
  function cruzamentos(pts, nrm, s) {
    const l = [], n = pts.length, f = (p) => nrm[0] * p[0] + nrm[1] * p[1] - s;
    for (let i = 0; i < n; i++) {
      const fa = f(pts[i]), fb = f(pts[(i + 1) % n]);
      if ((fa < 0) !== (fb < 0)) l.push(normalizar(pts, { i, t: fa / (fa - fb) }, 0));
    }
    return l;
  }
  function bissecao(fn, x0, x1, alvo, it = 80) {
    let a = x0, b = x1;
    const sobe = fn(x1) > fn(x0);
    for (let k = 0; k < it; k++) { const m = (a + b) / 2; ((fn(m) < alvo) === sobe) ? (a = m) : (b = m); }
    return (a + b) / 2;
  }
  // divisória paralela ao lado iLado; a parte nova é o pedaço junto a esse lado, cortado pela corda da paralela que fica
  // à frente dele (funciona também em parcelas não convexas), com a área pedida (plana)
  function porParalela(pts, iLado, alvo) {
    const n = pts.length, A = pts[iLado], B = pts[(iLado + 1) % n], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const total = area(pts);
    if (!(alvo > 0) || alvo >= total) return { erro: IDIOMA.t("A área pedida tem de ser maior que zero e menor que a da parcela.") };
    if (!(L > 0)) return { erro: IDIOMA.t("Esse lado tem comprimento zero.") };
    const dir = [(B[0] - A[0]) / L, (B[1] - A[1]) / L];
    let nrm = [-dir[1], dir[0]];                                   // à esquerda do lado: o interior num anel anti-horário
    if (areaAssinada(pts) < 0) nrm = [-nrm[0], -nrm[1]];
    const c0 = nrm[0] * A[0] + nrm[1] * A[1], dMax = Math.max(...pts.map((p) => nrm[0] * p[0] + nrm[1] * p[1])) - c0;
    // o pedaço com o lado escolhido que fica todo do lado de cá da paralela (dot(nrm, q) <= c0 + d)
    const peca = (d) => {
      const sF = c0 + d, cr = cruzamentos(pts, nrm, sF).map((c) => { const q = pontoEm(pts, c); return { c, u: dir[0] * q[0] + dir[1] * q[1] }; }).sort((x, y) => x.u - y.u);
      const tem = (pp) => pp.some((q) => Math.hypot(q[0] - A[0], q[1] - A[1]) < 1e-9) && pp.some((q) => Math.hypot(q[0] - B[0], q[1] - B[1]) < 1e-9);
      const doLado = (pp) => pp.every((q) => nrm[0] * q[0] + nrm[1] * q[1] <= sF + 1e-6);
      for (let k = 0; k + 1 < cr.length; k += 2) {
        const a = cr[k].c, b = cr[k + 1].c, partes = [caminho(pts, a, b), caminho(pts, b, a)];
        const nova = partes.findIndex((pp) => tem(pp) && doLado(pp));
        if (nova >= 0) return { a, b, nova, area: area(partes[nova]) };
      }
      return null;
    };
    const fn = (d) => peca(d)?.area ?? total;
    const d = bissecao(fn, dMax * 1e-9, dMax * (1 - 1e-9), alvo);
    const r = peca(d);
    if (!r || Math.abs(r.area - alvo) > Math.max(1e-6 * alvo, 0.01)) return { erro: IDIOMA.t("Não encontrei uma paralela a este lado com essa área (a parcela é recortada aí): escolha outro lado ou use a divisória pela linha.") };
    return { ...r, distancia: d };
  }
  // divisória a partir do vértice iV: o outro ponto anda pelo contorno até a parte (de iV para a frente) ter a área pedida
  function porVertice(pts, iV, alvo) {
    const n = pts.length, total = area(pts);
    if (!(alvo > 0) || alvo >= total) return { erro: IDIOMA.t("A área pedida tem de ser maior que zero e menor que a da parcela.") };
    const comp = []; let P = 0;
    for (let k = 0; k < n; k++) { const i = (iV + k) % n, a = pts[i], b = pts[(i + 1) % n]; comp.push([i, P, Math.hypot(b[0] - a[0], b[1] - a[1])]); P += comp[k][2]; }
    const posDe = (u) => { for (const [i, p0, L] of comp) if (u <= p0 + L) return { i, t: L > 0 ? (u - p0) / L : 0 }; return { i: (iV + n - 1) % n, t: 1 - EPS }; };
    const a = { i: iV, t: 0 };
    const areaU = (u) => area(caminho(pts, a, normalizar(pts, posDe(u), 0)));
    const u = bissecao(areaU, comp[0][2] * 1e-6, P - comp[n - 1][2] * 1e-6, alvo);
    const b = normalizar(pts, posDe(u), 1e-3);
    const erro = divisoriaValida(pts, a, b, []);
    if (erro) return { erro: IDIOMA.t("Com esta área, a divisória a partir deste vértice não fica dentro da parcela ({erro}) Escolha outro vértice ou use a divisória pela linha.", { erro: erro.toLowerCase() }) };
    return { a, b, nova: 0, area: area(caminho(pts, a, b)) };
  }

  /* ---------------------------------------------------------------- unir */
  // A e B: anéis de ids; xy(id) → [x, y]. Devolve {anel, tirados} ou {erro}
  function uniao(A, B, xy) {
    const ccw = (r) => (areaAssinada(r.map(xy)) < 0 ? [...r].reverse() : [...r]);
    const a = ccw(A), b = ccw(B), na = a.length, nb = b.length;
    const arestaB = new Set(); for (let k = 0; k < nb; k++) arestaB.add(b[(k + 1) % nb] + "\u0000" + b[k]);   // B ao contrário
    const partilha = a.map((u, k) => arestaB.has(u + "\u0000" + a[(k + 1) % na]));
    const nPart = partilha.filter(Boolean).length;
    if (!nPart) return { erro: IDIOMA.t("As duas parcelas não partilham nenhum lado (têm de ser vizinhas, com os mesmos vértices na divisa).") };
    if (nPart === na) return { erro: IDIOMA.t("Uma parcela está toda dentro da outra.") };
    // o troço partilhado tem de ser um só (senão ficava um buraco)
    let inicios = 0; for (let k = 0; k < na; k++) if (partilha[k] && !partilha[(k - 1 + na) % na]) inicios++;
    if (inicios !== 1) return { erro: IDIOMA.t("As parcelas partilham lados em mais de um troço (a união ficava com um buraco).") };
    let k0 = 0; while (!(partilha[k0] && !partilha[(k0 - 1 + na) % na])) k0++;
    let k1 = k0; while (partilha[(k1 + 1) % na]) k1 = (k1 + 1) % na;
    const s = a[k0], e = a[(k1 + 1) % na];
    const tirados = []; for (let k = (k0 + 1) % na; k !== (k1 + 1) % na; k = (k + 1) % na) tirados.push(a[k]);
    const anel = [];
    for (let k = (k1 + 1) % na; ; k = (k + 1) % na) { anel.push(a[k]); if (k === k0) break; }       // e … s por A
    const js = b.indexOf(s), je = b.indexOf(e);
    for (let k = (js + 1) % nb; k !== je; k = (k + 1) % nb) anel.push(b[k]);                       // depois de s … antes de e por B
    return { anel, tirados };
  }

  // o mesmo com anéis de pontos [x, y, …] (o Gabinete): vértices iguais até tol (m). Devolve {anel: pontos, tirados: pontos} ou {erro}
  function uniaoPts(A, B, tol = 1e-3) {
    const mapa = new Map(), chave = (q) => `${Math.round(q[0] / tol)},${Math.round(q[1] / tol)}`;
    const ids = (r) => r.map((q) => { const k = chave(q); if (!mapa.has(k)) mapa.set(k, q); return k; });
    const r = uniao(ids(A), ids(B), (k) => mapa.get(k));
    return r.erro ? r : { anel: r.anel.map((k) => mapa.get(k)), tirados: r.tirados.map((k) => mapa.get(k)) };
  }

  // divisória por uma linha já desenhada (polilinha aberta [[x, y], …]): as pontas são os sítios onde ela corta o
  // contorno e os pontos do meio são os vértices dela que ficam entre eles. Uma ponta a menos de `agarra` m do contorno
  // agarra-se a ele; uma ponta que acaba dentro da parcela estica-se até `estica` m para lá chegar. As pontas a menos de
  // `agarraV` m de um vértice ficam no vértice. Devolve {a, b, meio, dentro: comprimento dentro} ou {erro}.
  function porLinha(pts, linha, estica = 10, agarra = 1, agarraV = 0.5) {
    const L = [];
    for (const q of linha) if (!L.length || Math.hypot(q[0] - L[L.length - 1][0], q[1] - L[L.length - 1][1]) > 1e-6) L.push([q[0], q[1]]);
    if (L.length < 2) return { erro: IDIOMA.t("A linha tem menos de dois pontos.") };
    const n = pts.length, fim = L.length - 1, cortes = [];
    // as pontas: agarradas ao contorno ou esticadas (se acabam dentro da parcela)
    const ponta = (k, viz, s) => {
      const p = L[k], nc = noContorno(pts, p[0], p[1]);
      if (nc.d <= agarra) { cortes.push({ s, pos: { i: nc.i, t: nc.t }, xy: nc.p }); L[k] = nc.p; return; }
      if (!dentro(p[0], p[1], pts)) return;
      const q = L[viz], l = Math.hypot(p[0] - q[0], p[1] - q[1]);
      L[k] = [p[0] + (p[0] - q[0]) / l * estica, p[1] + (p[1] - q[1]) / l * estica];
    };
    ponta(0, 1, 0); ponta(fim, fim - 1, fim);
    // os cortes de cada troço da linha com cada lado do contorno
    for (let k = 0; k < fim; k++) {
      const p = L[k], r = [L[k + 1][0] - p[0], L[k + 1][1] - p[1]];
      for (let i = 0; i < n; i++) {
        const q = pts[i], e = [pts[(i + 1) % n][0] - q[0], pts[(i + 1) % n][1] - q[1]];
        const den = r[0] * e[1] - r[1] * e[0]; if (Math.abs(den) < EPS) continue;
        const u = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den, t = ((q[0] - p[0]) * r[1] - (q[1] - p[1]) * r[0]) / den;
        if (u < -1e-9 || u > 1 + 1e-9 || t < -1e-9 || t > 1 + 1e-9) continue;
        const tt = Math.min(Math.max(t, 0), 1);
        cortes.push({ s: k + u, pos: tt >= 1 ? { i: (i + 1) % n, t: 0 } : { i, t: tt }, xy: [p[0] + r[0] * u, p[1] + r[1] * u] });
      }
    }
    cortes.sort((x, y) => x.s - y.s);
    const unicos = cortes.filter((c, k) => !k || Math.hypot(c.xy[0] - cortes[k - 1].xy[0], c.xy[1] - cortes[k - 1].xy[1]) > 1e-3);
    if (unicos.length < 2) return { erro: IDIOMA.t("A linha não atravessa a parcela de lado a lado (mesmo esticando as pontas {estica} m).", { estica }) };
    if (unicos.length > 2) return { erro: IDIOMA.t("A linha corta o contorno da parcela {n} vezes: tem de entrar e sair só uma vez.", { n: unicos.length }) };
    const [c0, c1] = unicos;
    const a = normalizar(pts, c0.pos, agarraV), b = normalizar(pts, c1.pos, agarraV);
    const meio = [];
    for (let k = Math.floor(c0.s) + 1; k <= fim && k < c1.s - 1e-9; k++) if (k > c0.s + 1e-9) meio.push(L[k]);
    let comp = 0; [c0.xy, ...meio, c1.xy].forEach((q, k, arr) => { if (k) comp += Math.hypot(q[0] - arr[k - 1][0], q[1] - arr[k - 1][1]); });
    return { a, b, meio, dentro: comp };
  }

  /* ---------------------------------------------------------------- loteamento: várias parcelas ao longo de uma frente */
  // a frente é o troço do contorno de a até b (o mais curto dos dois caminhos), sempre a começar em a
  const comprimento = (l) => { let s = 0; for (let k = 1; k < l.length; k++) s += Math.hypot(l[k][0] - l[k - 1][0], l[k][1] - l[k - 1][1]); return s; };
  function frenteEntre(pts, a, b) {
    const f1 = caminho(pts, a, b), f2 = caminho(pts, b, a).reverse();
    return comprimento(f1) <= comprimento(f2) ? f1 : f2;
  }
  // o ponto da polilinha à distância u do início (medida ao longo dela)
  function aoLongo(l, u) {
    let s = 0;
    for (let k = 1; k < l.length; k++) {
      const L = Math.hypot(l[k][0] - l[k - 1][0], l[k][1] - l[k - 1][1]);
      if (s + L >= u) return lerp(l[k - 1], l[k], L > 0 ? (u - s) / L : 0);
      s += L;
    }
    return l[l.length - 1];
  }
  // o 1.º sítio da polilinha, depois da distância u0, onde dot(nrm, p) = s: {u, p} ou null
  function noNivel(l, nrm, s, u0) {
    let acum = 0;
    for (let k = 1; k < l.length; k++) {
      const p = l[k - 1], q = l[k], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const fp = nrm[0] * p[0] + nrm[1] * p[1] - s, fq = nrm[0] * q[0] + nrm[1] * q[1] - s;
      if (L > 0 && ((fp <= 0 && fq >= 0) || (fp >= 0 && fq <= 0)) && fp !== fq) {
        const t = fp / (fp - fq), u = acum + t * L;
        if (u > u0 + 1e-9) return { u, p: lerp(p, q, t) };
      }
      acum += L;
    }
    return null;
  }
  // um ponto de dentro do anel junto ao meio da corda A–B (para quem chama saber qual das duas partes é a nova)
  function pontoJunto(anel, A, B) {
    const M = lerp(A, B, 0.5), L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, nx = -(B[1] - A[1]) / L, ny = (B[0] - A[0]) / L;
    for (const dd of [0.01, -0.01, 0.001, -0.001, 0.1, -0.1]) { const q = [M[0] + nx * dd, M[1] + ny * dd]; if (dentro(q[0], q[1], anel)) return q; }
    return M;
  }
  // as duas partes de um anel cortado pela corda de c1 a c2 ({i, t}) e qual delas tem o ponto q no contorno
  function partirEm(R, c1, c2, q) {
    const partes = [caminho(R, c1, c2), caminho(R, c2, c1)];
    const d0 = noContorno(partes[0], q[0], q[1]).d, d1 = noContorno(partes[1], q[0], q[1]).d;
    return d0 <= d1 ? [partes[0], partes[1]] : [partes[1], partes[0]];
  }

  // cortes paralelos ao longo da frente (de a para b): `areas` são as áreas (planas) das parcelas a cortar, por ordem; o
  // que sobra no fim é a última parcela. Os cortes são retos, perpendiculares à corda da frente (ou na direção opc.dir).
  // Devolve {lotes: [{pts, area, testada, A, B, teste}], resto: {pts, area, testada}, frente} ou {erro}. A e B são as
  // pontas do corte (A na frente) e teste um ponto dentro do lote, junto ao corte.
  function emLotes(pts, a, b, areas, opc = {}) {
    const total = area(pts), F = frenteEntre(pts, a, b), LF = comprimento(F), S = F[0], E = F[F.length - 1];
    if (!(LF > 1e-6)) return { erro: IDIOMA.t("A frente tem comprimento zero: clique duas pontas diferentes no contorno.") };
    if (!areas.length) return { erro: IDIOMA.t("Diga em quantas parcelas dividir ou as áreas.") };
    if (areas.some((x) => !(x > 0))) return { erro: IDIOMA.t("As áreas têm de ser maiores que zero.") };
    if (areas.reduce((s, x) => s + x, 0) >= total * (1 - 1e-9)) return { erro: IDIOMA.t("As áreas pedidas somam tanto ou mais que a parcela inteira (a última parcela é o que sobra).") };
    const ch = [E[0] - S[0], E[1] - S[1]], Lc = Math.hypot(ch[0], ch[1]);
    if (!(Lc > 1e-6)) return { erro: IDIOMA.t("As pontas da frente coincidem.") };
    let dir = opc.dir ? [opc.dir[0], opc.dir[1]] : [-ch[1], ch[0]];
    const Ld = Math.hypot(dir[0], dir[1]); dir = [dir[0] / Ld, dir[1] / Ld];
    let nrm = [-dir[1], dir[0]];
    if (nrm[0] * ch[0] + nrm[1] * ch[1] < 0) nrm = [-nrm[0], -nrm[1]];
    if (nrm[0] * ch[0] + nrm[1] * ch[1] < 0.05 * Lc) return { erro: IDIOMA.t("Os cortes ficam quase paralelos à frente: escolha outro lado para a direção.") };
    const sFim = nrm[0] * E[0] + nrm[1] * E[1];
    let R = pts.map((p) => [p[0], p[1]]), u0 = 0;
    const lotes = [];
    for (let k = 0; k < areas.length; k++) {
      const alvo = areas[k], St = aoLongo(F, u0);
      const peca = (s) => {
        const f = noNivel(F, nrm, s, u0); if (!f) return null;
        const cr = cruzamentos(R, nrm, s).map((c) => { const xy = pontoEm(R, c); return { c, xy, v: dir[0] * xy[0] + dir[1] * xy[1] }; }).sort((x, y) => x.v - y.v);
        let j = -1, dm = 1e-4;
        cr.forEach((c, i) => { const dd = Math.hypot(c.xy[0] - f.p[0], c.xy[1] - f.p[1]); if (dd < dm) { dm = dd; j = i; } });
        if (j < 0) return null;
        const o = j % 2 === 0 ? j + 1 : j - 1; if (o < 0 || o >= cr.length) return null;
        const [lote, resto] = partirEm(R, cr[j].c, cr[o].c, aoLongo(F, (u0 + f.u) / 2));
        return { f, A: cr[j].xy, B: cr[o].xy, lote, resto, area: area(lote) };
      };
      const s0 = nrm[0] * St[0] + nrm[1] * St[1], ds = (sFim - s0);
      const fn = (s) => peca(s)?.area ?? 0;
      const max = fn(sFim - ds * 1e-6);
      if (max < alvo) return { erro: IDIOMA.t("A frente acaba antes de a parcela {n} ter a área pedida (só chega a {max} m² planos): peça menos parcelas ou áreas menores.", { n: k + 1, max: Math.round(max) }) };
      const min = fn(s0 + ds * 1e-6);
      if (min > alvo) return { erro: IDIOMA.t("Logo no início da frente, a parcela {n} já tem {min} m² planos (nesta direção dos cortes, a parcela estende-se para trás do início da frente): mude a direção ou o início da frente.", { n: k + 1, min: Math.round(min) }) };
      const s = bissecao(fn, s0 + ds * 1e-6, sFim - ds * 1e-6, alvo);
      const r = peca(s);
      if (!r || Math.abs(r.area - alvo) > Math.max(1e-6 * alvo, 0.01)) return { erro: IDIOMA.t("Não encontrei o corte da parcela {n} (a parcela é muito recortada aí): mude a frente ou a direção dos cortes.", { n: k + 1 }) };
      lotes.push({ pts: r.lote, area: r.area, testada: r.f.u - u0, A: r.A, B: r.B, teste: pontoJunto(r.lote, r.A, r.B) });
      R = r.resto; u0 = r.f.u;
    }
    return { lotes, resto: { pts: R, area: area(R), testada: LF - u0 }, frente: F, dir };
  }

  // uma parcela com a área pedida, com a divisa a sair do ponto de trás pos ({i, t} no contorno) e a acabar na frente
  // (de a para b), no sítio da frente que dá a área: a parcela nova é a do lado do início da frente.
  // Devolve {a: pos de trás, b: pos na frente, area, testada, lote, resto, teste} ou {erro}.
  function porTras(pts, a, b, pos, alvo) {
    const total = area(pts), F = frenteEntre(pts, a, b), LF = comprimento(F);
    if (!(LF > 1e-6)) return { erro: IDIOMA.t("A frente tem comprimento zero: clique duas pontas diferentes no contorno.") };
    if (!(alvo > 0) || alvo >= total) return { erro: IDIOMA.t("A área pedida tem de ser maior que zero e menor que a da parcela.") };
    const P = pontoEm(pts, pos), nf = noContorno(F, P[0], P[1]);
    if (nf.d < 1e-6) return { erro: IDIOMA.t("O ponto de trás está na frente: clique em outro ponto do contorno.") };
    const peca = (u) => {
      const X = aoLongo(F, u), nc = noContorno(pts, X[0], X[1]), q = normalizar(pts, { i: nc.i, t: nc.t }, 1e-6);
      if (divisoriaValida(pts, pos, q, [])) return null;
      const [lote, resto] = partirEm(pts, pos, q, aoLongo(F, u / 2));
      return { q, X, lote, resto, area: area(lote) };
    };
    const fn = (u) => peca(u)?.area ?? 0;
    const max = fn(LF * (1 - 1e-6));
    if (max < alvo) return { erro: IDIOMA.t("Com este ponto de trás, a frente toda só dá {max} m² planos: escolha outro ponto ou uma área menor.", { max: Math.round(max) }) };
    const min = fn(LF * 1e-6);
    if (min > alvo) return { erro: IDIOMA.t("Mesmo com a divisa a acabar no início da frente, a parcela já tem {min} m² planos: escolha um ponto de trás mais perto do início da frente ou uma área maior.", { min: Math.round(min) }) };
    const u = bissecao(fn, LF * 1e-6, LF * (1 - 1e-6), alvo), r = peca(u);
    if (!r || Math.abs(r.area - alvo) > Math.max(1e-6 * alvo, 0.01)) return { erro: IDIOMA.t("Com este ponto de trás, a divisa não fica dentro da parcela para esta área: escolha outro ponto.") };
    const qb = normalizar(pts, r.q, 1e-3);
    return { a: pos, b: qb, area: r.area, testada: u, lote: r.lote, resto: r.resto, teste: pontoJunto(r.lote, P, r.X), X: r.X };
  }

  // nomes e números em sequência a partir dos primeiros ("Lote 7", "007" → "Lote 8", "008"...); sem algarismos no nome
  // acrescenta-se " 1", " 2"...
  function nomesEmSequencia(nome, numero, n) {
    const m = /^(.*?)(\d+)(\D*)$/.exec(nome || ""), mn = /^(.*?)(\d+)$/.exec(numero || "");
    const mais = (s, k) => String(parseInt(s, 10) + k).padStart(s.length, "0");
    return Array.from({ length: n }, (_, k) => ({
      nome: m ? m[1] + mais(m[2], k) + m[3] : n > 1 ? `${nome} ${k + 1}` : nome,
      numero: mn ? mn[1] + mais(mn[2], k) : numero || "" }));
  }

  return { areaAssinada, area, pontoEm, normalizar, noContorno, caminho, separar, divisoriaValida, porParalela, porVertice, uniao, uniaoPts, dentro, porLinha, frenteEntre, emLotes, porTras, nomesEmSequencia };
});
