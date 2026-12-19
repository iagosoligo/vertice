// ligacao_geo.js — Peças geométricas das ligações (sem dependências; testável com node)
//   intersecao: interseção de duas retas
//   concordancia: arco de raio R tangente a duas retas, do lado indicado de cada uma
//   arco: pontos de um arco pelo caminho mais curto
//   triangular: triangulação de um polígono simples (corte de orelhas)
//   cruzarPolilinhas: primeiro cruzamento de duas polilinhas com distância acumulada

(function (raiz) {
  "use strict";
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], soma = (a, b) => [a[0] + b[0], a[1] + b[1]], mul = (a, k) => [a[0] * k, a[1] * k];
  const cruz = (a, b) => a[0] * b[1] - a[1] * b[0], esc = (a, b) => a[0] * b[0] + a[1] * b[1];

  // reta p + t·d com reta q + s·e
  function intersecao(p, d, q, e) {
    const den = cruz(d, e);
    if (Math.abs(den) < 1e-12) return null;
    const t = cruz(sub(q, p), e) / den;
    return soma(p, mul(d, t));
  }
  // reta 1 (ponto A1, direção d1) e reta 2 (A2, d2); n1 e n2 apontam para o lado onde fica o centro do arco
  function concordancia(A1, d1, n1, A2, d2, n2, R) {
    if (!(R > 0)) return null;
    const C = intersecao(soma(A1, mul(n1, R)), d1, soma(A2, mul(n2, R)), d2);
    if (!C) return null;
    return { C, R, T1: sub(C, mul(n1, R)), T2: sub(C, mul(n2, R)) };
  }
  function arco(C, R, p0, p1, passo = 0.5) {
    const a0 = Math.atan2(p0[1] - C[1], p0[0] - C[0]);
    let d = Math.atan2(p1[1] - C[1], p1[0] - C[0]) - a0;
    while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    const n = Math.max(2, Math.ceil((Math.abs(d) * R) / passo));
    return Array.from({ length: n + 1 }, (_, k) => [C[0] + R * Math.cos(a0 + (d * k) / n), C[1] + R * Math.sin(a0 + (d * k) / n)]);
  }

  // corte de orelhas: devolve triângulos [i, j, k] (índices do polígono)
  function triangular(pol) {
    const n = pol.length; if (n < 3) return [];
    let area = 0; for (let i = 0; i < n; i++) area += cruz(pol[i], pol[(i + 1) % n]);
    const ccw = area > 0, idx = [...Array(n).keys()], tri = [];
    const convexo = (a, b, c) => { const v = cruz(sub(pol[b], pol[a]), sub(pol[c], pol[b])); return ccw ? v > 1e-12 : v < -1e-12; };
    const dentro = (p, a, b, c) => {
      const s1 = cruz(sub(pol[b], pol[a]), sub(p, pol[a])), s2 = cruz(sub(pol[c], pol[b]), sub(p, pol[b])), s3 = cruz(sub(pol[a], pol[c]), sub(p, pol[c]));
      return ccw ? s1 >= -1e-12 && s2 >= -1e-12 && s3 >= -1e-12 : s1 <= 1e-12 && s2 <= 1e-12 && s3 <= 1e-12;
    };
    let guarda = 0;
    while (idx.length > 3 && guarda++ < 10 * n * n) {
      let cortou = false;
      for (let k = 0; k < idx.length; k++) {
        const a = idx[(k + idx.length - 1) % idx.length], b = idx[k], c = idx[(k + 1) % idx.length];
        if (!convexo(a, b, c)) continue;
        if (idx.some((m) => m !== a && m !== b && m !== c && dentro(pol[m], a, b, c))) continue;
        tri.push([a, b, c]); idx.splice(k, 1); cortou = true; break;
      }
      if (!cortou) idx.splice(0, 1);   // polígono degenerado: avança para não encravar
    }
    if (idx.length === 3) tri.push([...idx]);
    return tri;
  }

  // a e b: [[x, y, d], ...]; devolve { p, da, db } do primeiro cruzamento (por ordem de a)
  function cruzarPolilinhas(a, b) {
    for (let i = 0; i + 1 < a.length; i++) {
      const p = a[i], r = sub(a[i + 1], p);
      for (let j = 0; j + 1 < b.length; j++) {
        const q = b[j], s = sub(b[j + 1], q), den = cruz(r, s);
        if (Math.abs(den) < 1e-12) continue;
        const t = cruz(sub(q, p), s) / den, u = cruz(sub(q, p), r) / den;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1)
          return { p: soma(p, mul(r, t)), da: p[2] + t * (a[i + 1][2] - p[2]), db: q[2] + u * (b[j + 1][2] - q[2]) };
      }
    }
    return null;
  }

  const API = { intersecao, concordancia, arco, triangular, cruzarPolilinhas, sub, soma, mul, cruz, esc };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else raiz.LIGACAO_GEO = API;
})(typeof window !== "undefined" ? window : globalThis);
