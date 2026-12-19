// servidao_geo.js — Geometria do caminho de servidão (SIGEF), testável com node.
// Eixo (polilinha) com uma largura para cada lado → polígono da faixa: os dois lados afastados do eixo com cantos em
// esquadria (limitados a 4× a largura) e as pontas cortadas na divisa da parcela quando o eixo chega perto dela (o eixo
// é prolongado até encontrar a divisa); sem divisa por perto, a ponta é perpendicular ao eixo.
// Os vértices numeram-se à volta, no sentido horário, a começar numa ponta (o primeiro lado é a "boca" da servidão):
// E1, E2, … (prefixo à escolha). Não usam os códigos do INCRA.
// SERVIDAO_GEO.faixa(eixo [[e,n]], meiaEsq, meiaDir, divisa [[e,n]] | null) → { anel: [[e,n]], erro? }
(function (raiz) {
  "use strict";
  // mensagens no idioma da interface (no node, sem tradução)
  const IDIOMA = raiz.IDIOMA || { t: (f) => f };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const soma = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const mul = (a, k) => [a[0] * k, a[1] * k];
  const comp = (a) => Math.hypot(a[0], a[1]);
  const unit = (a) => { const l = comp(a) || 1; return [a[0] / l, a[1] / l]; };
  const esq = (d) => [-d[1], d[0]];                     // normal à esquerda de quem anda na direção d

  // cruzamento das retas p + t·r e q + u·s (null se paralelas)
  function cruzaRetas(p, r, q, s) {
    const den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-12) return null;
    const t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / den;
    return soma(p, mul(r, t));
  }
  // cruzamento dos segmentos a-b e c-d: { t (em a-b), p } ou null
  function cruzaSeg(a, b, c, d) {
    const r = sub(b, a), s = sub(d, c), den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-12) return null;
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
    const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
    return { t, p: soma(a, mul(r, t)) };
  }

  // polilinha afastada de d (positivo = à esquerda), cantos em esquadria
  function afastar(eixo, d, limite) {
    const n = eixo.length, out = [];
    const dirs = []; for (let i = 0; i < n - 1; i++) dirs.push(unit(sub(eixo[i + 1], eixo[i])));
    out.push(soma(eixo[0], mul(esq(dirs[0]), d)));
    for (let i = 1; i < n - 1; i++) {
      const a = soma(eixo[i], mul(esq(dirs[i - 1]), d)), b = soma(eixo[i], mul(esq(dirs[i]), d));
      let x = cruzaRetas(a, dirs[i - 1], b, dirs[i]);
      if (!x || comp(sub(x, eixo[i])) > limite) {    // em linha reta (um ponto só) ou canto muito agudo: chanfro
        out.push(a); if (comp(sub(a, b)) > 1e-9) out.push(b); continue;
      }
      out.push(x);
    }
    out.push(soma(eixo[n - 1], mul(esq(dirs[n - 2]), d)));
    return out.filter((q, k) => k === 0 || comp(sub(q, out[k - 1])) > 1e-9);
  }

  // corta o lado (polilinha prolongada nas duas pontas) na divisa, numa ponta: só olha para o prolongamento e para o
  // primeiro troço verdadeiro dessa ponta, e escolhe o cruzamento mais perto do ponto clicado
  function cortarPonta(lado, divisa, noInicio) {
    const n = lado.length, m = divisa.length;
    const segs = noInicio ? [0, 1] : [n - 2, n - 3];
    const ref = noInicio ? lado[1] : lado[n - 2];
    let melhor = null;
    for (const j of segs) {
      if (j < 0 || j > n - 2) continue;
      for (let k = 0; k < m; k++) {
        const c = cruzaSeg(lado[j], lado[j + 1], divisa[k], divisa[(k + 1) % m]);
        if (c) { const d = comp(sub(c.p, ref)); if (!melhor || d < melhor.d) melhor = { j, p: c.p, d }; }
      }
    }
    if (!melhor) return null;
    return noInicio ? [melhor.p, ...lado.slice(melhor.j + 1)] : [...lado.slice(0, melhor.j + 1), melhor.p];
  }
  // tira os vértices alinhados com os vizinhos (ficam quando a divisa corta no prolongamento)
  function semAlinhados(a) {
    let r = a.slice(), mudou = true;
    while (mudou && r.length > 3) {
      mudou = false;
      for (let i = 0; i < r.length; i++) {
        const p = r[(i - 1 + r.length) % r.length], q = r[i], t = r[(i + 1) % r.length];
        const u = sub(q, p), v = sub(t, q), cr = u[0] * v[1] - u[1] * v[0];
        if (Math.abs(cr) <= 1e-6 * comp(u) * comp(v) && u[0] * v[0] + u[1] * v[1] > 0) { r.splice(i, 1); mudou = true; break; }
      }
    }
    return r;
  }

  const areaAss = (a) => { let s = 0; for (let i = 0; i < a.length; i++) { const p = a[i], q = a[(i + 1) % a.length]; s += p[0] * q[1] - q[0] * p[1]; } return s / 2; };

  function faixa(eixoIn, meiaEsq, meiaDir, divisa) {
    const eixo = eixoIn.filter((p, i) => i === 0 || comp(sub(p, eixoIn[i - 1])) > 1e-6);
    if (eixo.length < 2) return { anel: [], erro: IDIOMA.t("O eixo precisa de pelo menos 2 pontos.") };
    if (!(meiaEsq > 0) || !(meiaDir > 0)) return { anel: [], erro: IDIOMA.t("A largura de cada lado tem de ser maior que zero.") };
    const largura = Math.max(meiaEsq, meiaDir);
    // prolonga as pontas do eixo para poder encontrar a divisa um pouco para lá do último clique
    const ext = Math.max(5 * largura, 10);
    const d0 = unit(sub(eixo[0], eixo[1])), d1 = unit(sub(eixo[eixo.length - 1], eixo[eixo.length - 2]));
    const longo = [soma(eixo[0], mul(d0, ext)), ...eixo, soma(eixo[eixo.length - 1], mul(d1, ext))];
    const curto = eixo;
    const ladoE = (e) => afastar(e, meiaEsq, 4 * largura), ladoD = (e) => afastar(e, -meiaDir, 4 * largura);
    let E = ladoE(longo), D = ladoD(longo);
    const ok = (lado) => lado && lado.length >= 2;
    let cortes = 0;
    if (divisa && divisa.length >= 3) {
      // cada ponta: corta se os dois lados encontram a divisa perto (dentro do prolongamento), senão fica perpendicular
      for (const noInicio of [true, false]) {
        const ce = cortarPonta(E, divisa, noInicio), cd = cortarPonta(D, divisa, noInicio);
        if (ok(ce) && ok(cd)) { E = ce; D = cd; cortes++; }
        else {
          const ee = ladoE(curto), dd = ladoD(curto);
          if (noInicio) { E = [ee[0], ...E.slice(2)]; D = [dd[0], ...D.slice(2)]; }
          else { E = [...E.slice(0, -2), ee[ee.length - 1]]; D = [...D.slice(0, -2), dd[dd.length - 1]]; }
        }
      }
    } else { E = ladoE(curto); D = ladoD(curto); }
    // anel: boca do início (D0 → E0), lado esquerdo até ao fim, boca do fim, lado direito de volta
    let anel = [D[0], ...E, ...D.slice(1).reverse()];
    anel = anel.filter((p, i) => comp(sub(p, anel[(i + 1) % anel.length])) > 1e-4);
    if (areaAss(anel) > 0) {                                 // sentido horário, a começar na boca do início
      anel = [E[0], ...D, ...E.slice(1).reverse()].filter((p, i, a) => comp(sub(p, a[(i + 1) % a.length])) > 1e-4);
    }
    // sem alinhados, mas a começar na mesma boca (o primeiro vértice fica onde estava)
    const p0 = anel[0];
    anel = semAlinhados(anel);
    const k0 = anel.findIndex((p) => p === p0);
    if (k0 > 0) anel = [...anel.slice(k0), ...anel.slice(0, k0)];
    return { anel, cortes };
  }

  function area(anel) { return Math.abs(areaAss(anel)); }

  const API = { faixa, area, afastar };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else raiz.SERVIDAO_GEO = API;
})(typeof window !== "undefined" ? window : globalThis);
