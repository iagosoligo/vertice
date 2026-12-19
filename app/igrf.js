// igrf.js — declinação magnética pelo modelo IGRF-14 (International Geomagnetic Reference Field, IAGA), 1900–2030.
// Os coeficientes estão em app/igrf14coeffs.txt (ficheiro oficial da IAGA/NOAA, tal como foi publicado).
// Uso: const M = IGRF.ler(texto); IGRF.campo(M, lat, lon, altKm, ano) → {D, I, H, F, X, Y, Z} (graus e nT).
// Testável com node: const I = require("./app/igrf.js").
(function (raiz, fabrica) {
  if (typeof module === "object" && module.exports) module.exports = fabrica();
  else raiz.IGRF = fabrica();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const RAD = Math.PI / 180;

  // ficheiro "c/s deg ord 1900.0 … 2025.0 2025-30": g/h, n, m, um valor por época e a variação secular (nT/ano)
  function ler(texto) {
    const linhas = String(texto).split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#"));
    const cab = linhas.find((l) => /^g\/h\s+n\s+m/.test(l));
    if (!cab) throw new Error("Ficheiro do IGRF sem cabeçalho.");
    const epocas = cab.trim().split(/\s+/).slice(3).filter((x) => /^\d{4}(\.\d)?$/.test(x)).map(Number);
    const g = {}, h = {};
    let nmax = 0;
    for (const l of linhas) {
      const c = l.trim().split(/\s+/);
      if (c[0] !== "g" && c[0] !== "h") continue;
      const n = +c[1], m = +c[2], v = c.slice(3).map(Number);
      (c[0] === "g" ? g : h)[n + "," + m] = v;
      nmax = Math.max(nmax, n);
    }
    return { epocas, g, h, nmax };
  }

  // coeficientes no ano pedido: interpolação linear entre épocas; depois da última, a variação secular
  function coeficientes(M, ano) {
    const E = M.epocas, ult = E.length - 1;
    if (!(ano >= E[0]) || ano > E[ult] + 5) throw new Error(`O IGRF-14 vale de ${E[0]} a ${E[ult] + 5}.`);
    let i = E.findIndex((e, k) => k < ult && ano < E[k + 1]);
    if (i < 0) i = ult;
    const t = ano - E[i];
    const val = (v) => {
      if (!v) return 0;
      if (i === ult) return v[ult] + t * (v[ult + 1] || 0);
      return v[i] + (t / (E[i + 1] - E[i])) * (v[i + 1] - v[i]);
    };
    const nmax = ano < 2000 ? 10 : M.nmax;            // antes de 2000 os modelos vão só até ao grau 10
    const G = [], H = [];
    for (let n = 1; n <= nmax; n++) { G[n] = []; H[n] = []; for (let m = 0; m <= n; m++) { G[n][m] = val(M.g[n + "," + m]); H[n][m] = val(M.h[n + "," + m]); } }
    return { G, H, nmax };
  }

  // campo num ponto: latitude/longitude geodésicas (WGS84, graus), altitude (km) e ano decimal
  function campo(M, lat, lon, altKm = 0, ano = 2025) {
    const { G, H, nmax } = coeficientes(M, ano);
    const a = 6378.137, b = 6356.7523142, re = 6371.2;
    // geodésicas → geocêntricas
    const ct = Math.sin(lat * RAD), st = Math.cos(lat * RAD);
    const a2 = a * a, b2 = b * b, um = a2 * st * st, dois = b2 * ct * ct, tres = um + dois, rho = Math.sqrt(tres);
    const r = Math.sqrt(altKm * (altKm + 2 * rho) + (a2 * a2 * st * st + b2 * b2 * ct * ct) / tres);
    const cd = (altKm + rho) / r, sd = ((a2 - b2) / rho) * ct * st / r;
    const cth = ct * cd - st * sd, sth = Math.max(st * cd + ct * sd, 1e-10);
    // funções de Legendre associadas (semi-normalizadas de Schmidt) e as derivadas em ordem a θ
    const P = [[1]], dP = [[0]];
    for (let n = 1; n <= nmax; n++) {
      P[n] = []; dP[n] = [];
      for (let m = 0; m <= n; m++) {
        if (n === m) {
          const k = n === 1 ? 1 : Math.sqrt((2 * n - 1) / (2 * n));
          P[n][n] = k * sth * P[n - 1][n - 1];
          dP[n][n] = k * (cth * P[n - 1][n - 1] + sth * dP[n - 1][n - 1]);
        } else {
          const k = Math.sqrt(n * n - m * m), k2 = n >= 2 ? Math.sqrt((n - 1) * (n - 1) - m * m) : 0;
          const p2 = n >= 2 && m <= n - 2 ? P[n - 2][m] : 0, d2 = n >= 2 && m <= n - 2 ? dP[n - 2][m] : 0;
          P[n][m] = ((2 * n - 1) * cth * P[n - 1][m] - k2 * p2) / k;
          dP[n][m] = ((2 * n - 1) * (cth * dP[n - 1][m] - sth * P[n - 1][m]) - k2 * d2) / k;
        }
      }
    }
    let X = 0, Y = 0, Z = 0;
    const fi = lon * RAD;
    for (let n = 1; n <= nmax; n++) {
      const ar = Math.pow(re / r, n + 2);
      for (let m = 0; m <= n; m++) {
        const c = Math.cos(m * fi), s = Math.sin(m * fi), gh = G[n][m] * c + H[n][m] * s;
        X += ar * gh * dP[n][m];
        Y += ar * m * (G[n][m] * s - H[n][m] * c) * P[n][m] / sth;
        Z -= ar * (n + 1) * gh * P[n][m];
      }
    }
    // de geocêntricas para geodésicas (só X e Z rodam)
    const Xg = X * cd + Z * sd, Zg = Z * cd - X * sd;
    const Hh = Math.hypot(Xg, Y);
    return { D: Math.atan2(Y, Xg) / RAD, I: Math.atan2(Zg, Hh) / RAD, H: Hh, F: Math.hypot(Hh, Zg), X: Xg, Y, Z: Zg };
  }

  // "15/03/1978", "1978-03-15", "03/1978", "1978" → ano decimal
  function anoDecimal(t) {
    const s = String(t || "").trim();
    let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (m) return +m[3] + (Date.UTC(+m[3], +m[2] - 1, +m[1]) - Date.UTC(+m[3], 0, 1)) / (Date.UTC(+m[3] + 1, 0, 1) - Date.UTC(+m[3], 0, 1));
    m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return anoDecimal(`${m[3]}/${m[2]}/${m[1]}`);
    m = s.match(/^(\d{1,2})[/.-](\d{4})$/);
    if (m) return +m[2] + (+m[1] - 0.5) / 12;
    m = s.match(/^(\d{4})(?:[.,](\d+))?$/);
    if (m) return m[2] ? +(m[1] + "." + m[2]) : +m[1] + 0.5;
    return NaN;
  }

  return { ler, coeficientes, campo, anoDecimal };
});
