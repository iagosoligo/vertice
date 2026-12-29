// topo_comandos.js — Gabinete: linha de comando por baixo do desenho, como no ZWCAD/AutoCAD (fase 2 da barra tipo CAD).
//
//   - comandos escritos: L/PL (polilinha), M (mover), CO (copiar), RO (rodar), O (offset), TR (trim), F (fillet),
//     J (juntar), REC, C (círculo), H (hatch), DT (texto), DI (medir), PARCELA… — em português ou à AutoCAD; abre o
//     separador certo e ativa a ferramenta (os mesmos botões da fita, por isso faz o mesmo que o clique);
//   - pontos escritos, em vez de clicar (CAD e Cotas): E,N (coordenadas reais, PT-TM06/UTM), E,N,Z, @dE,dN (relativas
//     ao último ponto), @dist<azimute (graus a partir do Norte, no sentido dos ponteiros, como no resto do programa) e
//     só a distância (na direção do cursor, a partir do último vértice);
//   - opções do comando em curso ao lado do pedido, clicáveis ou pela letra + Enter: Polilinha [Arcos · Fechar ·
//     Desfazer] (também C e U), Offset [Distância], Fillet [Raio], Rodar [Ângulo], Escala [Fator], Espelhar [Apagar
//     original]; as de valor perguntam-no com o atual entre < >; Enter vazio termina; Esc cancela;
//     Enter vazio sem nada em curso repete o último comando;
//   - mostra a instrução da ferramenta (a mesma do rodapé) e as últimas linhas; "?" lista os comandos.
// Com a linha à vista, tudo o que se escreve com o rato no desenho vai para ela e só arranca com Enter ou espaço (como no
// AutoCAD/ZWCAD); com ela escondida, ficam os atalhos de uma tecla. Pode esconder-se (botão na fita, secção Vista); fica
// guardado neste computador.
(function () {
  "use strict";
  const vista = document.getElementById("vista");
  const ferrs = document.getElementById("ferramentas");
  const cv = document.getElementById("cv");
  if (!vista || !ferrs || !cv || document.getElementById("cmd-linha")) return;
  const CHAVE = "vertice:linha-comando";

  /* ---------------------------------------------------------------- comandos */
  // [ferramenta, separador (aba) onde vive, nomes]
  const COMANDOS = [
    ["cad", "cad", "L PL LINHA LINE PLINE POLILINHA POLYLINE"],
    ["cad:selecionar", null, "SEL SELECIONAR SELECT"],
    ["cad:retangulo", "cad", "REC RET RETANGULO RECTANG RECTANGLE"],
    ["cad:circulo", "cad", "C CI CIRCULO CIRCLE"],
    ["cad:hatch", "cad", "H BH HATCH TRAMA PREENCHER"],
    ["cad:bloco", "cad", "B I BLOCO INSERT INSERIR"],
    ["cad:texto", "cad", "DT MT TEXT TEXTO MTEXT"],
    ["cad:offset", "cad", "O OFFSET PARALELA"],
    ["cad:trim", "cad", "TR TRIM CORTAR"],
    ["cad:estender", "cad", "EX EXTEND ESTENDER"],
    ["cad:fillet", "cad", "F FILLET CONCORDAR"],
    ["cad:juntar", "cad", "J JOIN JUNTAR"],
    ["cad:mover", "cad", "M MOVE MOVER"],
    ["cad:copiar", "cad", "CO CP COPY COPIAR"],
    ["cad:rodar", "cad", "RO ROTATE RODAR"],
    ["cad:espelhar", "cad", "MI MIRROR ESPELHAR"],
    ["cad:escala", "cad", "SC SCALE ESCALA"],
    ["cad:quebrar", "cad", "BR BREAK QUEBRAR"],
    ["cad:esticar", "cad", "S STRETCH ESTICAR"],
    ["cad:matriz", "cad", "AR ARRAY MATRIZ"],
    ["cad:chanfro", "cad", "CHA CHAMFER CHANFRO"],
    ["cad:alongar", "cad", "LEN LENGTHEN ALONGAR"],
    ["cad:alinhar", "cad", "AL ALIGN ALINHAR"],
    ["cad:dividir", "cad", "DIV DIVIDE DIVIDIR ME MEDIRCADA"],
    ["cad:copiarprop", "cad", "MA MATCHPROP COPIARPROP PINCEL"],
    ["cad:duplicados", "cad", "OVERKILL DUPLICADOS"],
    ["cad:selrapida", "cad", "QSELECT QS SELRAPIDA"],
    ["cota:medir", "cotas", "DI DIST MEDIR MEASURE"],
    ["cota:distancia", "cotas", "DLI DIM COTA DIMLINEAR"],
    ["cota:area", "cotas", "AA AREA"],
    ["cota:angulo", "cotas", "DAN ANG ANGULO DIMANGULAR"],
    ["cota:inclinacao", "cotas", "INCL INCLINACAO DECLIVE"],
    ["cota:rumo", "cotas", "RUMO AZ AZIMUTE"],
    ["cota:coord", "cotas", "ID COORD COORDENADAS"],
    ["cota:continua", "cotas", "DCO DIMCONTINUE CONTINUA"],
    ["cota:base", "cotas", "DBA DIMBASELINE COTABASE"],
    ["cota:raio", "cotas", "DRA DIMRADIUS RAIO"],
    ["cota:diametro", "cotas", "DDI DIMDIAMETER DIAMETRO"],
    ["cota:chamada", "cotas", "LE MLD MLEADER LEADER CHAMADA"],
    ["cad:parcela", "parcelas", "PA PARCELA"],
    ["cad:parcela-linha", "parcelas", "PAL PARCELAPL"],
    ["cad:parcela-desenhar", "parcelas", "PAD PARCELADES"],
    ["cad:desmembrar", "parcelas", "DES DESMEMBRAR DIVIDIR"],
    ["cad:unir", "parcelas", "UNI UNIR JUNTARPARCELAS"],
    ["virar", "terreno", "VA VIRAR"],
    ["apagar", "terreno", "AT APAGARTRI"],
    ["apagar-pol", "terreno", "APP"],
    ["apagar-linha", "terreno", "APL"],
    ["remover", "terreno", "RP REMOVERPONTO"],
    ["forcar", "terreno", "FA FORCAR"],
    ["editar", "terreno", "EP EDITARPONTO"],
    ["perfil", "perfis", "PE PERFIL"],
    ["mover", null, "P PAN N NAVEGAR"],
  ];
  // as letras de uma tecla (com a linha escondida) também servem escritas aqui, se não forem já outro comando
  const LETRAS = { T: "TR", K: "CO", E: "DT", R: "RO", X: "EX" };
  const semAcento = (t) => String(t).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();
  const PORNOME = new Map();
  for (const [f, aba, nomes] of COMANDOS) for (const n of nomes.split(" ")) PORNOME.set(n, { f, aba });
  for (const [l, c] of Object.entries(LETRAS)) if (!PORNOME.has(l)) PORNOME.set(l, PORNOME.get(c));
  // comandos que não são ferramentas (para as sugestões e o "?")
  const ESPECIAIS = [["APAGAR", IDIOMA.t("apagar o que está escolhido (Delete)")], ["Z", IDIOMA.t("ver tudo")], ["ZJ", IDIOMA.t("zoom janela")], ["ZA", IDIOMA.t("zoom anterior")], ["VISTA", IDIOMA.t("vistas guardadas")], ["U", IDIOMA.t("desfazer")],
    ["DE", IDIOMA.t("a partir de (ponto base + deslocamento)")], ["M2P", IDIOMA.t("meio entre 2 pontos")], ["ATALHOS", IDIOMA.t("os seus atalhos de comandos")], ["?", IDIOMA.t("lista dos comandos")]];
  const CHAVE_ATALHOS = "vertice:atalhos";
  let atalhos = {};   // { ALIAS: "COMANDO" } — os do utilizador, neste computador (como o acad.pgp)
  try { atalhos = JSON.parse(localStorage.getItem(CHAVE_ATALHOS) || "{}") || {}; } catch (e) { atalhos = {}; }
  const NOME_FERR = (f) => { const b = ferrs.querySelector(`button[data-ferr="${f}"] .fita-nome`); return b ? b.textContent.trim() : f.replace(/^.*:/, ""); };

  /* ---------------------------------------------------------------- interface */
  const caixa = document.createElement("div");
  caixa.id = "cmd-linha";
  caixa.innerHTML = `<div id="cmd-hist" aria-live="polite"></div>
    <label id="cmd-fila"><span id="cmd-pedido">${IDIOMA.t("Comando:")}</span><span id="cmd-opcoes"></span><input id="cmd-in" type="text" autocomplete="off" spellcheck="false" title=""
      placeholder="${IDIOMA.t("escreva um comando (L, M, CO, O, TR, DI, PARCELA… ? lista) ou um ponto (E,N · @dE,dN · @dist<azimute)")}"><span id="cmd-ult" title="${IDIOMA.t("As últimas respostas: clique na linha de comando para as ver")}"></span></label>`;
  vista.appendChild(caixa);
  const hist = caixa.querySelector("#cmd-hist"), inp = caixa.querySelector("#cmd-in"), pedido = caixa.querySelector("#cmd-pedido");
  const opcoesEl = caixa.querySelector("#cmd-opcoes");
  const css = document.createElement("style");
  css.textContent = `
  #vista { --cmd-h: 0px; }
  #vista.com-cmd { --cmd-h: 25px; }
  #cmd-linha { display: none; }
  #vista.com-cmd:has(#ferramentas:not([hidden])) #cmd-linha { display: flex; flex-direction: column; position: absolute; left: var(--ferr-w); right: 0; bottom: 0;
    height: var(--cmd-h); z-index: 5; box-sizing: border-box; padding: 3px 10px 4px; background: var(--fundo-2); border-top: 1px solid var(--linha);
    font: 12px/1.35 Consolas, "Cascadia Mono", monospace; }
  #vista.com-fita.com-cmd:has(#ferramentas:not([hidden])) #cmd-linha { left: 0; }
  #vista.com-cmd:has(#ferramentas:not([hidden])) #cv { height: calc(100% - var(--cmd-h)); }
  #vista.com-fita.com-cmd:has(#ferramentas:not([hidden])) #cv { height: calc(100% - var(--fita-h) - var(--cmd-h)); }
  #vista.com-cmd:has(#ferramentas:not([hidden])) #painel-perfil, #vista.com-cmd:has(#ferramentas:not([hidden])) #doca { bottom: var(--cmd-h); }
  /* o histórico abre por cima da linha ao clicar nela, e fecha ao escrever ou ao sair */
  #cmd-hist { display: none; position: absolute; left: 0; right: 0; bottom: 100%; padding: 5px 10px; background: var(--fundo-2); border-top: 1px solid var(--linha); color: var(--suave); white-space: nowrap; }
  #cmd-linha.aberta #cmd-hist { display: block; }
  #cmd-ult { flex: 0 1 auto; max-width: 42%; min-width: 0; margin-left: auto; color: var(--suave); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #cmd-ult.erro { color: var(--destaque); }
  #cmd-hist div { overflow: hidden; text-overflow: ellipsis; }
  #cmd-hist .erro { color: var(--destaque); }
  #cmd-fila { display: flex; align-items: center; gap: 6px; margin: 0; }
  #cmd-pedido { color: var(--destaque); white-space: nowrap; max-width: 55%; overflow: hidden; text-overflow: ellipsis; }
  #cmd-opcoes { color: var(--suave); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 50%; }
  #cmd-opcoes:empty { display: none; }
  #cmd-opcoes a { color: var(--texto); cursor: pointer; padding: 0 2px; border-radius: 3px; text-decoration: none; }
  #cmd-opcoes a:hover { background: rgba(76,157,255,.22); }
  #cmd-opcoes a b { color: var(--destaque); font-weight: 700; } #cmd-opcoes a i { color: var(--suave); font-style: normal; }
  #cmd-in { flex: 1; min-width: 0; padding: 1px 4px; border: 0; background: transparent; color: var(--texto); font: inherit; outline: none; }
  #cmd-in::placeholder { color: var(--tenue, #6c757d); }
  #cmd-sug { position: absolute; left: 10px; bottom: calc(100% + 2px); min-width: 300px; max-width: 520px; max-height: 260px; overflow: auto; z-index: 30;
    background: var(--fundo-2, #1c2126); border: 1px solid var(--linha, #3a4148); border-radius: 6px; box-shadow: 0 -6px 18px rgba(0,0,0,.4);
    font: 12px/1.3 Consolas, "Cascadia Mono", monospace; padding: 3px; display: none; }
  #cmd-sug.aberta { display: block; }
  #cmd-sug div { display: flex; gap: 10px; padding: 3px 8px; border-radius: 4px; cursor: pointer; white-space: nowrap; }
  #cmd-sug div b { min-width: 76px; color: var(--texto, #e6e8ea); } #cmd-sug div span { color: var(--suave, #8a939b); overflow: hidden; text-overflow: ellipsis; }
  #cmd-sug div.ativa, #cmd-sug div:hover { background: rgba(76,157,255,.18); } #cmd-sug div i { margin-left: auto; color: var(--destaque); font-style: normal; }
  #cmd-atalhos textarea { width: 100%; min-height: 220px; font: 12px Consolas, monospace; }`;
  document.head.appendChild(css);

  const linhas = [], ult = caixa.querySelector("#cmd-ult");
  const abrirHist = (sim) => caixa.classList.toggle("aberta", sim);
  caixa.querySelector("#cmd-fila").addEventListener("click", (e) => { if (!e.target.closest("a")) abrirHist(!inp.value); });
  inp.addEventListener("input", () => abrirHist(false)); inp.addEventListener("blur", () => abrirHist(false));
  inp.addEventListener("keydown", () => abrirHist(false), true);
  let aPedir = null;      // uma opção à espera do valor escrito: { rot, atual(), gravar(v), nome, ferr }
  function escrever(t, erro) {
    linhas.push({ t, erro }); while (linhas.length > 8) linhas.shift();
    if (linhas.length > 1) { ult.textContent = t; ult.className = erro ? "erro" : ""; }   // (a primeira é só a ajuda, que já está no campo)
    hist.innerHTML = linhas.map((l) => `<div class="${l.erro ? "erro" : ""}" title="${l.t.replace(/"/g, "&quot;")}">${l.t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]))}</div>`).join("");
  }
  // a instrução da ferramenta (a mesma do rodapé) fica como pedido
  const msg = document.getElementById("msg");
  const nomeAtivo = () => { const f = S.ferr; return f && f !== "mover" && f !== "cad:selecionar" ? NOME_FERR(f) : ""; };   // (a seta é o descanso: pede um comando)
  function atualizarPedido() {
    const n = nomeAtivo();
    if (aPedir && aPedir.ferr !== S.ferr) aPedir = null;       // mudou de comando: a pergunta caiu
    pedido.textContent = aPedir ? `${aPedir.rot} <${aPedir.atual()}>:` : n ? `${n}:` : IDIOMA.t("Comando:");
    mostrarOpcoes();
    inp.title = msg?.textContent || "";
    if (n) inp.placeholder = IDIOMA.t("ponto (E,N · @dE,dN · @dist<azimute) ou opção");   // a instrução está no rodapé
    else inp.placeholder = IDIOMA.t("escreva um comando (L, M, CO, O, TR, DI, PARCELA… ? lista) ou um ponto (E,N · @dE,dN · @dist<azimute)");
  }
  if (msg) new MutationObserver(atualizarPedido).observe(msg, { childList: true, characterData: true, subtree: true });

  /* ---------------------------------------------------------------- pontos */
  let ultimo = null, rato = null;          // último ponto (local) e posição do cursor (local)
  cv.addEventListener("mousemove", (e) => { const r = cv.getBoundingClientRect(); rato = paraMundo(e.clientX - r.left, e.clientY - r.top); });
  // cada clique no mapa (com o snap do CAD) passa a ser o "último ponto" das relativas
  const cliqueAntes = window.cliqueAnalise;
  window.cliqueAnalise = (f, x, y, e) => {
    if (!e?.cmdEscrito && window.CAD?.snap && (String(f).startsWith("cad") || String(f).startsWith("cota"))) {
      const r = cv.getBoundingClientRect(), p = window.CAD.snap(e.clientX - r.left, e.clientY - r.top);
      if (p) ultimo = [p.x, p.y, p.z];
    }
    return cliqueAntes ? cliqueAntes(f, x, y, e) : false;
  };
  const num = (t) => { const v = parseFloat(String(t).trim().replace(",", ".")); return Number.isFinite(v) ? v : null; };
  const base = () => window.CAD?.pontoReferencia?.() || window.CAD?.ultimoVertice?.() || ultimo;   // o ponto de referência do comando em curso
  // o texto → ponto local [x, y, z?], ou null se não for um ponto; lança Error com a explicação se estiver mal escrito
  function lerPonto(t) {
    const s = t.replace(/\s+/g, " ").trim();
    if (!/^[@\d.\-+]/.test(s)) return null;
    if (s.startsWith("@")) {
      const b = base(); if (!b) throw new Error(IDIOMA.t("Ainda não há último ponto: clique ou escreva o primeiro."));
      const r = s.slice(1);
      if (r.includes("<")) {
        const [d, az] = r.split("<").map(num);
        if (d === null || az === null) throw new Error(IDIOMA.t("Polar: @distância<azimute (ex.: @25.40<132.5)."));
        const g = (az * Math.PI) / 180; return [b[0] + d * Math.sin(g), b[1] + d * Math.cos(g)];
      }
      const v = sepNums(r); if (!v || v.length < 2) throw new Error(IDIOMA.t("Relativa: @dE,dN ou @dE,dN,dZ (ex.: @10,-5)."));
      return [b[0] + v[0], b[1] + v[1], v[2] !== undefined ? (b[2] ?? 0) + v[2] : undefined];
    }
    const v = sepNums(s);
    if (!v) throw new Error(IDIOMA.t("Não percebi o ponto. Use E,N · @dE,dN · @dist<azimute."));
    if (v.length === 1) {                                         // só a distância: na direção do cursor
      const b = base(); if (!b || !rato) throw new Error(IDIOMA.t("Só a distância: precisa de um último ponto e do cursor a apontar a direção."));
      const dx = rato[0] - b[0], dy = rato[1] - b[1], L = Math.hypot(dx, dy); if (!(L > 1e-9)) throw new Error(IDIOMA.t("Aponte a direção com o cursor."));
      return [b[0] + (dx / L) * v[0], b[1] + (dy / L) * v[0]];
    }
    // coordenadas reais (E, N): passam a locais
    return [v[0] - S.ox, v[1] - S.oy, v[2]];
  }
  // números separados por vírgula (decimais com ponto) ou por ; / espaço (então decimais podem ter vírgula)
  function sepNums(s) {
    let partes = /[;\s]/.test(s.trim()) ? s.trim().split(/\s*[;\s]\s*/) : s.split(",");
    const v = partes.map(num);
    return v.every((x) => x !== null) && v.length <= 3 ? v : null;
  }
  function darPonto(pt) {
    const f = S.ferr;
    if (!(String(f).startsWith("cad") || String(f).startsWith("cota"))) throw new Error(IDIOMA.t("Pontos escritos servem para as ferramentas do CAD e das Cotas."));
    const [sx, sy] = paraEcra(pt[0], pt[1]), r = cv.getBoundingClientRect();
    const ev = { clientX: r.left + sx, clientY: r.top + sy, button: 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false,
      cmdEscrito: true, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, target: cv };
    const z = pt[2] === undefined || pt[2] === null ? undefined : pt[2];
    window.CAD.comPonto([pt[0], pt[1], z], () => window.cliqueAnalise(f, pt[0], pt[1], ev));
    ultimo = [pt[0], pt[1], z ?? ultimo?.[2] ?? 0];
    const E = pt[0] + S.ox, N = pt[1] + S.oy;
    escrever(IDIOMA.t("ponto") + ` E ${E.toFixed(3)}  N ${N.toFixed(3)}${z !== undefined ? `  Z ${(+z).toFixed(3)}` : ""}`);
    window.desenharLeve?.();
  }

  /* ---------------------------------------------------------------- opções do comando em curso */
  // Mostram-se ao lado do pedido, como "[Arcos · Fechar · Desfazer]": clica-se numa ou escreve-se a letra (ou o nome) + Enter.
  // Uma opção com valor pergunta-o na linha, com o atual entre < >; Enter vazio mantém-no, Esc desiste.
  // { l: letras aceites, nome, mostra?: () => valor atual, acao?: () => …, pede?: { rot, gravar(v) } }
  const fmt = (v) => String(+(+v || 0).toFixed(3)).replace(".", ",");
  const opcCad = (n) => window.CAD?.opcaoComando?.(n);
  function comValor(letra, nome, chave, rot, valido, erro) {
    return { l: [letra], nome, mostra: () => fmt(opcCad(chave)), pede: { rot, gravar: (v) => {
      if (!valido(v)) throw new Error(erro);
      window.CAD.definirOpcaoComando(chave, v); escrever(`${nome.toLowerCase()} = ${fmt(v)}`);
    } } };
  }
  const OPCOES = {
    cad: () => (emCurso() ? [
      { l: ["A"], nome: IDIOMA.t("Arcos"), acao: () => { tecla("a"); escrever(IDIOMA.t("arcos / retas")); } },
      { l: ["F", "C"], nome: IDIOMA.t("Fechar"), acao: () => { tecla("c"); escrever("fechar"); } },
      { l: ["D", "U"], nome: IDIOMA.t("Desfazer"), acao: () => { tecla(IDIOMA.t("Backspace")); escrever(IDIOMA.t("desfazer o último vértice")); } },
    ] : []),
    "cad:offset": () => [comValor("D", IDIOMA.t("Distância"), "offset", IDIOMA.t("Distância do offset (m)"), (v) => v > 0, IDIOMA.t("A distância tem de ser maior que 0."))],
    "cad:fillet": () => [comValor("R", IDIOMA.t("Raio"), "raio", IDIOMA.t("Raio do fillet (m; 0 = canto)"), (v) => v >= 0, IDIOMA.t("O raio não pode ser negativo."))],
    "cad:escala": () => [comValor("F", IDIOMA.t("Fator"), "escalaF", IDIOMA.t("Fator de escala (2 = o dobro)"), (v) => v > 0, IDIOMA.t("O fator tem de ser maior que 0."))],
    "cad:rodar": () => [{ l: ["A"], nome: IDIOMA.t("Ângulo"), mostra: () => fmt(opcCad("rotacao")), pede: { rot: IDIOMA.t("Ângulo (°)"), gravar: (v) => {
      if (window.CAD.rodarComAngulo(v)) escrever(IDIOMA.t("rodar {v}°", { v: fmt(v) })); else { window.CAD.definirOpcaoComando("rotacao", v); escrever(IDIOMA.t("ângulo = {v}° (falta o ponto base)", { v: fmt(v) })); }
    } } }],
    "cad:espelhar": () => [{ l: ["A"], nome: IDIOMA.t("Apagar original"), mostra: () => (opcCad("espelharApagar") ? IDIOMA.t("Sim") : IDIOMA.t("Não")), acao: () => {
      const v = !opcCad("espelharApagar"); window.CAD.definirOpcaoComando("espelharApagar", v); escrever(v ? IDIOMA.t("apagar o original: sim") : IDIOMA.t("apagar o original: não"));
    } }],
  };
  const opcoesAgora = () => (aPedir ? [] : OPCOES[S.ferr]?.() || []);
  function mostrarOpcoes() {
    const ops = opcoesAgora();
    opcoesEl.innerHTML = ops.length ? `[${ops.map((o, i) => `<a data-op="${i}" title="${IDIOMA.t("Escreva {l} e Enter, ou clique", { l: o.l[0] })}"><b>${o.nome[0]}</b>${o.nome.slice(1)}${o.mostra ? ` <i>&lt;${o.mostra()}&gt;</i>` : ""}</a>`).join(" · ")}]` : "";
  }
  function usarOpcao(o) {
    if (o.pede) { const ferr = S.ferr; aPedir = { ...o.pede, nome: o.nome, ferr, atual: o.mostra }; atualizarPedido(); inp.focus(); return; }
    o.acao(); atualizarPedido();
  }
  opcoesEl.addEventListener("mousedown", (e) => { const a = e.target.closest("[data-op]"); if (!a) return; e.preventDefault(); const o = opcoesAgora()[+a.dataset.op]; if (o) usarOpcao(o); });
  // as opções mudam com o que se faz no desenho (a polilinha só tem Fechar depois do 1.º vértice)
  cv.addEventListener("mouseup", () => setTimeout(atualizarPedido, 0));
  window.addEventListener("keyup", () => setTimeout(atualizarPedido, 0));

  /* ---------------------------------------------------------------- executar */
  let ultimoCmd = null;
  let despachar = false;     // uma tecla que a própria linha manda ao desenho (C fecha, A arcos…): não volta para a linha
  const tecla = (key) => { despachar = true; try { document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); } finally { despachar = false; } };
  const emCurso = () => !!window.CAD?.ultimoVertice?.();
  function ativar(c, nome) {
    const vis = (f) => ferrs.querySelector(`.ferr-grupo:not([hidden]) button[data-ferr="${f}"]`);
    if (c.aba && !vis(c.f)) window.Subabas?.mostrar?.(c.aba);                    // abre o separador da ferramenta
    const b = vis(c.f);
    if (S.ferr !== c.f) { if (b) b.click(); else window.ferramenta?.(c.f); }     // o botão faz o mesmo que um clique
    if (c.f !== "mover") ultimoCmd = c;
    escrever(`${nome} → ${NOME_FERR(c.f)}`);
  }
  function ajuda() {
    escrever(IDIOMA.t("Z ver tudo · ZJ zoom janela · ZA zoom anterior · VISTA vistas guardadas · ATALHOS os seus atalhos"));
    escrever(IDIOMA.t("S esticar · AR matriz · CHA chanfro · LEN alongar · AL alinhar · DIV dividir · MA copiar prop. · OVERKILL · QS seleção rápida"));
    escrever(IDIOMA.t("L polilinha · REC · C círculo · H hatch · B bloco · DT texto · O offset · TR trim · EX · F fillet · J juntar · M · CO · RO · MI · SC · BR"));
    escrever(IDIOMA.t("DE a partir de · M2P meio entre 2 pontos · DI medir · DLI cota · DCO contínua · DBA de base · DRA raio · DDI diâmetro · LE chamada · AA área · DAN ângulo · RUMO · ID coord · PA parcela · DES desmembrar · UNI unir · P navegar · Z ver tudo · U desfazer · pontos: E,N  @dE,dN  @d<az  d"));
  }
  function executar(texto) {
    const t = texto.trim(), T = semAcento(t);
    if (aPedir) {                                          // a resposta a uma opção com valor
      const p = aPedir;
      if (!t) { aPedir = null; escrever(IDIOMA.t("{nome} fica {p}", { nome: p.nome.toLowerCase(), p: p.atual() })); atualizarPedido(); return; }
      const v = num(t);
      if (v === null) { escrever(IDIOMA.t("Escreva um número (ou Enter para manter, Esc para desistir)."), true); return; }
      aPedir = null;
      try { p.gravar(v); } catch (e) { escrever(e.message, true); }
      atualizarPedido(); return;
    }
    if (t && t !== "?") {                                  // as opções do comando em curso vêm antes dos outros comandos
      const o = opcoesAgora().find((x) => x.l.includes(T) || semAcento(x.nome) === T);
      if (o) { usarOpcao(o); return; }
    }
    // a rodar, com o ponto base dado: um número é o ângulo (como no AutoCAD)
    if (S.ferr === "cad:rodar" && window.CAD?.rodarTemBase?.() && /^[-+]?\d+([.,]\d+)?$/.test(t)) {
      window.CAD.rodarComAngulo(num(t)); escrever(IDIOMA.t("rodar {g}°", { g: fmt(num(t)) })); atualizarPedido(); return;
    }
    if (!t) {                                              // Enter vazio: termina o que está em curso, senão repete
      if (emCurso()) { tecla("Enter"); return; }
      if (ultimoCmd) { ativar(ultimoCmd, "(repetir)"); return; }
      return;
    }
    if (t === "?" || T === "AJUDA" || T === "HELP") { ajuda(); mostrarSugestoes("", true); return; }
    if (atalhos[T] && semAcento(atalhos[T]) !== T) { escrever(`${T} = ${atalhos[T]}`); executar(atalhos[T]); return; }
    if (["ATALHOS", "ALIAS", "PGP"].includes(T)) { editarAtalhos(); return; }
    if (["DE", "FROM", "FRO"].includes(T)) { if (window.CAD?.comecarModificador?.("de")) escrever(IDIOMA.t("a partir de: ponto base, depois @deslocamento")); return; }
    if (["M2P", "MTP", "MEIO2P"].includes(T)) { if (window.CAD?.comecarModificador?.("m2p")) escrever(IDIOMA.t("meio entre 2 pontos")); return; }
    try {
      const pt = lerPonto(t);
      if (pt) { darPonto(pt); return; }
    } catch (e) { escrever(e.message, true); return; }
    if (["APAGAR", "ERASE", "DEL"].includes(T)) { window.SETA?.apagar(); return; }
    if (["U", "UNDO", "DESFAZER"].includes(T)) { document.getElementById("btn-desfazer")?.click(); escrever("desfazer"); return; }
    if (["Z", "ZE", "ZOOM", "VER", "VERTUDO"].includes(T)) { document.getElementById("btn-ajustar")?.click(); escrever(IDIOMA.t("ver tudo")); return; }
    if (window.VISTA && ["ZJ", "ZW", "ZJANELA", "ZWINDOW"].includes(T)) { window.VISTA.zoomJanela(); escrever(IDIOMA.t("zoom janela")); return; }
    if (window.VISTA && ["ZA", "ZP", "ZANTERIOR", "ZPREVIOUS"].includes(T)) { window.VISTA.zoomAnterior(); escrever(IDIOMA.t("zoom anterior")); return; }
    if (window.VISTA && ["VISTA", "VISTAS", "VIEW", "V"].includes(T)) {
      const nomes = window.VISTA.lista().map((v) => v.nome);
      window.PEDIR.um(IDIOMA.t("Vista: escolha uma para lá ir, ou escreva um nome novo para guardar a atual"), "", { sugestoes: nomes }).then((r) => {
      const n = (r || "").trim(); if (!n) return;
      if (nomes.some((x) => x.toLowerCase() === n.toLowerCase())) { window.VISTA.abrirVista(n); escrever(IDIOMA.t("vista {n}", { n })); } else { window.VISTA.guardarVista(n); escrever(IDIOMA.t("vista {n} guardada", { n })); }
      });
      return;
    }
    const c = PORNOME.get(T);
    if (!c) { escrever(IDIOMA.t("Comando desconhecido: {t} (? lista os comandos)", { t }), true); return; }
    ativar(c, T);
  }

  /* ---------------------------------------------------------------- sugestões enquanto se escreve */
  const sug = document.createElement("div"); sug.id = "cmd-sug"; sug.setAttribute("role", "listbox");
  caixa.style.position = caixa.style.position || ""; caixa.appendChild(sug);
  let lista = [], ativa = -1;
  function candidatos(txt) {
    const q = semAcento(txt), r = [], vistos = new Set();
    const juntar = (nome, desc, proprio, pelaFerr) => { if (vistos.has(nome)) return; vistos.add(nome);
      r.push({ nome, desc, proprio, ordem: nome === q ? 0 : pelaFerr ? 2 : 1 }); };   // exato, começa por, nome da ferramenta
    for (const [a, alvo] of Object.entries(atalhos)) if (!q || a.startsWith(q)) juntar(a, `→ ${alvo}`, true);
    for (const [n, d] of ESPECIAIS) if (!q || n.startsWith(q)) juntar(n, d);
    for (const [f, , nomes] of COMANDOS) for (const n of nomes.split(" ")) if (!q || n.startsWith(q)) juntar(n, NOME_FERR(f));
    if (q.length >= 2) for (const [f, , nomes] of COMANDOS) {   // também pelo nome da ferramenta (ex.: "esp" → Espelhar)
      const nf = semAcento(NOME_FERR(f)); if (nf.includes(q)) juntar(nomes.split(" ")[0], NOME_FERR(f), false, true);
    }
    return q ? r.sort((a, b) => (a.ordem - b.ordem) || (b.proprio - a.proprio) || a.nome.length - b.nome.length) : r;
  }
  function mostrarSugestoes(txt, tudo) {
    const t = String(txt).trim();
    if ((!t && !tudo) || /^[\d@.\-+]/.test(t) || t.includes(" ") || aPedir || (t && eOpcao(t))) { fecharSugestoes(); return; }
    lista = candidatos(t).slice(0, tudo ? 400 : 12); ativa = tudo ? -1 : (lista.length ? 0 : -1);
    if (!lista.length) { fecharSugestoes(); return; }
    sug.innerHTML = lista.map((c, i) => `<div data-i="${i}" class="${i === ativa ? "ativa" : ""}" role="option"><b>${c.nome}</b><span>${c.desc.replace(/[&<>]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[x]))}</span>${c.proprio ? "<i>" + IDIOMA.t("seu") + "</i>" : ""}</div>`).join("");
    sug.classList.add("aberta");
  }
  const eOpcao = (t) => { const T = semAcento(t); return opcoesAgora().some((o) => o.l.includes(T) || semAcento(o.nome) === T); };
  function fecharSugestoes() { sug.classList.remove("aberta"); lista = []; ativa = -1; }
  function marcar(i) { ativa = (i + lista.length) % lista.length; sug.querySelectorAll("div").forEach((d, k) => d.classList.toggle("ativa", k === ativa)); sug.querySelector(".ativa")?.scrollIntoView({ block: "nearest" }); }
  sug.addEventListener("mousedown", (e) => { const d = e.target.closest("[data-i]"); if (!d) return; e.preventDefault(); const c = lista[+d.dataset.i]; inp.value = ""; fecharSugestoes(); executar(c.nome); });
  inp.addEventListener("input", () => mostrarSugestoes(inp.value));
  inp.addEventListener("blur", () => setTimeout(fecharSugestoes, 120));

  /* ---------------------------------------------------------------- os atalhos do utilizador (ATALHOS) */
  function editarAtalhos() {
    let dlg = document.getElementById("cmd-atalhos");
    if (!dlg) { dlg = document.createElement("dialog"); dlg.id = "cmd-atalhos"; document.body.appendChild(dlg); }
    dlg.innerHTML = `<form method="dialog" style="display:grid;gap:8px;width:440px">
      <b>${IDIOMA.t("Os seus atalhos de comandos")}</b>
      <p class="nota" style="margin:0">${IDIOMA.t("Um por linha: <code>ATALHO COMANDO</code> (ex.: <code>PP PL</code>, <code>QQ ZJ</code>, <code>CC CIRCULO</code>). O comando pode ser qualquer um da lista (?) ou outro atalho. Ficam neste computador e valem em todos os projetos.")}</p>
      <textarea id="cmd-at-txt" spellcheck="false">${Object.entries(atalhos).map(([a, c]) => `${a} ${c}`).join("\n")}</textarea>
      <p class="nota" id="cmd-at-erro" style="margin:0;color:#ff8a8a"></p>
      <div class="grupo-botoes"><button value="ok" class="principal" id="cmd-at-ok">${IDIOMA.t("Guardar")}</button><button value="cancel">${IDIOMA.t("Cancelar")}</button></div></form>`;
    dlg.querySelector("#cmd-at-ok").onclick = (e) => {
      const novo = {}, erros = [];
      for (const ln of dlg.querySelector("#cmd-at-txt").value.split("\n")) {
        const p = ln.trim().split(/\s+/); if (!p[0]) continue;
        const a = semAcento(p[0]), c = semAcento(p.slice(1).join(" "));
        if (!c) { erros.push(IDIOMA.t("{a}: falta o comando", { a })); continue; }
        if (!(PORNOME.has(c) || ESPECIAIS.some(([n]) => n === c) || c in novo || c in atalhos)) { erros.push(IDIOMA.t("{a}: não conheço o comando {c}", { a, c })); continue; }
        novo[a] = c;
      }
      if (erros.length) { e.preventDefault(); dlg.querySelector("#cmd-at-erro").textContent = erros.join(" · "); return; }
      atalhos = novo; try { localStorage.setItem(CHAVE_ATALHOS, JSON.stringify(atalhos)); } catch (err) { /* nada */ }
      escrever(IDIOMA.t("{n} atalhos seus guardados.", { n: Object.keys(atalhos).length }));
    };
    dlg.showModal();
  }

  inp.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (sug.classList.contains("aberta")) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); marcar(ativa + (e.key === "ArrowDown" ? 1 : -1)); return; }
      if (e.key === "Tab" && lista.length) { e.preventDefault(); inp.value = lista[Math.max(0, ativa)].nome; mostrarSugestoes(inp.value); return; }
      if (e.key === "Escape") { e.preventDefault(); fecharSugestoes(); return; }
      if ((e.key === "Enter" || e.key === " ") && ativa >= 0 && lista[ativa] && semAcento(inp.value) !== lista[ativa].nome && !PORNOME.has(semAcento(inp.value))
          && !atalhos[semAcento(inp.value)] && !ESPECIAIS.some(([n]) => n === semAcento(inp.value))) {
        e.preventDefault(); const c = lista[ativa].nome; inp.value = ""; fecharSugestoes(); executar(c); return;   // o que se escreveu não é um comando: vai o sugerido
      }
      if (e.key === "Enter" || e.key === " ") fecharSugestoes();
    }
    if (e.key === "Enter" || (e.key === " " && !inp.value.trim().includes(" ") && !/^[\d@.\-+]/.test(inp.value.trim()) && inp.value.trim())) {
      e.preventDefault(); const v = inp.value; inp.value = ""; executar(v);
      if (!aPedir) inp.blur();          // as teclas voltam ao desenho (Delete, Esc, espaço…); a próxima letra volta aqui
      return;
    }
    if (e.key === " " && !inp.value.trim()) { e.preventDefault(); executar(""); if (!aPedir) inp.blur(); return; }
    if (e.key === "Backspace" && !inp.value && emCurso()) { e.preventDefault(); tecla("Backspace"); return; }
    if (e.key === "Escape") { e.preventDefault(); const pedia = aPedir; aPedir = null; inp.value = ""; inp.blur(); atualizarPedido(); if (!pedia) tecla("Escape"); }
  });
  // com a linha à vista, o que se escreve com o rato no desenho vai para ela (como no AutoCAD/ZWCAD): letras, números, @, ?
  // e - (no CAD e nas Cotas). Nada arranca sem Enter ou espaço. Com a linha escondida, ficam os atalhos de uma tecla.
  window.addEventListener("keydown", (e) => {
    if (despachar || document.querySelector("dialog[open]")) return;   // com uma pergunta aberta, as teclas são dela
    if (window.CAD?.entradaDinamica?.(e)) return;   // com a entrada dinâmica (F12) os números vão para junto do cursor
    if (!vista.classList.contains("com-cmd") || ferrs.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    if (["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName) || e.target.isContentEditable) return;
    if (/^[\d@?]$/.test(e.key) || /^\p{L}$/u.test(e.key) || (e.key === "-" && String(S.ferr).match(/^(cad|cota)/))) {
      e.preventDefault(); e.stopImmediatePropagation(); inp.focus(); inp.value += e.key;
    }
  }, true);

  /* ---------------------------------------------------------------- mostrar / esconder (botão na fita, secção Vista) */
  const btn = document.createElement("button");
  btn.type = "button"; btn.id = "cmd-alternar";
  btn.innerHTML = `<svg class="fita-ic" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M2 4h16v12H2zM5 8l3 2-3 2M10 13h5"/></svg><span class="fita-nome" data-curto="Comando">${IDIOMA.t("Linha de comando")}</span>`;
  // os botões mostram o que funciona agora: com a linha à vista, o comando a escrever nela (TR); sem ela, a letra (T)
  function letrasNosBotoes(lig) {
    ferrs.querySelectorAll("button kbd").forEach((k) => {
      const b = k.closest("button"), c = COMANDOS.find((x) => x[0] === b.dataset.ferr);
      k.dataset.letra = k.dataset.letra || k.textContent;
      const nomes = c ? c[2].split(" ") : [];
      k.textContent = !lig ? k.dataset.letra : nomes.includes(k.dataset.letra) ? k.dataset.letra : nomes[0] || "";
      k.hidden = !k.textContent;
    });
  }
  function aplicar(lig) {
    vista.classList.toggle("com-cmd", lig);
    btn.setAttribute("aria-pressed", String(lig));
    letrasNosBotoes(lig);
    btn.title = lig ? IDIOMA.t("Esconder a linha de comando (por baixo do desenho)") : IDIOMA.t("Mostrar a linha de comando por baixo do desenho, como no CAD");
    try { localStorage.setItem(CHAVE, lig ? "1" : "0"); } catch (e) { /* nada */ }
    window.dispatchEvent(new Event("resize"));
  }
  btn.addEventListener("click", () => aplicar(!vista.classList.contains("com-cmd")));
  (ferrs.querySelector(".fita-vista .fita-bts") || ferrs).appendChild(btn);
  let lig = true; try { lig = localStorage.getItem(CHAVE) !== "0"; } catch (e) { /* nada */ }
  aplicar(lig);
  atualizarPedido();
  escrever(IDIOMA.t("Linha de comando: escreva L, M, CO, O, TR, DI, PARCELA… ou ? para a lista. Pontos: E,N · @dE,dN · @dist<azimute."));
  window.COMANDOS = { executar, aplicar, sugestoes: (t) => candidatos(t), atalhos: () => ({ ...atalhos }),
    definirAtalhos: (m) => { atalhos = Object.fromEntries(Object.entries(m || {}).map(([a, c]) => [semAcento(a), semAcento(c)])); try { localStorage.setItem(CHAVE_ATALHOS, JSON.stringify(atalhos)); } catch (e) { /* nada */ } } };
})();
