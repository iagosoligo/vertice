// troco_livre_geo.js — Troço livre: uma rua existente (polilinha do CAD) passa a fazer parte da diretriz.
// Sem dependências (testável em node). A polilinha só tem vértices: os arcos importados de DXF vêm aproximados por segmentos
// curtos e as polilinhas desenhadas à mão têm cantos. Aqui reconhecem-se retas e arcos (dentro de uma tolerância) e
// constrói-se o polígono de tangentes da rua: V[0] (início), V[1..m-1] (PIs com o raio do arco, ou 0 num canto sem arco),
// V[m] (fim). Cada arco fica entre a tangente de antes e a de depois; dois arcos seguidos (curvas compostas ou de inflexão)
// partilham a tangente no ponto onde se tocam.
(function (raiz) {
  "use strict";
  // mensagens no idioma da interface (no node, sem tradução)
  const IDIOMA = (typeof window !== "undefined" && window.IDIOMA) ||
    { locale: "pt-PT", t: (f, v) => (v ? f.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : f) };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  const crs = (a, b) => a[0] * b[1] - a[1] * b[0];
  const nrm = (a) => Math.hypot(a[0], a[1]);
  const unit = (a) => { const l = nrm(a); return l > 1e-12 ? [a[0] / l, a[1] / l] : [1, 0]; };

  // limpeza: tira pontos repetidos e rarefaz os muito juntos (≥ passo), guardando os cantos (viragem > 3°)
  function preparar(pts, passo = 0.2) {
    const p = []; for (const q of pts) { const v = [+q[0], +q[1]]; if (!p.length || nrm(sub(v, p[p.length - 1])) > 1e-3) p.push(v); }
    if (p.length < 3) return p;
    const canto = (i) => { const a = unit(sub(p[i], p[i - 1])), b = unit(sub(p[i + 1], p[i])); return Math.abs(Math.atan2(crs(a, b), dot(a, b))) > (3 * Math.PI) / 180; };
    const out = [p[0]];
    for (let i = 1; i < p.length - 1; i++) if (canto(i) || nrm(sub(p[i], out[out.length - 1])) >= passo) out.push(p[i]);
    const ult = p[p.length - 1];
    if (nrm(sub(ult, out[out.length - 1])) < passo / 2 && out.length > 1) out[out.length - 1] = ult; else out.push(ult);
    return out;
  }
  // reta: todos os pontos de i a j a menos de tol da corda
  function cabeReta(p, i, j, tol) {
    const u = unit(sub(p[j], p[i]));
    for (let k = i + 1; k < j; k++) if (Math.abs(crs(u, sub(p[k], p[i]))) > tol) return false;
    return true;
  }
  // círculo pelos pontos i..j (ajuste algébrico de Kåsa, com coordenadas centradas)
  function circulo(p, i, j) {
    let mx = 0, my = 0; const n = j - i + 1;
    for (let k = i; k <= j; k++) { mx += p[k][0]; my += p[k][1]; } mx /= n; my /= n;
    let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
    for (let k = i; k <= j; k++) {
      const u = p[k][0] - mx, v = p[k][1] - my;
      suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
    }
    const det = suu * svv - suv * suv; if (Math.abs(det) < 1e-12) return null;
    const b1 = 0.5 * (suuu + suvv), b2 = 0.5 * (svvv + svuu);
    const uc = (b1 * svv - b2 * suv) / det, vc = (suu * b2 - suv * b1) / det;
    const c = [uc + mx, vc + my], R = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n);
    return { c, R };
  }
  function cabeArco(p, i, j, tol, Rmax) {
    if (j - i < 3) return null;
    const ci = circulo(p, i, j); if (!ci || !(ci.R > 1) || ci.R > Rmax) return null;
    for (let k = i; k <= j; k++) if (Math.abs(nrm(sub(p[k], ci.c)) - ci.R) > tol) return null;
    // o arco tem de ir sempre no mesmo sentido à volta do centro (sem dar a volta nem recuar)
    let ang = 0, s0 = 0;
    for (let k = i + 1; k <= j; k++) {
      const a = sub(p[k - 1], ci.c), b = sub(p[k], ci.c), da = Math.atan2(crs(a, b), dot(a, b));
      const s = Math.sign(da); if (s && s0 && s !== s0) return null; if (s) s0 = s; ang += da;
    }
    if (Math.abs(ang) > 1.9 * Math.PI) return null;
    return { ...ci, s: s0, ang };
  }
  // reta pelos pontos i..j (mínimos quadrados totais), orientada no sentido do percurso
  function retaTLS(p, i, j) {
    let mx = 0, my = 0; const n = j - i + 1;
    for (let k = i; k <= j; k++) { mx += p[k][0]; my += p[k][1]; } mx /= n; my /= n;
    let sxx = 0, syy = 0, sxy = 0;
    for (let k = i; k <= j; k++) { const x = p[k][0] - mx, y = p[k][1] - my; sxx += x * x; syy += y * y; sxy += x * y; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy); let d = [Math.cos(th), Math.sin(th)];
    if (dot(d, sub(p[j], p[i])) < 0) d = [-d[0], -d[1]];
    return { o: [mx, my], d };
  }
  // tangente ao círculo no ponto q, no sentido do percurso (s: +1 anti-horário)
  const tangenteCirculo = (ci, q) => { const r = unit(sub(q, ci.c)); return ci.s > 0 ? [-r[1], r[0]] : [r[1], -r[0]]; };
  const projetar = (L, q) => { const t = dot(sub(q, L.o), L.d); return [L.o[0] + t * L.d[0], L.o[1] + t * L.d[1]]; };
  function intersecao(A, B) {
    const den = crs(A.d, B.d); if (Math.abs(den) < 1e-9) return null;
    const t = crs(sub(B.o, A.o), B.d) / den; return [A.o[0] + t * A.d[0], A.o[1] + t * A.d[1]];
  }

  // reta tangente a dois círculos orientados (s: +1 anti-horário; R = 0 para um ponto), no sentido de c1 para c2.
  // Com n a normal à esquerda da reta: n·c - n·o = s·R para cada um.
  function tangenteComum(c1, s1, R1, c2, s2, R2) {
    const D = sub(c2, c1), L = nrm(D); if (L < 1e-9) return null;
    const k = s2 * R2 - s1 * R1; if (Math.abs(k) > L * (1 + 1e-9)) return null;
    const e = [D[0] / L, D[1] / L], ep = [-e[1], e[0]], cf = Math.max(-1, Math.min(1, k / L)), sf = Math.sqrt(1 - cf * cf);
    for (const sg of [1, -1]) {
      const n = [cf * e[0] + sg * sf * ep[0], cf * e[1] + sg * sf * ep[1]], d = [n[1], -n[0]];
      if (dot(d, D) >= 0 || sf < 1e-9) { const c0 = dot(n, c1) - s1 * R1; return { o: [n[0] * c0, n[1] * c0], d }; }
    }
    return null;
  }
  // as retas curtas tiram a direção dos arcos vizinhos (com poucos pontos, a direção ajustada fica mal determinada)
  const CURTA = 20;

  // primitivas por avanço guloso: em cada ponto, a reta ou o arco que vai mais longe (empate: reta)
  function primitivas(p, tol, Rmax) {
    const out = []; let i = 0;
    while (i < p.length - 1) {
      let jL = i + 1; while (jL + 1 < p.length && cabeReta(p, i, jL + 1, tol)) jL++;
      let jC = -1, arco = null;
      for (let j = i + 3; j < p.length; j++) { const a = cabeArco(p, i, j, tol, Rmax); if (a) { jC = j; arco = a; } else if (j > i + 6 && jC < 0) break; else if (jC >= 0 && j > jC + 3) break; }
      if (arco && jC > jL + 1) { out.push({ tipo: "arco", i, j: jC, ...arco }); i = jC; }
      else { out.push({ tipo: "reta", i, j: jL }); i = jL; }
    }
    // retas seguidas quase alinhadas juntam-se
    const m = [];
    for (const q of out) {
      const u = m[m.length - 1];
      if (u && u.tipo === "reta" && q.tipo === "reta" && cabeReta(p, u.i, q.j, tol)) u.j = q.j; else m.push({ ...q });
    }
    return m;
  }

  // polilinha -> { V: [{x, y, R}], prims, cantos, arcos, erro? }
  function poligonoDaRua(pts, opc = {}) {
    const tol = opc.tol > 0 ? +opc.tol : 0.02, Rmax = opc.Rmax > 0 ? +opc.Rmax : 5000;
    const p = preparar(pts, opc.passo || 0.2);
    if (p.length < 2) return { erro: IDIOMA.t("A polilinha precisa de pelo menos dois vértices diferentes.") };
    const prims = primitivas(p, tol, Rmax);
    // tangentes e o que fica entre cada duas (raio do arco ou 0 = canto)
    const T = [], R = [], arcos = [];
    const tAnt = () => T[T.length - 1];
    prims.forEach((q, k) => {
      const ant = prims[k - 1];
      if (q.tipo === "reta") {
        const seg = nrm(sub(p[q.j], p[q.i])), prox = prims[k + 1];
        let L = q.j - q.i >= 2 ? retaTLS(p, q.i, q.j) : { o: p[q.i], d: unit(sub(p[q.j], p[q.i])) };
        if (seg < CURTA) {
          const a1 = ant?.tipo === "arco" ? ant : null, a2 = prox?.tipo === "arco" ? prox : null;
          const t = a1 && a2 ? tangenteComum(a1.c, a1.s, a1.R, a2.c, a2.s, a2.R)
                  : a1 && !prox ? tangenteComum(a1.c, a1.s, a1.R, p[q.j], 0, 0)       // reta curta no fim, depois de um arco
                  : a2 && !ant ? tangenteComum(p[q.i], 0, 0, a2.c, a2.s, a2.R) : null;  // reta curta no início, antes de um arco
          if (t && dot(t.d, L.d) > 0.999) L = t;
        }
        if (T.length) { if (ant.tipo === "reta") R.push(0); }   // canto entre duas retas (um arco antes já deixou o seu raio)
        T.push(L);
      } else {
        if (!T.length) T.push({ o: p[q.i], d: tangenteCirculo(q, p[q.i]) });              // a rua começa em curva
        else if (ant.tipo === "arco") {                                                     // dois arcos seguidos: tangente comum
          const a = tangenteCirculo(ant, p[q.i]), b = tangenteCirculo(q, p[q.i]), media = { o: p[q.i], d: unit([a[0] + b[0], a[1] + b[1]]) };
          const t = tangenteComum(ant.c, ant.s, ant.R, q.c, q.s, q.R);
          T.push(t && dot(t.d, media.d) > 0.999 && nrm(sub(projetar(t, p[q.i]), p[q.i])) < 5 * tol ? t : media);
        }
        R.push(q.R); arcos.push(q.R);
        if (k === prims.length - 1) T.push({ o: p[q.j], d: tangenteCirculo(q, p[q.j]) });  // a rua acaba em curva
      }
    });
    // vértices: início, interseções das tangentes, fim (curvas com ângulo desprezável saem)
    const V = [{ x: 0, y: 0, R: 0 }];
    let cantos = 0;
    for (let k = 0; k + 1 < T.length; k++) {
      const ang = Math.abs(Math.atan2(crs(T[k].d, T[k + 1].d), dot(T[k].d, T[k + 1].d)));
      if (ang < (0.02 * Math.PI) / 180) continue;
      const X = intersecao(T[k], T[k + 1]); if (!X) continue;
      V.push({ x: X[0], y: X[1], R: R[k] || 0 }); if (!R[k]) cantos++;
    }
    const s0 = projetar(T[0], p[0]), s1 = projetar(T[T.length - 1], p[p.length - 1]);
    V[0] = { x: s0[0], y: s0[1], R: 0 }; V.push({ x: s1[0], y: s1[1], R: 0 });
    // raio nos cantos (opcional): o maior que cabe, até rCantos
    if (opc.rCantos > 0) for (let k = 1; k + 1 < V.length; k++) {
      if (V[k].R) continue;
      const a = sub([V[k].x, V[k].y], [V[k - 1].x, V[k - 1].y]), b = sub([V[k + 1].x, V[k + 1].y], [V[k].x, V[k].y]);
      const D = Math.abs(Math.atan2(crs(a, b), dot(a, b))), t = Math.tan(D / 2); if (t < 1e-6) continue;
      const livre = 0.45 * Math.min(nrm(a), nrm(b));
      V[k].R = Math.round(Math.min(+opc.rCantos, livre / t) * 100) / 100; if (V[k].R > 0) cantos--;
    }
    return { V, prims, arcos, cantos, pts: p };
  }

  // linha de ligação de uma ponta: J = o + u·s (início: para trás da primeira tangente; fim: para a frente da última)
  function linhaDaPonta(V, ponta) {
    if (ponta === "ini") { const o = [V[0].x, V[0].y]; return { o, u: unit(sub(o, [V[1].x, V[1].y])), max: nrm(sub([V[1].x, V[1].y], o)) }; }
    const n = V.length - 1, o = [V[n].x, V[n].y]; return { o, u: unit(sub(o, [V[n - 1].x, V[n - 1].y])), max: nrm(sub(o, [V[n - 1].x, V[n - 1].y])) };
  }
  // assinatura barata de uma polilinha (para saber se mudou)
  function assinatura(pts, inv) {
    let h = 2166136261 >>> 0;
    const mix = (v) => { h ^= v; h = Math.imul(h, 16777619) >>> 0; };
    for (const q of pts) { mix(Math.round(q[0] * 1000) | 0); mix(Math.round(q[1] * 1000) | 0); }
    mix(inv ? 1 : 0); mix(pts.length);
    return h.toString(36);
  }

  const API = { preparar, poligonoDaRua, linhaDaPonta, assinatura, circulo };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else raiz.TROCO_LIVRE_GEO = API;
})(typeof window !== "undefined" ? window : globalThis);
