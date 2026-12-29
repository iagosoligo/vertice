// pilhas_geo.js — contas das pilhas de madeira (pilhas.js): área e altura do contorno de cada coluna, volumes com
// parciais e subtotais, contorno sugerido pelos pontos do perfil e mudança do eixo. Sem DOM: testa-se com o node.
//
// Um contorno é [[s, z], …]: s = distância (m) desde a ponta A do eixo da coluna, z = cota. Não repete o 1.º ponto.
(function (raiz, fazer) {
  if (typeof module === "object" && module.exports) module.exports = fazer(require("./eixo_geo.js"));
  else raiz.PILHAS_GEO = fazer(raiz.EIXO_GEO);
})(typeof self !== "undefined" ? self : this, function (EIXO) {
  "use strict";
  const LADO = 0.05;          // m: até aqui de lado, dois eixos são o mesmo
  const CELA = 0.10;          // m: passo do contorno sugerido
  const ALTURA_MIN = 0.30;    // m acima da base: abaixo disto é chão
  const FALHA = 0.60;         // m: falhas mais curtas não partem a coluna
  const TOPO = 0.90;          // percentil dos pontos de cada passo que faz de topo

  function area(p) {
    let a = 0;
    if (!p || p.length < 3) return 0;
    const z0 = p[0][1];
    for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * (q[1] - z0) - q[0] * (p[i][1] - z0); }
    return Math.abs(a) / 2;
  }
  function comprimento(p) {
    const s = p.map((q) => q[0]);
    return p.length ? Math.max(...s) - Math.min(...s) : 0;
  }
  // Maior altura na vertical por dentro do contorno (num contorno simples está sempre num vértice)
  function altura(p) {
    let melhor = 0;
    for (const [s0] of p) for (const s of [s0 - 1e-6, s0 + 1e-6]) {
      const zs = [];
      for (let i = 0; i < p.length; i++) {
        const a = p[i], b = p[(i + 1) % p.length];
        if ((a[0] < s) !== (b[0] < s)) zs.push(a[1] + (b[1] - a[1]) * (s - a[0]) / (b[0] - a[0]));
      }
      zs.sort((x, y) => x - y);
      let h = 0;
      for (let i = 0; i + 1 < zs.length; i += 2) h += zs[i + 1] - zs[i];
      melhor = Math.max(melhor, h);
    }
    return melhor;
  }
  // O contorno cruza-se a si próprio? (a área deixava de ter sentido)
  function cruza(p) {
    const lado = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    const n = p.length;
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const a = p[i], b = p[i + 1], c = p[j], d = p[(j + 1) % n];
      if (lado(a, b, c) * lado(a, b, d) < 0 && lado(c, d, a) * lado(c, d, b) < 0) return true;
    }
    return false;
  }

  // Parciais por coluna, subtotais por pilha e total. Uma coluna sem espessura não entra no volume e conta em `faltam`.
  function resumo(pilhas) {
    const T = { area: 0, volume: 0, solido: 0, colunas: 0, faltam: 0, pilhas: [] };
    let todos = pilhas.length > 0;
    for (const p of pilhas) {
      const S = { id: p.id, area: 0, volume: 0, solido: null, faltam: 0, colunas: [] };
      for (const c of p.colunas) {
        const a = area(c.pts), v = c.esp > 0 ? a * c.esp : null;
        S.colunas.push({ id: c.id, area: a, comprimento: comprimento(c.pts), altura: altura(c.pts), volume: v, cruza: cruza(c.pts) });
        S.area += a; S.volume += v || 0;
        if (v === null) S.faltam++;
      }
      if (p.coef > 0) S.solido = S.volume * p.coef;
      else if (p.colunas.length) todos = false;
      T.area += S.area; T.volume += S.volume; T.solido += S.solido || 0; T.colunas += S.colunas.length; T.faltam += S.faltam;
      T.pilhas.push(S);
    }
    if (!todos || !T.colunas) T.solido = null;
    return T;
  }

  // ---------- eixos ----------
  const vetor = (a, b) => { const L = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / L, y: (b.y - a.y) / L, L }; };
  // O eixo A→B em relação ao outro: { m, k } com s' = m·s + k, ou null se não estão na mesma linha (ou não se tocam)
  // Numa polilinha, só se tiverem os mesmos vértices, pela mesma ordem ou ao contrário.
  function mesmoEixo(de, para) {
    if (de.meio?.length || para.meio?.length) {
      const P = EIXO.pontos(de), Q = EIXO.pontos(para), igual = (R) => R.length === P.length && R.every((q, i) => Math.hypot(q.x - P[i].x, q.y - P[i].y) <= LADO);
      if (igual(Q)) return { m: 1, k: 0 };
      return igual(Q.slice().reverse()) ? { m: -1, k: EIXO.comprimento(para) } : null;
    }
    const u = vetor(para.a, para.b), L = vetor(de.a, de.b).L;
    const f = (p) => { const x = p.x - para.a.x, y = p.y - para.a.y; return [x * u.x + y * u.y, Math.abs(y * u.x - x * u.y)]; };
    const [s0, o0] = f(de.a), [s1, o1] = f(de.b);
    if (o0 > LADO || o1 > LADO || Math.max(s0, s1) <= 0 || Math.min(s0, s1) >= u.L) return null;
    return { m: (s1 - s0) / L, k: s0 };
  }
  const passar = (pts, t) => pts.map(([s, z]) => [t.m * s + t.k, z]);
  const mundo = (eixo, s) => EIXO.ponto(eixo, s);

  // ---------- contorno sugerido ----------
  function simplificar(p, tol) {
    if (p.length < 3) return p.slice();
    const a = p[0], b = p[p.length - 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
    let k = 0, pior = tol;
    for (let i = 1; i < p.length - 1; i++) {
      const d = Math.abs((b[0] - a[0]) * (p[i][1] - a[1]) - (b[1] - a[1]) * (p[i][0] - a[0])) / L;
      if (d > pior) { pior = d; k = i; }
    }
    return k ? simplificar(p.slice(0, k + 1), tol).slice(0, -1).concat(simplificar(p.slice(k), tol)) : [a, b];
  }
  const pct = (l, q) => l[Math.min(l.length - 1, Math.floor(l.length * q))];

  // s, z: os pontos do perfil; L: comprimento do eixo. A base é a reta entre o chão das duas pontas do eixo, por isso o
  // eixo deve passar um pouco para fora da coluna dos dois lados. Devolve o contorno ou null.
  function sugerir(s, z, L) {
    const n = Math.max(1, Math.ceil(L / CELA)), caixas = Array.from({ length: n }, () => []), dentro = [];
    const margem = Math.min(Math.max(0.5, L * 0.04), L / 4), esq = [], dir = [];
    for (let i = 0; i < s.length; i++) {
      if (!(s[i] >= 0 && s[i] <= L)) continue;
      dentro.push(i);
      caixas[Math.min(n - 1, Math.floor(s[i] / CELA))].push(z[i]);
      if (s[i] < margem) esq.push(z[i]);
      if (s[i] > L - margem) dir.push(z[i]);
    }
    if (dentro.length < 20 || esq.length < 3 || dir.length < 3) return null;
    const ord = (l) => l.sort((a, b) => a - b);
    const ze = pct(ord(esq), 0.2), zd = pct(ord(dir), 0.2);
    const base = (x) => ze + (zd - ze) * Math.min(1, Math.max(0, (x - margem / 2) / Math.max(L - margem, 1e-6)));
    const topo = caixas.map((c) => c.length >= 3 ? pct(ord(c), TOPO) : null);
    const meio = (i) => Math.min((i + 0.5) * CELA, L);
    const cheia = topo.map((t, i) => t !== null && t - base(meio(i)) > ALTURA_MIN);
    let melhor = null;
    for (let i = 0; i < n; i++) {
      if (!cheia[i]) continue;
      let fim = i, a = 0;
      for (let j = i; j < n && (j - fim) * CELA <= FALHA + 1e-9; j++) if (cheia[j]) { fim = j; a += topo[j] - base(meio(j)); }
      if (!melhor || a > melhor.a) melhor = { i, fim, a };
      i = fim;
    }
    if (!melhor || melhor.fim - melhor.i < 3) return null;
    // as pontas a sério, não as dos passos
    let s0 = Infinity, s1 = -Infinity;
    for (const i of dentro) if (z[i] - base(s[i]) > ALTURA_MIN) {
      const c = Math.min(n - 1, Math.floor(s[i] / CELA));
      if (c === melhor.i) s0 = Math.min(s0, s[i]);
      if (c === melhor.fim) s1 = Math.max(s1, s[i]);
    }
    const linha = [];
    for (let i = melhor.i; i <= melhor.fim; i++) {
      if (!cheia[i]) continue;
      const viz = [i - 1, i, i + 1].filter((k) => k >= melhor.i && k <= melhor.fim && cheia[k]).map((k) => topo[k]);
      const t = viz.length === 3 ? ord(viz)[1] : topo[i];
      linha.push([i === melhor.i ? s0 : i === melhor.fim ? s1 : meio(i), t]);
    }
    const r = (v) => Math.round(v * 1000) / 1000;
    return [[s0, base(s0)], ...simplificar(linha, 0.05), [s1, base(s1)]].map(([a, b]) => [r(a), r(b)]);
  }

  return { area, comprimento, altura, cruza, resumo, mesmoEixo, passar, mundo, simplificar, sugerir };
});
