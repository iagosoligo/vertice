// topo_ligacoes.js — Ligações entre estradas (em T e cruzamentos), cortes das estradas nas rotundas e ligações,
// e a superfície de projeto da obra completa (estradas + rotundas + ligações).
// Geometria base em ligacao_geo.js; cotas do projeto e larguras em topo_seccao.js (SECCAO.cotaProjeto / larguras).

(function () {
  "use strict";
  const LG = window.LIGACAO_GEO, G = window.ESTRADA_GEO, AN = window.ANALISE, A = AN.A;
  const { sub, soma, mul, esc } = LG;
  const fmt = (v, c = 2) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
  const num = (t) => parseFloat(String(t).replace(",", "."));

  let ligacoes = [];   // { id, nome, principal, secundaria, raios: [{ esq, dir }, { esq, dir }] }
  let atual = null, analise = null;

  function estradas() { return window.ESTRADAS?.lista?.() || []; }
  function estrada(id) { const a = window.ESTRADAS?.atual?.(); return a?.id === id ? a : estradas().find((e) => e.id === id) || null; }
  function amostra(g, passo = 1) {
    const out = [];
    for (let d = 0; d < g.comprimento; d += passo) { const p = G.avaliarDiretriz(g.els, d).xy; out.push([p[0], p[1], d]); }
    const f = G.avaliarDiretriz(g.els, g.comprimento).xy; out.push([f[0], f[1], g.comprimento]);
    return out;
  }

  /* ================================================================ análise de uma ligação */
  // comCotas: calcula também as cotas da superfície da ligação e os PIV da secundária (mais lento)
  function analisar(lig, comCotas = true) {
    const P = estrada(lig.principal), Sx = estrada(lig.secundaria);
    if (!P || !Sx) return { erro: IDIOMA.t("Escolha a estrada principal e a secundária.") };
    if (P.id === Sx.id) return { erro: IDIOMA.t("A principal e a secundária têm de ser estradas diferentes.") };
    const gp = G.diretriz(P.pis, P.pk0), gs = G.diretriz(Sx.pis, Sx.pk0);
    if (gp.erro || gs.erro) return { erro: IDIOMA.t("Uma das estradas não tem diretriz válida.") };
    const ap = amostra(gp), as = amostra(gs), Ls = gs.comprimento;
    let cr = LG.cruzarPolilinhas(as, ap);
    if (!cr) {   // a secundária acaba antes do eixo da principal: prolonga-se a direito pelas pontas (até 80 m)
      for (const [d, sg] of [[Ls, 1], [0, -1]]) {
        const e = G.avaliarDiretriz(gs.els, d), t = [Math.cos(e.az) * sg, Math.sin(e.az) * sg];
        const raio = [[e.xy[0], e.xy[1], d], [e.xy[0] + 80 * t[0], e.xy[1] + 80 * t[1], d + sg * 80]];
        const c = LG.cruzarPolilinhas(raio, ap); if (c) { cr = c; break; }
      }
    }
    if (!cr) return { erro: IDIOMA.t("Os eixos não se cruzam (nem prolongando a secundária 80 m).") };
    const X = cr.p, dS = cr.da, dP = cr.db;
    const eP = G.avaliarDiretriz(gp.els, Math.min(Math.max(dP, 0), gp.comprimento)), tP = [Math.cos(eP.az), Math.sin(eP.az)], nP = [-tP[1], tP[0]];
    const eS = G.avaliarDiretriz(gs.els, Math.min(Math.max(dS, 0), Ls)), tS = [Math.cos(eS.az), Math.sin(eS.az)];
    const lgP = window.SECCAO?.larguras(P, dP + (P.pk0 || 0)) || { direita: 4, esquerda: 4 };
    const lgS = window.SECCAO?.larguras(Sx, Math.min(Math.max(dS, 0), Ls) + (Sx.pk0 || 0)) || { direita: 4, esquerda: 4 };
    const avisos = [], bracos = [];
    const angulo = (Math.acos(Math.min(1, Math.abs(esc(tP, tS)))) * 180) / Math.PI;
    if (angulo < 30) avisos.push(IDIOMA.t("As estradas cruzam-se a {angulo}°: a ligação fica muito oblíqua.", { angulo: fmt(angulo, 0) }));
    const wMax = Math.max(lgP.direita, lgP.esquerda);
    for (const sv of [1, -1]) {
      const extensao = sv > 0 ? Ls - dS : dS;                 // quanto da secundária há para esse lado
      if (extensao < wMax + 2) continue;
      const v = mul(tS, sv), sigma = Math.sign(esc(nP, v)) || 1, nLado = mul(nP, sigma);
      const wp = sigma > 0 ? lgP.esquerda : lgP.direita, m = [-v[1], v[0]];
      const ws = (k) => (k > 0) === (sv > 0) ? lgS.esquerda : lgS.direita;   // +m é a esquerda de quem segue v
      const raios = lig.raios?.[bracos.length] || {};
      const f = {};
      for (const k of [1, -1]) {
        const R = +(k > 0 ? raios.esq : raios.dir) || 10;
        const c = LG.concordancia(soma(X, mul(nLado, wp)), tP, nLado, soma(X, mul(m, k * ws(k))), v, mul(m, k), R);
        if (!c || esc(sub(c.T2, X), v) <= 0) { avisos.push(k > 0 ? IDIOMA.t("Braço {n}: a concordância à esquerda não é possível com R={R}.", { n: bracos.length + 1, R }) : IDIOMA.t("Braço {n}: a concordância à direita não é possível com R={R}.", { n: bracos.length + 1, R })); continue; }
        f[k] = c;
      }
      if (!f[1] || !f[-1]) continue;
      const Lb = Math.max(esc(sub(f[1].T2, X), v), esc(sub(f[-1].T2, X), v));
      if (Lb > extensao) avisos.push(IDIOMA.t("Braço {n}: as concordâncias passam o fim da estrada secundária (reduza os raios).", { n: bracos.length + 1 }));
      // boca do braço direita (perpendicular à secundária), à distância da concordância que acaba mais longe: num
      // cruzamento oblíquo as duas acabam a distâncias diferentes; o lado mais curto segue pelo bordo da secundária
      // (assim a peça encosta à malha da secundária, que é cortada até essa distância, sem triângulo vazio)
      const E = {}; for (const k of [1, -1]) { const e = soma(X, soma(mul(v, Lb), mul(m, k * ws(k)))); E[k] = Math.hypot(e[0] - f[k].T2[0], e[1] - f[k].T2[1]) > 0.01 ? e : null; }
      const pol = [f[1].T1, ...LG.arco(f[1].C, f[1].R, f[1].T1, f[1].T2).slice(1, -1), f[1].T2, ...(E[1] ? [E[1]] : []),
                   ...(E[-1] ? [E[-1]] : []), f[-1].T2, ...LG.arco(f[-1].C, f[-1].R, f[-1].T2, f[-1].T1).slice(1, -1), f[-1].T1];
      // as concordâncias foram calculadas com os bordos como retas (tangentes no cruzamento); com estradas em curva, o bordo
      // real afasta-se: encosta-se cada concordância aos bordos reais (o T1 ao da principal, o T2 e a boca ao da secundária),
      // com o deslocamento a passar suavemente de um para o outro ao longo do arco
      const bordoReal = (geo, d0, t0, pt, o) => {   // ponto do bordo (afastamento o, negativo à esquerda) à frente de pt
        let d = d0 + esc(sub(pt, geo === gp ? X : X), t0);
        for (let it = 0; it < 8; it++) { const e = G.avaliarDiretriz(geo.els, Math.min(Math.max(d, 0), geo.comprimento)), dd = esc(sub(pt, e.xy), [Math.cos(e.az), Math.sin(e.az)]); d += dd; if (Math.abs(dd) < 1e-4) break; }
        const e = G.avaliarDiretriz(geo.els, Math.min(Math.max(d, 0), geo.comprimento)), nL = [-Math.sin(e.az), Math.cos(e.az)];
        return [e.xy[0] - o * nL[0], e.xy[1] - o * nL[1]];
      };
      const oP = sigma > 0 ? -wp : wp, dSs = (pt) => dS;   // afastamento do bordo da principal do lado do braço
      const desloc = (pt, alvo) => [alvo[0] - pt[0], alvo[1] - pt[1]];
      const D1 = { 1: desloc(f[1].T1, bordoReal(gp, dP, tP, f[1].T1, oP)), "-1": desloc(f[-1].T1, bordoReal(gp, dP, tP, f[-1].T1, oP)) };
      const D2 = { 1: desloc(f[1].T2, bordoReal(gs, dS, v, f[1].T2, -1 * sv * ws(1))), "-1": desloc(f[-1].T2, bordoReal(gs, dS, v, f[-1].T2, 1 * sv * ws(-1))) };
      const nA = pol.indexOf(f[1].T2), nB = pol.indexOf(f[-1].T2), nPol = pol.length;
      const mover = (q, dx, dy) => { q[0] += dx; q[1] += dy; };
      for (let i = 0; i <= nA; i++) { const t = nA ? i / nA : 0; mover(pol[i], D1[1][0] * (1 - t) + D2[1][0] * t, D1[1][1] * (1 - t) + D2[1][1] * t); }
      for (let i = nPol - 1; i >= nB; i--) { const t = nPol - 1 - nB ? (nPol - 1 - i) / (nPol - 1 - nB) : 0; mover(pol[i], D1[-1][0] * (1 - t) + D2[-1][0] * t, D1[-1][1] * (1 - t) + D2[-1][1] * t); }
      for (const k of [1, -1]) if (E[k]) { const alvo = bordoReal(gs, dS, v, E[k], -k * sv * ws(k)); mover(E[k], alvo[0] - E[k][0], alvo[1] - E[k][1]); }
      // distância ao longo da principal de cada T1, exata (a principal pode ser curva): corrige-se iterando sobre a diretriz
      const projetar = (pt) => { let d = dP + esc(sub(pt, X), tP);
        for (let it = 0; it < 6; it++) { const e = G.avaliarDiretriz(gp.els, Math.min(Math.max(d, 0), gp.comprimento)), dd = esc(sub(pt, e.xy), [Math.cos(e.az), Math.sin(e.az)]); d += dd; if (Math.abs(dd) < 1e-4) break; }
        return d - dP; };
      const projs = [projetar(f[1].T1), projetar(f[-1].T1)];
      // o lado da peça ao longo da principal segue o bordo real (curvo), de metro a metro, de T1(-1) para T1(1)
      const bordoP = new Set(), da = dP + projs[1], db = dP + projs[0], nb = Math.floor(Math.abs(db - da));
      for (let q = 1; q < nb; q++) {
        const d = da + ((db - da) * q) / nb, e = G.avaliarDiretriz(gp.els, Math.min(Math.max(d, 0), gp.comprimento)), nL = [-Math.sin(e.az), Math.cos(e.az)];
        const pt = [e.xy[0] - oP * nL[0], e.xy[1] - oP * nL[1]]; pt.dP = d; pol.push(pt); bordoP.add(pt);
      }
      const eBordo = wp / Math.max(0.2, Math.abs(esc(nLado, v)));   // distância, ao longo da secundária, até ao bordo da principal
      bracos.push({ sv, v, sigma, wp, ws: { 1: ws(1), "-1": ws(-1) }, f, Lb, pol, eBordo, boca: E, dT1: dP + projs[0], dT1m: dP + projs[1], bordoP,
                    truncar: { d0: dP + Math.min(...projs), d1: dP + Math.max(...projs), lado: sigma > 0 ? "esquerda" : "direita", o: wp } });
    }
    if (!bracos.length) return { erro: avisos.join(" ") || IDIOMA.t("A secundária é demasiado curta para a ligação.") };
    // cortes da secundária: entre o eixo da principal e a boca de cada braço
    const excluirS = bracos.length === 2
      ? [[dS - bracos.find((b) => b.sv < 0).Lb, dS + bracos.find((b) => b.sv > 0).Lb]]
      : bracos[0].sv > 0 ? [[-1e9, dS + bracos[0].Lb]] : [[dS - bracos[0].Lb, 1e9]];
    const r = { X, dP, dS, tP, tS, angulo, tipo: bracos.length === 2 ? "cruzamento" : "T", bracos, excluirS,
                truncarP: bracos.map((b) => b.truncar), avisos: [...new Set(avisos)], P, Sx };
    if (!comCotas) return r;

    // cotas: no bordo da principal vêm da principal; na boca, da secundária; nas concordâncias, interpola-se
    const zMain = (b, pt) => window.SECCAO.cotaProjeto(P, dP + esc(sub(pt, X), tP), b.sigma > 0 ? -b.wp : b.wp);
    const zSec = (b, pt, k) => window.SECCAO.cotaProjeto(Sx, dS + b.sv * esc(sub(pt, X), b.v), -k * b.sv * b.ws[k]);
    for (const b of bracos) {
      const zs = [], nA = b.pol.indexOf(b.f[1].T2), nB = b.pol.indexOf(b.f[-1].T2);
      const zP = (d) => window.SECCAO.cotaProjeto(P, d, b.sigma > 0 ? -b.wp : b.wp);
      const z1a = zP(b.dT1), z2a = zSec(b, b.f[1].T2, 1), z2b = zSec(b, b.f[-1].T2, -1), z1b = zP(b.dT1m);
      const iFimArco = b.pol.indexOf(b.f[-1].T1);
      b.pol.forEach((p, i) => {
        if (b.bordoP?.has(p)) zs.push(zP(p.dP));                 // bordo da principal: cota dela
        else if (p === b.boca?.[1]) zs.push(zSec(b, p, 1));          // pontos da boca direita: cota da secundária
        else if (p === b.boca?.[-1]) zs.push(zSec(b, p, -1));
        else if (i <= nA) zs.push(z1a + (z2a - z1a) * (i / nA));
        else zs.push(z2b + (z1b - z2b) * ((i - nB) / Math.max(1, iFimArco - nB)));
      });
      b.z = zs.map((z, i) => z + (window.AJUSTES?.campo?.("ligacao", lig.id, b.pol[i][0] - X[0], b.pol[i][1] - X[1]) || 0));   // pontos de controlo
      b.tri = LG.triangular(b.pol);
    }
    // PIV da secundária: no bordo da principal, à cota do bordo (com a inclinação transversal e a sobreelevação dela);
    // num cruzamento, também no eixo da principal
    r.pivs = bracos.map((b) => {
      const pe = soma(X, mul(b.v, b.eBordo));
      return { d: dS + b.sv * b.eBordo, z: window.SECCAO.cotaProjeto(P, dP + esc(sub(pe, X), tP), b.sigma > 0 ? -b.wp : b.wp) };
    });
    if (bracos.length === 2) r.pivs.push({ d: dS, z: window.SECCAO.cotaProjeto(P, dP, 0) });
    return r;
  }

  /* ================================================================ cortes nas estradas (usados pela secção tipo) */
  window.RESTRICOES = (est) => {
    const excluir = [...(window.ROTUNDAS?.intervalos?.(est) || [])], truncar = [];
    for (const lig of [...ligacoes.filter((x) => x.id !== atual?.id), ...(atual ? [atual] : [])]) {
      if (lig.principal !== est.id && lig.secundaria !== est.id) continue;
      const a = analisar(lig, false); if (a.erro) continue;
      if (lig.secundaria === est.id) excluir.push(...a.excluirS);
      if (lig.principal === est.id) truncar.push(...a.truncarP);
    }
    return { excluir, truncar };
  };

  /* ================================================================ painel */
  const css = document.createElement("style");
  css.textContent = `
  #painel-ligacao { position: absolute; top: 56px; right: 12px; width: 470px; max-height: calc(100% - 80px); overflow-y: auto; z-index: 6;
    background: rgba(28,33,38,.97); border: 1px solid var(--linha); border-radius: 8px; padding: 10px 12px; font-size: 13px; }
  #painel-ligacao h4 { margin: 12px 0 6px; font-size: 13px; color: var(--destaque); }
  #painel-ligacao .cab { display: flex; gap: 6px; align-items: center; }
  #painel-ligacao .cab strong { font-size: 14px; }
  #painel-ligacao input, #painel-ligacao select { font: inherit; font-size: 12px; color: var(--texto); background: #12161a; border: 1px solid var(--linha); border-radius: 3px; padding: 2px 4px; }
  #painel-ligacao .linha { display: grid; grid-template-columns: 90px 1fr; gap: 6px; align-items: center; margin-bottom: 4px; }
  #painel-ligacao table { width: 100%; border-collapse: collapse; }
  #painel-ligacao th { color: var(--suave); font-weight: 500; font-size: 11px; text-align: left; padding: 2px; }
  #painel-ligacao td { padding: 1px 2px; }
  #painel-ligacao td input { width: 70px; text-align: right; }
  #painel-ligacao button { font-size: 12px; padding: 2px 8px; }
  #painel-ligacao .acoes { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
  #painel-ligacao .nota { color: var(--suave); font-size: 12px; margin: 4px 0; }
  #painel-ligacao .avisos { color: #FF8A8A; font-size: 12px; margin-top: 6px; }
  #painel-ligacao .avisos:empty { display: none; }
  #painel-ligacao.recolhido > :not(.cab) { display: none; }
  #painel-ligacao.recolhido { width: auto; }`;
  document.head.appendChild(css);
  const painel = document.createElement("div");
  painel.id = "painel-ligacao"; painel.hidden = true;
  $("#ed-ponto").parentElement.appendChild(painel);
  const caixaLista = document.createElement("div");
  caixaLista.innerHTML = `<h3>${IDIOMA.t("Ligações")}</h3>
    <p class="nota" style="margin-top:0">${IDIOMA.t("Entroncamentos em T e cruzamentos entre estradas, com concordância dos bordos.")}</p>
    <div class="grupo-botoes"><button id="btn-ligacao-nova">${IDIOMA.t("Nova ligação")}</button><button id="btn-obra-dxf" title="${IDIOMA.t("Estradas, rotundas e ligações numa só superfície (3DFACE)")}">${IDIOMA.t("Superfície da obra (DXF)")}</button></div>
    <div class="lista-perfis" id="lista-ligacoes"></div>`;
  $("#lista-rotundas").parentElement.after(caixaLista);

  const LISTA = () => ligacoes, DEFINIR = (l) => { ligacoes = l; }, PREFIXO = "l";
  // gestor da obra (topo_obra.js): mostrar/esconder, cor, nome, duplicar, apagar
  function alterar(id, campos) {
    const x = LISTA().find((o) => o.id === id); if (!x) return;
    Object.assign(x, campos); if (atual?.id === id) Object.assign(atual, campos);
    agendarGravacao(); desenharLista(); if (atual?.id === id) desenharPainel(); desenhar(); AN.preencherReferencias?.();
  }
  function apagar(id) {
    if (atual?.id === id) fechar();
    DEFINIR(LISTA().filter((o) => o.id !== id));
    agendarGravacao(); desenharLista(); desenhar(); AN.preencherReferencias?.(); window.ESTRADAS?.atual?.() && window.ESTRADAS.recalcular();
  }
  function duplicar(id) {
    const x = LISTA().find((o) => o.id === id); if (!x) return;
    let nome = x.nome + IDIOMA.t(" (cópia)"), k = 2; while (LISTA().some((o) => o.nome === nome)) nome = IDIOMA.t("{nome} (cópia {k})", { nome: x.nome, k: k++ });
    LISTA().push({ ...structuredClone(x), id: PREFIXO + Date.now().toString(36), nome });
    agendarGravacao(); desenharLista();
  }
  // cada alteração fica guardada na lista da obra
  function autoguardar() {
    if (!atual) return;
    const copia = structuredClone(atual), i = LISTA().findIndex((o) => o.id === atual.id);
    if (i >= 0) LISTA()[i] = { ...LISTA()[i], ...copia }; else LISTA().push({ visivel: true, ...copia });
    agendarGravacao(); desenharLista(); window.OBRA?.atualizar();
  }

  function recalcular() {
    if (!atual) return;
    analise = analisar(atual);
    desenharPainel(); desenhar();
    autoguardar();
    // as estradas abertas mudam com os cortes
    const e = window.ESTRADAS?.atual?.();
    if (e && (e.id === atual.principal || e.id === atual.secundaria)) window.ESTRADAS.recalcular();
  }
  function desenharPainel() {
    if (!atual) { painel.hidden = true; return; }
    painel.hidden = false;
    const opc = (sel) => estradas().map((e) => `<option value="${escapar(e.id)}" ${e.id === sel ? "selected" : ""}>${escapar(e.nome)}</option>`).join("");
    const a = analise && !analise.erro ? analise : null;
    const pkP = a ? AN.pk(a.dP + (a.P.pk0 || 0)) : "—", pkS = a ? AN.pk(a.dS + (a.Sx.pk0 || 0)) : "—";
    painel.innerHTML = `
      <div class="cab"><strong>${IDIOMA.t("Ligação")}</strong><input id="li-nome" value="${escapar(atual.nome)}" style="width:170px">
        <span style="margin-left:auto"></span><button id="li-recolher" title="${IDIOMA.t("Recolher")}">${painel.classList.contains("recolhido") ? "▾" : "▴"}</button><button id="li-fechar" aria-label="${IDIOMA.t("Fechar")}">✕</button></div>
      <h4>${IDIOMA.t("Estradas")}</h4>
      <div class="linha"><span class="nota">${IDIOMA.t("Principal")}</span><select id="li-p">${opc(atual.principal)}</select></div>
      <div class="linha"><span class="nota">${IDIOMA.t("Secundária")}</span><select id="li-s">${opc(atual.secundaria)}</select></div>
      <div class="acoes" style="margin-top:0"><button id="li-trocar">${IDIOMA.t("Trocar principal e secundária")}</button></div>
      ${a ? `<p class="nota">${a.tipo === "T" ? IDIOMA.t("Entroncamento em T a {ang}° · PK {pkP} na principal · PK {pkS} na secundária", { ang: fmt(a.angulo, 0), pkP, pkS }) : IDIOMA.t("Cruzamento a {ang}° · PK {pkP} na principal · PK {pkS} na secundária", { ang: fmt(a.angulo, 0), pkP, pkS })}</p>
      <h4>${IDIOMA.t("Concordâncias dos bordos")} <span class="nota">${IDIOMA.t("(esquerda e direita de quem sai da principal para a secundária)")}</span></h4>
      <table><thead><tr><th>${IDIOMA.t("Braço")}</th><th>${IDIOMA.t("R esquerda (m)")}</th><th>${IDIOMA.t("R direita (m)")}</th><th>${IDIOMA.t("Boca a")}</th></tr></thead><tbody>
        ${a.bracos.map((b, i) => `<tr><td class="nota">${i + 1} · ${b.sv > 0 ? IDIOMA.t("PK a crescer") : IDIOMA.t("PK a decrescer")}</td>
          <td><input data-raio="${i}:esq" value="${atual.raios?.[i]?.esq ?? 10}"></td><td><input data-raio="${i}:dir" value="${atual.raios?.[i]?.dir ?? 10}"></td>
          <td class="nota">${fmt(b.Lb, 1)} m</td></tr>`).join("")}</tbody></table>
      <p style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:6px 0">
        <label style="display:flex;gap:4px;align-items:center"><input type="checkbox" id="li-tal" ${opcTal(atual).ativos ? "checked" : ""}> ${IDIOMA.t("Secção do bordo nas concordâncias")}</label>
        <label>${IDIOMA.t("Aterro (H:1)")} <input id="li-tal-a" value="${opcTal(atual).aterro}" style="width:50px"></label>
        <label>${IDIOMA.t("Escavação (H:1)")} <input id="li-tal-e" value="${opcTal(atual).escavacao}" style="width:50px"></label></p>
      <div class="acoes"><button id="li-rasante" title="${IDIOMA.t("PIV na secundária no bordo da principal (e no eixo, num cruzamento)")}">${IDIOMA.t("Ajustar a rasante da secundária")}</button></div>
      <p class="nota">${IDIOMA.t("A secundária deixa de ter secção dentro da ligação; a principal, nesse troço, fica com o pavimento até ao bordo do lado da ligação (sem valeta nem talude).")}</p>` : ""}
      <div class="avisos">${(analise?.erro ? [analise.erro] : analise?.avisos || []).map((t) => `<div>${escapar(t)}</div>`).join("")}</div>
      <div class="acoes"><button class="principal" id="li-guardar">${IDIOMA.t("Guardar ligação")}</button><button id="li-dxf" ${a ? "" : "disabled"}>${IDIOMA.t("Exportar DXF")}</button>
        <button id="li-impl" ${a ? "" : "disabled"} title="${IDIOMA.t("Tangências e pontos das concordâncias, em CSV e DXF, para o campo")}">${IDIOMA.t("Pontos de implantação…")}</button>
        ${ligacoes.some((x) => x.id === atual.id) ? `<button class="perigo" id="li-apagar">${IDIOMA.t("Apagar")}</button>` : ""}</div>`;
    $("#li-nome").onchange = (e) => { atual.nome = e.target.value.trim() || atual.nome; };
    $("#li-recolher").onclick = () => { painel.classList.toggle("recolhido"); desenharPainel(); };
    $("#li-fechar").onclick = fechar;
    $("#li-p").onchange = (e) => { atual.principal = e.target.value; setTimeout(recalcular, 0); };
    $("#li-s").onchange = (e) => { atual.secundaria = e.target.value; setTimeout(recalcular, 0); };
    $("#li-trocar").onclick = () => { [atual.principal, atual.secundaria] = [atual.secundaria, atual.principal]; setTimeout(recalcular, 0); };
    const tal = (k, v) => { atual.taludes = { ...(atual.taludes || {}), [k]: v }; setTimeout(recalcular, 0); };
    $("#li-tal")?.addEventListener("change", (e) => tal("ativos", e.target.checked));
    $("#li-tal-a")?.addEventListener("change", (e) => { const v = num(e.target.value); if (v > 0) tal("aterro", v); });
    $("#li-tal-e")?.addEventListener("change", (e) => { const v = num(e.target.value); if (v > 0) tal("escavacao", v); });
    painel.querySelectorAll("[data-raio]").forEach((inp) => inp.onchange = () => {
      const [i, k] = inp.dataset.raio.split(":"), v = num(inp.value);
      atual.raios ||= []; atual.raios[+i] ||= { esq: 10, dir: 10 };
      if (v > 0) atual.raios[+i][k] = v;
      setTimeout(recalcular, 0);
    });
    const br = $("#li-rasante"); if (br) br.onclick = ajustarRasante;
    $("#li-guardar").onclick = guardar;
    $("#li-dxf").onclick = exportarDXF;
    $("#li-impl").onclick = () => window.IMPLANTACAO?.abrir("ligacao");
    const ap = $("#li-apagar");
    if (ap) ap.onclick = () => { if (confirm(IDIOMA.t("Apagar a ligação “{nome}”?", { nome: atual.nome }))) { ligacoes = ligacoes.filter((x) => x.id !== atual.id); agendarGravacao(); fechar(); desenharLista(); } };
  }

  function ajustarRasante() {
    if (!analise || analise.erro) return;
    const S2 = estrada(atual.secundaria); let n = 0;
    for (const p of analise.pivs) {
      if (!isFinite(p.z) || p.d < -1e-6 || p.d > G.diretriz(S2.pis, S2.pk0).comprimento + 1e-6) continue;
      const z = +p.z.toFixed(3), piv = S2.pivs.find((v) => Math.abs(v.d - p.d) < 3);
      if (piv) piv.z = z; else S2.pivs.push({ d: p.d, z, R: 0 });
      n++;
    }
    S2.pivs.sort((a, b) => a.d - b.d);
    const guardada = estradas().find((x) => x.id === S2.id); if (guardada && guardada !== S2) guardada.pivs = structuredClone(S2.pivs);
    if (window.ESTRADAS.atual()?.id === S2.id) window.ESTRADAS.recalcular();
    agendarGravacao(); recalcular();
    mensagem(n === 1 ? IDIOMA.t("Rasante de “{nome}”: 1 PIV ajustado à cota da principal.", { nome: S2.nome }) : IDIOMA.t("Rasante de “{nome}”: {n} PIV ajustados à cota da principal.", { nome: S2.nome, n }));
  }
  function guardar() {
    autoguardar(); desenharPainel(); AN.preencherReferencias?.();
    mensagem(IDIOMA.t("Ligação “{nome}” guardada (as alterações também se guardam sozinhas).", { nome: atual.nome }));
  }
  function abrir(id) { const l = ligacoes.find((x) => x.id === id); if (l) { l.visivel = true; atual = structuredClone(l); painel.classList.remove("recolhido"); recalcular(); } }
  function fechar() { atual = null; analise = null; painel.hidden = true; desenhar(); window.OBRA?.atualizar(); }
  function desenharLista() {
    $("#lista-ligacoes").innerHTML = ligacoes.map((l) => {
      const p = estrada(l.principal), s2 = estrada(l.secundaria);
      return `<div class="item-perfil"><span>${escapar(l.nome)}<small>${escapar(p?.nome || "?")} × ${escapar(s2?.nome || "?")}</small></span>
        <button data-ligacao="${escapar(l.id)}">${IDIOMA.t("Abrir")}</button><span></span></div>`;
    }).join("");
    $("#lista-ligacoes").querySelectorAll("[data-ligacao]").forEach((b) => b.onclick = () => abrir(b.dataset.ligacao));
  }

  /* ================================================================ superfícies */
  /* ---------------------------------------------------------------- taludes à volta das concordâncias */
  // Ao longo de cada concordância (o bordo arredondado da esquina), do bordo para fora da esquina (para o centro da
  // curva), até encontrar o terreno das estradas: aterro ou escavação, com as inclinações da ligação (H:V).
  const cacheTal = new Map();
  const opcTal = (l) => ({ ativos: l.taludes?.ativos !== false, aterro: +(l.taludes?.aterro) || 1.5, escavacao: +(l.taludes?.escavacao) || 1, max: 60 });
  function taludesLigacao(lig) {
    // secção do bordo: ao longo de cada concordância (do bordo da principal até à secundária), a parte da secção das
    // estradas para fora do bordo (lancil, passeio, valeta…) e o talude com concordância até ao terreno
    const o = opcTal(lig); if (!o.ativos || !window.SECCAO?.varrerBordo) return null;
    if (!AN.terrenoTin?.()?.ix) return null;
    const a = lig === atual && analise ? analise : analisar(lig); if (!a || a.erro) return null;
    const P = a.P, Sx = a.Sx;
    const chave = JSON.stringify([lig, P, Sx]) + "|" + S.tri.length + "|" + S.pontos.length;
    const c = cacheTal.get(lig.id); if (c && c.chave === chave) return c.v;
    const fallback = { fixos: [], tal: { corte: o.escavacao, aterro: o.aterro, arredondamento: 1 } };
    const v = { linhas: [], marcas: [], pontos: [], tri: [] };
    for (const b of a.bracos) for (const k of [1, -1]) {
      const f = b.f[k]; if (!f?.C) continue;
      // caminho: T1 → arco → T2 (→ E, a boca direita)
      const iT2 = b.pol.indexOf(f.T2), iT1 = b.pol.indexOf(f.T1);   // (depois do T1(-1) vêm os pontos do bordo da principal)
      const idx = k > 0 ? Array.from({ length: iT2 + 1 }, (_, q) => q) : Array.from({ length: iT1 - iT2 + 1 }, (_, q) => iT1 - q);
      if (b.boca?.[k]) idx.push(b.pol.indexOf(b.boca[k]));
      const cam = []; let L = 0;
      idx.forEach((ii, q) => {
        const p = b.pol[ii], E = b.boca?.[k] === p;
        let nx, ny;
        if (E) { const ax = soma(a.X, mul(b.v, b.Lb)); nx = p[0] - ax[0]; ny = p[1] - ax[1]; }   // na boca direita: para fora da secundária
        else { nx = f.C[0] - p[0]; ny = f.C[1] - p[1]; }                                     // na concordância: para fora da esquina
        const nl = Math.hypot(nx, ny) || 1;
        if (q > 0) { const pp = b.pol[idx[q - 1]]; L += Math.hypot(p[0] - pp[0], p[1] - pp[1]); }
        cam.push({ p, z: b.z[ii], n: [nx / nl, ny / nl], L });
      });
      cam.forEach((q) => { q.t = L > 0 ? q.L / L : 0; });
      // as pontas saem perpendiculares às estradas (para encaixar nas secções delas): no início, à principal; no fim, à
      // secundária; perto das pontas, a direção passa suavemente para a do arco
      const normalEstrada = (geo, pt, ladoEsq) => {
        let d = 0, best = Infinity;
        for (let x = 0; x <= geo.comprimento; x += 2) { const e = G.avaliarDiretriz(geo.els, x), dd = Math.hypot(e.xy[0] - pt[0], e.xy[1] - pt[1]); if (dd < best) { best = dd; d = x; } }
        for (let it = 0; it < 8; it++) { const e = G.avaliarDiretriz(geo.els, Math.min(Math.max(d, 0), geo.comprimento)); d += esc(sub(pt, e.xy), [Math.cos(e.az), Math.sin(e.az)]); }
        const e = G.avaliarDiretriz(geo.els, Math.min(Math.max(d, 0), geo.comprimento)), nL = [-Math.sin(e.az), Math.cos(e.az)];
        return ladoEsq ? nL : [-nL[0], -nL[1]];
      };
      if (cam.length > 1) {
        const nP = normalEstrada(G.diretriz(P.pis, P.pk0), cam[0].p, b.sigma > 0);
        const nS = normalEstrada(G.diretriz(Sx.pis, Sx.pk0), cam[cam.length - 1].p, -k * b.sv < 0);
        cam.forEach((q) => {
          const w0 = Math.max(0, 1 - q.t / 0.2), w1 = Math.max(0, (q.t - 0.8) / 0.2);
          const nx = q.n[0] + (nP[0] - q.n[0]) * w0 + (nS[0] - q.n[0]) * w1, ny = q.n[1] + (nP[1] - q.n[1]) * w0 + (nS[1] - q.n[1]) * w1, l = Math.hypot(nx, ny) || 1;
          q.n = [nx / l, ny / l];
        });
      }
      // perfis: o da principal (lado da esquina, no T1) e o da secundária (lado da boca, no fim do braço)
      const sgP = b.sigma > 0 ? -1 : 1, dPk = (k > 0 ? b.dT1 : b.dT1m) ?? (a.dP + esc(sub(f.T1, a.X), a.tP));
      const sgS = Math.sign(-k * b.sv) || 1, dSk = a.dS + b.sv * (b.Lb + 0.05);
      const pa = window.SECCAO.perfilBordo(P, dPk, sgP), pb = window.SECCAO.perfilBordo(Sx, dSk, sgS);
      const r = window.SECCAO.varrerBordo(cam, (t) => window.SECCAO.misturarPerfis(pa, pb, t) || fallback);
      if (!r) continue;
      const base = v.pontos.length; v.pontos.push(...r.pontos); r.tri.forEach((t) => v.tri.push(t.map((q) => q + base)));
      v.linhas.push(...r.linhas); v.marcas.push(...r.marcas);
    }
    cacheTal.set(lig.id, { chave, v }); return v;
  }

  function malhaLigacao(lig) {
    const a = lig === atual && analise ? analise : analisar(lig);
    if (a.erro) return null;
    const pontos = [], tri = [];
    for (const b of a.bracos) {
      const base = pontos.length;
      b.pol.forEach((p, i) => pontos.push([p[0], p[1], b.z[i]]));
      b.tri.forEach((t) => tri.push(t.map((k) => k + base)));
    }
    const t = taludesLigacao(lig);
    if (t) { const base = pontos.length; t.pontos.forEach((p) => pontos.push(p)); t.tri.forEach((q) => tri.push(q.map((k) => k + base))); }
    return { pontos, tri };
  }
  function superficieObra() {
    const partes = [];
    const aberta = window.ESTRADAS?.atual?.();
    const ids = new Set([...estradas().map((e) => e.id), ...(aberta ? [aberta.id] : [])]);
    for (const id of ids) { const d = window.SECCAO?.superficieProjeto(id); if (d?.triangulos?.length) partes.push(d); }
    for (const r of window.ROTUNDAS?.lista?.() || []) { const d = window.ROTUNDAS.superficie(r.id); if (d) partes.push(d); }
    for (const l of ligacoes) {
      const m = malhaLigacao(l); if (!m) continue;
      partes.push({ pontos: m.pontos.map((p, i) => [String(i), p[0] + S.ox, p[1] + S.oy, p[2]]), triangulos: m.tri });
    }
    if (!partes.length) return null;
    const pontos = [], triangulos = [];
    for (const d of partes) {
      const base = pontos.length;
      d.pontos.forEach((p) => pontos.push([String(pontos.length), p[1], p[2], p[3]]));
      d.triangulos.forEach((t) => triangulos.push(t.map((k) => k + base)));
    }
    return { pontos, triangulos };
  }
  function opcaoObra() {
    return estradas().some((e) => window.SECCAO?.temSeccao(e)) || (window.ROTUNDAS?.lista?.() || []).length ? [{ id: "obra", nome: IDIOMA.t("Obra completa (estradas, rotundas e ligações)") }] : [];
  }

  /* ================================================================ desenho no mapa */
  const desenharAnterior = window.desenharRotundas;
  window.desenharRotundas = (traco) => {
    // eixos das estradas guardadas, com a cor e o nome do gestor da obra (a que está aberta já é desenhada pelo perfil)
    const aberta = window.ESTRADAS?.atual?.()?.id;
    for (const e of estradas()) {
      if (e.id === aberta || e.visivel === false) continue;
      const g = G.diretriz(e.pis, e.pk0); if (g.erro) continue;
      const pts = G.densificar(g, 2);
      ctx.save(); ctx.setLineDash([10, 4, 2, 4]); traco(pts, false, e.cor || "rgba(255,107,107,.65)", 1.6); ctx.restore();
      const m = pts[Math.floor(pts.length / 2)], [x, y] = paraEcra(m[0], m[1]);
      ctx.font = "12px Segoe UI, Arial"; ctx.textAlign = "center"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.85)";
      ctx.strokeText(e.nome, x, y - 8); ctx.fillStyle = e.cor || "#ff9a9a"; ctx.fillText(e.nome, x, y - 8);
    }
    if (desenharAnterior) desenharAnterior(traco);
    for (const l of [...ligacoes.filter((x) => x.id !== atual?.id), ...(atual ? [atual] : [])]) {
      if (l !== atual && l.visivel === false) continue;
      const a = l === atual ? analise : analisar(l, false);
      if (!a || a.erro) continue;
      const cor = l.cor || (l === atual ? "#FF6B6B" : "rgba(255,107,107,.6)");
      const tl = taludesLigacao(l);
      if (tl) {
        for (const [p, q] of tl.marcas) traco([p, q], false, "rgba(230,232,234,.25)", 1);
        for (const ln of tl.linhas) { const [cor, larg, tr] = window.SECCAO.estiloLinha(ln.codigo); ctx.save(); ctx.setLineDash(tr); traco(ln.pts.map((p) => [p[0], p[1]]), false, cor, larg); ctx.restore(); }
      }
      for (const b of a.bracos) {
        traco([...b.pol, b.pol[0]], false, cor, l === atual ? 2 : 1.3);
        if (l === atual) for (const k of [1, -1]) { const [x, y] = paraEcra(...b.f[k].C); ctx.fillStyle = "rgba(255,107,107,.6)"; ctx.fillRect(x - 2, y - 2, 4, 4); }
      }
    }
  };

  /* ================================================================ DXF */
  async function exportarDXF() {
    if (!analise || analise.erro) return;
    const abs = (p) => [p[0] + S.ox, p[1] + S.oy], ent = [];
    const tl = taludesLigacao(atual);   // taludes à volta das concordâncias
    if (tl) {
      for (const l of tl.linhas) ent.push({ tipo: "linha", camada: l.codigo || "LIGACAO_BORDO", pts: l.pts.map(abs) });   // a camada do código, como nas estradas
      for (const [p, q] of tl.marcas) ent.push({ tipo: "linha", camada: "LIGACAO_TALUDE", pts: [abs(p), abs(q)] });
    }
    for (const [i, b] of analise.bracos.entries()) for (const k of [1, -1]) {
      const f = b.f[k];
      ent.push({ tipo: "arco", camada: "LIGACAO_BORDO", centro: abs(f.C), R: f.R, p0: abs(f.T1), p1: abs(f.T2) });
      ent.push({ tipo: "texto", camada: "LIGACAO_TEXTO", pos: abs(f.C), texto: `R=${f.R}`, esc: 0.8 });
    }
    const m = malhaLigacao(atual);
    await exportarGeometria(`ligacao_${atual.nome}`, ent, m ? m.tri.map((t) => t.map((k) => [...abs(m.pontos[k]), m.pontos[k][2]])) : [], "LIGACAO_SUPERFICIE");
  }
  async function exportarGeometria(nome, entidades, faces, camadaFaces) {
    try {
      const r = await pedir("/api/topo/geometria-dxf", { ...CTX, nome, entidades, faces, camada_faces: camadaFaces });
      mensagem(IDIOMA.t("Gravado {arquivo}. Use \"Abrir pasta\".", { arquivo: r.arquivo }));
    } catch (e) { mensagem(IDIOMA.t("Não foi possível exportar: ") + e.message, "erro"); }
  }

  /* ================================================================ gravar com a superfície */
  const dadosAnteriores = window.dadosSuperficie;
  window.dadosSuperficie = () => ({ ...dadosAnteriores(), ligacoes });
  const carregarAnterior = window.carregarSuperficie;
  window.carregarSuperficie = (d) => {
    carregarAnterior(d);
    ligacoes = Array.isArray(d.ligacoes) ? d.ligacoes : [];
    atual = null; painel.hidden = true; desenharLista();
  };

  $("#btn-ligacao-nova").onclick = () => {
    const es = estradas();
    if (es.length < 2) { mensagem(IDIOMA.t("Precisa de pelo menos duas estradas guardadas para fazer uma ligação."), true); return; }
    atual = { id: "l" + Date.now().toString(36), nome: IDIOMA.t("Ligação {n}", { n: ligacoes.length + 1 }), principal: es[0].id, secundaria: es[1].id, raios: [] };
    painel.classList.remove("recolhido"); recalcular();
    if (analise?.erro) mensagem(IDIOMA.t("Escolha as duas estradas que se ligam."));
  };
  $("#btn-obra-dxf").onclick = async () => {
    const d = superficieObra();
    if (!d) { mensagem(IDIOMA.t("Ainda não há estradas com secção tipo nem rotundas."), true); return; }
    await exportarGeometria("obra_superficie_projeto", [], d.triangulos.map((t) => t.map((k) => d.pontos[k].slice(1))), "OBRA_SUPERFICIE");
  };
  // desfazer/refazer (topo_historico.js): repõe a lista e reabre o que estava aberto, se ainda existir
  function repor(lista) {
    const id = atual?.id; ligacoes = structuredClone(lista);
    if (id && ligacoes.some((x) => x.id === id)) abrir(id); else if (atual) fechar();
    desenharLista(); desenhar(); window.OBRA?.atualizar();
  }
  window.LIGACOES = { repor, superficieObra, opcaoObra, lista: () => ligacoes, analisar, atual: () => atual, analiseAtual: () => analise,
                      abrir, fechar, alterar, apagar, duplicar, nova: () => $("#btn-ligacao-nova").click(), taludes: (l) => taludesLigacao(l || atual),
                      dxfObra: () => $("#btn-obra-dxf").click() };
})();
