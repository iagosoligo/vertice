// seccao_geo.js — Secção tipo de estradas: blocos paramétricos, taludes até ao terreno e áreas
// Sem dependências (testável com node). Usado por topo_seccao.js.
//
// Um BLOCO define-se para o lado direito (x para fora do eixo, y para cima), a partir do ponto
// onde se liga ao bloco anterior:
//   { id, nome, parametros: [{ nome, valor, unidade }],
//     passos: [{ tipo: "fixo"|"inclinacao"|"terreno", a, b, codigo }],
//     contornos: [{ nome, pontos: "x;y | x;y | ..." }],
//     camadas: [{ material, espessura }] }   camadas do pavimento por baixo da superfície do bloco (de cima para baixo);
//                                            não entram nos troços verticais nem nos taludes até ao terreno
//   fixo:       a = dx, b = dy
//   inclinacao: a = largura, b = inclinação em % (negativa desce para fora)
//   terreno:    a = talude de corte H:V, b = talude de aterro H:V (0 = vertical, como um muro);
//               vai até encontrar o terreno, a subir se o ponto está abaixo dele (corte), a descer se está acima (aterro)
// Os valores são expressões com os parâmetros (ex.: "profundidade*talude", "-altura", "0,3").
// Nos contornos pode usar-se também W (a largura que o bloco ganhou), H (o quanto desceu: positivo para baixo),
// SUBIDA e DESCIDA (o quanto subiu ou desceu, sempre >= 0): um muro de suporte fica certo em corte e em aterro.

(function (raiz) {
  "use strict";
  // mensagens no idioma da interface (no node, sem tradução)
  const IDIOMA = (typeof window !== "undefined" && window.IDIOMA) ||
    { locale: "pt-PT", t: (f, v) => (v ? f.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : f) };

  /* ------------------------------------------------------------------ expressões */
  function avaliarExpr(txt, vars) {
    const s = String(txt ?? "").trim();
    if (s === "") return 0;
    const toks = s.match(/\d+(?:[.,]\d+)?|[A-Za-z_À-ÿ][A-Za-z0-9_À-ÿ]*|[-+*/()^]/g) || [];
    if (toks.join("") !== s.replace(/\s+/g, "")) throw new Error(IDIOMA.t("Expressão inválida: “{s}”", { s }));
    let i = 0;
    const ver = () => toks[i], tirar = () => toks[i++];
    function expr() { let v = termo(); while (ver() === "+" || ver() === "-") v = tirar() === "+" ? v + termo() : v - termo(); return v; }
    function termo() { let v = fator(); while (ver() === "*" || ver() === "/") v = tirar() === "*" ? v * fator() : v / fator(); return v; }
    function fator() {
      if (ver() === "-") { tirar(); return -fator(); }
      if (ver() === "+") { tirar(); return fator(); }
      const b = base();
      if (ver() === "^") { tirar(); return Math.pow(b, fator()); }
      return b;
    }
    function base() {
      const t = tirar();
      if (t === undefined) throw new Error(IDIOMA.t("Expressão incompleta: “{s}”", { s }));
      if (t === "(") { const v = expr(); if (tirar() !== ")") throw new Error(IDIOMA.t("Falta um “)” em “{s}”", { s })); return v; }
      if (/^\d/.test(t)) return parseFloat(t.replace(",", "."));
      if (t in vars) return +vars[t];
      throw new Error(IDIOMA.t("Não conheço “{t}” em “{s}”", { t, s }));
    }
    const v = expr();
    if (i < toks.length) throw new Error(IDIOMA.t("Expressão inválida: “{s}”", { s }));
    if (!isFinite(v)) throw new Error(IDIOMA.t("A expressão “{s}” não dá um número.", { s }));
    return v;
  }

  /* ------------------------------------------------------------------ terreno numa transversal */
  // pts: [[o, z]] ordenados por o (o = distância ao eixo, negativa à esquerda)
  function cotaTerreno(pts, o) {
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k];
      if (o >= a[0] - 1e-9 && o <= b[0] + 1e-9) return b[0] === a[0] ? a[1] : a[1] + (o - a[0]) / (b[0] - a[0]) * (b[1] - a[1]);
    }
    return NaN;
  }
  // talude a partir de (o0, z0), para o lado sg (+1 direita, -1 esquerda), com inclinação dz por metro: onde corta o terreno
  function encontroTerreno(pts, o0, z0, sg, dz) {
    const lin = (o) => z0 + dz * Math.abs(o - o0);
    const seg = sg > 0 ? pts.filter((p) => p[0] >= o0 - 1e-9) : pts.filter((p) => p[0] <= o0 + 1e-9).reverse();
    let ant = [o0, cotaTerreno(pts, o0)];
    for (const p of seg) {
      if (!isFinite(ant[1])) { ant = p; continue; }
      const f0 = lin(ant[0]) - ant[1], f1 = lin(p[0]) - p[1];
      if (f0 === 0) return [ant[0], ant[1]];
      if (f0 * f1 <= 0 && Math.abs(p[0] - ant[0]) > 1e-12) {
        const t = f0 / (f0 - f1), o = ant[0] + t * (p[0] - ant[0]);
        return [o, lin(o)];
      }
      ant = p;
    }
    return null;
  }

  /* ------------------------------------------------------------------ um bloco */
  function aplicarBloco(bloco, valores, inicio, sg, terreno) {
    const vars = {};
    for (const p of bloco.parametros || []) vars[p.nome] = +p.valor;
    for (const [k, v] of Object.entries(valores || {})) if (isFinite(+v)) vars[k] = +v;
    const pontos = [], avisos = [];
    // camadas do pavimento deste bloco, com as espessuras já avaliadas (aceitam parâmetros)
    const camadas = (bloco.camadas || []).map((c) => ({ material: String(c.material || "Camada").trim() || "Camada", esp: avaliarExpr(c.espessura, vars) }))
      .filter((c) => c.esp > 1e-6);
    let x = 0, y = 0, iUlt = isFinite(inicio.i) ? inicio.i : 0;   // iUlt: inclinação (dz/dx, para fora) do último troço
    for (const passo of bloco.passos || []) {
      let dx = 0, dy = 0, codigo = passo.codigo || "", talude = null;
      if (passo.tipo === "fixo") { dx = avaliarExpr(passo.a, vars); dy = avaliarExpr(passo.b, vars); }
      else if (passo.tipo === "inclinacao") { dx = avaliarExpr(passo.a, vars); dy = dx * avaliarExpr(passo.b, vars) / 100; }
      else if (passo.tipo === "terreno") {
        const o = inicio.o + sg * x, z = inicio.z + y, zt = cotaTerreno(terreno, o);
        if (!isFinite(zt)) { avisos.push(IDIOMA.t("{nome}: não há terreno no ponto de partida do talude.", { nome: bloco.nome })); break; }
        const corte = z < zt, r = Math.abs(avaliarExpr(corte ? passo.a : passo.b, vars));
        talude = corte ? "corte" : "aterro";
        if (!codigo) codigo = corte ? "CRISTA" : "PE_TALUDE";
        if (r < 1e-9) { dx = 0; dy = zt - z; }                   // vertical (muro)
        else {
          // concordância entre o troço anterior (ex.: passeio) e o talude: parábola com "arredondamento" metros de
          // desenvolvimento horizontal (1 m se o bloco não tiver o parâmetro; 0 = sem concordância)
          const it = (corte ? 1 : -1) / r, Lc = Math.max(0, "arredondamento" in vars ? vars.arredondamento : 1);
          let oT = o, zT = z, apanhou = false;
          if (Lc > 1e-6) {
            const N = 6, zc = (xx) => z + iUlt * xx + ((it - iUlt) * xx * xx) / (2 * Lc);
            let xa = 0, za = z;
            for (let k = 1; k <= N; k++) {
              const xx = (Lc * k) / N, zz = zc(xx), ztk = cotaTerreno(terreno, o + sg * xx);
              if (!isFinite(ztk)) break;
              if (corte ? zz >= ztk : zz <= ztk) {   // o terreno é apanhado dentro da curva: acaba aí
                const zta = cotaTerreno(terreno, o + sg * xa), d0 = za - zta, d1 = zz - ztk, f = Math.abs(d0) / (Math.abs(d0) + Math.abs(d1) || 1);
                const xf = xa + (xx - xa) * f;
                x += xa; y += za - z; dx = xf - xa; dy = zc(xf) - za; apanhou = true; break;
              }
              pontos.push({ o: inicio.o + sg * (x + xx), z: inicio.z + y + (zz - z), codigo: "", talude: corte ? "corte" : "aterro", seg: null });
              xa = xx; za = zz;
            }
            if (!apanhou && xa > 0) { x += xa; y += za - z; oT = o + sg * xa; zT = za; }
          }
          const hit = apanhou ? null : encontroTerreno(terreno, oT, zT, sg, it);
          if (apanhou) { /* dx, dy já apontam para o encontro com o terreno */ }
          else if (!hit) {
            avisos.push(IDIOMA.t("{nome}: o talude não chega ao terreno dentro da largura da transversal (alargue-a).", { nome: bloco.nome }));
            const fim = sg > 0 ? terreno[terreno.length - 1][0] : terreno[0][0];
            dx = Math.abs(fim - oT); dy = (corte ? 1 : -1) * dx / r;
          } else { dx = Math.abs(hit[0] - oT); dy = hit[1] - zT; }
        }
      }
      if (passo.tipo === "terreno" && Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) continue;   // já está no terreno: sem ponto repetido
      x += dx; y += dy;
      if (Math.abs(dx) > 1e-6) iUlt = dy / dx;
      // seg: o troço que chega a este ponto (vindo do eixo) e as camadas que tem por baixo
      const seg = camadas.length && passo.tipo !== "terreno" && Math.abs(dx) > 1e-9 ? { camadas } : null;
      pontos.push({ o: inicio.o + sg * x, z: inicio.z + y, codigo, talude, seg });
    }
    vars.H = -y; vars.W = x; vars.SUBIDA = Math.max(0, y); vars.DESCIDA = Math.max(0, -y);
    const contornos = [];
    for (const c of bloco.contornos || []) {
      const pts = String(c.pontos || "").split(/[|\n]/).map((t) => t.trim()).filter(Boolean).map((t) => {
        const [a, b] = t.split(";");
        if (b === undefined) throw new Error(IDIOMA.t("{nome}: no contorno, cada ponto é “x;y” (ex.: espessura;-H).", { nome: bloco.nome }));
        return [inicio.o + sg * avaliarExpr(a, vars), inicio.z + avaliarExpr(b, vars)];
      });
      if (pts.length > 1) contornos.push({ nome: c.nome || bloco.nome, pts });
    }
    return { pontos, contornos, avisos, fim: pontos.length ? { o: pontos[pontos.length - 1].o, z: pontos[pontos.length - 1].z, i: iUlt } : inicio };
  }

  /* ------------------------------------------------------------------ valores de um componente num PK */
  // variacoes: [{ param, pk_ini, pk_fim, valor }] — o parâmetro passa linearmente do valor que tinha ao "valor"
  // entre pk_ini e pk_fim e fica nele; encadeiam-se por ordem de pk_ini (alargar e voltar a estreitar).
  function valoresEm(comp, bloco, pk) {
    const vals = {};
    for (const p of bloco.parametros || []) vals[p.nome] = +p.valor;
    for (const [k, v] of Object.entries(comp.valores || {})) if (isFinite(+v)) vals[k] = +v;
    const vars = [...(comp.variacoes || [])].filter((v) => v.param in vals && isFinite(+v.pk_ini) && isFinite(+v.pk_fim) && isFinite(+v.valor))
      .sort((a, b) => a.pk_ini - b.pk_ini);
    for (const v of vars) {
      const a = +v.pk_ini, b = Math.max(+v.pk_fim, a), alvo = +v.valor;
      if (pk >= b) vals[v.param] = alvo;
      else if (pk > a) { vals[v.param] += (alvo - vals[v.param]) * (pk - a) / (b - a); break; }
      else break;
    }
    return vals;
  }
  // quando: { tipo: "sempre"|"corte"|"aterro", min, max } avaliado no ponto onde o componente se liga
  function cumpreCondicao(quando, pos, terreno) {
    if (!quando || !quando.tipo || quando.tipo === "sempre") return true;
    const zt = cotaTerreno(terreno, pos.o);
    if (!isFinite(zt)) return false;
    const alt = zt - pos.z;                         // positivo: terreno acima (escavação)
    if (quando.tipo === "corte" ? alt <= 0 : alt >= 0) return false;
    const h = Math.abs(alt);
    if (quando.min !== null && quando.min !== undefined && quando.min !== "" && h < +quando.min) return false;
    if (quando.max !== null && quando.max !== undefined && quando.max !== "" && h > +quando.max) return false;
    return true;
  }

  /* ------------------------------------------------------------------ secção completa */
  // seccao: { simetrica, direita: [{ bloco, valores, quando, sobre, variacoes }], esquerda: [...] }; blocos: { id: bloco }
  // ctx: { pk (PK absoluto), sobre: { direita, esquerda } (inclinações da sobreelevação, %) ou null }
  function calcularSeccao(seccao, blocos, z0, terreno, ctx = {}) {
    const avisos = [], lados = {};
    for (const [nomeLado, sg] of [["direita", 1], ["esquerda", -1]]) {
      const comps = nomeLado === "esquerda" && seccao.simetrica ? seccao.direita : seccao[nomeLado] || [];
      let pos = { o: 0, z: z0 };
      const pontos = [], contornos = [];
      // ajustes de linhas (ctx.ajustes: [{ codigo, sg, dz }]): ao chegar ao ponto da linha, sobe/desce-o e leva atrás o que
      // está para fora (o talude é recalculado a partir daí); o pavimento entre o eixo e a linha inclina-se para acompanhar
      const ajs = (ctx.ajustes || []).filter((a) => a.sg === sg && Math.abs(a.dz) > 1e-9).map((a) => ({ ...a, feito: false }));
      for (const c of comps) {
        const b = blocos[c.bloco];
        if (!b) { avisos.push(IDIOMA.t("Bloco “{bloco}” não existe na biblioteca.", { bloco: c.bloco })); continue; }
        if (!cumpreCondicao(c.quando, pos, terreno)) continue;     // ex.: valeta só em escavação
        try {
          const vals = valoresEm(c, b, ctx.pk ?? 0);
          if (c.sobre && ctx.sobre && "inclinacao" in vals) vals.inclinacao = ctx.sobre[nomeLado];
          const r = aplicarBloco(b, vals, pos, sg, terreno);
          let fim = r.fim;
          for (const a of ajs) {
            if (a.feito) continue;
            const i = r.pontos.findIndex((q) => q.codigo === a.codigo); if (i < 0) continue;
            a.feito = true;
            const oL = Math.abs(r.pontos[i].o) || 1;
            for (const q of [...pontos, ...r.pontos.slice(0, i)]) q.z += a.dz * Math.min(1, Math.abs(q.o) / oL);
            for (let k = i; k < r.pontos.length; k++) r.pontos[k].z += a.dz;
            fim = { ...fim, z: fim.z + a.dz };
          }
          pontos.push(...r.pontos); contornos.push(...r.contornos); avisos.push(...r.avisos); pos = fim;
        } catch (e) { avisos.push(e.message); break; }
      }
      lados[nomeLado] = { pontos, contornos };
    }
    const cadeia = [...lados.esquerda.pontos.slice().reverse(), { o: 0, z: z0, codigo: "EIXO" }, ...lados.direita.pontos];
    return { cadeia, contornos: [...lados.esquerda.contornos, ...lados.direita.contornos], avisos: [...new Set(avisos)],
             areas: areas(cadeia, terreno) };
  }

  // Medições de uma secção:
  //   leito: a superfície acabada menos as camadas do pavimento (com degraus onde a estrutura muda)
  //   corte / aterro: entre o terreno e o leito (corte: terreno acima), por amostragem entre as pontas
  //   materiais: área de cada material (largura × espessura em cada troço); camadas: polígonos para desenhar
  function areas(cadeia, terreno) {
    if (cadeia.length < 2) return { corte: 0, aterro: 0, materiais: {}, leito: [], camadas: [] };
    const leito = [], materiais = {}, camadas = [];
    const junta = (p) => { const u = leito[leito.length - 1]; if (!u || Math.abs(u[0] - p[0]) > 1e-9 || Math.abs(u[1] - p[1]) > 1e-9) leito.push(p); };
    for (let k = 0; k + 1 < cadeia.length; k++) {
      const A = cadeia[k], B = cadeia[k + 1];
      const dono = (A.o + B.o) / 2 < 0 ? A : B;          // o ponto mais afastado do eixo traz o troço
      const cs = dono.seg?.camadas || [], w = Math.abs(B.o - A.o);
      let acc = 0;
      for (const c of cs) {
        materiais[c.material] = (materiais[c.material] || 0) + w * c.esp;
        if (w > 1e-9) camadas.push({ material: c.material, pts: [[A.o, A.z - acc], [B.o, B.z - acc], [B.o, B.z - acc - c.esp], [A.o, A.z - acc - c.esp], [A.o, A.z - acc]] });
        acc += c.esp;
      }
      junta([A.o, A.z - acc]); junta([B.o, B.z - acc]);
    }
    const o0 = Math.min(...leito.map((p) => p[0])), o1 = Math.max(...leito.map((p) => p[0])), n = 1500, h = (o1 - o0) / n;
    let corte = 0, aterro = 0, ant = null;
    for (let k = 0; k <= n; k++) {
      const o = o0 + k * h, zp = cotaTerreno(leito, o), zt = cotaTerreno(terreno, o);
      const d = isFinite(zp) && isFinite(zt) ? zt - zp : null;
      if (ant !== null && d !== null) { const m = (ant + d) / 2; if (m > 0) corte += m * h; else aterro -= m * h; }
      ant = d;
    }
    return { corte, aterro, materiais, leito, camadas };
  }

  // volumes pelo método das áreas médias: secs = [{ d, areas: { corte, aterro }, quebra? }] por ordem
  // quebra: entre a secção anterior e esta não há estrada (rotunda, ligação): não se soma nada nesse troço
  function volumes(secs) {
    let vc = 0, va = 0;
    const vm = {};
    return secs.map((s, k) => {
      if (k > 0 && !s.quebra) {
        const a = secs[k - 1], L = s.d - a.d;
        vc += (a.areas.corte + s.areas.corte) / 2 * L; va += (a.areas.aterro + s.areas.aterro) / 2 * L;
        const nomes = new Set([...Object.keys(a.areas.materiais || {}), ...Object.keys(s.areas.materiais || {})]);
        for (const m of nomes) vm[m] = (vm[m] || 0) + ((a.areas.materiais?.[m] || 0) + (s.areas.materiais?.[m] || 0)) / 2 * L;
      }
      return { d: s.d, corte: s.areas.corte, aterro: s.areas.aterro, vol_corte: vc, vol_aterro: va,
               materiais: { ...(s.areas.materiais || {}) }, vol_materiais: { ...vm } };
    });
  }

  // troço que vale num PK: seccoes = [{ desde (PK absoluto), seccao }] — vale o último com desde <= pk
  function seccaoEm(seccoes, pk) {
    let atual = null;
    for (const r of [...(seccoes || [])].sort((a, b) => a.desde - b.desde)) if (r.desde <= pk + 1e-6 || !atual) atual = r;
    return atual;
  }

  const API = { avaliarExpr, cotaTerreno, encontroTerreno, aplicarBloco, calcularSeccao, areas, volumes, valoresEm, cumpreCondicao, seccaoEm };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else raiz.SECCAO_GEO = API;
})(typeof window !== "undefined" ? window : globalThis);
