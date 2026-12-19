// topo_historico.js — Desfazer (Ctrl+Z) e refazer (Ctrl+Y ou Ctrl+Shift+Z) em toda a Superfície, pela ordem das ações:
//   superfície (o histórico que já existia), desenho CAD, parcelas, perfis, estradas, rotundas e ligações.
// Cada parte tem um "estado" (o que o utilizador define). Sempre que a página grava (agendarGravacao), o estado de cada
// parte compara-se com o anterior; se mudou, guarda-se o anterior. Assim qualquer ferramenta, atual ou futura, fica coberta.
// Fora daqui: o que vai direto para o servidor (importar/apagar pontos, grupos) — tem confirmação e cópias .bak.
(function () {
  "use strict";
  const AN = window.ANALISE;
  const PARTES = [
    { nome: IDIOMA.t("desenho CAD"), obter: () => window.CAD?.estado(), repor: (v) => window.CAD.repor(v) },
    { nome: "parcelas", obter: () => window.PARCELAS?.estado(), repor: (v) => window.PARCELAS.repor(v) },
    { nome: "cotas", obter: () => window.COTAS?.estado(), repor: (v) => window.COTAS.repor(v) },
    { nome: IDIOMA.t("referências"), obter: () => window.REFERENCIAS?.estado(), repor: (v) => window.REFERENCIAS.repor(v) },
    { nome: "perfis", obter: () => AN?.A.perfis, repor: (v) => {
        const A = AN.A, aberto = A.perfil && !A.perfil.estrada ? A.perfil.id : null;
        A.perfis = structuredClone(v);
        if (aberto) { if (A.perfis.some((q) => q.id === aberto)) AN.abrirPerfil(aberto); else document.getElementById("perfil-fechar")?.click(); }
        window.PERFIS?.atualizar(); desenhar();
      } },
    { nome: "estradas", obter: () => window.ESTRADAS?.lista(), repor: (v) => window.ESTRADAS.repor(v) },
    { nome: "rotundas", obter: () => window.ROTUNDAS?.lista(), repor: (v) => window.ROTUNDAS.repor(v) },
    { nome: IDIOMA.t("ligações"), obter: () => window.LIGACOES?.lista(), repor: (v) => window.LIGACOES.repor(v) },
    { nome: "drenagem", obter: () => window.DRENAGEM?.estado(), repor: (v) => window.DRENAGEM.repor(v) },
    { nome: "ajustes", obter: () => window.AJUSTES?.estado(), repor: (v) => window.AJUSTES.repor(v) },
  ];
  const MAX = 150;
  let ultimo = new Map(), desfazer = [], refazer = [], aplicando = false, nGrupo = 0;
  const foto = (p) => { try { const v = p.obter(); return v === undefined ? null : JSON.stringify(v); } catch (e) { return null; } };
  function basear() { ultimo = new Map(PARTES.map((p) => [p.nome, foto(p)])); }
  function limpar() { desfazer = []; refazer = []; basear(); botoes(); }

  // chamada sempre que a página grava: regista as partes que mudaram
  function registar() {
    if (aplicando) return;
    let mudou = false;
    const grupo = ++nGrupo;   // partes que mudam na mesma gravação (ex.: a planta da estrada e os ajustes que a acompanham) desfazem-se juntas
    for (const p of PARTES) {
      const f = foto(p), antes = ultimo.get(p.nome);
      if (f === null || f === antes) continue;
      if (antes != null) {
        // alterações da mesma parte em menos de 1 s (ex.: criar e logo ajustar) contam como uma só ação
        const u = desfazer[desfazer.length - 1], agora = Date.now();
        if (u && !u.sup && u.parte === p && agora - u.t < 1000) { u.depois = f; u.t = agora; }
        else desfazer.push({ parte: p, antes, depois: f, t: agora, grupo });
        mudou = true;
      }
      ultimo.set(p.nome, f);
    }
    if (mudou) { if (desfazer.length > MAX) desfazer.splice(0, desfazer.length - MAX); refazer = []; }
    botoes();
  }
  // aplica um estado de uma parte sem o registar como ação nova (e absorve os efeitos secundários da reposição)
  function aplicar(parte, json) {
    aplicando = true;
    try { ultimo.set(parte.nome, json); parte.repor(JSON.parse(json)); }
    finally { aplicando = false; basear(); agendarOriginal(); }
  }
  function fazerDesfazer() {
    const e = desfazer.pop();
    if (!e) { mensagem(IDIOMA.t("Nada para desfazer.")); return; }
    if (e.sup) {   // ações da superfície: o histórico que já existia (não se refazem)
      // só se a entrada ainda estiver no topo do histórico da superfície (pode ter sido desfeita por dentro ou apagada ao triangular)
      if (S.historico[S.historico.length - 1] === e.ref) { desfazerSup(); mensagem(IDIOMA.t("Desfeito: superfície (as alterações da superfície não se podem refazer).")); }
      else fazerDesfazer();
      botoes(); return;
    }
    aplicar(e.parte, e.antes); refazer.push(e);
    const nomes = [e.parte.nome];
    while (e.grupo && desfazer.length && !desfazer[desfazer.length - 1].sup && desfazer[desfazer.length - 1].grupo === e.grupo) {
      const q = desfazer.pop(); aplicar(q.parte, q.antes); refazer.push(q); nomes.push(q.parte.nome);
    }
    mensagem(IDIOMA.t("Desfeito: {nomes}. Ctrl+Y refaz.", { nomes: nomes.reverse().join(IDIOMA.t(" e ")) })); botoes();
  }
  function fazerRefazer() {
    const e = refazer.pop();
    if (!e) { mensagem(IDIOMA.t("Nada para refazer.")); return; }
    aplicar(e.parte, e.depois); desfazer.push(e);
    const nomes = [e.parte.nome];
    while (e.grupo && refazer.length && refazer[refazer.length - 1].grupo === e.grupo) {
      const q = refazer.pop(); aplicar(q.parte, q.depois); desfazer.push(q); nomes.push(q.parte.nome);
    }
    mensagem(IDIOMA.t("Refeito: {nomes}.", { nomes: nomes.join(IDIOMA.t(" e ")) })); botoes();
  }

  /* ---------------------------------------------------------------- ligar à página */
  // gravar: compara as partes antes de gravar
  const agendarOriginal = window.agendarGravacao;
  window.agendarGravacao = function () { registar(); return agendarOriginal.apply(this, arguments); };
  // superfície: cada ação que guarda o seu histórico entra também na fila geral
  const guardarOriginal = window.guardarHistorico, desfazerSup = window.desfazer;
  window.guardarHistorico = function () {
    const r = guardarOriginal.apply(this, arguments);
    desfazer.push({ sup: true, ref: S.historico[S.historico.length - 1] }); refazer = []; if (desfazer.length > MAX) desfazer.shift();
    botoes(); return r;
  };
  // ao abrir (ou mudar de) superfície: o histórico recomeça
  const carregarAnterior = window.carregarSuperficie;
  window.carregarSuperficie = function (d) {
    aplicando = true;
    try { carregarAnterior(d); } finally { aplicando = false; }
    limpar(); setTimeout(() => { if (!desfazer.length) basear(); }, 1200);   // absorve as normalizações do arranque
  };
  // teclas (antes das da página): Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z; dentro de caixas de texto fica o desfazer do texto
  window.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName) || e.target.isContentEditable) return;
    const k = e.key.toLowerCase();
    if (k === "z" && !e.shiftKey) { e.preventDefault(); e.stopImmediatePropagation(); fazerDesfazer(); }
    else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); e.stopImmediatePropagation(); fazerRefazer(); }
  }, true);
  // botões: o Desfazer da barra e um Refazer ao lado
  const bd = document.getElementById("btn-desfazer");
  let br = document.getElementById("btn-refazer");
  if (bd && !br) {
    br = document.createElement("button"); br.id = "btn-refazer"; br.textContent = IDIOMA.t("↷ Refazer"); br.title = IDIOMA.t("Refazer (Ctrl+Y)"); br.disabled = true;
    bd.after(br);
  }
  if (bd) { bd.onclick = fazerDesfazer; bd.title = IDIOMA.t("Desfazer (Ctrl+Z): superfície, desenho CAD, parcelas, perfis, estradas, rotundas, ligações"); }
  if (br) br.onclick = fazerRefazer;
  function botoes() {
    const ultimoE = desfazer[desfazer.length - 1], proximo = refazer[refazer.length - 1];
    if (bd) { bd.disabled = !desfazer.length; bd.title = ultimoE ? IDIOMA.t("Desfazer: {o} (Ctrl+Z)", { o: ultimoE.sup ? IDIOMA.t("superfície") : ultimoE.parte.nome }) : IDIOMA.t("Nada para desfazer (Ctrl+Z)"); }
    if (br) { br.disabled = !refazer.length; br.title = proximo ? IDIOMA.t("Refazer: {nome} (Ctrl+Y)", { nome: proximo.parte.nome }) : IDIOMA.t("Nada para refazer (Ctrl+Y)"); }
  }
  // o reconstruir da superfície mexe no botão Desfazer: volta a pô-lo como deve estar
  const reconstruirOriginal = window.reconstruir;
  if (reconstruirOriginal) window.reconstruir = function () { const r = reconstruirOriginal.apply(this, arguments); botoes(); return r; };

  window.HISTORICO = { desfazer: fazerDesfazer, refazer: fazerRefazer, limpar, estado: () => ({ desfazer: desfazer.length, refazer: refazer.length }) };
  basear(); botoes();
})();
