// trajetoria.js — Registo › Trajetória: georreferenciar uma leitura SLAM e corrigir a deriva pelos pontos de controlo
// (servidor: trajetoria.py; cálculo: trajetoria_calc.py). Usa o window.REGISTO (registo.js) para as nuvens, as
// matrizes e o pick, e o window.REGISTO_GEO para as contas das matrizes.
//
// Fluxo: escolher a leitura → Preparar (caminho do scanner pelo GpsTime) → pontos da estação (CSV ou do projeto) →
// marcar os alvos (o clique na nuvem dá as passagens no tempo; escolhe-se a passagem e o ponto) → Calcular (encaixe
// rígido + deriva no tempo) → Aplicar (grava "<leitura> - corrigida.copc.laz" e acrescenta-a ao projeto).
// O trabalho de cada leitura grava-se sozinho em projetos/<id>/trajetorias.json.
(function () {
  "use strict";
  const PROJETO = new URLSearchParams(location.search).get("projeto");
  const R = () => window.REGISTO, G = () => window.REGISTO_GEO;
  const el = (id) => document.getElementById(id);
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (v, c = 1) => Number(v).toLocaleString("pt-PT", { minimumFractionDigits: c, maximumFractionDigits: c });
  const cm = (v) => fmt(v * 100, 1);
  const limpo = (n) => String(n || "").replace(/\.copc\.laz$/i, "");
  const plan = (r) => Math.hypot(r[0], r[1]);

  const tj = {
    nuvem: "", obs: [], modo: "rumo", modelo: null, estacao: [], caminho: null, duracao: 0,
    tipo: "espaco", refs: [],                      // correção pelo espaço (SLAM que fechou o percurso) ou pelo tempo
    hist: [], refazer: [], marcar: null,           // marcar: null | "clique" | { local, passagens, escolha }
  };

  /* ================================================================ servidor */
  async function pedir(url, corpo) {
    const r = await fetch(url, corpo === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erro || `Erro ${r.status}`);
    return j;
  }
  async function esperarTarefa(id, aoAndar) {
    for (;;) {
      const t = await pedir("/api/trajetoria/tarefa?id=" + encodeURIComponent(id));
      if (t.estado === "feito") return t.resultado;
      if (t.estado === "erro") throw new Error(t.erro);
      if (aoAndar) aoAndar(t);
      await new Promise((ok) => setTimeout(ok, 400));
    }
  }
  let tGravar = 0;
  function gravarDepois() {
    clearTimeout(tGravar);
    const nuvem = tj.nuvem, dados = { observacoes: tj.obs, modo: tj.modo, estacao: tj.estacao, opcoes: { tipo: tj.tipo, referencias: tj.refs } };
    tGravar = setTimeout(() => {
      if (!PROJETO || !nuvem) return;
      pedir("/api/trajetoria/gravar", { projeto: PROJETO, nuvem, dados }).catch((e) => mensagem(IDIOMA.t("Não guardou: {erro}", { erro: e.message }), true));
    }, 800);
  }

  /* ================================================================ estado e desfazer */
  function mudar(fn) {
    tj.hist.push(JSON.stringify(tj.obs));
    if (tj.hist.length > 100) tj.hist.shift();
    tj.refazer = [];
    fn();
    gravarDepois(); desenhar();
  }
  function desfazer(de, para) {
    if (!de.length) return;
    para.push(JSON.stringify(tj.obs));
    tj.obs = JSON.parse(de.pop());
    gravarDepois(); desenhar();
  }
  // para os botões de cima (registo.js), quando este painel está à vista
  const hist = { n: () => [tj.hist.length, tj.refazer.length], desfazer: () => desfazer(tj.hist, tj.refazer), refazer: () => desfazer(tj.refazer, tj.hist) };
  const visivel = () => { const b = el("tj-bloco"); return !!b && b.offsetParent !== null; };
  window.addEventListener("keydown", (e) => {
    if (!visivel() || (e.target && e.target.closest && e.target.closest("input, textarea, select, [contenteditable]"))) return;
    if (e.key === "Escape" && tj.marcar) { pararMarcar(); e.stopPropagation(); return; }
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (k === "z" || k === "y")) {
      e.preventDefault(); e.stopPropagation();
      if (k === "z") desfazer(tj.hist, tj.refazer); else desfazer(tj.refazer, tj.hist);
    }
  }, true);

  /* ================================================================ leitura */
  const localDe = (nome, p) => G().aplicar(G().inversa(R().matriz(nome)), p);
  const vistaDe = (nome, p) => G().aplicar(R().matriz(nome), p);
  async function leitura(nome) {
    tj.nuvem = nome || ""; tj.obs = []; tj.modelo = null; tj.tipo = "espaco"; tj.refs = []; tj.caminho = null; tj.duracao = 0; tj.hist = []; tj.refazer = [];
    pararMarcar();
    if (tj.nuvem && PROJETO) {
      try {
        const e = await pedir("/api/trajetoria/estado?projeto=" + encodeURIComponent(PROJETO));
        const l = (e.leituras || {})[tj.nuvem] || {};
        tj.obs = Array.isArray(l.observacoes) ? l.observacoes : [];
        tj.modo = l.modo === "rigido" ? "rigido" : "rumo";
        tj.modelo = l.modelo || null;
        // leituras já calculadas pelo tempo continuam pelo tempo; as novas começam pelo espaço
        tj.tipo = l.opcoes?.tipo || (l.modelo && l.modelo.tipo !== "espaco" ? "tempo" : "espaco");
        tj.refs = Array.isArray(l.opcoes?.referencias) ? l.opcoes.referencias : [];
        if (Array.isArray(l.estacao) && l.estacao.length) tj.estacao = l.estacao;
      } catch (err) { mensagem(err.message, true); }
    }
    desenhar();
    if (tj.obs.some((o) => o.n == null)) await reverPassagens();
  }
  async function reverPassagens() {                                 // observações antigas (sem n): quantos pontos tinha a passagem
    const nuvem = tj.nuvem, grupos = new Map();
    for (const o of tj.obs) if (o.n == null) { const k = o.local.join(","); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(o); }
    try {
      for (const lista of grupos.values()) {
        const ps = (await pedir("/api/trajetoria/passagens", { projeto: PROJETO, nuvem, ponto: lista[0].local })).passagens || [];
        if (tj.nuvem !== nuvem) return;
        for (const o of lista) {
          const p = ps.find((q) => Math.abs(q.t - o.t) < 1);
          o.n = p ? p.n : 0; o.fraca = p ? !!p.fraca : true;
        }
      }
      gravarDepois(); desenhar();
    } catch (e) { /* sem as passagens (leitura não preparada, nuvem fora): fica como estava */ }
  }
  async function preparar() {
    if (!tj.nuvem) return mensagem(IDIOMA.t("Escolha primeiro a leitura."), true);
    const nuvem = tj.nuvem;
    try {
      mensagem(IDIOMA.t("A preparar a leitura (caminho do scanner pelo tempo de cada ponto)…"));
      const r = await pedir("/api/trajetoria/preparar", { projeto: PROJETO, nuvem });
      const c = await esperarTarefa(r.tarefa, (t) => mensagem(t.etapa));
      if (tj.nuvem !== nuvem) return;
      tj.caminho = c.caminho; tj.duracao = c.duracao;
      mensagem(IDIOMA.t("Leitura preparada: {n} min de percurso.", { n: fmt(c.duracao / 60, 1) }));
    } catch (e) { mensagem(e.message, true); }
    desenhar();
  }

  /* ================================================================ pontos da estação */
  function pontosEstacao() {
    const proj = (window.picker && window.picker.pontos ? window.picker.pontos() : [])
      .map((p) => ({ nome: String(p.num), E: p.x, N: p.y, Z: p.z, projeto: true }));
    const nomes = new Set(tj.estacao.map((p) => p.nome));
    return [...tj.estacao, ...proj.filter((p) => !nomes.has(p.nome))];
  }
  const pontoDe = (nome) => pontosEstacao().find((p) => p.nome === nome) || null;
  function lerCsv(texto) {
    const out = [];
    for (const linha of texto.split(/\r?\n/)) {
      const s = linha.trim();
      if (!s) continue;
      const sep = s.includes(";") ? ";" : s.includes("\t") ? "\t" : s.includes(",") && s.split(",").length >= 4 ? "," : /\s+/;
      const c = s.split(sep).map((x) => x.trim());
      if (c.length < 4) continue;
      const n = (x) => Number(sep === ";" || sep === "\t" || sep instanceof RegExp ? x.replace(",", ".") : x);
      const [E, N, Z] = [n(c[1]), n(c[2]), n(c[3])];
      if (![E, N, Z].every(Number.isFinite)) continue;            // cabeçalho ou linha estragada
      out.push({ nome: c[0], E, N, Z });
    }
    return out;
  }
  function definirEstacao(lista) { tj.estacao = lista.map((p) => ({ nome: String(p.nome), E: +p.E, N: +p.N, Z: +p.Z })); gravarDepois(); desenhar(); }

  /* ================================================================ marcar alvos */
  function pararMarcar() {
    tj.marcar = null; window.pickerPausado = false;
    const a = el("potree_render_area"); if (a) a.style.cursor = "";
  }
  function comecarMarcar() {
    if (!tj.nuvem) return mensagem(IDIOMA.t("Escolha primeiro a leitura."), true);
    if (!pontosEstacao().length) return mensagem(IDIOMA.t("Importe primeiro os pontos da estação (CSV) ou junte-os ao projeto."), true);
    tj.marcar = "clique"; window.pickerPausado = true;
    el("potree_render_area").style.cursor = "crosshair";
    mensagem(IDIOMA.t("Clique no centro do alvo, na nuvem (Esc cancela)."));
    desenhar();
  }
  let ini = null;
  document.addEventListener("mousedown", (e) => { if (tj.marcar === "clique" && e.button === 0) ini = { x: e.clientX, y: e.clientY }; }, true);
  document.addEventListener("mouseup", async (e) => {
    if (tj.marcar !== "clique" || !ini || e.button !== 0) return;
    const moveu = Math.hypot(e.clientX - ini.x, e.clientY - ini.y) > 4;
    ini = null;
    const area = el("potree_render_area");
    if (moveu || !area || !area.contains(e.target)) return;
    e.stopPropagation();
    const pc = R().pcDe(tj.nuvem);
    const h = pc ? R().pickEm(e, [pc]) : null;
    if (!h) return mensagem(IDIOMA.t("Nenhum ponto desta leitura debaixo do cursor."), true);
    await escolherPassagem(localDe(tj.nuvem, h.p));
  }, true);
  async function escolherPassagem(local) {
    let ps = [];
    try { ps = (await pedir("/api/trajetoria/passagens", { projeto: PROJETO, nuvem: tj.nuvem, ponto: local })).passagens; }
    catch (e) { return mensagem(e.message, true); }
    if (!ps.length) return mensagem(IDIOMA.t("Não há pontos da leitura junto do clique."), true);
    tj.marcar = { local, passagens: ps, escolha: ps.length === 1 ? [0] : null };
    window.pickerPausado = false; el("potree_render_area").style.cursor = "";
    mensagem(ps.length > 1 ? IDIOMA.t("Este sítio foi visto em {n} passagens: escolha em qual marcou o alvo.", { n: ps.length }) : IDIOMA.t("Escolha o ponto da estação."));
    desenhar();
  }
  function sugestao(local) {                                         // o ponto da estação mais próximo (< 3 m), com modelo
    if (!tj.modelo || !tj.modelo.M) return null;
    const M = tj.modelo.M, p = [0, 1, 2].map((i) => M[i][0] * local[0] + M[i][1] * local[1] + M[i][2] * local[2] + M[i][3]);
    let melhor = null;
    for (const q of pontosEstacao()) { const d = Math.hypot(q.E - p[0], q.N - p[1], q.Z - p[2]); if (d < 3 && (!melhor || d < melhor.d)) melhor = { nome: q.nome, d }; }
    return melhor && melhor.nome;
  }
  function juntarObservacoes(local, tempos, nome, papel = "apoio", info = []) {   // info[i]: a passagem ({n, fraca})
    if (!pontoDe(nome)) return mensagem(IDIOMA.t("O ponto {nome} não está nos pontos da estação.", { nome }), true);
    mudar(() => tempos.forEach((t, i) => {
      const o = { nome, local: local.map(Number), t: Number(t), papel };
      if (info[i]) { o.n = info[i].n; o.fraca = !!info[i].fraca; }
      tj.obs.push(o);
    }));
    mensagem(`${nome} marcado${tempos.length > 1 ? ` em ${tempos.length} passagens` : ""}.`);
  }
  function escolherPonto(nome) {                                    // da janela do mapa: o ponto do alvo que se está a marcar
    const s = el("tj-ponto");
    if (!s) return mensagem(IDIOMA.t("{nome}: comece por \"＋ Marcar alvo\" e clique o alvo na nuvem; depois escolha-o aqui no mapa.", { nome }));
    s.value = nome;
    mensagem(IDIOMA.t("Ponto da estação: {nome}. Confira e carregue em Juntar.", { nome }));
  }
  async function marcarEm(local, nome, papel = "apoio", t = null) {   // para os ensaios (e para marcar sem clicar)
    if (t != null) return juntarObservacoes(local, [t], nome, papel);
    await escolherPassagem(local);
    if (tj.marcar && tj.marcar.passagens.length === 1) { juntarObservacoes(local, [tj.marcar.passagens[0].t], nome, papel, tj.marcar.passagens); pararMarcar(); desenhar(); }
  }

  /* ================================================================ calcular e aplicar */
  function observacoesCompletas() {
    return tj.obs.map((o) => { const p = pontoDe(o.nome); return p ? { ...o, absoluto: [p.E, p.N, p.Z] } : null; }).filter(Boolean);
  }
  async function calcular() {
    if (!tj.nuvem) return mensagem(IDIOMA.t("Escolha primeiro a leitura."), true);
    const obs = observacoesCompletas();
    if (obs.length < tj.obs.length) mensagem(IDIOMA.t("{n} alvo(s) sem ponto da estação ficaram de fora.", { n: tj.obs.length - obs.length }), true);
    try {
      const nuvem = tj.nuvem;
      const r = await pedir("/api/trajetoria/calcular", { projeto: PROJETO, nuvem, observacoes: obs, modo: tj.modo,
        opcoes: { tipo: tj.tipo, referencias: tj.tipo === "espaco" ? tj.refs : [] } });
      const modelo = r.tarefa ? (await esperarTarefa(r.tarefa, (t) => mensagem(t.etapa))).modelo : r.modelo;
      if (tj.nuvem !== nuvem) return;
      tj.modelo = modelo;
      mensagem(IDIOMA.t("Correção calculada. Confira os pontos de verificação antes de aplicar."));
    } catch (e) { mensagem(e.message, true); }
    desenhar();
  }
  async function aplicar() {
    if (!tj.modelo) return mensagem(IDIOMA.t("Calcule primeiro a correção."), true);
    if (!confirm(IDIOMA.t("Guardar uma nuvem nova, corrigida, a partir de {nuvem}?\nA leitura original fica como está e continua no projeto.", { nuvem: limpo(tj.nuvem) }))) return;
    const prog = el("tj-progresso");
    try {
      const r = await pedir("/api/trajetoria/aplicar", { projeto: PROJETO, nuvem: tj.nuvem });
      prog.textContent = IDIOMA.t("A guardar {nome}…", { nome: r.nova });
      const fim = await esperarTarefa(r.tarefa, (t) => { prog.textContent = t.etapa; });
      prog.innerHTML = IDIOMA.t("Nuvem corrigida acrescentada ao projeto: {nuvem}. Volte a abrir o projeto para a ver.", { nuvem: esc(fim.nuvem) })
        + (fim.relatorio ? ' <button id="tj-relatorio" class="fantasma">' + IDIOMA.t("Abrir o relatório") + '</button>' : "");
      if (fim.aviso) mensagem(fim.aviso, true);
    } catch (e) { prog.textContent = ""; mensagem(IDIOMA.t("Não guardou: {erro}", { erro: e.message }), true); }
  }

  /* ================================================================ painel */
  const bloco = document.createElement("div");
  bloco.id = "tj-bloco";
  bloco.innerHTML = `<style>
      #tj-bloco h3 { font-size: 13px; margin: 14px 0 6px; color: var(--texto); }
      #tj-bloco .tj-linha { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 6px 0; }
      #tj-bloco select, #tj-bloco button { font: inherit; }
      #tj-bloco table { width: 100%; border-collapse: collapse; font-size: 12px; }
      #tj-bloco td, #tj-bloco th { padding: 3px 4px; border-bottom: 1px solid var(--linha-suave); text-align: right; }
      #tj-bloco td:first-child, #tj-bloco th:first-child { text-align: left; }
      #tj-bloco .tj-nota { color: var(--suave); font-size: 12px; margin: 4px 0; }
      #tj-bloco .tj-erro { color: var(--erro, #ff6b6b); }
      #tj-bloco .tj-aviso { background: rgba(255, 179, 71, .12); border-left: 3px solid #ffb347; padding: 4px 8px; margin: 4px 0; font-size: 12px; }
      #tj-bloco .tj-escolha { background: var(--superficie); border: 1px solid var(--linha); border-radius: 6px; padding: 8px; margin: 6px 0; }
      #tj-bloco .tj-escolha button { display: block; width: 100%; text-align: left; margin: 3px 0; }
      #tj-bloco .tj-escolha button.tj-fraca { opacity: .55; font-style: italic; }
      #tj-bloco .tj-ref { display: block; margin: 2px 0 2px 6px; font-size: 12px; }
      #tj-bloco button.rg-ativo { background: #f2c200; border-color: #f2c200; color: #1c2126; font-weight: 600; }
    </style>
    <p class="tj-nota">${IDIOMA.t("Georreferencia uma leitura SLAM e corrige a deformação que sobra pelos pontos da estação (e, se houver, pelas nuvens já corrigidas que se sobrepõem).")}</p>
    <div class="tj-linha"><label>${IDIOMA.t("Leitura")} <select id="tj-nuvem"></select></label><button id="tj-cores" title="${IDIOMA.t("Uma cor lisa por nuvem no 3D (a mesma do Registo › Ver e comparar); outra vez volta ao que estava")}">${IDIOMA.t("◐ Cores por nuvem")}</button></div>
    <div class="tj-linha"><button id="tj-preparar" title="${IDIOMA.t("Estima o caminho do scanner pelo tempo de cada ponto (GpsTime). Precisa-se na correção pelo tempo; pelo espaço só serve para ver o caminho no mapa.")}">${IDIOMA.t("Preparar")}</button><span id="tj-info" class="tj-nota"></span></div>
    <h3>${IDIOMA.t("Pontos da estação")}</h3>
    <div class="tj-linha"><button id="tj-csv">${IDIOMA.t("Importar CSV…")}</button><button id="tj-mapa" title="${IDIOMA.t("Os pontos sobre a imagem de satélite: conferir, escolher ao marcar e ver o caminho depois de calcular")}">${IDIOMA.t("🛰 Mapa")}</button><input type="file" id="tj-csv-ficheiro" accept=".csv,.txt" hidden><span id="tj-n-est" class="tj-nota"></span></div>
    <h3>${IDIOMA.t("Alvos marcados")}</h3>
    <div class="tj-linha"><button id="tj-marcar">${IDIOMA.t("＋ Marcar alvo")}</button></div>
    <div id="tj-escolha"></div>
    <div id="tj-obs"></div>
    <h3>${IDIOMA.t("Correção")}</h3>
    <div class="tj-linha"><label>${IDIOMA.t("Correção")} <select id="tj-tipo"><option value="espaco">${IDIOMA.t("Pelo espaço (o SLAM fechou o percurso)")}</option><option value="tempo">${IDIOMA.t("Pelo tempo (SLAM sem fecho do percurso)")}</option></select></label></div>
    <div id="tj-refs"></div>
    <div class="tj-linha"><label>${IDIOMA.t("Encaixe")} <select id="tj-modo"><option value="rumo">${IDIOMA.t("Rumo + translação (SLAM nivelado)")}</option><option value="rigido">${IDIOMA.t("6 graus (rotação 3D)")}</option></select></label></div>
    <div class="tj-linha"><button id="tj-calcular" class="principal">${IDIOMA.t("Calcular")}</button><button id="tj-aplicar" title="${IDIOMA.t("Guarda uma nuvem nova, corrigida (a original fica)")}">${IDIOMA.t("Aplicar")}</button></div>
    <div id="tj-progresso" class="tj-nota"></div>
    <div id="tj-msg" class="tj-nota"></div>
    <div id="tj-resultado"></div>`;
  const pôr = () => { const p = el("pk-painel"); if (p) p.appendChild(bloco); else setTimeout(pôr, 200); };
  pôr();

  function mensagem(texto, erro = false) { const m = el("tj-msg"); if (m) { m.textContent = texto; m.classList.toggle("tj-erro", !!erro); } }

  bloco.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.id === "tj-preparar") preparar();
    else if (b.id === "tj-csv") el("tj-csv-ficheiro").click();
    else if (b.id === "tj-marcar") comecarMarcar();
    else if (b.id === "tj-mapa") { if (!pontosEstacao().length) mensagem(IDIOMA.t("Importe primeiro os pontos da estação (CSV) ou junte-os ao projeto."), true); window.TRAJETORIA_MAPA?.abrir(); }
    else if (b.id === "tj-cores") { const S = window.REGISTO_SECCAO; if (S) { S.acao("sc-cores"); b.classList.toggle("rg-ativo", !!S.st.aparencia); } }
    else if (b.id === "tj-calcular") calcular();
    else if (b.id === "tj-aplicar") aplicar();
    else if (b.id === "tj-relatorio") pedir("/api/trajetoria/abrir_relatorio", { projeto: PROJETO, nuvem: tj.nuvem }).catch((e) => mensagem(e.message, true));
    else if (b.dataset.passagem !== undefined) {
      const ps = tj.marcar.passagens;
      tj.marcar.escolha = b.dataset.passagem === "fortes" ? ps.map((p, i) => (p.fraca ? -1 : i)).filter((i) => i >= 0) : [Number(b.dataset.passagem)];
      desenhar();
    } else if (b.dataset.juntar !== undefined) {
      const nome = el("tj-ponto").value, m = tj.marcar;
      juntarObservacoes(m.local, m.escolha.map((i) => m.passagens[i].t), nome, "apoio", m.escolha.map((i) => m.passagens[i]));
      pararMarcar(); desenhar();
    } else if (b.dataset.cancelar !== undefined) { pararMarcar(); mensagem(""); desenhar(); }
    else if (b.dataset.tirar !== undefined) mudar(() => tj.obs.splice(Number(b.dataset.tirar), 1));
    else if (b.id === "tj-tirar-fracas") {
      const n = tj.obs.filter((o) => o.fraca).length;
      mudar(() => { tj.obs = tj.obs.filter((o) => !o.fraca); });
      mensagem(IDIOMA.t("{n} observação(ões) tirada(s). Carregue em Calcular de novo (Ctrl+Z desfaz).", { n }));
    }
  });
  bloco.addEventListener("change", (e) => {
    const t = e.target;
    if (t.id === "tj-nuvem") leitura(t.value);
    else if (t.id === "tj-modo") { tj.modo = t.value; gravarDepois(); }
    else if (t.id === "tj-tipo") { tj.tipo = t.value === "tempo" ? "tempo" : "espaco"; gravarDepois(); desenhar(); }
    else if (t.dataset.ref !== undefined) {
      const n = t.dataset.ref;
      tj.refs = t.checked ? [...new Set([...tj.refs, n])] : tj.refs.filter((x) => x !== n);
      gravarDepois();
    }
    else if (t.id === "tj-csv-ficheiro" && t.files[0]) {
      t.files[0].text().then((txt) => {
        const l = lerCsv(txt);
        if (!l.length) return mensagem(IDIOMA.t("Não encontrei pontos no ficheiro (nome, E, N, Z por linha)."), true);
        definirEstacao(l); mensagem(IDIOMA.t("{n} pontos da estação importados.", { n: l.length }));
      });
      t.value = "";
    } else if (t.dataset.papel !== undefined) mudar(() => { tj.obs[Number(t.dataset.papel)].papel = t.value; });
  });

  function tabelaObs() {
    if (!tj.obs.length) return '<p class="tj-nota">' + IDIOMA.t("Ainda sem alvos. Marque pelo menos 3 de apoio, espalhados no tempo (o início e o fim da leitura contam mais).") + '</p>';
    const res = new Map((tj.modelo?.residuos || []).map((r) => [r.nome + "@" + r.t, r]));
    const hora = (t) => { const s = Number(t); return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`; };
    const fracas = tj.obs.filter((o) => o.fraca).length;
    const aviso = fracas ? `<div class="tj-aviso">${IDIOMA.t("{fracas} observação(ões) em passagens com poucos pontos: o scanner viu o sítio de longe ou de raspão e quase de certeza não é o alvo. Estragam a correção.", { fracas })} <button id="tj-tirar-fracas">${IDIOMA.t("Tirar estas {fracas}", { fracas })}</button></div>` : "";
    return aviso + `<table><thead><tr><th>${IDIOMA.t("Ponto")}</th><th>${IDIOMA.t("Tempo")}</th><th>${IDIOMA.t("Papel")}</th><th>${IDIOMA.t("Antes (cm)")}</th><th>${IDIOMA.t("Depois (cm)")}</th><th></th></tr></thead><tbody>
      ${tj.obs.map((o, i) => { const r = res.get(o.nome + "@" + o.t);
        return `<tr><td>${esc(o.nome)}${pontoDe(o.nome) ? "" : ' <span class="tj-erro" title="' + IDIOMA.t("Não está nos pontos da estação") + '">?</span>'}</td><td>${hora(o.t)}${o.fraca ? ' <span class="tj-erro" title="' + IDIOMA.t("Passagem com poucos pontos ({n})", { n: o.n }) + '">⚠</span>' : ""}</td>
          <td><select data-papel="${i}"><option value="apoio"${o.papel === "apoio" ? " selected" : ""}>${IDIOMA.t("apoio")}</option><option value="verificacao"${o.papel === "verificacao" ? " selected" : ""}>${IDIOMA.t("verificação")}</option></select></td>
          <td>${r ? cm(plan(r.antes)) : "—"}</td><td>${r ? cm(plan(r.depois)) + (r.peso < 0.5 ? " ⚠" : "") : "—"}</td>
          <td><button class="fantasma" data-tirar="${i}" title="${IDIOMA.t("Tirar")}">✕</button></td></tr>`; }).join("")}</tbody></table>`;
  }
  function grafico(m) {                                              // erro planimétrico ao longo do tempo
    const rs = m.residuos || [];
    if (!rs.length) return "";
    const W = 300, H = 120, ts = rs.map((r) => r.t).concat(m.nos_t || []);
    const t0 = Math.min(...ts), t1 = Math.max(...ts) || t0 + 1;
    const curva = (m.nos_t || []).map((t, i) => [t, plan(m.d[i])]);
    const ymax = Math.max(0.01, ...rs.map((r) => plan(r.antes)), ...curva.map((c) => c[1])) * 1.15;
    const x = (t) => 30 + ((t - t0) / Math.max(t1 - t0, 1e-9)) * (W - 40), y = (v) => H - 18 - (v / ymax) * (H - 28);
    const pts = (k, cor) => rs.map((r) => `<circle cx="${x(r.t).toFixed(1)}" cy="${y(plan(r[k])).toFixed(1)}" r="3.2" fill="${cor}"><title>${IDIOMA.t("{nome}: {k} cm", { nome: esc(r.nome), k: cm(plan(r[k])) })}</title></circle>`).join("");
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="background:var(--superficie);border-radius:6px;margin-top:6px">
      <line x1="30" y1="${H - 18}" x2="${W - 10}" y2="${H - 18}" stroke="var(--linha)"/><line x1="30" y1="8" x2="30" y2="${H - 18}" stroke="var(--linha)"/>
      <text x="4" y="14" font-size="9" fill="var(--suave)">${IDIOMA.t("{ymax} cm", { ymax: cm(ymax) })}</text><text x="${W - 60}" y="${H - 4}" font-size="9" fill="var(--suave)">${IDIOMA.t("tempo →")}</text>
      ${curva.length > 1 ? `<polyline points="${curva.map((c) => `${x(c[0]).toFixed(1)},${y(c[1]).toFixed(1)}`).join(" ")}" fill="none" stroke="#9aa3ad" stroke-dasharray="4 3"/>` : ""}
      ${pts("antes", "#ff6b6b")}${pts("depois", "#58d17a")}</svg>
      <p class="tj-nota">${IDIOMA.t("Vermelho: erro só com o encaixe rígido (a deriva). Verde: depois da correção. Tracejado: a correção aplicada.")}</p>`;
  }
  function desenhar() {
    const sel = el("tj-nuvem");
    if (!sel) return;
    const nomes = R() ? R().nuvens().map((pc) => pc.name) : [];
    const atual = nomes.join("|");
    if (sel.dataset.lista !== atual) {
      sel.dataset.lista = atual;
      sel.innerHTML = '<option value="">' + IDIOMA.t("— escolha a leitura —") + '</option>' + nomes.map((n) => `<option value="${esc(n)}">${esc(limpo(n))}</option>`).join("");
    }
    sel.value = tj.nuvem;
    el("tj-modo").value = tj.modo;
    el("tj-tipo").value = tj.tipo;
    const base = limpo(tj.nuvem), candidatas = nomes.filter((n) => n !== tj.nuvem && !limpo(n).startsWith(base + " - corrigida"));
    el("tj-refs").innerHTML = tj.tipo !== "espaco" ? '<p class="tj-nota">' + IDIOMA.t("Pelo tempo: cada ponto é corrigido pelo instante em que foi visto. Só para SLAM que não fechou o percurso; se fechou, parte em duas as superfícies vistas em passagens diferentes. Precisa de Preparar.") + '</p>'
      : `<p class="tj-nota">${IDIOMA.t("Pelo espaço: o mesmo sítio leva sempre a mesma correção (não parte a nuvem). Nuvens de referência, já corrigidas, seguram as zonas longe dos alvos pelas superfícies em comum:")}</p>
        ${candidatas.length ? candidatas.map((n) => `<label class="tj-ref"><input type="checkbox" data-ref="${esc(n)}"${tj.refs.includes(n) ? " checked" : ""}> ${esc(limpo(n))}</label>`).join("") : '<p class="tj-nota">' + IDIOMA.t("(não há outras nuvens no projeto)") + '</p>'}`;
    el("tj-cores").classList.toggle("rg-ativo", !!window.REGISTO_SECCAO?.st.aparencia);
    el("tj-info").textContent = tj.duracao ? IDIOMA.t("{n} min de percurso", { n: fmt(tj.duracao / 60, 1) }) : tj.nuvem ? IDIOMA.t("por preparar") : "";
    const est = pontosEstacao(), doProj = est.filter((p) => p.projeto).length;
    el("tj-n-est").textContent = est.length ? `${est.length} ponto(s)${doProj ? ` (${doProj} do projeto)` : ""}` : "nenhum";
    const m = tj.marcar, esc_ = el("tj-escolha");
    if (m && m !== "clique") {
      if (!m.escolha) {
        const hora = (t) => new Date(t * 1000).toISOString().slice(11, 19);
        const fortes = m.passagens.filter((p) => !p.fraca).length;
        esc_.innerHTML = `<div class="tj-escolha"><p class="tj-nota">${IDIOMA.t("Em que passagem marcou o alvo?")}</p>
          ${m.passagens.map((p, i) => `<button data-passagem="${i}"${p.fraca ? ' class="tj-fraca" title="' + IDIOMA.t("Poucos pontos perto do clique: o scanner viu o sítio de longe ou de raspão, quase de certeza não é o alvo nesta passagem.") + '"' : ""}>${IDIOMA.t("Passagem {i} · {hora} · {n} pontos", { i: i + 1, hora: hora(p.t), n: p.n })}${p.fraca ? " · " + IDIOMA.t("poucos pontos") : ""}</button>`).join("")}
          ${fortes > 1 ? `<button data-passagem="fortes">${fortes < m.passagens.length ? IDIOMA.t("Todas as fortes ({n}, sem as de poucos pontos)", { n: fortes }) : IDIOMA.t("Todas (uma observação por passagem)")}</button>` : ""}
          <button class="fantasma" data-cancelar>${IDIOMA.t("Cancelar")}</button></div>`;
      } else {
        const sug = sugestao(m.local);
        esc_.innerHTML = `<div class="tj-escolha"><label>${IDIOMA.t("Ponto da estação")} <select id="tj-ponto">${est.map((p) => `<option value="${esc(p.nome)}"${p.nome === sug ? " selected" : ""}>${esc(p.nome)}</option>`).join("")}</select></label>
          ${sug ? `<p class="tj-nota">${IDIOMA.t("Sugerido: {sug} (o mais próximo depois do encaixe).", { sug: esc(sug) })}</p>` : ""}
          <div class="tj-linha"><button class="principal" data-juntar>${IDIOMA.t("Juntar")}</button><button class="fantasma" data-cancelar>${IDIOMA.t("Cancelar")}</button></div></div>`;
      }
    } else esc_.innerHTML = "";
    el("tj-obs").innerHTML = tabelaObs();
    const r = el("tj-resultado"), mo = tj.modelo;
    r.innerHTML = !mo ? "" : `<table><tbody>
        <tr><td>${IDIOMA.t("EMQ dos pontos de apoio")}</td><td>${mo.emq_apoio == null ? "—" : cm(mo.emq_apoio) + " cm"}</td></tr>
        <tr><td>${IDIOMA.t("EMQ dos pontos de verificação")}</td><td>${mo.emq_verificacao == null ? "— " + IDIOMA.t("(marque alguns como verificação)") : "<b>" + cm(mo.emq_verificacao) + " cm</b>"}</td></tr>
        <tr><td>${mo.tipo === "espaco" ? "Maior correção (deformação)" : "Maior correção da deriva"}</td><td>${IDIOMA.t("{n} cm", { n: cm(mo.maior_correcao || 0) })}</td></tr>
        ${mo.ligacoes ? `<tr><td title="${IDIOMA.t("Distância às superfícies das referências (mediana / 90 %)")}">${IDIOMA.t("Encosto às referências")}</td><td>${cm(mo.ligacoes.antes)} / ${cm(mo.ligacoes.antes_p90 || 0)} → <b>${cm(mo.ligacoes.depois)} / ${cm(mo.ligacoes.depois_p90 || 0)}</b> ${IDIOMA.t("cm")}</td></tr>` : ""}
        ${mo.coerencia?.antes && mo.coerencia?.depois ? `<tr><td title="${IDIOMA.t("A mesma superfície vista noutra passagem (mediana; pontos acima de 3 cm)")}">${IDIOMA.t("Coerência interna")}</td><td>${IDIOMA.t("{mediana} cm, {n} % →", { mediana: cm(mo.coerencia.antes.mediana), n: fmt(mo.coerencia.antes.acima_3cm * 100, 1) })} <b>${IDIOMA.t("{mediana} cm, {n} %", { mediana: cm(mo.coerencia.depois.mediana), n: fmt(mo.coerencia.depois.acima_3cm * 100, 1) })}</b></td></tr>` : ""}
        ${mo.theta ? `<tr><td>${IDIOMA.t("Maior salto do rumo")}</td><td>${fmt(mo.maior_salto_rumo_graus, 3)}°</td></tr>` : ""}
      </tbody></table>${(mo.avisos || []).map((a) => `<div class="tj-aviso">${esc(a)}</div>`).join("")}${grafico(mo)}`;
  }

  /* ================================================================ caminho e alvos no 3D (camada 2D por cima) */
  function desenharTela() {
    requestAnimationFrame(desenharTela);
    const area = el("potree_render_area");
    if (!area || !window.viewer) return;
    let tela = el("tj-tela");
    if (!tela) {
      tela = document.createElement("canvas"); tela.id = "tj-tela";
      tela.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5";
      area.appendChild(tela);
    }
    const g = tela.getContext("2d"), r = area.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    if (tela.width !== Math.round(r.width * dpr) || tela.height !== Math.round(r.height * dpr)) { tela.width = Math.round(r.width * dpr); tela.height = Math.round(r.height * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    if (!visivel() || !tj.nuvem || !R() || !R().pcDe(tj.nuvem)) return;
    const cam = viewer.scene.getActiveCamera(), V = cam.position.constructor, v = new V();
    const ecra = (p) => { v.set(p[0], p[1], p[2]).project(cam); return v.z < -1 || v.z > 1 ? null : [(v.x + 1) / 2 * r.width, (1 - v.y) / 2 * r.height]; };
    if (tj.caminho && tj.caminho.length > 1) {
      g.beginPath(); let dentro = false;
      for (const p of tj.caminho) { const s = ecra(vistaDe(tj.nuvem, p)); if (!s) { dentro = false; continue; } dentro ? g.lineTo(s[0], s[1]) : g.moveTo(s[0], s[1]); dentro = true; }
      g.lineWidth = 2; g.strokeStyle = "rgba(120, 200, 255, .85)"; g.setLineDash([6, 4]); g.stroke(); g.setLineDash([]);
    }
    g.font = '600 12px "Segoe UI", sans-serif'; g.textBaseline = "middle";
    for (const o of tj.obs) {
      const s = ecra(vistaDe(tj.nuvem, o.local));
      if (!s) continue;
      const apoio = o.papel !== "verificacao";
      g.beginPath(); g.moveTo(s[0], s[1] - 8); g.lineTo(s[0] + 7, s[1] + 5); g.lineTo(s[0] - 7, s[1] + 5); g.closePath();
      g.lineWidth = 2; g.strokeStyle = "#1c2126";
      if (apoio) { g.fillStyle = "#ffd84d"; g.fill(); } else { g.fillStyle = "rgba(0,0,0,0)"; }
      g.stroke(); if (!apoio) { g.strokeStyle = "#5fd3ff"; g.lineWidth = 1.6; g.stroke(); }
      g.fillStyle = "#fff"; g.fillText(o.nome, s[0] + 10, s[1]);
    }
  }
  requestAnimationFrame(desenharTela);
  setInterval(() => { if (visivel()) { const s = el("tj-nuvem"); if (s && s.dataset.lista !== (R() ? R().nuvens().map((pc) => pc.name).join("|") : "")) desenhar(); } }, 1000);

  window.TRAJETORIA = {
    hist: () => (visivel() ? hist : null),
    estado: () => ({ nuvem: tj.nuvem, obs: tj.obs, modelo: tj.modelo, duracao: tj.duracao, modo: tj.modo }),
    leitura, preparar, marcarEm, calcular, aplicar, localDe, estacao: definirEstacao, lerCsv,
    pontosEstacao, caminhoLocal: () => tj.caminho, escolherPonto,
  };
})();
