// pilhas.js — Volumes de pilhas de madeira por secções (visualizador, separador Cortes → Pilhas de madeira).
//
// Cada pilha tem colunas de toros. Em cada coluna abre-se um perfil ao longo dela (corte.js), desenha-se o contorno por
// cima dos pontos (ou pede-se um sugerido) e dá-se a espessura: o comprimento dos toros. A tabela soma as parciais das
// colunas por pilha e o total. Contas em pilhas_geo.js; guardar e exportar (Excel, DXF, relatório) em pilhas.py.
(function () {
  "use strict";
  const t = (f, v) => IDIOMA.t(f, v), G = window.PILHAS_GEO, X = window.EIXO_GEO, num = (v, c = 2) => (v === null || v === undefined ? "—" : IDIOMA.num(v, c));
  const PROJETO = new URLSearchParams(location.search).get("projeto") || "";
  const el = (id) => document.getElementById(id), esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const dpr = () => window.devicePixelRatio || 1;
  const PERTO = 9;                 // px: raio para apanhar um vértice

  let pilhas = [], pilhaSel = null, colSel = null;      // ids
  let rasc = null;                 // contorno a ser desenhado: [[s, z], …] no eixo atual
  let eixoRasc = null;
  let arrasto = null, sobre = null, rato = null;
  let desfazer = [], refazer = [], temporizador = 0, porGravar = false, estragado = false, saida = null;
  const medidas = new Map();       // id da coluna → contorno no 3D

  const novoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const pilha = () => pilhas.find((p) => p.id === pilhaSel) || null;
  const procurar = (id) => { for (const p of pilhas) for (const c of p.colunas) if (c.id === id) return { p, c }; return null; };
  const aberta = () => el("pl-janela") && !el("pl-janela").hidden;
  const eixoAtual = () => { const s = window.corte.estado(); return s.aberto && s.a && s.b ? { a: { ...s.a }, b: { ...s.b }, meio: s.meio.map((p) => ({ ...p })) } : null; };
  const eixoDe = (c) => ({ a: { x: c.a[0], y: c.a[1] }, b: { x: c.b[0], y: c.b[1] }, meio: (c.meio || []).map(([x, y]) => ({ x, y })) });
  const meioDe = (e) => e.meio.map((p) => [p.x, p.y]);

  function esperar() {
    if (window.viewer && window.corte && el("ct-janela") && G) iniciar(); else setTimeout(esperar, 250);
  }
  esperar();

  // ---------- guardar e desfazer ----------
  const foto = () => JSON.stringify({ pilhas, pilhaSel, colSel });
  function lembrar() { desfazer.push(foto()); if (desfazer.length > 60) desfazer.shift(); refazer = []; }
  function voltar(de, para) {
    if (!de.length) return;
    para.push(foto());
    ({ pilhas, pilhaSel, colSel } = JSON.parse(de.pop()));
    mudou();
  }
  function mudou() { gravarDepois(); atualizar3D(); mostrar(); window.corte.desenhar(); }
  function gravarDepois() {
    if (!PROJETO || estragado) return;
    porGravar = true; clearTimeout(temporizador); temporizador = setTimeout(gravar, 600);
  }
  async function pedir(acao, corpo, opcoes) {
    let r;
    try { r = await fetch("/api/pilhas/" + acao, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projeto: PROJETO, ...corpo }), ...opcoes }); }
    catch (e) { throw new Error(t("O Vértice não respondeu. Feche o programa e volte a abri-lo.")); }
    const d = await r.json();
    if (!r.ok) throw new Error(d.erro);
    return d;
  }
  async function gravar(sair) {
    if (!porGravar) return;
    porGravar = false; clearTimeout(temporizador);
    try { await pedir("gravar", { pilhas }, sair === true ? { keepalive: true } : {}); }
    catch (e) { porGravar = true; nota(e.message, true); }
  }

  // ---------- janela ----------
  function iniciar() {
    const css = document.createElement("style");
    css.textContent = `
      #pl-bloco { border-bottom: 1px solid #3a434b; padding: 8px 0 10px; margin-bottom: 4px; }
      #pl-bloco .pl-titulo { color: #aab2ba; margin: 0 0 6px; }
      #pl-bloco button { width: 100%; padding: 6px 8px; border-radius: 4px; border: 1px solid #3a434b; background: #2a3138; color: #e6e8ea; cursor: pointer; font: inherit; }
      #pl-bloco p:last-child { color: #8b949c; font-size: 12px; margin: 6px 0 0; }
      #pl-janela { position: fixed; right: 12px; top: 88px; z-index: 10002; width: 456px; max-width: calc(100vw - 24px); height: 520px; max-height: calc(100vh - 100px); min-width: 380px; min-height: 260px;
        resize: both; overflow: hidden; display: flex; flex-direction: column; background: #12161a; border: 1px solid #3a434b; border-radius: 6px; color: #e6e8ea;
        font: 13px/1.4 "Segoe UI", Roboto, Arial, sans-serif; box-shadow: 0 6px 24px rgba(0,0,0,.45); }
      #pl-janela[hidden] { display: none; }
      #pl-janela button, #pl-janela input { font: inherit; font-size: 12px; color: #e6e8ea; background: #2a3138; border: 1px solid #3a434b; border-radius: 4px; padding: 3px 7px; }
      #pl-janela button { cursor: pointer; } #pl-janela button:hover:not(:disabled) { border-color: #9aa3ab; } #pl-janela button:disabled { opacity: .45; cursor: default; }
      #pl-janela button.pl-ativo { background: #f2c200; border-color: #f2c200; color: #1c2126; font-weight: 600; }
      #pl-janela button.pl-mini { padding: 0 6px; background: none; border-color: transparent; color: #aab2ba; }
      #pl-janela input { background: #12161a; } #pl-janela input:focus-visible, #pl-janela button:focus-visible { outline: 2px solid #f2c200; outline-offset: 1px; }
      #pl-cab { display: flex; align-items: center; gap: 6px; padding: 6px 8px; cursor: move; background: #1c2126; border-bottom: 1px solid #3a434b; user-select: none; }
      #pl-cab strong { margin-right: auto; font-weight: 600; }
      .pl-barra { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 8px; border-bottom: 1px solid #3a434b; }
      .pl-barra label { color: #aab2ba; font-size: 12px; margin: 0; }
      #pl-tabela { flex: 1; min-height: 0; overflow: auto; padding: 0 8px; }
      #pl-tabela table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
      #pl-tabela th { position: sticky; top: 0; background: #12161a; color: #9aa3ab; font-weight: 500; text-align: right; padding: 5px 4px; border-bottom: 1px solid #3a434b; }
      #pl-tabela td { text-align: right; padding: 2px 4px; border-bottom: 1px solid #232a30; white-space: nowrap; }
      #pl-tabela th:first-child, #pl-tabela td:first-child { text-align: left; }
      #pl-tabela input { width: 62px; text-align: right; padding: 2px 4px; } #pl-tabela input.pl-nome { width: 130px; text-align: left; border-color: transparent; background: none; }
      #pl-tabela input.pl-nome:hover { border-color: #3a434b; } #pl-tabela input.pl-falta { border-color: #e0902a; }
      #pl-tabela tr.pl-p td { background: #1c2126; font-weight: 600; } #pl-tabela tr.pl-p.pl-sel td { box-shadow: inset 0 1px #f2c200, inset 0 -1px #f2c200; }
      #pl-tabela tr.pl-c { cursor: pointer; } #pl-tabela tr.pl-c:hover td { background: #1a2026; } #pl-tabela tr.pl-c.pl-sel td { background: #3a3414; }
      #pl-tabela tr.pl-t td { font-weight: 600; border-top: 1px solid #9aa3ab; padding: 5px 4px; }
      #pl-tabela .pl-vazio { color: #9aa3ab; padding: 14px 4px; white-space: normal; text-align: left; }
      #pl-nota { padding: 5px 8px; color: #9aa3ab; font-size: 12px; border-top: 1px solid #3a434b; background: #1c2126; } #pl-nota.pl-erro { color: #ffb0a0; }`;
    document.head.appendChild(css);
    const b = document.createElement("div");
    b.id = "pl-bloco";
    b.innerHTML = `<p class="pl-titulo">${t("Pilhas de madeira")}</p><button id="pl-abrir">${t("Medir pilhas…")}</button>
      <p>${t("Desenha o contorno de cada coluna de toros no perfil e soma os volumes por pilha.")}</p>`;
    el("ct-bloco").after(b);
    const j = document.createElement("div");
    j.id = "pl-janela"; j.hidden = true; j.setAttribute("role", "dialog"); j.setAttribute("aria-label", t("Pilhas de madeira"));
    j.innerHTML = `
      <div id="pl-cab"><strong>${t("Pilhas de madeira")}</strong>
        <button id="pl-desfazer" title="${t("Desfazer (Ctrl+Z)")}" aria-label="${t("Desfazer (Ctrl+Z)")}">↶</button><button id="pl-refazer" title="${t("Refazer (Ctrl+Y)")}" aria-label="${t("Refazer (Ctrl+Y)")}">↷</button>
        <button id="pl-fechar" title="${t("Fechar")}" aria-label="${t("Fechar")}">✕</button></div>
      <div class="pl-barra">
        <button id="pl-perfil" title="${t("Dois cliques na nuvem, ao longo da coluna: comece e acabe no chão, um pouco para fora dos toros")}">${t("Perfil da coluna")}</button>
        <button id="pl-curvo" title="${t("Para uma pilha em curva: clique nos vértices ao longo do meio da coluna e acabe com Enter ou o botão direito")}">${t("Perfil curvo")}</button>
        <button id="pl-desenhar">${t("Desenhar contorno")}</button>
        <button id="pl-sugerir" title="${t("Propõe o contorno pelos pontos do perfil, com a base em reta entre o chão das duas pontas. Confirme-o sempre.")}">${t("Sugerir contorno")}</button>
        <button id="pl-outra" title="${t("Deixa esta coluna como está e prepara outro contorno no mesmo perfil")}">${t("Outro neste perfil")}</button>
      </div>
      <div class="pl-barra">
        <label>${t("Espessura (m)")} <input id="pl-esp" inputmode="decimal" size="6" title="${t("Comprimento dos toros: a largura da coluna. O volume é a área × a espessura")}"></label>
        <button id="pl-antes" title="${t("Anda uma espessura para trás")}">◀ ${t("Coluna|pilhas")}</button><button id="pl-depois" title="${t("Anda uma espessura para a frente")}">${t("Coluna|pilhas")} ▶</button>
        <label><input type="checkbox" id="pl-3d" checked> ${t("Mostrar no 3D")}</label>
      </div>
      <div id="pl-tabela"></div>
      <div class="pl-barra" style="border-top:1px solid #3a434b;border-bottom:0"><button id="pl-nova">${t("＋ Pilha")}</button>
        <button id="pl-exportar" style="margin-left:auto" title="${t("Excel com fórmulas, DXF dos perfis, DXF 3D e relatório com imagens. A vista 3D atual entra no relatório.")}">${t("Exportar tudo")}</button>
        <button id="pl-relatorio" disabled>${t("Ver o relatório")}</button><button id="pl-pasta" disabled>${t("Abrir a pasta")}</button></div>
      <div id="pl-nota" role="status"></div>`;
    document.body.appendChild(j);
    el("pl-abrir").onclick = abrir;
    el("pl-fechar").onclick = fechar;
    el("pl-desfazer").onclick = () => voltar(desfazer, refazer);
    el("pl-refazer").onclick = () => voltar(refazer, desfazer);
    el("pl-perfil").onclick = () => { cancelarRascunho(); el("ct-perfil").click(); nota(t("Clique na nuvem no princípio e no fim da coluna, já no chão. Esc cancela.")); };
    el("pl-curvo").onclick = () => { cancelarRascunho(); el("ct-polilinha").click(); nota(t("Clique nos vértices pelo meio da coluna, a começar e a acabar no chão. Enter ou botão direito acaba, Backspace tira o último, Esc cancela.")); };
    el("pl-desenhar").onclick = () => (rasc ? cancelarRascunho() : comecar());
    el("pl-sugerir").onclick = sugerir;
    el("pl-outra").onclick = () => { colSel = null; mostrar(); window.corte.desenhar(); nota(t("Desenhe ou peça o contorno da outra coluna.")); };
    el("pl-antes").onclick = () => andar(-1);
    el("pl-depois").onclick = () => andar(1);
    el("pl-esp").onchange = (e) => porEspessura(colSel, e.target);
    el("pl-3d").onchange = atualizar3D;
    el("pl-nova").onclick = () => { lembrar(); novaPilha(); mudou(); };
    el("pl-exportar").onclick = exportar;
    el("pl-relatorio").onclick = () => pedir("abrir", { nome: saida, relatorio: true }).catch((e) => nota(e.message, true));
    el("pl-pasta").onclick = () => pedir("abrir", { nome: saida }).catch((e) => nota(e.message, true));
    const tab = el("pl-tabela");
    tab.addEventListener("click", aoClicarTabela);
    tab.addEventListener("change", (e) => setTimeout(() => aoMudarTabela(e)));     // depois de o Tab passar ao campo seguinte
    arrastarJanela(j, el("pl-cab"));
    el("ct-tela").addEventListener("contextmenu", (e) => { if (aberta()) { e.preventDefault(); apagarVertice(); } });
    window.addEventListener("corte:mudou", perfilMudou);
    window.addEventListener("keydown", teclas, true);
    window.addEventListener("pagehide", () => gravar(true));
    ler();
  }
  async function ler() {
    try { pilhas = (await pedir("ler", {})).pilhas; }
    catch (e) { estragado = true; nota(e.message, true); }
    pilhaSel = pilhas.length ? pilhas[pilhas.length - 1].id : null;
    mostrar();
  }
  function abrir() {
    const j = el("pl-janela"), pk = el("pk-painel");
    if (j.hidden && !j.style.left && pk) { const r = pk.getBoundingClientRect(); if (r.width && r.left > innerWidth / 2) j.style.right = innerWidth - r.left + 12 + "px"; }      // ao lado do painel
    j.hidden = false;
    window.corte.extra(camada);
    perfilMudou(); atualizar3D(); mostrar();
    if (!estragado) nota(PROJETO ? t("Comece por Perfil da coluna: dois cliques na nuvem ao longo dos toros empilhados.") : t("Abra a nuvem a partir de um projeto para guardar as pilhas."));
  }
  function fechar() {
    cancelarRascunho();
    el("pl-janela").hidden = true;
    window.corte.extra(null);
    atualizar3D(); gravar();
  }
  function nota(texto, erro) { el("pl-nota").textContent = texto; el("pl-nota").classList.toggle("pl-erro", !!erro); }
  function arrastarJanela(j, pega) {
    let ini = null;
    pega.addEventListener("mousedown", (e) => {
      if (e.target.closest("button")) return;
      const r = j.getBoundingClientRect(); ini = { x: e.clientX - r.left, y: e.clientY - r.top }; e.preventDefault();
    });
    window.addEventListener("mousemove", (e) => {
      if (!ini) return;
      j.style.left = Math.min(Math.max(0, e.clientX - ini.x), innerWidth - 80) + "px"; j.style.top = Math.min(Math.max(0, e.clientY - ini.y), innerHeight - 40) + "px"; j.style.right = "auto";
    });
    window.addEventListener("mouseup", () => (ini = null));
  }

  // ---------- pilhas e colunas ----------
  function livre(lista, nome) { let n = lista.length + 1; while (lista.some((x) => x.nome === nome(n))) n++; return nome(n); }
  function novaPilha() {
    const p = { id: novoId(), nome: livre(pilhas, (n) => t("Pilha {n}", { n })), coef: null, colunas: [] };
    pilhas.push(p); pilhaSel = p.id; colSel = null;
    return p;
  }
  // a espessura da última coluna medida: os toros costumam ter todos o mesmo comprimento
  function ultimaEspessura() {
    for (const p of [pilha(), ...pilhas.slice().reverse()]) for (const c of (p ? p.colunas.slice().reverse() : [])) if (c.esp > 0) return c.esp;
    return lerNumero(el("pl-esp").value);
  }
  const lerNumero = (v) => { const n = Number(String(v).trim().replace(",", ".")); return Number.isFinite(n) && n > 0 ? n : null; };
  function porEspessura(id, campo) {
    const x = procurar(id), v = lerNumero(campo.value);
    if (campo.value.trim() && v === null) { nota(t("Escreva um número maior do que zero."), true); mostrar(); return; }
    if (x) { lembrar(); x.c.esp = v; mudou(); }
  }
  // Fecha um contorno: muda o da coluna escolhida, se estiver neste perfil, ou cria uma coluna nova
  function guardarContorno(pts) {
    const s = window.corte.estado(), eixo = eixoAtual(), x = procurar(colSel);
    lembrar();
    const dados = { a: [eixo.a.x, eixo.a.y], b: [eixo.b.x, eixo.b.y], meio: meioDe(eixo), largura: s.largura, pts };
    let c;
    if (x && G.mesmoEixo(eixoDe(x.c), eixo)) c = Object.assign(x.c, dados);
    else {
      const esp = ultimaEspessura(), p = pilha() || novaPilha();
      c = { id: novoId(), nome: livre(p.colunas, (n) => t("Coluna {n}", { n })), esp, ...dados };
      p.colunas.push(c); colSel = c.id;
    }
    mudou();
    nota(G.cruza(c.pts) ? t("O contorno cruza-se a si próprio: a área não está certa. Arraste os vértices.")
      : c.esp ? t("{nome}: {a} m² × {e} m = {v} m³. Arraste os vértices para corrigir.", { nome: c.nome, a: num(G.area(c.pts)), e: num(c.esp), v: num(G.area(c.pts) * c.esp) })
        : t("{nome}: {a} m². Falta a espessura.", { nome: c.nome, a: num(G.area(c.pts)) }), G.cruza(c.pts));
  }
  function irPara(id) {
    const x = procurar(id);
    if (!x) return;
    cancelarRascunho();
    colSel = id; pilhaSel = x.p.id; nota("");
    const z = x.c.pts[0][1];
    window.corte.porVista("corte");
    window.corte.abrirPerfil({ x: x.c.a[0], y: x.c.a[1], z }, { x: x.c.b[0], y: x.c.b[1], z }, x.c.largura, eixoDe(x.c).meio.map((p) => ({ ...p, z })));
    mostrar();
  }
  function andar(sentido) {
    const x = procurar(colSel), d = (x && x.c.esp) || ultimaEspessura();
    if (!eixoAtual()) return;
    if (!d) { nota(t("Escreva primeiro a espessura."), true); el("pl-esp").focus(); return; }
    cancelarRascunho();
    window.corte.deslocarMetros(d * sentido);
  }

  // O perfil mudou: a coluna que lá estiver passa a ser a escolhida e acompanha as pontas do eixo
  function perfilMudou() {
    const e = eixoAtual();
    if (rasc) {
      const m = e && G.mesmoEixo(eixoRasc, e);
      if (m) { rasc = G.passar(rasc, m); eixoRasc = e; } else cancelarRascunho();
    }
    if (!aberta()) return;
    if (e) {
      let x = procurar(colSel), m = x && G.mesmoEixo(eixoDe(x.c), e);
      if (!m) {
        x = null;
        for (const p of pilhas) for (const c of p.colunas) if (!x && (m = G.mesmoEixo(eixoDe(c), e))) x = { p, c };
        m = x && G.mesmoEixo(eixoDe(x.c), e);
      }
      colSel = x ? x.c.id : null;
      if (x) pilhaSel = x.p.id;
      if (x && (Math.abs(m.m - 1) > 1e-6 || Math.abs(m.k) > 1e-3 || Math.abs(e.b.x - x.c.b[0]) + Math.abs(e.b.y - x.c.b[1]) > 1e-3)) {
        x.c.pts = G.passar(x.c.pts, m); x.c.a = [e.a.x, e.a.y]; x.c.b = [e.b.x, e.b.y]; x.c.meio = meioDe(e); gravarDepois();
      }
      if (x && x.c.largura !== window.corte.estado().largura) { x.c.largura = window.corte.estado().largura; gravarDepois(); }
    }
    atualizar3D(); mostrar();
  }

  // ---------- desenhar o contorno ----------
  function perfilPronto() {
    const s = window.corte.estado();
    if (!s.aberto || !s.dados) { nota(t("Abra primeiro o perfil da coluna."), true); return false; }
    window.corte.porVista("corte");
    return true;
  }
  function comecar() {
    if (!perfilPronto()) return;
    rasc = []; eixoRasc = eixoAtual();
    nota(t("Clique à volta da coluna (cola aos pontos; Shift: livre). Enter ou clique no 1.º vértice fecha, Backspace tira o último, Esc cancela."));
    mostrar(); window.corte.desenhar();
  }
  function cancelarRascunho() { if (rasc) { rasc = null; mostrar(); window.corte.desenhar(); } }
  function fecharRascunho() {
    if (!rasc || rasc.length < 3) { nota(t("O contorno precisa de pelo menos três vértices."), true); return; }
    const p = rasc; rasc = null; guardarContorno(p);
  }
  function sugerir() {
    if (!perfilPronto()) return;
    cancelarRascunho();
    const s = window.corte.estado(), D = s.dados, e = eixoAtual(), z = new Float64Array(D.n);
    for (let i = 0; i < D.n; i++) z[i] = D.v[i] + D.zBase;
    const c = G.sugerir(D.u, z, X.comprimento(e));
    if (!c) { nota(t("Não encontrei uma coluna neste perfil. O perfil deve começar e acabar no chão, um pouco para fora dos toros."), true); return; }
    guardarContorno(c);
  }
  const naTela = (q) => window.corte.paraTela(q[0], q[1] - window.corte.estado().dados.zBase);
  function doRato(p, livreDeCola) {
    const s = window.corte.estado(), i = s.candidato, r = (v) => Math.round(v * 1000) / 1000;
    if (i >= 0 && !livreDeCola) return [r(s.dados.u[i]), r(s.dados.v[i] + s.dados.zBase)];
    const [u, v] = window.corte.paraMundo(p.x, p.y);
    return [r(u), r(v + s.dados.zBase)];
  }
  function ativa() {
    const x = procurar(colSel), e = eixoAtual();
    return x && e && G.mesmoEixo(eixoDe(x.c), e) ? x.c : null;
  }
  // { tipo: "vertice" | "meio", i } debaixo do rato
  function apanhar(p) {
    const c = ativa(), R = PERTO * dpr();
    if (!c || rasc) return null;
    const P = c.pts.map(naTela), d = (q) => Math.hypot(q[0] - p.x, q[1] - p.y);
    let melhor = null, dm = R;
    P.forEach((q, i) => { if (d(q) <= dm) { dm = d(q); melhor = { tipo: "vertice", i }; } });
    if (melhor) return melhor;
    P.forEach((q, i) => {
      const n = P[(i + 1) % P.length], m = [(q[0] + n[0]) / 2, (q[1] + n[1]) / 2];
      if (Math.hypot(q[0] - n[0], q[1] - n[1]) > 4 * R && d(m) <= dm) { dm = d(m); melhor = { tipo: "meio", i }; }
    });
    return melhor;
  }
  function apagarVertice() {
    if (rasc) { rasc.pop(); window.corte.desenhar(); return; }
    const c = ativa();
    if (!c || !sobre || sobre.tipo !== "vertice") return;
    if (c.pts.length <= 3) { nota(t("O contorno precisa de pelo menos três vértices."), true); return; }
    lembrar(); c.pts.splice(sobre.i, 1); sobre = null; mudou();
  }

  // O que o corte.js chama enquanto esta janela está aberta
  const camada = {
    ocupa: () => !!rasc || !!sobre || !!arrasto,
    premir(p, e) {
      const q = apanhar(p);
      if (!q) return false;
      const c = ativa(); lembrar();
      if (q.tipo === "meio") { c.pts.splice(q.i + 1, 0, doRato(p, true)); q.i++; }
      arrasto = { i: q.i, c }; sobre = { tipo: "vertice", i: q.i };
      return true;
    },
    mover(p, e) {
      rato = { p, livre: e.shiftKey };
      if (arrasto) {
        arrasto.c.pts[arrasto.i] = doRato(p, true);
        window.corte.desenhar(); mostrar();
        return true;
      }
      const s = window.corte.estado();
      sobre = e.target === el("ct-tela") && s.dados && s.vista === "corte" ? apanhar(p) : null;
      return false;
    },
    largar() {
      if (!arrasto) return false;
      const c = arrasto.c; arrasto = null; mudou();
      if (G.cruza(c.pts)) nota(t("O contorno cruza-se a si próprio: a área não está certa. Arraste os vértices."), true);
      return true;
    },
    clicar(p, e) {
      if (rasc) {
        const s = window.corte.estado();
        if (s.vista !== "corte" || !s.dados) return true;
        if (rasc.length >= 3) { const q = naTela(rasc[0]); if (Math.hypot(q[0] - p.x, q[1] - p.y) <= PERTO * dpr()) { fecharRascunho(); return true; } }
        const q = doRato(p, e.shiftKey), u = rasc[rasc.length - 1];
        if (!u || Math.hypot(q[0] - u[0], q[1] - u[1]) > 0.005) rasc.push(q);
        window.corte.desenhar();
      }
      return true;                   // com esta janela aberta os cliques não criam pontos
    },
    texto(i) {
      if (rasc) return rasc.length < 3 ? t("Contorno: {n} vértices", { n: rasc.length }) : t("Contorno: {n} vértices, {a} m²", { n: rasc.length, a: num(G.area(rasc)) });
      const c = ativa();
      return c ? t("{nome}: {a} m². Arrastar um vértice move-o, arrastar o meio de um lado cria outro, botão direito apaga.", { nome: c.nome, a: num(G.area(c.pts)) })
        : t("Desenhe o contorno da coluna ou peça um sugerido.");
    },
    desenhar(ctx) {
      const k = dpr(), e = eixoAtual();
      if (!e) return;
      const caminho = (pts, fechar) => { ctx.beginPath(); pts.forEach((q, i) => { const [x, y] = naTela(q); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); if (fechar) ctx.closePath(); };
      ctx.save();
      for (const p of pilhas) for (const c of p.colunas) {        // as outras colunas deste perfil, mais apagadas
        const m = c.id !== colSel && G.mesmoEixo(eixoDe(c), e);
        if (m) { caminho(G.passar(c.pts, m), true); ctx.strokeStyle = "rgba(255,92,92,.6)"; ctx.lineWidth = 1.5 * k; ctx.stroke(); }
      }
      const c = ativa();
      if (c && !rasc) {
        caminho(c.pts, true); ctx.fillStyle = "rgba(242,194,0,.14)"; ctx.fill(); ctx.strokeStyle = G.cruza(c.pts) ? "#ff5c5c" : "#f2c200"; ctx.lineWidth = 2 * k; ctx.stroke();
        c.pts.forEach((q, i) => { const [x, y] = naTela(q), r = (sobre && sobre.tipo === "vertice" && sobre.i === i ? 6 : 3.5) * k; ctx.fillStyle = "#f2c200"; ctx.fillRect(x - r, y - r, 2 * r, 2 * r); });
        if (sobre && sobre.tipo === "meio") {
          const [x1, y1] = naTela(c.pts[sobre.i]), [x2, y2] = naTela(c.pts[(sobre.i + 1) % c.pts.length]);
          ctx.beginPath(); ctx.arc((x1 + x2) / 2, (y1 + y2) / 2, 5 * k, 0, Math.PI * 2); ctx.strokeStyle = "#fff"; ctx.stroke();
        }
      }
      if (rasc) {
        const s = window.corte.estado(), pts = rato && s.candidato !== undefined && rasc.length ? [...rasc, doRato(rato.p, rato.livre)] : rasc;
        if (pts.length >= 3) { caminho(pts, true); ctx.fillStyle = "rgba(242,194,0,.12)"; ctx.fill(); }
        caminho(pts, false); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 2 * k; ctx.stroke();
        rasc.forEach((q, i) => { const [x, y] = naTela(q), r = (i ? 3 : 5) * k; ctx.fillStyle = i ? "#f2c200" : "#fff"; ctx.fillRect(x - r, y - r, 2 * r, 2 * r); });
      }
      ctx.restore();
    },
  };

  function teclas(e) {
    if (!aberta() || e.target.closest?.("input, textarea, select")) return;
    const parar = () => { e.preventDefault(); e.stopImmediatePropagation(); }, k = e.key.toLowerCase();
    if (rasc) {
      if (e.key === "Escape") { parar(); cancelarRascunho(); nota(t("Contorno cancelado.")); }
      else if (e.key === "Enter") { parar(); fecharRascunho(); }
      else if (e.key === "Backspace" || (e.ctrlKey && k === "z")) { parar(); rasc.pop(); window.corte.desenhar(); }
      return;
    }
    if (e.key === "Delete" && sobre) { parar(); apagarVertice(); }
    else if (e.ctrlKey && (k === "y" || (k === "z" && e.shiftKey))) { if (refazer.length) { parar(); voltar(refazer, desfazer); } }
    else if (e.ctrlKey && k === "z" && desfazer.length) { parar(); voltar(desfazer, refazer); }
  }

  // ---------- tabela ----------
  function mostrar() {
    if (!el("pl-tabela")) return;
    const R = G.resumo(pilhas), c = ativa(), s = window.corte.estado(), pronto = !!(s.aberto && s.dados);
    el("pl-desenhar").textContent = rasc ? t("Cancelar") : c ? t("Desenhar de novo") : t("Desenhar contorno");
    el("pl-desenhar").classList.toggle("pl-ativo", !!rasc);
    el("pl-desenhar").disabled = el("pl-sugerir").disabled = !pronto;
    el("pl-outra").disabled = !c || !!rasc;
    el("pl-antes").disabled = el("pl-depois").disabled = !s.aberto;
    el("pl-desfazer").disabled = !desfazer.length; el("pl-refazer").disabled = !refazer.length;
    el("pl-exportar").disabled = !R.colunas;
    const E = el("pl-esp"), x = procurar(colSel);
    if (document.activeElement !== E) E.value = x ? (x.c.esp ? num(x.c.esp, casas(x.c.esp)) : "") : E.value || (ultimaEspessura() ? num(ultimaEspessura(), casas(ultimaEspessura())) : "");
    if (el("pl-tabela").contains(document.activeElement) && arrasto) return;
    const linhas = pilhas.map((p, i) => {
      const S = R.pilhas[i];
      return `<tr class="pl-p${p.id === pilhaSel ? " pl-sel" : ""}" data-pilha="${esc(p.id)}"><td><input class="pl-nome" data-nome value="${esc(p.nome)}" aria-label="${esc(t("Nome da pilha"))}"></td><td>${num(S.area)}</td><td></td><td>${num(S.volume)}</td>
        <td><input data-coef inputmode="decimal" value="${p.coef ? num(p.coef, casas(p.coef)) : ""}" placeholder="${esc(t("coef."))}" title="${esc(t("Volume sólido ÷ volume empilhado (opcional). Depende da madeira e da arrumação."))}" aria-label="${esc(t("Coeficiente"))}"></td><td>${num(S.solido)}</td>
        <td><button class="pl-mini" data-apagar title="${esc(t("Apagar a pilha"))}" aria-label="${esc(t("Apagar a pilha"))}">✕</button></td></tr>` +
        p.colunas.map((q, k) => { const m = S.colunas[k];
          return `<tr class="pl-c${q.id === colSel ? " pl-sel" : ""}" data-coluna="${esc(q.id)}" title="${esc(t("Clique para abrir o perfil desta coluna"))}"><td><input class="pl-nome" data-nome value="${esc(q.nome)}" aria-label="${esc(t("Nome da coluna"))}"></td>
          <td${m.cruza ? ` style="color:#ffb0a0" title="${esc(t("O contorno cruza-se a si próprio: a área não está certa. Arraste os vértices."))}"` : ""}>${m.cruza ? "⚠ " : ""}${num(m.area)}</td><td><input data-esp inputmode="decimal" class="${q.esp ? "" : "pl-falta"}" value="${q.esp ? num(q.esp, casas(q.esp)) : ""}" aria-label="${esc(t("Espessura (m)"))}"></td><td>${num(m.volume)}</td><td></td><td></td>
          <td><button class="pl-mini" data-apagar title="${esc(t("Apagar a coluna"))}" aria-label="${esc(t("Apagar a coluna"))}">✕</button></td></tr>`; }).join("");
    }).join("");
    const topo = el("pl-tabela").scrollTop, foco = el("pl-tabela").contains(document.activeElement) ? document.activeElement : null, lf = foco && foco.closest("tr");
    const chave = foco && lf ? [lf.dataset.pilha ? "pilha" : "coluna", lf.dataset.pilha || lf.dataset.coluna, ["nome", "esp", "coef"].find((d) => d in foco.dataset)] : null;
    el("pl-tabela").innerHTML = `<table><thead><tr><th>${t("Pilha / coluna")}</th><th>${t("Área (m²)")}</th><th>${t("Esp. (m)")}</th><th>${t("Empilhado (m³)")}</th><th>${t("Coef.")}</th><th>${t("Sólido (m³)")}</th><th></th></tr></thead><tbody>` +
      (linhas || `<tr><td class="pl-vazio" colspan="7">${t("Ainda não há colunas. Abra o perfil ao longo de uma coluna de toros e desenhe o contorno.")}</td></tr>`) +
      (R.colunas ? `<tr class="pl-t"><td>${t("Total")}</td><td>${num(R.area)}</td><td></td><td id="pl-total">${num(R.volume)}</td><td></td><td>${num(R.solido)}</td><td></td></tr>` : "") + `</tbody></table>` +
      (R.faltam ? `<p style="color:#e0b070;font-size:12px">${t("Colunas sem espessura, fora dos volumes: {n}.", { n: R.faltam })}</p>` : "");
    el("pl-tabela").scrollTop = topo;
    if (chave && chave[2]) { const c = el("pl-tabela").querySelector(`tr[data-${chave[0]}="${CSS.escape(chave[1])}"] [data-${chave[2]}]`); if (c) { c.focus(); c.select(); } }
  }
  const casas = (v) => Math.min(3, (String(+v.toFixed(3)).split(".")[1] || "").length);
  function aoClicarTabela(e) {
    const l = e.target.closest("tr[data-pilha], tr[data-coluna]");
    if (!l) return;
    const apagar = e.target.closest("[data-apagar]"), { pilha: ip, coluna: ic } = l.dataset;
    if (apagar) {
      const p = pilhas.find((q) => q.id === ip), x = procurar(ic);
      lembrar();
      if (p) { pilhas = pilhas.filter((q) => q !== p); if (pilhaSel === ip) { pilhaSel = pilhas.length ? pilhas[pilhas.length - 1].id : null; colSel = null; } }
      else { x.p.colunas = x.p.colunas.filter((c) => c !== x.c); if (colSel === ic) colSel = null; }
      mudou();
      if (p) { const f = desfazer[desfazer.length - 1]; window.APAGADO(t("{nome} apagada, com as colunas dela.", { nome: p.nome }), () => { parar(); voltar(desfazer, refazer); }, () => desfazer[desfazer.length - 1] === f); }
      return;
    }
    if (e.target.closest("input") && !(ic && ic !== colSel && "nome" in e.target.dataset)) return;      // o nome de outra coluna também a abre
    if (ip) { pilhaSel = ip; if (!pilha().colunas.some((c) => c.id === colSel)) colSel = null; mostrar(); window.corte.desenhar(); } else irPara(ic);
  }
  function aoMudarTabela(e) {
    const l = e.target.closest("tr"), alvo = l.dataset.pilha ? pilhas.find((p) => p.id === l.dataset.pilha) : procurar(l.dataset.coluna)?.c;
    if (!alvo) return;
    if ("nome" in e.target.dataset) { lembrar(); alvo.nome = e.target.value.trim().slice(0, 80) || alvo.nome; mudou(); }
    else if ("esp" in e.target.dataset) porEspessura(alvo.id, e.target);
    else {
      const v = lerNumero(e.target.value);
      if (e.target.value.trim() && v === null) { nota(t("Escreva um número maior do que zero."), true); mostrar(); return; }
      lembrar(); alvo.coef = v; mudou();
    }
  }

  // ---------- 3D ----------
  function atualizar3D() {
    if (!window.viewer || !el("pl-3d")) return;
    const ver = aberta() && el("pl-3d").checked, vivos = new Set();
    if (ver) for (const p of pilhas) for (const c of p.colunas) {
      const cor = c.id === colSel ? "#f2c200" : "#e02020", chave = JSON.stringify([c.a, c.meio, c.b, c.pts]), eixo = eixoDe(c);
      vivos.add(c.id);
      let m = medidas.get(c.id);
      if (!m || m.chave !== chave) {
        if (m) viewer.scene.removeMeasurement(m.medida);
        const M = new Potree.Measure(), V = viewer.scene.getActiveCamera().position.constructor;
        M.name = "Pilha"; M.closed = true; M.showDistances = M.showArea = M.showCoordinates = M.showAngles = false; M.maxMarkers = Infinity;
        for (const [s, z] of X.dobrar(c.pts, eixo)) { const [x, y] = G.mundo(eixo, s); M.addMarker(new V(x, y, z)); }
        for (const b of M.spheres) b.visible = false;          // só a linha: os vértices arrastam-se no perfil
        viewer.scene.addMeasurement(M);
        medidas.set(c.id, m = { medida: M, chave });
      }
      if (m.cor !== cor) { m.cor = cor; m.medida.color = new m.medida.color.constructor(cor); m.medida.update(); }
    }
    for (const [id, m] of medidas) if (!vivos.has(id)) { viewer.scene.removeMeasurement(m.medida); medidas.delete(id); }
  }
  // A vista 3D tal como está no ecrã, para o relatório
  function vista3D() {
    try {
      const de = viewer.renderer.domElement, k = Math.min(1, 1600 / de.width), c = document.createElement("canvas");
      c.width = Math.round(de.width * k); c.height = Math.round(de.height * k);
      c.getContext("2d").drawImage(de, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.85);
    } catch (e) { return ""; }
  }
  async function exportar() {
    const b = el("pl-exportar");
    b.disabled = true; nota(t("A gerar o Excel, os DXF e o relatório… com muitas colunas pode demorar um minuto."));
    try {
      const d = await pedir("exportar", { pilhas, vista: vista3D(), nuvens: viewer.scene.pointclouds.filter((p) => p.visible && !p.ignorarPick).map((p) => p.name) });
      saida = d.nome; el("pl-relatorio").disabled = el("pl-pasta").disabled = false;
      nota([t("Guardado em {pasta}.", { pasta: d.pasta }), d.faltam ? t("Colunas sem espessura, fora dos volumes: {n}.", { n: d.faltam }) : "",
        d.sem_nuvem ? t("Sem nuvens ligadas, o relatório saiu sem as imagens dos perfis.") : ""].filter(Boolean).join(" "));
    } catch (e) { nota(e.message, true); }
    finally { b.disabled = false; }
  }

  window.PILHAS = { dados: () => pilhas, selecionada: () => colSel, abrir, fechar, irPara, gravar };
})();
