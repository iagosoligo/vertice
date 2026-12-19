// drenagem_geo.js — Cálculo dos sistemas de drenagem (coletores com caixas, sarjetas). Sem dependências: usado pelo
// separador Obra → Drenagem (topo_drenagem.js) e testável à parte (node).
//
// sistema: { caixas: [{ nome, x, y, tampa?, prof?, soleira? }], trocos: [{ i?, dn? }], calculo: "jusante"|"montante",
//            entrega?: { sistema, caixa }, queda? }
//   - tampa: cota da tampa (vazio = a do projeto no sítio, ctx.cota); prof: profundidade (vazio = opc.prof);
//   - soleira: fixada à mão (vazio = calculada);
//   - trocos[k]: de caixas[k] para caixas[k+1] (o último, havendo entrega, vai da última caixa até à caixa recetora);
//     i: inclinação imposta em % (negativa = a descer no sentido do escoamento); vazio = calculada pelas cotas.
//   - calculo "jusante": da cabeceira para jusante; "montante": da entrega (ou da última caixa) para montante.
(function (raiz) {
  "use strict";
  // mensagens no idioma da interface (no node, sem tradução)
  const IDIOMA = (typeof window !== "undefined" && window.IDIOMA) ||
    { locale: "pt-PT", t: (f, v) => (v ? f.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : f) };
  const vazio = (v) => v === undefined || v === null || v === "" || !isFinite(+v);
  const OPC = { prof: 1.5, profSarjeta: 0.7, profValeta: 0.3, passoValeta: 10, iMin: 0.5, iMax: 15, recMin: 1.0, codigosCaixa: "CX, CAIXA, PV" };

  // ctx: { cota(x, y) -> z ou NaN, opc, recetora?: { x, y, soleira } (a caixa onde o sistema entrega) }
  function calcular(sist, ctx) {
    const opc = { ...OPC, ...(ctx.opc || {}) }, C = sist.caixas || [], n = C.length, T = sist.trocos || [];
    const res = { caixas: [], trocos: [], verif: [], comprimento: 0 };
    if (!n) return res;
    const rec = sist.entrega && ctx.recetora ? ctx.recetora : null;
    const nos = C.map((c) => ({ x: +c.x, y: +c.y }));
    if (rec) nos.push({ x: rec.x, y: rec.y });
    const L = []; for (let k = 0; k + 1 < nos.length; k++) L.push(Math.hypot(nos[k + 1].x - nos[k].x, nos[k + 1].y - nos[k].y));
    const tampa = C.map((c) => (vazio(c.tampa) ? ctx.cota(+c.x, +c.y) : +c.tampa));
    const prof = C.map((c) => (vazio(c.prof) ? opc.prof : +c.prof));
    const fixa = C.map((c) => !vazio(c.soleira));
    const iImp = L.map((_, k) => (vazio(T[k]?.i) ? null : +T[k].i));
    const s = new Array(n).fill(NaN);
    const padrao = (k) => (fixa[k] ? +C[k].soleira : tampa[k] - prof[k]);
    if (sist.calculo === "montante") {
      // da entrega (soleira da recetora + queda) ou da última caixa para montante
      let seg = rec ? rec.soleira + (+sist.queda || 0) : NaN;
      for (let k = n - 1; k >= 0; k--) {
        if (fixa[k]) s[k] = +C[k].soleira;
        else if (k < L.length && iImp[k] !== null && isFinite(seg)) s[k] = seg - (iImp[k] / 100) * L[k];
        else s[k] = padrao(k);
        seg = s[k];
      }
    } else {
      for (let k = 0; k < n; k++) {
        if (fixa[k] || k === 0) s[k] = padrao(k);
        else if (iImp[k - 1] !== null) s[k] = s[k - 1] + (iImp[k - 1] / 100) * L[k - 1];
        else s[k] = padrao(k);
      }
    }
    // chegada à recetora: pela inclinação imposta no último troço ou à cota da recetora + queda
    let chegada = NaN;
    if (rec) {
      const k = n - 1;
      chegada = iImp[k] !== null ? s[k] + (iImp[k] / 100) * L[k] : rec.soleira + (+sist.queda || 0);
    }
    for (let k = 0; k < n; k++) res.caixas.push({ tampa: tampa[k], prof: tampa[k] - s[k], soleira: s[k], tampaAuto: vazio(C[k].tampa),
                                                  profPadrao: vazio(C[k].prof) && !fixa[k], fixa: fixa[k] });
    for (let k = 0; k < L.length; k++) {
      const s0 = s[k], s1 = k + 1 < n ? s[k + 1] : chegada, i = L[k] > 1e-9 ? ((s1 - s0) / L[k]) * 100 : NaN;
      res.trocos.push({ L: L[k], i, s0, s1, imposta: iImp[k] !== null, paraRecetora: k === n - 1 && !!rec, dn: +T[k]?.dn || 0 });
      res.comprimento += L[k];
    }
    // ---- verificação
    const v = (nivel, onde, texto) => res.verif.push({ nivel, onde, texto });
    const fm = (x, c = 2) => Number(x).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
    const valeta = sist.tipo === "valeta";
    res.caixas.forEach((c, k) => {
      const nome = C[k].nome || `CX${k + 1}`;
      if (!isFinite(c.tampa)) v("erro", nome, valeta ? IDIOMA.t("sem cota do projeto (fora das superfícies): escreva-a à mão") : IDIOMA.t("sem cota da tampa (fora das superfícies): escreva-a à mão"));
      else if (c.prof < 0) v("erro", nome, valeta ? IDIOMA.t("fundo acima do projeto ({prof} m)", { prof: fm(c.prof) }) : IDIOMA.t("soleira acima da tampa ({prof} m)", { prof: fm(c.prof) }));
      else if (!valeta && c.prof < 0.5) v("aviso", nome, IDIOMA.t("caixa muito pouco funda ({prof} m)", { prof: fm(c.prof) }));
    });
    res.trocos.forEach((t, k) => {
      const onde = `${C[k].nome || `CX${k + 1}`} → ${t.paraRecetora ? "entrega" : C[k + 1].nome || `CX${k + 2}`}`;
      if (!isFinite(t.i)) return;
      if (t.i > 1e-6) v("erro", onde, IDIOMA.t("contrapendente (sobe {i} %)", { i: fm(t.i) }));
      else if (-t.i < opc.iMin - 1e-6) v("aviso", onde, IDIOMA.t("inclinação {i} % abaixo do mínimo ({iMin} %)", { i: fm(t.i), iMin: fm(opc.iMin, 1) }));
      else if (-t.i > opc.iMax + 1e-6) v("aviso", onde, IDIOMA.t("inclinação {i} % acima do máximo ({iMax} %)", { i: fm(t.i), iMax: fm(opc.iMax, 1) }));
      else v("ok", onde, IDIOMA.t("inclinação {i} %", { i: fm(t.i) }));
      // recobrimento sobre a geratriz superior do tubo, nas duas pontas (cota do terreno/projeto menos a geratriz)
      const dn = (t.dn || 0) / 1000;
      const z0 = res.caixas[k]?.tampa, z1 = k + 1 < n ? res.caixas[k + 1].tampa : NaN;
      const rec0 = z0 - (t.s0 + dn), rec1 = isFinite(z1) ? z1 - (t.s1 + dn) : NaN;
      const rmin = Math.min(rec0, isFinite(rec1) ? rec1 : Infinity);
      if (!valeta && isFinite(rmin) && rmin < opc.recMin - 1e-6) v("aviso", onde, IDIOMA.t("recobrimento {rmin} m abaixo do mínimo ({recMin} m)", { rmin: fm(rmin), recMin: fm(opc.recMin) }));
    });
    if (rec) {
      const q = chegada - rec.soleira;
      if (q < -1e-4) v("erro", "entrega", IDIOMA.t("chega {q} m abaixo da soleira da caixa recetora", { q: fm(-q) }));
      else v("ok", "entrega", IDIOMA.t("queda de {q} m na caixa recetora", { q: fm(q) }));
    }
    return res;
  }

  // sarjeta: { x, y, cota?, prof?, dn? } ligada a uma caixa (x, y, soleira)
  function sarjeta(sj, caixa, ctx) {
    const opc = { ...OPC, ...(ctx.opc || {}) };
    const cota = vazio(sj.cota) ? ctx.cota(+sj.x, +sj.y) : +sj.cota, prof = vazio(sj.prof) ? opc.profSarjeta : +sj.prof;
    const soleira = cota - prof, r = { cota, prof, soleira, cotaAuto: vazio(sj.cota), L: NaN, i: NaN, verif: null };
    if (caixa && isFinite(caixa.soleira)) {
      r.L = Math.hypot(caixa.x - sj.x, caixa.y - sj.y);
      r.i = r.L > 1e-9 ? ((caixa.soleira - soleira) / r.L) * 100 : NaN;
      const fm = (x) => Number(x).toLocaleString(IDIOMA.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      if (!isFinite(cota)) r.verif = ["erro", IDIOMA.t("sem cota da rua: escreva-a à mão")];
      else if (r.i > 1e-6) r.verif = ["erro", IDIOMA.t("a ligação sobe {i} % até à caixa (a caixa está acima da sarjeta)", { i: fm(r.i) })];
      else if (-r.i < opc.iMin - 1e-6) r.verif = ["aviso", IDIOMA.t("ligação a {i} %, abaixo do mínimo ({iMin} %)", { i: fm(r.i), iMin: fm(opc.iMin) })];
      else r.verif = ["ok", IDIOMA.t("ligação a {i} %", { i: fm(r.i) })];
    } else r.verif = ["aviso", IDIOMA.t("sem caixa ligada")];
    return r;
  }

  // pontos de implantação de uma valeta: os vértices e, entre eles, de "passo" em "passo" metros (distância acumulada),
  // com a cota do fundo interpolada em cada troço. Devolve [{ nome, x, y, z, d }].
  function pontosValeta(sist, res, passo, recetora) {
    const C = sist.caixas || [], nos = C.map((c) => [+c.x, +c.y]); if (recetora) nos.push([recetora.x, recetora.y]);
    const out = [], p = Math.max(0.5, +passo || 10); let d = 0, prox = p;
    res.trocos.forEach((t, k) => {
      const a = nos[k], b = nos[k + 1]; if (!b) return;
      if (k === 0) out.push({ nome: C[0].nome, x: a[0], y: a[1], z: t.s0, d: 0 });
      while (prox < d + t.L - 1e-6) {
        const f = (prox - d) / t.L;
        out.push({ nome: `${sist.nome} ${prox.toFixed(0)}`, x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, z: t.s0 + (t.s1 - t.s0) * f, d: prox });
        prox += p;
      }
      d += t.L;
      out.push({ nome: k + 1 < C.length ? C[k + 1].nome : "entrega", x: b[0], y: b[1], z: t.s1, d });
      if (Math.abs(prox - d) < 1e-6) prox += p;
    });
    return out;
  }

  const API = { calcular, sarjeta, pontosValeta, OPC };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else raiz.DRENAGEM_GEO = API;
})(typeof window !== "undefined" ? window : globalThis);
