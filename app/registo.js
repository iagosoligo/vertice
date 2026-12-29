// registo.js — Registo e georreferenciação de nuvens no visualizador (separador Registo; servidor: registo.py)
//
// Cada nuvem do projeto tem uma matriz rígida (registo_geo.js), guardada em projetos/<id>/registo.json, e o Potree
// mostra-a já transformada (posição + quaternião da nuvem). Enquanto se trabalha nada muda nos ficheiros;
// "Guardar" grava nuvens novas.
//
// Raciocínio por GRUPOS (como os "clusters" do FARO Scene):
//   - a árvore tem grupos (com subgrupos) e nuvens; arrasta-se para organizar;
//   - as PEÇAS de um grupo são o que está logo dentro dele (nuvens e subgrupos; um subgrupo conta como uma peça);
//   - escolhe-se o grupo e o método e carrega-se em Registar. Só mexe o que está dentro desse grupo:
//       Aproximado        — "encontrar a posição" automático de cada peça (contra a âncora e as já postas) + ICP;
//       Nuvem-a-nuvem     — ICP entre as peças que se sobrepõem + ajuste em bloco, com a âncora fixa;
//       Pontos em comum   — pontos marcados em duas peças + ajuste em bloco, com a âncora fixa;
//       Georreferenciar   — pelos pontos de controlo (GNSS, estação total): rígido (o grupo inteiro mexe como uma
//                           peça; por defeito) ou "pontos + nuvem-a-nuvem" (as peças acertam entre si e nos pontos).
//   - registado, o grupo fica TRANCADO (rígido): mover, ICP e o grupo de cima mexem-no inteiro;
//   - cada grupo guarda o registo (método, resultado, tensões) e a posição de antes (para "voltar a antes").
// O cálculo é sempre o do servidor: registo_icp.py (ICP, procura) e registo_bloco.py (ajuste em bloco com corpos).
(function () {
  "use strict";
  const G = window.REGISTO_GEO;
  const PARAMS = new URLSearchParams(location.search);
  const PROJETO = PARAMS.get("projeto");
  const MODOS = { translacao: IDIOMA.t("Só translação"), rumo: IDIOMA.t("Rumo + translação (SLAM nivelado)"), rigido: IDIOMA.t("Rígido, 6 graus (rotação 3D)") };
  const METODOS = { aproximado: IDIOMA.t("Aproximado"), nuvem: IDIOMA.t("Nuvem-a-nuvem"), pontos: IDIOMA.t("Pontos em comum"), georref: IDIOMA.t("Georreferenciar") };
  const MINIMO = { translacao: 1, rumo: 2, rigido: 3 };
  // observação sem redundância (número de redundância ~0, do ajuste): o resíduo dá 0 sem querer dizer nada
  const semControlo = (x) => x && x.controlo != null && x.controlo < 0.05;
  const SEM_CONTROLO = IDIOMA.t("Sem controlo: nada mais confere esta observação (o resíduo dá 0 por construção). Junte mais pares, pontos em comum ou de controlo.");
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (v, c = 3) => Number(v).toLocaleString("pt-PT", { minimumFractionDigits: c, maximumFractionDigits: c });
  const cm = (v) => fmt(v * 100, 1);
  const limpo = (n) => String(n || "").replace(/\.copc\.laz$/i, "");
  // nome curto para tabelas estreitas: fica o fim (onde costuma estar o número da leitura)
  const curto = (n, max = 15) => { const s = limpo(n); return s.length > max ? "…" + s.slice(-(max - 1)) : s; };
  const el = (id) => document.getElementById(id);

  const st = {
    estado: { versao: 1, nuvens: {}, ligacoes: [], grupos: {} },
    sel: null,                       // nó escolhido na árvore: "n:<nuvem>" ou "g:<grupo>"
    rato: null, alvoDe: null, ctx: null, passo: 0.1, passoAng: 0.1,
    hist: [], carregado: false, tarefa: null, ocupado: false, conhecidas: "",
    abertos: { mao: false },
  };

  function esperar() {
    if (window.viewer && window.viewer.scene && window.Potree && G && el("pk-painel")) iniciar();
    else setTimeout(esperar, 250);
  }
  esperar();

  async function iniciar() {
    criarBloco();
    if (!PROJETO) { el("rg-corpo").innerHTML = '<p class="rg-nota">' + IDIOMA.t("O registo guarda-se no projeto: abra as nuvens a partir de um projeto para as poder registar.") + '</p>'; return; }
    try {
      const r = await fetch("/api/registo/estado?projeto=" + encodeURIComponent(PROJETO));
      const d = await r.json();
      if (!r.ok) throw new Error(d.erro || "erro");
      st.estado = { versao: 1, nuvens: {}, ligacoes: [], grupos: {}, ...d };
    } catch (e) { mensagem(IDIOMA.t("Não foi possível ler o registo do projeto: {erro}", { erro: e.message }), true); }
    st.carregado = true;
    try { const p = await (await fetch("/api/projetos/" + encodeURIComponent(PROJETO))).json(); st.semNuvens = Array.isArray(p.nuvens) && !p.nuvens.length; } catch (e) { /* fica como estava */ }
    if (st.semNuvens) desenhar();
    setInterval(vigiar, 500);
    vigiar();
    ligarRato();
    requestAnimationFrame(desenharTela);
  }

  /* ================================================================ nuvens e matrizes */
  const nuvens = () => viewer.scene.pointclouds.filter((pc) => /\.copc\.laz$/i.test(pc.name || "") && !pc.ignorarPick);
  const pcDe = (nome) => nuvens().find((pc) => pc.name === nome) || null;
  const matriz = (nome) => (st.estado.nuvens[nome] && st.estado.nuvens[nome].matriz) || G.I();
  function definirMatriz(nome, M) {
    st.estado.nuvens[nome] = { ...(st.estado.nuvens[nome] || {}), matriz: G.limpar(M), mudado_em: new Date().toISOString() };
    const pc = pcDe(nome);
    if (pc) mostrarNaVista(pc);
  }
  function prepararNuvem(pc) {
    if (pc._rg) return;
    const off = [pc.position.x, pc.position.y, pc.position.z];
    let centro = off.slice();
    try { const b = pc.boundingBox; centro = [off[0] + (b.min.x + b.max.x) / 2, off[1] + (b.min.y + b.max.y) / 2, off[2] + (b.min.z + b.max.z) / 2]; } catch (e) { /* sem caixa */ }
    pc._rg = { off, centro };
  }
  function mostrarNaVista(pc) {
    prepararNuvem(pc);
    const M = matriz(pc.name), p = G.aplicar(M, pc._rg.off), q = G.quaterniao(M);
    pc.position.set(p[0], p[1], p[2]);
    pc.quaternion.set(q[0], q[1], q[2], q[3]);
    pc.updateMatrixWorld(true);
  }
  const centroMundo = (nome) => { const pc = pcDe(nome); if (pc) prepararNuvem(pc); return pc && pc._rg ? G.aplicar(matriz(nome), pc._rg.centro) : [0, 0, 0]; };
  const centroDe = (ns) => { const cs = ns.map(centroMundo); return cs.length ? [0, 1, 2].map((i) => cs.reduce((s, c) => s + c[i], 0) / cs.length) : [0, 0, 0]; };

  /* ================================================================ árvore: grupos e nós */
  // st.estado.grupos = { id: { nome, pai, trancado, ancora, metodo: {metodo, sub, modo}, registo } };
  // cada nuvem diz o seu grupo em st.estado.nuvens[n].grupo. Um nó é "n:<nuvem>" ou "g:<grupo>".
  const grupos = () => (st.estado.grupos = st.estado.grupos || {});
  const grupoDe = (n) => { const g = (st.estado.nuvens[n] || {}).grupo; return g && grupos()[g] ? g : null; };
  const NK = (n) => "n:" + n, GK = (g) => "g:" + g;
  const ehG = (k) => typeof k === "string" && k.startsWith("g:");
  const idDe = (k) => String(k).slice(2);
  const normal = (k) => (!k ? null : /^[gn]:/.test(k) ? k : NK(k));          // aceita também o nome de uma nuvem
  const existe = (k) => (ehG(k) ? !!grupos()[idDe(k)] : !!pcDe(idDe(k)));
  const nomeGrupo = (g) => (grupos()[g] || {}).nome || "grupo";
  const nomeNo = (k) => (ehG(k) ? "▣ " + nomeGrupo(idDe(k)) : limpo(idDe(k)));
  const rotuloNo = (k) => (ehG(k) ? "grupo " + nomeGrupo(idDe(k)) : limpo(idDe(k)));
  const paiG = (g) => { const p = (grupos()[g] || {}).pai; return p && grupos()[p] ? p : null; };
  const paiDe = (k) => (ehG(k) ? paiG(idDe(k)) : grupoDe(idDe(k)));
  function antepassados(k) { const out = []; let g = paiDe(k); for (let i = 0; g && i < 50; i++) { out.push(g); g = paiG(g); } return out; }
  const trancado = (g) => !!grupos()[g] && grupos()[g].trancado !== false;    // grupos antigos (sem o campo) eram rígidos
  const descendentes = (g) => { const gs = grupos(), out = new Set([g]); let mais = true;
    while (mais) { mais = false; for (const [id, x] of Object.entries(gs)) if (x.pai && out.has(x.pai) && !out.has(id)) { out.add(id); mais = true; } }
    return out; };
  function filhosDe(g) {                                                // nós logo dentro do grupo g (null = a obra)
    const gs = grupos();
    return [...Object.keys(gs).filter((h) => paiG(h) === g).map(GK), ...nuvens().map((pc) => pc.name).filter((n) => grupoDe(n) === g).map(NK)];
  }
  function nuvensDe(k) {
    if (!k) return [];
    if (!ehG(k)) return pcDe(idDe(k)) ? [idDe(k)] : [];
    const ds = descendentes(idDe(k));
    return nuvens().map((pc) => pc.name).filter((n) => ds.has(grupoDe(n)));
  }
  // o que mexe quando se mexe o nó k: o grupo trancado mais acima que o contém, ou o próprio nó
  function unidade(k) { k = normal(k); if (!k) return null; const tr = antepassados(k).filter(trancado); return tr.length ? GK(tr[tr.length - 1]) : k; }
  const membrosDe = (k) => nuvensDe(unidade(k));
  const centroCorpo = (k) => centroDe(membrosDe(k));
  function moverNo(k, D) { for (const n of membrosDe(k)) definirMatriz(n, G.mult(D, matriz(n))); }
  const pecasDe = (k) => (ehG(k) ? filhosDe(idDe(k)).filter((p) => nuvensDe(p).length) : [k]);
  function pecaEm(k, n) {                                               // a peça do nó k que contém a nuvem n
    if (!ehG(k)) return n === idDe(k) ? k : null;
    let x = NK(n);
    for (let i = 0; i < 60; i++) { const p = paiDe(x); if (p === idDe(k)) return x; if (!p) return null; x = GK(p); }
    return null;
  }
  const regDe = (k) => (ehG(k) ? grupos()[idDe(k)] : (st.estado.nuvens[idDe(k)] = st.estado.nuvens[idDe(k)] || { matriz: G.I() }));
  const regLer = (k) => (ehG(k) ? grupos()[idDe(k)] : st.estado.nuvens[idDe(k)]) || {};
  function ancoraDe(k) { const ps = pecasDe(k), a = regLer(k).ancora; return ps.includes(a) ? a : ps[0] || null; }
  function cfgDe(k) {
    const x = regLer(k), m = { metodo: ehG(k) ? "nuvem" : "georref", sub: "rigido", modo: "rumo", ...(x.metodo || {}) };
    if (!ehG(k)) { m.metodo = "georref"; m.sub = "rigido"; }
    if (!METODOS[m.metodo]) m.metodo = "nuvem";
    if (!MODOS[m.modo]) m.modo = "rumo";
    return m;
  }
  function definirPai(k, g) {                                           // põe o nó k dentro do grupo g (null = obra)
    if (ehG(k)) { const x = grupos()[idDe(k)]; if (g) x.pai = g; else delete x.pai; return; }
    const n = idDe(k), x = st.estado.nuvens[n] = { matriz: matriz(n), ...(st.estado.nuvens[n] || {}) };
    if (g) x.grupo = g; else delete x.grupo;
  }

  async function agruparLigadas() {
    const vis = new Set(nuvens().filter((pc) => pc.visible).map((pc) => pc.name)), nos = [];
    const visitar = (g) => { for (const k of filhosDe(g)) { const ns = nuvensDe(k); if (!ns.length) continue;
      if (ns.every((n) => vis.has(n))) nos.push(k); else if (ehG(k)) visitar(idDe(k)); } };
    visitar(null);
    if (nos.length < 2) return mensagem(IDIOMA.t("Ligue (visíveis) pelo menos duas nuvens ou grupos para os agrupar."), true);
    const pais = new Set(nos.map(paiDe)), pai = pais.size === 1 ? [...pais][0] : null;
    const n = Object.keys(grupos()).length + 1;
    const nome = await window.PEDIR.um(IDIOMA.t("Agrupar {n} peças ({lista}).", { n: nos.length, lista: nos.map(rotuloNo).join(", ") }) + "\n" + IDIOMA.t("Nome do grupo:"), IDIOMA.t("Grupo {n}", { n }));
    if (!nome) return;
    const id = "g" + Math.random().toString(16).slice(2, 8);
    mudar(() => {
      grupos()[id] = { nome: nome.trim() || "Grupo " + n, trancado: false, ...(pai ? { pai } : {}) };
      for (const k of nos) definirPai(k, id);
    });
    st.sel = GK(id);
    desenhar();
    mensagem(IDIOMA.t("Grupo \"{nome}\" criado. Escolha o método e carregue em Registar; também pode arrastar nuvens para dentro dele.", { nome: grupos()[id].nome }));
  }
  async function grupoVazio() {
    const n = Object.keys(grupos()).length + 1, nome = await window.PEDIR.um(IDIOMA.t("Nome do grupo novo (arraste para ele as nuvens ou grupos):"), "Grupo " + n);
    if (!nome) return;
    const id = "g" + Math.random().toString(16).slice(2, 8);
    mudar(() => { grupos()[id] = { nome: nome.trim() || "Grupo " + n, trancado: false }; });
    st.sel = GK(id); desenhar();
  }
  function desagrupar(g) {
    const x = grupos()[g];
    if (!x) return;
    mudar(() => {
      for (const n of Object.keys(st.estado.nuvens)) if (st.estado.nuvens[n].grupo === g) {
        if (x.pai) st.estado.nuvens[n].grupo = x.pai; else delete st.estado.nuvens[n].grupo;
      }
      for (const y of Object.values(grupos())) if (y.pai === g) { if (x.pai) y.pai = x.pai; else delete y.pai; }
      delete grupos()[g];
    });
    if (st.sel === GK(g)) st.sel = null;
    desenhar();
    mensagem(IDIOMA.t("Grupo \"{nome}\" desfeito: as peças ficam soltas (cada uma na posição em que está).", { nome: x.nome }));
  }
  function largarEm(k, g) {                                             // arrastar e largar na árvore
    k = normal(k);
    if (!k || !existe(k) || paiDe(k) === g) return;
    if (ehG(k) && g && descendentes(idDe(k)).has(g)) return mensagem(IDIOMA.t("Não se pode pôr um grupo dentro de si próprio."), true);
    mudar(() => definirPai(k, g));
    mensagem((g ? IDIOMA.t("{peca} passou para o grupo {grupo}.", { peca: rotuloNo(k), grupo: nomeGrupo(g) }) : IDIOMA.t("{peca} ficou fora dos grupos.", { peca: rotuloNo(k) })) +
      (g && grupos()[g].registo ? " " + IDIOMA.t("Esse grupo tem de ser registado outra vez.") : ""));
  }
  function vigiar() {
    const lista = nuvens();
    for (const pc of lista) if (!pc._rg) mostrarNaVista(pc);
    const chave = lista.map((pc) => pc.name + ":" + pc.visible).join("|");
    if (st.sel && !existe(st.sel)) st.sel = null;
    if (!st.sel && lista.length) st.sel = filhosDe(null)[0] || null;
    if (chave !== st.conhecidas) { st.conhecidas = chave; desenhar(); }
  }

  /* ================================================================ estado do registo de um nó */
  const tol = () => { const t = (st.estado.tolerancias = st.estado.tolerancias || {}); if (!t.par) t.par = 0.02; if (!t.ponto) t.ponto = 0.03; return t; };
  const difM = (A, B) => A.some((v, i) => Math.abs(v - B[i]) > (i % 4 === 3 ? 0.001 : 1e-5));
  function estadoNo(k) {
    const r = regLer(k).registo;
    if (!r) return { cod: "nada", txt: ehG(k) && trancado(idDe(k)) ? IDIOMA.t("por registar · rígido") : IDIOMA.t("por registar") };
    const ns = nuvensDe(k), ref = r.ref || {};
    if (ns.length !== Object.keys(ref).length || !ns.every((n) => ref[n])) return { cod: "alterado", txt: IDIOMA.t("mudou depois de registado (peças)") };
    let mexeu;
    if (r.metodo === "georref") mexeu = ns.some((n) => difM(matriz(n), ref[n]));
    else { const b = ns[0], Ia = G.inversa(matriz(b)), Ir = G.inversa(ref[b]); mexeu = ns.some((n) => difM(G.mult(Ia, matriz(n)), G.mult(Ir, ref[n]))); }
    if (mexeu) return { cod: "alterado", txt: IDIOMA.t("mexido depois de registado") };
    const t = tol(), p = r.pior || {};
    if ((p.par || 0) > t.par || (p.ponto || 0) > t.ponto || (p.validacao || 0) > t.ponto || (p.degrau || 0) > t.par) return { cod: "tensao", txt: "⚠ " + IDIOMA.t("tensão") + " · " + METODOS[r.metodo] };
    return { cod: "ok", txt: "✓ " + METODOS[r.metodo] + (r.metodo === "georref" ? " " + (r.sub === "acertar" ? IDIOMA.t("(pontos + nuvens)") : IDIOMA.t("(rígido)")) : "") };
  }
  const instantaneoNo = (k) => Object.fromEntries(nuvensDe(k).map((n) => [n, matriz(n)]));
  // grava o registo do nó: método, resultado, posição de antes (para voltar) e de referência (para ver se mexeu depois)
  function concluirRegisto(k, antes, info) {
    const x = regDe(k), velho = x.registo ? { ...x.registo, antes: undefined } : null;
    x.registo = { ...info, quando: new Date().toISOString(), antes: { nuvens: antes, registo: velho, trancado: x.trancado }, ref: instantaneoNo(k) };
    if (ehG(k)) x.trancado = true;
  }
  function voltarAntes(k) {
    const x = regDe(k), r = x.registo;
    if (!r || !r.antes) return;
    mudar(() => {
      for (const [n, m] of Object.entries(r.antes.nuvens || {})) if (pcDe(n)) definirMatriz(n, m);
      if (r.antes.registo) x.registo = r.antes.registo; else delete x.registo;
      if (ehG(k)) { if (r.antes.trancado === undefined) delete x.trancado; else x.trancado = r.antes.trancado; }
    });
    mensagem(IDIOMA.t("{k} voltou a onde estava antes do registo. Desfazer (Ctrl+Z) volta atrás.", { k: rotuloNo(k) }));
  }

  /* ================================================================ histórico e gravação */
  const instantaneo = () => JSON.stringify({ nuvens: st.estado.nuvens, ligacoes: st.estado.ligacoes, bloco: st.estado.bloco || null, grupos: st.estado.grupos || {},
                                             juntas: st.estado.juntas || [] });
  function mudar(fn) {
    st.hist.push(instantaneo());
    if (st.hist.length > 80) st.hist.shift();
    st.refazer = [];
    fn();
    gravarDepois();
    desenhar();
  }
  function desfazer(refaz = false) {
    const s = (refaz ? st.refazer ||= [] : st.hist).pop();
    if (!s) return mensagem(refaz ? IDIOMA.t("Nada para refazer.") : IDIOMA.t("Nada para desfazer."));
    (refaz ? st.hist : st.refazer ||= []).push(instantaneo());
    const d = JSON.parse(s);
    st.estado.nuvens = d.nuvens; st.estado.ligacoes = d.ligacoes;
    if (d.bloco) st.estado.bloco = d.bloco;
    if (d.grupos) st.estado.grupos = d.grupos;
    if (d.juntas) st.estado.juntas = d.juntas;
    for (const pc of nuvens()) mostrarNaVista(pc);
    gravarDepois(); desenhar();
    mensagem(refaz ? IDIOMA.t("Refeito.") : IDIOMA.t("Desfeito."));
  }
  // os botões de cima: do Registo ou da Trajetória, conforme o painel à vista
  function botoesHist() {
    const h = window.TRAJETORIA?.hist?.(), [a, b] = h ? h.n() : [st.hist.length, (st.refazer || []).length];
    el("btn-desfazer").disabled = !a; el("btn-refazer").disabled = !b;
  }
  if (el("btn-desfazer")) {
    el("btn-desfazer").onclick = () => { const h = window.TRAJETORIA?.hist?.(); if (h) h.desfazer(); else desfazer(); botoesHist(); };
    el("btn-refazer").onclick = () => { const h = window.TRAJETORIA?.hist?.(); if (h) h.refazer(); else desfazer(true); botoesHist(); };
    setInterval(botoesHist, 300);
  }
  let tGravar = 0;
  function gravarDepois(ms = 600) {
    clearTimeout(tGravar); window.ESTADO_GUARDAR?.("por");
    return new Promise((feito) => {
      tGravar = setTimeout(async () => {
        try {
          const r = await fetch("/api/registo/gravar", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projeto: PROJETO, estado: st.estado }) });
          if (!r.ok) throw new Error((await r.json()).erro || r.status);
          window.ESTADO_GUARDAR?.("feito");
        } catch (e) { window.ESTADO_GUARDAR?.("erro"); mensagem(IDIOMA.t("O registo não foi guardado: {erro}", { erro: e.message }), true); }
        feito();
      }, ms);
    });
  }

  /* ================================================================ pontos (de controlo e em comum) */
  const pontosProjeto = () => (window.picker && window.picker.pontos ? window.picker.pontos() : []);
  function alvoMundo(l) {
    const a = l.alvo;
    if (!a) return null;
    if (a.tipo === "ponto") { const p = pontosProjeto().find((q) => String(q.num) === String(a.num)); return p ? [p.x, p.y, p.z] : null; }
    if (a.tipo === "nuvem") return pcDe(a.nuvem) ? G.aplicar(matriz(a.nuvem), a.s) : null;
    if (a.tipo === "coords") return a.p;
    return null;
  }
  const origemMundo = (l) => G.aplicar(matriz(l.nuvem), l.s);
  function residuo(l) {
    const t = alvoMundo(l);
    if (!t) return null;
    const o = origemMundo(l), d = [t[0] - o[0], t[1] - o[1], t[2] - o[2]];
    return { dx: d[0], dy: d[1], dz: d[2], d2: Math.hypot(d[0], d[1]), d3: Math.hypot(...d) };
  }
  const ehControlo = (l) => !(l.alvo ? l.alvo.tipo === "nuvem" : l.para === "nuvem");
  // pontos de controlo do nó k: nas nuvens dele, com alvo do projeto ou coordenadas
  const controlosDe = (k) => { const ns = new Set(nuvensDe(k)); return st.estado.ligacoes.filter((l) => ns.has(l.nuvem) && ehControlo(l)); };
  // pontos em comum do grupo k: marcados em duas peças diferentes (ou à espera do segundo)
  const comunsDe = (k) => { const ns = new Set(nuvensDe(k));
    return st.estado.ligacoes.filter((l) => ns.has(l.nuvem) && !ehControlo(l) &&
      (!l.alvo || (ns.has(l.alvo.nuvem) && pecaEm(k, l.alvo.nuvem) !== pecaEm(k, l.nuvem)))); };
  const proximoNome = () => { let n = 1; const usados = new Set(st.estado.ligacoes.map((l) => l.nome)); while (usados.has("L" + n)) n++; return "L" + n; };
  function textoAlvo(a) {
    if (!a) return "";
    if (a.tipo === "ponto") return String(a.num);
    if (a.tipo === "coords") return a.p.map((v) => v.toFixed(3)).join(" ");
    return "";
  }
  function lerAlvo(texto) {                                          // "1234" (ponto) ou "E N Z" (coordenadas)
    const t = String(texto || "").trim();
    if (!t) return null;
    const nums = t.replace(/;/g, " ").split(/\s+/).map((v) => Number(v.replace(",", ".")));
    if (nums.length === 3 && nums.every(Number.isFinite)) return { tipo: "coords", p: nums };
    if (pontosProjeto().some((p) => String(p.num) === t)) return { tipo: "ponto", num: t };
    return undefined;                                                 // não percebido
  }
  function sugerirPonto(o) {                                         // ponto do projeto a menos de 3 m (em planta)
    let melhor = null, dm = 3;
    for (const p of pontosProjeto()) { const d = Math.hypot(p.x - o[0], p.y - o[1]); if (d < dm) { dm = d; melhor = p; } }
    return melhor;
  }

  /* ================================================================ rato no 3D */
  let marcarIni = null, arrasto = null;
  function raioPlano(e, z) {
    const tela = viewer.renderer.domElement, r = tela.getBoundingClientRect(), cam = viewer.scene.getActiveCamera(), V = cam.position.constructor;
    const nx = ((e.clientX - r.left) / r.width) * 2 - 1, ny = -((e.clientY - r.top) / r.height) * 2 + 1;
    const p0 = new V(nx, ny, -1).unproject(cam), p1 = new V(nx, ny, 1).unproject(cam), dz = p1.z - p0.z;
    if (Math.abs(dz) < 1e-12) return null;
    const t = (z - p0.z) / dz;
    return [p0.x + (p1.x - p0.x) * t, p0.y + (p1.y - p0.y) * t];
  }
  function pickEm(e, lista) {
    const tela = viewer.renderer.domElement, r = tela.getBoundingClientRect();
    const hit = Potree.Utils.getMousePointCloudIntersection({ x: e.clientX - r.left, y: e.clientY - r.top },
      viewer.scene.getActiveCamera(), viewer, lista, { pickClipped: true });
    return hit ? { p: [hit.location.x, hit.location.y, hit.location.z], nuvem: hit.pointcloud ? hit.pointcloud.name : null } : null;
  }
  function modoRato(m, alvoDe = null, ctx = null) {
    st.rato = m; st.alvoDe = alvoDe; st.ctx = ctx;
    window.pickerPausado = !!m;
    viewer.renderer.domElement.style.cursor = m === "arrastar" ? "move" : m ? "crosshair" : "";
    desenhar();
  }
  function ligarRato() {
    const area = el("potree_render_area");
    area.addEventListener("mousedown", (e) => {
      if (!st.rato || e.button !== 0) return;
      if (st.rato === "arrastar") {
        if (!st.sel) return;
        const c = centroCorpo(st.sel), p = raioPlano(e, c[2]);
        if (!p) return;
        const M0 = Object.fromEntries(membrosDe(st.sel).map((k) => [k, matriz(k)]));   // a nuvem ou o grupo inteiro
        arrasto = { ini: p, M0, c, rodar: e.shiftKey, hist: instantaneo() };
        e.stopPropagation(); e.preventDefault();
        return;
      }
      marcarIni = { x: e.clientX, y: e.clientY };
    }, true);
    window.addEventListener("mousemove", (e) => {
      if (!arrasto) return;
      const p = raioPlano(e, arrasto.c[2]);
      if (!p) return;
      let D;
      if (arrasto.rodar) {
        const a0 = Math.atan2(arrasto.ini[1] - arrasto.c[1], arrasto.ini[0] - arrasto.c[0]), a1 = Math.atan2(p[1] - arrasto.c[1], p[0] - arrasto.c[0]);
        D = G.rodarZ(((a1 - a0) * 180) / Math.PI, arrasto.c);
      } else D = G.translacao(p[0] - arrasto.ini[0], p[1] - arrasto.ini[1], 0);
      for (const [k, M0] of Object.entries(arrasto.M0)) definirMatriz(k, G.mult(D, M0));
      arrasto.moveu = true;
      desenharEstado();
    }, true);
    window.addEventListener("mouseup", (e) => {
      if (arrasto) {
        if (arrasto.moveu) { st.hist.push(arrasto.hist); st.refazer = []; gravarDepois(); desenhar(); }
        arrasto = null; e.stopPropagation();
        return;
      }
      if (!st.rato || st.rato === "arrastar" || e.button !== 0 || !marcarIni) return;
      const moveu = Math.hypot(e.clientX - marcarIni.x, e.clientY - marcarIni.y) > 4;
      marcarIni = null;
      if (moveu || !area.contains(e.target)) return;                // arrastar continua a rodar a vista
      e.stopPropagation();
      marcar(e);
    }, true);
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && st.rato) { modoRato(null); e.stopPropagation(); }
      // Ctrl+Z desfaz no registo (com o separador à vista e fora das caixas de texto)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key) && el("rg-bloco") && el("rg-bloco").offsetParent !== null
          && !(e.target && e.target.closest && e.target.closest("input, textarea, select, [contenteditable]"))) { e.preventDefault(); e.stopPropagation(); desfazer(e.key.toLowerCase() === "y" || e.shiftKey); }
    }, true);
  }
  // st.ctx = { k: nó do registo, para: "ponto" (de controlo) | "nuvem" (em comum) }
  function marcar(e) {
    const ctx = st.ctx;
    if (!ctx || !existe(ctx.k)) return modoRato(null);
    if (st.rato === "origem") {
      const pcs = nuvensDe(ctx.k).map(pcDe).filter((pc) => pc && pc.visible);
      if (!pcs.length) return mensagem(IDIOMA.t("Ligue as nuvens de {k} para marcar nelas.", { k: rotuloNo(ctx.k) }), true);
      const h = pickEm(e, pcs);
      if (!h || !h.nuvem) return mensagem(IDIOMA.t("Nenhum ponto destas nuvens debaixo do cursor."), true);
      const s = G.aplicar(G.inversa(matriz(h.nuvem)), h.p), sug = ctx.para === "ponto" ? sugerirPonto(h.p) : null;
      const l = { id: Math.random().toString(16).slice(2, 10), nome: proximoNome(), nuvem: h.nuvem, s, para: ctx.para,
                  alvo: sug ? { tipo: "ponto", num: String(sug.num) } : null, usar: true };
      mudar(() => st.estado.ligacoes.push(l));
      if (ctx.para === "nuvem") {
        modoRato("alvo", l.id, ctx);
        mensagem(IDIOMA.t("{nome} marcado em {nuvem}. Agora clique no mesmo ponto noutra peça do grupo (Esc deixa para depois).", { nome: l.nome, nuvem: limpo(h.nuvem) }));
        return;
      }
      modoRato(null);
      mensagem(sug ? IDIOMA.t("{nome} marcado; alvo sugerido: ponto {num} (o mais próximo). Corrija se não for esse.", { nome: l.nome, num: sug.num })
                   : IDIOMA.t("{nome} marcado. Escreva o alvo: n.º do ponto do projeto ou \"E N Z\".", { nome: l.nome }));
      const i = document.querySelector(`[data-alvo="${l.id}"]`);
      if (i) { i.focus(); i.select(); }
    } else if (st.rato === "alvo") {
      const l = st.estado.ligacoes.find((q) => q.id === st.alvoDe);
      if (!l) return modoRato(null);
      const minha = pecaEm(ctx.k, l.nuvem);
      const outras = nuvensDe(ctx.k).filter((n) => pecaEm(ctx.k, n) !== minha).map(pcDe).filter((pc) => pc && pc.visible);
      if (!outras.length) return mensagem(IDIOMA.t("Ligue outra peça do grupo para marcar o mesmo ponto nela."), true);
      const h = pickEm(e, outras);
      if (!h || !h.nuvem) return mensagem(IDIOMA.t("Nenhum ponto das outras peças debaixo do cursor."), true);
      mudar(() => { l.alvo = { tipo: "nuvem", nuvem: h.nuvem, s: G.aplicar(G.inversa(matriz(h.nuvem)), h.p) }; });
      mensagem(IDIOMA.t("{nome}: o mesmo ponto marcado em {nuvem}.", { nome: l.nome, nuvem: limpo(h.nuvem) }));
      modoRato(null);
    }
  }

  /* ================================================================ marcas no 3D (camada 2D por cima) */
  function desenharTela() {
    requestAnimationFrame(desenharTela);
    const tela = el("rg-tela"), area = el("potree_render_area");
    if (!tela || !area) return;
    const visivel = el("rg-bloco") && el("rg-bloco").offsetParent !== null;
    const g = tela.getContext("2d"), r = area.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    if (tela.width !== Math.round(r.width * dpr) || tela.height !== Math.round(r.height * dpr)) { tela.width = Math.round(r.width * dpr); tela.height = Math.round(r.height * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    if (!visivel && !st.rato) return;
    const cam = viewer.scene.getActiveCamera(), V = cam.position.constructor, v = new V();
    const ecra = (p) => { v.set(p[0], p[1], p[2]).project(cam); return v.z < -1 || v.z > 1 ? null : [(v.x + 1) / 2 * r.width, (1 - v.y) / 2 * r.height]; };
    const doSel = new Set(nuvensDe(st.sel));
    g.font = '600 12px "Segoe UI", sans-serif'; g.textBaseline = "middle"; g.lineJoin = "round";
    for (const l of st.estado.ligacoes) {
      const pcO = pcDe(l.nuvem);
      if (!pcO || !pcO.visible) continue;
      const a = ecra(origemMundo(l)), tm = alvoMundo(l), b = tm ? ecra(tm) : null, ativa = doSel.has(l.nuvem), usar = l.usar !== false;
      if (!a) continue;
      if (b) { g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.lineWidth = 1.5; g.strokeStyle = "rgba(255,255,255,.7)"; g.setLineDash([4, 3]); g.stroke(); g.setLineDash([]);
               g.fillStyle = usar ? "#4fc3f7" : "#8b949c"; g.fillRect(b[0] - 5, b[1] - 5, 10, 10); g.lineWidth = 1.5; g.strokeStyle = "#1c2126"; g.strokeRect(b[0] - 5, b[1] - 5, 10, 10); }
      g.beginPath(); g.arc(a[0], a[1], ativa ? 6 : 4.5, 0, Math.PI * 2); g.fillStyle = !usar ? "#8b949c" : ativa ? "#ff8a3d" : "#c9a600"; g.fill();
      g.lineWidth = 1.5; g.strokeStyle = "#1c2126"; g.stroke();
      const res = residuo(l), txt = l.nome + (res ? `  ${cm(res.d3)} cm` : "");
      g.lineWidth = 3; g.strokeStyle = "rgba(0,0,0,.75)"; g.strokeText(txt, a[0] + 9, a[1] - 10); g.fillStyle = "#fff"; g.fillText(txt, a[0] + 9, a[1] - 10);
    }
  }

  /* ================================================================ painel */
  function criarBloco() {
    const css = `
      #rg-bloco { padding: 4px 0 10px; }
      #rg-bloco h3 { font-size: 13px; color: #e6e8ea; margin: 12px 0 6px; font-weight: 600; }
      #rg-bloco h4 { font-size: 12px; color: #c9d1d9; margin: 10px 0 4px; font-weight: 600; }
      #rg-bloco button { padding: 4px 8px; border-radius: 4px; border: 1px solid #3a434b; background: #2a3138; color: #e6e8ea; cursor: pointer; font: inherit; font-size: 12px; }
      #rg-bloco button:hover:not(:disabled) { border-color: #f2c200; }
      #rg-bloco button:disabled { opacity: .45; cursor: default; }
      #rg-bloco button.rg-ativo { background: #f2c200; border-color: #f2c200; color: #1c2126; font-weight: 600; }
      #rg-bloco button.rg-principal { border-color: #f2c200; color: #f2c200; }
      #rg-bloco select, #rg-bloco input[type=text] { font-size: 12px; padding: 3px 4px; }
      .rg-arvore { border: 1px solid #2f373e; border-radius: 6px; padding: 4px; background: #1f252a; }
      .rg-no { display: grid; grid-template-columns: 16px 1fr auto; gap: 6px; align-items: center; padding: 3px 6px; border-radius: 4px; cursor: pointer; border: 1px solid transparent; }
      .rg-no:hover { background: #262d33; }
      .rg-no.rg-sel { border-color: #f2c200; background: #2a2a1f; }
      .rg-no.rg-g { background: #22292f; margin-top: 3px; }
      .rg-no.rg-g.rg-sel { background: #2a2a1f; }
      .rg-no .rg-nome { word-break: break-all; }
      .rg-no.rg-g .rg-nome { font-weight: 600; color: #e6e8ea; }
      .rg-no.rg-largar, .rg-raiz.rg-largar { outline: 2px dashed #f2c200; }
      .rg-raiz { font-size: 11px; color: #8b949c; padding: 3px 6px; border-radius: 4px; }
      .rg-etq { font-size: 11px; color: #8b949c; white-space: nowrap; }
      .rg-etq.rg-movida { color: #ff8a3d; }
      .rg-est { font-size: 11px; white-space: nowrap; padding: 0 5px; border-radius: 8px; }
      .rg-est-nada { color: #8b949c; } .rg-est-ok { color: #7ee787; } .rg-est-tensao { color: #ffcc66; } .rg-est-alterado { color: #ff8a3d; }
      .rg-metodos { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; margin: 6px 0; }
      .rg-metodos button { text-align: left; }
      .rg-grelha { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; margin: 4px 0; }
      .rg-linha { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 6px 0; }
      .rg-linha label { color: #aab2ba; font-size: 12px; }
      .rg-dados { display: grid; grid-template-columns: auto 1fr; gap: 1px 10px; font-size: 12px; margin: 4px 0; }
      .rg-dados dt { color: #8b949c; } .rg-dados dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
      table.rg-tab { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 4px; }
      table.rg-tab th { color: #8b949c; font-weight: 500; text-align: left; padding: 2px 3px; border-bottom: 1px solid #3a434b; }
      table.rg-tab td { padding: 2px 3px; border-bottom: 1px solid #2a3138; vertical-align: middle; }
      table.rg-tab td.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      table.rg-tab input[type=text] { width: 100%; min-width: 60px; box-sizing: border-box; }
      table.rg-tab tr.rg-off td { opacity: .5; }
      table.rg-tab .rg-mau { color: #ff8a8a; }
      .rg-caixa { border: 1px solid #2f373e; border-radius: 6px; padding: 6px 8px; margin: 8px 0; background: #1f252a; }
      #rg-bloco details > summary { cursor: pointer; font-size: 13px; font-weight: 600; color: #e6e8ea; margin: 12px 0 6px; }
      .rg-nota { color: #8b949c; font-size: 12px; margin: 6px 0; }
      .rg-aviso { color: #ffcc66; font-size: 12px; margin: 6px 0; border-left: 3px solid #e08a00; padding-left: 6px; }
      #rg-msg { font-size: 12px; margin: 8px 0 0; color: #aab2ba; min-height: 1em; }
      #rg-msg.rg-erro { color: #ff8a8a; }
      #rg-tela { position: absolute; inset: 0; pointer-events: none; z-index: 5; }
    `;
    const s = document.createElement("style"); s.textContent = css; document.head.appendChild(s);
    const b = document.createElement("div");
    b.id = "rg-bloco";
    b.innerHTML = '<div id="rg-corpo"><p class="rg-nota">' + IDIOMA.t("A carregar…") + '</p></div><p id="rg-msg"></p>';
    el("pk-painel").appendChild(b);
    const tela = document.createElement("canvas"); tela.id = "rg-tela"; el("potree_render_area").appendChild(tela);
    b.addEventListener("click", clique);
    b.addEventListener("change", alteracao);
    b.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("[data-alvo]")) e.target.blur(); });
    b.addEventListener("toggle", (e) => { if (e.target.dataset && e.target.dataset.abrir) st.abertos[e.target.dataset.abrir] = e.target.open; }, true);
    // arrastar e largar na árvore
    b.addEventListener("dragstart", (e) => { const r = e.target.closest && e.target.closest("[data-no]"); if (!r) return;
      e.dataTransfer.setData("text/plain", r.dataset.no); e.dataTransfer.effectAllowed = "move"; });
    const alvoLargar = (e) => e.target.closest && e.target.closest('.rg-no.rg-g, .rg-raiz');
    b.addEventListener("dragover", (e) => { const a = alvoLargar(e); if (!a) return; e.preventDefault();
      b.querySelectorAll(".rg-largar").forEach((x) => x !== a && x.classList.remove("rg-largar")); a.classList.add("rg-largar"); });
    b.addEventListener("dragleave", (e) => { const a = alvoLargar(e); if (a && !a.contains(e.relatedTarget)) a.classList.remove("rg-largar"); });
    b.addEventListener("drop", (e) => { const a = alvoLargar(e); if (!a) return; e.preventDefault(); a.classList.remove("rg-largar");
      premido = false; largarEm(e.dataTransfer.getData("text/plain"), a.classList.contains("rg-raiz") ? null : idDe(a.dataset.no)); });
    b.addEventListener("dragend", () => { b.querySelectorAll(".rg-largar").forEach((x) => x.classList.remove("rg-largar")); soltar(); });
  }
  function mensagem(t, erro = false) { const m = el("rg-msg"); if (m) { m.textContent = t; m.classList.toggle("rg-erro", !!erro); } }

  // Enquanto o botão do rato está premido no painel, não se refaz o painel (senão o botão em que se está a
  // clicar desaparecia e o clique perdia-se, p. ex. depois de escrever um alvo sem carregar em Enter).
  let premido = false, pendente = false;
  document.addEventListener("pointerdown", (e) => { premido = !!(el("rg-bloco") && el("rg-bloco").contains(e.target)); }, true);
  function soltar() { if (!premido) return; premido = false; if (pendente) { pendente = false; desenhar(); } }
  window.addEventListener("click", () => setTimeout(soltar, 0));
  window.addEventListener("pointerup", () => setTimeout(soltar, 300));

  function linhaNo(k, nivel) {
    const sel = k === st.sel, mg = `style="margin-left:${nivel * 14}px"`;
    if (!ehG(k)) {
      const n = idDe(k), pc = pcDe(n), d = G.descrever(matriz(n)), pai = paiDe(k), anc = pai && ancoraDe(GK(pai)) === k;
      return `<div class="rg-no${sel ? " rg-sel" : ""}" data-no="${esc(k)}" draggable="true" ${mg}>
          <input type="checkbox" data-ver="${esc(n)}" ${pc.visible ? "checked" : ""} title="${IDIOMA.t("Mostrar / esconder")}">
          <span class="rg-nome">${anc ? '<span title="' + IDIOMA.t("Âncora do grupo: fica fixa nos métodos internos") + '">⚓</span> ' : ""}${esc(limpo(n))}</span>
          <span class="rg-etq${d.identidade ? "" : " rg-movida"}">${d.identidade ? "como gravada" : "movida"}</span></div>`;
    }
    const g = idDe(k), ns = nuvensDe(k), e = estadoNo(k), pai = paiDe(k), anc = pai && ancoraDe(GK(pai)) === k;
    return `<div class="rg-no rg-g${sel ? " rg-sel" : ""}" data-no="${esc(k)}" draggable="true" ${mg}>
        <input type="checkbox" data-ver-grupo="${g}" ${ns.length && ns.every((n) => pcDe(n).visible) ? "checked" : ""} title="${IDIOMA.t("Mostrar / esconder o grupo")}">
        <span class="rg-nome">${anc ? "⚓ " : ""}▣ ${esc(nomeGrupo(g))} ${trancado(g) ? '<span title="' + IDIOMA.t("Trancado: as peças mexem juntas") + '">🔒</span>' : ""} <span class="rg-etq">${IDIOMA.t("{n} nuvens", { n: ns.length })}</span></span>
        <span class="rg-est rg-est-${e.cod}">${esc(e.txt)}</span></div>` +
      filhosDe(g).map((h) => linhaNo(h, nivel + 1)).join("");
  }
  const arvore = () => filhosDe(null).map((k) => linhaNo(k, 0)).join("");

  function desenhar() {
    const corpo = el("rg-corpo");
    if (!corpo || !st.carregado) return;
    if (premido) { pendente = true; return; }
    const lista = nuvens(), movidas = lista.filter((pc) => !G.descrever(matriz(pc.name)).identidade), k = st.sel;
    if (!lista.length && st.semNuvens) {
      corpo.innerHTML = `<p class="rg-nota">${IDIOMA.t("Este projeto ainda não tem nuvens. O registo junta várias leituras do scanner ou põe-nas nas coordenadas do projeto.")}</p>
        <div class="rg-linha"><a class="botao principal" id="rg-ir-projeto" href="/app/projeto.html?projeto=${encodeURIComponent(PROJETO)}">${IDIOMA.t("Acrescentar nuvens ao projeto")}</a></div>`;
      return;
    }
    corpo.innerHTML = `
      <p class="rg-nota">${IDIOMA.t("Organize as nuvens em grupos (arraste-as na árvore), escolha o grupo e o método e carregue em Registar. Só mexe o que está dentro do grupo. Até guardar, a mudança é só na vista.")}</p>
      <div class="rg-arvore">${arvore() || '<p class="rg-nota">' + IDIOMA.t("Sem nuvens carregadas.") + '</p>'}
        ${Object.keys(grupos()).length ? '<div class="rg-raiz" title="' + IDIOMA.t("Largue aqui para tirar do grupo") + '">' + IDIOMA.t("⤒ largar aqui para tirar do grupo") + '</div>' : ""}</div>
      ${lista.length > 1 ? `<div class="rg-linha"><button data-acao="agrupar" title="${IDIOMA.t("Junta as nuvens (e grupos) ligadas num grupo novo")}">${IDIOMA.t("▣ Agrupar as ligadas")}</button>
        <button data-acao="grupo-vazio" title="${IDIOMA.t("Cria um grupo vazio; depois arraste para ele as nuvens")}">${IDIOMA.t("＋ Grupo vazio")}</button></div>` : ""}
      ${movidas.length ? '<p class="rg-aviso">' + IDIOMA.t("Nuvens movidas: os cortes, o afinamento, os keypoints e a Superfície continuam a usar o ficheiro guardado até as guardar. Os pontos que pickar agora ficam já na posição nova.") + '</p>' : ""}
      ${k ? blocoNo(k) : ""}
      ${window.REGISTO_SECCAO ? window.REGISTO_SECCAO.blocoHtml() : ""}
      <h3>${IDIOMA.t("Guardar")}</h3>
      <p class="rg-nota">${IDIOMA.t("Guarda nuvens novas na posição atual (as originais ficam como estão) e troca-as no projeto.")}</p>
      <div class="rg-linha">${k && nuvensDe(k).some((n) => !G.descrever(matriz(n)).identidade) ? `<button data-acao="gravar-no" ${st.tarefa ? "disabled" : ""}>${IDIOMA.t("Guardar as de {k}…", { k: esc(rotuloNo(k)) })}</button>` : ""}
        <button data-acao="gravar-todas" class="rg-principal" ${movidas.length && !st.tarefa ? "" : "disabled"}>${IDIOMA.t("Guardar todas as movidas…")}</button></div>`;
    desenharEstado();
  }

  /* ---------------------------------------------------------------- o nó escolhido */
  function blocoNo(k) {
    const g = ehG(k) ? idDe(k) : null, e = estadoNo(k), u = unidade(k);
    const dentro = u !== k ? `<p class="rg-aviso">${IDIOMA.t("Está dentro do {u}, que está trancado: mover e ICP mexem esse grupo inteiro. Para mexer só nesta peça, destranque-o.", { u: esc(rotuloNo(u)) })}</p>` : "";
    return `<h3>${esc(nomeNo(k))} <span class="rg-est rg-est-${e.cod}">${esc(e.txt)}</span></h3>
      ${g ? `<div class="rg-linha"><button data-acao="renomear-grupo" data-g="${g}" title="${IDIOMA.t("Mudar o nome")}">${IDIOMA.t("✎ Nome")}</button>
        <button data-acao="trancar" data-g="${g}" title="${trancado(g) ? "Destrancado, cada peça pode mexer sozinha (o registo deixa de valer se mexer)" : "Trancado, as peças mexem sempre juntas"}">${trancado(g) ? "🔓 Destrancar" : "🔒 Trancar"}</button>
        <button data-acao="desagrupar" data-g="${g}" title="${IDIOMA.t("Solta as peças deste grupo (ficam onde estão)")}">${IDIOMA.t("Desagrupar")}</button></div>` : ""}
      ${dentro}
      ${blocoRegistar(k)}
      ${!ehG(k) ? blocoTrocos(k) : ""}
      <details data-abrir="mao" ${st.abertos.mao ? "open" : ""}><summary>${IDIOMA.t("Mover e afinar à mão · {u}", { u: esc(rotuloNo(u)) })}</summary>${blocoMao(u)}</details>`;
  }

  function blocoRegistar(k) {
    const c = cfgDe(k), x = regLer(k), ps = pecasDe(k), anc = ancoraDe(k), ocup = st.tarefa || st.ocupado;
    const metodos = ehG(k) ? Object.keys(METODOS) : ["georref"];
    const sel = (attr, lista, v, f) => `<select data-reg="${attr}">${lista.map((y) => `<option value="${esc(y)}"${String(y) === String(v) ? " selected" : ""}>${f(y)}</option>`).join("")}</select>`;
    const ancora = c.metodo !== "georref" ? `<div class="rg-linha"><label title="${IDIOMA.t("A peça que fica fixa; as outras encostam-se a ela")}">${IDIOMA.t("⚓ Âncora")}</label>${sel("ancora", ps, anc, (p) => esc(rotuloNo(p)))}</div>` : "";
    const graus = c.metodo !== "aproximado" ? `<div class="rg-linha"><label>${IDIOMA.t("Graus")}</label>${sel("modo", Object.keys(MODOS), c.modo, (m) => MODOS[m])}</div>` : "";
    let corpo = "";
    if (ehG(k) && ps.length < 2 && c.metodo !== "georref") corpo = '<p class="rg-nota">' + IDIOMA.t("Este grupo precisa de pelo menos duas peças (arraste nuvens ou grupos para dentro dele).") + '</p>';
    else if (c.metodo === "aproximado") corpo = opcAproximado(k);
    else if (c.metodo === "nuvem") corpo = opcNuvem(k, c);
    else if (c.metodo === "pontos") corpo = opcPontos(k, c);
    else corpo = opcGeorref(k, c);
    const r = x.registo;
    return `<div class="rg-caixa">
      <h4 style="margin-top:2px">${ehG(k) ? IDIOMA.t("Registar este grupo") : IDIOMA.t("Registar esta nuvem")}</h4>
      ${ehG(k) ? `<div class="rg-metodos">${metodos.map((m) => `<button data-acao="metodo" data-m="${m}" class="${m === c.metodo ? "rg-ativo" : ""}">${METODOS[m]}</button>`).join("")}</div>`
               : '<p class="rg-nota">' + IDIOMA.t("Uma nuvem sozinha só se georreferencia (pontos de controlo). Para a juntar a outras, ponha-as num grupo.") + '</p>'}
      ${ancora}${graus}${juntasDe(k).length && c.metodo !== "aproximado" && !(c.metodo === "georref" && c.sub !== "acertar") ? `<div class="rg-linha">
        <label title="${IDIOMA.t("Os troços seguidos de uma leitura ficam presos por juntas: firmes na translação (sem degraus) e flexíveis na rotação")}">${IDIOMA.t("Juntas ({n})", { n: juntasDe(k).length })}</label>
        <select data-flex>${Object.entries(FLEX).map(([kk, f]) => `<option value="${kk}"${kk === flexJuntas() ? " selected" : ""}>${f.nome}</option>`).join("")}</select></div>` : ""}${corpo}
      ${r ? relatorio(k, r) : ""}
      ${r && r.antes ? `<div class="rg-linha"><button data-acao="antes-registo" ${ocup ? "disabled" : ""} title="${ehG(k) ? IDIOMA.t("Põe as nuvens deste grupo onde estavam antes deste registo") : IDIOMA.t("Põe as nuvens deste nó onde estavam antes deste registo")}">${IDIOMA.t("↶ Voltar a antes deste registo")}</button>
        <span class="rg-nota" style="margin:0">${esc(new Date(r.quando).toLocaleString(IDIOMA.locale))}</span></div>` : ""}
      </div>`;
  }
  const botaoRegistar = (k, txt, titulo = "", extra = "") => `<div class="rg-linha"><button data-acao="registar" class="rg-principal" ${st.tarefa || st.ocupado ? "disabled" : ""} title="${esc(titulo)}">${txt}</button>${extra}</div>`;
  const icpOpcoes = () => { const c = icpCfg(), op = (lista, v, f) => lista.map((y) => `<option value="${y}"${String(y) === String(v) ? " selected" : ""}>${f(y)}</option>`).join("");
    return `<div class="rg-linha"><label>${IDIOMA.t("Procura até")}</label><select data-icp="dmax">${op([0.25, 0.5, 1, 2, 5], c.dmax, (v) => fmt(v, v < 1 ? 2 : 0) + " m")}</select>
      <label>${IDIOMA.t("Resolução")}</label><select data-icp="voxel">${op([0.02, 0.05, 0.1, 0.2, 0.5], c.voxel, (v) => fmt(v, 2) + " m")}</select></div>`; };

  function opcAproximado(k) {
    const c = icpCfg();
    return `<p class="rg-nota">${IDIOMA.t("Procura sozinho onde fica cada peça (rumo e translação, pelas paredes, muros e alturas; nuvens niveladas, como o SLAM), contra a âncora e as que já ficaram postas, e afina por ICP. Bom para começar; depois, nuvem-a-nuvem.")}</p>
      ${icpOpcoes()}
      <div class="rg-linha"><label><input type="checkbox" data-icp="zona" ${c.zona ? "checked" : ""}> ${IDIOMA.t("Só a zona à vista (em Planta)")}</label></div>
      ${botaoRegistar(k, IDIOMA.t("Aproximar as peças"), IDIOMA.t("Uma de cada vez, pela ordem da árvore; pode voltar atrás"))}`;
  }
  /* ---------------------------------------------------------------- troços de uma leitura SLAM (registo_trocos.py) */
  // st.estado.juntas: [{a, b, rel, centro_b, junta, L, modo, usar, leitura}] — como um par, com pesos dados pela flexibilidade
  const FLEX = { firme: { nome: IDIOMA.t("firmes (quase rígida)"), r: 0.01, t: 0.005 }, normal: { nome: IDIOMA.t("normais (~0,1% de deriva)"), r: 0.05, t: 0.01 },
                 solta: { nome: IDIOMA.t("soltas (deriva forte)"), r: 0.2, t: 0.02 } };
  const juntas = () => (st.estado.juntas = st.estado.juntas || []);
  const flexJuntas = () => (FLEX[st.estado.juntas_flex] ? st.estado.juntas_flex : "normal");
  function pesosJunta() { const f = FLEX[flexJuntas()], wr = 1 / ((f.r * Math.PI / 180) * 100) ** 2, wt = 1 / f.t ** 2; return [wr, wr, wr, wt, wt, wt]; }
  const juntasDe = (k) => { const ns = new Set(nuvensDe(k));
    return juntas().filter((j) => ns.has(j.a) && ns.has(j.b) && pecaEm(k, j.a) !== pecaEm(k, j.b)); };
  function blocoTrocos(k) {
    const n = idDe(k), x = st.estado.nuvens[n] || {};
    if (x.troco) return `<p class="rg-nota">${IDIOMA.t("Troço {n} de {de} (preso aos vizinhos por juntas).", { n: x.troco.i + 1, de: esc(limpo(x.de)) })}</p>`;
    const passo = st.passoTrocos || 100;
    return `<details><summary>${IDIOMA.t("Deriva (SLAM): partir em troços")}</summary>
      <p class="rg-nota">${IDIOMA.t("Uma leitura SLAM deriva ao longo do percurso (0,1–0,2% é normal) e um registo rígido não a põe certa em todo o lado. Partida em troços pela ordem do percurso (GpsTime), cada troço vira uma peça, presa aos vizinhos por juntas que a deixam vergar. Guarda nuvens novas ao lado da original (que não muda, mas sai do projeto).")}</p>
      <div class="rg-linha"><label>${IDIOMA.t("Troços de")}</label><select data-passo-trocos>${[50, 75, 100, 150, 200].map((v) => `<option value="${v}"${v === passo ? " selected" : ""}>${IDIOMA.t("{v} m de caminho", { v })}</option>`).join("")}</select>
        <button data-acao="partir" ${st.tarefa || st.ocupado ? "disabled" : ""}>${IDIOMA.t("✂ Partir em troços…")}</button></div></details>`;
  }
  async function partirTrocos(n) {
    const passo = st.passoTrocos || 100;
    let pl;
    try {
      const resp = await fetch("/api/registo/trocos/planear", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projeto: PROJETO, nuvem: n, passo }) });
      pl = await resp.json();
      if (!resp.ok) throw new Error(pl.erro || resp.status);
    } catch (e) { return mensagem(IDIOMA.t("Não foi possível partir: {erro}", { erro: e.message }), true); }
    if (pl.existentes.length) return mensagem(IDIOMA.t("Já existem troços desta nuvem ({lista}). Apague-os primeiro.", { lista: pl.existentes.map(limpo).join(", ") }), true);
    const ligs = st.estado.ligacoes.filter((l) => l.nuvem === n || (l.alvo && l.alvo.tipo === "nuvem" && l.alvo.nuvem === n));
    const nPares = blocoCfg().pares.filter((p) => p.a === n || p.b === n).length;
    if (!confirm(IDIOMA.t("Partir {n} ({comprimento} m de caminho em {n2} min) em {n3} troços de ~{passo} m?", { n: limpo(n), comprimento: fmt(pl.comprimento, 0), n2: fmt(pl.duracao / 60, 1), n3: pl.trocos.length, passo }) + "\n\n" +
                 IDIOMA.t("Guarda {n} nuvens novas (~{gb} GB no total) ao lado da original, que não muda mas sai do projeto.", { n: pl.trocos.length, gb: fmt(pl.tamanho / 1e9, 1) }) + "\n" +
                 IDIOMA.t("{n} ponto(s) marcado(s) passam para o troço certo (pelo tempo).", { n: ligs.length }) +
                 (nPares ? " " + IDIOMA.t("Os {n} pares medidos com esta leitura são esquecidos (meça-os outra vez).", { n: nPares }) : ""))) return;
    const pontos = [];
    for (const l of ligs) { if (l.nuvem === n) pontos.push({ id: l.id, s: l.s }); if (l.alvo && l.alvo.nuvem === n) pontos.push({ id: l.id + "#alvo", s: l.alvo.s }); }
    await gravarDepois(0);                                             // o servidor parte do registo como está agora
    st.ocupado = true; desenhar();
    let r;
    try { r = await correrTarefa("/api/registo/trocos/partir", { nuvem: n, cortes: pl.cortes, pontos }, "A partir…"); }
    catch (e) { st.ocupado = false; desenhar(); return mensagem(IDIOMA.t("Não foi possível partir: {erro}", { erro: e.message }), true); }
    // o servidor já trocou a leitura pelos troços no registo.json e no projeto (mesmo que a página fosse fechada)
    clearTimeout(tGravar);                                             // nada da página por cima do que o servidor gravou
    const perdidos = r.perdidos || [];
    mensagem(IDIOMA.t("{nuvem} partida em {n} troços ({min} min).", { nuvem: limpo(n), n: r.trocos.length, min: fmt((r._tempo || 0) / 60, 1) }) +
      (perdidos.length ? " " + IDIOMA.t("{n} ponto(s) sem nuvem por perto ficaram no 1.º troço: confirme-os.", { n: perdidos.length }) : "") + " " + IDIOMA.t("A recarregar…"), !!perdidos.length);
    setTimeout(() => location.reload(), perdidos.length ? 4000 : 1200);
  }

  const paresDe = (k) => { const ns = new Set(nuvensDe(k));
    return blocoCfg().pares.filter((p) => ns.has(p.a) && ns.has(p.b) && pecaEm(k, p.a) !== pecaEm(k, p.b)); };
  function tabelaPares(k) {
    const pares = paresDe(k), r = regLer(k).registo, res = r && r.res && r.res.pares;
    if (!pares.length) return '<p class="rg-nota">' + IDIOMA.t("Ainda sem pares medidos entre as peças deste grupo.") + '</p>';
    return `<table class="rg-tab"><thead><tr><th></th><th>${IDIOMA.t("Par")}</th><th class="n">${IDIOMA.t("Sobrep.")}</th><th class="n" title="${IDIOMA.t("Dispersão da distância ao plano no encaixe do par (inclui vegetação e ruído)")}">${IDIOMA.t("Encaixe")}</th><th class="n" title="${IDIOMA.t("Resíduo do par depois do último registo")}">${IDIOMA.t("Resíduo")}</th></tr></thead><tbody>
      ${pares.map((p) => { const i = blocoCfg().pares.indexOf(p), rp = res ? res.find((q) => q.a === p.a && q.b === p.b) : null;
        return `<tr class="${p.usar === false || p.erro ? "rg-off" : ""}"><td><input type="checkbox" data-par="${i}" ${p.usar === false || p.erro ? "" : "checked"} ${p.erro ? "disabled" : ""}></td>
          <td title="${esc(limpo(p.a) + " ↔ " + limpo(p.b) + " " + (p.avisos || []).join(" "))}">${esc(curto(p.a, 12))} ↔ ${esc(curto(p.b, 12))}</td>
          ${p.erro ? `<td colspan="3" class="n" style="color:#8b949c">${esc(p.erro)}</td>` :
            `<td class="n">${fmt(p.sobreposicao * 100, 0)}%</td><td class="n">${IDIOMA.t("{sigma} cm", { sigma: cm(p.sigma) })}</td>
             <td class="n${rp && !semControlo(rp) && (rp.suspeito || rp.mm / 1000 > tol().par) ? " rg-mau" : ""}" ${rp && semControlo(rp) ? `title="${SEM_CONTROLO}" style="color:#8b949c"` : ""}>${rp ? (semControlo(rp) ? "sem controlo" : `${fmt(rp.mm / 10, 1)} cm · ${fmt(rp.graus, 3)}°`) : ""}</td>`}</tr>`; }).join("")}
      </tbody></table>`;
  }
  function opcNuvem(k) {
    const n = paresDe(k).filter((p) => !p.erro).length;
    return `<p class="rg-nota">${IDIOMA.t("Mede por ICP cada par de peças que se sobrepõe e ajusta-as todas ao mesmo tempo, com a âncora fixa. Aproxime-as primeiro (método Aproximado ou à mão) a menos da distância de procura.")}</p>
      ${icpOpcoes()}
      ${botaoRegistar(k, IDIOMA.t("Registar (medir os pares e ajustar)"), "", n ? `<button data-acao="reajustar" ${st.tarefa || st.ocupado ? "disabled" : ""} title="${IDIOMA.t("Ajusta com os pares já medidos (não volta a correr o ICP)")}">${IDIOMA.t("Só reajustar")}</button>` : "")}
      ${tabelaPares(k)}`;
  }
  function tabelaComuns(k) {
    const ligs = comunsDe(k);
    if (!ligs.length) return '<p class="rg-nota">' + IDIOMA.t("Ainda sem pontos em comum. Marque um ponto bem definido (esquina, alvo, canto de lancil) numa peça e depois o mesmo ponto noutra.") + '</p>';
    return `<table class="rg-tab"><thead><tr><th></th><th>${IDIOMA.t("Ponto")}</th><th>${IDIOMA.t("Em")}</th><th>${IDIOMA.t("E em")}</th><th class="n">${IDIOMA.t("cm")}</th><th></th></tr></thead><tbody>
      ${ligs.map((l) => { const r = residuo(l);
        return `<tr class="${l.usar === false ? "rg-off" : ""}"><td><input type="checkbox" data-usar="${l.id}" ${l.usar === false ? "" : "checked"} title="${IDIOMA.t("Usar no ajuste")}"></td>
          <td><input type="text" data-nome="${l.id}" value="${esc(l.nome)}" style="width:40px;min-width:0"></td>
          <td title="${esc(limpo(l.nuvem))}">${esc(curto(l.nuvem, 12))}</td>
          <td>${l.alvo ? `<span title="${esc(limpo(l.alvo.nuvem))}">${esc(curto(l.alvo.nuvem, 12))}</span>` : ""}
            <button data-acao="alvo-nuvem" data-id="${l.id}" class="${st.rato === "alvo" && st.alvoDe === l.id ? "rg-ativo" : ""}" title="${IDIOMA.t("Marcar o mesmo ponto noutra peça")}">◎</button></td>
          <td class="n${r && r.d3 > tol().ponto ? " rg-mau" : ""}">${r ? `<b>${cm(r.d3)}</b>` : "–"}</td>
          <td><button data-acao="tirar" data-id="${l.id}" title="${IDIOMA.t("Tirar este ponto")}">✕</button></td></tr>`; }).join("")}
      </tbody></table>`;
  }
  function opcPontos(k) {
    const b = blocoCfg(), ok = comunsDe(k).filter((l) => l.alvo && l.usar !== false).length;
    return `<p class="rg-nota">${IDIOMA.t("Junta as peças pelos pontos que marca em duas delas; ajusta-as todas ao mesmo tempo, com a âncora fixa.")}</p>
      <div class="rg-linha"><button data-acao="marcar-comum" class="${st.rato && st.ctx && st.ctx.para === "nuvem" ? "rg-ativo" : ""}">${IDIOMA.t("＋ Marcar ponto em comum")}</button>
        <label>${IDIOMA.t("σ da marcação")}</label><select data-bloco="marcacao">${[0.01, 0.02, 0.03, 0.05, 0.1].map((v) => `<option value="${v}"${v === b.sigma.marcacao ? " selected" : ""}>${IDIOMA.t("{v} cm", { v: cm(v) })}</option>`).join("")}</select></div>
      ${tabelaComuns(k)}
      ${botaoRegistar(k, IDIOMA.t("Registar pelos pontos ({n})", { n: ok }))}`;
  }
  function tabelaControlo(k) {
    const ligs = controlosDe(k);
    if (!ligs.length) return '<p class="rg-nota">' + IDIOMA.t("Ainda sem pontos de controlo. Importe os pontos de GPS / estação total no projeto e marque-os nas nuvens (o alvo mais próximo é sugerido).") + '</p>';
    const rs = (f) => ligs.filter(f).map(residuo).filter(Boolean), emq = (xs, g) => Math.sqrt(xs.reduce((s, r) => s + g(r) ** 2, 0) / xs.length);
    const us = rs((l) => l.usar !== false), va = rs((l) => l.usar === false);
    return `<table class="rg-tab"><thead><tr><th title="${IDIOMA.t("Ligado: entra no ajuste. Desligado: só validação")}">${IDIOMA.t("Usar")}</th><th>${IDIOMA.t("Ponto")}</th><th>${IDIOMA.t("Em")}</th><th>${IDIOMA.t("Alvo")}</th><th class="n">ΔE</th><th class="n">ΔN</th><th class="n">ΔZ</th><th class="n">${IDIOMA.t("cm")}</th><th></th></tr></thead><tbody>
      ${ligs.map((l) => { const r = residuo(l);
        return `<tr class="${l.usar === false ? "rg-off" : ""}"><td><input type="checkbox" data-usar="${l.id}" ${l.usar === false ? "" : "checked"} title="${IDIOMA.t("Ligado: entra no ajuste. Desligado: só validação")}"></td>
          <td><input type="text" data-nome="${l.id}" value="${esc(l.nome)}" style="width:40px;min-width:0"></td>
          <td title="${esc(limpo(l.nuvem))}">${esc(curto(l.nuvem, 12))}</td>
          <td><input type="text" data-alvo="${l.id}" value="${esc(textoAlvo(l.alvo))}" placeholder="${IDIOMA.t("n.º ou E N Z")}" list="rg-nums"></td>
          ${r ? `<td class="n">${cm(r.dx)}</td><td class="n">${cm(r.dy)}</td><td class="n">${cm(r.dz)}</td><td class="n${r.d3 > tol().ponto ? " rg-mau" : ""}"><b>${cm(r.d3)}</b></td>` : '<td colspan="4" class="n" style="color:#8b949c">' + IDIOMA.t("sem alvo") + '</td>'}
          <td><button data-acao="tirar" data-id="${l.id}" title="${IDIOMA.t("Tirar este ponto")}">✕</button></td></tr>`; }).join("")}
      </tbody></table><datalist id="rg-nums">${pontosProjeto().slice(0, 5000).map((p) => `<option value="${esc(p.num)}">${esc(p.desc || "")}</option>`).join("")}</datalist>
      <dl class="rg-dados">${us.length ? `<dt>${IDIOMA.t("Ajuste ({n}) · agora", { n: us.length })}</dt><dd>planta ${cm(emq(us, (r) => r.d2))} · Z ${cm(emq(us, (r) => r.dz))} cm (EMQ)</dd>` : ""}
        ${va.length ? `<dt>${IDIOMA.t("Validação ({n}) · agora", { n: va.length })}</dt><dd><b>planta ${cm(emq(va, (r) => r.d2))} · Z ${cm(emq(va, (r) => r.dz))} cm</b></dd>` : ""}</dl>`;
  }
  function opcGeorref(k, c) {
    const b = blocoCfg(), n = controlosDe(k).filter((l) => l.usar !== false && alvoMundo(l)).length;
    const ss = (key, v) => `<select data-bloco="${key}">${[0.005, 0.01, 0.02, 0.03, 0.05, 0.1].map((x) => `<option value="${x}"${x === v ? " selected" : ""}>${IDIOMA.t("{x} cm", { x: cm(x) })}</option>`).join("")}</select>`;
    const sub = ehG(k) ? `<div class="rg-linha" style="flex-direction:column;align-items:flex-start;gap:2px">
        <label><input type="radio" name="rg-sub" data-reg="sub" value="rigido" ${c.sub !== "acertar" ? "checked" : ""}> ${IDIOMA.t("<b>Rígido</b>: o grupo inteiro mexe como uma peça; os pontos validam e não deformam")}</label>
        <label><input type="radio" name="rg-sub" data-reg="sub" value="acertar" ${c.sub === "acertar" ? "checked" : ""}> ${IDIOMA.t("<b>Pontos + nuvem-a-nuvem</b>: as peças acertam entre si (pares e pontos em comum) e nos pontos de controlo")}</label></div>` : "";
    const pares = c.sub === "acertar" && ehG(k) ? `<h4>${IDIOMA.t("Pares entre as peças")}</h4>${icpOpcoes()}
      <div class="rg-linha"><button data-acao="medir-pares" ${st.tarefa || st.ocupado ? "disabled" : ""}>${IDIOMA.t("Medir os pares (ICP)")}</button></div>${tabelaPares(k)}` : "";
    return `<p class="rg-nota">${ehG(k) ? IDIOMA.t("Encaixa o grupo nos pontos de GPS ou estação total. Desligue \"usar\" nos pontos que quer só para validação (cota, por exemplo).")
      : IDIOMA.t("Encaixa a nuvem nos pontos de GPS ou estação total. Desligue \"usar\" nos pontos que quer só para validação (cota, por exemplo).")}</p>
      ${sub}
      <div class="rg-linha"><label>${IDIOMA.t("σ controlo: planta")}</label>${ss("planta", b.sigma.planta)}<label>Z</label>${ss("z", b.sigma.z)}</div>
      <div class="rg-linha"><button data-acao="marcar-controlo" class="${st.rato && st.ctx && st.ctx.para === "ponto" ? "rg-ativo" : ""}">${IDIOMA.t("＋ Marcar ponto de controlo")}</button>
        <button data-acao="csv" ${controlosDe(k).length ? "" : "disabled"}>${IDIOMA.t("Resíduos (CSV)")}</button></div>
      ${tabelaControlo(k)}
      ${pares}
      ${botaoRegistar(k, n === 1 ? IDIOMA.t("Georreferenciar (1 ponto)") : IDIOMA.t("Georreferenciar ({n} pontos)", { n }),
        IDIOMA.t("Precisa de pelo menos {n} pontos com \"usar\" ({modo})", { n: MINIMO[c.modo], modo: MODOS[c.modo] }))}`;
  }

  function relatorio(k, r) {
    const t = tol(), res = r.res || {};
    const tols = `<div class="rg-linha"><label>${IDIOMA.t("Tolerância: pares")}</label><select data-tol="par">${[0.005, 0.01, 0.02, 0.03, 0.05, 0.1].map((v) => `<option value="${v}"${v === t.par ? " selected" : ""}>${IDIOMA.t("{v} cm", { v: cm(v) })}</option>`).join("")}</select>
      <label>${IDIOMA.t("pontos")}</label><select data-tol="ponto">${[0.01, 0.02, 0.03, 0.05, 0.1, 0.2].map((v) => `<option value="${v}"${v === t.ponto ? " selected" : ""}>${IDIOMA.t("{v} cm", { v: cm(v) })}</option>`).join("")}</select></div>`;
    let corpo = "";
    if (r.metodo === "aproximado") {
      corpo = `<table class="rg-tab"><thead><tr><th>${IDIOMA.t("Peça")}</th><th class="n" title="${IDIOMA.t("Quanto o melhor encaixe se destaca do segundo (≥ 1,15 é seguro)")}">${IDIOMA.t("Confiança")}</th><th class="n" title="${IDIOMA.t("Distância ao plano depois do ICP (EMQ)")}">${IDIOMA.t("ICP")}</th></tr></thead><tbody>
        ${(res.pecas || []).map((p) => `<tr><td title="${esc(p.nome)}">${esc(curto(p.nome, 22))}</td>${p.erro ? `<td colspan="2" class="n rg-mau">${esc(p.erro)}</td>` :
          `<td class="n${p.confianca < 1.15 ? " rg-mau" : ""}">${fmt(Math.min(p.confianca, 9.99), 2)}${p.confianca < 1.15 ? " ⚠" : ""}</td><td class="n">${p.emq != null ? cm(p.emq) + " cm" : "–"}</td>`}</tr>`).join("")}
        </tbody></table>
        ${(res.pecas || []).some((p) => p.confianca < 1.15) ? '<p class="rg-aviso">' + IDIOMA.t("As peças com ⚠ tinham encaixes parecidos: confira-as (escolha a peça → \"Mover e afinar à mão\" → Encontrar a posição, para ver as alternativas).") + '</p>' : ""}`;
    } else {
      const val = (res.pontos || []).filter((p) => !p.usado && p.tipo === "abs"), emq = (ps, f) => Math.sqrt(ps.reduce((s, p) => s + f(p) ** 2, 0) / ps.length);
      const pares = (res.pares || []).filter((p) => !p.interno && !p.junta);
      corpo = `<dl class="rg-dados"><dt>${IDIOMA.t("σ0 (a posteriori)")}</dt><dd>${res.sigma0 == null ? IDIOMA.t("sem redundância") : `<b>${fmt(res.sigma0, 2)}</b>`} · ${IDIOMA.t("redundância {n}", { n: res.redundancia ?? "–" })}</dd>
          ${r.pior.par != null ? `<dt>${IDIOMA.t("Pior par")}</dt><dd class="${r.pior.par > t.par ? "rg-mau" : ""}"><b>${IDIOMA.t("{par} cm", { par: cm(r.pior.par) })}</b> ${IDIOMA.t("({n} pares)", { n: pares.length })}</dd>` : ""}
          ${r.pior.semControlo ? `<dt title="${SEM_CONTROLO}">${IDIOMA.t("Sem controlo")}</dt><dd title="${SEM_CONTROLO}">${IDIOMA.t("{semControlo} observação(ões): nada as confere", { semControlo: r.pior.semControlo })}</dd>` : ""}
          ${r.pior.dobra != null ? `<dt title="${IDIOMA.t("Quanto os troços seguidos dobraram uns em relação aos outros (rotação) e o degrau na costura (translação)")}">${IDIOMA.t("Juntas ({n})", { n: (res.pares || []).filter((p) => p.junta).length })}</dt>
            <dd class="${(r.pior.degrau || 0) > t.par ? "rg-mau" : ""}">${IDIOMA.t("dobra até")} <b>${fmt(r.pior.dobra, 3)}°</b> ${IDIOMA.t("· degrau até {n} cm", { n: cm(r.pior.degrau || 0) })}</dd>` : ""}
          ${r.pior.ponto != null ? `<dt>${IDIOMA.t("Pior ponto do ajuste")}</dt><dd class="${r.pior.ponto > t.ponto ? "rg-mau" : ""}"><b>${IDIOMA.t("{ponto} cm", { ponto: cm(r.pior.ponto) })}</b></dd>` : ""}
          ${val.length ? `<dt>${IDIOMA.t("Validação ({n} pts)", { n: val.length })}</dt><dd class="${(r.pior.validacao || 0) > t.ponto ? "rg-mau" : ""}"><b>${IDIOMA.t("planta {p} · Z {z} cm", { p: cm(emq(val, (p) => p.d2)), z: cm(emq(val, (p) => p.dZ)) })}</b> ${IDIOMA.t("(EMQ)")}</dd>` : ""}</dl>
        ${(res.pecas || []).length ? `<table class="rg-tab"><thead><tr><th>${IDIOMA.t("Peça")}</th><th class="n">${IDIOMA.t("ΔE · ΔN · ΔZ (cm)")}</th><th class="n">${IDIOMA.t("Rumo")}</th></tr></thead><tbody>
          ${res.pecas.map((p) => `<tr><td title="${esc(p.nome)}">${esc(curto(p.nome, 20))}</td><td class="n">${p.fixa ? IDIOMA.t("âncora") : p.livre ? p.de.map((v) => cm(v)).join(" · ") : IDIOMA.t("não mexeu")}</td>
            <td class="n">${p.livre ? fmt(p.rumo, 4) + "°" : ""}</td></tr>`).join("")}</tbody></table>` : ""}
        ${(res.pontos || []).length ? `<table class="rg-tab"><thead><tr><th>${IDIOMA.t("Ponto")}</th><th>${IDIOMA.t("Em")}</th><th></th><th class="n">ΔE</th><th class="n">ΔN</th><th class="n">ΔZ</th><th class="n">${IDIOMA.t("cm")}</th></tr></thead><tbody>
          ${res.pontos.map((p) => `<tr class="${p.usado ? "" : "rg-off"}"><td>${esc(p.nome)}</td><td title="${esc(limpo(p.nuvem))}">${esc(curto(p.nuvem, 12))}</td>
            <td class="rg-etq">${p.tipo === "nuvem" ? "◎" : p.usado ? "ajuste" : "validação"}</td>
            <td class="n">${cm(p.dE)}</td><td class="n">${cm(p.dN)}</td><td class="n">${cm(p.dZ)}</td>${semControlo(p) ? `<td class="n" style="color:#8b949c" title="${SEM_CONTROLO}">${IDIOMA.t("s/ ctrl.")}</td>`
              : `<td class="n${p.suspeito || p.d3 > t.ponto ? " rg-mau" : ""}"><b>${cm(p.d3)}</b></td>`}</tr>`).join("")}
          </tbody></table>` : ""}`;
    }
    return `<h4>Resultado · ${METODOS[r.metodo]}${r.modo && r.metodo !== "aproximado" ? " · " + esc(MODOS[r.modo] || r.modo) : ""}</h4>
      ${corpo}${(res.avisos || []).map((a) => `<p class="rg-aviso">${esc(a)}</p>`).join("")}${tols}`;
  }

  /* ---------------------------------------------------------------- mover e afinar à mão (uma peça) */
  const icpCfg = () => { const c = (st.estado.icp = st.estado.icp || {});
    for (const [kk, v] of Object.entries({ ref: "", modo: "rumo", voxel: 0.1, dmax: 1, zona: false })) if (c[kk] === undefined) c[kk] = v;
    return c; };
  function blocoMao(u) {
    const ms = new Set(nuvensDe(u)), c = icpCfg(), refs = nuvens().filter((pc) => !ms.has(pc.name)), so1 = !ehG(u);
    const M = so1 ? matriz(idDe(u)) : null, passo = (v, a) => `<option value="${v}"${Number(v) === a ? " selected" : ""}>`;
    const op = (lista, v, f) => lista.map((y) => `<option value="${y}"${String(y) === String(v) ? " selected" : ""}>${f(y)}</option>`).join("");
    const r = st.icpRes && st.icpRes.no === u ? st.icpRes : null, ocup = st.tarefa || st.ocupado;
    return `<div class="rg-linha"><label>${IDIOMA.t("Passo")}</label><select data-passo>${["0.01", "0.1", "1", "10", "100"].map((v) => `${passo(v, st.passo)}${fmt(v, Number(v) < 1 ? 2 : 0)} m</option>`).join("")}</select>
        <label>${IDIOMA.t("Rodar")}</label><select data-passo-ang>${["0.01", "0.1", "1", "5", "45"].map((v) => `${passo(v, st.passoAng)}${fmt(v, Number(v) < 1 ? 2 : 0)}°</option>`).join("")}</select></div>
      <div class="rg-grelha">
        <button data-m="0,1,0" title="${IDIOMA.t("Norte")}">N ↑</button><button data-m="0,-1,0" title="${IDIOMA.t("Sul")}">S ↓</button><button data-m="-1,0,0" title="${IDIOMA.t("Oeste")}">O ←</button><button data-m="1,0,0" title="${IDIOMA.t("Este")}">E →</button>
        <button data-m="0,0,1" title="${IDIOMA.t("Subir")}">Z +</button><button data-m="0,0,-1" title="${IDIOMA.t("Descer")}">Z −</button><button data-r="1" title="${IDIOMA.t("Rodar no sentido contrário ao dos ponteiros, em torno do centro")}">⟲</button><button data-r="-1" title="${IDIOMA.t("Rodar no sentido dos ponteiros, em torno do centro")}">⟳</button>
      </div>
      <div class="rg-linha"><button data-acao="arrastar" class="${st.rato === "arrastar" ? "rg-ativo" : ""}" title="${IDIOMA.t("Arrastar no 3D (melhor em Planta). Shift + arrastar roda em torno do centro. Esc termina.")}">${IDIOMA.t("✥ Arrastar com o rato")}</button>
        ${so1 ? `<button data-acao="repor" ${G.descrever(M).identidade ? "disabled" : ""} title="${IDIOMA.t("Volta a nuvem à posição do ficheiro")}">${IDIOMA.t("Repor")}</button>` : ""}
        <button data-acao="desfazer" ${st.hist.length ? "" : "disabled"}>${IDIOMA.t("Desfazer")}</button></div>
      <dl class="rg-dados" id="rg-estado"></dl>
      <h4>${IDIOMA.t("Encostar às outras (ICP)")}</h4>
      <div class="rg-linha"><label>${IDIOMA.t("Referência")}</label><select data-icp="ref">${'<option value="">' + IDIOMA.t("todas as outras ligadas") + '</option>' + refs.map((pc) => `<option value="${esc(pc.name)}"${pc.name === c.ref ? " selected" : ""}>${esc(limpo(pc.name))}</option>`).join("")}</select></div>
      <div class="rg-linha"><label>${IDIOMA.t("Graus")}</label><select data-icp="modo">${op(Object.keys(MODOS), c.modo, (kk) => MODOS[kk])}</select></div>
      ${icpOpcoes()}
      <div class="rg-linha"><label><input type="checkbox" data-icp="zona" ${c.zona ? "checked" : ""}> ${IDIOMA.t("Só a zona à vista (em Planta)")}</label></div>
      <div class="rg-linha"><button data-acao="grosseiro" ${refs.length && !ocup ? "" : "disabled"} title="${IDIOMA.t("Procura o rumo e a translação sem aproximar à mão (nuvens niveladas), pelas paredes, muros e alturas; depois afina por ICP")}">${IDIOMA.t("Encontrar a posição")}</button>
        <button data-acao="icp" class="rg-principal" ${refs.length && !ocup ? "" : "disabled"} title="${IDIOMA.t("Corre na zona de sobreposição; pode desfazer")}">${IDIOMA.t("Afinar por ICP")}</button></div>
      ${blocoGrosseiro(u)}
      ${r ? `<dl class="rg-dados"><dt>${IDIOMA.t("Distância ao plano (EMQ)")}</dt><dd>${cm(r.antes.emq)} → <b>${IDIOMA.t("{emq} cm", { emq: cm(r.depois.emq) })}</b></dd>
        <dt>${IDIOMA.t("Mediana")}</dt><dd>${IDIOMA.t("{mediana} → {mediana2} cm", { mediana: cm(r.antes.mediana), mediana2: cm(r.depois.mediana) })}</dd>
        <dt>${IDIOMA.t("Sobreposição")}</dt><dd>${fmt(r.antes.sobreposicao * 100, 0)} → ${fmt(r.depois.sobreposicao * 100, 0)} %</dd>
        <dt>${IDIOMA.t("Pontos")}</dt><dd>${Number(r.escalas[r.escalas.length - 1].pontos).toLocaleString("pt-PT")} · ${fmt(r.tempo, 1)} s</dd></dl>
        ${r.avisos.map((a) => `<p class="rg-aviso">${esc(a)}</p>`).join("")}` : ""}`;
  }
  function blocoGrosseiro(u) {
    const r = st.grossoRes && st.grossoRes.no === u ? st.grossoRes : null;
    if (!r) return "";
    return `<dl class="rg-dados"><dt>${IDIOMA.t("Posição encontrada")}</dt><dd>${IDIOMA.t("confiança")} <b>${fmt(Math.min(r.confianca, 9.99), 2)}</b> ${IDIOMA.t("· células de {g} m · {tempo} s", { g: fmt(r.g, 1), tempo: fmt(r.tempo, 0) })}</dd></dl>
      <table class="rg-tab"><thead><tr><th></th><th class="n">${IDIOMA.t("Rumo")}</th><th class="n">ΔE · ΔN · ΔZ (m)</th><th class="n" title="${IDIOMA.t("Correlação normalizada dos mapas (0 a 1)")}">${IDIOMA.t("Encaixe")}</th><th></th></tr></thead><tbody>
      ${r.candidatos.map((c, i) => `<tr><td>${i + 1}${i === r.aplicado ? " ✓" : ""}</td><td class="n">${fmt(c.rumo, 1)}°</td>
        <td class="n">${c.deslocamento.map((v) => fmt(v, 1)).join(" · ")}</td><td class="n">${fmt(c.score, 2)}</td>
        <td><button data-acao="candidato" data-i="${i}" title="${IDIOMA.t("Pôr nesta posição e afinar por ICP (pode desfazer)")}">${IDIOMA.t("Experimentar")}</button></td></tr>`).join("")}
      </tbody></table>${r.avisos.map((a) => `<p class="rg-aviso">${esc(a)}</p>`).join("")}`;
  }
  function desenharEstado() {
    const d = el("rg-estado");
    if (!d || !st.sel) return;
    const u = unidade(st.sel), ns = nuvensDe(u);
    if (!ns.length) { d.innerHTML = ""; return; }
    const n = ns[0], x = G.descrever(matriz(n), (pcDe(n) && pcDe(n)._rg ? pcDe(n)._rg.centro : [0, 0, 0]));
    d.innerHTML = `<dt>${IDIOMA.t("Deslocamento")}${ns.length > 1 ? " (" + esc(curto(n, 14)) + ")" : ""}</dt><dd>E ${fmt(x.de[0])} · N ${fmt(x.de[1])} · Z ${fmt(x.de[2])} m</dd>
      <dt>${IDIOMA.t("Rotação")}</dt><dd>${IDIOMA.t("{g}° em planta", { g: fmt(x.rumo, 4) })}${x.incl > 0.0005 ? " · " + IDIOMA.t("{g}° de inclinação", { g: fmt(x.incl, 4) }) : ""}</dd>`;
  }

  /* ================================================================ pedidos ao servidor */
  async function esperarTarefa(id, texto, pre = "") {
    const t0 = Date.now();
    for (;;) {
      await new Promise((ok) => setTimeout(ok, 1000));
      let t;
      try { t = await (await fetch("/api/registo/tarefa?id=" + id)).json(); } catch (e) { continue; }
      mensagem(`${pre}${t.etapa || texto} (${Math.round((Date.now() - t0) / 1000)} s${t.pontos ? `, ${Number(t.pontos).toLocaleString("pt-PT")} pontos` : ""})`);
      if (t.estado === "erro" || t.estado === "feito") return t;
    }
  }
  async function correrTarefa(url, corpo, texto, pre = "") {          // lança a tarefa e espera; devolve o resultado ou lança erro
    const resp = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projeto: PROJETO, ...corpo }) });
    const r = await resp.json();
    if (!resp.ok) throw new Error(r.erro || resp.status);
    st.tarefa = r.tarefa; desenhar();
    try {
      const t = await esperarTarefa(r.tarefa, texto, pre);
      if (t.estado === "erro") throw new Error(t.erro);
      return { ...t.resultado, _tempo: t.tempo };
    } finally { st.tarefa = null; }
  }
  const comMatriz = (ns) => ns.map((n) => ({ nuvem: n, matriz: matriz(n) }));
  function zonaOuErro(usar) {
    if (!usar) return null;
    const z = zonaVista();
    if (!z) throw new Error(IDIOMA.t("Não consegui tirar a zona à vista: ponha a vista em Planta e aproxime."));
    return z;
  }
  // ICP e procura de um conjunto de nuvens que mexem juntas (moveis) contra as de referência
  const pedirIcp = (moveis, refs, opc = {}, pre = "") => { const c = { ...icpCfg(), ...opc };
    return correrTarefa("/api/registo/icp", { nuvem: moveis[0], matriz: matriz(moveis[0]), grupo: comMatriz(moveis.slice(1)), modo: c.modo, voxel: c.voxel, dmax: c.dmax,
      zona: zonaOuErro(c.zona), referencias: comMatriz(refs) }, "ICP…", pre); };
  const pedirPosicao = (moveis, refs, pre = "") => correrTarefa("/api/registo/grosseiro", { nuvem: moveis[0], matriz: matriz(moveis[0]), grupo: comMatriz(moveis.slice(1)),
    zona: zonaOuErro(icpCfg().zona), referencias: comMatriz(refs) }, IDIOMA.t("A procurar a posição…"), pre);

  // referências do ICP / da procura de uma peça: fora dela; a escolhida, ou as ligadas
  const refsDe = (u, c) => { const ms = new Set(nuvensDe(u)); return nuvens().filter((pc) => !ms.has(pc.name) && (c.ref ? pc.name === c.ref : pc.visible)).map((pc) => pc.name); };
  async function afinarIcp(opc = {}) {
    const u = unidade(st.sel), refs = refsDe(u, icpCfg());
    if (!refs.length) return mensagem(IDIOMA.t("Ligue pelo menos uma outra nuvem para servir de referência."), true);
    try {
      const res = await pedirIcp(nuvensDe(u), refs, opc);
      st.icpRes = { ...res, no: u };
      mudar(() => moverNo(u, res.D));
      mensagem(IDIOMA.t("ICP feito: distância ao plano {emq} → {emq2} cm. Desfazer volta atrás.", { emq: cm(res.antes.emq), emq2: cm(res.depois.emq) }));
    } catch (e) { desenhar(); mensagem(IDIOMA.t("O ICP falhou: {erro}", { erro: e.message }), true); }
  }
  async function encontrarPosicao() {
    const u = unidade(st.sel), refs = refsDe(u, icpCfg());
    if (!refs.length) return mensagem(IDIOMA.t("Ligue pelo menos uma outra nuvem para servir de referência."), true);
    let r;
    try { r = await pedirPosicao(nuvensDe(u), refs); } catch (e) { desenhar(); return mensagem(IDIOMA.t("A procura falhou: {erro}", { erro: e.message }), true); }
    st.grossoRes = { ...r, no: u, M0: instantaneoNo(u), aplicado: null };
    if (r.confianca >= 1.15) return experimentar(0);
    desenhar();
    mensagem(IDIOMA.t("Há {n} encaixes parecidos: experimente-os (cada um afina por ICP; Desfazer volta atrás).", { n: r.candidatos.length }), true);
  }
  async function experimentar(i) {
    const r = st.grossoRes;
    if (!r || r.no !== unidade(st.sel) || !r.candidatos[i]) return;
    r.aplicado = i;
    mudar(() => { for (const [n, M0] of Object.entries(r.M0)) definirMatriz(n, G.mult(r.candidatos[i].D, M0)); });   // sempre da posição de partida
    mensagem(IDIOMA.t("Posição {n} aplicada; a afinar por ICP…", { n: i + 1 }));
    await afinarIcp({ dmax: Math.max(icpCfg().dmax, 2 * r.g) });
  }
  function zonaVista() {                                              // retângulo da vista no plano do centro do que está escolhido
    const r = viewer.renderer.domElement.getBoundingClientRect(), ns = membrosDe(st.sel), z = (ns.length ? centroDe(ns) : centroDe(nuvens().map((pc) => pc.name)))[2];
    const painel = el("rg-bloco") && el("rg-bloco").getBoundingClientRect();     // o painel lateral tapa parte do 3D
    const dir = painel && painel.width && painel.left > r.left + 100 && painel.left < r.right ? painel.left : r.right;
    const cs = [[r.left, r.top], [dir, r.top], [dir, r.bottom], [r.left, r.bottom]].map(([x, y]) => raioPlano({ clientX: x, clientY: y }, z));
    if (cs.some((p) => !p)) return null;
    const xs = cs.map((p) => p[0]), ys = cs.map((p) => p[1]), zona = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    return (zona[2] - zona[0]) * (zona[3] - zona[1]) > 4e6 ? null : zona;
  }

  /* ================================================================ registar um grupo (os quatro métodos) */
  const porDefeito = (o, d) => { for (const kk in d) if (o[kk] === undefined) o[kk] = d[kk]; return o; };   // sem trocar o objeto
  const blocoCfg = () => {
    const b = porDefeito((st.estado.bloco = st.estado.bloco || {}), { pares: [] });
    porDefeito((b.sigma = b.sigma || {}), { planta: 0.02, z: 0.02, marcacao: 0.03 });
    return b;
  };
  async function registar(k, so_reajustar = false) {
    if (st.tarefa || st.ocupado) return;
    const c = cfgDe(k), pai = antepassados(k).find((g) => grupos()[g].registo);
    if (pai && !confirm(IDIOMA.t("{k} está dentro do grupo {pai}, que já está registado: este registo mexe por dentro dele e ele terá de ser registado outra vez. Continuar?", { k: rotuloNo(k), pai: nomeGrupo(pai) }))) return;
    st.ocupado = true; desenhar();
    try {
      if (c.metodo === "aproximado") await registarAproximado(k);
      else if (c.metodo === "nuvem") await registarBloco(k, c, { pares: true, medir: !so_reajustar, fixa: true });
      else if (c.metodo === "pontos") await registarBloco(k, c, { comuns: true, fixa: true });
      else if (c.sub === "acertar" && ehG(k)) await registarBloco(k, c, { pares: true, comuns: true, controlo: true });
      else await registarBloco(k, c, { controlo: true, rigido: true });
    } catch (e) { mensagem(IDIOMA.t("O registo falhou: {erro}", { erro: e.message }), true); }
    st.ocupado = false; st.tarefa = null; desenhar();
  }
  async function registarAproximado(k) {
    const ps = pecasDe(k), anc = ancoraDe(k), antes = instantaneoNo(k), postas = [anc], out = [];
    const outras = ps.filter((p) => p !== anc);
    for (const [i, p] of outras.entries()) {
      const pre = `${i + 1}/${outras.length} · ${rotuloNo(p)}: `, moveis = nuvensDe(p), refs = postas.flatMap(nuvensDe);
      try {
        const r = await pedirPosicao(moveis, refs, pre);
        const D = r.candidatos[0].D;
        mudar(() => { for (const n of moveis) definirMatriz(n, G.mult(D, matriz(n))); });
        let emq = null;
        try { const ic = await pedirIcp(moveis, refs, { dmax: Math.max(icpCfg().dmax, 2 * r.g) }, pre);
              mudar(() => { for (const n of moveis) definirMatriz(n, G.mult(ic.D, matriz(n))); }); emq = ic.depois.emq; } catch (e) { /* fica a posição da procura */ }
        out.push({ peca: p, nome: rotuloNo(p), confianca: r.confianca, candidatos: r.candidatos.length, emq });
        postas.push(p);
      } catch (e) { out.push({ peca: p, nome: rotuloNo(p), erro: e.message }); }
    }
    mudar(() => concluirRegisto(k, antes, { metodo: "aproximado", res: { pecas: out }, pior: {} }));
    const duv = out.filter((p) => !p.erro && p.confianca < 1.15).length, err = out.filter((p) => p.erro).length;
    mensagem(IDIOMA.t("Aproximadas {a} de {n} peças", { a: out.length - err, n: out.length }) + (duv ? ", " + IDIOMA.t("{n} com encaixe duvidoso (⚠)", { n: duv }) : "") +
      (err ? ", " + IDIOMA.t("{n} falharam", { n: err }) : "") + ". " + IDIOMA.t("Agora, nuvem-a-nuvem para afinar. \"Voltar a antes\" desfaz tudo."), !!(duv || err));
  }
  function ligParaBloco(l) {
    const alvo = l.alvo.tipo === "nuvem" ? (pcDe(l.alvo.nuvem) ? { tipo: "nuvem", nuvem: l.alvo.nuvem, s: l.alvo.s } : null)
                                         : (alvoMundo(l) ? { tipo: "abs", p: alvoMundo(l) } : null);
    return alvo ? { id: l.id, nome: l.nome, nuvem: l.nuvem, s: l.s, alvo, usar: l.usar !== false } : null;
  }
  async function medirParesDe(k, pre = "") {
    const ns = nuvensDe(k), c = icpCfg(), b = blocoCfg(), modo = cfgDe(k).modo;
    const r = await correrTarefa("/api/registo/pares", { modo, voxel: c.voxel, dmax: c.dmax, nuvens: comMatriz(ns),
      corpos: Object.fromEntries(ns.map((n) => [n, pecaEm(k, n)])),                                   // dentro da mesma peça não se mede
      excluir: juntas().map((j) => [j.a, j.b]) }, IDIOMA.t("A medir os pares…"), pre);                         // troços seguidos: ligam-se pela junta
    const chave = (p) => [p.a, p.b].sort().join("|"), ks = new Set(r.pares.map(chave));
    mudar(() => { b.pares = b.pares.filter((p) => !ks.has(chave(p))).concat(r.pares); });
    return r.pares;
  }
  async function registarBloco(k, c, o) {
    const b = blocoCfg(), ns = nuvensDe(k), anc = ancoraDe(k);
    if (o.medir) await medirParesDe(k, "1/2 · ");
    const ligs = [...(o.controlo ? controlosDe(k) : []), ...(o.comuns ? comunsDe(k) : [])].filter((l) => l.alvo).map(ligParaBloco).filter(Boolean);
    const nCtrl = ligs.filter((l) => l.usar && l.alvo.tipo === "abs").length;
    if (o.controlo && !o.pares && nCtrl < MINIMO[c.modo]) throw new Error(IDIOMA.t("são precisos pelo menos {modo} pontos de controlo com \"usar\" para {modo2} (há {nCtrl}).", { modo: MINIMO[c.modo], modo2: MODOS[c.modo].toLowerCase(), nCtrl }));
    if (o.controlo && o.pares && nCtrl < MINIMO[c.modo]) throw new Error(IDIOMA.t("são precisos pelo menos {modo} pontos de controlo com \"usar\" (há {nCtrl}).", { modo: MINIMO[c.modo], nCtrl }));
    if (o.comuns && !o.controlo && !ligs.some((l) => l.usar)) throw new Error(IDIOMA.t("não há pontos em comum completos (marcados nas duas peças)."));
    const js = !o.rigido ? juntasDe(k).map((j) => ({ ...j, W6: pesosJunta() })) : [];
    const pares = [...(o.pares ? paresDe(k) : []), ...js];
    if (o.pares && !o.controlo && !pares.some((p) => !p.erro && p.usar !== false)) throw new Error(IDIOMA.t("nenhum par de peças se sobrepõe com bom encaixe. Aproxime-as primeiro (Aproximado)."));
    const corpoDe = (n) => (o.rigido ? "todo" : pecaEm(k, n));
    const corpos = o.rigido ? { todo: rotuloNo(k) } : Object.fromEntries(pecasDe(k).map((p) => [p, rotuloNo(p)]));
    const resp = await fetch("/api/registo/bloco", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ modo: c.modo, sigma: b.sigma, pares, ligacoes: ligs, corpos,
        nuvens: ns.map((n) => { prepararNuvem(pcDe(n)); return { nuvem: n, matriz: matriz(n), centro: pcDe(n)._rg.centro, corpo: corpoDe(n),
                                                                   fixa: !!o.fixa && corpoDe(n) === anc }; }) }) });
    const r = await resp.json();
    if (!resp.ok) throw new Error(r.erro || resp.status);
    const antes = instantaneoNo(k);
    // resumo por peça (média das nuvens da peça)
    const porPeca = {};
    for (const [n, x] of Object.entries(r.nuvens)) (porPeca[x.corpo] = porPeca[x.corpo] || []).push(x);
    const pecas = Object.entries(porPeca).map(([p, xs]) => ({ nome: corpos[p] || p, livre: xs[0].livre, fixa: xs[0].fixa, rumo: xs[0].rumo,
      de: [0, 1, 2].map((i) => xs.reduce((s, x) => s + x.deslocamento[i], 0) / xs.length) }));
    const paresR = (r.pares || []).map((p) => ({ a: p.a, b: p.b, mm: p.residuo_mm, graus: p.residuo_graus, interno: p.interno, suspeito: p.suspeito, controlo: p.controlo, junta: p.junta }));
    const pontosR = (r.pontos || []).map(({ id, nome, nuvem, tipo, usado, dE, dN, dZ, d2, d3, suspeito, controlo }) => ({ id, nome, nuvem, tipo, usado, dE, dN, dZ, d2, d3, suspeito, controlo }));
    const val = pontosR.filter((p) => !p.usado && p.tipo === "abs"), us = pontosR.filter((p) => p.usado && !semControlo(p));
    const pc = paresR.filter((p) => !p.interno && !p.junta && !semControlo(p)), jr = paresR.filter((p) => p.junta && !p.interno);
    const pior = { par: pc.length ? Math.max(...pc.map((p) => p.mm / 1000)) : null, semControlo: [...paresR.filter((p) => !p.junta), ...pontosR].filter(semControlo).length,
                   degrau: jr.length ? Math.max(...jr.map((p) => p.mm / 1000)) : null, dobra: jr.length ? Math.max(...jr.map((p) => p.graus)) : null,
                   ponto: us.length ? Math.max(...us.map((p) => p.d3)) : null,
                   validacao: val.length ? Math.sqrt(val.reduce((s, p) => s + p.d3 ** 2, 0) / val.length) : null };
    mudar(() => {
      for (const [n, x] of Object.entries(r.nuvens)) if (x.livre) definirMatriz(n, x.matriz);
      concluirRegisto(k, antes, { metodo: c.metodo, sub: c.metodo === "georref" ? (o.rigido ? "rigido" : "acertar") : undefined, modo: c.modo,
        res: { sigma0: r.sigma0, redundancia: r.redundancia, avisos: r.avisos, pares: paresR, pontos: pontosR, pecas }, pior });
    });
    const e = estadoNo(k);
    mensagem(IDIOMA.t("{peca} registado ({metodo}): σ0 {s}", { peca: rotuloNo(k), metodo: METODOS[c.metodo], s: r.sigma0 == null ? "–" : fmt(r.sigma0, 2) }) +
      (pior.par != null ? ", " + IDIOMA.t("pior par {n} cm", { n: cm(pior.par) }) : "") + (pior.ponto != null ? ", " + IDIOMA.t("pior ponto {n} cm", { n: cm(pior.ponto) }) : "") +
      (pior.semControlo ? ", " + IDIOMA.t("{n} sem controlo", { n: pior.semControlo }) : "") + (pior.dobra != null ? ", " + IDIOMA.t("juntas: dobra até {g}°", { g: fmt(pior.dobra, 3) }) : "") +
      (pior.validacao != null ? ", " + IDIOMA.t("validação {n} cm", { n: cm(pior.validacao) }) : "") + ". " + (e.cod === "tensao" ? IDIOMA.t("Acima da tolerância: veja o resultado.") : IDIOMA.t("Dentro da tolerância.")), e.cod === "tensao");
  }

  /* ================================================================ cliques e alterações */
  function clique(e) {
    const linha = e.target.closest("[data-no]");
    if (linha && !e.target.matches("input, button")) { st.sel = linha.dataset.no; if (st.rato) modoRato(null); desenhar(); return; }
    const bt = e.target.closest("button");
    if (!bt) return;
    const k = st.sel;
    if (bt.dataset.m && !bt.dataset.acao) {
      const [a, b, c] = bt.dataset.m.split(",").map(Number), p = st.passo;
      return mudar(() => moverNo(k, G.translacao(a * p, b * p, c * p)));
    }
    if (bt.dataset.r) return mudar(() => moverNo(k, G.rodarZ(Number(bt.dataset.r) * st.passoAng, centroCorpo(k))));
    const acao = bt.dataset.acao, l = st.estado.ligacoes.find((q) => q.id === bt.dataset.id);
    if (acao && acao.startsWith("sc-") && window.REGISTO_SECCAO) window.REGISTO_SECCAO.acao(acao, bt);   // secção e vista
    else if (acao === "agrupar") agruparLigadas();
    else if (acao === "grupo-vazio") grupoVazio();
    else if (acao === "desagrupar") desagrupar(bt.dataset.g);
    else if (acao === "renomear-grupo") { const g = grupos()[bt.dataset.g]; if (g) window.PEDIR.um(IDIOMA.t("Nome do grupo:"), g.nome).then((n) => { if (n && n.trim()) mudar(() => { g.nome = n.trim(); }); }); }
    else if (acao === "trancar") { const g = grupos()[bt.dataset.g]; if (g) mudar(() => { g.trancado = !trancado(bt.dataset.g); }); }
    else if (acao === "metodo") mudar(() => { const x = regDe(k); x.metodo = { ...cfgDe(k), metodo: bt.dataset.m }; });
    else if (acao === "registar") registar(k);
    else if (acao === "reajustar") registar(k, true);
    else if (acao === "medir-pares") { (async () => { st.ocupado = true; try { const ps = await medirParesDe(k);
        mensagem(IDIOMA.t("{n} par(es) medido(s), {b} com bom encaixe.", { n: ps.length, b: ps.filter((p) => !p.erro && p.usar !== false).length })); }
      catch (er) { mensagem(IDIOMA.t("A medição dos pares falhou: {erro}", { erro: er.message }), true); } st.ocupado = false; desenhar(); })(); }
    else if (acao === "antes-registo") voltarAntes(k);
    else if (acao === "partir") partirTrocos(idDe(k));
    else if (acao === "arrastar") modoRato(st.rato === "arrastar" ? null : "arrastar");
    else if (acao === "marcar-controlo") { modoRato(st.rato === "origem" ? null : "origem", null, { k, para: "ponto" }); if (st.rato) mensagem(IDIOMA.t("Clique no ponto da nuvem (Esc cancela). Arrastar continua a rodar a vista.")); }
    else if (acao === "marcar-comum") { modoRato(st.rato === "origem" ? null : "origem", null, { k, para: "nuvem" }); if (st.rato) mensagem(IDIOMA.t("Clique no ponto numa peça do grupo (Esc cancela).")); }
    else if (acao === "alvo-nuvem" && l) { modoRato(st.rato === "alvo" && st.alvoDe === l.id ? null : "alvo", l.id, { k, para: "nuvem" }); if (st.rato) mensagem(IDIOMA.t("Clique no mesmo ponto ({nome}) noutra peça.", { nome: l.nome })); }
    else if (acao === "tirar" && l) mudar(() => { st.estado.ligacoes = st.estado.ligacoes.filter((q) => q !== l); });
    else if (acao === "repor" && !ehG(k)) { mudar(() => definirMatriz(idDe(k), G.I())); const n = st.hist.length; window.APAGADO(IDIOMA.t("{k} voltou à posição do ficheiro.", { k: limpo(idDe(k)) }), () => desfazer(), () => st.hist.length === n); }
    else if (acao === "desfazer") desfazer();
    else if (acao === "csv") exportarCsv(k);
    else if (acao === "icp") afinarIcp();
    else if (acao === "grosseiro") encontrarPosicao();
    else if (acao === "candidato") experimentar(Number(bt.dataset.i));
    else if (acao === "gravar-no") gravarLista(nuvensDe(k));
    else if (acao === "gravar-todas") gravarLista(nuvens().map((pc) => pc.name));
  }
  function alteracao(e) {
    const t = e.target, k = st.sel;
    if (t.dataset.sc !== undefined && window.REGISTO_SECCAO) { window.REGISTO_SECCAO.alterar(t); return; }
    if (t.dataset.ver) { const pc = pcDe(t.dataset.ver); if (pc) pc.visible = t.checked; return; }
    if (t.dataset.verGrupo) { for (const n of nuvensDe(GK(t.dataset.verGrupo))) pcDe(n).visible = t.checked; return; }
    if (t.matches("[data-passo]")) { st.passo = Number(t.value); return; }
    if (t.matches("[data-passo-ang]")) { st.passoAng = Number(t.value); return; }
    if (t.dataset.reg && k) {
      const kk = t.dataset.reg;
      mudar(() => { const x = regDe(k); if (kk === "ancora") x.ancora = t.value; else x.metodo = { ...cfgDe(k), [kk]: t.value }; });
      return;
    }
    if (t.matches("[data-flex]")) { st.estado.juntas_flex = t.value; gravarDepois(); return; }
    if (t.matches("[data-passo-trocos]")) { st.passoTrocos = Number(t.value); return; }
    if (t.dataset.tol) { tol()[t.dataset.tol] = Number(t.value); gravarDepois(); desenhar(); return; }
    if (t.dataset.bloco) { blocoCfg().sigma[t.dataset.bloco] = Number(t.value); gravarDepois(); return; }
    if (t.dataset.par !== undefined) { const p = blocoCfg().pares[Number(t.dataset.par)]; if (p) mudar(() => { p.usar = t.checked; }); return; }
    if (t.dataset.icp) { const c = icpCfg(), kk = t.dataset.icp; c[kk] = kk === "zona" ? t.checked : kk === "ref" || kk === "modo" ? t.value : Number(t.value); gravarDepois(); return; }
    const l = st.estado.ligacoes.find((q) => q.id === (t.dataset.usar || t.dataset.alvo || t.dataset.nome));
    if (!l) return;
    if (t.dataset.usar) mudar(() => { l.usar = t.checked; });
    else if (t.dataset.nome) mudar(() => { l.nome = t.value.trim() || l.nome; });
    else if (t.dataset.alvo !== undefined) {
      const a = lerAlvo(t.value);
      if (a === undefined) { mensagem(IDIOMA.t("\"{t}\" não é um ponto do projeto nem coordenadas \"E N Z\".", { t: t.value }), true); return; }
      mudar(() => { l.alvo = a; l.para = "ponto"; });
    }
  }

  function exportarCsv(k) {
    const linhas = [["Ponto", "Nuvem", "Alvo", "E alvo", "N alvo", "Z alvo", "E nuvem", "N nuvem", "Z nuvem", "dE (m)", "dN (m)", "dZ (m)", "d3D (m)", "Uso"]];
    for (const l of controlosDe(k)) {
      const t = alvoMundo(l), o = origemMundo(l), r = residuo(l);
      const alvo = !l.alvo ? "" : l.alvo.tipo === "ponto" ? `ponto ${l.alvo.num}` : "coordenadas";
      linhas.push([l.nome, limpo(l.nuvem), alvo, ...(t ? t.map((v) => v.toFixed(3)) : ["", "", ""]), ...o.map((v) => v.toFixed(3)),
                   ...(r ? [r.dx, r.dy, r.dz, r.d3].map((v) => v.toFixed(3)) : ["", "", "", ""]), l.usar === false ? "validação" : "ajuste"]);
    }
    const txt = "﻿" + linhas.map((f) => f.map((c) => String(c).replace(".", ",")).join(";")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([txt], { type: "text/csv" }));
    a.download = `registo_${rotuloNo(k).replace(/[^\w.-]+/g, "_")}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ================================================================ gravar as nuvens transformadas */
  async function gravarLista(nomes) {
    const lista = nomes.filter((n) => !G.descrever(matriz(n)).identidade);
    if (!lista.length) return mensagem(IDIOMA.t("Nenhuma destas nuvens está movida."));
    const suf = await window.PEDIR.um(IDIOMA.t("Guardar {n} nuvem(ns) movida(s): {lista}.", { n: lista.length, lista: lista.map(limpo).join(", ") }) + "\n" +
                       IDIOMA.t("Cada uma fica ao lado da original (que não muda), com este sufixo no nome:"), "_reg");
    if (suf === null) return;
    await gravarVarias(lista.map((n) => [n, limpo(n) + (suf.trim() || "_reg")]));
  }
  const gravarTodas = () => gravarLista(nuvens().map((pc) => pc.name));
  function resumoDe(velha) {
    const ligs = st.estado.ligacoes.filter((l) => l.nuvem === velha).map((l) => ({ nome: l.nome, alvo: l.alvo, usar: l.usar !== false, residuo: residuo(l) }));
    const rs = ligs.filter((l) => l.usar && l.residuo).map((l) => l.residuo);
    const regs = [NK(velha), ...antepassados(NK(velha)).map(GK)].map((k) => regLer(k).registo).filter(Boolean)
      .map((r) => ({ metodo: r.metodo, sub: r.sub, modo: r.modo, quando: r.quando, sigma0: r.res ? r.res.sigma0 : null, pior: r.pior }));
    return { pontos: ligs, emq3d: rs.length ? Math.sqrt(rs.reduce((s, r) => s + r.d3 ** 2, 0) / rs.length) : null, registos: regs };
  }
  // Grava uma ou várias nuvens transformadas, uma de cada vez; no fim troca-as todas no projeto e recarrega.
  async function gravarVarias(lista) {
    const t0 = Date.now(), feitas = [];
    for (const [i, [velha, nome]] of lista.entries()) {
      const M = matriz(velha), pre = lista.length > 1 ? `${i + 1}/${lista.length} · ${limpo(velha)}: ` : "";
      let r;
      try {
        const resp = await fetch("/api/registo/aplicar", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projeto: PROJETO, nuvem: velha, matriz: M, nome, resumo: resumoDe(velha) }) });
        r = await resp.json();
        if (!resp.ok) throw new Error(r.erro || resp.status);
      } catch (e) { mensagem(IDIOMA.t("{pre}não foi possível guardar: {message}", { pre, message: e.message }), true); break; }
      for (const a of r.avisos || []) alert(`${limpo(velha)}: ${a}`);
      st.tarefa = r.tarefa; desenhar();
      const t = await esperarTarefa(r.tarefa, "A gravar…", pre);
      if (t.estado === "erro") { mensagem(IDIOMA.t("{pre}a gravação falhou: {erro}", { pre, erro: t.erro }), true); break; }
      feitas.push([velha, r.nova, M]);
    }
    st.tarefa = null;
    if (!feitas.length) return desenhar();
    // as nuvens novas já estão na posição certa: ligações, pares e registos passam para elas, nas coordenadas delas
    const T = Object.fromEntries(feitas.map(([v, , M]) => [v, M])), nome = Object.fromEntries(feitas.map(([v, n]) => [v, n]));
    const passar = (n, s) => (T[n] ? G.aplicar(T[n], s) : s);
    const renomear = (mapa) => { if (!mapa) return mapa; const out = {};          // matriz antiga M da nuvem velha = M·T⁻¹ na nova
      for (const [n, m] of Object.entries(mapa)) if (T[n]) out[nome[n]] = G.mult(m, G.inversa(T[n])); else out[n] = m; return out; };
    const passarRegisto = (r) => { if (!r) return r; r.ref = renomear(r.ref); if (r.antes) { r.antes.nuvens = renomear(r.antes.nuvens); } return r; };
    mudar(() => {
      for (const [velha, nova] of feitas) {
        const v = st.estado.nuvens[velha] || {};
        st.estado.nuvens[nova] = { matriz: G.I(), de: velha, ...(v.grupo ? { grupo: v.grupo } : {}), ...(v.registo ? { registo: v.registo } : {}) };   // continua no grupo
        st.estado.nuvens[velha] = { ...(st.estado.nuvens[velha] || {}), gravada_como: nova };
        delete st.estado.nuvens[velha].registo;
        for (const g of Object.values(grupos())) if (g.ancora === NK(velha)) g.ancora = NK(nova);
      }
      for (const x of [...Object.values(grupos()), ...Object.values(st.estado.nuvens)]) passarRegisto(x.registo);
      for (const l of st.estado.ligacoes) {
        if (T[l.nuvem]) { l.s = passar(l.nuvem, l.s); l.nuvem = nome[l.nuvem]; }
        if (l.alvo && l.alvo.tipo === "nuvem" && T[l.alvo.nuvem]) { l.alvo.s = passar(l.alvo.nuvem, l.alvo.s); l.alvo.nuvem = nome[l.alvo.nuvem]; }
      }
      for (const p of [...blocoCfg().pares, ...juntas()]) {             // pose relativa: rel' = Tb · rel · Ta⁻¹
        if (!p.rel || !(T[p.a] || T[p.b])) continue;
        const Ta = T[p.a] || G.I(), Tb = T[p.b] || G.I();
        p.rel = G.mult(G.mult(Tb, p.rel), G.inversa(Ta));
        p.centro_b = G.aplicar(Tb, p.centro_b);
        p.a = nome[p.a] || p.a; p.b = nome[p.b] || p.b;
      }
    });
    await gravarDepois(0);
    const novas = feitas.map(([, n]) => limpo(n)).join(", ");
    try {
      const p = await (await fetch("/api/projetos/" + encodeURIComponent(PROJETO))).json();
      const lista2 = (p.nuvens || []).map((n) => nome[n] || n), camadas = { ...(p.camadas || {}) };
      for (const [velha, nova] of feitas) if (camadas[velha]) camadas[nova] = camadas[velha];
      const resp = await fetch("/api/projetos/" + encodeURIComponent(PROJETO), { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nuvens: lista2, camadas }) });
      if (!resp.ok) throw new Error((await resp.json()).erro || resp.status);
    } catch (e) { desenhar(); return mensagem(IDIOMA.t("Guardada(s): {novas}, mas não consegui trocá-las no projeto ({message}). Junte-as à mão.", { novas, message: e.message }), true); }
    mensagem(IDIOMA.t("Guardada(s): {novas} ({n} s). A recarregar o visualizador…", { novas, n: Math.round((Date.now() - t0) / 1000) }));
    setTimeout(() => location.reload(), 1200);
  }

  window.REGISTO = { st, matriz, definirMatriz, desenhar, nuvens, mostrarNaVista, residuo, afinarIcp, zonaVista, encontrarPosicao, experimentar, registar, gravarTodas,
    // para a secção (registo_seccao.js): ativa() é o nó escolhido; membrosDe/centroCorpo aceitam o nó ou o nome de uma nuvem
    projeto: PROJETO, pcDe, membrosDe, corpoDe: unidade, nomeGrupo, centroCorpo, mensagem, pickEm, raioPlano, limpo,
    nuvensDe, unidade, pecasDe, estadoNo,
    ativa: () => st.sel,
    corrigir: (D, texto) => { if (!st.sel) return; mudar(() => moverNo(st.sel, D)); if (texto) mensagem(texto); } };
})();
