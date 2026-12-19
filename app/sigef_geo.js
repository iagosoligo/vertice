// sigef_geo.js — Geometria e tabelas do SIGEF (georreferenciamento de imóveis rurais, INCRA). Sem página: testa-se com node.
//   - SGL (Sistema Geodésico Local): geodésicas SIRGAS 2000 → cartesianas geocêntricas → plano topográfico local
//     com origem no centro dos vértices (média de latitude, longitude e altitude); área, perímetro, azimutes e
//     distâncias calculam-se nesse plano;
//   - inverso geodésico (Vincenty, elipsoide GRS80) para comparar azimutes e distâncias no elipsoide;
//   - tabelas da norma e da planilha oficial do SIGEF (modelo 1.4): tipos de vértice, métodos, limites e a validação
//     da precisão por método + tipo de vértice + tipo de limite.
// Conferido com um memorial real (2,0931 ha, 805,89 m): área e perímetro no SGL iguais; azimutes truncados ao minuto.
(function (raiz, fabrica) {
  const G = fabrica();
  if (typeof module === "object" && module.exports) module.exports = G;
  else raiz.SIGEF_GEO = G;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const A = 6378137, F = 1 / 298.257222101, B = A * (1 - F), E2 = F * (2 - F);   // GRS80 (SIRGAS 2000)
  const RAD = Math.PI / 180;
  // Idiomas: os nomes das tabelas ficam em português do Brasil (vão para a planilha e os documentos); nt(«...») só os
  // marca para o extrator e quem os mostra traduz com IDIOMA.t(nome). As mensagens traduzem-se já (no node, sem tradução).
  const nt = (s) => s;
  const IDIOMA = (typeof window !== "undefined" && window.IDIOMA) ||
    { t: (f, v) => (v ? f.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : f) };

  /* ---------------------------------------------------------------- tabelas da norma */
  const TIPOS_VERTICE = {
    M: nt("Marco (ocupado e materializado)"),
    P: nt("Ponto (ocupado, não materializado)"),
    V: nt("Virtual (não ocupado, não materializado)"),
  };
  // método: [nome, tipos de vértice a que se aplica, limites (A artificial, N natural, I inacessível)]
  const METODOS = {
    PG1: [nt("Relativo estático"), "MP", "AN"], PG2: [nt("Relativo estático-rápido"), "MP", "AN"],
    PG3: [nt("Relativo semicinemático"), "MP", "AN"], PG4: [nt("Relativo cinemático"), "P", "AN"],
    PG5: [nt("Relativo a partir do código"), "P", "N"], PG6: [nt("RTK convencional / RTPPP"), "MP", "AN"],
    PG7: [nt("RTK em rede"), "MP", "AN"], PG8: ["DGPS", "P", "N"], PG9: [nt("PPP (posicionamento por ponto preciso)"), "MP", "AN"],
    PT1: [nt("Poligonação"), "MP", "AN"], PT2: [nt("Triangulação"), "MP", "AN"], PT3: [nt("Trilateração"), "MP", "AN"],
    PT4: [nt("Triangulateração"), "MP", "AN"], PT5: [nt("Irradiação"), "MP", "AN"], PT6: [nt("Interseção linear"), "MPV", "AN"],
    PT7: [nt("Interseção angular"), "MPV", "AN"], PT8: [nt("Alinhamento"), "MP", "AN"],
    PA1: [nt("Paralela"), "V", "AN"], PA2: [nt("Interseção de retas"), "V", "AN"], PA3: [nt("Projeção técnica"), "V", "AN"],
    PS1: [nt("Aerofotogrametria"), "V", "ANI"], PS2: [nt("Radar aerotransportado"), "V", "ANI"],
    PS3: [nt("Laser scanner aerotransportado"), "V", "ANI"], PS4: [nt("Sensores orbitais"), "V", "ANI"],
    PB1: [nt("Base cartográfica com precisão conhecida"), "V", "ANI"], PB2: [nt("Base cartográfica sem precisão conhecida"), "V", "ANI"],
  };
  const LIMITES = {
    LA1: nt("Cerca"), LA2: nt("Muro"), LA3: nt("Estrada"), LA4: nt("Vala"), LA5: nt("Canal"), LA6: nt("Linha ideal"), LA7: nt("Não tipificado (artificial)"),
    LN1: nt("Rios e córregos"), LN2: nt("Cumeada"), LN3: nt("Grota"), LN4: nt("Crista"), LN5: nt("Pé de encosta"), LN6: nt("Não tipificado (natural)"),
  };
  const PRECISAO = { A: 0.5, N: 3.0, I: 7.5 };     // precisão posicional máxima (m) por tipo de limite (resumo)
  // validação da planilha oficial do SIGEF (modelo 1.4, folha parametros_vertice_validacao):
  // método → grupo do limite (LA, LN ou um código exato) → tipo de vértice → precisão máxima (m); 0 = sem limite
  const VALIDACAO = (() => {
    const v = {}, comum = { LA: { M: 0.5, P: 0.5 }, LN: { M: 0.5, P: 3 } };
    for (const k of ["PG1", "PG2", "PG3", "PG6", "PG7", "PG9", "PT1", "PT2", "PT3", "PT4", "PT5", "PT8"]) v[k] = comum;
    v.PG4 = { LA: { P: 0.5 }, LN: { P: 3 } };
    v.PG5 = v.PG8 = { LN: { P: 3 } };
    v.PT6 = v.PT7 = { LA: { M: 0.5, P: 0.5, V: 0.5 }, LN: { M: 0.5, P: 3, V: 3 } };
    v.PA1 = v.PA2 = { LA: { V: 0.5 }, LN: { V: 3 } };
    v.PA3 = { LA7: { V: 0 }, LN: { V: 0 } };
    v.PB1 = { LA: { V: 0.5 }, LN: { V: 7.5 } };
    v.PB2 = { LA: { V: 0 }, LN: { V: 0 } };
    for (const k of ["PS1", "PS2", "PS3", "PS4"]) v[k] = { LA: { V: 0.5 }, LN: { V: 7.5 } };
    return v;
  })();
  const EXCECOES = { PS1: ["LA1"], PS2: ["LA1"], PS3: ["LA1"], PS4: ["LA1"] };   // método que não pode ir com o limite
  // código do vértice: credenciado (3 ou 4 caracteres) - tipo - número (5 algarismos na planilha: "P-01704")
  const RE_CODIGO = /^[A-Z0-9]{3,4}-[MPV]-\d{4,6}$/;
  const codigoValido = (s) => RE_CODIGO.test(String(s || "").trim().toUpperCase());
  const tipoDoCodigo = (s) => (codigoValido(s) ? String(s).trim().toUpperCase().split("-")[1] : null);
  const metodoServe = (metodo, tipo) => !METODOS[metodo] || METODOS[metodo][1].includes(tipo);
  const classeLimite = (lim) => (!lim ? null : lim.startsWith("LA") ? "A" : lim.startsWith("LN") ? "N" : null);
  // precisão máxima de um vértice (m) para o método, o tipo e o limite; undefined = combinação não aceite; 0 = sem limite
  function precisaoMax(metodo, tipo, limite) {
    const m = VALIDACAO[metodo]; if (!m || !limite) return undefined;
    if (EXCECOES[metodo]?.includes(limite)) return undefined;
    const g = m[limite] || m[limite.slice(0, 2)];
    return g ? g[tipo] : undefined;
  }
  // os problemas de um vértice nos limites dos lados que nele chegam e partem: lista de textos
  function validarVertice(v, limites) {
    const l = [], s = v.sig || {};
    const ph = Number.isFinite(s.lat) && Number.isFinite(s.lon) ? Math.hypot(s.lat, s.lon) : null;
    let max = Infinity;
    for (const lim of new Set(limites.filter(Boolean))) {
      const p = precisaoMax(v.metodo, v.tipo, lim);
      if (v.metodo && p === undefined) l.push(IDIOMA.t("o método {metodo} não é aceite com vértice {tipo} e limite {limite}", { metodo: v.metodo, tipo: v.tipo, limite: lim }));
      else if (p) max = Math.min(max, p);
    }
    if (ph != null && max < Infinity && ph > max + 1e-9) l.push(IDIOMA.t("precisão horizontal {ph} m acima de {max} m", { ph: ph.toFixed(3).replace(".", ","), max: String(max).replace(".", ",") }));
    return l;
  }

  /* ---------------------------------------------------------------- SGL */
  function geoParaECEF(lat, lon, h) {
    const f = lat * RAD, l = lon * RAD, sf = Math.sin(f), cf = Math.cos(f);
    const N = A / Math.sqrt(1 - E2 * sf * sf);
    return [(N + h) * cf * Math.cos(l), (N + h) * cf * Math.sin(l), (N * (1 - E2) + h) * sf];
  }
  // geo: [[lat, lon, h], ...] → { origem: [lat, lon, h], enu: [[e, n, u], ...] }
  function sgl(geo, origem) {
    if (!geo.length) return { origem: null, enu: [] };
    const o = origem || [0, 1, 2].map((i) => geo.reduce((s, p) => s + (p[i] || 0), 0) / geo.length);
    const [X0, Y0, Z0] = geoParaECEF(o[0], o[1], o[2]);
    const f = o[0] * RAD, l = o[1] * RAD, sf = Math.sin(f), cf = Math.cos(f), sl = Math.sin(l), cl = Math.cos(l);
    const enu = geo.map((p) => {
      const [X, Y, Z] = geoParaECEF(p[0], p[1], p[2] || 0), dx = X - X0, dy = Y - Y0, dz = Z - Z0;
      return [-sl * dx + cl * dy, -sf * cl * dx - sf * sl * dy + cf * dz, cf * cl * dx + cf * sl * dy + sf * dz];
    });
    return { origem: o, enu };
  }
  // área com sinal (positiva no sentido anti-horário) de [[x, y], ...]
  function areaAssinada(p) {
    let s = 0;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += (p[j][0] * p[i][1] - p[i][0] * p[j][1]);
    return s / 2;
  }
  const azimutePlano = (a, b) => { let az = Math.atan2(b[0] - a[0], b[1] - a[1]) / RAD; return az < 0 ? az + 360 : az; };
  const distPlana = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

  // inverso geodésico de Vincenty (GRS80): distância (m) e azimute de ida (graus, do norte no sentido horário)
  function inverso(lat1, lon1, lat2, lon2) {
    const L = (lon2 - lon1) * RAD, U1 = Math.atan((1 - F) * Math.tan(lat1 * RAD)), U2 = Math.atan((1 - F) * Math.tan(lat2 * RAD));
    const sU1 = Math.sin(U1), cU1 = Math.cos(U1), sU2 = Math.sin(U2), cU2 = Math.cos(U2);
    let lam = L, it = 0, sS, cS, sig, sA, c2A, c2Sm;
    do {
      const sl = Math.sin(lam), cl = Math.cos(lam);
      sS = Math.hypot(cU2 * sl, cU1 * sU2 - sU1 * cU2 * cl);
      if (sS === 0) return { dist: 0, az: 0 };
      cS = sU1 * sU2 + cU1 * cU2 * cl; sig = Math.atan2(sS, cS);
      sA = cU1 * cU2 * sl / sS; c2A = 1 - sA * sA;
      c2Sm = c2A ? cS - 2 * sU1 * sU2 / c2A : 0;
      const C = F / 16 * c2A * (4 + F * (4 - 3 * c2A)), ant = lam;
      lam = L + (1 - C) * F * sA * (sig + C * sS * (c2Sm + C * cS * (-1 + 2 * c2Sm * c2Sm)));
      if (Math.abs(lam - ant) < 1e-12) break;
    } while (++it < 200);
    const u2 = c2A * (A * A - B * B) / (B * B);
    const KA = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2))), KB = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
    const dS = KB * sS * (c2Sm + KB / 4 * (cS * (-1 + 2 * c2Sm * c2Sm) - KB / 6 * c2Sm * (-3 + 4 * sS * sS) * (-3 + 4 * c2Sm * c2Sm)));
    let az = Math.atan2(cU2 * Math.sin(lam), cU1 * sU2 - sU1 * cU2 * Math.cos(lam)) / RAD;
    if (az < 0) az += 360;
    return { dist: B * KA * (sig - dS), az };
  }

  // a parcela: geo = vértices pela ordem ([[lat, lon, h]], sem repetir o primeiro)
  function calcularParcela(geo) {
    const { origem, enu } = sgl(geo);
    if (enu.length < 3) return { origem, area: 0, perimetro: 0, lados: [], horario: true };
    const a = areaAssinada(enu);
    const lados = enu.map((p, i) => {
      const q = enu[(i + 1) % enu.length], g1 = geo[i], g2 = geo[(i + 1) % geo.length];
      const gd = inverso(g1[0], g1[1], g2[0], g2[1]);
      return { az: azimutePlano(p, q), dist: distPlana(p, q), azGeod: gd.az, distGeod: gd.dist };
    });
    return { origem, area: Math.abs(a), perimetro: lados.reduce((s, l) => s + l.dist, 0), lados, horario: a < 0 };
  }

  /* ---------------------------------------------------------------- formatos */
  // graus decimais → "123°45'06,78"" (casas nos segundos)
  function gms(v, casas = 2, sinal = false) {
    const neg = v < 0; let x = Math.abs(v);
    let g = Math.floor(x), m = Math.floor((x - g) * 60), s = ((x - g) * 60 - m) * 60;
    if (+s.toFixed(casas) >= 60) { s = 0; m += 1; }
    if (m >= 60) { m = 0; g += 1; }
    if (g >= 360 && !sinal) g -= 360;       // azimutes: 360° é 0°
    const ss = s.toFixed(casas).replace(".", ",").padStart(casas ? casas + 3 : 2, "0");
    return `${neg && sinal ? "-" : ""}${g}°${String(m).padStart(2, "0")}'${ss}"`;
  }

  return { TIPOS_VERTICE, METODOS, LIMITES, PRECISAO, VALIDACAO, codigoValido, tipoDoCodigo, metodoServe, classeLimite, precisaoMax, validarVertice,
           geoParaECEF, sgl, areaAssinada, azimutePlano, distPlana, inverso, calcularParcela, gms };
});
