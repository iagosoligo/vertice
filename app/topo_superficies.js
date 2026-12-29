// topo_superficies.js — Gestor de superfícies de um projeto (separador "Superfícies" da barra lateral).
//
// Um projeto pode ter várias superfícies (terreno, levantamento de outra data, plataforma, keypoints...).
//   - Uma está EM EDIÇÃO: é a que as ferramentas mexem (virar arestas, juntar pontos, curvas...). Trocar de superfície
//     guarda a atual e abre a outra.
//   - As outras podem mostrar-se por cima (só para ver), com o seu estilo (cor dos triângulos, curvas).
//   - Nos cálculos são independentes: a "superfície" e o "comparar com" dos volumes e perfis escolhem-se entre todas;
//     as marcadas "nos perfis" aparecem como mais uma linha; o TERRENO (escolhido aqui) é o das estradas.
// Servidor: /api/topo/sups (lista e gravação), /api/topo/sups/nova, /api/topo/sups/apagar, /api/topo/sup-dados.

(function () {
  "use strict";
  const AN = window.ANALISE, A = AN.A;
  const CORES = ["#7FB8FF", "#FF8A65", "#81C784", "#BA68C8", "#4DB6AC", "#FFD54F", "#F06292", "#9575CD"];
  const fmt = (v) => Number(v).toLocaleString(IDIOMA.locale);
  let lista = [], edicao = null, terreno = null, aberto = null, criar = false;
  const cache = new Map();   // id -> { d (dados), ox, oy, X, Y, Z, ix, arestas, curvas: { chave, mestras, secs } }
  const coresPadrao = { ...CORES_CURVAS };

  const estiloDe = (s, i) => ({ tri: true, curvas: true, corTri: CORES[i % CORES.length], corPerfil: CORES[i % CORES.length],
                                corMestra: "#ff5252", corSec: "#66bb6a", ...(s.estilo || {}) });
  const sup = (id) => lista.find((s) => s.id === id);
  const indice = (id) => lista.findIndex((s) => s.id === id);

  /* ---------------------------------------------------------------- dados das outras superfícies */
  async function dados(id) {
    if (id === edicao) return { pontos: S.pontos.map((p) => [p.num, p.e, p.n, p.z]), triangulos: S.tri.filter(Boolean) };
    let c = cache.get(id);
    if (!c) {
      const d = await pedir(`/api/topo/sup-dados?projeto=${encodeURIComponent(CTX.projeto)}&sup=${encodeURIComponent(id)}`);
      c = { d }; cache.set(id, c);
    }
    return c.d;
  }
  // índice espacial nas coordenadas locais do editor (refaz-se se a origem mudar)
  async function tin(id) {
    const s = sup(id);
    if (id === edicao) return { id, nome: s?.nome || IDIOMA.t("em edição"), ix: AN.indiceAtual(), arestas: A.arestasAtual };
    const d = await dados(id), c = cache.get(id);
    if (!d?.triangulos?.length) return null;
    if (!c.ix || c.ox !== S.ox || c.oy !== S.oy) {
      c.ox = S.ox; c.oy = S.oy;
      c.X = d.pontos.map((p) => p[1] - S.ox); c.Y = d.pontos.map((p) => p[2] - S.oy); c.Z = d.pontos.map((p) => p[3]);
      c.ix = AN.criarIndice(c.X, c.Y, c.Z, d.triangulos); c.arestas = AN.arestasDe(d.triangulos); c.curvas = null;
    }
    return { id, nome: s?.nome || id, ix: c.ix, arestas: c.arestas };
  }
  const pronto = (id) => { const c = cache.get(id); return c?.ix && c.ox === S.ox && c.oy === S.oy ? c : null; };
  function terrenoTin() {
    if (!terreno || terreno === edicao) return null;
    const c = pronto(terreno);
    if (!c) { tin(terreno).then(() => { window.ESTRADAS?.atual?.() && window.ESTRADAS.recalcular(); }).catch(() => {}); return null; }
    return { ix: c.ix, arestas: c.arestas };
  }
  // superfície da obra (automática: estradas, rotundas, ligações e secções do bordo), para os perfis
  const chaveObraPerfis = () => "vertice_obra_perfis_" + (CTX.projeto || CTX.nuvem || "");
  let obraNosPerfis = (() => { try { return localStorage.getItem(chaveObraPerfis()) === "1"; } catch (e) { return false; } })();
  let cacheObra = { chave: null, v: null };
  function tinObra() {
    const L = window.LIGACOES; if (!L?.superficieObra) return null;
    const chave = JSON.stringify([window.ESTRADAS?.lista?.(), window.ROTUNDAS?.lista?.(), L.lista(), S.tri.length, S.ox, S.oy]);
    if (cacheObra.chave === chave) return cacheObra.v;
    let v = null;
    try {
      const d = L.superficieObra();
      if (d?.triangulos?.length) { const X = d.pontos.map((p) => p[1] - S.ox), Y = d.pontos.map((p) => p[2] - S.oy), Z = d.pontos.map((p) => +p[3]);
        v = { ix: AN.criarIndice(X, Y, Z, d.triangulos), arestas: AN.arestasDe(d.triangulos), n: d.triangulos.length }; }
    } catch (e) { v = null; }
    cacheObra = { chave, v }; return v;
  }
  // superfícies marcadas "nos perfis" (menos a que já é a base do perfil)
  function paraPerfil(baseIx) {
    const out = [];
    if (obraNosPerfis) { const t = tinObra(); if (t?.ix && t.ix !== baseIx) out.push({ nome: IDIOMA.t("Obra"), cor: "#ffb74d", ix: t.ix, arestas: t.arestas }); }
    lista.forEach((s, i) => {
      if (!s.perfil) return;
      const t = s.id === edicao ? { ix: AN.indiceAtual(), arestas: A.arestasAtual } : pronto(s.id);
      if (!t?.ix || t.ix === baseIx) return;
      out.push({ nome: s.nome, cor: estiloDe(s, i).corPerfil, ix: t.ix, arestas: t.arestas });
    });
    return out;
  }

  /* ---------------------------------------------------------------- curvas das sobreposições (segmentos simples) */
  function curvasDe(c, eq, cada) {
    const chave = `${eq}|${cada}`;
    if (c.curvas?.chave === chave) return c.curvas;
    const mestras = [], secs = [], { X, Y, Z } = c, tri = c.d.triangulos;
    let total = 0;
    for (const [a, b, k] of tri) {
      const za = Z[a], zb = Z[b], zc = Z[k];
      const lo = Math.ceil(Math.min(za, zb, zc) / eq), hi = Math.floor(Math.max(za, zb, zc) / eq);
      for (let n = lo; n <= hi && total < 3e6; n++) {
        const z = n * eq, pts = [];
        for (const [u, v] of [[a, b], [b, k], [k, a]]) {
          const zu = Z[u], zv = Z[v];
          if ((zu < z && zv >= z) || (zv < z && zu >= z)) { const t = (z - zu) / (zv - zu); pts.push(X[u] + t * (X[v] - X[u]), Y[u] + t * (Y[v] - Y[u])); }
        }
        if (pts.length === 4) { (Math.abs(Math.round(z / (eq * cada)) * eq * cada - z) < eq * 1e-6 ? mestras : secs).push(...pts); total++; }
      }
    }
    c.curvas = { chave, mestras: Float32Array.from(mestras), secs: Float32Array.from(secs) };
    return c.curvas;
  }
  window.desenharSobreposicoes = (vx0, vy0, vx1, vy1) => {
    lista.forEach((s, i) => {
      if (s.id === edicao || !s.visivel || !s.existe) return;
      const c = pronto(s.id);
      if (!c) { tin(s.id).then((t) => t && desenhar()).catch(() => {}); return; }
      const e = estiloDe(s, i);
      const fora = (x, y) => x < vx0 || x > vx1 || y < vy0 || y > vy1;
      if (e.tri) {
        const n = c.arestas.length / 2, px = Math.sqrt(((vx1 - vx0) * (vy1 - vy0)) / Math.max(1, c.d.triangulos.length)) * S.cam.esc;
        if (px > 4 || n < 20000) {   // muito denso para se ver: só as curvas
          ctx.strokeStyle = e.corTri; ctx.globalAlpha = 0.75; ctx.lineWidth = 0.6; ctx.beginPath();
          for (let k = 0; k < c.arestas.length; k += 2) {
            const a = c.arestas[k], b = c.arestas[k + 1];
            if (fora(c.X[a], c.Y[a]) && fora(c.X[b], c.Y[b])) continue;
            const [x1, y1] = paraEcra(c.X[a], c.Y[a]), [x2, y2] = paraEcra(c.X[b], c.Y[b]); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
          }
          ctx.stroke(); ctx.globalAlpha = 1;
        }
      }
      if (e.curvas) {
        const eq = +e.eq || +c.d.curvas?.equidistancia || 1, cada = +e.mestra || +c.d.curvas?.mestra_cada || 5;
        const cv = curvasDe(c, eq, cada);
        for (const [arr, cor, larg] of [[cv.secs, e.corSec, 0.8], [cv.mestras, e.corMestra, 1.5]]) {
          ctx.strokeStyle = cor; ctx.lineWidth = larg; ctx.beginPath();
          for (let k = 0; k < arr.length; k += 4) {
            if (fora(arr[k], arr[k + 1]) && fora(arr[k + 2], arr[k + 3])) continue;
            const [x1, y1] = paraEcra(arr[k], arr[k + 1]), [x2, y2] = paraEcra(arr[k + 2], arr[k + 3]); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
          }
          ctx.stroke();
        }
      }
    });
  };

  /* ---------------------------------------------------------------- estilo da que está em edição */
  function aplicarEstiloEdicao() {
    const i = indice(edicao); if (i < 0) return;
    const s = lista[i], e = estiloDe(s, i);
    window.ESTILO_EDICAO = { visivel: s.visivel, tri: e.tri, curvas: e.curvas, corTri: s.estilo?.corTri || null };
    CORES_CURVAS.mestra = s.estilo?.corMestra || coresPadrao.mestra;
    CORES_CURVAS.intermedia = s.estilo?.corSec || coresPadrao.intermedia;
    desenhar();
  }

  /* ---------------------------------------------------------------- servidor */
  async function carregar() {
    const d = await pedir(`/api/topo/sups?projeto=${encodeURIComponent(CTX.projeto)}`);
    lista = d.superficies; terreno = d.terreno;
    // a página abre a superfície do endereço (sup=); o índice só passa a dizê-lo depois da primeira gravação dela
    edicao = CTX.sup && lista.some((s) => s.id === CTX.sup) ? CTX.sup : d.edicao;
  }
  let tGravar = null;
  function gravarMeta() {
    clearTimeout(tGravar);
    tGravar = setTimeout(async () => {
      try {
        const d = await pedir("/api/topo/sups", { projeto: CTX.projeto, terreno,
          superficies: lista.map(({ id, nome, estilo, visivel, perfil }) => ({ id, nome, estilo, visivel, perfil })) });
        lista = d.superficies.map((s) => ({ ...s, ...(lista.find((x) => x.id === s.id) || {}), pontos: s.pontos, triangulos: s.triangulos, existe: s.existe }));
      } catch (e) { mensagem(IDIOMA.t("Não foi possível guardar as superfícies: ") + e.message, "erro"); }
    }, 400);
  }
  async function irPara(id, fonte) {
    if (typeof temporizador !== "undefined" && temporizador) await gravarAgora();   // guarda a atual antes de trocar
    location.href = `/app/topo.html?projeto=${encodeURIComponent(CTX.projeto)}&sup=${encodeURIComponent(id)}` + (fonte ? `&fonte=${encodeURIComponent(fonte)}` : "");
  }

  /* ---------------------------------------------------------------- painel */
  const css = document.createElement("style");
  css.textContent = `
  #sups-painel .sup { border: 1px solid var(--linha); border-radius: 6px; margin-bottom: 6px; background: var(--superficie, #242a30); }
  #sups-painel .sup.edicao { border-color: var(--destaque); }
  #sups-painel .sup-cab { display: grid; grid-template-columns: 20px 14px 1fr auto; gap: 6px; align-items: center; padding: 6px 8px; }
  #sups-painel .sup-cab input[type=checkbox] { margin: 0; }
  #sups-painel .cor { width: 12px; height: 12px; border-radius: 3px; border: 1px solid #0006; }
  #sups-painel .nome { font-weight: 600; font-size: 13px; overflow: hidden; text-overflow: ellipsis; }
  #sups-painel .nome small { display: block; font-weight: 400; color: var(--suave); font-size: 11px; }
  #sups-painel .etq { font-size: 10px; padding: 0 5px; border-radius: 3px; margin-left: 4px; font-weight: 600; }
  #sups-painel .etq.ed { background: var(--destaque); color: #1c2126; }
  #sups-painel .etq.te { border: 1px solid #81c784; color: #81c784; }
  #sups-painel .bts { display: flex; gap: 3px; }
  #sups-painel .bts button { padding: 2px 7px; font-size: 12px; }
  #sups-painel .estilo { padding: 4px 8px 8px; border-top: 1px solid var(--linha); display: grid; grid-template-columns: 1fr 1fr; gap: 6px 8px; font-size: 12px; }
  #sups-painel .estilo label { display: flex; align-items: center; gap: 6px; color: var(--suave); margin: 0; }
  #sups-painel .estilo label.col { flex-direction: column; align-items: stretch; gap: 2px; }
  #sups-painel .estilo .larga { grid-column: 1 / -1; }
  #sups-painel .estilo input[type=color] { width: 34px; height: 22px; padding: 0 1px; border: 1px solid var(--linha); background: #12161a; }
  #sups-painel .estilo input[type=text], #sups-painel .estilo input[type=number], #sups-painel .nova select, #sups-painel .nova input { padding: 3px 6px; font-size: 12px; }
  #sups-painel .estilo .acoes { grid-column: 1 / -1; display: flex; gap: 6px; flex-wrap: wrap; }
  #sups-painel .nova { border: 1px dashed var(--destaque); border-radius: 6px; padding: 8px; margin-bottom: 8px; display: grid; gap: 6px; }`;
  document.head.appendChild(css);

  function painel() {
    const caixa = $("#sups-painel"); if (!caixa) return;
    if (!CTX?.projeto) { caixa.innerHTML = `<p class="nota">${IDIOMA.t("Várias superfícies só num projeto (esta superfície é de uma nuvem).")}</p>`; return; }
    const linhas = lista.map((s, i) => {
      const e = estiloDe(s, i), ed = s.id === edicao, n = ed && S.tri.length ? { p: S.pontos.length, t: S.tri.length } : { p: s.pontos, t: s.triangulos };
      return `<div class="sup ${ed ? "edicao" : ""}">
        <div class="sup-cab">
          <input type="checkbox" data-vis="${s.id}" ${s.visivel ? "checked" : ""} title="${IDIOMA.t("Mostrar no ecrã")}" aria-label="${IDIOMA.t("Mostrar {nome}", { nome: escapar(s.nome) })}">
          <span class="cor" style="background:${e.corTri}"></span>
          <span class="nome">${escapar(s.nome)}${ed ? `<span class="etq ed">${IDIOMA.t("EM EDIÇÃO")}</span>` : ""}${s.id === terreno ? `<span class="etq te">${IDIOMA.t("TERRENO")}</span>` : ""}
            <small>${n.t ? IDIOMA.t("{p} pontos · {t} triângulos", { p: fmt(n.p), t: fmt(n.t) }) : IDIOMA.t("ainda vazia")}${s.perfil ? IDIOMA.t(" · nos perfis") : ""}</small></span>
          <span class="bts">${ed ? "" : `<button data-editar="${s.id}" title="${IDIOMA.t("Abrir esta superfície para editar")}">${IDIOMA.t("Editar")}</button>`}
            <button data-estilo="${s.id}" aria-expanded="${aberto === s.id}" title="${IDIOMA.t("Estilo e opções")}">${aberto === s.id ? "▴" : "▾"}</button></span>
        </div>
        ${aberto === s.id ? `<div class="estilo">
          <label class="col larga">${IDIOMA.t("Nome")}<input type="text" data-nome="${s.id}" value="${escapar(s.nome)}"></label>
          <label><input type="checkbox" data-e="${s.id}:tri" ${e.tri ? "checked" : ""}> ${IDIOMA.t("Triângulos")}</label>
          <label>${IDIOMA.t("Cor")} <input type="color" data-e="${s.id}:corTri" value="${e.corTri}"></label>
          <label><input type="checkbox" data-e="${s.id}:curvas" ${e.curvas ? "checked" : ""}> ${IDIOMA.t("Curvas")}</label>
          <label>${IDIOMA.t("Mestras")} <input type="color" data-e="${s.id}:corMestra" value="${e.corMestra}"> <input type="color" data-e="${s.id}:corSec" value="${e.corSec}" title="${IDIOMA.t("Secundárias")}"></label>
          ${ed ? `<p class="nota larga" style="margin:0">${IDIOMA.t("Equidistância e suavização desta superfície: separador Desenho.")}</p>`
               : `<label class="col">${IDIOMA.t("Equidistância (m)")}<input type="number" step="0.1" min="0.05" data-e="${s.id}:eq" value="${e.eq ?? ""}" placeholder="${s.id === edicao ? "" : IDIOMA.t("da superfície")}"></label>
                  <label class="col">${IDIOMA.t("Mestra a cada")}<input type="number" step="1" min="1" data-e="${s.id}:mestra" value="${e.mestra ?? ""}" placeholder="5"></label>`}
          <label><input type="checkbox" data-perfil="${s.id}" ${s.perfil ? "checked" : ""}> ${IDIOMA.t("Nos perfis")}</label>
          <label>${IDIOMA.t("Cor nos perfis")} <input type="color" data-e="${s.id}:corPerfil" value="${e.corPerfil}"></label>
          <label class="larga"><input type="radio" name="sup-terreno" data-terreno="${s.id}" ${s.id === terreno ? "checked" : ""}> ${IDIOMA.t("Terreno das estradas (taludes, transversais, implantação)")}</label>
          <div class="acoes"><button data-dup="${s.id}">${IDIOMA.t("Duplicar")}</button><button class="perigo" data-apagar="${s.id}">${IDIOMA.t("Apagar")}</button></div>
        </div>` : ""}
      </div>`;
    }).join("");
    caixa.innerHTML = `
      <p class="nota" style="margin-top:0">${IDIOMA.t("A superfície <b>em edição</b> é a que as ferramentas mexem. As outras mostram-se por cima (só para ver) e escolhem-se nos volumes e perfis (separador Análise).")}</p>
      ${criar ? formNova() : `<div class="grupo-botoes" style="margin-bottom:8px"><button class="principal" id="sup-nova">${IDIOMA.t("Nova superfície")}</button></div>`}
      ${linhas}
      <div class="sel" style="margin-top:8px"><b>${IDIOMA.t("Obra (automática)")}</b>
        <span class="nota">${IDIOMA.t("Estradas, rotundas, ligações e secções do bordo, juntas numa superfície que se refaz sozinha (só para ver).")}</span>
        <label style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" id="sp-obra-perfis" ${obraNosPerfis ? "checked" : ""}> ${IDIOMA.t("Nos perfis")}</label></div>
      <div class="grupo-botoes" style="margin-top:10px"><button id="lx-importar" title="${IDIOMA.t("Superfícies (TIN) e alinhamentos com rasante, por exemplo do Civil 3D")}">${IDIOMA.t("Importar LandXML…")}</button>
        <button id="lx-exportar" aria-expanded="${lxAberto}">${IDIOMA.t("Exportar LandXML…")}</button></div>
      ${lxAberto ? formLandXML() : ""}`;
    ligar();
  }
  /* -- LandXML (troca com o Civil 3D) */
  let lxAberto = false;
  const ficheiroLX = Object.assign(document.createElement("input"), { type: "file", accept: ".xml,.landxml", hidden: true });
  document.body.appendChild(ficheiroLX);
  ficheiroLX.onchange = async () => {
    const f = ficheiroLX.files[0]; ficheiroLX.value = ""; if (!f) return;
    try {
      if (typeof temporizador !== "undefined" && temporizador) await gravarAgora();   // nada do que está aberto se perde
      mensagem(IDIOMA.t("A importar {name}…", { name: f.name }));
      const r = await pedir("/api/topo/landxml-importar", { projeto: CTX.projeto, texto: await f.text(), nome: f.name });
      const partes = [r.superficies.length && IDIOMA.t("{n} superfície(s): {lista}", { n: r.superficies.length, lista: r.superficies.join(", ") }),
                      r.estradas.length && IDIOMA.t("{n} estrada(s): {lista}", { n: r.estradas.length, lista: r.estradas.join(", ") })].filter(Boolean);
      if (!partes.length) { mensagem(IDIOMA.t("{name} não tem superfícies nem alinhamentos que se possam importar.", { name: f.name }) + (r.avisos.length ? " " + r.avisos.join(" ") : ""), true); return; }
      // o que esta página tem em memória ficou antigo: não o gravar ao sair (apagaria o que se importou)
      if (typeof temporizador !== "undefined" && temporizador) { clearTimeout(temporizador); temporizador = null; }
      alert(IDIOMA.t("Importado de {nome}:", { nome: f.name }) + "\n\n" + partes.join("\n") + (r.avisos.length ? "\n\n" + IDIOMA.t("Avisos:") + "\n" + r.avisos.join("\n") : "") + "\n\n" + IDIOMA.t("A página vai recarregar para os mostrar."));
      if (typeof temporizador !== "undefined" && temporizador) { clearTimeout(temporizador); temporizador = null; }
      // abre a superfície em edição que o servidor escolheu (num projeto vazio, a primeira importada)
      location.href = `/app/topo.html?projeto=${encodeURIComponent(CTX.projeto)}`;
    } catch (e) { mensagem(IDIOMA.t("Não foi possível importar: ") + e.message, "erro"); }
  };
  function formLandXML() {
    const es = window.ESTRADAS?.lista?.() || [];
    return `<div class="nova">
      <b>${IDIOMA.t("Exportar para LandXML")}</b>
      <span class="nota" style="margin:0">${IDIOMA.t("Superfícies (TIN)")}</span>
      ${lista.filter((s) => s.existe || s.id === edicao).map((s) => `<label style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" data-lx-sup="${escapar(s.id)}" ${s.id === edicao ? "checked" : ""}> ${escapar(s.nome)}</label>`).join("")}
      <span class="nota" style="margin:0">${IDIOMA.t("Estradas (alinhamento e rasante)")}</span>
      ${es.length ? es.map((e) => `<label style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" data-lx-est="${escapar(e.id)}" checked> ${escapar(e.nome)}</label>`).join("") : `<span class="nota" style="margin:0">${IDIOMA.t("Nenhuma.")}</span>`}
      <div class="grupo-botoes"><button class="principal" id="lx-ir">${IDIOMA.t("Exportar")}</button><button id="lx-cancelar">${IDIOMA.t("Cancelar")}</button></div>
    </div>`;
  }
  // geometria de uma estrada para o LandXML, em coordenadas reais (retas, arcos, clotoides e a rasante)
  function alinhamentoDe(e) {
    const G = window.ESTRADA_GEO, g = G.diretriz(e.pis, e.pk0); if (g.erro) return null;
    const abs = (p) => [p[0] + S.ox, p[1] + S.oy];
    const elementos = g.els.map((el) => {
      const a = G.avaliarDiretriz(g.els, el.d0), b = G.avaliarDiretriz(g.els, el.d1 - 1e-9);
      return { tipo: el.tipo, sub: el.sub, L: el.L, R: el.R || (el.A ? (el.A * el.A) / el.L : 0), s: el.s,
               centro: el.centro ? abs(el.centro) : null, p0: abs(a.xy), p1: abs(G.avaliarDiretriz(g.els, el.d1).xy), az0: a.az, az1: b.az };
    });
    const ras = e.pivs?.length >= 2 ? G.rasante(e.pivs, g.comprimento) : null;
    const pivs = (e.pivs || []).map((v, k) => ({ sta: v.d + (e.pk0 || 0), z: v.z, L: ras && !ras.erro ? (ras.concord.find((c) => c.k === k)?.L || 0) : 0 }));
    return { nome: e.nome, pk0: e.pk0 || 0, comprimento: g.comprimento, elementos, pivs };
  }

  function formNova() {
    const grupos = (typeof GRUPOS !== "undefined" && GRUPOS) || [];
    const kps = window.__kpsSup || [];
    let n = 1; const nomes = new Set(lista.map((s) => String(s.nome).toLowerCase()));   // um nome livre, para não ser preciso inventar
    while (nomes.has(IDIOMA.t("Superfície {n}", { n }).toLowerCase())) n++;
    return `<div class="nova">
      <label style="margin:0">${IDIOMA.t("Nome")}<input type="text" id="sn-nome" value="${escapar(IDIOMA.t("Superfície {n}", { n }))}" placeholder="${IDIOMA.t("ex.: Levantamento de março, Plataforma")}"></label>
      <label style="margin:0">${IDIOMA.t("Dados")}<select id="sn-fonte">
        <option value="todos">${IDIOMA.t("Todos os pontos do projeto")}</option>
        ${grupos.map((g) => `<option value="grupo:${escapar(g.id)}">${IDIOMA.t("Grupo: {nome} ({numeros})", { nome: escapar(g.nome), numeros: fmt(g.numeros.length) })}</option>`).join("")}
        ${kps.map((k) => `<option value="kp:${escapar(k.arquivo)}">${escapar(k.nome.replace(/^.*_keypoints_/, !k.zona ? IDIOMA.t("Keypoints tolerância ") : k.classes === "todos" ? IDIOMA.t("Keypoints da zona “{zona}” (todos os pontos), tolerância ", { zona: k.zona.replace(/_/g, " ") }) : IDIOMA.t("Keypoints da zona “{zona}”, tolerância ", { zona: k.zona.replace(/_/g, " ") })))}</option>`).join("")}
        ${S.tri.length ? `<option value="copia">${IDIOMA.t("Cópia da superfície em edição")}</option>` : ""}
        <option value="">${IDIOMA.t("Escolher depois (CSV, keypoints...)")}</option>
      </select></label>
      <div class="grupo-botoes"><button class="principal" id="sn-criar">${IDIOMA.t("Criar e editar")}</button><button id="sn-cancelar">${IDIOMA.t("Cancelar")}</button></div>
    </div>`;
  }
  function ligar() {
    const caixa = $("#sups-painel");
    $("#lx-importar").onclick = () => ficheiroLX.click();
    $("#lx-exportar").onclick = () => { lxAberto = !lxAberto; painel(); };
    const lxc = $("#lx-cancelar"); if (lxc) lxc.onclick = () => { lxAberto = false; painel(); };
    const lxi = $("#lx-ir");
    if (lxi) lxi.onclick = async () => {
      const sups = [...caixa.querySelectorAll("[data-lx-sup]:checked")].map((x) => x.dataset.lxSup);
      const ids = new Set([...caixa.querySelectorAll("[data-lx-est]:checked")].map((x) => x.dataset.lxEst));
      const alinhamentos = (window.ESTRADAS?.lista?.() || []).filter((e) => ids.has(e.id)).map(alinhamentoDe).filter(Boolean);
      try {
        if (sups.includes(edicao) && typeof temporizador !== "undefined" && temporizador) await gravarAgora();
        const r = await pedir("/api/topo/landxml-exportar", { ...CTX, sups, alinhamentos });
        lxAberto = false; painel();
        mensagem(IDIOMA.t("Guardado {arquivo}: {superficies} superfície(s) e {alinhamentos} alinhamento(s). Use \"Abrir pasta\".", { arquivo: r.arquivo, superficies: r.superficies, alinhamentos: r.alinhamentos }));
      } catch (e) { mensagem(IDIOMA.t("Não foi possível exportar: ") + e.message, "erro"); }
    };
    const nova = $("#sup-nova");
    if (nova) nova.onclick = async () => {
      criar = true;
      try { window.__kpsSup = await pedir("/api/topo/keypoints" + QS); } catch (e) { window.__kpsSup = []; }
      if (typeof gruposDoProjeto === "function") await gruposDoProjeto();
      painel(); $("#sn-nome")?.select();
    };
    const c = $("#sn-cancelar"); if (c) c.onclick = () => { criar = false; painel(); };
    const cr = $("#sn-criar");
    if (cr) cr.onclick = async () => {
      const nome = $("#sn-nome").value.trim(), fonte = $("#sn-fonte").value;
      if (!nome) { $("#sn-nome").focus(); mensagem(IDIOMA.t("Escreva um nome para a superfície."), true); return; }
      try {
        if (fonte === "copia" && typeof temporizador !== "undefined" && temporizador) await gravarAgora();
        const r = await pedir("/api/topo/sups/nova", { projeto: CTX.projeto, nome, ...(fonte === "copia" ? { copiar: edicao } : {}) });
        irPara(r.id, fonte === "copia" ? "" : fonte);
      } catch (e) { mensagem(e.message, "erro"); }
    };
    caixa.querySelectorAll("[data-vis]").forEach((x) => x.onchange = () => {
      const s = sup(x.dataset.vis); s.visivel = x.checked; gravarMeta();
      if (s.id === edicao) aplicarEstiloEdicao(); else desenhar();
    });
    caixa.querySelectorAll("[data-editar]").forEach((b) => b.onclick = () => irPara(b.dataset.editar));
    caixa.querySelectorAll("[data-estilo]").forEach((b) => b.onclick = () => { aberto = aberto === b.dataset.estilo ? null : b.dataset.estilo; painel(); });
    caixa.querySelectorAll("[data-nome]").forEach((x) => x.onchange = () => {
      const s = sup(x.dataset.nome), nome = x.value.trim();
      if (!nome || lista.some((o) => o !== s && o.nome.toLowerCase() === nome.toLowerCase())) { x.value = s.nome; mensagem(IDIOMA.t("Esse nome já existe (ou está vazio)."), true); return; }
      s.nome = nome; gravarMeta(); painel(); preencherBase(); AN.preencherReferencias?.();
    });
    caixa.querySelectorAll("[data-e]").forEach((x) => {
      const [id, k] = x.dataset.e.split(":");
      x[x.type === "color" ? "oninput" : "onchange"] = () => {
        const s = sup(id); s.estilo = { ...(s.estilo || {}) };
        s.estilo[k] = x.type === "checkbox" ? x.checked : x.type === "number" ? (x.value === "" ? undefined : +x.value) : x.value;
        if (k === "eq" || k === "mestra") { const ch = cache.get(id); if (ch) ch.curvas = null; }
        gravarMeta();
        if (id === edicao) aplicarEstiloEdicao(); else desenhar();
        if (k === "corPerfil" && A.perfil) AN.calcularPerfil();
        if (k === "corTri") caixa.querySelector(`[data-estilo="${id}"]`)?.closest(".sup")?.querySelector(".cor")?.style.setProperty("background", x.value);
      };
    });
    const op = caixa.querySelector("#sp-obra-perfis");
    if (op) op.onchange = () => {
      obraNosPerfis = op.checked; try { localStorage.setItem(chaveObraPerfis(), obraNosPerfis ? "1" : "0"); } catch (e) {}
      if (obraNosPerfis && !tinObra()) mensagem(IDIOMA.t("Ainda não há obra desenhada (estradas com secção tipo, rotundas, ligações)."), true);
      if (A.perfil) AN.calcularPerfil();
    };
    caixa.querySelectorAll("[data-perfil]").forEach((x) => x.onchange = async () => {
      const s = sup(x.dataset.perfil); s.perfil = x.checked; gravarMeta(); painel();
      if (s.perfil && s.id !== edicao) await tin(s.id);
      if (A.perfil) AN.calcularPerfil();
    });
    caixa.querySelectorAll("[data-terreno]").forEach((x) => x.onchange = async () => {
      terreno = x.dataset.terreno; gravarMeta(); painel();
      if (terreno !== edicao) await tin(terreno);
      if (window.ESTRADAS?.atual?.()) window.ESTRADAS.recalcular();
      mensagem(IDIOMA.t("“{nome}” passa a ser o terreno das estradas (taludes, transversais, volumes e implantação).", { nome: sup(terreno).nome }));
    });
    caixa.querySelectorAll("[data-dup]").forEach((b) => b.onclick = async () => {
      const s = sup(b.dataset.dup);
      if (s.id === edicao && typeof temporizador !== "undefined" && temporizador) await gravarAgora();
      try { await pedir("/api/topo/sups/nova", { projeto: CTX.projeto, nome: s.nome + IDIOMA.t(" (cópia)"), copiar: s.id }); await carregar(); painel(); preencherBase(); AN.preencherReferencias?.(); }
      catch (e) { mensagem(e.message, "erro"); }
    });
    caixa.querySelectorAll("[data-apagar]").forEach((b) => b.onclick = async () => {
      const s = sup(b.dataset.apagar);
      const ultima = !lista.some((x) => x.id !== s.id && x.existe);
      if (!confirm(IDIOMA.t("Apagar a superfície “{nome}”? O ficheiro fica em superficies\\_apagadas, de onde se pode recuperar.", { nome: s.nome }) +
        (ultima ? IDIOMA.t("\n\nÉ a última: o projeto fica sem superfície (os pontos, o desenho CAD e a obra ficam). As obras deixam de ter terreno: taludes, transversais com o terreno e volumes ficam de fora.") : ""))) return;
      try {
        // a que está em edição: primeiro grava o que estiver por gravar (a obra vai com ela), depois apaga e muda de
        // página sem gravar outra vez (senão a gravação pendente voltava a criar o ficheiro apagado)
        if (s.id === edicao && typeof temporizador !== "undefined" && temporizador) await gravarAgora();
        const d = await pedir("/api/topo/sups/apagar", { projeto: CTX.projeto, sup: s.id });
        if (s.id === edicao) {
          if (typeof temporizador !== "undefined") { clearTimeout(temporizador); temporizador = null; }
          // sem outra com dados: o Gabinete volta a abrir sem superfície
          const outra = d.superficies.find((x) => x.id === d.edicao && x.existe) || d.superficies.find((x) => x.existe);
          location.href = `/app/topo.html?projeto=${encodeURIComponent(CTX.projeto)}` + (outra ? `&sup=${encodeURIComponent(outra.id)}` : "");
          return;
        }
        cache.delete(s.id); lista = d.superficies; terreno = d.terreno; painel(); preencherBase(); AN.preencherReferencias?.(); desenhar();
      } catch (e) { mensagem(e.message, "erro"); }
    });
  }

  /* ---------------------------------------------------------------- superfície base dos cálculos (Análise) */
  function preencherBase() {
    const sel = $("#base-sel"); if (!sel) return;
    const v = sel.value;
    sel.innerHTML = `<option value="">${IDIOMA.t("{nome} (em edição)", { nome: escapar(sup(edicao)?.nome || IDIOMA.t("A que está em edição")) })}</option>` +
      lista.filter((s) => s.id !== edicao && s.existe).map((s) => `<option value="${escapar(s.id)}">${escapar(s.nome)}</option>`).join("");
    sel.value = [...sel.options].some((o) => o.value === v) ? v : "";
  }
  $("#base-sel")?.addEventListener("change", async (e) => {
    const id = e.target.value || null;
    mensagem(id ? IDIOMA.t("A carregar a superfície…") : "");
    try { await AN.escolherBase(id); mensagem(id ? IDIOMA.t("Volumes e perfis calculados sobre “{nome}”.", { nome: sup(id).nome }) : IDIOMA.t("Volumes e perfis calculados sobre a superfície em edição.")); }
    catch (err) { e.target.value = ""; mensagem(IDIOMA.t("Não foi possível carregar: ") + err.message, "erro"); }
  });

  /* ---------------------------------------------------------------- arranque */
  async function iniciar() {
    try { await carregar(); }
    catch (e) {   // nunca fica "a carregar" para sempre: diz o que aconteceu
      const c = $("#sups-painel");
      if (c) c.innerHTML = `<p class="nota" style="color:#ff8a8a">${IDIOMA.t("Não foi possível ler as superfícies do projeto: {message}.", { message: escapar(e.message) })}</p>
        <p class="nota">${IDIOMA.t("Se acabou de atualizar o programa, feche-o e volte a abri-lo. Se continuar, instale a atualização outra vez.")}</p>`;
      return;
    }
    aplicarEstiloEdicao(); painel(); preencherBase();
    // o terreno e as superfícies visíveis ou marcadas para perfis carregam-se já
    for (const s of lista) if (s.id !== edicao && s.existe && (s.id === terreno || s.visivel || s.perfil)) tin(s.id).then(() => desenhar()).catch(() => {});
    AN.preencherReferencias?.();
  }
  setInterval(() => { if (CTX?.projeto && lista.length && !aberto && !criar) { const n = $("#sups-painel .sup.edicao small"); if (n && S.tri.length) n.textContent = IDIOMA.t("{pontos} pontos · {tri} triângulos", { pontos: fmt(S.pontos.length), tri: fmt(S.tri.length) }); } }, 3000);

  // a superfície em edição acabou de abrir: atualizar as contagens e a lista da Análise
  const carregarAnterior = window.carregarSuperficie;
  window.carregarSuperficie = (d) => { carregarAnterior(d); if (lista.length) { painel(); preencherBase(); } };

  // superfície nova a partir de um grupo de pontos (separador Grupos da Superfície)
  async function novaDeGrupo(gid, nome) {
    let n = nome, k = 2;
    while (lista.some((s) => s.nome.toLowerCase() === n.toLowerCase())) n = `${nome} ${k++}`;
    const r = await pedir("/api/topo/sups/nova", { projeto: CTX.projeto, nome: n });
    irPara(r.id, "grupo:" + gid);
  }

  window.SUPS = {
    // o terreno das obras: qual é, se é o que está em edição e quantos triângulos tem (sem carregar nada)
    estadoTerreno: () => { const t = lista.find((x) => x.id === terreno); return { id: terreno, emEdicao: terreno === edicao, triangulos: t?.existe ? t.triangulos : 0 }; },
    iniciar, dados, tin, terrenoTin, paraPerfil, novaDeGrupo, irPara, importarLandXML: () => ficheiroLX.click(),
    opcoes: () => lista.filter((s) => s.existe || s.id === edicao).map((s) => ({ id: s.id, nome: s.nome + (s.id === edicao ? IDIOMA.t(" (em edição)") : "") })),
    nomeEdicao: () => sup(edicao)?.nome || null,
    outrasHtml: () => {
      const outras = lista.filter((s) => s.id !== edicao);
      return outras.length ? `<p>${IDIOMA.t("Ou abra outra superfície do projeto:")} ${outras.map((s) =>
        `<a href="/app/topo.html?projeto=${encodeURIComponent(CTX.projeto)}&sup=${encodeURIComponent(s.id)}">${escapar(s.nome)}</a>`).join(" · ")}</p>` : "";
    },
  };
  // arranca sozinho (não depende da ordem em que a página e os scripts acabam de carregar)
  if (typeof CTX !== "undefined" && CTX?.projeto) iniciar().then(() => { if (!CTX.sup && edicao) { CTX.sup = edicao; QS = "?" + new URLSearchParams(CTX).toString(); } });
  else painel();
})();
