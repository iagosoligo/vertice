// estrada_geo.js — Geometria de estradas: diretriz (retas, clotoides, arcos) e rasante (parábolas)
// Sem dependências: usado pelo editor da Superfície (topo_estradas.js) e testável à parte (node).
//
// Diretriz: lista de vértices (PI) { x, y, R, A }. O primeiro e o último são o início e o fim;
// nos intermédios, R é o raio da curva circular (0 = sem curva, só ângulo) e A o parâmetro das
// clotoides de entrada e saída (0 = sem clotoides). Viragem à esquerda ou à direita sai do ângulo.
// Rasante: lista de PIV { d, z, R } (d = distância desde o início do eixo; R = raio vertical da
// concordância parabólica, comprimento = R·|Δi|).

(function (raiz) {
  "use strict";
  // mensagens no idioma da interface (no node, sem tradução)
  const IDIOMA = (typeof window !== "undefined" && window.IDIOMA) ||
    { locale: "pt-PT", t: (f, v) => (v ? f.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : f) };

  const norm = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a <= -Math.PI) a += 2 * Math.PI; return a; };
  const dir = (az) => [Math.cos(az), Math.sin(az)];          // azimute matemático (a partir de E, sentido anti-horário)
  const esq = (az) => [-Math.sin(az), Math.cos(az)];         // normal à esquerda

  // Clotoide desde o ponto de curvatura nula: coordenadas locais ao fim do comprimento l (série de Fresnel)
  function clotoide(l, A) {
    if (!(A > 0) || l === 0) return [l, 0];
    const t = (l * l) / (2 * A * A), t2 = t * t;
    const x = l * (1 - t2 / 10 + (t2 * t2) / 216 - (t2 * t2 * t2) / 9360);
    const y = l * (t / 3 - (t * t2) / 42 + (t * t2 * t2) / 1320 - (t * t2 * t2 * t2) / 75600);
    return [x, y];
  }

  /* ------------------------------------------------------------------ diretriz */
  function diretriz(pis, pk0 = 0) {
    const avisos = [], els = [], notaveis = [], curvas = [];
    if (!Array.isArray(pis) || pis.length < 2) return { erro: IDIOMA.t("A diretriz precisa de pelo menos 2 vértices."), avisos, els, notaveis, curvas, comprimento: 0 };
    // A: clotoide de entrada; A2: de saída (vazio = igual à de entrada, curva simétrica; 0 escrito = sem clotoide de saída)
    const temA2 = (v) => v !== undefined && v !== null && v !== "" && isFinite(+v);
    const P = pis.map((p) => ({ x: +p.x, y: +p.y, R: Math.max(0, +p.R || 0), A: Math.max(0, +p.A || 0), A2: temA2(p.A2) ? Math.max(0, +p.A2) : null }));
    const az = [], lado = [];
    for (let i = 0; i + 1 < P.length; i++) {
      az.push(Math.atan2(P[i + 1].y - P[i].y, P[i + 1].x - P[i].x));
      lado.push(Math.hypot(P[i + 1].x - P[i].x, P[i + 1].y - P[i].y));
    }
    // elementos de cada curva
    const cur = P.map(() => null);
    for (let i = 1; i + 1 < P.length; i++) {
      const D = norm(az[i] - az[i - 1]), s = Math.sign(D) || 1, ad = Math.abs(D);
      let { R, A } = P[i], A2 = P[i].A2 !== null ? P[i].A2 : A;
      if (ad < 1e-7 || R <= 0) { cur[i] = { T: 0, T2: 0, D, s, R: 0 }; if (ad > 1e-4 && R <= 0) avisos.push(IDIOMA.t("PI{i}: ângulo de {n}° sem curva (falta o raio).", { i, n: (ad * 180 / Math.PI).toFixed(2) })); continue; }
      let Ls = A > 0 ? (A * A) / R : 0, Ls2 = A2 > 0 ? (A2 * A2) / R : 0, th = Ls / (2 * R), th2 = Ls2 / (2 * R);
      if (th + th2 >= ad) {
        avisos.push(IDIOMA.t("PI{i}: as clotoides (A={A}) são longas demais para este ângulo; ficou só a curva circular.", { i, A: A2 !== A ? `${A}/${A2}` : A }));
        A = A2 = 0; Ls = Ls2 = 0; th = th2 = 0;
      }
      // recuo (p) e abcissa do centro (k) de cada clotoide; com p1 != p2 as tangentes são diferentes:
      //   T1 = k1 + (R + p2 - (R + p1)·cos Δ) / sin Δ   e   T2 = k2 + (R + p1 - (R + p2)·cos Δ) / sin Δ
      const [xs, ys] = clotoide(Ls, A), [xs2, ys2] = clotoide(Ls2, A2);
      const p1 = ys - R * (1 - Math.cos(th)), k1 = xs - R * Math.sin(th);
      const p2 = ys2 - R * (1 - Math.cos(th2)), k2 = xs2 - R * Math.sin(th2);
      const sD = Math.sin(ad), cD = Math.cos(ad);
      const T = Math.abs(sD) > 1e-12 ? k1 + (R + p2 - (R + p1) * cD) / sD : (R + p1) * Math.tan(ad / 2) + k1;
      const T2 = Math.abs(sD) > 1e-12 ? k2 + (R + p1 - (R + p2) * cD) / sD : (R + p2) * Math.tan(ad / 2) + k2;
      cur[i] = { T, T2, D, s, R, A, A2, Ls, Ls2, th, th2, Lc: R * (ad - th - th2), p: p1, k: k1 };
    }
    // sobreposições
    for (let i = 0; i + 1 < P.length; i++) {
      const t = (cur[i]?.T2 || 0) + (cur[i + 1]?.T || 0);   // saída de um + entrada do seguinte
      if (t > lado[i] + 1e-6) avisos.push(IDIOMA.t("Entre PI{i} e PI{n}: as curvas sobrepõem-se (tangentes {t} m > {i2} m). Reduza os raios ou as clotoides.", { i, n: i + 1, t: t.toFixed(2), i2: lado[i].toFixed(2) }));
    }
    // elementos encadeados
    let pos = [P[0].x, P[0].y], d = 0;
    const junta = (e) => { e.d0 = d; d += e.L; e.d1 = d; els.push(e); };
    const nota = (nome, xy, i) => notaveis.push({ nome, d, x: xy[0], y: xy[1], pi: i });
    nota("Início", pos, 0);
    for (let i = 1; i < P.length; i++) {
      const c = cur[i] || { T: 0 }, aIn = az[i - 1], u = dir(aIn);
      // reta até ao início da curva (ou até ao fim)
      const fim = [P[i].x - u[0] * c.T, P[i].y - u[1] * c.T];
      const Lr = Math.hypot(fim[0] - pos[0], fim[1] - pos[1]);
      if (Lr > 1e-9) junta({ tipo: "reta", L: Lr, p0: pos.slice(), az: aIn });
      pos = fim;
      if (i === P.length - 1) break;
      if (!c.R) continue;            // vértice sem curva: muda só a direção
      const s = c.s, aOut = az[i], uo = dir(aOut), no = esq(aOut), ni = esq(aIn);
      const TS = pos.slice(), ST = [P[i].x + uo[0] * c.T2, P[i].y + uo[1] * c.T2];
      const temCl = c.Ls > 0 || c.Ls2 > 0;
      const rotulo = temCl ? ["TS", "SC", "CS", "ST"] : ["TC", null, null, "CT"];
      nota(rotulo[0], TS, i);
      if (c.Ls) junta({ tipo: "clotoide", sub: "entrada", L: c.Ls, A: c.A, s, ts: TS, az0: aIn, u: dir(aIn), n: ni });
      const [xs, ys] = clotoide(c.Ls, c.A);
      const SC = [TS[0] + u[0] * xs + s * ni[0] * ys, TS[1] + u[1] * xs + s * ni[1] * ys];
      const azSC = aIn + s * c.th, nSC = esq(azSC);
      const centro = [SC[0] + s * c.R * nSC[0], SC[1] + s * c.R * nSC[1]];
      if (temCl) nota(rotulo[1], SC, i);
      junta({ tipo: "arco", L: c.Lc, R: c.R, s, centro, az0: azSC, p0: SC });
      const CS = valorArco(els[els.length - 1], c.Lc).xy;
      if (temCl) nota(rotulo[2], CS, i);
      if (c.Ls2) junta({ tipo: "clotoide", sub: "saida", L: c.Ls2, A: c.A2, s, st: ST, az1: aOut, u: uo, n: no });
      nota(rotulo[3], ST, i);
      curvas.push({ pi: i, R: c.R, A: c.A, A2: c.A2, Ls: c.Ls, Ls2: c.Ls2, Lc: c.Lc, T: c.T, T2: c.T2, delta: c.D * 180 / Math.PI, lado: s > 0 ? "esquerda" : "direita",
                    centro, d0: notaveis[notaveis.length - (temCl ? 4 : 2)].d, d1: d });
      pos = ST;
    }
    nota("Fim", pos, P.length - 1);
    return { els, notaveis, curvas, avisos, comprimento: d, pk0: +pk0 || 0, pis: P, avaliar: (dd) => avaliarDiretriz(els, dd) };
  }

  function valorArco(e, l) {
    const a = e.az0 + e.s * l / e.R, n = esq(a);
    return { xy: [e.centro[0] - e.s * e.R * n[0], e.centro[1] - e.s * e.R * n[1]], az: a };
  }
  function avaliarElemento(e, l) {
    if (e.tipo === "reta") { const u = dir(e.az); return { xy: [e.p0[0] + u[0] * l, e.p0[1] + u[1] * l], az: e.az }; }
    if (e.tipo === "arco") return valorArco(e, l);
    if (e.sub === "entrada") {
      const [x, y] = clotoide(l, e.A);
      return { xy: [e.ts[0] + e.u[0] * x + e.s * e.n[0] * y, e.ts[1] + e.u[1] * x + e.s * e.n[1] * y], az: e.az0 + e.s * l * l / (2 * e.A * e.A) };
    }
    const r = e.L - l, [x, y] = clotoide(r, e.A);   // saída: medida a partir do ST, para trás
    return { xy: [e.st[0] - e.u[0] * x + e.s * e.n[0] * y, e.st[1] - e.u[1] * x + e.s * e.n[1] * y], az: e.az1 - e.s * r * r / (2 * e.A * e.A) };
  }
  function avaliarDiretriz(els, d) {
    if (!els.length) return null;
    let e = els[els.length - 1];
    for (const x of els) if (d <= x.d1 + 1e-9) { e = x; break; }
    const l = Math.max(0, Math.min(e.L, d - e.d0));
    return { ...avaliarElemento(e, l), el: e };
  }
  // polilinha densa do eixo (para cruzar com a superfície e desenhar): passo em metros
  function densificar(geo, passo = 1) {
    const out = [];
    for (const e of geo.els) {
      const n = e.tipo === "reta" ? 1 : Math.max(2, Math.ceil(e.L / passo));
      for (let k = 0; k < n; k++) out.push(avaliarElemento(e, (e.L * k) / n).xy);
    }
    const ult = geo.els[geo.els.length - 1];
    if (ult) out.push(avaliarElemento(ult, ult.L).xy);
    return out;
  }

  /* ------------------------------------------------------------------ rasante */
  function rasante(pivs, comprimento) {
    const avisos = [];
    const V = (pivs || []).map((p) => ({ d: +p.d, z: +p.z, R: Math.max(0, +p.R || 0) })).filter((p) => isFinite(p.d) && isFinite(p.z)).sort((a, b) => a.d - b.d);
    if (V.length < 2) return { erro: IDIOMA.t("A rasante precisa de pelo menos 2 vértices (PIV)."), avisos, V, concord: [], cota: () => NaN };
    const i = []; for (let k = 0; k + 1 < V.length; k++) i.push((V[k + 1].z - V[k].z) / ((V[k + 1].d - V[k].d) || 1e-9));
    const concord = [];
    for (let k = 1; k + 1 < V.length; k++) {
      const dg = i[k] - i[k - 1], L = V[k].R * Math.abs(dg);
      concord.push({ k, d: V[k].d, z: V[k].z, R: V[k].R, L, i1: i[k - 1], i2: i[k], d0: V[k].d - L / 2, d1: V[k].d + L / 2,
                     tipo: dg > 0 ? IDIOMA.t("côncava") : "convexa" });
    }
    for (let k = 0; k < concord.length; k++) {
      const c = concord[k], ant = concord[k - 1];
      if (c.d0 < V[k].d - 1e-6 || (ant && ant.d1 > c.d0 + 1e-6))
        avisos.push(IDIOMA.t("PIV {k}: a concordância (L={L} m) sobrepõe-se à anterior ou ao início. Reduza o raio.", { k: c.k, L: c.L.toFixed(2) }));
      if (c.d1 > V[k + 2].d + 1e-6) avisos.push(IDIOMA.t("PIV {k}: a concordância passa o vértice seguinte. Reduza o raio.", { k: c.k }));
    }
    if (V[0].d > 1e-6 || Math.abs(V[V.length - 1].d - comprimento) > 0.01)
      avisos.push(IDIOMA.t("A rasante vai de {d} a {n} m e o eixo tem {comprimento} m.", { d: V[0].d.toFixed(2), n: V[V.length - 1].d.toFixed(2), comprimento: comprimento.toFixed(2) }));
    function cota(d) {
      if (d < V[0].d - 1e-9 || d > V[V.length - 1].d + 1e-9) return NaN;
      for (const c of concord) if (d >= c.d0 && d <= c.d1 && c.L > 0) {
        const z0 = c.z - c.i1 * (c.d - c.d0);
        return z0 + c.i1 * (d - c.d0) + (c.i2 - c.i1) / (2 * c.L) * (d - c.d0) ** 2;
      }
      let k = 0; while (k + 2 < V.length && d > V[k + 1].d) k++;
      return V[k].z + i[k] * (d - V[k].d);
    }
    return { V, i, concord, avisos, cota };
  }
  function serieRasante(ras, comprimento, passo = 1) {
    if (!ras || ras.erro) return null;
    const ds = new Set([0, comprimento]);
    for (let d = 0; d < comprimento; d += passo) ds.add(+d.toFixed(6));
    for (const c of ras.concord) { ds.add(c.d0); ds.add(c.d1); ds.add(c.d); }
    for (const v of ras.V) ds.add(v.d);
    return [...ds].filter((d) => d >= 0 && d <= comprimento).sort((a, b) => a - b)
      .map((d) => { const z = ras.cota(d); return isFinite(z) ? [d, z] : null; });
  }

  /* ------------------------------------------------------------------ sobreelevação */
  // cfg: { ativa, n (inclinação normal, %, positiva), curvas: { [pi]: { e (%), Lt (m) } } }
  // Na curva circular (SC→CS) a inclinação é e; as transições fazem-se na clotoide (TS→SC) ou, sem clotoide,
  // 2/3 antes e 1/3 depois do TC. Rotação em torno do eixo em duas fases: primeiro o lado exterior passa de −n a +n
  // (o interior fica em −n), depois os dois rodam juntos até ±e. Devolve d -> { direita, esquerda } em %
  // (inclinação para fora do eixo: negativa desce), ou null se a sobreelevação estiver desligada.
  function sobreelevacao(geo, cfg) {
    if (!cfg?.ativa || !geo?.curvas?.length) return null;
    const n = Math.abs(+cfg.n || 2.5);
    const janelas = geo.curvas.map((c) => {
      const p = cfg.curvas?.[c.pi] || {}, e = Math.abs(+p.e || 0);
      const Lt = +p.Lt > 0 ? +p.Lt : c.Ls > 0 ? c.Ls : 30;
      const sc = c.d0 + c.Ls, cs = c.d1 - c.Ls;
      const ini = c.Ls > 0 ? [sc - Lt, sc] : [c.d0 - (2 / 3) * Lt, c.d0 + Lt / 3];
      const fim = c.Ls > 0 ? [cs, cs + Lt] : [c.d1 - Lt / 3, c.d1 + (2 / 3) * Lt];
      return { e, lado: c.lado, ini, fim };
    }).filter((j) => j.e > 0);
    return (d) => {
      let melhor = null, tm = 0;
      for (const j of janelas) {
        const tIn = (d - j.ini[0]) / (j.ini[1] - j.ini[0] || 1e-9), tOut = (j.fim[1] - d) / (j.fim[1] - j.fim[0] || 1e-9);
        const t = Math.max(0, Math.min(1, tIn, tOut));
        if (t > tm) { tm = t; melhor = j; }
      }
      if (!melhor) return { direita: -n, esquerda: -n };
      const ext = -n + (melhor.e + n) * tm, int = ext < n ? -n : -ext;   // exterior sobe; interior acompanha depois de +n
      return melhor.lado === "direita" ? { direita: int, esquerda: ext } : { direita: ext, esquerda: int };
    };
  }
  // Sugestão de sobreelevação (a confirmar com a norma de traçado): distribuição proporcional ao raio,
  // e = emax·Rmin/R limitada a [n, emax], com Rmin = V²/(127·(emax + f)) o raio mínimo para a velocidade V.
  const ATRITO = [[40, 0.17], [50, 0.16], [60, 0.15], [70, 0.14], [80, 0.14], [90, 0.13], [100, 0.12], [120, 0.09]];
  function sugerirE(R, V, n = 2.5, emax = 7) {
    const f = (ATRITO.find(([v]) => v >= V) || ATRITO[ATRITO.length - 1])[1];
    const Rmin = (V * V) / (127 * (emax / 100 + f));
    const e = Math.round(Math.min(emax, Math.max(n, (emax * Rmin) / R)) * 10) / 10;
    return { e, Rmin, abaixoDoMinimo: R < Rmin };
  }

  /* ------------------------------------------------------------------ edição em planta: projetar e remapear PK */
  // ponto do eixo mais próximo de (x, y): { d, dist, xy }. Amostra os elementos e afina no troço vencedor (busca dourada).
  function projetarNaDiretriz(geo, x, y) {
    if (!geo?.els?.length) return null;
    let melhor = null;
    for (const e of geo.els) {
      const n = e.tipo === "reta" ? 1 : Math.max(4, Math.ceil(e.L / 1));
      let a = avaliarElemento(e, 0).xy;
      for (let k = 1; k <= n; k++) {
        const b = avaliarElemento(e, (e.L * k) / n).xy, vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy || 1e-18;
        const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / L2));
        const dist = Math.hypot(a[0] + t * vx - x, a[1] + t * vy - y);
        if (!melhor || dist < melhor.dist) melhor = { e, l: (e.L * (k - 1 + t)) / n, h: e.L / n, dist };
        a = b;
      }
    }
    const { e } = melhor; let l = melhor.l;
    if (e.tipo !== "reta") {   // afinar dentro de ±1 passo
      const f = (s) => { const p = avaliarElemento(e, s).xy; return Math.hypot(p[0] - x, p[1] - y); };
      let lo = Math.max(0, l - melhor.h), hi = Math.min(e.L, l + melhor.h);
      const g = (Math.sqrt(5) - 1) / 2;
      let c = hi - g * (hi - lo), d = lo + g * (hi - lo), fc = f(c), fd = f(d);
      for (let it = 0; it < 60 && hi - lo > 1e-7; it++) {
        if (fc < fd) { hi = d; d = c; fd = fc; c = hi - g * (hi - lo); fc = f(c); }
        else { lo = c; c = d; fc = fd; d = lo + g * (hi - lo); fd = f(d); }
      }
      l = (lo + hi) / 2;
    }
    const xy = avaliarElemento(e, l).xy;
    return { d: e.d0 + l, dist: Math.hypot(xy[0] - x, xy[1] - y), xy };
  }
  // Leva distâncias (d) do eixo antigo para o novo depois de uma edição em planta.
  // Onde o eixo não mudou, o ponto fica exatamente no mesmo sítio do terreno; dentro da zona alterada, o ponto
  // conserva a posição relativa entre as pontas da zona. Devolve { ds: [{ d, naZona }], zona: [d0, d1] (novo) | null }.
  function remapearPK(geoA, geoB, ds, tol = 0.005) {
    const LA = geoA.comprimento, LB = geoB.comprimento;
    const amostras = new Set([0, LA]);
    for (let d = 0; d < LA; d += 5) amostras.add(+d.toFixed(6));
    for (const n of geoA.notaveis || []) amostras.add(n.d);
    const ancoras = [...amostras].sort((p, q) => p - q).map((d) => {
      const xy = avaliarDiretriz(geoA.els, d).xy, pr = projetarNaDiretriz(geoB, xy[0], xy[1]);
      return { d, novo: pr.d, exato: pr.dist < tol };
    });
    // as pontas só contam como fixas se não mudaram; senão, o início fica no início e o fim no fim
    if (!ancoras[0].exato) { ancoras[0].exato = true; ancoras[0].novo = 0; }
    const ult = ancoras[ancoras.length - 1]; if (!ult.exato) { ult.exato = true; ult.novo = LB; }
    const fixas = ancoras.filter((a) => a.exato);
    // a ordem tem de se manter (uma âncora "exata" fora de ordem é coincidência geométrica, não é fixa)
    const ordenadas = []; for (const a of fixas) if (!ordenadas.length || a.novo > ordenadas[ordenadas.length - 1].novo - 1e-6) ordenadas.push(a);
    const mudadas = ancoras.filter((a) => !a.exato);
    let zona = null;
    if (mudadas.length) {
      const i0 = ordenadas.filter((a) => a.d < mudadas[0].d).pop(), i1 = ordenadas.find((a) => a.d > mudadas[mudadas.length - 1].d);
      zona = [i0 ? i0.novo : 0, i1 ? i1.novo : LB];
    }
    const out = ds.map((d) => {
      if (!isFinite(d)) return { d, naZona: false };
      const xy = avaliarDiretriz(geoA.els, Math.max(0, Math.min(LA, d))).xy, pr = projetarNaDiretriz(geoB, xy[0], xy[1]);
      let a = null, b = null;
      for (const q of ordenadas) { if (q.d <= d) a = q; if (q.d >= d) { b = q; break; } }
      if (pr.dist < tol && (!a || pr.d >= a.novo - 1e-6) && (!b || pr.d <= b.novo + 1e-6)) return { d: pr.d, naZona: false };
      if (!a) a = { d: 0, novo: 0 }; if (!b) b = { d: LA, novo: LB };
      const f = b.d - a.d > 1e-9 ? (d - a.d) / (b.d - a.d) : 0;
      return { d: a.novo + f * (b.novo - a.novo), naZona: true };
    });
    return { ds: out, zona };
  }

  const API = { clotoide, diretriz, avaliarDiretriz, avaliarElemento, densificar, rasante, serieRasante, sobreelevacao, sugerirE,
                projetarNaDiretriz, remapearPK };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else raiz.ESTRADA_GEO = API;
})(typeof window !== "undefined" ? window : globalThis);
