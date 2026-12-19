// gnss_geo.js — Separador GNSS: contas do mapa (Web Mercator normalizado 0..1, como os mosaicos), sem DOM.
// "Mundo": x = 0 na longitude -180, 1 na +180; y = 0 no norte (85,05°), 1 no sul. Zoom z → 256·2^z píxeis no mundo.
// No browser fica em window.GNSS_GEO; no node, module.exports (testes/geo.test.js).
(function (raiz) {
  "use strict";
  const LAT_MAX = 85.05112878;

  function lonlatParaMundo(lon, lat) {
    const la = Math.max(-LAT_MAX, Math.min(LAT_MAX, lat)) * Math.PI / 180;
    return [(lon + 180) / 360, 0.5 - Math.log(Math.tan(Math.PI / 4 + la / 2)) / (2 * Math.PI)];
  }

  function mundoParaLonlat(x, y) {
    return [x * 360 - 180, (2 * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - Math.PI / 2) * 180 / Math.PI];
  }

  // caixa [lonMin, latMin, lonMax, latMax] → {cx, cy (mundo), zoom (contínuo)} para caber em largura × altura píxeis
  function zoomPara(caixa, largura, altura, folga = 0.15, zoomMax = 16) {
    const [a, b] = lonlatParaMundo(caixa[0], caixa[3]);
    const [c, d] = lonlatParaMundo(caixa[2], caixa[1]);
    const dx = Math.max(Math.abs(c - a), 1e-9), dy = Math.max(Math.abs(d - b), 1e-9);
    const z = Math.log2(Math.min(largura / (dx * 256), altura / (dy * 256)) * (1 - folga));
    return { cx: (a + c) / 2, cy: (b + d) / 2, zoom: Math.max(1, Math.min(zoomMax, z)) };
  }

  const API = { lonlatParaMundo, mundoParaLonlat, zoomPara };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else raiz.GNSS_GEO = API;
})(typeof window !== "undefined" ? window : globalThis);
