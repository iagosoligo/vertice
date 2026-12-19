// rotunda_geo.js — Geometria de rotundas (planta, altimetria e superfície). Sem dependências (testável com node).
//
// Rotunda: { centro: [x, y], Re (raio do bordo exterior), anel (largura), galgavel (largura), comprimento (dos ramos, além do anel),
//            plano: { z0 (cota no centro), i (%), dir (graus: direção para onde o plano desce, a partir de E, anti-horário) },
//            transversal (% para fora, no anel), ramos: [...] }
// Ramo: { az (graus, do centro para fora), entrada (largura do lado de quem entra), saida (largura do lado de quem sai),
//         ilheu (largura do ilhéu separador; 0 = sem), ilheuForma ("arredondado"|"triangular"), Rentrada, Rsaida }
// Circulação pela direita: dentro do anel no sentido anti-horário; em cada ramo a entrada fica do lado anti-horário
// do eixo do ramo e a saída do lado horário.

(function (raiz) {
  "use strict";
  // mensagens no idioma da interface (no node, sem tradução)
  const IDIOMA = (typeof window !== "undefined" && window.IDIOMA) ||
    { locale: "pt-PT", t: (f, v) => (v ? f.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : f) };
  const rad = (g) => (g * Math.PI) / 180, graus = (r) => (r * 180) / Math.PI;
  const norm2pi = (a) => { a %= 2 * Math.PI; return a < 0 ? a + 2 * Math.PI : a; };

  // concordância entre a reta (paralela ao eixo do ramo, a "off" metros para o lado m) e o círculo de raio Re,
  // por fora de ambos, com raio Rf. Coordenadas relativas ao centro da rotunda.
  function concordancia(u, m, off, Re, Rf) {
    const a2 = (Re + Rf) ** 2 - (off + Rf) ** 2;
    if (!(Rf > 0) || a2 <= 0 || off >= Re) return null;
    const a = Math.sqrt(a2);
    const F = [a * u[0] + (off + Rf) * m[0], a * u[1] + (off + Rf) * m[1]];
    const T1 = [a * u[0] + off * m[0], a * u[1] + off * m[1]];            // na reta
    const k = Re / (Re + Rf), T2 = [F[0] * k, F[1] * k];                  // no círculo
    return { F, R: Rf, T1, T2, dist: a };
  }
  // pontos de um arco de centro c, de p0 a p1 pelo caminho mais curto
  function arcoPontos(c, R, p0, p1, passo = 1) {
    const a0 = Math.atan2(p0[1] - c[1], p0[0] - c[0]);
    let d = Math.atan2(p1[1] - c[1], p1[0] - c[0]) - a0;
    while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    const n = Math.max(2, Math.ceil((Math.abs(d) * R) / passo));
    return Array.from({ length: n + 1 }, (_, k) => [c[0] + R * Math.cos(a0 + (d * k) / n), c[1] + R * Math.sin(a0 + (d * k) / n)]);
  }

  function geometria(rot) {
    const avisos = [];
    const Re = +rot.Re || 0, Ri = Re - (+rot.anel || 0), Rg = Ri - Math.max(0, +rot.galgavel || 0);
    if (!(Re > 0) || !(Ri > 0) || !(Rg > 0)) return { erro: IDIOMA.t("O raio exterior tem de ser maior que a largura do anel mais a galgável.") };
    const Lr = Math.max(5, +rot.comprimento || 20);
    const ramos = (rot.ramos || []).map((r, i) => ({ ...r, i })).sort((a, b) => norm2pi(rad(a.az)) - norm2pi(rad(b.az)));
    const geoR = ramos.map((r) => {
      const th = rad(r.az), u = [Math.cos(th), Math.sin(th)];
      const mE = [-u[1], u[0]], mS = [u[1], -u[0]];          // entrada: lado anti-horário; saída: horário
      const s2 = Math.max(0, +r.ilheu || 0) / 2;
      const offE = s2 + (+r.entrada || 0), offS = s2 + (+r.saida || 0);
      const ent = concordancia(u, mE, offE, Re, +r.Rentrada || 0), sai = concordancia(u, mS, offS, Re, +r.Rsaida || 0);
      if (!ent) avisos.push(IDIOMA.t("Ramo {n}: a concordância de entrada não é possível (verifique o raio e a largura: tem de ser menor que o raio exterior).", { n: r.i + 1 }));
      if (!sai) avisos.push(IDIOMA.t("Ramo {n}: a concordância de saída não é possível (verifique o raio e a largura).", { n: r.i + 1 }));
      const dist = Re + Lr;
      if (ent && ent.dist > dist) avisos.push(IDIOMA.t("Ramo {n}: o raio de entrada é grande para o comprimento do ramo (aumente o comprimento).", { n: r.i + 1 }));
      if (sai && sai.dist > dist) avisos.push(IDIOMA.t("Ramo {n}: o raio de saída é grande para o comprimento do ramo.", { n: r.i + 1 }));
      const fimE = [dist * u[0] + offE * mE[0], dist * u[1] + offE * mE[1]], fimS = [dist * u[0] + offS * mS[0], dist * u[1] + offS * mS[1]];
      let ilheu = null;
      if (s2 > 0) {   // ilhéu separador: do bordo do anel (+1 m) até ao fim do ramo, com as pontas arredondadas
        const a0 = Re + 1.0, a1 = dist, raio = s2;
        const c0 = [a0 * u[0], a0 * u[1]], c1 = [a1 * u[0], a1 * u[1]];
        const lado = (c, k) => [c[0] + k * raio * mE[0], c[1] + k * raio * mE[1]];
        const meia = (c, de) => Array.from({ length: 9 }, (_, j) => { const t = de + (Math.PI * j) / 8, v = [Math.cos(t), Math.sin(t)];
          return [c[0] + raio * v[0], c[1] + raio * v[1]]; });
        const ang = Math.atan2(mE[1], mE[0]);
        if (r.ilheuForma === "triangular") {
          // triangular: base junto ao anel (a largura toda, cantos levemente arredondados) e ponta no fim do ramo
          const rb = Math.min(0.5, raio * 0.4), p0 = lado(c0, 1), p2 = lado(c0, -1);
          const canto = (P, Q, R) => {   // arredonda o canto P entre as direções para Q e para R
            const d1 = [Q[0] - P[0], Q[1] - P[1]], d2 = [R[0] - P[0], R[1] - P[1]], l1 = Math.hypot(...d1), l2 = Math.hypot(...d2);
            return Array.from({ length: 5 }, (_, j) => { const t = j / 4, a = [P[0] + (d1[0] / l1) * rb, P[1] + (d1[1] / l1) * rb], b = [P[0] + (d2[0] / l2) * rb, P[1] + (d2[1] / l2) * rb];
              return [(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * P[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * P[1] + t * t * b[1]]; });
          };
          // ordem: lado da ponta junto a p0 -> canto p0 -> base -> canto p2 -> lado da ponta junto a p2 -> ponta
          ilheu = [...canto(p0, c1, p2), ...canto(p2, p0, c1), c1];
        } else ilheu = [...meia(c0, ang), lado(c1, -1), ...meia(c1, ang + Math.PI).slice(1), lado(c0, 1)];
      }
      return { ...r, th, u, mE, mS, offE, offS, ent, sai, fimE, fimS, ilheu };
    });
    // arcos do bordo exterior entre ramos (sentido anti-horário: da entrada de um à saída do seguinte)
    const arcos = [];
    if (!geoR.length) arcos.push({ a0: 0, a1: 2 * Math.PI });
    for (let k = 0; k < geoR.length; k++) {
      const a = geoR[k], b = geoR[(k + 1) % geoR.length];
      if (!a.ent || !b.sai) continue;
      // medido a partir do eixo deste ramo, no sentido anti-horário: a saída do seguinte tem de vir depois da entrada deste
      const e0 = norm2pi(Math.atan2(a.ent.T2[1], a.ent.T2[0]) - a.th), a0 = a.th + e0;
      const e1 = norm2pi(Math.atan2(b.sai.T2[1], b.sai.T2[0]) - a.th), entre = norm2pi(b.th - a.th);
      // a saída do seguinte tem de ficar entre a entrada deste e o eixo do seguinte
      if (geoR.length > 1 && (e1 <= e0 || e1 > entre)) {
        avisos.push(IDIOMA.t("Os ramos {n} e {n2} estão demasiado próximos: as concordâncias sobrepõem-se.", { n: a.i + 1, n2: b.i + 1 }));
        arcos.push({ a0, a1: a0, de: a.i, para: b.i });
      } else arcos.push({ a0, a1: a.th + e1, de: a.i, para: b.i });
    }
    return { Re, Ri, Rg, Lr, ramos: geoR, arcos, avisos: [...new Set(avisos)] };
  }

  // contorno exterior do pavimento (polígono fechado, sentido anti-horário, coordenadas relativas ao centro)
  function contorno(geo, passo = 1) {
    if (geo.erro) return [];
    if (!geo.ramos.length) {   // rotunda ainda sem ramos: o círculo exterior (o Array.from não passa o array ao mapa)
      const n = Math.max(12, Math.ceil(2 * Math.PI * geo.Re / passo));
      return Array.from({ length: n }, (_, k) => { const t = (2 * Math.PI * k) / n; return [geo.Re * Math.cos(t), geo.Re * Math.sin(t)]; });
    }
    const out = [];
    const n = geo.ramos.length;
    for (let k = 0; k < n; k++) {
      const r = geo.ramos[k], arco = geo.arcos.find((a) => a.de === r.i);
      if (!r.ent || !r.sai) continue;
      // boca do ramo: saída (de dentro para fora), atravessa, entrada (de fora para dentro)
      // a boca leva pontos intermédios (de metro a metro): a malha do ramo acompanha a secção da estrada (abaulamento)
      const nb = Math.max(1, Math.ceil(Math.hypot(r.fimE[0] - r.fimS[0], r.fimE[1] - r.fimS[1]) / passo));
      const meio = Array.from({ length: nb - 1 }, (_, j) => [r.fimS[0] + ((r.fimE[0] - r.fimS[0]) * (j + 1)) / nb, r.fimS[1] + ((r.fimE[1] - r.fimS[1]) * (j + 1)) / nb]);
      out.push(...arcoPontos(r.sai.F, r.sai.R, r.sai.T2, r.sai.T1, passo), r.fimS, ...meio, r.fimE, ...arcoPontos(r.ent.F, r.ent.R, r.ent.T1, r.ent.T2, passo));
      if (arco) {
        const m = Math.max(2, Math.ceil(((arco.a1 - arco.a0) * geo.Re) / passo));
        for (let j = 1; j < m; j++) { const t = arco.a0 + ((arco.a1 - arco.a0) * j) / m; out.push([geo.Re * Math.cos(t), geo.Re * Math.sin(t)]); }
      }
    }
    return out;
  }

  // cota do pavimento: plano + inclinação transversal para fora a partir do bordo interior do anel
  function cota(rot, geo, x, y) {
    const p = rot.plano || {}, i = (+p.i || 0) / 100, d = rad(+p.dir || 0);
    const zp = (+p.z0 || 0) - i * (x * Math.cos(d) + y * Math.sin(d));
    const r = Math.hypot(x, y), t = (+rot.transversal || 0) / 100;
    return zp - t * (r - geo.Ri);
  }

  // superfície: tiras entre o círculo da galgável (Rg) e o contorno exterior, ao mesmo ângulo
  function malha(rot, geo, passo = 1.5) {
    const ext = contorno(geo, passo);
    if (ext.length < 3) return { pontos: [], tri: [] };
    const pontos = [], tri = [];
    for (const [x, y] of ext) {
      const t = Math.atan2(y, x), xi = geo.Rg * Math.cos(t), yi = geo.Rg * Math.sin(t);
      pontos.push([xi, yi, cota(rot, geo, xi, yi)], [x, y, cota(rot, geo, x, y)]);
    }
    const n = ext.length;
    for (let k = 0; k < n; k++) {
      const a = 2 * k, b = 2 * k + 1, c = 2 * ((k + 1) % n), d = 2 * ((k + 1) % n) + 1;
      tri.push([a, b, d], [a, d, c]);
    }
    return { pontos, tri };
  }

  // plano que melhor se ajusta a cotas [[x, y, z]] (mínimos quadrados), com a inclinação limitada a imax %
  function ajustarPlano(amostras, imax = 3) {
    const n = amostras.length; if (n < 3) return null;
    let sx = 0, sy = 0, sz = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0;
    for (const [x, y, z] of amostras) { sx += x; sy += y; sz += z; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; }
    // z = a + b x + c y (o centro está em 0,0, por isso a é a cota no centro)
    const M = [[n, sx, sy], [sx, sxx, sxy], [sy, sxy, syy]], V = [sz, sxz, syz];
    const det = (A) => A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) - A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) + A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
    const D = det(M); if (Math.abs(D) < 1e-12) return null;
    const col = (k) => M.map((l, i) => l.map((v, j) => (j === k ? V[i] : v)));
    const a = det(col(0)) / D, b = det(col(1)) / D, c = det(col(2)) / D;
    let i = 100 * Math.hypot(b, c);
    const dir = graus(Math.atan2(-c, -b));     // para onde desce
    const limitado = i > imax; if (limitado) i = imax;
    return { z0: +a.toFixed(3), i: +i.toFixed(2), dir: +((dir + 360) % 360).toFixed(1), limitado };
  }

  const API = { geometria, contorno, cota, malha, ajustarPlano, concordancia, arcoPontos };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else raiz.ROTUNDA_GEO = API;
})(typeof window !== "undefined" ? window : globalThis);
