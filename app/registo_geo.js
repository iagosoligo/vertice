// registo_geo.js — Geometria do registo de nuvens (sem dependências; testável com node)
// Uma transformação é uma matriz 4×4 rígida (rotação + translação), em coordenadas absolutas, por linhas:
//   [r00 r01 r02 tx, r10 r11 r12 ty, r20 r21 r22 tz, 0 0 0 1]  →  p' = R·p + t
// Ajustes por pares de pontos (origem na nuvem → alvo), com resíduos:
//   "translacao": só desloca (1 par chega);
//   "rumo":       roda só em torno da vertical e desloca (2 pares; o habitual no SLAM, que já vem nivelado);
//   "rigido":     rotação 3D completa e deslocamento (3 pares; método de Horn, por quaterniões).
// As contas fazem-se em coordenadas centradas, para não perder precisão com coordenadas grandes (PT-TM06).
(function (raiz) {
  "use strict";
  // textos para o utilizador: pelo IDIOMA da página; no node, em pt-PT
  const IDIOMA = (typeof window !== "undefined" && window.IDIOMA) ||
    { t: (f, v) => (v ? f.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : f) };
  const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  function mult(A, B) {
    const C = new Array(16).fill(0);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += A[i * 4 + k] * B[k * 4 + j];
      C[i * 4 + j] = s;
    }
    return C;
  }
  const aplicar = (M, p) => [M[0] * p[0] + M[1] * p[1] + M[2] * p[2] + M[3],
                             M[4] * p[0] + M[5] * p[1] + M[6] * p[2] + M[7],
                             M[8] * p[0] + M[9] * p[1] + M[10] * p[2] + M[11]];
  function inversa(M) {                                              // só para rígidas: [Rᵀ | −Rᵀ·t]
    const R = [M[0], M[4], M[8], M[1], M[5], M[9], M[2], M[6], M[10]], t = [M[3], M[7], M[11]];
    return [R[0], R[1], R[2], -(R[0] * t[0] + R[1] * t[1] + R[2] * t[2]),
            R[3], R[4], R[5], -(R[3] * t[0] + R[4] * t[1] + R[5] * t[2]),
            R[6], R[7], R[8], -(R[6] * t[0] + R[7] * t[1] + R[8] * t[2]), 0, 0, 0, 1];
  }
  const translacao = (dx, dy, dz) => [1, 0, 0, dx, 0, 1, 0, dy, 0, 0, 1, dz, 0, 0, 0, 1];
  function rodarZ(graus, centro) {                                   // em torno da vertical que passa no centro
    const a = (graus * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), [cx, cy] = centro;
    return [c, -s, 0, cx - c * cx + s * cy, s, c, 0, cy - s * cx - c * cy, 0, 0, 1, 0, 0, 0, 0, 1];
  }
  function deR(R, t) { return [R[0], R[1], R[2], t[0], R[3], R[4], R[5], t[1], R[6], R[7], R[8], t[2], 0, 0, 0, 1]; }
  const rotacaoDe = (M) => [M[0], M[1], M[2], M[4], M[5], M[6], M[8], M[9], M[10]];
  const multR = (R, p) => [R[0] * p[0] + R[1] * p[1] + R[2] * p[2], R[3] * p[0] + R[4] * p[1] + R[5] * p[2], R[6] * p[0] + R[7] * p[1] + R[8] * p[2]];

  // valores e vetores próprios de uma matriz simétrica n×n (Jacobi); devolve o vetor do maior valor
  function maiorVetorProprio(A, n) {
    const a = A.map((l) => l.slice()), v = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
    for (let it = 0; it < 100; it++) {
      let fora = 0;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) fora += a[p][q] * a[p][q];
      if (fora < 1e-30) break;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
        for (let k = 0; k < n; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
        for (let k = 0; k < n; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; }
      }
    }
    let m = 0;
    for (let i = 1; i < n; i++) if (a[i][i] > a[m][m]) m = i;
    return v.map((l) => l[m]);
  }
  function rDeQuaterniao(w, x, y, z) {
    const n = Math.hypot(w, x, y, z); w /= n; x /= n; y /= n; z /= n;
    return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
            2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
            2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
  }
  function quaterniao(M) {                                           // [x, y, z, w] (como o three.js)
    const m11 = M[0], m12 = M[1], m13 = M[2], m21 = M[4], m22 = M[5], m23 = M[6], m31 = M[8], m32 = M[9], m33 = M[10];
    const tr = m11 + m22 + m33;
    if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); return [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s]; }
    if (m11 > m22 && m11 > m33) { const s = 2 * Math.sqrt(1 + m11 - m22 - m33); return [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s]; }
    if (m22 > m33) { const s = 2 * Math.sqrt(1 + m22 - m11 - m33); return [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s]; }
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22); return [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s];
  }

  const MINIMO = { translacao: 1, rumo: 2, rigido: 3 };
  // pares: [{ s: [x,y,z] (na nuvem, sem transformação), t: [x,y,z] (alvo) }]
  function ajustar(pares, modo = "rumo") {
    const n = pares.length;
    if (!MINIMO[modo]) return { erro: IDIOMA.t("Modo desconhecido.") };
    if (n < MINIMO[modo]) return { erro: IDIOMA.t("São precisos pelo menos {n} ponto(s) de ligação para este ajuste.", { n: MINIMO[modo] }) };
    const cs = [0, 0, 0], ct = [0, 0, 0];
    for (const p of pares) for (let k = 0; k < 3; k++) { cs[k] += p.s[k] / n; ct[k] += p.t[k] / n; }
    const S = pares.map((p) => [p.s[0] - cs[0], p.s[1] - cs[1], p.s[2] - cs[2]]), T = pares.map((p) => [p.t[0] - ct[0], p.t[1] - ct[1], p.t[2] - ct[2]]);
    let R = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    if (modo === "rumo") {
      let a = 0, b = 0;
      for (let i = 0; i < n; i++) { a += S[i][0] * T[i][0] + S[i][1] * T[i][1]; b += S[i][0] * T[i][1] - S[i][1] * T[i][0]; }
      if (Math.hypot(a, b) < 1e-9) return { erro: IDIOMA.t("Os pontos estão (quase) na mesma vertical: não dão o rumo.") };
      const th = Math.atan2(b, a), c = Math.cos(th), s = Math.sin(th);
      R = [c, -s, 0, s, c, 0, 0, 0, 1];
    } else if (modo === "rigido") {
      const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      for (let i = 0; i < n; i++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) M[r][c] += S[i][r] * T[i][c];
      const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = M;
      const N = [[xx + yy + zz, yz - zy, zx - xz, xy - yx],
                 [yz - zy, xx - yy - zz, xy + yx, zx + xz],
                 [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
                 [xy - yx, zx + xz, yz + zy, -xx - yy + zz]];
      // pontos todos numa reta: a rotação em torno dela fica indeterminada
      const ext = S.reduce((m, p) => Math.max(m, Math.hypot(...p)), 0);
      if (n >= 3 && ext > 0) {
        const d = S.reduce((b, p) => (Math.hypot(...p) > Math.hypot(...b) ? p : b), S[0]), u = d.map((v) => v / Math.hypot(...d));
        const fora = S.reduce((m, p) => { const k = p[0] * u[0] + p[1] * u[1] + p[2] * u[2]; return Math.max(m, Math.hypot(p[0] - k * u[0], p[1] - k * u[1], p[2] - k * u[2])); }, 0);
        if (fora < 0.02 * ext) return { erro: IDIOMA.t("Os pontos estão (quase) alinhados: com 6 graus a rotação fica indeterminada. Use pontos espalhados ou o ajuste por rumo.") };
      }
      const [w, x, y, z] = maiorVetorProprio(N, 4);
      R = rDeQuaterniao(w, x, y, z);
    }
    const Rc = multR(R, cs), t = [ct[0] - Rc[0], ct[1] - Rc[1], ct[2] - Rc[2]];
    const M = deR(R, t);
    return { M, ...residuos(M, pares), n, modo };
  }
  function residuos(M, pares) {
    const lista = pares.map((p) => { const q = aplicar(M, p.s), d = [p.t[0] - q[0], p.t[1] - q[1], p.t[2] - q[2]];
      return { dx: d[0], dy: d[1], dz: d[2], d2: Math.hypot(d[0], d[1]), d3: Math.hypot(...d) }; });
    const rms = (f) => (lista.length ? Math.sqrt(lista.reduce((s, r) => s + f(r) ** 2, 0) / lista.length) : 0);
    return { residuos: lista, rms3: rms((r) => r.d3), rms2: rms((r) => r.d2), rmsz: rms((r) => r.dz) };
  }
  // para mostrar: deslocamento de um ponto (o centro da nuvem), rumo e inclinações (graus)
  function descrever(M, centro = [0, 0, 0]) {
    const q = aplicar(M, centro), g = 180 / Math.PI;
    return { de: [q[0] - centro[0], q[1] - centro[1], q[2] - centro[2]], rumo: Math.atan2(M[4], M[0]) * g,
             incl: Math.acos(Math.min(1, Math.max(-1, M[10]))) * g, identidade: M.every((v, i) => Math.abs(v - I()[i]) < 1e-12) };
  }
  const rigida = (M) => { const R = rotacaoDe(M); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const p = R[i] * R[j] + R[3 + i] * R[3 + j] + R[6 + i] * R[6 + j]; if (Math.abs(p - (i === j ? 1 : 0)) > 1e-6) return false; } return true; };
  // reortonormaliza (depois de muitas rotações pequenas seguidas os erros de arredondamento acumulam)
  function limpar(M) {
    const R = rotacaoDe(M), a = [R[0], R[3], R[6]], b0 = [R[1], R[4], R[7]];
    const na = Math.hypot(...a), u = a.map((v) => v / na), k = u[0] * b0[0] + u[1] * b0[1] + u[2] * b0[2];
    const b1 = [b0[0] - k * u[0], b0[1] - k * u[1], b0[2] - k * u[2]], nb = Math.hypot(...b1), v = b1.map((x) => x / nb);
    const w = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    return [u[0], v[0], w[0], M[3], u[1], v[1], w[1], M[7], u[2], v[2], w[2], M[11], 0, 0, 0, 1];
  }

  const API = { I, mult, aplicar, inversa, translacao, rodarZ, ajustar, residuos, descrever, quaterniao, rigida, limpar, MINIMO };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else raiz.REGISTO_GEO = API;
})(typeof window !== "undefined" ? window : globalThis);
