// topo_seccao.js — Secção tipo das estradas (fase 2): editor da secção, editor de blocos,
// aplicação às transversais (projeto, áreas, volumes) e corredor (superfície de projeto e linhas de planta).
// Usa seccao_geo.js (cálculo), estrada_geo.js (eixo e rasante) e as peças de topo_analise.js / topo_estradas.js.

(function () {
  "use strict";
  const SG = window.SECCAO_GEO, G = window.ESTRADA_GEO, AN = window.ANALISE, A = AN.A;
  const fmt = (v, c = 2) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
  const milhar = (v) => Number(v).toLocaleString(IDIOMA.locale, { maximumFractionDigits: 0 });

  const CORES_MAT = ["#5a5f66", "#8a6d3b", "#c9a227", "#9c8b6e", "#6b8e23", "#7f8c8d", "#b5651d", "#4f6d7a"];
  const corMaterial = (() => { const m = new Map(); return (nome) => { if (!m.has(nome)) m.set(nome, CORES_MAT[m.size % CORES_MAT.length]); return m.get(nome); }; })();
  window.SECCAO_COR_MATERIAL = corMaterial;
  let lista = [];          // blocos pela ordem da biblioteca
  let BLOCOS = {};         // id -> bloco
  const SECCAO_PADRAO = () => ({ simetrica: true, direita: [{ bloco: "faixa", valores: {}, sobre: true }, { bloco: "berma", valores: {} },
    { bloco: "valeta_triangular", valores: {}, quando: { tipo: "corte" } }, { bloco: "talude", valores: {} }], esquerda: [] });

  // troços da secção tipo: [{ desde (PK absoluto), seccao }]; as estradas antigas tinham uma só "seccao"
  function seccoesDe(est) {
    if (Array.isArray(est?.seccoes) && est.seccoes.length) return est.seccoes;
    return est?.seccao ? [{ desde: est.pk0 || 0, seccao: est.seccao }] : [];
  }
  const temSeccao = (est) => seccoesDe(est).length > 0;
  // contexto de cálculo num ponto do eixo (d = distância desde o início)
  function fabricaContexto(est, geo) {
    const sobre = G.sobreelevacao(geo, est.sobre);
    return (d) => ({ pk: d + (est.pk0 || 0), sobre: sobre ? sobre(d) : null, ajustes: window.AJUSTES?.em?.(est, d) || null });
  }
  function seccaoNo(est, pkAbs) { return SG.seccaoEm(seccoesDe(est), pkAbs)?.seccao || null; }

  // cortes vindos das rotundas e das ligações (ver topo_ligacoes.js):
  //   excluir: [[d0, d1]]  troços sem secção (dentro de uma rotunda ou da plataforma da estrada principal)
  //   truncar: [{ d0, d1, lado: "esquerda"|"direita", o }]  do lado de uma ligação, a secção acaba no bordo (sem valeta nem talude)
  function restricoes(est) { return window.RESTRICOES?.(est) || { excluir: [], truncar: [] }; }
  function aplicarRestricoes(r, rs, d, ter) {
    if (rs.excluir.some(([a, b]) => d >= a - 1e-6 && d <= b + 1e-6)) return null;
    let cadeia = r.cadeia, mudou = false;
    for (const t of rs.truncar) {
      if (d < t.d0 - 1e-6 || d > t.d1 + 1e-6) continue;
      const sg = t.lado === "esquerda" ? -1 : 1, lim = Math.abs(t.o);
      const fora = cadeia.filter((q) => sg * q.o > lim + 1e-6);
      if (!fora.length) continue;
      const dentro = cadeia.filter((q) => sg * q.o <= lim + 1e-6);
      // ponto no limite, interpolado entre o último de dentro e o primeiro de fora
      const a = sg > 0 ? dentro[dentro.length - 1] : dentro[0], b = sg > 0 ? fora[0] : fora[fora.length - 1];
      const f = (sg * lim - a.o) / (b.o - a.o || 1e-9), lim0 = { o: sg * lim, z: a.z + f * (b.z - a.z), codigo: "BORDO_LIGACAO", seg: b.seg };
      const jaNoLimite = dentro.some((q) => Math.abs(q.o - sg * lim) < 1e-3);   // ex.: o bordo da berma é o próprio limite
      cadeia = jaNoLimite ? dentro : sg > 0 ? [...dentro, lim0] : [lim0, ...dentro];
      mudou = true;
    }
    return mudou ? { ...r, cadeia, contornos: r.contornos.filter((c) => c.pts.every(([o]) => cadeia[0].o - 1e-6 <= o && o <= cadeia[cadeia.length - 1].o + 1e-6)),
                     areas: SG.areas(cadeia, ter) } : r;
  }
  // cota do projeto (pavimento) num ponto da estrada: distância d ao longo do eixo e afastamento o (negativo à esquerda)
  function cotaProjeto(est, d, o) {
    const geo = G.diretriz(est.pis, est.pk0); if (geo.erro) return NaN;
    const ras = G.rasante(est.pivs, geo.comprimento); if (ras.erro) return NaN;
    const z0 = ras.cota(d); if (!isFinite(z0)) return NaN;
    const ctx = fabricaContexto(est, geo)(d), sec = seccaoNo(est, ctx.pk);
    if (!sec) return z0 - 0.025 * Math.abs(o);
    const r = SG.calcularSeccao(sec, BLOCOS, z0, [[-500, z0], [500, z0]], ctx);
    const pts = r.cadeia.map((q) => [q.o, q.z]).sort((a, b) => a[0] - b[0]);
    const z = SG.cotaTerreno(pts, o);
    return isFinite(z) ? z : pts[o < 0 ? 0 : pts.length - 1][1];
  }

  async function carregarBlocos() {
    try { const d = await pedir("/api/topo/blocos"); lista = d.blocos || []; } catch (e) { lista = []; }
    // blocos com talude ("até ao terreno") sem o parâmetro da concordância: ganham-no (1 m; 0 = sem concordância)
    for (const b of lista) if ((b.passos || []).some((p) => p.tipo === "terreno") && !(b.parametros || []).some((p) => p.nome === "arredondamento"))
      (b.parametros ||= []).push({ nome: "arredondamento", valor: 1, unidade: "m" });
    BLOCOS = Object.fromEntries(lista.map((b) => [b.id, b]));
  }

  /* ================================================================ aplicar às transversais */
  function terrenoDe(t) { return (t.serieAtual || []).filter(Boolean).map((q) => [q[0] - t.esq, q[1]]); }
  function aplicar(P) {
    const est = window.ESTRADAS?.atual?.();
    P.volumes = null; P.avisosSeccao = [];
    if (!temSeccao(est) || !P.estrada || P.estrada.ras.erro) return;
    const avisos = new Set(), ctx = fabricaContexto(est, P.estrada.geo), rs = restricoes(est);
    for (const t of P.transv || []) {
      const z0 = P.estrada.ras.cota(t.pk), ter = terrenoDe(t), c = ctx(t.pk), sec = seccaoNo(est, c.pk);
      if (!isFinite(z0) || ter.length < 2 || !sec) { t.projeto = null; continue; }
      const r = aplicarRestricoes(SG.calcularSeccao(sec, BLOCOS, z0, ter, c), rs, t.pk, ter);
      if (!r) { t.projeto = null; continue; }   // dentro de uma rotunda ou ligação
      r.avisos.forEach((a) => avisos.add(a));
      t.projeto = r;
      t.serieRef = r.cadeia.map((q) => [q.o + t.esq, q.z]);
    }
    const com = (P.transv || []).filter((t) => t.projeto);
    P.volumes = com.length ? SG.volumes(secsVolumes(est, com.map((t) => ({ d: t.pk, areas: t.projeto.areas })), rs.excluir)) : null;
    P.avisosSeccao = [...avisos];
  }

  // secções para os volumes: onde a estrada é interrompida (rotunda, ligação) entram as secções das bocas e o troço
  // do meio não conta (as terras dessa zona são da rotunda ou da ligação)
  function secsVolumes(est, secs, excluir) {
    if (!excluir.length) return secs;
    const bocas = excluir.flatMap(([a, b]) => [[a, a - 0.01], [b, b + 0.01]]).filter(([, d]) => d > 0);
    let extra = [];
    try { extra = seccoesNos(est, bocas.map((q) => q[1])).map((s, k) => ({ ...s, d: bocas[k][0] })); } catch (e) { /* fica sem as bocas */ }
    const L = G.diretriz(est.pis, est.pk0).comprimento;
    const todas = [...secs, ...extra.filter((s) => s.areas && !s.semTerreno && s.d < L)].map((s) => ({ d: s.d, areas: s.areas })).sort((a, b) => a.d - b.d);
    return todas.map((s, k) => ({ ...s, quebra: k > 0 && excluir.some(([a, b]) => a < s.d - 1e-6 && b > todas[k - 1].d + 1e-6) }));
  }

  /* ================================================================ corredor (de 5 em 5 m) */
  // secções ao longo de uma estrada: posição real de cada ponto da secção, para a superfície e as linhas de planta
  function corredor(est, passo = 5) {
    if (!temSeccao(est)) return null;
    const geo = G.diretriz(est.pis, est.pk0); if (geo.erro) return null;
    const ctx = fabricaContexto(est, geo);
    const ras = G.rasante(est.pivs, geo.comprimento); if (ras.erro) return null;
    const larg = Math.max(est.esq || 0, est.dir || 0, 40);
    const geoT = AN.geometriaTransversais(null, passo, larg, larg, { pk0: est.pk0, comprimento: geo.comprimento,
      pos: (d) => G.avaliarDiretriz(geo.els, d) }) || [];
    const tt = AN.terrenoTin(), ix = tt.ix; if (!ix) return null;   // o terreno escolhido no gestor de superfícies
    const secs = [], rs = restricoes(est);
    for (const t of geoT) {
      const serie = AN.perfilTin(ix, tt.arestas, t.linha), z0 = ras.cota(t.pk);
      const ter = serie.filter(Boolean).map((q) => [q[0] - t.esq, q[1]]);
      const c = ctx(t.pk), sec = seccaoNo(est, c.pk);
      if (!isFinite(z0) || ter.length < 2 || !sec) continue;
      const r = aplicarRestricoes(SG.calcularSeccao(sec, BLOCOS, z0, ter, c), rs, t.pk, ter);
      if (!r) { secs.push({ d: t.pk, excluido: true }); continue; }      // corte: a malha não liga por cima dele
      const [a, b] = t.linha, W = t.esq + t.dir;
      const xy = (o) => { const f = (o + t.esq) / W; return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])]; };
      secs.push({ d: t.pk, pontos: r.cadeia.map((q) => ({ ...q, xy: xy(q.o) })), areas: r.areas });
    }
    // secções mesmo antes e depois de cada corte (rotundas, ligações): a malha chega à boca do ramo ou ao braço, sem folga
    const L = geo.comprimento, extra = [];
    for (const d of [...rs.excluir.flat(), ...rs.truncar.flatMap((t) => [t.d0, t.d1])])
      for (const e of [-0.01, 0.01]) if (d + e >= 0 && d + e <= L) extra.push(+(d + e).toFixed(4));
    if (extra.length) {
      try { for (const sc of seccoesNos(est, extra)) if (sc.excluido || sc.pontos?.length > 1) secs.push(sc); } catch (e) { /* fica sem as extra */ }
      secs.sort((a, b) => a.d - b.d);
    }
    return secs.map((sc) => (sc.excluido ? null : sc));
  }
  // liga secções vizinhas pelos pontos que têm em comum, contados a partir do eixo: assim a malha não falha onde
  // a forma muda (remate de uma ligação, valeta que só existe em escavação, muro só em aterro...)
  function malha(secs) {
    const pontos = [], tri = [];
    let ant = null;
    for (const s of secs) {
      if (!s) { ant = null; continue; }
      const base = pontos.length, ie = s.pontos.findIndex((q) => q.codigo === "EIXO"), n = s.pontos.length;
      s.pontos.forEach((q) => pontos.push([q.xy[0], q.xy[1], q.z]));
      if (ant) {
        const de = Math.max(-ant.ie, -ie), ate = Math.min(ant.n - 1 - ant.ie, n - 1 - ie);   // posições relativas comuns
        for (let r = de; r < ate; r++) {
          const a = ant.base + ant.ie + r, b = ant.base + ant.ie + r + 1, c = base + ie + r, d = base + ie + r + 1;
          tri.push([a, b, d], [a, d, c]);
        }
      }
      ant = { base, n, ie };
    }
    return { pontos, tri };
  }
  function superficieProjeto(id) {
    const est = (window.ESTRADAS?.lista?.() || []).find((e) => e.id === id) || (window.ESTRADAS?.atual?.()?.id === id ? window.ESTRADAS.atual() : null);
    const secs = corredor(est); if (!secs?.length) return null;
    const m = malha(secs);
    return { pontos: m.pontos.map((p, i) => [String(i), p[0] + S.ox, p[1] + S.oy, p[2]]), triangulos: m.tri };
  }
  function opcoesReferencia() {
    return (window.ESTRADAS?.lista?.() || []).filter(temSeccao).map((e) => ({ id: e.id, nome: IDIOMA.t("Projeto · ") + e.nome }));
  }
  // linhas da secção tipo ao longo da estrada (uma por código e posição), com os cortes das rotundas e das ligações:
  // secções de 2,5 em 2,5 m e mesmo antes/depois de cada corte (as linhas param no sítio exato); na boca de uma
  // ligação (troço truncado da principal) o bordo e o que está para fora dele interrompem-se (seguem pelas concordâncias).
  function linhasEstrada(est) {
    if (!temSeccao(est)) return [];
    const geo = G.diretriz(est.pis, est.pk0); if (geo.erro) return [];
    const rs = restricoes(est), L = geo.comprimento, ds = new Set([L]);
    for (let d = 0; d < L; d += 2.5) ds.add(+d.toFixed(3));
    for (const m of [...rs.excluir.flat(), ...rs.truncar.flatMap((t) => [t.d0, t.d1])])
      for (const e of [-0.01, 0.01]) { const d = m + e; if (d >= 0 && d <= L) ds.add(+d.toFixed(4)); }
    let secs = [];
    try { secs = seccoesNos(est, [...ds].sort((a, b) => a - b)); } catch (e) { return []; }
    const abertas = {}, linhas = [];
    secs.forEach((sc, n) => {
      if (!sc || sc.excluido || !sc.pontos) return;
      const tr = rs.truncar.filter((t) => sc.d >= t.d0 - 1e-6 && sc.d <= t.d1 + 1e-6);
      const ie = sc.pontos.findIndex((q) => q.codigo === "EIXO");
      sc.pontos.forEach((q, k) => {
        if (!q.codigo || q.codigo === "EIXO" || !q.xy) return;
        if (tr.some((t) => (t.lado === "esquerda" ? -1 : 1) * q.o > 1e-3)) return;   // a boca da ligação: esse lado abre-se todo (só fica o eixo)
        const ch = `${q.codigo}#${k - ie}`; let l = abertas[ch];
        if (!l || l.ultima !== n - 1) { l = abertas[ch] = { codigo: q.codigo, lado: Math.sign(k - ie), pts: [] }; linhas.push(l); }
        l.pts.push([q.xy[0], q.xy[1], q.z, sc.d]); l.ultima = n;
      });
    });
    return linhas.filter((l) => l.pts.length > 1).map(({ codigo, lado, pts }) => ({ codigo, lado, pts }));
  }

  function dadosDXF(abs) {
    const est = window.ESTRADAS?.atual?.(); if (!temSeccao(est)) return {};
    const secs = corredor(est) || [];
    // diagrama da sobreelevação (de 2 em 2 m) para a guitarra
    const geo = A.perfil?.estrada?.geo, fs = geo ? G.sobreelevacao(geo, est.sobre) : null;
    const sobre = fs ? Array.from({ length: Math.floor(geo.comprimento / 2) + 2 }, (_, k) => {
      const d = Math.min(geo.comprimento, k * 2), r = fs(d); return [d, r.esquerda, r.direita]; }) : null;
    // uma linha por código e posição na secção; corta-se onde o código falha (ex.: crista que passa a pé de talude)
    const linhas = linhasEstrada(est).map((l) => ({ codigo: l.codigo, pts: l.pts.map((p) => [...abs([p[0], p[1]]), p[2]]) }));
    const m = malha(secs);
    return {
      volumes: A.perfil?.volumes || null, sobre,
      linhas,
      faces: m.tri.map((t) => t.map((i) => [...abs([m.pontos[i][0], m.pontos[i][1]]), m.pontos[i][2]])),
    };
  }

  /* ================================================================ resumo no painel da estrada */
  function resumoPainel(caixa) {
    const est = window.ESTRADAS?.atual?.(); if (!est) return;
    const tr = seccoesDe(est), P = A.perfil;
    const nomeComp = (c) => (BLOCOS[c.bloco]?.nome || c.bloco) + (c.quando?.tipo === "corte" ? IDIOMA.t(" (escav.)") : c.quando?.tipo === "aterro" ? IDIOMA.t(" (aterro)") : "");
    const lado = (l) => (l || []).map(nomeComp).join(" › ") || "—";
    const v = P?.volumes?.[P.volumes.length - 1];
    const so = est.sobre || {}, geo = P?.estrada?.geo, curvas = geo?.curvas || [];
    caixa.innerHTML = `<h4>${IDIOMA.t("Secção tipo")}${tr.length > 1 ? ` <small>${IDIOMA.t("{tr} troços", { tr: tr.length })}</small>` : ""}</h4>
      ${tr.length ? tr.map((r, i) => `<p class="pe-nota" style="margin:0 0 4px">${tr.length > 1 ? `<b>${IDIOMA.t("Desde PK {desde}", { desde: AN.pk(r.desde) })}</b><br>` : ""}${IDIOMA.t("Direita: {d}", { d: escapar(lado(r.seccao.direita)) })}<br>
          ${IDIOMA.t("Esquerda: {e}", { e: escapar(r.seccao.simetrica ? IDIOMA.t("igual à direita") : lado(r.seccao.esquerda)) })}</p>`).join("")
        : `<p class="pe-nota" style="margin:0">${IDIOMA.t("Ainda sem secção tipo.")}</p>`}
      ${tr.length && !P?.ligar ? `<p class="pe-nota" style="color:var(--destaque)">${IDIOMA.t("Ligue as transversais (no painel do perfil) para ver o projeto e os volumes.")}</p>` : ""}
      ${v ? `<p style="margin:6px 0 0">Terraplenagem${Object.keys(v.vol_materiais || {}).length ? IDIOMA.t(" (ao leito do pavimento)") : ""}:
        <b>${IDIOMA.t("corte {vol_corte} m³", { vol_corte: milhar(v.vol_corte) })}</b> · <b>${IDIOMA.t("aterro {vol_aterro} m³", { vol_aterro: milhar(v.vol_aterro) })}</b>
        <span class="pe-nota">${IDIOMA.t("(áreas médias, {volumes} transversais)", { volumes: P.volumes.length })}</span></p>
        ${Object.keys(v.vol_materiais || {}).length ? `<p class="pe-nota" style="margin:4px 0 0">Camadas: ${Object.entries(v.vol_materiais)
          .map(([m, vol]) => `<span style="white-space:nowrap"><span style="display:inline-block;width:9px;height:9px;background:${corMaterial(m)};margin-right:3px"></span>${escapar(m)} <b>${milhar(vol)} m³</b></span>`).join(" · ")}</p>` : ""}` : ""}
      ${P?.avisosSeccao?.length ? `<div class="pe-avisos">${P.avisosSeccao.map((a) => `<div>${escapar(a)}</div>`).join("")}</div>` : ""}
      <div class="pe-acoes"><button id="pe-seccao">${tr.length ? IDIOMA.t("Editar a secção tipo…") : IDIOMA.t("Definir a secção tipo…")}</button>
        ${v ? `<button id="pe-volumes">${IDIOMA.t("Mapa de volumes (CSV)")}</button>` : ""}</div>
      <h4>${IDIOMA.t("Sobreelevação")} <small><label><input type="checkbox" id="so-ativa" ${so.ativa ? "checked" : ""}> ${IDIOMA.t("ligada")}</label></small></h4>
      ${so.ativa ? `<div class="pe-acoes" style="margin:0 0 6px;align-items:center">
          <label class="pe-nota">${IDIOMA.t("normal")} <input id="so-n" value="${so.n ?? 2.5}" style="width:44px"> %</label>
          <label class="pe-nota">V <input id="so-v" value="${so.V ?? 60}" style="width:44px"> ${IDIOMA.t("km/h")}</label>
          <label class="pe-nota">${IDIOMA.t("máx.")} <input id="so-emax" value="${so.emax ?? 7}" style="width:44px"> %</label>
          <button id="so-sugerir">${IDIOMA.t("Sugerir")}</button></div>
        <table><thead><tr><th>${IDIOMA.t("Curva")}</th><th>R</th><th>e (%)</th><th>${IDIOMA.t("Transição (m)")}</th></tr></thead><tbody>
        ${curvas.map((c) => { const q = so.curvas?.[c.pi] || {}; const sg = G.sugerirE(c.R, +so.V || 60, +so.n || 2.5, +so.emax || 7);
          return `<tr><td class="rot">PI${c.pi} ${c.lado === "esquerda" ? IDIOMA.t("esq|esquerda") : IDIOMA.t("dir|direita")}</td><td class="info">${fmt(c.R, 0)}${sg.abaixoDoMinimo ? ` <span title="${IDIOMA.t("Abaixo do raio mínimo para {n} km/h ({Rmin} m)", { n: so.V || 60, Rmin: fmt(sg.Rmin, 0) })}" style="color:#ff8a8a">⚠</span>` : ""}</td>
            <td><input data-so="${c.pi}:e" value="${q.e ?? ""}" placeholder="0"></td>
            <td><input data-so="${c.pi}:Lt" value="${q.Lt ?? ""}" placeholder="${c.Ls > 0 ? fmt(c.Ls, 1) + " (clotoide)" : "30"}"></td></tr>`; }).join("")
          || `<tr><td colspan="4" class="pe-nota">${IDIOMA.t("A diretriz ainda não tem curvas.")}</td></tr>`}</tbody></table>
        <p class="pe-nota">${IDIOMA.t("Rodam com a sobreelevação os componentes marcados “segue a sobreelevação” (as faixas, por defeito). “Sugerir” usa e = emax·Rmin/R: é só uma ajuda, a confirmar com a norma de traçado.")}</p>` : ""}`;
    $("#pe-seccao").onclick = () => abrirSeccao();
    const bv = $("#pe-volumes"); if (bv) bv.onclick = csvVolumes;
    // redesenhar só depois de o clique acabar (senão o resto do clique cai no botão que fica no mesmo sítio)
    const mudar = () => setTimeout(() => window.ESTRADAS.recalcular(), 0);
    $("#so-ativa").onchange = (e) => { est.sobre = { n: 2.5, V: 60, emax: 7, curvas: {}, ...(est.sobre || {}), ativa: e.target.checked }; mudar(); };
    if (!so.ativa) return;
    const num = (t) => parseFloat(String(t).replace(",", "."));
    for (const [id, k] of [["#so-n", "n"], ["#so-v", "V"], ["#so-emax", "emax"]]) $(id).onchange = (e) => { const v = num(e.target.value); if (v > 0) { est.sobre[k] = v; mudar(); } };
    caixa.querySelectorAll("[data-so]").forEach((inp) => inp.onchange = () => {
      const [pi, k] = inp.dataset.so.split(":"), v = num(inp.value);
      est.sobre.curvas ||= {}; est.sobre.curvas[pi] ||= {};
      if (isFinite(v) && v >= 0) est.sobre.curvas[pi][k] = v; else delete est.sobre.curvas[pi][k];
      mudar();
    });
    $("#so-sugerir").onclick = () => {
      est.sobre.curvas ||= {};
      for (const c of curvas) (est.sobre.curvas[c.pi] ||= {}).e = G.sugerirE(c.R, +est.sobre.V || 60, +est.sobre.n || 2.5, +est.sobre.emax || 7).e;
      mudar(); mensagem(IDIOMA.t("Sobreelevação sugerida para todas as curvas. Confirme os valores com a norma de traçado."));
    };
  }
  function csvVolumes() {
    const P = A.perfil, est = window.ESTRADAS.atual(); if (!P?.volumes) return;
    const n = (v) => v.toFixed(3).replace(".", ",");
    const mats = [...new Set(P.volumes.flatMap((r) => Object.keys(r.vol_materiais || {})))];
    const linhas = ["pk;area_corte;area_aterro;volume_corte_acumulado;volume_aterro_acumulado" + mats.map((m) => `;area ${m};volume ${m} acumulado`).join(""),
      ...P.volumes.map((r) => [AN.pk(r.d + est.pk0), n(r.corte), n(r.aterro), n(r.vol_corte), n(r.vol_aterro),
        ...mats.flatMap((m) => [n(r.materiais?.[m] || 0), n(r.vol_materiais?.[m] || 0)])].join(";"))];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([linhas.join("\r\n") + "\r\n"], { type: "text/csv" }));
    a.download = `${S.nome || "superficie"}_${est.nome}_volumes.csv`.replace(/[^\w\-. ]+/g, "_"); a.click(); URL.revokeObjectURL(a.href);
    mensagem(IDIOMA.t("Mapa de volumes exportado (separado por ponto e vírgula, abre no Excel)."));
  }

  /* ================================================================ janela da secção e dos blocos */
  const css = document.createElement("style");
  css.textContent = `
  #modal-seccao { position: fixed; inset: 0; z-index: 50; background: rgba(0,0,0,.55); display: flex; align-items: center; justify-content: center; }
  #modal-seccao[hidden] { display: none !important; }
  #modal-seccao .caixa { width: min(1180px, 96vw); height: min(780px, 94vh); background: var(--painel, #1c2126); border: 1px solid var(--linha);
    border-radius: 10px; display: flex; flex-direction: column; font-size: 13px; }
  #modal-seccao header, #modal-seccao footer { display: flex; gap: 8px; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--linha); }
  #modal-seccao footer { border-bottom: 0; border-top: 1px solid var(--linha); }
  #modal-seccao header strong { font-size: 15px; margin-right: auto; }
  #modal-seccao .corpo { flex: 1; display: grid; grid-template-columns: 470px 1fr; min-height: 0; }
  #modal-seccao .esq { overflow-y: auto; padding: 10px 14px; border-right: 1px solid var(--linha); }
  #modal-seccao .dir { display: flex; flex-direction: column; min-height: 0; padding: 10px 14px; gap: 6px; }
  #modal-seccao canvas { flex: 1; width: 100%; min-height: 0; background: #12161a; border-radius: 6px; }
  #modal-seccao h4 { margin: 12px 0 6px; color: var(--destaque); font-size: 13px; }
  #modal-seccao input, #modal-seccao select, #modal-seccao textarea { font: inherit; color: var(--texto); background: #12161a;
    border: 1px solid var(--linha); border-radius: 3px; padding: 3px 5px; }
  #modal-seccao .comp { background: #12161a; border: 1px solid var(--linha); border-radius: 6px; padding: 6px 8px; margin-bottom: 6px; }
  #modal-seccao .comp .topo { display: flex; gap: 6px; align-items: center; }
  #modal-seccao .comp .topo select { flex: 1; }
  #modal-seccao .comp .params { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 4px 8px; margin-top: 6px; }
  #modal-seccao .comp .params label { color: var(--suave); font-size: 12px; display: flex; flex-direction: column; gap: 2px; }
  #modal-seccao .comp .params input { width: 100%; }
  #modal-seccao button { font-size: 12px; padding: 3px 9px; }
  #modal-seccao button.x { color: #ff8a8a; padding: 2px 7px; }
  #modal-seccao .nota { color: var(--suave); font-size: 12px; margin: 4px 0; }
  #modal-seccao .avisos { color: #FF8A8A; font-size: 12px; }
  #modal-seccao table { width: 100%; border-collapse: collapse; }
  #modal-seccao td, #modal-seccao th { padding: 2px 3px; text-align: left; }
  #modal-seccao th { color: var(--suave); font-weight: 500; font-size: 12px; }
  #modal-seccao td input, #modal-seccao td select { width: 100%; }
  #modal-seccao .lista-blocos { display: flex; flex-direction: column; gap: 3px; margin-bottom: 8px; max-height: 190px; overflow-y: auto; }
  #modal-seccao .lista-blocos button { text-align: left; font-size: 13px; }
  #modal-seccao .lista-blocos button[aria-pressed=true] { border-color: var(--destaque); color: var(--destaque); }
  #modal-seccao textarea { width: 100%; resize: vertical; font-family: Consolas, monospace; font-size: 12px; }
  #modal-seccao .cond { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-top: 6px; color: var(--suave); font-size: 12px; }
  #modal-seccao .cond input:not([type=checkbox]) { width: 52px; }
  #modal-seccao .cond label { display: flex; gap: 4px; align-items: center; margin-left: auto; }
  #modal-seccao table.vars { margin-top: 6px; }
  #modal-seccao table.vars input { width: 72px; }
  #modal-seccao .mini-var { margin-top: 6px; font-size: 11px; padding: 1px 7px; }
  #modal-seccao .trocos { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; margin-bottom: 8px; }
  #modal-seccao .trocos button[aria-pressed=true] { border-color: var(--destaque); color: var(--destaque); }`;
  document.head.appendChild(css);
  const modal = document.createElement("div");
  modal.id = "modal-seccao"; modal.hidden = true;
  modal.setAttribute("role", "dialog"); modal.setAttribute("aria-modal", "true");
  modal.innerHTML = `<div class="caixa"><header><strong id="sec-titulo">${IDIOMA.t("Secção tipo")}</strong><button id="sec-fechar" aria-label="${IDIOMA.t("Fechar")}">✕</button></header>
    <div class="corpo"><div class="esq" id="sec-esq"></div>
      <div class="dir"><canvas id="sec-cv"></canvas><div id="sec-legenda" class="nota"></div><div id="sec-avisos" class="avisos"></div></div></div>
    <footer id="sec-rodape"></footer></div>`;
  document.body.appendChild(modal);
  // na janela e não no modal: refazer o conteúdo tira o foco de lá e o Esc deixava de chegar
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && !modal.hidden && !document.querySelector("dialog[open]")) { e.preventDefault(); e.stopPropagation(); pedirFechar(); } }, true);

  let edSec = null;       // secção do troço em edição (é edTrocos[troco].seccao)
  let edTrocos = null, troco = 0;
  let modo = "seccao";    // "seccao" | "blocos"
  let edBlocos = null, blocoSel = 0, terrenoTeste = "abaixo";

  async function abrirSeccao() {
    const est = window.ESTRADAS?.atual?.(); if (!est) return;
    await carregarBlocos();
    edTrocos = structuredClone(seccoesDe(est));
    if (!edTrocos.length) edTrocos = [{ desde: est.pk0 || 0, seccao: SECCAO_PADRAO() }];
    edTrocos.sort((a, b) => a.desde - b.desde);
    // começa no troço da transversal que está à vista
    const t = A.perfil?.transv?.[A.perfil.vista];
    troco = t ? Math.max(0, edTrocos.findIndex((r) => r === SG.seccaoEm(edTrocos, t.pk + (est.pk0 || 0)))) : 0;
    edSec = edTrocos[troco].seccao;
    trocosAntes = JSON.stringify(edTrocos);
    modo = "seccao"; modal.hidden = false; desenharModal();
    $("#sec-fechar").focus();
  }
  function fecharModal() { modal.hidden = true; }
  // Esc e ✕: com mudanças por aplicar, pergunta o que fazer com elas em vez de as perder
  let trocosAntes = "";
  const FICAR = { cancelar: IDIOMA.t("Continuar a editar") };
  async function largarBlocos() {   // true: pode sair dos blocos
    if (JSON.stringify(edBlocos) === JSON.stringify(lista)) return true;
    const r = await window.ESCOLHA(IDIOMA.t("A biblioteca de blocos tem mudanças por guardar."), [{ valor: "guardar", rot: IDIOMA.t("Guardar a biblioteca"), principal: true }, { valor: "largar", rot: IDIOMA.t("Descartar") }], FICAR);
    return r === "guardar" ? guardarBlocos() : r === "largar";
  }
  async function pedirFechar() {
    if (document.querySelector("dialog[open]")) return;
    if (modo === "blocos" && !(await largarBlocos())) return;
    if (JSON.stringify(edTrocos) !== trocosAntes) {
      const r = await window.ESCOLHA(IDIOMA.t("A secção tipo tem mudanças por aplicar à estrada."), [{ valor: "aplicar", rot: IDIOMA.t("Aplicar à estrada"), principal: true }, { valor: "largar", rot: IDIOMA.t("Descartar") }], FICAR);
      if (!r) return;
      if (r === "aplicar") { if (modo !== "seccao") { modo = "seccao"; desenharModal(); } $("#sec-aplicar").click(); return; }
    }
    fecharModal();
  }
  async function guardarBlocos() {
    try {
      await pedir("/api/topo/blocos", { blocos: edBlocos });
      lista = structuredClone(edBlocos); BLOCOS = Object.fromEntries(lista.map((x) => [x.id, x]));
      mensagem(IDIOMA.t("Biblioteca de blocos guardada.")); window.ESTRADAS?.recalcular?.(); return true;
    } catch (e) { mensagem(IDIOMA.t("Não foi possível guardar: ") + e.message, true); return false; }
  }
  $("#sec-fechar").onclick = pedirFechar;

  function desenharModal() {
    if (modo === "seccao") desenharEditorSeccao(); else desenharEditorBlocos();
    previa();
  }

  /* -- editor da secção */
  function htmlComp(lado, c, i, n) {
    const b = BLOCOS[c.bloco];
    return `<div class="comp"><div class="topo">
        <select data-comp="${lado}:${i}" aria-label="${IDIOMA.t("Bloco")}">${lista.map((x) => `<option value="${escapar(x.id)}" ${x.id === c.bloco ? "selected" : ""}>${escapar(x.nome)}</option>`).join("")}
          ${b ? "" : `<option selected value="${escapar(c.bloco)}">${IDIOMA.t("(não existe: {bloco})", { bloco: escapar(c.bloco) })}</option>`}</select>
        <button data-sobe="${lado}:${i}" ${i === 0 ? "disabled" : ""} aria-label="${IDIOMA.t("Subir")}">▲</button>
        <button data-desce="${lado}:${i}" ${i === n - 1 ? "disabled" : ""} aria-label="${IDIOMA.t("Descer")}">▼</button>
        <button class="x" data-tira="${lado}:${i}" aria-label="${IDIOMA.t("Tirar")}">✕</button></div>
      ${b?.parametros?.length ? `<div class="params">${b.parametros.map((p) => `<label>${escapar(p.nome)}${p.unidade ? ` (${escapar(p.unidade)})` : ""}
        <input data-par="${lado}:${i}:${escapar(p.nome)}" value="${c.valores?.[p.nome] ?? ""}" placeholder="${p.valor}"></label>`).join("")}</div>` : ""}
      <div class="cond">
        <select data-quando="${lado}:${i}" aria-label="${IDIOMA.t("Quando entra este componente")}">
          <option value="sempre" ${!c.quando?.tipo || c.quando.tipo === "sempre" ? "selected" : ""}>${IDIOMA.t("Sempre")}</option>
          <option value="corte" ${c.quando?.tipo === "corte" ? "selected" : ""}>${IDIOMA.t("Só em escavação")}</option>
          <option value="aterro" ${c.quando?.tipo === "aterro" ? "selected" : ""}>${IDIOMA.t("Só em aterro")}</option></select>
        ${c.quando?.tipo && c.quando.tipo !== "sempre" ? `<span>${IDIOMA.t("com altura de")}</span><input data-qmin="${lado}:${i}" value="${c.quando.min ?? ""}" placeholder="0" aria-label="${IDIOMA.t("altura mínima")}">
          <span>${IDIOMA.t("a|intervalo de valores")}</span><input data-qmax="${lado}:${i}" value="${c.quando.max ?? ""}" placeholder="∞" aria-label="${IDIOMA.t("altura máxima")}"><span>m</span>` : ""}
        ${b?.parametros?.some((p) => p.nome === "inclinacao") ? `<label><input type="checkbox" data-sobre="${lado}:${i}" ${c.sobre ? "checked" : ""}> ${IDIOMA.t("segue a sobreelevação")}</label>` : ""}
      </div>
      ${(c.variacoes || []).length ? `<table class="vars"><thead><tr><th>${IDIOMA.t("Variação")}</th><th>${IDIOMA.t("do PK")}</th><th>${IDIOMA.t("ao PK")}</th><th>${IDIOMA.t("passa a")}</th><th></th></tr></thead><tbody>
        ${c.variacoes.map((v, k) => `<tr><td><select data-var="${lado}:${i}:${k}:param">${(b?.parametros || []).map((p) => `<option ${p.nome === v.param ? "selected" : ""}>${escapar(p.nome)}</option>`).join("")}</select></td>
          <td><input data-var="${lado}:${i}:${k}:pk_ini" value="${v.pk_ini}"></td><td><input data-var="${lado}:${i}:${k}:pk_fim" value="${v.pk_fim}"></td>
          <td><input data-var="${lado}:${i}:${k}:valor" value="${v.valor}"></td><td><button class="x" data-var-tira="${lado}:${i}:${k}">✕</button></td></tr>`).join("")}</tbody></table>` : ""}
      ${b?.parametros?.length ? `<button class="mini-var" data-var-mais="${lado}:${i}">${IDIOMA.t("+ Variação ao longo da estrada")}</button>` : ""}</div>`;
  }
  function desenharEditorSeccao() {
    const est = window.ESTRADAS.atual();
    $("#sec-titulo").textContent = IDIOMA.t("Secção tipo · {nome}", { nome: est.nome });
    const ladoHtml = (lado, titulo) => `<h4>${titulo} <span class="nota">${IDIOMA.t("(do eixo para fora)")}</span></h4>
      ${(edSec[lado] || []).map((c, i, arr) => htmlComp(lado, c, i, arr.length)).join("") || `<p class="nota">${IDIOMA.t("Sem componentes.")}</p>`}
      <button data-mais="${lado}">${IDIOMA.t("+ Componente")}</button>`;
    const r = edTrocos[troco];
    $("#sec-esq").innerHTML = `<h4 style="margin-top:0">${IDIOMA.t("Troços da estrada")} <span class="nota">${IDIOMA.t("(cada um com a sua secção, a partir do PK indicado)")}</span></h4>
      <div class="trocos">${edTrocos.map((x, k) => `<button data-troco="${k}" aria-pressed="${k === troco}">${k === 0 ? IDIOMA.t("Início") : "PK " + AN.pk(x.desde)}</button>`).join("")}
        <button id="tr-novo" title="${IDIOMA.t("Novo troço a partir de um PK, com uma cópia desta secção")}">${IDIOMA.t("+ Troço")}</button></div>
      ${troco > 0 ? `<div class="cond" style="margin-bottom:8px"><span>${IDIOMA.t("Este troço começa no PK")}</span><input id="tr-desde" value="${r.desde}" style="width:90px">
        <button class="x" id="tr-apagar">${IDIOMA.t("Apagar troço")}</button></div>` : ""}
      <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="sec-sim" ${edSec.simetrica ? "checked" : ""}> ${IDIOMA.t("Simétrica (o lado esquerdo é igual ao direito)")}</label>
      ${ladoHtml("direita", IDIOMA.t("Lado direito"))}${edSec.simetrica ? "" : ladoHtml("esquerda", IDIOMA.t("Lado esquerdo"))}
      <p class="nota" style="margin-top:12px">${IDIOMA.t("Os parâmetros em branco usam o valor do bloco. Um talude ou um muro de suporte acabam no terreno; o que vier depois deles continua a partir daí. A condição (escavação ou aterro) vê-se no ponto onde o componente se liga: se não se cumprir, o componente é saltado e o seguinte liga-se no mesmo ponto (ex.: muro em aterro acima de 3 m e, a seguir, talude). As variações mudam um parâmetro de forma linear entre dois PK (alargamentos, valetas que crescem…).")}</p>`;
    $("#sec-rodape").innerHTML = `<button id="sec-blocos">${IDIOMA.t("Editar blocos…")}</button><span style="margin-left:auto"></span>
      <button id="sec-cancelar">${IDIOMA.t("Cancelar")}</button><button class="principal" id="sec-aplicar">${IDIOMA.t("Aplicar à estrada")}</button>`;
    const parte = (s) => { const [l, i, ...r] = s.split(":"); return [l, +i, r.join(":")]; };
    modal.querySelectorAll("[data-troco]").forEach((b) => b.onclick = () => { troco = +b.dataset.troco; edSec = edTrocos[troco].seccao; desenharModal(); });
    $("#tr-novo").onclick = async () => {
      const t = A.perfil?.transv?.[A.perfil.vista], pk0 = window.ESTRADAS.atual().pk0 || 0;
      const sugerido = t ? t.pk + pk0 : Math.round((edTrocos[edTrocos.length - 1].desde + 100) * 100) / 100;
      const v = parseFloat(String(await window.PEDIR.um(IDIOMA.t("O novo troço começa em que PK? (em metros, ex.: 1250)"), sugerido, { tipo: "numero" }) || "").replace(",", "."));
      if (!isFinite(v)) return;
      if (edTrocos.some((x) => Math.abs(x.desde - v) < 0.01)) { mensagem(IDIOMA.t("Já existe um troço nesse PK."), true); return; }
      edTrocos.push({ desde: v, seccao: structuredClone(edSec) }); edTrocos.sort((a, b) => a.desde - b.desde);
      troco = edTrocos.findIndex((x) => x.desde === v); edSec = edTrocos[troco].seccao; desenharModal();
    };
    const td = $("#tr-desde");
    if (td) td.onchange = () => { const v = parseFloat(td.value.replace(",", ".")); if (isFinite(v)) { const atual = edTrocos[troco]; atual.desde = v; edTrocos.sort((a, b) => a.desde - b.desde); troco = edTrocos.indexOf(atual); } desenharModal(); };
    const ta = $("#tr-apagar");
    if (ta) ta.onclick = () => { if (confirm(IDIOMA.t("Apagar este troço? A secção do troço anterior passa a valer até ao seguinte."))) { edTrocos.splice(troco, 1); troco = Math.max(0, troco - 1); edSec = edTrocos[troco].seccao; desenharModal(); } };
    $("#sec-sim").onchange = (e) => { edSec.simetrica = e.target.checked; if (!edSec.simetrica && !edSec.esquerda?.length) edSec.esquerda = structuredClone(edSec.direita); desenharModal(); };
    modal.querySelectorAll("[data-comp]").forEach((s) => s.onchange = () => { const [l, i] = parte(s.dataset.comp); edSec[l][i] = { bloco: s.value, valores: {} }; desenharModal(); });
    modal.querySelectorAll("[data-par]").forEach((inp) => inp.oninput = () => {
      const [l, i, nome] = parte(inp.dataset.par), v = parseFloat(inp.value.replace(",", "."));
      const c = edSec[l][i]; c.valores ||= {};
      if (inp.value.trim() === "" || !isFinite(v)) delete c.valores[nome]; else c.valores[nome] = v;
      previa();
    });
    modal.querySelectorAll("[data-quando]").forEach((s) => s.onchange = () => { const [l, i] = parte(s.dataset.quando); edSec[l][i].quando = s.value === "sempre" ? null : { tipo: s.value, ...(edSec[l][i].quando || {}), tipo: s.value }; desenharModal(); });
    const numOu = (t) => { const v = parseFloat(String(t).replace(",", ".")); return isFinite(v) ? v : null; };
    modal.querySelectorAll("[data-qmin]").forEach((inp) => inp.oninput = () => { const [l, i] = parte(inp.dataset.qmin); edSec[l][i].quando.min = numOu(inp.value); previa(); });
    modal.querySelectorAll("[data-qmax]").forEach((inp) => inp.oninput = () => { const [l, i] = parte(inp.dataset.qmax); edSec[l][i].quando.max = numOu(inp.value); previa(); });
    modal.querySelectorAll("[data-sobre]").forEach((cb) => cb.onchange = () => { const [l, i] = parte(cb.dataset.sobre); edSec[l][i].sobre = cb.checked; previa(); });
    modal.querySelectorAll("[data-var]").forEach((inp) => {
      const ev = inp.tagName === "SELECT" ? "onchange" : "oninput";
      inp[ev] = () => { const [l, i, k, campo] = inp.dataset.var.split(":"); const v = edSec[l][+i].variacoes[+k];
        v[campo] = campo === "param" ? inp.value : numOu(inp.value); previa(); };
    });
    modal.querySelectorAll("[data-var-tira]").forEach((b) => b.onclick = () => { const [l, i, k] = b.dataset.varTira.split(":"); edSec[l][+i].variacoes.splice(+k, 1); desenharModal(); });
    modal.querySelectorAll("[data-var-mais]").forEach((b) => b.onclick = () => {
      const [l, i] = parte(b.dataset.varMais), c = edSec[l][i], bl = BLOCOS[c.bloco], est = window.ESTRADAS.atual();
      const ini = Math.round(edTrocos[troco].desde + 20), p = bl.parametros.find((q) => q.nome === "largura") || bl.parametros[0];
      (c.variacoes ||= []).push({ param: p.nome, pk_ini: ini, pk_fim: ini + 40, valor: +(c.valores?.[p.nome] ?? p.valor) + 1 });
      desenharModal();
    });
    modal.querySelectorAll("[data-sobe]").forEach((b) => b.onclick = () => { const [l, i] = parte(b.dataset.sobe); [edSec[l][i - 1], edSec[l][i]] = [edSec[l][i], edSec[l][i - 1]]; desenharModal(); });
    modal.querySelectorAll("[data-desce]").forEach((b) => b.onclick = () => { const [l, i] = parte(b.dataset.desce); [edSec[l][i + 1], edSec[l][i]] = [edSec[l][i], edSec[l][i + 1]]; desenharModal(); });
    modal.querySelectorAll("[data-tira]").forEach((b) => b.onclick = () => { const [l, i] = parte(b.dataset.tira); edSec[l].splice(i, 1); desenharModal(); });
    modal.querySelectorAll("[data-mais]").forEach((b) => b.onclick = () => { (edSec[b.dataset.mais] ||= []).push({ bloco: lista[0]?.id || "faixa", valores: {} }); desenharModal(); });
    $("#sec-blocos").onclick = () => { modo = "blocos"; edBlocos = structuredClone(lista); blocoSel = 0; desenharModal(); };
    $("#sec-cancelar").onclick = fecharModal;
    $("#sec-aplicar").onclick = () => {
      const est = window.ESTRADAS.atual();
      est.seccoes = structuredClone(edTrocos); delete est.seccao;
      if (!A.perfil?.ligar) {   // sem transversais não há projeto nem volumes
        $("#tr-ligar").checked = true; $("#tr-esp").value = est.esp || 20;
        $("#tr-esq").value = Math.max(+$("#tr-esq").value || 0, 30); $("#tr-dir").value = Math.max(+$("#tr-dir").value || 0, 30);
      }
      AN.lerOpcoesTransversais(est);
      fecharModal(); window.ESTRADAS.recalcular();
      AN.preencherReferencias();
      mensagem(IDIOMA.t("Secção tipo aplicada. Veja as transversais no painel do perfil (◀ ▶) e os volumes no painel da estrada."));
    };
  }

  /* -- editor de blocos */
  const ROTULOS_PASSO = { fixo: ["dx", "dy"], inclinacao: [IDIOMA.t("largura"), IDIOMA.t("inclinação %")], terreno: [IDIOMA.t("corte H:V"), IDIOMA.t("aterro H:V")] };
  function desenharEditorBlocos() {
    $("#sec-titulo").textContent = IDIOMA.t("Blocos da secção tipo (biblioteca)");
    const b = edBlocos[blocoSel];
    $("#sec-esq").innerHTML = `<div class="lista-blocos">${edBlocos.map((x, i) => `<button data-bsel="${i}" aria-pressed="${i === blocoSel}">${escapar(x.nome)}</button>`).join("")}</div>
      <div style="display:flex;gap:6px"><button id="b-novo">${IDIOMA.t("Novo bloco")}</button><button id="b-dup" ${b ? "" : "disabled"}>${IDIOMA.t("Duplicar")}</button>
        <button class="x" id="b-apagar" ${b ? "" : "disabled"}>${IDIOMA.t("Apagar")}</button></div>
      ${b ? `<h4>${IDIOMA.t("Bloco")}</h4>
      <table><tr><td style="width:90px">${IDIOMA.t("Nome")}</td><td><input id="b-nome" value="${escapar(b.nome)}"></td></tr>
        <tr><td>${IDIOMA.t("Descrição")}</td><td><input id="b-desc" value="${escapar(b.descricao || "")}"></td></tr></table>
      <h4>${IDIOMA.t("Parâmetros")}</h4>
      <table><thead><tr><th>${IDIOMA.t("Nome")}</th><th>${IDIOMA.t("Valor")}</th><th>${IDIOMA.t("Unidade")}</th><th></th></tr></thead><tbody>
        ${b.parametros.map((p, i) => `<tr><td><input data-bp="${i}:nome" value="${escapar(p.nome)}"></td><td><input data-bp="${i}:valor" value="${p.valor}"></td>
          <td><input data-bp="${i}:unidade" value="${escapar(p.unidade || "")}" style="width:60px"></td><td><button class="x" data-bp-tira="${i}">✕</button></td></tr>`).join("")}
      </tbody></table><button id="bp-mais">${IDIOMA.t("+ Parâmetro")}</button>
      <h4>${IDIOMA.t("Passos")} <span class="nota">${IDIOMA.t("(a partir do ponto de ligação, para a direita)")}</span></h4>
      <table><thead><tr><th>${IDIOMA.t("Tipo")}</th><th>${IDIOMA.t("Valor 1")}</th><th>${IDIOMA.t("Valor 2")}</th><th>${IDIOMA.t("Código")}</th><th></th></tr></thead><tbody>
        ${b.passos.map((q, i) => `<tr><td><select data-bq="${i}:tipo">${Object.keys(ROTULOS_PASSO).map((t) => `<option value="${t}" ${t === q.tipo ? "selected" : ""}>${{ fixo: IDIOMA.t("fixo (dx, dy)"), inclinacao: IDIOMA.t("largura e %"), terreno: IDIOMA.t("até ao terreno") }[t]}</option>`).join("")}</select></td>
          <td><input data-bq="${i}:a" value="${escapar(q.a)}" title="${ROTULOS_PASSO[q.tipo][0]}" placeholder="${ROTULOS_PASSO[q.tipo][0]}"></td>
          <td><input data-bq="${i}:b" value="${escapar(q.b)}" title="${ROTULOS_PASSO[q.tipo][1]}" placeholder="${ROTULOS_PASSO[q.tipo][1]}"></td>
          <td><input data-bq="${i}:codigo" value="${escapar(q.codigo || "")}" style="width:110px"></td>
          <td style="white-space:nowrap"><button data-bq-sobe="${i}" ${i ? "" : "disabled"}>▲</button><button class="x" data-bq-tira="${i}">✕</button></td></tr>`).join("")}
      </tbody></table><button id="bq-mais">${IDIOMA.t("+ Passo")}</button>
      <p class="nota">${IDIOMA.t("Valores aceitam expressões com os parâmetros (ex.: <code>profundidade*talude</code>, <code>-altura</code>). “Até ao terreno”: talude de corte e de aterro em H:V; 0 é vertical (muro). O código dá nome ao ponto e vira linha na planta.")}</p>
      <h4>${IDIOMA.t("Camadas do pavimento")} <span class="nota">${IDIOMA.t("(por baixo da superfície do bloco, de cima para baixo)")}</span></h4>
      <table><thead><tr><th>${IDIOMA.t("Material")}</th><th>${IDIOMA.t("Espessura (m)")}</th><th></th></tr></thead><tbody>
        ${(b.camadas || []).map((c, i) => `<tr><td><input data-bk="${i}:material" value="${escapar(c.material)}"></td>
          <td><input data-bk="${i}:espessura" value="${escapar(c.espessura)}" placeholder="${IDIOMA.t("ex.: esp_base ou 0,20")}"></td>
          <td style="white-space:nowrap"><button data-bk-sobe="${i}" ${i ? "" : "disabled"}>▲</button><button class="x" data-bk-tira="${i}">✕</button></td></tr>`).join("")}
      </tbody></table><button id="bk-mais">${IDIOMA.t("+ Camada")}</button>
      <p class="nota">${IDIOMA.t("As camadas não entram nos troços verticais (lancil) nem nos taludes. A espessura aceita parâmetros: assim muda-se por componente na secção tipo. Os volumes de terraplenagem passam a medir-se até ao leito (o fundo das camadas) e cada material tem o seu volume.")}</p>
      <h4>${IDIOMA.t("Contornos")} <span class="nota">${IDIOMA.t("(estruturas: só se desenham)")}</span></h4>
      ${(b.contornos || []).map((c, i) => `<div class="comp"><div class="topo"><input data-bc="${i}:nome" value="${escapar(c.nome || "")}" placeholder="${IDIOMA.t("nome")}">
          <button class="x" data-bc-tira="${i}">✕</button></div>
        <textarea data-bc="${i}:pontos" rows="2">${escapar(c.pontos || "")}</textarea></div>`).join("")}
      <button id="bc-mais">${IDIOMA.t("+ Contorno")}</button>
      <p class="nota">${IDIOMA.t("Pontos “x;y” separados por “{barra}”, a partir do ponto de ligação. Além dos parâmetros, pode usar W (a largura que o bloco ganhou), SUBIDA e DESCIDA (o quanto subiu ou desceu até ao terreno, sempre ≥ 0) e H (= DESCIDA − SUBIDA).", { barra: "|" })}</p>` : ""}`;
    $("#sec-rodape").innerHTML = `<button id="b-voltar">${IDIOMA.t("◀ Voltar à secção")}</button>
      <label style="margin-left:12px;color:var(--suave)">${IDIOMA.t("Testar com o terreno")}
        <select id="b-terreno"><option value="abaixo" ${terrenoTeste === "abaixo" ? "selected" : ""}>${IDIOMA.t("abaixo (aterro)")}</option><option value="acima" ${terrenoTeste === "acima" ? "selected" : ""}>${IDIOMA.t("acima (corte)")}</option></select></label>
      <span style="margin-left:auto"></span><button id="b-repor">${IDIOMA.t("Repor blocos padrão")}</button><button class="principal" id="b-guardar">${IDIOMA.t("Guardar a biblioteca")}</button>`;
    modal.querySelectorAll("[data-bsel]").forEach((x) => x.onclick = () => { blocoSel = +x.dataset.bsel; desenharModal(); });
    $("#b-novo").onclick = () => { edBlocos.push({ id: "bloco_" + Date.now().toString(36), nome: IDIOMA.t("Novo bloco"), descricao: "", parametros: [{ nome: "largura", valor: 1, unidade: "m" }],
      passos: [{ tipo: "inclinacao", a: "largura", b: "-2", codigo: "" }], contornos: [] }); blocoSel = edBlocos.length - 1; desenharModal(); };
    $("#b-voltar").onclick = async () => { if (!(await largarBlocos())) return; modo = "seccao"; desenharModal(); };
    $("#b-terreno").onchange = (e) => { terrenoTeste = e.target.value; previa(); };
    $("#b-repor").onclick = async () => {
      if (!confirm(IDIOMA.t("Repor os blocos padrão? A biblioteca atual fica numa cópia .bak."))) return;
      try { const d = await pedir("/api/topo/blocos/repor", {}); lista = d.blocos; BLOCOS = Object.fromEntries(lista.map((x) => [x.id, x])); edBlocos = structuredClone(lista); blocoSel = 0; desenharModal(); mensagem(IDIOMA.t("Blocos padrão repostos.")); }
      catch (e) { mensagem(e.message, true); }
    };
    $("#b-guardar").onclick = guardarBlocos;
    if (!b) return;
    $("#b-dup").onclick = () => { const c = structuredClone(b); c.id = "bloco_" + Date.now().toString(36); c.nome += IDIOMA.t(" (cópia)"); edBlocos.splice(blocoSel + 1, 0, c); blocoSel++; desenharModal(); };
    $("#b-apagar").onclick = () => { if (confirm(IDIOMA.t("Apagar o bloco “{nome}”? As secções que o usam deixam de o ter.", { nome: b.nome }))) { edBlocos.splice(blocoSel, 1); blocoSel = Math.max(0, blocoSel - 1); desenharModal(); } };
    $("#b-nome").oninput = (e) => { b.nome = e.target.value; };
    $("#b-nome").onchange = () => desenharModal();
    $("#b-desc").oninput = (e) => { b.descricao = e.target.value; };
    modal.querySelectorAll("[data-bp]").forEach((inp) => inp.oninput = () => {
      const [i, c] = inp.dataset.bp.split(":"); b.parametros[+i][c] = c === "valor" ? parseFloat(inp.value.replace(",", ".")) || 0 : inp.value.trim(); previa();
    });
    modal.querySelectorAll("[data-bp-tira]").forEach((x) => x.onclick = () => { b.parametros.splice(+x.dataset.bpTira, 1); desenharModal(); });
    $("#bp-mais").onclick = () => { b.parametros.push({ nome: "novo", valor: 0, unidade: "m" }); desenharModal(); };
    modal.querySelectorAll("[data-bq]").forEach((inp) => {
      const ev = inp.tagName === "SELECT" ? "onchange" : "oninput";
      inp[ev] = () => { const [i, c] = inp.dataset.bq.split(":"); b.passos[+i][c] = inp.value; if (c === "tipo") desenharModal(); else previa(); };
    });
    modal.querySelectorAll("[data-bq-sobe]").forEach((x) => x.onclick = () => { const i = +x.dataset.bqSobe; [b.passos[i - 1], b.passos[i]] = [b.passos[i], b.passos[i - 1]]; desenharModal(); });
    modal.querySelectorAll("[data-bq-tira]").forEach((x) => x.onclick = () => { b.passos.splice(+x.dataset.bqTira, 1); desenharModal(); });
    $("#bq-mais").onclick = () => { b.passos.push({ tipo: "fixo", a: "1", b: "0", codigo: "" }); desenharModal(); };
    modal.querySelectorAll("[data-bk]").forEach((inp) => inp.oninput = () => { const [i, c] = inp.dataset.bk.split(":"); b.camadas[+i][c] = inp.value; previa(); });
    modal.querySelectorAll("[data-bk-tira]").forEach((x) => x.onclick = () => { b.camadas.splice(+x.dataset.bkTira, 1); desenharModal(); });
    modal.querySelectorAll("[data-bk-sobe]").forEach((x) => x.onclick = () => { const i = +x.dataset.bkSobe; [b.camadas[i - 1], b.camadas[i]] = [b.camadas[i], b.camadas[i - 1]]; desenharModal(); });
    $("#bk-mais").onclick = () => { (b.camadas ||= []).push({ material: IDIOMA.t("Nova camada"), espessura: "0,10" }); desenharModal(); };
    modal.querySelectorAll("[data-bc]").forEach((inp) => inp.oninput = () => { const [i, c] = inp.dataset.bc.split(":"); b.contornos[+i][c] = inp.value; previa(); });
    modal.querySelectorAll("[data-bc-tira]").forEach((x) => x.onclick = () => { b.contornos.splice(+x.dataset.bcTira, 1); desenharModal(); });
    $("#bc-mais").onclick = () => { (b.contornos ||= []).push({ nome: "estrutura", pontos: "0;0 | 0,2;0 | 0,2;-0,5 | 0;-0,5 | 0;0" }); desenharModal(); };
  }

  /* -- pré-visualização */
  function previa() {
    const cv = $("#sec-cv"), dpr = devicePixelRatio || 1, r = cv.getBoundingClientRect();
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = r.width, H = r.height; g.fillStyle = "#12161a"; g.fillRect(0, 0, W, H);
    let res, ter, legenda;
    try {
      if (modo === "seccao") {
        // terreno da transversal que está à vista (ou a primeira); sem transversais, um terreno inclinado de exemplo
        // uma transversal deste troço: a que está à vista, se for dele; senão a primeira do troço
        const P = A.perfil, est = window.ESTRADAS.atual(), pk0 = est.pk0 || 0;
        const doTroco = (x) => SG.seccaoEm(edTrocos, x.pk + pk0) === edTrocos[troco];
        const vis = P?.transv?.[P.vista];
        const t = vis && doTroco(vis) ? vis : (P?.transv || []).find(doTroco) || null;
        const z0 = t && P.estrada && !P.estrada.ras.erro ? P.estrada.ras.cota(t.pk) : 100;
        ter = t ? terrenoDe(t) : Array.from({ length: 61 }, (_, k) => [k - 30, 100 - 0.6 + 0.08 * (k - 30)]);
        const ctx = t && P.estrada ? fabricaContexto(est, P.estrada.geo)(t.pk) : { pk: edTrocos[troco].desde, sobre: null };
        res = SG.calcularSeccao(edSec, BLOCOS, z0, ter, ctx);
        legenda = t ? IDIOMA.t("Na transversal do PK {n}", { n: AN.pk(t.pk + pk0) }) + (ctx.sobre ? IDIOMA.t(" (sobreelevação {esquerda} % / {direita} %).", { esquerda: fmt(ctx.sobre.esquerda, 1), direita: fmt(ctx.sobre.direita, 1) }) : ".")
                    : IDIOMA.t("Sobre um terreno de exemplo (ligue as transversais para ver no terreno real).");
        legenda += IDIOMA.t(" Corte {corte} m² · aterro {aterro} m²", { corte: fmt(res.areas.corte), aterro: fmt(res.areas.aterro) }) + (res.areas.camadas.length ? IDIOMA.t(" (ao leito do pavimento).") : ".");
      } else {
        const b = edBlocos[blocoSel]; if (!b) return;
        const dz = terrenoTeste === "abaixo" ? -1.5 : 1.5;
        ter = Array.from({ length: 41 }, (_, k) => [k - 5, dz + 0.05 * (k - 5)]);
        const blocosTeste = { ...Object.fromEntries(edBlocos.map((x) => [x.id, x])) };
        res = SG.calcularSeccao({ simetrica: false, direita: [{ bloco: b.id, valores: {} }], esquerda: [] }, blocosTeste, 0, ter);
        legenda = IDIOMA.t("{nome}: o ponto de ligação é o 0 (à esquerda); terreno de teste {terrenoTeste} do ponto de ligação.", { nome: b.nome, terrenoTeste });
      }
    } catch (e) { $("#sec-avisos").textContent = e.message; return; }
    $("#sec-legenda").textContent = legenda;
    $("#sec-avisos").innerHTML = res.avisos.map((a) => `<div>${escapar(a)}</div>`).join("");
    // enquadrar
    const pts = [...res.cadeia.map((q) => [q.o, q.z]), ...res.contornos.flatMap((c) => c.pts), ...(res.areas.camadas || []).flatMap((c) => c.pts)];
    const os = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    let o0 = Math.min(...os) - 2, o1 = Math.max(...os) + 2, z0 = Math.min(...zs) - 1, z1 = Math.max(...zs) + 1;
    const s = Math.min((W - 40) / (o1 - o0), (H - 40) / (z1 - z0));
    const X = (o) => 20 + (o - o0) * s + ((W - 40) - (o1 - o0) * s) / 2, Y = (z) => H - 20 - (z - z0) * s - ((H - 40) - (z1 - z0) * s) / 2;
    // grelha de 1 m
    g.strokeStyle = "rgba(255,255,255,.05)"; g.lineWidth = 1;
    for (let o = Math.ceil(o0); o <= o1; o++) { g.beginPath(); g.moveTo(X(o), 0); g.lineTo(X(o), H); g.stroke(); }
    for (let z = Math.ceil(z0); z <= z1; z++) { g.beginPath(); g.moveTo(0, Y(z)); g.lineTo(W, Y(z)); g.stroke(); }
    const linha = (p, cor, larg) => { g.strokeStyle = cor; g.lineWidth = larg; g.beginPath(); p.forEach(([o, z], i) => i ? g.lineTo(X(o), Y(z)) : g.moveTo(X(o), Y(z))); g.stroke(); };
    linha(ter.filter((p) => p[0] >= o0 && p[0] <= o1), "#f2c200", 1.5);
    // camadas do pavimento (por material) e o leito a tracejado
    for (const c of res.areas.camadas || []) {
      g.fillStyle = corMaterial(c.material); g.globalAlpha = 0.85; g.beginPath();
      c.pts.forEach(([o, z], i) => i ? g.lineTo(X(o), Y(z)) : g.moveTo(X(o), Y(z))); g.fill(); g.globalAlpha = 1;
      linha(c.pts, "rgba(18,22,26,.6)", 0.6);
    }
    if ((res.areas.camadas || []).length) { g.save(); g.setLineDash([5, 4]); linha(res.areas.leito, "#e6e8ea", 1.2); g.restore(); }
    for (const c of res.contornos) { g.fillStyle = "rgba(230,232,234,.12)"; g.beginPath(); c.pts.forEach(([o, z], i) => i ? g.lineTo(X(o), Y(z)) : g.moveTo(X(o), Y(z))); g.fill(); linha(c.pts, "#e6e8ea", 1); }
    linha(res.cadeia.map((q) => [q.o, q.z]), "#FF6B6B", 2.5);
    g.strokeStyle = "rgba(255,107,107,.5)"; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(X(0), 0); g.lineTo(X(0), H); g.stroke(); g.setLineDash([]);
    g.font = "11px Segoe UI, Arial"; g.textAlign = "center";
    res.cadeia.forEach((q, i) => {
      g.fillStyle = "#FF6B6B"; g.beginPath(); g.arc(X(q.o), Y(q.z), 3, 0, Math.PI * 2); g.fill();
      if (q.codigo && q.codigo !== "EIXO") { g.fillStyle = "#cfd5da"; g.save(); g.translate(X(q.o), Y(q.z) - 8); g.rotate(-Math.PI / 4); g.textAlign = "left"; g.fillText(q.codigo, 0, 0); g.restore(); }
    });
    g.fillStyle = "#9aa3ab"; g.textAlign = "left"; g.fillText(IDIOMA.t("grelha de 1 m · sem exagero") + ((res.areas.camadas || []).length ? IDIOMA.t(" · leito do pavimento a tracejado") : ""), 8, 14);
    // legenda dos materiais com as áreas desta secção
    let yl = 32;
    for (const [m, a] of Object.entries(res.areas.materiais || {})) {
      g.fillStyle = corMaterial(m); g.fillRect(8, yl - 9, 10, 10);
      g.fillStyle = "#cfd5da"; g.fillText(`${m}: ${fmt(a, 3)} m²`, 24, yl); yl += 16;
    }
  }
  window.addEventListener("resize", () => { if (!modal.hidden) previa(); });

  carregarBlocos();
  // larguras pavimentadas de cada lado (até ao último bordo de faixa ou berma) num PK, para os ramos das rotundas
  function larguras(est, pkAbs) {
    const sec = seccaoNo(est, pkAbs); if (!sec) return null;
    const r = SG.calcularSeccao(sec, BLOCOS, 0, [[-500, 0], [500, 0]], { pk: pkAbs, sobre: null });
    const ext = (sg) => Math.max(0, ...r.cadeia.filter((q) => /^BORDO_(FAIXA|BERMA)/.test(q.codigo) && Math.sign(q.o) === sg).map((q) => Math.abs(q.o)));
    return { direita: ext(1), esquerda: ext(-1) };
  }
  // secções em distâncias quaisquer ao longo do eixo (para os pontos de implantação), com o terreno da superfície,
  // as regras da secção e os cortes das rotundas e ligações. Devolve [{ d, pontos: [{ o, z, codigo, xy }] } | { d, excluido }]
  function seccoesNos(est, ds) {
    const geo = G.diretriz(est.pis, est.pk0); if (geo.erro) return [];
    const ras = G.rasante(est.pivs, geo.comprimento); if (ras.erro) return [];
    const ctx = fabricaContexto(est, geo), rs = restricoes(est), tt = AN.terrenoTin(), ix = tt.ix;
    const larg = Math.max(est.esq || 0, est.dir || 0, 40);
    return ds.map((d) => {
      const pos = G.avaliarDiretriz(geo.els, d), nL = [-Math.sin(pos.az), Math.cos(pos.az)];
      const xy = (o) => [pos.xy[0] - o * nL[0], pos.xy[1] - o * nL[1]];        // o < 0 é à esquerda
      const z0 = ras.cota(d), c = ctx(d), sec = seccaoNo(est, c.pk);
      if (rs.excluir.some(([a, b]) => d >= a - 1e-6 && d <= b + 1e-6)) return { d, excluido: true };
      if (!sec || !ix) return { d, pontos: [{ o: 0, z: z0, codigo: "EIXO", xy: xy(0) }] };
      const linha = [xy(-larg), xy(larg)];
      const ter = AN.perfilTin(ix, tt.arestas, linha).filter(Boolean).map((q) => [q[0] - larg, q[1]]);
      const r0 = ter.length > 1 ? SG.calcularSeccao(sec, BLOCOS, z0, ter, c) : SG.calcularSeccao(sec, BLOCOS, z0, [[-500, z0], [500, z0]], c);
      const r = aplicarRestricoes(r0, rs, d, ter.length > 1 ? ter : [[-500, z0], [500, z0]]);
      if (!r) return { d, excluido: true };
      return { d, pontos: r.cadeia.map((q) => ({ ...q, xy: xy(q.o) })), areas: r.areas, semTerreno: ter.length < 2 };
    });
  }
  /* ---- secção do bordo (ligações e rotundas): a parte da secção da estrada para fora do bordo pavimentado
     (lancil, passeio, valeta…) e o talude, varridos ao longo de um caminho (concordâncias, bordo da rotunda) */
  // secção no ponto d da estrada, sem os cortes das rotundas e ligações (com o terreno da superfície)
  function seccaoLivre(est, d) {
    const geo = G.diretriz(est.pis, est.pk0); if (geo.erro) return null;
    const ras = G.rasante(est.pivs, geo.comprimento); if (ras.erro) return null;
    const dd = Math.max(0, Math.min(geo.comprimento, d)), ctx = fabricaContexto(est, geo), tt = AN.terrenoTin(), ix = tt.ix;
    const pos = G.avaliarDiretriz(geo.els, dd), nL = [-Math.sin(pos.az), Math.cos(pos.az)], larg = Math.max(est.esq || 0, est.dir || 0, 40);
    const xy = (o) => [pos.xy[0] - o * nL[0], pos.xy[1] - o * nL[1]];
    const z0 = ras.cota(dd), c = ctx(dd), sec = seccaoNo(est, c.pk); if (!sec || !isFinite(z0)) return null;
    let ter = [[-500, z0], [500, z0]];
    if (ix) { const t = AN.perfilTin(ix, tt.arestas, [xy(-larg), xy(larg)]).filter(Boolean).map((q) => [q[0] - larg, q[1]]); if (t.length > 1) ter = t; }
    return { r: SG.calcularSeccao(sec, BLOCOS, z0, ter, c), sec };
  }
  // perfil do bordo: os pontos para fora do bordo pavimentado (sem o talude), relativos ao bordo, e o talude do lado sg
  const cachePerfil = new Map();
  function perfilBordo(est, d, sg) {
    const chave = `${est.id}|${d.toFixed(2)}|${sg}|${JSON.stringify([est.seccao, est.trocos, est.pis, est.pivs])}|${S.tri.length}|${window.AJUSTES?.versao?.() || 0}`;
    if (cachePerfil.has(chave)) return cachePerfil.get(chave);
    let res = null;
    try {
      const s0 = seccaoLivre(est, d);
      if (s0) {
        // pela ordem da secção, do eixo para fora (o topo do lancil fica na vertical do bordo, por isso não chega a distância)
        const cad = s0.r.cadeia, ie = cad.findIndex((q) => q.codigo === "EIXO");
        const lado = sg > 0 ? cad.slice(ie + 1) : cad.slice(0, ie).reverse();
        let ib = -1; lado.forEach((q, i) => { if (/^BORDO_(FAIXA|BERMA)/.test(q.codigo)) ib = i; });
        const e = ib >= 0 ? lado[ib] : cad[ie], bordo = Math.abs(e.o);
        const fixos = lado.slice(ib + 1).filter((q) => !q.talude).map((q) => ({ dO: Math.max(0, sg * q.o - bordo), dZ: q.z - e.z, codigo: q.codigo || "" }));
        const comps = (sg < 0 ? (s0.sec.simetrica ? s0.sec.direita : s0.sec.esquerda) : s0.sec.direita) || [];
        let tal = { corte: 1, aterro: 1.5, arredondamento: 1 };
        for (const c of comps) {
          const b = BLOCOS[c.bloco], ps = b && (b.passos || []).find((p) => p.tipo === "terreno"); if (!ps) continue;
          const v = {}; for (const p of b.parametros || []) v[p.nome] = +p.valor; for (const [k, x] of Object.entries(c.valores || {})) if (isFinite(+x)) v[k] = +x;
          const val = (x, def) => (x in v ? v[x] : isFinite(+x) ? +x : def);
          tal = { corte: val(ps.a, 1), aterro: val(ps.b, 1.5), arredondamento: "arredondamento" in v ? v.arredondamento : 1 };
        }
        res = { fixos, tal };
      }
    } catch (e) { res = null; }
    cachePerfil.set(chave, res); if (cachePerfil.size > 400) cachePerfil.delete(cachePerfil.keys().next().value);
    return res;
  }
  // mistura de dois perfis (t de 0 a 1): se tiverem os mesmos pontos, interpola; senão, troca a meio
  function misturarPerfis(a, b, t) {
    if (!a) return b; if (!b) return a;
    const igual = a.fixos.length === b.fixos.length && a.fixos.every((f, i) => f.codigo === b.fixos[i].codigo);
    if (!igual) return t < 0.5 ? a : b;
    const m = (x, y) => x + (y - x) * t;
    return { fixos: a.fixos.map((f, i) => ({ dO: m(f.dO, b.fixos[i].dO), dZ: m(f.dZ, b.fixos[i].dZ), codigo: f.codigo })),
             tal: { corte: m(a.tal.corte, b.tal.corte), aterro: m(a.tal.aterro, b.tal.aterro), arredondamento: m(a.tal.arredondamento, b.tal.arredondamento) } };
  }
  // varre o perfil ao longo do caminho [{ p, z, n (normal para fora), t }]: em cada ponto, uma secção para fora
  // (parte fixa + talude com concordância até ao terreno). Devolve { linhas, marcas, pontos, tri }.
  function varrerBordo(caminho, perfil) {
    const tt = AN.terrenoTin(), ix = tt.ix; if (!ix) return null;
    const estacoes = caminho.map((c) => {
      const pf = perfil(c.t) || { fixos: [], tal: { corte: 1, aterro: 1.5, arredondamento: 1 } };
      const bl = { bf: { id: "bf", nome: IDIOMA.t("Bordo"), parametros: [], passos: [] },
                   bt: { id: "bt", nome: IDIOMA.t("Talude"), parametros: [{ nome: "corte", valor: pf.tal.corte }, { nome: "aterro", valor: pf.tal.aterro }, { nome: "arredondamento", valor: pf.tal.arredondamento }],
                         passos: [{ tipo: "terreno", a: "corte", b: "aterro", codigo: "" }] } };
      let o0 = 0, z0 = 0;
      for (const f of pf.fixos) { bl.bf.passos.push({ tipo: "fixo", a: String(f.dO - o0), b: String(f.dZ - z0), codigo: f.codigo }); o0 = f.dO; z0 = f.dZ; }
      const B = [c.p[0] + c.n[0] * 60, c.p[1] + c.n[1] * 60];
      const t = AN.perfilTin(ix, tt.arestas, [c.p, B]).filter(Boolean); if (t.length < 2) return null;
      const ter = [[-1, t[0][1]], ...t];
      const sec = { simetrica: false, direita: [...(bl.bf.passos.length ? [{ bloco: "bf", valores: {} }] : []), { bloco: "bt", valores: {} }], esquerda: [] };
      const r = SG.calcularSeccao(sec, bl, c.z, ter, {});
      return r.cadeia.filter((q) => q.o >= -1e-9).sort((a, b) => a.o - b.o)
        .map((q) => ({ xy: [c.p[0] + c.n[0] * q.o, c.p[1] + c.n[1] * q.o], z: q.z, codigo: q.codigo === "EIXO" ? "" : q.codigo, talude: q.talude }));
    });
    const linhas = [], marcas = [], pontos = [], tri = [], abertas = {};
    estacoes.forEach((e, n) => {
      if (!e) return;
      e.forEach((q, k) => {
        if (k === 0) return;   // o bordo já é desenhado pela ligação/rotunda
        const fim = k === e.length - 1 && (q.codigo === "CRISTA" || q.codigo === "PE_TALUDE");
        if (!q.codigo && !fim) return;
        const ch = fim ? "#fim" : `${q.codigo}#${k}`; let l = abertas[ch];
        if (!l || l.ultima !== n - 1 || l.codigo !== q.codigo) { const nova = { codigo: q.codigo, pts: l && l.ultima === n - 1 ? [l.pts[l.pts.length - 1]] : [] }; linhas.push(nova); l = abertas[ch] = nova; }
        l.pts.push([q.xy[0], q.xy[1], q.z]); l.ultima = n;
      });
      const i0 = e.findIndex((q) => q.talude); if (n % 3 === 0 && i0 > 0) marcas.push([e[i0 - 1].xy, e[e.length - 1].xy]);
    });
    // superfície: escada entre estações vizinhas (as cadeias podem ter números de pontos diferentes)
    for (let n = 0; n + 1 < estacoes.length; n++) {
      const a = estacoes[n], b = estacoes[n + 1]; if (!a || !b) continue;
      const ba = pontos.length; a.forEach((q) => pontos.push([q.xy[0], q.xy[1], q.z]));
      const bb = pontos.length; b.forEach((q) => pontos.push([q.xy[0], q.xy[1], q.z]));
      let i = 0, j = 0;
      while (i < a.length - 1 || j < b.length - 1) {
        const ai = (i + 1) / a.length, bj = (j + 1) / b.length;
        if (j >= b.length - 1 || (i < a.length - 1 && ai <= bj)) { tri.push([ba + i, ba + i + 1, bb + j]); i++; }
        else { tri.push([ba + i, bb + j + 1, bb + j]); j++; }
      }
    }
    return { linhas: linhas.filter((l) => l.pts.length > 1), marcas, pontos, tri };
  }
  const estiloLinhaPublico = (cod) => estiloLinha(cod);

  /* ---- linhas da secção tipo no mapa (bordos, valetas, cristas e pés dos taludes), com cache por estrada */
  const cacheLinhas = new Map();
  function linhasPlanta(est) {
    if (!temSeccao(est)) return [];
    const chave = JSON.stringify([est, window.ROTUNDAS?.lista?.(), window.LIGACOES?.lista?.()]) + "|" + S.pontos.length + "|" + S.tri.length + "|" + (window.AJUSTES?.versao?.() || 0);
    const c = cacheLinhas.get(est.id); if (c && c.chave === chave) return c.linhas;
    let linhas = [];
    try { linhas = linhasEstrada(est); } catch (e) { linhas = []; }
    cacheLinhas.set(est.id, { chave, linhas });
    return linhas;
  }
  const estiloLinha = (cod) => /^CRISTA/.test(cod) ? ["#ff8a65", 1.3, [6, 3]] : /^PE_TALUDE/.test(cod) ? ["#81c784", 1.3, [6, 3]]
    : /BORDO/.test(cod) ? ["rgba(230,232,234,.9)", 1.4, []] : ["rgba(230,232,234,.5)", 1, []];
  // encadeia-se depois de todos os scripts (o módulo das rotundas define a função de raiz, sem encadear)
  window.addEventListener("DOMContentLoaded", () => {
  const desenharAnteriorSec = window.desenharRotundas;
  window.desenharRotundas = (traco) => {
    if (desenharAnteriorSec) desenharAnteriorSec(traco);
    const aberta = window.ESTRADAS?.atual?.();
    const todas = [...(window.ESTRADAS?.lista?.() || []).filter((e) => e.visivel !== false && e.id !== aberta?.id), ...(aberta ? [aberta] : [])];
    for (const est of todas) for (const l of linhasPlanta(est)) {
      const [cor, larg, tr] = estiloLinha(l.codigo);
      ctx.save(); ctx.setLineDash(tr); traco(l.pts, false, cor, larg); ctx.restore();
    }
  };
  });

  window.SECCAO = { perfilBordo, misturarPerfis, varrerBordo, estiloLinha: (c) => estiloLinha(c), corredor, linhasPlanta, linhasEstrada, aplicar, superficieProjeto, opcoesReferencia, dadosDXF, resumoPainel, abrirSeccao, temSeccao, larguras, cotaProjeto, seccoesNos };
})();
