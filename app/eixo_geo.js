// eixo_geo.js — eixo de um perfil em polilinha: distância ao longo dele, afastamento e paralelas. Sem DOM (testa-se com o node).
// Um eixo é { a: {x, y}, meio?: [{x, y}, …], b: {x, y} }; sem `meio` é uma reta. O afastamento é positivo à esquerda de quem
// anda de A para B. As contas do servidor são as mesmas (eixo_nuvem.py).
(function (raiz, fazer) {
  if (typeof module === "object" && module.exports) module.exports = fazer();
  else raiz.EIXO_GEO = fazer();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const pontos = (e) => [e.a, ...(e.meio || []), e.b];
  function trocos(e) {
    const P = pontos(e), T = [];
    let s0 = 0;
    for (let i = 0; i + 1 < P.length; i++) {
      const dx = P[i + 1].x - P[i].x, dy = P[i + 1].y - P[i].y, L = Math.hypot(dx, dy);
      if (L < 1e-6) continue;
      T.push({ x: P[i].x, y: P[i].y, ux: dx / L, uy: dy / L, L, s0 });
      s0 += L;
    }
    return T.length ? T : [{ x: e.a.x, y: e.a.y, ux: 1, uy: 0, L: 1, s0: 0 }];
  }
  const comprimento = (e) => { const T = trocos(e), u = T[T.length - 1]; return u.s0 + u.L; };
  // (x, y) → [s, afastamento], pelo troço mais próximo. Numa reta, s pode passar das pontas.
  function projetor(e) {
    const T = trocos(e);
    return (x, y) => {
      let s = 0, o = 0, md = Infinity;
      for (const t of T) {
        const dx = x - t.x, dy = y - t.y, k = dx * t.ux + dy * t.uy, lado = dy * t.ux - dx * t.uy;
        const c = T.length === 1 ? k : Math.min(t.L, Math.max(0, k)), d = (k - c) * (k - c) + lado * lado;
        if (d < md) { md = d; s = t.s0 + c; o = Math.sqrt(d) * (lado < 0 ? -1 : 1); }
      }
      return [s, o];
    };
  }
  // O ponto do eixo à distância s (prolonga as pontas)
  function ponto(e, s) {
    const T = trocos(e);
    let t = T[0];
    for (const q of T) if (s >= q.s0) t = q;
    return [t.x + t.ux * (s - t.s0), t.y + t.uy * (s - t.s0)];
  }
  const vertices = (e) => trocos(e).slice(1).map((t) => t.s0);
  // Eixo paralelo a d metros para a esquerda. Nos vértices prolongam-se os lados (com um limite, nos bicos).
  function paralelo(e, d) {
    const T = trocos(e), u = T[T.length - 1], P = [{ x: T[0].x - T[0].uy * d, y: T[0].y + T[0].ux * d }];
    for (let i = 1; i < T.length; i++) {
      const p = T[i - 1], q = T[i], nx = -p.uy - q.uy, ny = p.ux + q.ux, k = Math.max(1 + p.ux * q.ux + p.uy * q.uy, 0.2);
      P.push({ x: q.x + nx * d / k, y: q.y + ny * d / k });
    }
    P.push({ x: u.x + u.ux * u.L - u.uy * d, y: u.y + u.uy * u.L + u.ux * d });
    const zs = [e.a.z, e.b.z];
    P[0].z = zs[0]; P[P.length - 1].z = zs[1];
    return { a: P[0], meio: P.slice(1, -1).map((p) => ({ ...p, z: zs[0] })), b: P[P.length - 1] };
  }
  // O contorno [[s, z], …] com um vértice onde cada lado passa por um vértice do eixo: assim, no terreno, segue a curva
  function dobrar(pts, e) {
    const V = vertices(e), R = [];
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length];
      R.push(p);
      V.filter((s) => (s - p[0]) * (s - q[0]) < 0).sort((a, b) => Math.abs(a - p[0]) - Math.abs(b - p[0]))
        .forEach((s) => R.push([s, p[1] + (q[1] - p[1]) * (s - p[0]) / (q[0] - p[0])]));
    });
    return R;
  }
  return { pontos, trocos, comprimento, projetor, ponto, vertices, paralelo, dobrar };
});
