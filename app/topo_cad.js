// topo_cad.js — Desenho CAD sobre os pontos (separador "CAD" da Superfície)
//   Ferramentas (com o CAD ativo): Polilinha (L), Offset (O), Trim (T), Fillet (F), Juntar (J), Mover (M), Copiar (K), Hatch (H).
//   Snaps: ponto (do projeto e da superfície), extremidade/vértice, meio, interseção, perpendicular e mais próximo; a cota vem
//   do ponto ou é interpolada ao longo da linha. Camadas com cor, tipo de linha, mostrar/esconder, quebra (Q).
//   Selecionar (clique numa linha): mudar a camada, fechar/abrir, limite, apagar (Delete), arrastar os vértices.
//   Linhas de quebra e limite aplicam-se à superfície em edição. Guarda-se com a obra e sai no DXF da planta.
(function () {
  "use strict";
  const AN = window.ANALISE, CG = window.CAD_GEO;
  const CAMADAS_PADRAO = [
    { nome: "MUROS", cor: "#ff5252", tipo: "continua", visivel: true },
    { nome: "VEDACOES", cor: "#81c784", tipo: "tracejada", visivel: true },
    { nome: "PASSEIOS", cor: "#7fb8ff", tipo: "continua", visivel: true },
    { nome: "LANCIS", cor: "#ffd54f", tipo: "continua", visivel: true },
  ];
  const FERR = {
    selecionar: { tecla: "", nome: IDIOMA.t("Selecionar"), ajuda: IDIOMA.t("Clique num objeto (Shift + clique junta). Num sítio vazio: clique-clique = janela (para a direita só os de dentro, para a esquerda também os cruzados); carregar e arrastar = laço (idem, conforme comece para a direita ou para a esquerda). Arraste os vértices ou os “+” da linha selecionada; Delete apaga; Ctrl + clique apaga um troço. O botão do meio ou o direito movem a vista.") },
    linha: { tecla: "l", nome: IDIOMA.t("Polilinha"), ajuda: IDIOMA.t("Clique os vértices (com snap, também aos da própria linha); A liga/desliga os arcos (ponto intermédio e ponto final); clicar no primeiro vértice fecha; duplo clique ou Enter termina; C fecha; Backspace desfaz o último; Esc cancela.") },
    offset: { tecla: "o", nome: IDIOMA.t("Offset"), ajuda: IDIOMA.t("Clique numa linha e depois no lado para onde vai a paralela (à distância indicada).") },
    trim: { tecla: "t", nome: IDIOMA.t("Trim"), ajuda: IDIOMA.t("Clique no troço a cortar: é cortado até às interseções mais próximas com as outras linhas.") },
    estender: { tecla: "x", nome: IDIOMA.t("Extend"), ajuda: IDIOMA.t("Clique perto da ponta de uma linha aberta: estende-se até à primeira linha que encontra à frente (na mesma direção).") },
    circulo: { tecla: "", nome: IDIOMA.t("Círculo"), ajuda: IDIOMA.t("Clique o centro (com snap) e depois um ponto do círculo. No DXF sai como círculo verdadeiro.") },
    fillet: { tecla: "f", nome: IDIOMA.t("Fillet"), ajuda: IDIOMA.t("Clique perto da ponta de uma linha e depois de outra (ou em dois troços seguidos da mesma polilinha). R = 0 faz o canto.") },
    juntar: { tecla: "j", nome: IDIOMA.t("Juntar"), ajuda: IDIOMA.t("Clique em duas linhas que se tocam numa ponta: ficam uma só polilinha.") },
    mover: { tecla: "m", nome: IDIOMA.t("Mover"), ajuda: IDIOMA.t("Clique na linha, depois no ponto base e no ponto de destino (com snap).") },
    copiar: { tecla: "k", nome: IDIOMA.t("Copiar"), ajuda: IDIOMA.t("Clique na linha, depois no ponto base e no destino; continua a copiar até Esc.") },
    hatch: { tecla: "h", nome: IDIOMA.t("Hatch"), ajuda: IDIOMA.t("Clique dentro (ou na) linha fechada para a preencher; clique outra vez para tirar.") },
    bloco: { tecla: "b", nome: IDIOMA.t("Bloco"), ajuda: IDIOMA.t("Escolha o bloco, a rotação e a escala no painel e clique onde o inserir (com snap).") },
    texto: { tecla: "e", nome: IDIOMA.t("Texto"), ajuda: IDIOMA.t("Clique onde pôr o texto (com snap) e escreva-o. Altura (mm no papel), rotação e alinhamento no painel; para o editar, selecione-o com o Selecionar.") },
    espelhar: { tecla: "", nome: IDIOMA.t("Espelhar"), ajuda: IDIOMA.t("Clique no objeto (ou use a seleção) e depois em dois pontos do eixo de simetria (com snap). O original fica, a não ser que marque Apagar o original no painel.") },
    escala: { tecla: "", nome: IDIOMA.t("Escala"), ajuda: IDIOMA.t("Escreva o fator no painel; clique no objeto (ou use a seleção) e depois no ponto base (com snap).") },
    quebrar: { tecla: "", nome: IDIOMA.t("Quebrar"), ajuda: IDIOMA.t("Clique em dois pontos da mesma linha: o troço entre eles sai. O mesmo ponto duas vezes parte a linha em duas (numa fechada, abre-a aí).") },
    retangulo: { tecla: "", nome: IDIOMA.t("Retângulo"), ajuda: IDIOMA.t("Clique num canto e no canto oposto (com snap).") },
    rodar: { tecla: "r", nome: IDIOMA.t("Rodar"), ajuda: IDIOMA.t("Clique no objeto (ou use a seleção), depois no ponto base; o ângulo dá-se com o rato (clique) ou escrito no painel (Aplicar ou Enter).") },
    base: { tecla: "", nome: IDIOMA.t("Ponto base"), ajuda: IDIOMA.t("Clique no ponto base do bloco novo (com snap)."), oculto: true },
  };
  const EXT = {};   // ferramentas registadas por outros módulos (topo_cad_edicao.js): clique, mover, desenhar, painel...
  let cad = { camadas: structuredClone(CAMADAS_PADRAO), atual: "MUROS", linhas: [], blocos: {}, insercoes: [], textos: [] };
  let desenhando = null, sel = null, cursor = null, arrastar = null, passo = null;   // passo: estado das ferramentas de vários cliques
  let selecao = new Set(), selIns = null, selTxt = null, rato = null, ultimoComando = null;
  let importacao = null;   // DXF lido, à espera de escolher as camadas e as opções
  let novaCamada = false;  // a escolher uma camada nova (da Biblioteca ou com nome próprio)
  const camadasBib = () => ((typeof REGRAS !== "undefined" && REGRAS?.camadas) || []);
  const daBib = (nome) => camadasBib().find((c) => c.nome.toUpperCase() === String(nome).toUpperCase());   // o último comando, para o espaço o repetir   // seleção múltipla (Shift), inserção de bloco selecionada, posição do rato
  const SNAP_PADRAO = { ponto: true, vertice: true, meio: true, intersecao: true, perpendicular: true, proximo: false,
                        centro: true, quadrante: true, tangente: false, prolongamento: true, paralelo: false };
  let opc = { snap: { ...SNAP_PADRAO },
              offset: 1, raio: 0, hatch: { padrao: "diagonal", cor: "" }, bloco: { nome: "", rot: 0, escala: 1 },
              texto: { altura: null, rot: 0, alinhar: "esquerda" }, rotacao: 90, escalaF: 2, espelharApagar: false, ortho: false, dist: "", az: "",
              // barra de estado (como nos CAD): snaps (F3), polar (F10) e o incremento, rastreio (F11), entrada dinâmica (F12)
              snapLig: true, polar: false, polarInc: 15, rastreio: false, din: true,
              esp: false, quad: true };   // QUAD: menu rápido junto ao cursor (topo_quad.js); ESP: mostrar as espessuras de linha das camadas (como o LWDISPLAY)
  const ESPESSURAS = [0.09, 0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4, 2];   // mm (as normalizadas do DXF)
  const tracoLinha = () => { const k = +cad.ltscale > 0 ? +cad.ltscale : 1; return [9 * k, 6 * k]; };   // tracejado à escala do tipo de linha
  const larguraLinha = (c, base) => (opc.esp ? Math.max(1, (+c?.espessura || 0.25) * 3.78) : base);   // mm → px (96 ppp)
  try { Object.assign(opc, JSON.parse(localStorage.getItem("cad_opcoes") || "{}")); } catch (e) {}
  opc.snap = { ...SNAP_PADRAO, ...opc.snap };   // os snaps novos entram ligados (ou não) como no padrão
  const guardarOpc = () => { try { localStorage.setItem("cad_opcoes", JSON.stringify(opc)); } catch (e) {} };
  const RAIO_SNAP = 12;

  const emCad = () => String(S.ferr).startsWith("cad");
  const ferr = () => (String(S.ferr).split(":")[1] || "linha");
  const camada = (nome) => cad.camadas.find((c) => c.nome === nome);
  const visivel = (l) => camada(l.camada)?.visivel !== false;
  const comp = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
  const novoId = () => "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  // outros módulos (parcelas) querem saber quando as linhas mudam
  const ouvintes = [];
  const avisar = () => { for (const f of ouvintes) try { f(); } catch (e) { console.error(e); } };
  const gravar = () => { avisar(); agendarGravacao(); painel(); };
  const linhaPorId = (id) => cad.linhas.find((l) => l.id === id);
  const insPorId = (id) => cad.insercoes.find((i) => i.id === id);
  const txtPorId = (id) => cad.textos.find((t) => t.id === id);
  const cfgDesenho = () => (typeof REGRAS !== "undefined" && REGRAS?.config) || { escala: 500, altura_texto_mm: 2 };
  const alturaMm = (t) => +(t.altura_mm ?? cfgDesenho().altura_texto_mm ?? 2);
  const alturaM = (t) => alturaMm(t) * (+cfgDesenho().escala || 500) / 1000;   // altura real no terreno
  // medidas de um texto no ecrã (para desenhar e para o selecionar)
  function medidaTexto(t) {
    const px = Math.max(1, alturaM(t) * S.cam.esc), linhas = String(t.texto || "").split(/\r?\n/);
    ctx.save(); ctx.font = `${px * 1.38}px Segoe UI, Arial`; const w = Math.max(...linhas.map((l) => ctx.measureText(l).width), px); ctx.restore();
    return { px, linhas, w, h: px * 1.45 * linhas.length };
  }
  function desenharTexto(t, cor, realce) {
    const [X, Y] = paraEcra(t.pos[0], t.pos[1]), m = medidaTexto(t); if (m.px < 1.5 && !realce) return;
    const a = ((+t.rot || 0) * Math.PI) / 180, centro = t.alinhar === "centro";
    ctx.save(); ctx.translate(X, Y); ctx.rotate(-a);
    ctx.font = `${m.px * 1.38}px Segoe UI, Arial`; ctx.fillStyle = cor; ctx.textAlign = centro ? "center" : "left"; ctx.textBaseline = centro ? "middle" : "alphabetic";
    const y0 = centro ? -((m.linhas.length - 1) * m.px * 1.45) / 2 : 0;
    m.linhas.forEach((l, i) => ctx.fillText(l, 0, y0 + i * m.px * 1.45));
    if (realce) { ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
      ctx.strokeRect(centro ? -m.w / 2 - 3 : -3, centro ? -m.h / 2 - 3 : -m.px * 1.1 - 3, m.w + 6, centro ? m.h + 6 : m.px * 1.1 + (m.linhas.length - 1) * m.px * 1.45 + m.px * 0.4 + 6); }
    ctx.restore();
  }
  function textoEm(sx, sy) {
    for (const t of [...cad.textos].reverse()) {
      if (camada(t.camada)?.visivel === false) continue;
      const [X, Y] = paraEcra(t.pos[0], t.pos[1]), m = medidaTexto(t), a = ((+t.rot || 0) * Math.PI) / 180;
      const dx = sx - X, dy = sy - Y, u = dx * Math.cos(a) - dy * Math.sin(a), v = dx * Math.sin(a) + dy * Math.cos(a);
      const dentro = t.alinhar === "centro" ? Math.abs(u) <= m.w / 2 + 4 && Math.abs(v) <= m.h / 2 + 4
                                            : u >= -4 && u <= m.w + 4 && v >= -m.px * 1.2 - 4 && v <= (m.linhas.length - 1) * m.px * 1.45 + m.px * 0.4 + 4;
      if (dentro) return t;
    }
    return null;
  }
  // rodar um ponto [x, y, z] em torno da base b, ângulo em graus (sentido anti-horário)
  const rodarPt = (q, b, g) => { const a = (g * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), dx = q[0] - b[0], dy = q[1] - b[1]; return [b[0] + dx * c - dy * s, b[1] + dx * s + dy * c, q[2] ?? 0]; };
  function rodarObjetos(ids, b, g) {
    for (const id of ids) {
      const l = linhaPorId(id), ins = insPorId(id), t = txtPorId(id);
      if (l) l.pts = l.pts.map((q) => rodarPt(q, b, g));
      const r = (v) => +(((((+v || 0) + g) % 360) + 360) % 360).toFixed(4);   // ângulos arrumados (0 a 360, 4 casas)
      if (ins) { ins.pos = rodarPt(ins.pos, b, g); ins.rot = r(ins.rot); }
      if (t) { t.pos = rodarPt(t.pos, b, g); t.rot = r(t.rot); }
    }
  }
  // espelho de um ponto no eixo a-b
  const espelharPt = (q, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1, vx = q[0] - a[0], vy = q[1] - a[1], k = (vx * dx + vy * dy) / L2;
    return [a[0] + 2 * k * dx - vx, a[1] + 2 * k * dy - vy, q[2] ?? 0]; };
  function espelharObjetos(ids, a, b, apagar) {
    const th = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI, novos = [];
    for (const id of ids) {
      const l = linhaPorId(id), ins = insPorId(id), t = txtPorId(id);
      if (l) { const pts = l.pts.map((q) => espelharPt(q, a, b)); if (apagar) l.pts = pts; else { const c = { ...structuredClone(l), id: novoId(), pts }; cad.linhas.push(c); novos.push(c.id); } }
      if (ins) { const pos = espelharPt(ins.pos, a, b), rot = +((((2 * th - (+ins.rot || 0)) % 360) + 360) % 360).toFixed(4);
        if (apagar) { ins.pos = pos; ins.rot = rot; } else { const c = { ...structuredClone(ins), id: novoId(), pos, rot }; cad.insercoes.push(c); novos.push(c.id); } }
      if (t) { const pos = espelharPt(t.pos, a, b);   // o texto muda de sítio mas fica legível (como MIRRTEXT = 0)
        if (apagar) t.pos = pos; else { const c = { ...structuredClone(t), id: novoId(), pos }; cad.textos.push(c); novos.push(c.id); } }
    }
    return novos;
  }
  function escalarObjetos(ids, b, k) {
    const e = (q) => [b[0] + (q[0] - b[0]) * k, b[1] + (q[1] - b[1]) * k, q[2] ?? 0];
    for (const id of ids) {
      const l = linhaPorId(id), ins = insPorId(id), t = txtPorId(id);
      if (l) l.pts = l.pts.map(e);
      if (ins) { ins.pos = e(ins.pos); ins.escala = +((+ins.escala || 1) * k).toFixed(6); }
      if (t) { t.pos = e(t.pos); if (t.altura_mm) t.altura_mm = +(t.altura_mm * k).toFixed(3); }
    }
  }
  function fazerQuebra(l, s1, s2) {
    const L = CG.comprimento(l), a = Math.max(0, Math.min(s1, s2)), b = Math.min(L, Math.max(s1, s2)), mesmo = b - a < 0.01;
    let pecas;
    if (!l.fechada) pecas = mesmo ? [CG.troco(l, 0, a), CG.troco(l, a, L)] : [CG.troco(l, 0, a), CG.troco(l, b, L)];
    else pecas = mesmo ? [[...CG.troco(l, a, L), ...CG.troco(l, 0, a).slice(1)]] : [[...CG.troco(l, b, L), ...CG.troco(l, 0, a).slice(1)]];
    pecas = pecas.filter((q) => q.length >= 2 && CG.comprimento({ pts: q, fechada: false }) > 1e-6);
    const i = cad.linhas.indexOf(l);
    cad.linhas.splice(i, 1, ...pecas.map((q, k) => ({ ...l, id: k ? novoId() : l.id, pts: q, fechada: false, hatch: null, limite: false, circulo: false })));
    sel = null; gravar(); desenhar();
    mensagem(mesmo ? (l.fechada ? IDIOMA.t("Linha aberta nesse ponto.") : IDIOMA.t("Linha partida em duas.")) : IDIOMA.t("Troço de {n} m tirado.", { n: (b - a).toLocaleString(IDIOMA.locale, { maximumFractionDigits: 3 }) }));
  }
  // ortho: o ponto fica na horizontal ou na vertical do vértice anterior (a projeção mais próxima)
  const orthoPt = (q, ult) => (Math.abs(q[0] - ult[0]) >= Math.abs(q[1] - ult[1]) ? [q[0], ult[1], q[2] ?? 0] : [ult[0], q[1], q[2] ?? 0]);
  // as linhas de uma inserção de bloco, em coordenadas do desenho (rodadas, à escala e postas no ponto de inserção)
  function transformar(ins) {
    const b = cad.blocos[ins.bloco]; if (!b) return [];
    const a = ((+ins.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), k = +ins.escala || 1, [px, py, pz] = ins.pos;
    return b.linhas.map((l) => ({ ...l, insercao: ins.id, pts: l.pts.map((q) => [px + k * (q[0] * c - q[1] * s), py + k * (q[0] * s + q[1] * c), pz + (q[2] ?? 0)]) }));
  }
  /* ---- blocos da biblioteca (página Biblioteca, partilhados por todos os projetos) */
  const blocosBib = () => (typeof REGRAS !== "undefined" && REGRAS?.blocos) || {};
  // biblioteca -> CAD: polilinhas, linhas e círculos passam a linhas do CAD (os desenhados em mm de papel vão para metros pela escala)
  function daBiblioteca(b) {
    const k = b.unidades === "papel_mm" ? ((typeof REGRAS !== "undefined" && REGRAS?.config?.escala) || 500) / 1000 : 1, linhas = [];
    const P = (q) => [q[0] * k, q[1] * k, 0];
    for (const el of b.elementos || []) {
      const camada = el.camada || cad.atual;
      if (el.tipo === "polilinha") linhas.push({ camada, pts: el.pontos.map(P), fechada: !!el.fechada, hatch: el.hatch || null });
      else if (el.tipo === "preenchimento" && !el.hatch) linhas.push({ camada, pts: el.pontos.map(P), fechada: true, hatch: { padrao: "solido", cor: "" } });
      else if (el.tipo === "linha") linhas.push({ camada, pts: [P(el.de), P(el.ate)], fechada: false });
      else if (el.tipo === "circulo") linhas.push({ camada, fechada: true, pts: Array.from({ length: 32 }, (_, i) => P([el.centro[0] + el.raio * Math.cos((i * Math.PI) / 16), el.centro[1] + el.raio * Math.sin((i * Math.PI) / 16)])) });
    }
    return { linhas: linhas.filter((l) => l.pts.length >= 2), origem: "biblioteca" };
  }
  // CAD -> biblioteca: cada linha é uma polilinha (e um preenchimento se tiver hatch), em metros reais; a camada e o hatch vão junto
  function paraBiblioteca(b, nome) {
    const elementos = [];
    for (const l of b.linhas) {
      const pontos = l.pts.map((q) => [+q[0].toFixed(4), +q[1].toFixed(4)]);
      if (l.hatch && l.fechada) elementos.push({ tipo: "preenchimento", pontos, camada: l.camada, hatch: l.hatch });
      elementos.push({ tipo: "polilinha", pontos, fechada: !!l.fechada, camada: l.camada, ...(l.hatch ? { hatch: l.hatch } : {}) });
    }
    return { unidades: "reais_m", origem: "cad", descricao: IDIOMA.t("Criado no CAD ({nome})", { nome }), elementos };
  }
  // garante que o bloco existe no projeto (se for da biblioteca, copia-o) e que as camadas dele existem
  function blocoNoProjeto(nome) {
    if (!cad.blocos[nome] && blocosBib()[nome]) cad.blocos[nome] = daBiblioteca(blocosBib()[nome]);
    const b = cad.blocos[nome]; if (!b) return null;
    for (const l of b.linhas) if (l.camada && !camada(l.camada)) cad.camadas.push({ nome: l.camada, cor: "#e6e8ea", tipo: "continua", visivel: true });
    return b;
  }
  async function guardarNaBiblioteca(nome) {
    const b = cad.blocos[nome]; if (!b) return;
    try {
      const lib = await pedir("/api/topo/biblioteca"); delete lib._origem;
      lib.blocos = lib.blocos || {};
      if (lib.blocos[nome] && !confirm(IDIOMA.t("A biblioteca já tem um bloco {nome}. Substituí-lo por este?", { nome }))) return;
      lib.blocos[nome] = paraBiblioteca(b, nome);
      await pedir("/api/topo/biblioteca", { biblioteca: lib });
      if (typeof REGRAS !== "undefined" && REGRAS) { REGRAS.blocos = REGRAS.blocos || {}; REGRAS.blocos[nome] = lib.blocos[nome]; }
      b.naBiblioteca = true; gravar();
      mensagem(IDIOMA.t("Bloco {nome} guardado na biblioteca: fica disponível em todos os projetos (CAD) e nos estilos de ponto (página Biblioteca).", { nome }));
    } catch (e) { mensagem(IDIOMA.t("Não foi possível guardar na biblioteca: ") + e.message, true); }
  }
  function insercaoEm(sx, sy) {
    const [x, y] = paraMundo(sx, sy); let melhor = null, dm = 8 / S.cam.esc;
    for (const ins of cad.insercoes) for (const l of transformar(ins)) { if (!visivel(l)) continue; const m = CG.maisProximo(l, x, y); if (m && m.d < dm) { dm = m.d; melhor = ins; } }
    return melhor;
  }

  /* ---------------------------------------------------------------- snap e cota */
  function zSuperficie(x, y) { try { const ix = AN.indiceAtual(); if (!ix) return NaN; const z = AN.avaliar(ix, x, y); return z === z ? z : NaN; } catch (e) { return NaN; } }
  function zPontoProximo(x, y) {
    let melhor = NaN, dm = Infinity;
    for (const p of window.PONTOS?.lista?.() || []) { const d = (p.e - S.ox - x) ** 2 + (p.n - S.oy - y) ** 2; if (d < dm) { dm = d; melhor = p.z; } }
    return melhor;
  }
  const PRIORIDADE = { intersecao: 6, vertice: 5, ponto: 5, centro: 5, quadrante: 5, meio: 4, tangente: 4, perpendicular: 3,
                       prolongamento: 2, paralelo: 2, proximo: 1 };
  // o ponto de onde se mede (polar, ortho, rastreio, entrada dinâmica, perpendicular, tangente): o último vértice da
  // polilinha, o ponto base de mover/copiar/rodar, o 1.º canto do retângulo, o centro do círculo, o 1.º ponto do eixo...
  function refPonto() {
    if (modif?.base) return modif.base;
    const x = EXT[ferr()]; if (x?.ref && emCad()) return x.ref() || null;
    if (desenhando?.pts.length) return desenhando.pts[desenhando.pts.length - 1];
    return passo?.base || passo?.ret || passo?.centro || (passo?.espelhar && passo.a) || null;
  }
  let modif = null;        // "a partir de" (DE) ou "meio entre 2 pontos" (M2P), escritos na linha de comando
  let rastreados = [];     // pontos adquiridos (o cursor parou neles) para o rastreio e o prolongamento: { x, y, z, l, i }
  let paralelas = [];      // troços adquiridos para o snap paralelo: { a, b }
  let aquisicao = null;    // o que está debaixo do cursor à espera de ser adquirido (meio segundo parado)
  // snaps novos: centro e quadrantes dos círculos, tangente (a partir do ponto de referência), prolongamento de uma
  // linha a partir de uma ponta adquirida (cursor parado nela) e paralelo a um troço adquirido
  function snapsNovos(vis, mx, my, ult, add, cand) {
    const tol = RAIO_SNAP / S.cam.esc;
    if (opc.snap.centro || opc.snap.quadrante || opc.snap.tangente) for (const l of vis) {
      if (!l.circulo) continue; const k = CG.circuloDe(l); if (!k) continue;
      const [cx, cy, cz] = k.c;
      if (opc.snap.centro) {
        add(cx, cy, cz, "centro", "centro");
        if (Math.abs(Math.hypot(mx - cx, my - cy) - k.r) < tol) cand.push({ x: cx, y: cy, z: cz, tipo: "centro", ref: "centro", d: RAIO_SNAP - 0.5 });   // com o cursor na volta, como nos CAD
      }
      if (opc.snap.quadrante) for (const [a, b] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) add(cx + a * k.r, cy + b * k.r, cz, "quadrante", "quadrante");
      if (opc.snap.tangente && ult) for (const t of CG.tangentes(ult, k.c, k.r)) add(t[0], t[1], cz, "tangente", "tangente");
    }
    if (opc.snap.prolongamento) for (const R of rastreados) {
      const l = R.l; if (!l || l.fechada || !cad.linhas.includes(l) || l.pts.length < 2 || !(R.i === 0 || R.i === l.pts.length - 1)) continue;
      const P = l.pts[R.i], q = l.pts[R.i === 0 ? 1 : l.pts.length - 2], L = Math.hypot(P[0] - q[0], P[1] - q[1]); if (!(L > 1e-9)) continue;
      const pr = CG.projetarReta(P, [(P[0] - q[0]) / L, (P[1] - q[1]) / L], [mx, my]);
      if (pr.t > tol && pr.d < tol) add(pr.p[0], pr.p[1], undefined, "prolongamento", IDIOMA.t("prolongamento {d} m", { d: fmtM(pr.t) }), { de: P, ate: pr.p });
    }
    if (opc.snap.paralelo && ult) for (const g of paralelas) {
      const L = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]); if (!(L > 1e-9)) continue;
      const pr = CG.projetarReta(ult, [(g.b[0] - g.a[0]) / L, (g.b[1] - g.a[1]) / L], [mx, my]);
      if (Math.abs(pr.t) > tol && pr.d < tol) add(pr.p[0], pr.p[1], undefined, "paralelo", "paralelo", { de: ult, ate: pr.p, seg: [g.a, g.b] });
    }
  }
  const fmtM = (v) => (+v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const azDe = (g) => (((90 - g) % 360) + 360) % 360;   // ângulo matemático (do Este, sentido direto) → azimute (do Norte, horário)
  // polar (F10), ortho (F8) e rastreio (F11): sem snap, o cursor "agarra-se" às direções a partir do ponto de referência
  // (múltiplos do incremento) e às horizontais/verticais (ou polares) dos pontos adquiridos; onde duas se cruzam, ao cruzamento
  const TOL_GUIA = 10;   // px
  function restringir(c) {
    if (c.snap || !emCad() || ferr() === "selecionar") return c;
    const o = refPonto(), m = [c.x, c.y];
    if (o && opc.ortho) { const q = orthoPt(m, o); return comZ(c, q, []); }
    const tol = TOL_GUIA / S.cam.esc, inc = +opc.polarInc > 0 ? +opc.polarInc : 15, linhas = [];
    if (o && opc.polar) linhas.push({ o, g: CG.anguloPolar(o, m, inc), tipo: "polar" });
    if (opc.rastreio) for (const R of rastreados) { const P = [R.x, R.y]; linhas.push({ o: P, g: CG.anguloPolar(P, m, opc.polar ? inc : 90), tipo: "rastreio" }); }
    const dir = (g) => [Math.cos((g * Math.PI) / 180), Math.sin((g * Math.PI) / 180)];
    const perto = linhas.map((L) => ({ ...L, u: dir(L.g), pr: CG.projetarReta(L.o, dir(L.g), m) })).filter((L) => L.pr.t > 1e-9 && L.pr.d < tol);
    if (!perto.length) return c;
    perto.sort((a, b) => a.pr.d - b.pr.d);
    const A = perto[0];
    for (const B of perto.slice(1)) {   // duas guias: o cruzamento
      const it = CG.intersecaoRetas(A.o, [A.o[0] + A.u[0], A.o[1] + A.u[1]], B.o, [B.o[0] + B.u[0], B.o[1] + B.u[1]]);
      if (it && Math.hypot(it.p[0] - m[0], it.p[1] - m[1]) < tol * 1.5) return comZ(c, it.p, [A, B]);
    }
    return comZ(c, A.pr.p, [A]);
  }
  function comZ(c, q, usadas) {
    let z = zSuperficie(q[0], q[1]); if (!(z === z)) z = c.z;
    return { ...c, x: q[0], y: q[1], z, guias: usadas.map((L) => ({ o: L.o, g: L.g, tipo: L.tipo })) };
  }
  // adquirir: o cursor parado (meio segundo) num snap guarda o ponto para o rastreio/prolongamento; num troço (com o
  // snap paralelo e um ponto de referência), guarda o troço. Outra vez no mesmo, larga-o (como nos CAD).
  function adquirir(sx, sy) {
    const ref = refPonto(), querPar = opc.snap.paralelo && opc.snapLig && ref;
    if (!(opc.rastreio || (opc.snap.prolongamento && opc.snapLig) || querPar) || ferr() === "selecionar") { aquisicao = null; return; }
    let alvo = null;
    if (cursor?.snap && !["proximo", "prolongamento", "paralelo", "perpendicular", "tangente"].includes(cursor.tipo))
      alvo = { k: `p${cursor.x.toFixed(5)},${cursor.y.toFixed(5)}`, p: { x: cursor.x, y: cursor.y, z: cursor.z, l: cursor.fonte?.l, i: cursor.fonte?.i } };
    else if (querPar && !cursor?.snap) {
      const h = linhaEm(sx, sy);
      if (h) { const [i, j] = CG.segs(h.l)[h.m.seg] || []; if (j !== undefined) alvo = { k: `s${h.l.id}:${i}`, seg: { a: h.l.pts[i], b: h.l.pts[j] } }; }
    }
    if (!alvo) { aquisicao = null; return; }
    if (aquisicao?.k === alvo.k) return;
    const a = aquisicao = alvo;
    setTimeout(() => {
      if (aquisicao !== a || !emCad()) return;
      if (a.seg) { const i = paralelas.findIndex((g) => g.a === a.seg.a && g.b === a.seg.b); if (i >= 0) paralelas.splice(i, 1); else { paralelas.push(a.seg); if (paralelas.length > 2) paralelas.shift(); } }
      else { const i = rastreados.findIndex((q) => Math.hypot(q.x - a.p.x, q.y - a.p.y) < 1e-9); if (i >= 0) rastreados.splice(i, 1); else { rastreados.push(a.p); if (rastreados.length > 5) rastreados.shift(); } }
      desenharLeve();
    }, 500);
  }
  const largarAdquiridos = () => { rastreados = []; paralelas = []; aquisicao = null; };
  function snapEm(sx, sy) {
    if (!opc.snapLig) return null;   // F3: todos os snaps suspensos (sem perder quais estão escolhidos)
    const [mx, my] = paraMundo(sx, sy), r = RAIO_SNAP / S.cam.esc, cand = [];
    const add = (x, y, z, tipo, ref, guia, fonte) => { const [px, py] = paraEcra(x, y), d = Math.hypot(px - sx, py - sy); if (d < RAIO_SNAP) cand.push({ x, y, z, tipo, ref, d, guia, fonte }); };
    const vis = cad.linhas.filter((l) => visivel(l)).concat(window.REFERENCIAS?.linhasSnap?.(mx, my, r) || []);   // + as linhas dos DXF de referência
    if (desenhando?.pts.length) vis.push({ id: "_desenho", pts: desenhando.pts, fechada: false });   // a linha em curso também dá snap
    const perto = (a, b) => Math.min(a[0], b[0]) - r <= mx && mx <= Math.max(a[0], b[0]) + r && Math.min(a[1], b[1]) - r <= my && my <= Math.max(a[1], b[1]) + r;
    const segsPerto = [];
    for (const l of vis) for (const [i, j] of CG.segs(l)) { const a = l.pts[i], b = l.pts[j]; if (perto(a, b)) segsPerto.push([a, b, l, i, j]); }
    // os círculos (72 vértices) não dão vértice nem meio: dão centro e quadrantes
    if (opc.snap.vertice) for (const l of vis) if (!l.circulo) l.pts.forEach((p, i) => { if (!(arrastar && l.id === sel && i === arrastar.i)) add(p[0], p[1], p[2], "vertice", IDIOMA.t("vértice"), null, { l, i }); });
    if (opc.snap.vertice) for (const t of cad.textos) if (camada(t.camada)?.visivel !== false) add(t.pos[0], t.pos[1], t.pos[2], "vertice", IDIOMA.t("inserção do texto"));
    if (opc.snap.vertice) for (const ins of cad.insercoes) { add(ins.pos[0], ins.pos[1], ins.pos[2], "vertice", IDIOMA.t("base de {bloco}", { bloco: ins.bloco })); for (const l of transformar(ins)) for (const q of l.pts) add(q[0], q[1], q[2], "vertice", IDIOMA.t("vértice do bloco")); }
    if (opc.snap.ponto) {
      if (window.PONTOS?.visiveis?.()) for (const p of window.PONTOS.lista()) add(p.e - S.ox, p.n - S.oy, p.z, "ponto", IDIOMA.t("ponto {num}", { num: p.num }));
      for (const i of S.usados || []) add(S.X[i], S.Y[i], S.Z[i], "ponto", `ponto ${S.pontos[i].num}`);
    }
    if (opc.snap.meio) for (const [a, b, l] of segsPerto) if (!l.circulo) { const m = CG.lerp(a, b, 0.5); add(m[0], m[1], m[2], "meio", "meio"); }
    if (opc.snap.intersecao) for (let k = 0; k < segsPerto.length; k++) for (let q = k + 1; q < segsPerto.length; q++) {
      const A = segsPerto[k], B = segsPerto[q]; if (A[2] === B[2] && (A[3] === B[4] || A[4] === B[3] || A[3] === B[3])) continue;
      const it = CG.intersecao(A[0], A[1], B[0], B[1]); if (it) add(it.p[0], it.p[1], it.p[2], "intersecao", IDIOMA.t("interseção"));
    }
    const ult = refPonto();
    snapsNovos(vis, mx, my, ult, add, cand);
    if (opc.snap.perpendicular && ult) for (const [a, b] of segsPerto) {
      const vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy; if (!L2) continue;
      const t = ((ult[0] - a[0]) * vx + (ult[1] - a[1]) * vy) / L2; if (t < 0 || t > 1) continue;
      const p = CG.lerp(a, b, t); add(p[0], p[1], p[2], "perpendicular", "perpendicular");
    }
    if (opc.snap.proximo) for (const [a, b] of segsPerto) {
      const vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy || 1e-12, t = Math.max(0, Math.min(1, ((mx - a[0]) * vx + (my - a[1]) * vy) / L2));
      const p = CG.lerp(a, b, t); add(p[0], p[1], p[2], "proximo", IDIOMA.t("mais próximo"));
    }
    if (!cand.length) return null;
    cand.sort((p, q) => PRIORIDADE[q.tipo] - PRIORIDADE[p.tipo] || p.d - q.d);
    return cand[0];
  }
  // zPadrao: a cota a manter se não houver snap nem superfície (ao arrastar, a do próprio vértice)
  let pontoEscrito = null;   // ponto escrito na linha de comando (topo_comandos.js): vale em vez do cursor e do snap
  function pontoNoCursor(sx, sy, zPadrao) {
    if (pontoEscrito) {
      const [x, y, ze] = pontoEscrito; let z = ze ?? zSuperficie(x, y);
      if (!(z === z)) z = desenhando?.pts.at(-1)?.[2] ?? zPontoProximo(x, y);
      return { x, y, z: z === z ? z : 0, snap: "escrito", tipo: "ponto" };
    }
    const s = snapEm(sx, sy);
    if (s) {
      let z = s.z; if (z == null || !(z === z)) { z = zSuperficie(s.x, s.y); if (!(z === z)) z = refPonto()?.[2] ?? zPontoProximo(s.x, s.y); }
      return { x: s.x, y: s.y, z: z === z ? z ?? 0 : 0, snap: s.ref, tipo: s.tipo, guia: s.guia, fonte: s.fonte };
    }
    const [x, y] = paraMundo(sx, sy);
    let z = zSuperficie(x, y);
    if (!(z === z)) z = zPadrao ?? desenhando?.pts.at(-1)?.[2] ?? zPontoProximo(x, y);
    return restringir({ x, y, z: z === z ? z : 0, snap: null });
  }
  function linhaEm(sx, sy, filtro) {
    const [x, y] = paraMundo(sx, sy); let melhor = null, dm = 8 / S.cam.esc;
    for (const l of cad.linhas) { if (!visivel(l) || (filtro && !filtro(l))) continue; const m = CG.maisProximo(l, x, y); if (m && m.d < dm) { dm = m.d; melhor = { l, m }; } }
    return melhor;
  }
  function fechadaQueContem(x, y) {
    let melhor = null, area = Infinity;
    for (const l of cad.linhas) { if (!visivel(l) || !l.fechada || l.pts.length < 3) continue;
      if (dentroDe(x, y, l.pts)) { const a = Math.abs(l.pts.reduce((s, p, i) => { const q = l.pts[(i + 1) % l.pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2); if (a < area) { area = a; melhor = l; } } }
    return melhor;
  }
  const dentroDe = (x, y, pol) => { let d = false; for (let i = 0, j = pol.length - 1; i < pol.length; j = i++) {
    const [xi, yi] = pol[i], [xj, yj] = pol[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d; } return d; };

  /* ---------------------------------------------------------------- desenhar */
  const tracar = (pts, fechada) => { ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = paraEcra(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); if (fechada) ctx.closePath(); };
  const padroes = new Map();
  function padraoHatch(tipo, cor) {
    const k = tipo + cor; if (padroes.has(k)) return padroes.get(k);
    const c = document.createElement("canvas"); c.width = c.height = 10; const g = c.getContext("2d");
    g.strokeStyle = cor; g.lineWidth = 1; g.beginPath(); g.moveTo(0, 10); g.lineTo(10, 0); g.moveTo(-5, 5); g.lineTo(5, -5); g.moveTo(5, 15); g.lineTo(15, 5);
    if (tipo === "cruzado") { g.moveTo(0, 0); g.lineTo(10, 10); g.moveTo(-5, 5); g.lineTo(5, 15); g.moveTo(5, -5); g.lineTo(15, 5); }
    g.stroke(); const p = ctx.createPattern(c, "repeat"); padroes.set(k, p); return p;
  }
  const anteriorBase = window.desenharAnalise;
  window.desenharAnalise = () => {
    anteriorBase?.();
    for (const t of cad.textos) { const c = camada(t.camada); if (c?.visivel !== false) desenharTexto(t, c?.cor || "#e6e8ea"); }
    for (const l of [...cad.linhas, ...cad.insercoes.flatMap(transformar)]) {
      const c = camada(l.camada); if (c?.visivel === false || l.pts.length < 2) continue;
      ctx.save();
      if (l.hatch && l.fechada) {
        const cor = l.hatch.cor || c?.cor || "#e6e8ea";
        tracar(l.pts, true);
        if (l.hatch.padrao === "solido") { ctx.globalAlpha = 0.35; ctx.fillStyle = cor; } else { ctx.globalAlpha = 0.8; ctx.fillStyle = padraoHatch(l.hatch.padrao, cor); }
        ctx.fill(); ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = c?.cor || "#e6e8ea"; ctx.lineWidth = l.limite && l.fechada ? Math.max(3, larguraLinha(c, 1.8)) : larguraLinha(c, 1.8); ctx.setLineDash(c?.tipo === "tracejada" ? tracoLinha() : []);
      tracar(l.pts, l.fechada); ctx.stroke(); ctx.restore();
    }
  };
  const MARCAS = {
    ponto: (x, y) => ctx.strokeRect(x - 6, y - 6, 12, 12), vertice: (x, y) => ctx.strokeRect(x - 6, y - 6, 12, 12),
    meio: (x, y) => { ctx.beginPath(); ctx.moveTo(x, y - 7); ctx.lineTo(x + 7, y + 5); ctx.lineTo(x - 7, y + 5); ctx.closePath(); ctx.stroke(); },
    intersecao: (x, y) => { ctx.beginPath(); ctx.moveTo(x - 6, y - 6); ctx.lineTo(x + 6, y + 6); ctx.moveTo(x - 6, y + 6); ctx.lineTo(x + 6, y - 6); ctx.stroke(); },
    perpendicular: (x, y) => { ctx.beginPath(); ctx.moveTo(x - 7, y + 6); ctx.lineTo(x + 7, y + 6); ctx.moveTo(x, y + 6); ctx.lineTo(x, y - 7); ctx.stroke(); },
    proximo: (x, y) => { ctx.beginPath(); ctx.moveTo(x, y - 7); ctx.lineTo(x + 7, y); ctx.lineTo(x, y + 7); ctx.lineTo(x - 7, y); ctx.closePath(); ctx.stroke(); },
    centro: (x, y) => { ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.arc(x, y, 1.5, 0, Math.PI * 2); ctx.fill(); },
    quadrante: (x, y) => { ctx.beginPath(); ctx.moveTo(x, y - 7); ctx.lineTo(x + 7, y); ctx.lineTo(x, y + 7); ctx.lineTo(x - 7, y); ctx.closePath(); ctx.stroke(); ctx.beginPath(); ctx.arc(x, y, 1.5, 0, Math.PI * 2); ctx.fill(); },
    tangente: (x, y) => { ctx.beginPath(); ctx.arc(x, y + 1, 5, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.moveTo(x - 7, y - 4); ctx.lineTo(x + 7, y - 4); ctx.stroke(); },
    prolongamento: (x, y) => { ctx.beginPath(); ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y); ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6); ctx.stroke(); },
    paralelo: (x, y) => { ctx.beginPath(); ctx.moveTo(x - 7, y + 4); ctx.lineTo(x - 1, y - 6); ctx.moveTo(x + 1, y + 6); ctx.lineTo(x + 7, y - 4); ctx.stroke(); },
  };
  // as guias (polar, rastreio, prolongamento, paralelo), os pontos adquiridos e o "a partir de"/"meio entre 2 pontos"
  function desenharGuias() {
    const VERDE = "#4cd07d", W = cv.width + cv.height;
    ctx.save(); ctx.lineWidth = 1; ctx.strokeStyle = VERDE; ctx.fillStyle = VERDE;
    for (const R of rastreados) { const [x, y] = paraEcra(R.x, R.y); ctx.beginPath(); ctx.moveTo(x - 4, y); ctx.lineTo(x + 4, y); ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4); ctx.stroke(); }
    for (const g of paralelas) { const m = CG.lerp(g.a, g.b, 0.5), [x, y] = paraEcra(m[0], m[1]); MARCAS.paralelo(x, y); }
    ctx.setLineDash([5, 5]);
    const linha = (a, b) => { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); };
    if (cursor?.guias?.length) for (const G of cursor.guias) {
      const [ox, oy] = paraEcra(G.o[0], G.o[1]), r = (G.g * Math.PI) / 180;
      linha([ox, oy], [ox + Math.cos(r) * W, oy - Math.sin(r) * W]);
    }
    if (cursor?.guia) { const a = paraEcra(cursor.guia.de[0], cursor.guia.de[1]), b = paraEcra(cursor.guia.ate[0], cursor.guia.ate[1]); linha(a, b);
      if (cursor.guia.seg) { const [p, q] = cursor.guia.seg.map((v) => paraEcra(v[0], v[1])); linha(p, q); } }
    ctx.setLineDash([]);
    if (cursor?.guias?.length) {   // a etiqueta: distância e azimute ao ponto de referência
      const o = refPonto(), [x, y] = paraEcra(cursor.x, cursor.y), G = cursor.guias;
      const txt = (G.length > 1 ? IDIOMA.t("Cruzamento") : G[0].tipo === "polar" ? IDIOMA.t("Polar") : IDIOMA.t("Rastreio")) +
        (o ? `: ${fmtM(Math.hypot(cursor.x - o[0], cursor.y - o[1]))} m < ${azDe((Math.atan2(cursor.y - o[1], cursor.x - o[0]) * 180) / Math.PI).toFixed(2)}°` : "");
      ctx.font = "11px Segoe UI, Arial"; const w = ctx.measureText(txt).width;
      ctx.fillStyle = "rgba(18,22,26,.85)"; ctx.fillRect(x + 12, y - 28, w + 8, 16); ctx.fillStyle = VERDE; ctx.textBaseline = "middle"; ctx.fillText(txt, x + 16, y - 20);
    }
    if (modif?.base || modif?.a) {
      const b = modif.base || modif.a, [x, y] = paraEcra(b[0], b[1]);
      ctx.strokeStyle = "#f2c200"; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.stroke();
      if (cursor) { ctx.setLineDash([3, 3]); linha([x, y], paraEcra(cursor.x, cursor.y)); }
    }
    ctx.restore();
  }
  const anteriorSobre = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = () => {
    anteriorSobre?.();
    for (const id of selecao) { const t = txtPorId(id); if (t) desenharTexto(t, "rgba(0,0,0,0)", true); }
    if (passo?.rodar && passo.base && cursor) {   // rodar: a linha de referência do ângulo
      const [bx, by] = paraEcra(passo.base[0], passo.base[1]), [cx, cy] = paraEcra(cursor.x, cursor.y);
      ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(cx, cy); ctx.stroke(); ctx.restore();
    }
    for (const id of selecao) {   // seleção múltipla e inserções de blocos
      const outras = id === sel ? [] : linhaPorId(id) ? [linhaPorId(id)] : insPorId(id) ? transformar(insPorId(id)) : [];
      ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 2.5; ctx.setLineDash([6, 3]); for (const q of outras) { tracar(q.pts, q.fechada); ctx.stroke(); } ctx.restore();
      const ins = insPorId(id); if (ins) { const [x, y] = paraEcra(ins.pos[0], ins.pos[1]); ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.stroke(); ctx.restore(); }
    }
    const l = linhaPorId(sel);
    if (l && emCad() && ferr() === "selecionar") {   // "+" a meio de cada troço: arrastar acrescenta um vértice
      ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 1.5;
      for (const [i, j] of CG.segs(l)) { const m = CG.lerp(l.pts[i], l.pts[j], 0.5), [x, y] = paraEcra(m[0], m[1]); ctx.beginPath(); ctx.moveTo(x - 4, y); ctx.lineTo(x + 4, y); ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4); ctx.stroke(); }
      ctx.restore();
    }
    if (l) { ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 3; tracar(l.pts, l.fechada); ctx.stroke();
      for (const p of l.pts) { const [x, y] = paraEcra(p[0], p[1]); ctx.fillStyle = "#12161a"; ctx.fillRect(x - 4, y - 4, 8, 8); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 1.5; ctx.strokeRect(x - 4, y - 4, 8, 8); }
      ctx.restore(); }
    if (passo?.linha) { ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 2.5; ctx.setLineDash([4, 3]); tracar(passo.linha.pts, passo.linha.fechada); ctx.stroke(); ctx.restore(); }
    if (passo?.previa) { ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]); for (const q of passo.previa) { tracar(q.pts, q.fechada); ctx.stroke(); } ctx.restore(); }
    if (passo?.ret && cursor) { const [x1, y1] = passo.ret; ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]); tracar([[x1, y1], [cursor.x, y1], [cursor.x, cursor.y], [x1, cursor.y]], true); ctx.stroke(); ctx.restore(); }
    if (passo?.espelhar && passo.a && cursor && Math.hypot(cursor.x - passo.a[0], cursor.y - passo.a[1]) > 1e-6) {
      ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 1.2; ctx.setLineDash([10, 4, 2, 4]); tracar([passo.a, [cursor.x, cursor.y]], false); ctx.stroke();
      ctx.setLineDash([6, 4]); for (const id of passo.alvos) { const l = linhaPorId(id); if (l) { tracar(l.pts.map((q) => espelharPt(q, passo.a, [cursor.x, cursor.y])), l.fechada); ctx.stroke(); } } ctx.restore();
    }
    if (desenhando?.pts.length) {
      const c = camada(cad.atual);
      ctx.save(); ctx.strokeStyle = c?.cor || "#f2c200"; ctx.lineWidth = larguraLinha(c, 2); ctx.setLineDash(c?.tipo === "tracejada" ? tracoLinha() : []);
      const ult = desenhando.pts[desenhando.pts.length - 1];
      const cur = cursor && opc.ortho && ult && !cursor.snap ? orthoPt([cursor.x, cursor.y], ult) : cursor ? [cursor.x, cursor.y] : null;
      const extra = !cur ? [] : desenhando.meio && ult ? arco3(ult, desenhando.meio, [cur[0], cur[1], 0]).slice(1) : [cur];
      tracar([...desenhando.pts, ...extra], false); ctx.stroke(); ctx.restore();
    }
    if (emCad() && cursor?.snap) {
      const [x, y] = paraEcra(cursor.x, cursor.y);
      ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.fillStyle = "#f2c200"; ctx.lineWidth = 2; (MARCAS[cursor.tipo] || MARCAS.ponto)(x, y);
      ctx.font = "11px Segoe UI, Arial"; ctx.fillStyle = "#f2c200"; ctx.textAlign = "left"; ctx.textBaseline = "bottom"; ctx.fillText(`${cursor.snap} · ${Number(cursor.z).toFixed(3)}`, x + 9, y - 6);
      ctx.restore();
    }
    if (emCad()) { EXT[ferr()]?.desenhar?.(); desenharGuias(); desenharPreSelecao(); }
  };

  /* ---------------------------------------------------------------- pré-seleção (realce debaixo do cursor) */
  // o objeto que o próximo clique escolhe fica realçado; com vários sobrepostos, Tab alterna entre eles (Selecionar)
  let preSel = null;   // { lista: [{ tipo, id }], i }
  function pedeObjeto() {
    const t = ferr();
    if (EXT[t]) return EXT[t].pedeObjeto?.() || null;
    if (t === "selecionar") return "tudo";
    if (["trim", "estender"].includes(t)) return "linhas";
    if (["fillet", "juntar"].includes(t) && !passo?.base) return "linhas";
    if (["offset", "quebrar"].includes(t) && !passo) return "linhas";
    if (["mover", "copiar", "rodar", "espelhar", "escala"].includes(t) && !passo && !selecao.size) return "tudo";
    return null;
  }
  function objetosEm(sx, sy, modo) {
    const [x, y] = paraMundo(sx, sy), tol = 8 / S.cam.esc, out = [];
    if (modo === "tudo") { const t = textoEm(sx, sy); if (t) out.push({ tipo: "texto", id: t.id }); }
    cad.linhas.filter((l) => visivel(l)).map((l) => ({ l, m: CG.maisProximo(l, x, y) })).filter((o) => o.m && o.m.d < tol)
      .sort((a, b) => a.m.d - b.m.d).forEach((o) => out.push({ tipo: "linha", id: o.l.id }));
    if (modo === "tudo") { const i = insercaoEm(sx, sy); if (i) out.push({ tipo: "bloco", id: i.id }); }
    return out;
  }
  function atualizarPreSel(sx, sy) {
    const modo = desenhando || arrastar ? null : pedeObjeto(), lista = modo ? objetosEm(sx, sy, modo) : [];
    const chave = lista.map((o) => o.id).join("|");
    if (preSel?.chave === chave) return;
    preSel = lista.length ? { lista, i: 0, chave } : null;
    if (lista.length > 1 && ferr() === "selecionar") mensagem(IDIOMA.t("{lista} objetos debaixo do cursor: Tab alterna entre eles (1/{lista}); o clique escolhe o realçado.", { lista: lista.length }));
  }
  const preSelAtual = () => preSel?.lista[preSel.i] || null;
  function desenharPreSelecao() {
    const o = preSelAtual(); if (!o || selecao.has(o.id) || sel === o.id) return;
    const obj = o.tipo === "linha" ? linhaPorId(o.id) : o.tipo === "bloco" ? insPorId(o.id) : txtPorId(o.id); if (!obj) return;
    ctx.save(); ctx.strokeStyle = "rgba(242,194,0,.55)"; ctx.lineWidth = 5; ctx.lineJoin = "round";
    for (const q of tracosDoObjeto(obj, o.tipo)) { tracar(q.pts, q.fechada); ctx.stroke(); }
    ctx.restore();
  }

  /* ---------------------------------------------------------------- polilinha */
  function terminar(fechar) {
    if (!desenhando) return;
    const pts = desenhando.pts.filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-6);
    desenhando = null;
    if (pts.length < 2) { mensagem(IDIOMA.t("Uma linha precisa de pelo menos 2 vértices."), true); desenhar(); return; }
    const l = { id: novoId(), camada: cad.atual, pts, fechada: !!fechar && pts.length >= 3 };
    cad.linhas.push(l); sel = l.id;
    mensagem((l.fechada ? IDIOMA.t("Linha na camada {camada}: {n} vértices, {L} m (fechada).", { camada: l.camada, n: pts.length, L: comp(pts).toFixed(2) }) : IDIOMA.t("Linha na camada {camada}: {n} vértices, {L} m.", { camada: l.camada, n: pts.length, L: comp(pts).toFixed(2) })) + " " + IDIOMA.t("Clique para a próxima."));
    desenhar(); gravar();
  }

  /* ---------------------------------------------------------------- ferramentas */
  function fazerOffset(l, x, y) {
    const d = +opc.offset; if (!(d > 0)) { mensagem(IDIOMA.t("Indique a distância do offset (maior que 0)."), true); return; }
    const o = CG.offset(l, d * CG.lado(l, x, y));
    const n = { id: novoId(), camada: l.camada, pts: o.pts, fechada: o.fechada };
    cad.linhas.push(n); sel = n.id; gravar(); desenhar();
    mensagem(IDIOMA.t("Paralela a {d} m criada (camada {camada}). Clique noutra linha para mais um offset.", { d, camada: n.camada }));
  }
  function fazerTrim(hit) {
    const { l, m } = hit, outras = cad.linhas.filter((o) => o !== l && visivel(o));
    const r = CG.trim(l, m.s, CG.cortes(l, outras));
    if (!r) { mensagem(IDIOMA.t("Esse troço não é cortado por nenhuma outra linha."), true); return; }
    const i = cad.linhas.indexOf(l);
    cad.linhas.splice(i, 1, ...r.map((q, k) => ({ ...l, id: k ? novoId() : l.id, pts: q.pts, fechada: q.fechada, limite: false, hatch: null, circulo: false })));
    sel = null; gravar(); desenhar(); mensagem(r.length ? IDIOMA.t("Troço cortado.") : IDIOMA.t("Linha cortada até às interseções."));
  }
  // arco por três pontos (a, m, b), em vértices (de ~0,5 m, 4 a 64 troços); se estiverem alinhados, só a e b
  function arco3(a, m, b) {
    const ax = a[0], ay = a[1], bx = m[0], by = m[1], cx = b[0], cy = b[1], d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if (Math.abs(d) < 1e-9) return [a, b];
    const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
    const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
    const R = Math.hypot(ax - ux, ay - uy), an = (q) => Math.atan2(q[1] - uy, q[0] - ux), n2 = (v) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const a0 = an(a), am = n2(an(m) - a0), a1 = n2(an(b) - a0);
    const varr = am < a1 ? a1 : a1 - 2 * Math.PI;   // sentido que passa pelo ponto intermédio
    const n = Math.max(4, Math.min(64, Math.ceil((Math.abs(varr) * R) / 0.5)));
    return Array.from({ length: n + 1 }, (_, k) => { const t = k / n, g = a0 + varr * t; return [ux + R * Math.cos(g), uy + R * Math.sin(g), (a[2] ?? 0) + ((b[2] ?? 0) - (a[2] ?? 0)) * t]; });
  }
  // Extend: a ponta da linha aberta mais perto do clique avança, na mesma direção, até à primeira linha que encontra
  function fazerExtend(hit) {
    const pp = pontaPerto(hit.l, hit.m);
    if (!pp) { mensagem(IDIOMA.t("Só se estendem linhas abertas: clique perto da ponta a estender."), true); return; }
    const l = pp.l, n = l.pts.length, ie = pp.fim ? n - 1 : 0, a = pp.a, b = pp.b;
    const L = Math.hypot(a[0] - b[0], a[1] - b[1]); if (L < 1e-9) return;
    const u = [(a[0] - b[0]) / L, (a[1] - b[1]) / L];
    let best = null, bt = Infinity;
    for (const o of cad.linhas) {
      if (!visivel(o) || o.pts.length < 2) continue;
      const m = o.pts.length, sg = []; for (let i = 1; i < m; i++) sg.push([i - 1, i]); if (o.fechada && m > 2) sg.push([m - 1, 0]);
      for (const [i, j] of sg) {
        if (o === l && (i === ie || j === ie)) continue;   // o próprio troço da ponta
        const c = o.pts[i], d = o.pts[j], ex = d[0] - c[0], ey = d[1] - c[1], den = u[0] * ey - u[1] * ex; if (Math.abs(den) < 1e-12) continue;
        const wx = c[0] - a[0], wy = c[1] - a[1], t = (wx * ey - wy * ex) / den, s2 = (wx * u[1] - wy * u[0]) / den;
        if (t > 1e-6 && s2 >= -1e-9 && s2 <= 1 + 1e-9 && t < bt) { bt = t; const zc = c[2] ?? 0, zd = d[2] ?? 0; best = [a[0] + u[0] * t, a[1] + u[1] * t, zc || zd ? zc + (zd - zc) * s2 : a[2] ?? 0]; }
      }
    }
    if (!best) { mensagem(IDIOMA.t("Não há nenhuma linha à frente dessa ponta (na direção da linha)."), true); return; }
    l.pts[ie] = best; if (l.circulo) l.circulo = false;
    gravar(); desenhar(); mensagem(IDIOMA.t("Linha estendida {maximumFractionDigits} m até à linha seguinte.", { maximumFractionDigits: bt.toLocaleString(IDIOMA.locale, { maximumFractionDigits: 3 }) }));
  }
  function criarCirculo(c, r) {
    if (!(r > 1e-4)) { mensagem(IDIOMA.t("O raio tem de ser maior que zero."), true); return; }
    const n = 72, pts = Array.from({ length: n }, (_, k) => { const g = (2 * Math.PI * k) / n; return [c[0] + r * Math.cos(g), c[1] + r * Math.sin(g), c[2] ?? 0]; });
    cad.linhas.push({ id: novoId(), camada: cad.atual, pts, fechada: true, circulo: true });
    gravar(); desenhar(); mensagem(IDIOMA.t("Círculo de raio {maximumFractionDigits} m (camada {atual}). Clique outro centro, ou Esc.", { maximumFractionDigits: r.toLocaleString(IDIOMA.locale, { maximumFractionDigits: 3 }), atual: cad.atual }));
  }
  // ponta de uma linha aberta mais perto do clique: { l, fim (0 = início, 1 = fim), a (ponta), b (vizinho) }
  function pontaPerto(l, m) {
    if (l.fechada) return null;
    const n = l.pts.length, s = m.s, L = CG.comprimento(l);
    return s < L / 2 ? { l, fim: 0, a: l.pts[0], b: l.pts[1] } : { l, fim: 1, a: l.pts[n - 1], b: l.pts[n - 2] };
  }
  function fazerFillet(h1, h2) {
    const R = +opc.raio || 0;
    // dois troços seguidos da mesma polilinha: arredonda o vértice entre eles
    if (h1.l === h2.l) {
      const l = h1.l, nseg = CG.segs(l).length, a = Math.min(h1.m.seg, h2.m.seg), b = Math.max(h1.m.seg, h2.m.seg);
      const v = b - a === 1 ? b : (l.fechada && a === 0 && b === nseg - 1 ? 0 : -1);
      if (v < 0) { mensagem(IDIOMA.t("Clique em dois troços seguidos da mesma linha (ou em duas linhas)."), true); return; }
      if (!(R > 0)) { mensagem(IDIOMA.t("Para arredondar um vértice indique um raio maior que 0."), true); return; }
      const n = l.pts.length, P = l.pts[v], Pa = l.pts[(v - 1 + n) % n], Pb = l.pts[(v + 1) % n];
      const c = CG.concordancia(Pa, P, Pb, P, R); if (!c || c.ta > 1 || c.tb > 1) { mensagem(IDIOMA.t("Raio grande demais para esses troços."), true); return; }
      const z = P[2] ?? 0; l.pts.splice(v, 1, ...c.arco.map((q) => [q[0], q[1], z]));
      gravar(); desenhar(); mensagem(IDIOMA.t("Vértice arredondado com R = {R} m.", { R })); return;
    }
    const p1 = pontaPerto(h1.l, h1.m), p2 = pontaPerto(h2.l, h2.m);
    if (!p1 || !p2) { mensagem(IDIOMA.t("O fillet entre duas linhas usa as pontas de linhas abertas."), true); return; }
    const X = CG.intersecaoRetas(p1.b, p1.a, p2.b, p2.a); if (!X) { mensagem(IDIOMA.t("As linhas são paralelas."), true); return; }
    const colocar = (p, q) => { if (p.fim === 0) p.l.pts[0] = q; else p.l.pts[p.l.pts.length - 1] = q; };
    if (!(R > 0)) {   // canto: prolonga ou corta as duas até se encontrarem
      const z1 = p1.a[2] ?? 0, z2 = p2.a[2] ?? 0;
      colocar(p1, [X.p[0], X.p[1], z1]); colocar(p2, [X.p[0], X.p[1], z2]);
      gravar(); desenhar(); mensagem(IDIOMA.t("Canto feito (R = 0).")); return;
    }
    const c = CG.concordancia(p1.b, p1.a, p2.b, p2.a, R); if (!c) { mensagem(IDIOMA.t("Não foi possível fazer a concordância."), true); return; }
    const z1 = p1.a[2] ?? 0, z2 = p2.a[2] ?? 0;
    colocar(p1, [c.t1[0], c.t1[1], z1]); colocar(p2, [c.t2[0], c.t2[1], z2]);
    const arco = c.arco.map((q, k, a) => [q[0], q[1], z1 + (z2 - z1) * (k / (a.length - 1))]);
    cad.linhas.push({ id: novoId(), camada: p1.l.camada, pts: arco, fechada: false });
    gravar(); desenhar(); mensagem(IDIOMA.t("Concordância R = {R} m feita.", { R }));
  }
  function fazerJuntar(l1, l2) {
    if (l1 === l2 || l1.fechada || l2.fechada) { mensagem(IDIOMA.t("Escolha duas linhas abertas diferentes."), true); return; }
    const e = 1e-3, igual = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < e;
    const A = l1.pts, B = l2.pts; let pts = null;
    if (igual(A.at(-1), B[0])) pts = [...A, ...B.slice(1)];
    else if (igual(A.at(-1), B.at(-1))) pts = [...A, ...B.slice(0, -1).reverse()];
    else if (igual(A[0], B.at(-1))) pts = [...B, ...A.slice(1)];
    else if (igual(A[0], B[0])) pts = [...B.slice().reverse(), ...A.slice(1)];
    if (!pts) { mensagem(IDIOMA.t("As duas linhas não se tocam numa ponta (a menos de 1 mm)."), true); return; }
    const fechada = pts.length > 3 && igual(pts[0], pts.at(-1)); if (fechada) pts.pop();
    l1.pts = pts; l1.fechada = fechada; cad.linhas = cad.linhas.filter((x) => x !== l2);
    sel = l1.id; gravar(); desenhar(); mensagem(fechada ? IDIOMA.t("Linhas juntas: {n} vértices (ficou fechada).", { n: pts.length }) : IDIOMA.t("Linhas juntas: {n} vértices.", { n: pts.length }));
  }
  function fazerHatch(x, y, hit) {
    const l = hit?.l?.fechada ? hit.l : fechadaQueContem(x, y);
    if (!l) { mensagem(IDIOMA.t("Clique dentro (ou na) de uma linha fechada."), true); return; }
    l.hatch = l.hatch ? null : { padrao: opc.hatch.padrao, cor: opc.hatch.cor || "" };
    sel = l.id; gravar(); desenhar(); mensagem(l.hatch ? IDIOMA.t("Preenchimento {padrao} aplicado.", { padrao: opc.hatch.padrao }) : IDIOMA.t("Preenchimento tirado."));
  }

  const anteriorClique = window.cliqueAnalise;
  window.cliqueAnalise = (f, x, y, e) => {
    if (!String(f).startsWith("cad")) return anteriorClique ? anteriorClique(f, x, y, e) : false;
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top, t = ferr();
    const p = pontoNoCursor(sx, sy);
    if (EXT[t]) return EXT[t].clique?.(p, { e, sx, sy, x, y }) ?? true;
    if (t === "selecionar") {
      if (e.ctrlKey || e.metaKey) { const h = linhaEm(sx, sy); if (h) apagarTroco(h.l, h.m.seg); return true; }   // Ctrl + clique: apaga o troço
      const esc = preSel?.i ? preSelAtual() : null;   // escolhido com o Tab (sobrepostos)
      const hitT = esc ? (esc.tipo === "texto" ? txtPorId(esc.id) : null) : textoEm(sx, sy);
      const hit = esc ? (esc.tipo === "linha" && linhaPorId(esc.id) ? { l: linhaPorId(esc.id) } : null) : !hitT ? linhaEm(sx, sy) : null;
      const hitI = esc ? (esc.tipo === "bloco" ? insPorId(esc.id) : null) : !hit && !hitT ? insercaoEm(sx, sy) : null;
      if ((hit || hitI || hitT) && e.shiftKey) {
        const id = hit ? hit.l.id : hitI ? hitI.id : hitT.id; selecao.has(id) ? selecao.delete(id) : selecao.add(id);
        const so = selecao.size === 1 ? [...selecao][0] : null; sel = so && linhaPorId(so) ? so : null; selIns = so && insPorId(so) ? so : null; selTxt = so && txtPorId(so) ? so : null;
        painel(); desenhar(); mensagem(selecao.size === 1 ? IDIOMA.t("1 objeto selecionado (Shift + clique junta ou tira).") : IDIOMA.t("{n} objetos selecionados (Shift + clique junta ou tira).", { n: selecao.size })); return true;
      }
      if (hitT) { selTxt = hitT.id; sel = null; selIns = null; selecao = new Set([selTxt]); painel(); desenhar(); mensagem(IDIOMA.t("Texto selecionado: edite-o no painel. Mover (M), Copiar (K), Rodar (R) ou Delete.")); return true; }
      if (hit) { sel = hit.l.id; selIns = null; selTxt = null; selecao = new Set([sel]); painel(); desenhar();
        mensagem(IDIOMA.t("Linha selecionada ({camada}). Arraste os vértices ou os “+”; Delete num vértice apaga-o; Ctrl + clique apaga um troço; Esc tira a seleção.", { camada: hit.l.camada })); return true; }
      if (hitI) { selIns = hitI.id; sel = null; selTxt = null; selecao = new Set([selIns]); painel(); desenhar(); mensagem(IDIOMA.t("Bloco {bloco} selecionado. Mover (M), Copiar (K), Explodir ou Delete.", { bloco: hitI.bloco })); return true; }
      if (!e.shiftKey) { sel = null; selIns = null; selTxt = null; selecao.clear(); painel(); desenhar(); }   // clique no vazio limpa a seleção
      return true;
    }
    if (t === "linha") {
      if (!desenhando) {
        if (e.ctrlKey || e.metaKey) { const h = linhaEm(sx, sy); if (h) apagarTroco(h.l, h.m.seg); return true; }   // Ctrl + clique: apaga o troço
        // a Polilinha só desenha (selecionar é com a ferramenta Selecionar); Shift + clique ainda junta à seleção
        const podeSel = e.shiftKey;
        const hit = podeSel ? linhaEm(sx, sy) : null, hitI = podeSel && !hit ? insercaoEm(sx, sy) : null;
        if ((hit || hitI) && e.shiftKey) {   // Shift + clique: junta ou tira da seleção
          const id = hit ? hit.l.id : hitI.id; selecao.has(id) ? selecao.delete(id) : selecao.add(id);
          const so = selecao.size === 1 ? [...selecao][0] : null; sel = so && linhaPorId(so) ? so : null; selIns = so && insPorId(so) ? so : null;
          painel(); desenhar(); mensagem(selecao.size === 1 ? IDIOMA.t("1 objeto selecionado (Shift + clique junta ou tira).") : IDIOMA.t("{n} objetos selecionados (Shift + clique junta ou tira).", { n: selecao.size })); return true;
        }
        if (hit) { sel = hit.l.id; selIns = null; selecao = new Set([sel]); painel(); desenhar();
          mensagem(IDIOMA.t("Linha selecionada ({camada}). Arraste os vértices ou os “+”; Delete num vértice apaga-o; Ctrl + clique apaga um troço; Esc tira a seleção.", { camada: hit.l.camada })); return true; }
        if (hitI) { selIns = hitI.id; sel = null; selTxt = null; selecao = new Set([selIns]); painel(); desenhar(); mensagem(IDIOMA.t("Bloco {bloco} selecionado. Mover (M), Copiar (K), Explodir ou Delete.", { bloco: hitI.bloco })); return true; }
        sel = null; selIns = null; selecao.clear(); desenhando = { pts: [] };
      }
      if (desenhando.arco && desenhando.pts.length) {   // modo arco: ponto intermédio, depois o ponto final
        if (!desenhando.meio) { desenhando.meio = [p.x, p.y, p.z]; mensagem(IDIOMA.t("Arco: agora o ponto final (A volta às retas).")); desenhar(); return true; }
        const arc = arco3(desenhando.pts[desenhando.pts.length - 1], desenhando.meio, [p.x, p.y, p.z]); desenhando.meio = null;
        desenhando.pts.push(...arc.slice(1));
        mensagem(IDIOMA.t("Arco feito ({n} troços). Continue com arcos (ponto intermédio e final) ou A para voltar às retas; Enter termina.", { n: arc.length - 1 }));
        desenhar(); painel(); return true;
      }
      if (opc.ortho && !p.snap && desenhando.pts.length) { const o = orthoPt([p.x, p.y, p.z], desenhando.pts[desenhando.pts.length - 1]); p.x = o[0]; p.y = o[1]; }   // ortho (F8)
      const p0 = desenhando.pts[0];
      if (p0 && desenhando.pts.length >= 3 && p.snap && Math.hypot(p.x - p0[0], p.y - p0[1]) < 1e-6) { terminar(true); return true; }   // no primeiro vértice: fecha
      desenhando.pts.push([p.x, p.y, p.z]);
      mensagem(IDIOMA.t("{n} vértices", { n: desenhando.pts.length }) + (p.snap ? ` (${p.snap})` : "") + ". " + IDIOMA.t("Duplo clique ou Enter termina · C fecha · Backspace desfaz · Esc cancela."));
      desenhar(); painel(); return true;
    }
    const hit = linhaEm(sx, sy);
    if (t === "offset") {
      if (!passo) { if (!hit) return true; passo = { linha: hit.l }; mensagem(IDIOMA.t("Agora clique no lado da paralela.")); desenhar(); return true; }
      fazerOffset(passo.linha, x, y); passo = null; desenhar(); return true;
    }
    if (t === "trim") { if (hit) fazerTrim(hit); return true; }
    if (t === "estender") { if (hit) fazerExtend(hit); return true; }
    if (t === "espelhar" || t === "escala") {
      if (!passo) {
        const alvos = selecao.size ? [...selecao] : (() => { const o = textoEm(sx, sy) || hit?.l || insercaoEm(sx, sy); return o ? [o.id] : []; })();
        if (!alvos.length) return true;
        const ja = selecao.size > 0; selecao = new Set(alvos); passo = { [t]: true, alvos };
        if (!ja) { mensagem(t === "espelhar" ? IDIOMA.t("Agora o 1.º ponto do eixo de simetria.") : IDIOMA.t("Agora o ponto base (fator {escalaF}).", { escalaF: opc.escalaF })); desenhar(); return true; }
      }
      if (t === "escala") {
        const k = +opc.escalaF; if (!(k > 0)) { mensagem(IDIOMA.t("Escreva um fator maior que zero no painel."), true); return true; }
        escalarObjetos(passo.alvos, [p.x, p.y], k); const n = passo.alvos.length; passo = null; gravar(); desenhar(); painel();
        mensagem(n === 1 ? IDIOMA.t("1 objeto à escala {k}.", { k }) : IDIOMA.t("{n} objetos à escala {k}.", { n, k })); return true;
      }
      if (!passo.a) { passo.a = [p.x, p.y]; mensagem(IDIOMA.t("Agora o 2.º ponto do eixo de simetria.")); desenhar(); return true; }
      if (Math.hypot(p.x - passo.a[0], p.y - passo.a[1]) < 1e-6) return true;
      const novos = espelharObjetos(passo.alvos, passo.a, [p.x, p.y], opc.espelharApagar), n = passo.alvos.length; passo = null;
      if (novos.length) selecao = new Set(novos);
      gravar(); desenhar(); painel(); mensagem((n === 1 ? IDIOMA.t("1 objeto espelhado") : IDIOMA.t("{n} objetos espelhados", { n })) + (opc.espelharApagar ? "" : " " + IDIOMA.t("(o original ficou)")) + "."); return true;
    }
    if (t === "quebrar") {
      if (!passo) { if (!hit) return true; passo = { quebrar: true, linha: hit.l, s: CG.maisProximo(hit.l, p.x, p.y).s }; mensagem(IDIOMA.t("Agora o 2.º ponto na mesma linha (o mesmo ponto parte-a em duas).")); desenhar(); return true; }
      const l = passo.linha, s1 = passo.s; passo = null; fazerQuebra(l, s1, CG.maisProximo(l, p.x, p.y).s); return true;
    }
    if (t === "retangulo") {
      if (!passo) { passo = { ret: [p.x, p.y, p.z] }; mensagem(IDIOMA.t("Agora o canto oposto.")); desenhar(); return true; }
      const [x1, y1, z1] = passo.ret; passo = null;
      if (Math.abs(p.x - x1) < 1e-6 || Math.abs(p.y - y1) < 1e-6) { mensagem(IDIOMA.t("Os cantos têm de ser diferentes nas duas direções."), true); return true; }
      cad.linhas.push({ id: novoId(), camada: cad.atual, pts: [[x1, y1, z1], [p.x, y1, z1], [p.x, p.y, z1], [x1, p.y, z1]], fechada: true });
      gravar(); desenhar(); mensagem(IDIOMA.t("Retângulo de {n} × {n2} m.", { n: Math.abs(p.x - x1).toLocaleString(IDIOMA.locale, { maximumFractionDigits: 3 }), n2: Math.abs(p.y - y1).toLocaleString(IDIOMA.locale, { maximumFractionDigits: 3 }) })); return true;
    }
    if (t === "circulo") {
      if (!passo?.centro) { passo = { centro: [p.x, p.y, p.z] }; mensagem(IDIOMA.t("Agora um ponto do círculo (com snap).")); desenhar(); return true; }
      const c = passo.centro; passo = null; criarCirculo(c, Math.hypot(p.x - c[0], p.y - c[1])); return true;
    }
    if (t === "fillet") {
      if (!hit) return true;
      if (!passo) { passo = { linha: hit.l, h: hit }; mensagem(IDIOMA.t("Agora clique na segunda linha (ou no troço seguinte).")); desenhar(); return true; }
      const h1 = passo.h; passo = null; fazerFillet(h1, hit); return true;
    }
    if (t === "juntar") {
      if (!hit) return true;
      if (!passo) { passo = { linha: hit.l }; mensagem(IDIOMA.t("Agora clique na segunda linha.")); desenhar(); return true; }
      const l1 = passo.linha; passo = null; fazerJuntar(l1, hit.l); return true;
    }
    if (t === "base" && passo?.criarBloco) { criarBlocoCom([p.x, p.y, p.z]); return true; }
    if (t === "bloco") {
      const b = opc.bloco; if (!blocoNoProjeto(b.nome)) { mensagem(IDIOMA.t("Escolha um bloco no painel (do projeto ou da biblioteca), ou crie um a partir de linhas selecionadas."), true); return true; }
      cad.insercoes.push({ id: novoId(), bloco: b.nome, pos: [p.x, p.y, p.z], rot: +b.rot || 0, escala: +b.escala || 1 });
      gravar(); desenhar(); mensagem(IDIOMA.t("Bloco {nome} inserido. Clique para mais um (Esc termina).", { nome: b.nome })); return true;
    }
    if (t === "texto") {
      const txt = prompt(IDIOMA.t("Texto (pode editá-lo depois no painel, com várias linhas):"), ""); if (!txt?.trim()) return true;
      const n = { id: novoId(), texto: txt, pos: [p.x, p.y, p.z], camada: cad.atual, rot: +opc.texto.rot || 0, alinhar: opc.texto.alinhar,
                  ...(opc.texto.altura ? { altura_mm: +opc.texto.altura } : {}) };
      cad.textos.push(n); gravar(); desenhar(); mensagem(IDIOMA.t("Texto na camada {camada}. Clique para outro (espaço termina).", { camada: n.camada })); return true;
    }
    if (t === "rodar") {
      if (!passo) {
        const alvos = selecao.size ? [...selecao] : (() => { const o = textoEm(sx, sy) || linhaEm(sx, sy)?.l || insercaoEm(sx, sy); return o ? [o.id] : []; })();
        if (!alvos.length) return true;
        const jaEscolhidos = selecao.size > 0;
        selecao = new Set(alvos); passo = { rodar: true, alvos, originais: structuredClone(alvos.map((id) => linhaPorId(id) || insPorId(id) || txtPorId(id)).filter(Boolean)) };
        if (jaEscolhidos) {   // a seleção já diz o que rodar: este clique é o ponto base
          passo.base = [p.x, p.y, p.z]; mensagem(IDIOMA.t("Agora o ângulo: clique (pelo rato) ou escreva-o no painel e Aplicar (Enter).")); painel(); return true;
        }
        mensagem(alvos.length === 1 ? IDIOMA.t("1 objeto a rodar: clique no ponto base.") : IDIOMA.t("{n} objetos a rodar: clique no ponto base.", { n: alvos.length })); desenhar(); painel(); return true;
      }
      if (!passo.base) { passo.base = [p.x, p.y, p.z]; mensagem(IDIOMA.t("Agora o ângulo: clique (pelo rato) ou escreva-o no painel e Aplicar (Enter).")); painel(); return true; }
      const g = (Math.atan2(p.y - passo.base[1], p.x - passo.base[0]) * 180) / Math.PI;
      aplicarRotacao(g); return true;
    }
    if ((t === "mover" || t === "copiar") && passo?.txt) {   // textos
      if (!passo.base) { passo.base = [p.x, p.y, p.z]; mensagem(IDIOMA.t("Clique no ponto de destino.")); return true; }
      const d = [p.x - passo.base[0], p.y - passo.base[1], p.snap ? p.z - passo.base[2] : 0], pos = passo.txt.pos.map((v, k) => v + d[k]);
      if (t === "mover") { passo.txt.pos = pos; selTxt = passo.txt.id; selecao = new Set([selTxt]); passo = null; mensagem(IDIOMA.t("Texto movido.")); }
      else { cad.textos.push({ ...structuredClone(passo.txt), id: novoId(), pos }); mensagem(IDIOMA.t("Cópia do texto feita. Clique noutro destino (Esc termina).")); }
      gravar(); desenhar(); return true;
    }
    if ((t === "mover" || t === "copiar") && passo?.ins) {   // blocos
      if (!passo.base) { passo.base = [p.x, p.y, p.z]; mensagem(IDIOMA.t("Clique no ponto de destino.")); return true; }
      const d = [p.x - passo.base[0], p.y - passo.base[1], p.snap ? p.z - passo.base[2] : 0], pos = passo.ins.pos.map((v, k) => v + d[k]);
      if (t === "mover") { passo.ins.pos = pos; selIns = passo.ins.id; selecao = new Set([selIns]); passo = null; mensagem(IDIOMA.t("Bloco movido.")); }
      else { cad.insercoes.push({ ...structuredClone(passo.ins), id: novoId(), pos }); passo.previa = null; mensagem(IDIOMA.t("Cópia do bloco feita. Clique noutro destino (Esc termina).")); }
      gravar(); desenhar(); return true;
    }
    if (t === "mover" || t === "copiar") {
      if (!passo) { const ht = textoEm(sx, sy); if (ht) { passo = { txt: ht }; mensagem(IDIOMA.t("Clique no ponto base (com snap).")); desenhar(); return true; }
        if (!hit) { const hi = insercaoEm(sx, sy); if (hi) { passo = { ins: hi }; mensagem(IDIOMA.t("Clique no ponto base (com snap).")); desenhar(); } return true; }
        passo = { linha: hit.l }; mensagem(IDIOMA.t("Clique no ponto base (com snap).")); desenhar(); return true; }
      if (!passo.base) { passo.base = [p.x, p.y, p.z]; mensagem(IDIOMA.t("Clique no ponto de destino.")); return true; }
      const dx = p.x - passo.base[0], dy = p.y - passo.base[1], dz = p.snap ? p.z - passo.base[2] : 0;
      const pts = passo.linha.pts.map((q) => [q[0] + dx, q[1] + dy, (q[2] ?? 0) + dz]);
      if (t === "mover") { passo.linha.pts = pts; sel = passo.linha.id; passo = null; mensagem(IDIOMA.t("Linha movida.")); }
      else { const n = { ...structuredClone(passo.linha), id: novoId(), pts }; cad.linhas.push(n); sel = n.id; mensagem(IDIOMA.t("Cópia feita. Clique noutro destino para mais uma cópia (Esc termina).")); passo.previa = null; }
      gravar(); desenhar(); return true;
    }
    if (t === "hatch") { fazerHatch(x, y, hit); return true; }
    return true;
  };
  // "a partir de" (DE) e "meio entre 2 pontos" (M2P), escritos na linha de comando a meio de um comando; depois de
  // cada ponto dado, largam-se os pontos adquiridos para o rastreio (como nos CAD)
  const cliqueCad = window.cliqueAnalise;
  const depoisDoPonto = (r) => { if (ferr() !== "selecionar") largarAdquiridos(); din.campos = ["", ""]; din.i = 0; return r; };
  window.cliqueAnalise = (f, x, y, e) => {
    if (!String(f).startsWith("cad")) return cliqueCad(f, x, y, e);
    if (modif && ferr() !== "selecionar") {
      const r = cv.getBoundingClientRect(), p = pontoNoCursor(e.clientX - r.left, e.clientY - r.top), q = [p.x, p.y, p.z];
      if (modif.tipo === "de") {
        if (!modif.base) { modif.base = q; largarAdquiridos(); mensagem(IDIOMA.t("A partir de: agora o deslocamento — @dE,dN ou @distância<azimute, ou a distância na entrada dinâmica (Esc cancela).")); desenharLeve(); return true; }
        modif = null;   // o ponto dado (escrito a partir da base, ou clicado) segue para o comando
      } else {
        if (!modif.a) { modif.a = q; mensagem(IDIOMA.t("Meio entre 2 pontos: agora o 2.º ponto.")); desenharLeve(); return true; }
        const a = modif.a; modif = null;
        const m = [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2, ((a[2] ?? 0) + (q[2] ?? 0)) / 2];
        pontoEscrito = m; try { return depoisDoPonto(cliqueCad(f, m[0], m[1], e)); } finally { pontoEscrito = null; }
      }
    }
    return depoisDoPonto(cliqueCad(f, x, y, e));
  };
  function comecarModificador(tipo) {
    if (!emCad() || ferr() === "selecionar") { mensagem(IDIOMA.t("DE e M2P servem a meio de um comando que pede pontos (polilinha, mover, círculo...)."), true); return false; }
    modif = { tipo };
    mensagem(tipo === "de" ? IDIOMA.t("A partir de: clique no ponto base (com snap).") : IDIOMA.t("Meio entre 2 pontos: clique no 1.º ponto (com snap)."));
    desenharLeve(); return true;
  }
  cv.addEventListener("dblclick", (e) => { if (emCad() && ferr() === "linha" && desenhando) { e.preventDefault(); terminar(false); } });
  window.addEventListener("mousemove", (e) => {
    if (!emCad()) { if (cursor) { cursor = null; desenharLeve(); } return; }
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (sx < 0 || sy < 0 || sx > r.width || sy > r.height) return;
    cursor = pontoNoCursor(sx, sy);
    adquirir(sx, sy); atualizarPreSel(sx, sy); mostrarDin(e.clientX, e.clientY); EXT[ferr()]?.mover?.(cursor, sx, sy);
    $("#coords").textContent = `E ${(cursor.x + S.ox).toFixed(3)}   N ${(cursor.y + S.oy).toFixed(3)}   Z ${Number(cursor.z).toFixed(3)}`;
    // pré-visualização de mover/copiar e do offset
    if (passo?.rodar && passo.base) {
      const g = (Math.atan2(cursor.y - passo.base[1], cursor.x - passo.base[0]) * 180) / Math.PI, prev = [];
      for (const o of passo.originais) { if (o.pts) prev.push({ pts: o.pts.map((q) => rodarPt(q, passo.base, g)), fechada: o.fechada });
        else if (o.bloco) prev.push(...transformar({ ...o, pos: rodarPt(o.pos, passo.base, g), rot: (+o.rot || 0) + g })); }
      passo.previa = prev; $("#coords").textContent += IDIOMA.t("   ângulo {g}°", { g: g.toFixed(2) });
    }
    else if (passo?.base && passo.ins && (ferr() === "mover" || ferr() === "copiar")) { const d = [cursor.x - passo.base[0], cursor.y - passo.base[1], 0]; passo.previa = transformar({ ...passo.ins, pos: passo.ins.pos.map((v, k) => v + d[k]) }); }
    else if (passo?.base && passo.txt && (ferr() === "mover" || ferr() === "copiar")) { passo.previa = null; }   // texto: sem pré-visualização de linhas
    else if (passo?.base && passo.linha && (ferr() === "mover" || ferr() === "copiar")) { const dx = cursor.x - passo.base[0], dy = cursor.y - passo.base[1]; passo.previa = [{ pts: passo.linha.pts.map((q) => [q[0] + dx, q[1] + dy]), fechada: passo.linha.fechada }]; }
    else if (ferr() === "bloco" && (cad.blocos[opc.bloco.nome] || blocosBib()[opc.bloco.nome])) { blocoNoProjeto(opc.bloco.nome); passo = { previa: transformar({ bloco: opc.bloco.nome, pos: [cursor.x, cursor.y, cursor.z], rot: +opc.bloco.rot || 0, escala: +opc.bloco.escala || 1 }) }; }
    else if (passo && ferr() === "offset" && +opc.offset > 0) { passo.previa = [CG.offset(passo.linha, +opc.offset * CG.lado(passo.linha, cursor.x, cursor.y))]; }
    rato = { sx, sy };
    desenharLeve();
  });
  // arrastar os vértices da linha selecionada (antes do mapa, para a vista não se mover)
  cv.addEventListener("mousedown", (e) => {
    if (!emCad() || ferr() !== "selecionar" || !sel || e.button !== 0) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;   // Ctrl + clique apaga um troço; Shift + clique seleciona: não agarram vértices nem "+"
    const l = linhaPorId(sel); if (!l) return;
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    let i = l.pts.findIndex((p) => { const [x, y] = paraEcra(p[0], p[1]); return Math.hypot(x - sx, y - sy) < 9; });
    if (i < 0) {   // o "+" a meio de um troço: acrescenta um vértice (cota interpolada) e arrasta-o
      const sg = CG.segs(l).find(([a, b]) => { const m = CG.lerp(l.pts[a], l.pts[b], 0.5), [x, y] = paraEcra(m[0], m[1]); return Math.hypot(x - sx, y - sy) < 8; });
      if (!sg) return;
      i = sg[1] === 0 ? l.pts.length : sg[1];
      l.pts.splice(i, 0, CG.lerp(l.pts[sg[0]], l.pts[sg[1]], 0.5));
    }
    e.stopImmediatePropagation(); e.preventDefault(); arrastar = { i };
  }, true);
  window.addEventListener("mousemove", (e) => {
    if (!arrastar) return;
    e.stopImmediatePropagation();
    const l = linhaPorId(sel); if (!l) return;
    const r = cv.getBoundingClientRect(), p = pontoNoCursor(e.clientX - r.left, e.clientY - r.top, l.pts[arrastar.i][2]);
    l.pts[arrastar.i] = [p.x, p.y, p.z]; cursor = p; desenhar();
  }, true);
  window.addEventListener("mouseup", (e) => { if (!arrastar) return; e.stopImmediatePropagation(); arrastar = null; gravar(); mensagem(IDIOMA.t("Vértice movido.")); }, true);

  /* ---------------------------------------------------------------- janela, cruzamento e laço (Selecionar) */
  // Como nos CAD: num sítio vazio, clique-clique = janela; carregar e arrastar = laço. Para a direita só os objetos
  // inteiros lá dentro (azul); para a esquerda também os que tocam (verde). Shift junta. O botão esquerdo não move a
  // vista nesta ferramenta (o do meio e o direito movem).
  let janelaSel = null, gestoSel = null, ratoSel = null;   // janela: 1.º canto (ecrã e mundo); gesto: botão em baixo
  const segCruza = (a, b, c, d) => {
    const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  };
  // os traços de cada objeto (mundo): linhas, as linhas dos blocos, e a caixa dos textos
  function tracosDoObjeto(o, tipo) {
    if (tipo === "linha") return [{ pts: o.pts, fechada: o.fechada }];
    if (tipo === "bloco") return transformar(o).filter((l) => visivel(l)).map((l) => ({ pts: l.pts, fechada: l.fechada }));
    const [X, Y] = paraEcra(o.pos[0], o.pos[1]), m = medidaTexto(o), a = ((+o.rot || 0) * Math.PI) / 180;
    const [u0, u1, v0, v1] = o.alinhar === "centro" ? [-m.w / 2, m.w / 2, -m.h / 2, m.h / 2] : [0, m.w, -m.px * 1.1, (m.linhas.length - 1) * m.px * 1.45 + m.px * 0.4];
    const ec = (u, v) => paraMundo(X + u * Math.cos(a) + v * Math.sin(a), Y - u * Math.sin(a) + v * Math.cos(a));
    return [{ pts: [ec(u0, v0), ec(u1, v0), ec(u1, v1), ec(u0, v1)], fechada: true }];
  }
  function objetosNaArea(P, cruzar) {
    const ids = [], cand = [...cad.linhas.filter((l) => visivel(l)).map((o) => [o, "linha"]),
      ...cad.insercoes.filter((i) => camada(i.camada)?.visivel !== false).map((o) => [o, "bloco"]),
      ...cad.textos.filter((t) => camada(t.camada)?.visivel !== false).map((o) => [o, "texto"])];
    for (const [o, tipo] of cand) {
      const tr = tracosDoObjeto(o, tipo).filter((t) => t.pts.length); if (!tr.length) continue;
      const vs = tr.flatMap((t) => t.pts), dentro = vs.map((q) => dentroDe(q[0], q[1], P));
      let ok = dentro.every(Boolean);
      if (!ok && cruzar) ok = dentro.some(Boolean) || tr.some((t) => t.pts.some((q, i) => {
        const r = t.pts[i + 1] || (t.fechada ? t.pts[0] : null); if (!r) return false;
        return P.some((a, k) => segCruza(q, r, a, P[(k + 1) % P.length]));
      }));
      if (ok) ids.push(o.id);
    }
    return ids;
  }
  function aplicarArea(P, cruzar, juntar, como) {
    const ids = objetosNaArea(P, cruzar);
    selecao = juntar ? new Set([...selecao, ...ids]) : new Set(ids);
    const so = selecao.size === 1 ? [...selecao][0] : null;
    sel = so && linhaPorId(so) ? so : null; selIns = so && insPorId(so) ? so : null; selTxt = so && txtPorId(so) ? so : null;
    painel(); desenhar();
    mensagem(`${como} (${cruzar ? IDIOMA.t("também os cruzados") : IDIOMA.t("só os de dentro")}): ` + (ids.length === 1 ? IDIOMA.t("1 objeto") : IDIOMA.t("{n} objetos", { n: ids.length })) + "; "
      + (selecao.size === 1 ? IDIOMA.t("1 selecionado (Shift junta; Esc tira a seleção).") : IDIOMA.t("{n} selecionados (Shift junta; Esc tira a seleção).", { n: selecao.size })));
  }
  const noEcra = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  // a janela ou o laço a desenhar: azul contínuo (só os de dentro) ou verde tracejado (também os cruzados)
  const sobreAntesJanela = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = (...a) => {
    sobreAntesJanela?.(...a);
    if (!emCad() || ferr() !== "selecionar") return;
    let P = null, cruzar = false;
    if (janelaSel && ratoSel) { const [x0, y0] = [janelaSel.sx, janelaSel.sy], [x1, y1] = ratoSel; P = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; cruzar = x1 < x0; }
    else if (gestoSel?.moveu) { P = gestoSel.pts.map((q) => paraEcra(q[0], q[1])); if (ratoSel) P.push(ratoSel); cruzar = gestoSel.cruzar; }
    if (!P) return;
    ctx.save(); ctx.lineWidth = 1.5; ctx.strokeStyle = cruzar ? "#4cd07d" : "#4c9dff"; ctx.fillStyle = cruzar ? "rgba(76,208,125,.12)" : "rgba(76,157,255,.12)";
    if (cruzar) ctx.setLineDash([6, 4]);
    ctx.beginPath(); P.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  };
  cv.addEventListener("mousedown", (e) => {   // depois do arrastar dos vértices (que, se agarrar, pára aqui)
    if (!emCad() || ferr() !== "selecionar" || e.button !== 0 || e.ctrlKey || e.metaKey || passo) return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();   // o preventDefault não tira o foco de um campo: sem isto o Esc ia para lá
    const [sx, sy] = noEcra(e); gestoSel = { sx, sy, pts: [paraMundo(sx, sy)], moveu: false, cruzar: false };
  }, true);
  window.addEventListener("mousemove", (e) => {
    if (!emCad() || ferr() !== "selecionar") return;
    const [sx, sy] = noEcra(e); ratoSel = [sx, sy];
    const g = gestoSel;
    if (g && (e.buttons & 1) && !janelaSel) {
      if (!g.moveu && Math.hypot(sx - g.sx, sy - g.sy) > 5) { g.moveu = true; g.cruzar = sx < g.sx; }
      const u = paraEcra(...g.pts[g.pts.length - 1]);
      if (g.moveu && Math.hypot(sx - u[0], sy - u[1]) > 3) g.pts.push(paraMundo(sx, sy));
    }
    if (janelaSel || g?.moveu) desenharLeve();
  });
  window.addEventListener("mouseup", (e) => {
    const g = gestoSel; if (!g || e.button !== 0) return;
    gestoSel = null;
    const [sx, sy] = noEcra(e);
    if (g.moveu && !janelaSel) { g.pts.push(paraMundo(sx, sy)); if (g.pts.length >= 3) aplicarArea(g.pts, g.cruzar, e.shiftKey, IDIOMA.t("Laço")); else desenhar(); return; }
    if (janelaSel) {   // segundo canto
      const j = janelaSel; janelaSel = null;
      if (Math.hypot(sx - j.sx, sy - j.sy) < 4) { if (!e.shiftKey) { sel = null; selIns = null; selTxt = null; selecao.clear(); painel(); } desenhar(); return; }
      const [ax, ay] = j.w, [bx, by] = paraMundo(sx, sy);
      aplicarArea([[ax, ay], [bx, ay], [bx, by], [ax, by]], sx < j.sx, e.shiftKey, IDIOMA.t("Janela")); return;
    }
    // um clique: num objeto (ou num ponto do projeto) faz o que sempre fez; no vazio começa a janela
    const ponto = !e.shiftKey && window.PONTOS?.pontoEm?.(sx, sy);
    if (textoEm(sx, sy) || linhaEm(sx, sy) || insercaoEm(sx, sy) || ponto) {
      const [wx, wy] = paraMundo(sx, sy); window.cliqueAnalise?.(S.ferr, wx, wy, e); return;
    }
    window.PONTOS?.escolher?.(null);
    janelaSel = { sx, sy, w: paraMundo(sx, sy) }; desenharLeve();
    mensagem(IDIOMA.t("Janela: clique no canto oposto — para a direita só os de dentro, para a esquerda também os cruzados (o mesmo sítio tira a seleção; Esc cancela)."));
  });

  /* ---------------------------------------------------------------- barra de estado e entrada dinâmica */
  // Barra de estado (rodapé, como nos CAD): SNAP F3 · ORTO F8 · POLAR F10 (e o incremento) · RASTREIO F11 · DIN F12.
  const ESTADOS = { snapLig: ["SNAP", "F3", IDIOMA.t("Snaps ligados ou suspensos (os escolhidos no painel mantêm-se)")],
                    ortho: ["ORTO", "F8", IDIOMA.t("Ortho: só na horizontal ou na vertical do ponto anterior")],
                    polar: ["POLAR", "F10", IDIOMA.t("Rastreio polar: o cursor agarra-se aos ângulos múltiplos do incremento")],
                    rastreio: ["RASTREIO", "F11", IDIOMA.t("Rastreio a partir dos snaps: pare o cursor meio segundo num snap para o adquirir e siga as guias")],
                    din: ["DIN", "F12", IDIOMA.t("Entrada dinâmica: escreva a distância (Tab: o azimute) junto ao cursor e Enter")],
                    esp: ["ESP", "", IDIOMA.t("Mostrar as espessuras de linha das camadas (escolhem-se nas camadas; saem no DXF)")],
                    quad: ["QUAD", "", IDIOMA.t("Menu rápido: parar o cursor sobre um objeto selecionado mostra as ações mais usadas junto a ele")] };
  const MSG_ESTADO = { snapLig: [IDIOMA.t("Snaps ligados."), IDIOMA.t("Snaps suspensos (F3 volta a ligá-los).")], ortho: [IDIOMA.t("Ortho ligado: os pontos ficam na horizontal ou na vertical do anterior (F8 desliga)."), IDIOMA.t("Ortho desligado.")],
                       polar: [IDIOMA.t("Rastreio polar ligado (F10 desliga)."), IDIOMA.t("Rastreio polar desligado.")], rastreio: [IDIOMA.t("Rastreio dos snaps ligado: pare o cursor meio segundo num snap para o adquirir (F11 desliga)."), IDIOMA.t("Rastreio dos snaps desligado.")],
                       din: [IDIOMA.t("Entrada dinâmica ligada: escreva a distância junto ao cursor (Tab: azimute; Enter)."), IDIOMA.t("Entrada dinâmica desligada (os números vão para a linha de comando).")],
                       esp: [IDIOMA.t("Espessuras de linha à vista (as camadas sem espessura mostram 0,25 mm)."), IDIOMA.t("Espessuras de linha escondidas.")],
                       quad: [IDIOMA.t("Menu rápido ligado: pare o cursor sobre um objeto selecionado."), IDIOMA.t("Menu rápido desligado.")] };
  function alternarEstado(n) {
    opc[n] = !opc[n];
    if (n === "ortho" && opc.ortho) opc.polar = false;   // como nos CAD: ortho e polar não andam juntos
    if (n === "polar" && opc.polar) opc.ortho = false;
    if (!opc.rastreio) rastreados = rastreados.filter((R) => R.l);   // os do prolongamento ficam
    guardarOpc(); barraEstado(); painel(); desenhar(); mensagem(MSG_ESTADO[n][opc[n] ? 0 : 1]);
  }
  const rodape = document.querySelector("footer"), barra = document.createElement("span");
  barra.id = "cad-estado";
  if (rodape && !document.getElementById("cad-estado-css")) {
    const css = document.createElement("style"); css.id = "cad-estado-css";
    css.textContent = `#cad-estado { flex: 0 0 auto; display: flex; gap: 2px; align-items: center; }
      #cad-estado button { font: 600 10.5px/1 Segoe UI, Arial; letter-spacing: .03em; padding: 3px 6px; border-radius: 3px; border: 1px solid transparent;
        background: none; color: var(--suave); cursor: pointer; }
      #cad-estado button[aria-pressed="true"] { color: var(--texto); background: rgba(76,157,255,.18); border-color: rgba(76,157,255,.45); }
      #cad-estado button:hover { border-color: var(--linha); }
      #cad-estado select { font-size: 11px; padding: 0 2px; height: 20px; background: none; color: var(--suave); border: 1px solid var(--linha); border-radius: 3px; }
      #cad-din { position: fixed; z-index: 50; pointer-events: none; display: none; font: 11px Segoe UI, Arial; color: #e6e8ea;
        background: rgba(18,22,26,.9); border: 1px solid #3a4148; border-radius: 3px; padding: 2px 5px; white-space: nowrap; }
      #cad-din b { font-weight: 600; padding: 0 3px; border-radius: 2px; }
      #cad-din b.ed { background: #2b5fa8; color: #fff; } #cad-din b.vez { outline: 1px solid #4c9dff; }
      #cad-din i { color: #8a939b; font-style: normal; margin-left: 6px; }`;
    document.head.appendChild(css);
    rodape.insertBefore(barra, document.getElementById("coords"));
  }
  function barraEstado() {
    barra.innerHTML = Object.entries(ESTADOS).map(([n, [r, k, t]]) => `<button type="button" data-estado="${n}" aria-pressed="${!!opc[n]}" title="${t}${k ? ` (${k})` : ""}">${r}</button>`).join("")
      + `<select id="cad-polar-inc" title="${IDIOMA.t("Incremento do rastreio polar (graus)")}">${[5, 10, 15, 22.5, 30, 45, 90].map((v) => `<option value="${v}" ${+opc.polarInc === v ? "selected" : ""}>${String(v).replace(".", ",")}°</option>`).join("")}</select>`;
    barra.querySelectorAll("[data-estado]").forEach((b) => b.onclick = () => { alternarEstado(b.dataset.estado); b.blur(); });
    const sel = barra.querySelector("#cad-polar-inc");
    sel.onchange = () => { opc.polarInc = +sel.value; if (!opc.polar) { opc.polar = true; opc.ortho = false; } guardarOpc(); barraEstado(); painel(); sel.blur(); mensagem(IDIOMA.t("Rastreio polar a cada {g}°.", { g: IDIOMA.num(opc.polarInc, opc.polarInc % 1 ? 1 : 0) })); };
  }
  barraEstado();

  // Entrada dinâmica (F12): junto ao cursor, a distância e o azimute ao ponto de referência; os números escritos vão
  // para lá (em vez da linha de comando): distância, Tab, azimute (graus do Norte, horário), Enter. Sem azimute, segue
  // a direção do cursor (já com o polar/ortho); sem distância, a do cursor.
  const din = { campos: ["", ""], i: 0, x: 0, y: 0 };
  const caixaDin = document.createElement("div"); caixaDin.id = "cad-din"; document.body.appendChild(caixaDin);
  const dinAtiva = () => emCad() && opc.din && cursor && refPonto() && ferr() !== "selecionar" && !passo?.rodar;
  function mostrarDin(cx, cy) {
    if (cx !== undefined) { din.x = cx; din.y = cy; }
    if (!dinAtiva()) { caixaDin.style.display = "none"; din.campos = ["", ""]; din.i = 0; return; }
    const o = refPonto(), d = Math.hypot(cursor.x - o[0], cursor.y - o[1]), az = azDe((Math.atan2(cursor.y - o[1], cursor.x - o[0]) * 180) / Math.PI);
    const ed = din.campos.some((v) => v !== ""), cl = (k) => (din.campos[k] !== "" ? "ed" : "") + (ed && din.i === k ? " vez" : "");
    caixaDin.innerHTML = `<b class="${cl(0)}">${din.campos[0] !== "" ? din.campos[0] : fmtM(d)}</b> m &lt; <b class="${cl(1)}">${din.campos[1] !== "" ? din.campos[1] : az.toFixed(2).replace(".", ",")}</b>°`
      + (ed ? `<i>${IDIOMA.t("Tab muda · Enter")}</i>` : "");
    caixaDin.style.left = `${din.x + 18}px`; caixaDin.style.top = `${din.y + 20}px`; caixaDin.style.display = "block";
  }
  const numDin = (t) => { const v = parseFloat(String(t).trim().replace(",", ".")); return Number.isFinite(v) ? v : null; };
  function aplicarDin() {
    const o = refPonto(); if (!o || !cursor) return;
    let d = numDin(din.campos[0]), az = numDin(din.campos[1]);
    const vx = cursor.x - o[0], vy = cursor.y - o[1];
    if (az === null) { if (!(Math.hypot(vx, vy) > 1e-9)) { mensagem(IDIOMA.t("Aponte a direção com o cursor (ou escreva o azimute: Tab)."), true); return; } az = azDe((Math.atan2(vy, vx) * 180) / Math.PI); }
    if (d === null) d = Math.hypot(vx, vy);
    const g = (az * Math.PI) / 180, q = [o[0] + d * Math.sin(g), o[1] + d * Math.cos(g)];
    din.campos = ["", ""]; din.i = 0;
    if (window.COMANDOS?.executar) { window.COMANDOS.executar(`${(q[0] + S.ox).toFixed(6)},${(q[1] + S.oy).toFixed(6)}`); }
    else {
      const [sx, sy] = paraEcra(q[0], q[1]), r = cv.getBoundingClientRect();
      const ev = { clientX: r.left + sx, clientY: r.top + sy, button: 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, cmdEscrito: true,
        preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, target: cv };
      pontoEscrito = [q[0], q[1]]; try { window.cliqueAnalise(S.ferr, q[0], q[1], ev); } finally { pontoEscrito = null; }
    }
    const r = cv.getBoundingClientRect(); cursor = pontoNoCursor(din.x - r.left, din.y - r.top); mostrarDin(); desenharLeve();
  }
  // chamada pela linha de comando (topo_comandos.js) antes de ela apanhar as teclas: true = a tecla foi usada aqui
  function entradaDinamica(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || !dinAtiva()) return false;
    if (["INPUT", "SELECT", "TEXTAREA"].includes(e.target?.tagName) || e.target?.isContentEditable) return false;
    const k = e.key, ed = din.campos.some((v) => v !== "");
    if (/^[\d.,]$/.test(k) || (k === "-" && din.campos[din.i] === "")) din.campos[din.i] += k;
    else if (k === "Tab") din.i = 1 - din.i;
    else if (k === "Backspace" && ed) din.campos[din.i] = din.campos[din.i].slice(0, -1);
    else if (k === "Escape" && ed) { din.campos = ["", ""]; din.i = 0; }
    else if ((k === "Enter" || k === " ") && ed) { e.preventDefault(); e.stopImmediatePropagation(); aplicarDin(); return true; }
    else return false;
    e.preventDefault(); e.stopImmediatePropagation(); mostrarDin(); return true;
  }

  const anteriorTecla = window.teclaAnalise;
  window.teclaAnalise = (f, e) => {
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey || e.altKey;
    // barra de espaço, como no AutoCAD/ZWCAD: termina o desenho ou o comando; sem comando, repete o último; fora do CAD confirma
    if (e.key === " " && !mod) {
      e.preventDefault?.();
      if (document.activeElement?.tagName === "BUTTON") document.activeElement.blur();   // não "carrega" outra vez no botão
      if (emCad()) {
        if (desenhando) { if (desenhando.pts.length >= 2) terminar(false); else { desenhando = null; desenhar(); } return true; }
        if (ferr() !== "selecionar") { passo = null; ferramenta("cad:selecionar"); mensagem(IDIOMA.t("Comando terminado (espaço). Espaço outra vez repete-o.")); return true; }
        if (ultimoComando) { ferramenta(ultimoComando); return true; }
        return true;
      }
      // fora do CAD: a desenhar um perfil ou o polígono dos volumes, o espaço confirma (como o Enter)
      const enter = { key: "Enter", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, preventDefault() {}, stopPropagation() {}, target: e.target };
      if (anteriorTecla && anteriorTecla(f, enter)) return true;
      if (ultimoComando && f === "mover") { ferramenta(ultimoComando); return true; }   // em Navegar, repete o último do CAD
      return false;
    }
    if (k === "l" && !mod && !emCad()) { ferramenta("cad"); return true; }
    if (!emCad()) {
      if (anteriorTecla && anteriorTecla(f, e)) return true;
      // fora do Desenho (Navegar, seleção de pontos...), o Esc também tira a seleção do Desenho, se nada mais o usou
      if (k === "escape" && selecao.size) { sel = null; selIns = null; selTxt = null; selecao.clear(); painel(); desenhar(); mensagem(IDIOMA.t("Seleção do desenho tirada.")); }
      return false;
    }
    const fn = { F3: "snapLig", F8: "ortho", F10: "polar", F11: "rastreio", F12: "din" }[e.key];
    if (fn) { e.preventDefault?.(); alternarEstado(fn); return true; }
    if (k === "tab" && preSel?.lista.length > 1 && ferr() === "selecionar") {   // sobrepostos: o próximo debaixo do cursor
      e.preventDefault?.(); preSel.i = (preSel.i + 1) % preSel.lista.length; desenharLeve();
      const o = preSelAtual(); mensagem(`${o.tipo === "linha" ? IDIOMA.t("Linha ({camada})", { camada: linhaPorId(o.id)?.camada }) : o.tipo === "bloco" ? IDIOMA.t("Bloco") : IDIOMA.t("Texto")} — ${preSel.i + 1}/${preSel.lista.length}: ` + IDIOMA.t("Tab passa ao seguinte; o clique escolhe-o.")); return true;
    }
    if (k === "enter" && passo?.rodar && passo.base) { aplicarRotacao(+opc.rotacao || 0); return true; }
    if (desenhando) {
      if (k === "enter") { terminar(false); return true; }
      if (k === "c") { terminar(true); return true; }
      if (k === "a") { desenhando.arco = !desenhando.arco; desenhando.meio = null; mensagem(desenhando.arco ? IDIOMA.t("Modo arco: clique um ponto intermédio e depois o ponto final de cada arco (A volta às retas).") : IDIOMA.t("Modo retas.")); desenhar(); return true; }
      if (k === "backspace") { e.preventDefault(); desenhando.pts.pop(); if (!desenhando.pts.length) desenhando = null; desenhar(); return true; }
    }
    if (k === "escape" && modif) { modif = null; mensagem(IDIOMA.t("A partir de / meio entre 2 pontos cancelado.")); desenharLeve(); return true; }
    if (k === "escape") {
      if (desenhando) { desenhando = null; mensagem(IDIOMA.t("Linha cancelada.")); }
      else if (passo) { passo = null; if (["bloco", "base"].includes(ferr())) ferramenta("cad"); mensagem(IDIOMA.t("Cancelado.")); }
      else if (ferr() !== "selecionar") { ferramenta("cad:selecionar"); return true; }   // nada a cancelar: volta a Selecionar
      else if (janelaSel || gestoSel) { janelaSel = null; gestoSel = null; mensagem(IDIOMA.t("Janela cancelada.")); }
      else { sel = null; selIns = null; selTxt = null; selecao.clear(); }
      desenhar(); painel(); return true;
    }
    if (k === "delete") {
      const l = linhaPorId(sel);
      if (l && rato) { const i = l.pts.findIndex((p) => { const [x, y] = paraEcra(p[0], p[1]); return Math.hypot(x - rato.sx, y - rato.sy) < 9; }); if (i >= 0) { apagarVertice(l, i); return true; } }
      if (selecao.size) { const n = selecao.size; for (const id of [...selecao]) apagar(id); mensagem(n === 1 ? IDIOMA.t("1 objeto apagado.") : IDIOMA.t("{n} objetos apagados.", { n })); return true; }
    }
    if (!mod) for (const [nome, d] of Object.entries(FERR)) if (d.tecla && k === d.tecla) { ferramenta(nome === "linha" ? "cad" : "cad:" + nome); return true; }
    if (k === "s" && !mod) {   // há algum ligado: desliga todos; senão, liga os habituais
      const algum = Object.values(opc.snap).some(Boolean);
      opc.snap = algum ? Object.fromEntries(Object.keys(opc.snap).map((n) => [n, false]))
                       : { ...SNAP_PADRAO };
      opc.snapLig = true; barraEstado();
      guardarOpc(); mensagem(algum ? IDIOMA.t("Snaps todos desligados (a cota vem da superfície).") : IDIOMA.t("Snaps ligados.")); painel(); return true;
    }
    return anteriorTecla ? anteriorTecla(f, e) : false;
  };
  const anteriorFerr = window.ferramenta;
  window.ferramenta = (f) => {
    anteriorFerr(f);
    if (String(f).startsWith("cad") && f !== "cad:selecionar" && f !== "cad:base") ultimoComando = f;
    desenhando = null; passo = null; modif = null; preSel = null; largarAdquiridos(); mostrarDin();
    if (!String(f).startsWith("cad")) cursor = null;
    else { const t = ferr(); if (FERR[t]) mensagem(`${FERR[t].nome}${t === "linha" ? ` (camada ${cad.atual})` : ""}: ${FERR[t].ajuda}`); }
    if (String(f).startsWith("cad")) EXT[ferr()]?.iniciar?.();   // depois da ajuda: a ferramenta pode dizer o passo seguinte
    painel();
  };
  function aplicarRotacao(g) {
    if (!passo?.rodar || !passo.base) return;
    rodarObjetos(passo.alvos, passo.base, g);
    const n = passo.alvos.length; passo = null; gravar(); desenhar(); painel();
    mensagem(n === 1 ? IDIOMA.t("1 objeto rodado {g}°. Espaço repete o Rodar.", { g: (+g).toFixed(2).replace(".", ",") }) : IDIOMA.t("{n} objetos rodados {g}°. Espaço repete o Rodar.", { n, g: (+g).toFixed(2).replace(".", ",") }));
  }
  /* ---------------------------------------------------------------- importar linhas de um DXF */
  const entradaDXF = Object.assign(document.createElement("input"), { type: "file", accept: ".dxf", hidden: true, id: "cad-dxf-entrada" });
  document.body.appendChild(entradaDXF);
  entradaDXF.onchange = () => { const f = entradaDXF.files[0]; entradaDXF.value = ""; if (f) lerDXF(f); };
  async function lerDXF(f) {
    mensagem(IDIOMA.t("A ler {name}…", { name: f.name }));
    try {
      const buf = new Uint8Array(await f.arrayBuffer()); let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      const r = await pedir("/api/topo/dxf-ler", { nome: f.name, conteudo: btoa(bin) });
      if (!r.linhas.length && !r.textos.length) { mensagem(IDIOMA.t("{name}: não encontrei linhas nem textos que se possam importar.", { name: f.name }), true); return; }
      importacao = { nome: f.name, r, sel: new Set(r.camadas.map((c) => c.nome)), z: "dxf", textos: r.textos.length > 0, blocos: true };
      painel(); mensagem(IDIOMA.t("{name}: escolha as camadas e as opções no painel do CAD e carregue em Importar.", { name: f.name }));
    } catch (e) { mensagem(IDIOMA.t("Não foi possível ler o DXF: ") + e.message, true); }
  }
  // o desenho do DXF fica perto do projeto? (coordenadas locais ou outro sistema dão distâncias grandes)
  function distanciaAoProjeto(ext) {
    let cx = null, cy = null;
    const media = (xs, ys) => { cx = xs.reduce((a, b) => a + b, 0) / xs.length; cy = ys.reduce((a, b) => a + b, 0) / ys.length; };
    const us = [...(S.usados || [])];
    if (us.length) media(us.map((i) => S.X[i] + S.ox), us.map((i) => S.Y[i] + S.oy));
    else if (window.PONTOS?.lista?.().length) { const p = window.PONTOS.lista(); media(p.map((q) => q.e), p.map((q) => q.n)); }
    else if (cad.linhas.length) { const p = cad.linhas.flatMap((l) => l.pts); media(p.map((q) => q[0] + S.ox), p.map((q) => q[1] + S.oy)); }
    if (cx === null || !ext) return null;
    return Math.hypot((ext[0] + ext[2]) / 2 - cx, (ext[1] + ext[3]) / 2 - cy);
  }
  async function exportarKML() {
    if (!CTX?.projeto) { mensagem(IDIOMA.t("Abra um projeto primeiro."), true); return; }
    try {
      mensagem(IDIOMA.t("A preparar o KML…"));
      await gravarAgora();                        // o KML faz-se do que está gravado
      const r = await pedir(`/api/projetos/${encodeURIComponent(CTX.projeto)}/kml`, { por_grupo: true, perfis: true, curvas: true, rotulos: true, desenho: true });
      mensagem(IDIOMA.t("KML gravado, com {n} elementos do desenho: {arquivo}", { n: r.contagem.desenho, arquivo: r.pasta + "\\" + r.arquivo })
        + (r.falhas?.length ? " " + IDIOMA.t("DXF de referência que não consegui ler: {nomes}.", { nomes: r.falhas.join(", ") }) : ""));
    } catch (e) { mensagem(IDIOMA.t("Não foi possível exportar o KML: {erro}", { erro: e.message }), true); }
  }
  function importarDXF() {
    const im = importacao, r = im.r, esc = +cfgDesenho().escala || 500;
    const zDe = (x, y, z) => { if (im.z === "zero") return 0; if (im.z === "sup") { const zs = zSuperficie(x, y); return zs === zs ? zs : z; } return z; };
    let nl = 0, nt = 0; const xs = [], ys = [], usadas = new Set();
    if (im.substituir) {      // vindo do SIGEF: sai o que veio antes (camadas SIGEF_ desta importação)
      const vai = new Set(r.camadas.map((c) => c.nome).filter((n) => n.startsWith("SIGEF_")));
      cad.linhas = cad.linhas.filter((l) => !vai.has(l.camada)); cad.textos = cad.textos.filter((t) => !vai.has(t.camada));
    }
    for (const l of r.linhas) {
      if (!im.sel.has(l.camada) || (l.bloco && !im.blocos)) continue;
      const pts = l.pts.map((q) => { const x = q[0] - S.ox, y = q[1] - S.oy; xs.push(x); ys.push(y); return [x, y, zDe(x, y, q[2])]; });
      cad.linhas.push({ id: novoId(), camada: l.camada, pts, fechada: l.fechada }); nl++; usadas.add(l.camada);
    }
    if (im.textos) for (const t of r.textos) {
      if (!im.sel.has(t.camada) || (t.bloco && !im.blocos)) continue;
      const x = t.pos[0] - S.ox, y = t.pos[1] - S.oy; xs.push(x); ys.push(y);
      cad.textos.push({ id: novoId(), texto: t.texto, pos: [x, y, zDe(x, y, t.pos[2])], camada: t.camada, rot: t.rot || 0, alinhar: t.alinhar || "esquerda",
                        altura_mm: t.altura_mm ? +t.altura_mm : +((t.altura_m * 1000) / esc).toFixed(3) }); nt++; usadas.add(t.camada);
    }
    // só as camadas que receberam alguma coisa (as que já existem mantêm o seu estilo)
    for (const c of r.camadas) if (usadas.has(c.nome) && !camada(c.nome)) cad.camadas.push({ nome: c.nome, cor: c.cor, tipo: c.tipo, visivel: true });
    const nome = im.nome; importacao = null; gravar();
    if (xs.length) {   // enquadra o que entrou
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      S.cam.cx = (x0 + x1) / 2; S.cam.cy = (y0 + y1) / 2; S.cam.esc = 0.85 * Math.min(W() / Math.max(1, x1 - x0), H() / Math.max(1, y1 - y0));
    }
    desenhar(); mensagem(`${nome}: ${nl} ${nl === 1 ? IDIOMA.t("linha importada") : IDIOMA.t("linhas importadas")}${nt ? ` e ${nt} ${nt === 1 ? "texto" : "textos"}` : ""}. Ctrl+Z desfaz.`);
  }
  function htmlImportacao() {
    const im = importacao; if (!im) return "";
    const r = im.r, d = distanciaAoProjeto(r.extensao), ign = Object.entries(r.ignorados || {});
    const conta = (c) => [c.linhas ? `${c.linhas} ${c.linhas === 1 ? "linha" : "linhas"}` : "", c.textos ? `${c.textos} ${c.textos === 1 ? "texto" : "textos"}` : "", c.dos_blocos ? IDIOMA.t("{dos_blocos} dos blocos", { dos_blocos: c.dos_blocos }) : ""].filter(Boolean).join(", ");
    return `<div class="sel"><b>${IDIOMA.t("Importar {nome}", { nome: escapar(im.nome) })}</b>
      <span class="nota">${IDIOMA.t("{l} linhas, {t} textos", { l: r.linhas.length, t: r.textos.length })} · DXF ${escapar(r.versao)}${ign.length ? " · " + IDIOMA.t("não importáveis: {lista}", { lista: ign.map(([t, n]) => `${n} ${t}`).join(", ") }) : ""}${r.cortado ? " · <b>" + IDIOMA.t("desenho muito grande: vem só uma parte") + "</b>" : ""}</span>
      ${d !== null && d > 5000 ? `<span style="color:#ff8a8a">${IDIOMA.t("O desenho está a {n} km do projeto: confirme se usa o mesmo sistema de coordenadas (PT-TM06).", { n: (d / 1000).toLocaleString(IDIOMA.locale, { maximumFractionDigits: 1 }) })}</span>` : ""}
      <div style="display:flex;gap:8px;font-size:11px"><a href="#" data-imp-todas>${IDIOMA.t("todas")}</a><a href="#" data-imp-nenhuma>${IDIOMA.t("nenhuma")}</a></div>
      <div style="max-height:220px;overflow:auto;display:grid;gap:2px">${r.camadas.map((c) => `<label style="margin:0;display:flex;gap:6px;align-items:center">
        <input type="checkbox" data-imp-cam="${escapar(c.nome)}" ${im.sel.has(c.nome) ? "checked" : ""}>
        <span style="width:12px;height:12px;border-radius:2px;background:${c.cor};flex:none"></span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapar(c.nome)}${camada(c.nome) ? " <small class='nota'>" + IDIOMA.t("(já existe)") + "</small>" : ""}</span>
        <small class="nota" style="margin-left:auto;white-space:nowrap">${conta(c)}</small></label>`).join("")}</div>
      <label style="margin:0">${IDIOMA.t("Cotas Z")}<select id="imp-z"><option value="dxf" ${im.z === "dxf" ? "selected" : ""}>${IDIOMA.t("as do DXF")}</option><option value="sup" ${im.z === "sup" ? "selected" : ""} ${S.tri.length ? "" : "disabled"}>${IDIOMA.t("da superfície")}</option><option value="zero" ${im.z === "zero" ? "selected" : ""}>${IDIOMA.t("zero")}</option></select></label>
      <label style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" id="imp-txt" ${im.textos ? "checked" : ""} ${r.textos.length ? "" : "disabled"}> ${IDIOMA.t("Trazer os textos")}</label>
      ${im.sigef ? `<label style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" id="imp-subs" ${im.substituir ? "checked" : ""}> ${IDIOMA.t("Substituir o que já veio do SIGEF (as mesmas camadas SIGEF_)")}</label>`
        : `<label style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" id="imp-blc" ${im.blocos ? "checked" : ""}> ${IDIOMA.t("Trazer o conteúdo dos blocos (explodidos)")}</label>`}
      <div class="grupo-botoes"><button class="principal" id="imp-ok" ${im.sel.size ? "" : "disabled"}>${IDIOMA.t("Importar")}</button><button id="imp-x">${IDIOMA.t("Cancelar")}</button></div></div>`;
  }

  function apagar(id) {
    cad.linhas = cad.linhas.filter((l) => l.id !== id); cad.insercoes = cad.insercoes.filter((i) => i.id !== id); cad.textos = cad.textos.filter((t) => t.id !== id);
    selecao.delete(id); if (sel === id) sel = null; if (selIns === id) selIns = null; if (selTxt === id) selTxt = null; desenhar(); gravar();
  }
  // apagar um troço (Ctrl + clique): aberta -> parte-se em duas (ou encurta); fechada -> fica aberta sem esse troço
  function apagarTroco(l, seg) {
    if (l.fechada) { l.pts = [...l.pts.slice(seg + 1), ...l.pts.slice(0, seg + 1)]; l.fechada = false; l.limite = false; l.hatch = null; }
    else {
      const a = l.pts.slice(0, seg + 1), b = l.pts.slice(seg + 1), i = cad.linhas.indexOf(l), novas = [];
      if (a.length >= 2) novas.push({ ...l, pts: a }); if (b.length >= 2) novas.push({ ...l, id: novoId(), pts: b });
      cad.linhas.splice(i, 1, ...novas); if (!novas.length || novas[0].id !== l.id) sel = null;
    }
    selecao = new Set(sel ? [sel] : []); gravar(); desenhar(); mensagem(IDIOMA.t("Troço {n} apagado.", { n: seg + 1 }));
  }
  function apagarVertice(l, i) {
    if (l.pts.length <= (l.fechada ? 3 : 2)) { apagar(l.id); mensagem(IDIOMA.t("A linha ficou sem vértices suficientes e foi apagada.")); return; }
    l.pts.splice(i, 1); gravar(); desenhar(); mensagem(IDIOMA.t("Vértice {n} apagado.", { n: i + 1 }));
  }
  function inverter(l) { l.pts.reverse(); gravar(); desenhar(); mensagem(IDIOMA.t("Sentido da linha invertido.")); }
  // explodir: uma linha -> um troço por linha; uma inserção de bloco -> as suas linhas, soltas
  function explodir(id) {
    const l = linhaPorId(id), ins = insPorId(id);
    if (l) { const i = cad.linhas.indexOf(l), tr = CG.segs(l).map(([a, b]) => ({ id: novoId(), camada: l.camada, pts: [l.pts[a].slice(), l.pts[b].slice()], fechada: false }));
      cad.linhas.splice(i, 1, ...tr); return tr.length; }
    if (ins) { const ls = transformar(ins).map((q) => ({ id: novoId(), camada: q.camada, pts: q.pts, fechada: q.fechada, hatch: q.hatch || null }));
      cad.insercoes = cad.insercoes.filter((x) => x !== ins); cad.linhas.push(...ls); return ls.length; }
    return 0;
  }
  function explodirSelecao() {
    let n = 0; for (const id of [...selecao]) n += explodir(id);
    sel = null; selIns = null; selecao.clear(); gravar(); desenhar(); mensagem(n === 1 ? IDIOMA.t("Explodido: 1 linha.") : IDIOMA.t("Explodido: {n} linhas.", { n }));
  }
  // criar bloco a partir das linhas selecionadas: nome -> ponto base -> as linhas passam a bloco, inserido no ponto base
  function criarBloco() {
    const ids = [...selecao].filter((id) => linhaPorId(id)); if (!ids.length) { mensagem(IDIOMA.t("Selecione as linhas do bloco (Shift + clique para várias)."), true); return; }
    const nome = prompt(IDIOMA.t("Nome do bloco:"), `BLOCO${Object.keys(cad.blocos).length + 1}`)?.trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, "_"); if (!nome) return;
    if (cad.blocos[nome] && !confirm(IDIOMA.t("Já existe o bloco {nome}. Substituir a definição (as inserções passam a usar a nova)?", { nome }))) return;
    ferramenta("cad:base"); passo = { criarBloco: true, ids, nome };
    mensagem(IDIOMA.t("Bloco {nome}: clique no ponto base (com snap).", { nome }));
  }
  function criarBlocoCom(b) {
    const ls = passo.ids.map(linhaPorId).filter(Boolean);
    cad.blocos[passo.nome] = { linhas: ls.map((l) => ({ camada: l.camada, pts: l.pts.map((q) => [q[0] - b[0], q[1] - b[1], (q[2] ?? 0) - b[2]]), fechada: !!l.fechada, hatch: l.hatch || null })) };
    cad.linhas = cad.linhas.filter((l) => !passo.ids.includes(l.id));
    const ins = { id: novoId(), bloco: passo.nome, pos: b.slice(), rot: 0, escala: 1 };
    cad.insercoes.push(ins); opc.bloco.nome = passo.nome; guardarOpc();
    const nome = passo.nome; passo = null; ferramenta("cad");
    sel = null; selIns = ins.id; selecao = new Set([ins.id]); gravar(); desenhar();
    mensagem(ls.length === 1 ? IDIOMA.t("Bloco {nome} criado (1 linha) e inserido no ponto base. Insira mais com a ferramenta Bloco (B).", { nome }) : IDIOMA.t("Bloco {nome} criado ({n} linhas) e inserido no ponto base. Insira mais com a ferramenta Bloco (B).", { nome, n: ls.length }));
  }

  /* ---------------------------------------------------------------- linhas de quebra e limite da superfície */
  // força um segmento a ser aresta (o método do "Forçar aresta", sem recalcular as curvas a cada um); parte-o nos
  // pontos que estejam em cima dele. Devolve false se não for possível (a linha sai da superfície).
  function forcarLote(a, b) {
    if (a === b) return true;
    if (S.arestas.has(chave(a, b))) { S.fixas.add(chave(a, b)); return true; }
    const L = Math.hypot(S.X[b] - S.X[a], S.Y[b] - S.Y[a]); if (L < 1e-6) return true;
    const meio = [];
    for (const v of S.usados) {
      if (v === a || v === b) continue;
      const t = ((S.X[v] - S.X[a]) * (S.X[b] - S.X[a]) + (S.Y[v] - S.Y[a]) * (S.Y[b] - S.Y[a])) / (L * L);
      if (t > 0 && t < 1 && Math.abs(orient(a, b, v)) / L < 0.002) meio.push([t, v]);
    }
    if (meio.length) {   // um ponto em cima do segmento: força os troços
      const seq = [a, ...meio.sort((p, q) => p[0] - q[0]).map((m) => m[1]), b];
      return seq.slice(1).map((v, i) => forcarLote(seq[i], v)).every(Boolean);
    }
    const cruzaAB = (key) => { const [u, w] = deChave(key); return u !== a && u !== b && w !== a && w !== b && cruzam(a, b, u, w); };
    let fila = [...S.arestas.keys()].filter(cruzaAB), voltas = 0;
    const limite = fila.length * 30 + 100;
    while (fila.length && voltas++ < limite) {
      const key = fila.shift();
      if (!S.arestas.has(key)) continue;
      const [u, w] = deChave(key), q = quadrilatero(u, w);
      if (!q) return false;
      if (!q.convexo) { fila.push(key); continue; }
      S.fixas.delete(key);
      trocar(u, w, q); compactar(); S.arestas = new Map(); S.tri.forEach((t, i) => registar(i));
      const nova = chave(q.c, q.d);
      if (cruzaAB(nova)) fila.push(nova);
    }
    if (!S.arestas.has(chave(a, b))) return false;
    S.fixas.add(chave(a, b)); return true;
  }
  function aplicarQuebras() {
    if (!S.tri.length) { mensagem(IDIOMA.t("Abra ou crie primeiro uma superfície (separador Superfícies): as quebras aplicam-se à superfície em edição."), true); return; }
    const quebras = cad.linhas.filter((l) => l.pts.length >= 2 && (camada(l.camada)?.quebra || l.limite));
    if (!quebras.length) { mensagem(IDIOMA.t("Marque Q nas camadas que são linhas de quebra (ou uma linha fechada como limite)."), true); return; }
    guardarHistorico(true);
    // 1) vértices: o ponto da superfície que já lá está (a menos de 1 mm) ou um ponto novo, com a cota da linha
    const mapa = new Map(), k = (x, y) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`;
    for (const i of S.usados) mapa.set(k(S.X[i], S.Y[i]), i);
    let nQ = Math.max(0, ...S.pontos.map((p) => (/^Q(\d+)$/.exec(p.num) || [])[1] | 0)), novos = 0, isolados = 0;
    const idxs = quebras.map((l) => l.pts.map((p) => {
      const key = k(p[0], p[1]); if (mapa.has(key)) return mapa.get(key);
      adicionarPontos([{ num: `Q${++nQ}`, e: p[0] + S.ox, n: p[1] + S.oy, z: p[2], desc: "QUEBRA", origem: "Linha de quebra" }]);
      const i = S.pontos.length - 1, r = inserirPonto(i);
      if (r === "isolado") { isolados++; return -1; }
      novos++; mapa.set(key, i); return i;
    }));
    compactar(); S.arestas = new Map(); S.tri.forEach((t, i) => registar(i)); S.usados = new Set(S.tri.flat());
    // 2) segmentos como arestas protegidas
    let feitos = 0, falhas = 0;
    quebras.forEach((l, n) => {
      const v = idxs[n], pares = v.slice(1).map((b, i) => [v[i], b]);
      if (l.fechada && v.length >= 3) pares.push([v.at(-1), v[0]]);
      for (const [a, b] of pares) { if (a < 0 || b < 0) { falhas++; continue; } forcarLote(a, b) ? feitos++ : falhas++; }
    });
    // 3) limite: só ficam os triângulos dentro de uma linha marcada como limite
    const limites = quebras.filter((l) => l.limite && l.fechada && l.pts.length >= 3).map((l) => l.pts.map((p) => [p[0], p[1]]));
    let apagados = 0;
    if (limites.length) {
      const antes = S.tri.length;
      S.tri = S.tri.filter((t) => { const x = (S.X[t[0]] + S.X[t[1]] + S.X[t[2]]) / 3, y = (S.Y[t[0]] + S.Y[t[1]] + S.Y[t[2]]) / 3; return limites.some((pol) => dentroDe(x, y, pol)); });
      apagados = antes - S.tri.length;
      for (const key of [...S.fixas]) { const [a, b] = deChave(key); if (!S.tri.some((t) => t.includes(a) && t.includes(b))) S.fixas.delete(key); }
    }
    compactar(); reconstruir();
    mensagem(IDIOMA.t("Quebras aplicadas: {feitos} segmentos como arestas protegidas.", { feitos }) + (novos ? " " + IDIOMA.t("{novos} vértices acrescentados à superfície (QUEBRA).", { novos }) : "") +
             (apagados ? " " + IDIOMA.t("{apagados} triângulos fora do limite apagados.", { apagados }) : "") + (falhas ? " " + IDIOMA.t("{falhas} segmentos não foi possível (saem da superfície).", { falhas }) : "") +
             (isolados ? " " + IDIOMA.t("{isolados} vértices ficaram fora.", { isolados }) : "") + " " + IDIOMA.t("Ctrl+Z desfaz."), falhas > 0 || isolados > 0);
  }


  /* ---------------------------------------------------------------- painel */
  const caixa = document.getElementById("cad-painel");
  const css = document.createElement("style");
  css.textContent = `
  #cad-painel { overflow-x: hidden; }
  #cad-painel .ferrs { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 4px; margin-bottom: 6px; }
  #cad-painel .ferrs button { padding: 4px 2px; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  #cad-painel .opcoes select { max-width: 100%; } #cad-painel .opcoes input[type=number] { width: 58px; } #cad-painel .ferrs button[aria-pressed=true] { background: var(--destaque); color: #1c2126; border-color: var(--destaque); }
  #cad-painel .ferrs button small { opacity: .7; margin-left: 3px; }
  #cad-painel .opcoes { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; font-size: 12px; margin: 0 0 6px; }
  #cad-painel .opcoes input[type=number] { width: 62px; } #cad-painel .snaps { display: flex; flex-wrap: wrap; gap: 3px 10px; font-size: 12px; margin: 0 0 8px; }
  #cad-painel .snaps label { margin: 0; display: flex; gap: 4px; align-items: center; }
  #cad-painel .cam { display: grid; grid-template-columns: 14px 14px 22px minmax(0, 1fr); gap: 3px 5px; align-items: center; padding: 5px 0; border-bottom: 1px solid var(--linha); font-size: 12px; }
  #cad-painel .cam .l2 { grid-column: 3 / 5; display: flex; justify-content: space-between; align-items: center; gap: 4px; }
  #cad-painel .cam .l2 select { width: 100px; } #cad-painel .cam .l2 span { display: flex; gap: 2px; }
  #cad-painel .cam input[type=color] { width: 20px; height: 20px; padding: 0; border: 1px solid #3a434b; background: none; }
  #cad-painel .cam input[type=radio], #cad-painel .cam input[type=checkbox] { margin: 0; }
  #cad-painel .cam select { font-size: 11px; padding: 1px 2px; } #cad-painel .cam small { color: var(--suave); }
  #cad-painel .cam button { padding: 0 4px; font-size: 11px; } #cad-painel .cam button[aria-pressed=true] { color: var(--destaque); border-color: var(--destaque); }

  #cad-painel .cam b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: inline-block; max-width: 100%; vertical-align: bottom; }
  #cad-painel .sel { border: 1px solid var(--destaque); border-radius: 6px; padding: 8px; margin: 10px 0; font-size: 12px; display: grid; gap: 6px; }`;
  document.head.appendChild(css);
  const NOMES_SNAP = { ponto: IDIOMA.t("Ponto"), vertice: IDIOMA.t("Extremidade/vértice"), meio: IDIOMA.t("Meio"), intersecao: IDIOMA.t("Interseção"), perpendicular: IDIOMA.t("Perpendicular"), proximo: IDIOMA.t("Mais próximo"),
                       centro: IDIOMA.t("Centro"), quadrante: IDIOMA.t("Quadrante"), tangente: IDIOMA.t("Tangente"), prolongamento: IDIOMA.t("Prolongamento"), paralelo: IDIOMA.t("Paralelo") };
  function painel() {
    if (!caixa) return;
    const l = linhaPorId(sel), t = emCad() ? ferr() : null;
    caixa.innerHTML = `
      <div class="ferrs">${Object.entries(FERR).filter(([, d]) => !d.oculto).map(([n, d]) => `<button data-ferr-cad="${n}" aria-pressed="${t === n}" title="${escapar(d.ajuda)}">${d.nome}<small>${d.tecla.toUpperCase()}</small></button>`).join("")}</div>
      ${t === "offset" ? `<div class="opcoes">${IDIOMA.t("Distância")} <input type="number" id="cad-off" step="0.05" min="0" value="${opc.offset}"> m</div>` : ""}
      ${t === "escala" ? `<div class="opcoes">${IDIOMA.t("Fator")} <input type="number" id="cad-escf" step="0.1" min="0.001" value="${opc.escalaF}"> <span class="nota">${IDIOMA.t("(2 = o dobro; 0,5 = metade)")}</span></div>` : ""}
      ${t === "espelhar" ? `<div class="opcoes"><label style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" id="cad-espap" ${opc.espelharApagar ? "checked" : ""}> ${IDIOMA.t("Apagar o original")}</label></div>` : ""}
      ${t === "linha" ? `<div class="opcoes"><label style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" id="cad-ortho" ${opc.ortho ? "checked" : ""}> ${IDIOMA.t("Ortho (F8)")}</label>
        Próximo vértice: <input type="number" id="cad-dist" step="0.01" min="0" placeholder="dist." value="${opc.dist}" style="width:70px"> m a
        <input type="number" id="cad-az" step="0.0001" placeholder="${IDIOMA.t("azim.")}" value="${opc.az}" style="width:70px"> ° <button id="cad-vert" title="${IDIOMA.t("Acrescenta um vértice à distância e no azimute (graus, a partir do Norte, no sentido dos ponteiros) do último")}">${IDIOMA.t("Acrescentar")}</button></div>` : ""}
      ${t === "fillet" ? `<div class="opcoes">${IDIOMA.t("Raio")} <input type="number" id="cad-raio" step="0.1" min="0" value="${opc.raio}"> m <span class="nota">${IDIOMA.t("(0 = canto)")}</span></div>` : ""}
      ${t === "bloco" ? `<div class="opcoes">${IDIOMA.t("Bloco")} <select id="cad-bnome">${(() => {
          const proj = Object.keys(cad.blocos), bib = Object.keys(blocosBib()).filter((n) => !cad.blocos[n]), op = (n) => `<option ${n === opc.bloco.nome ? "selected" : ""}>${escapar(n)}</option>`;
          return (proj.length ? `<optgroup label="${IDIOMA.t("Do projeto")}">${proj.map(op).join("")}</optgroup>` : "") + (bib.length ? `<optgroup label="${IDIOMA.t("Da biblioteca")}">${bib.map(op).join("")}</optgroup>` : "") || "<option value=''>" + IDIOMA.t("(sem blocos)") + "</option>"; })()}</select>
        ${IDIOMA.t("Rotação")} <input type="number" id="cad-brot" step="5" value="${opc.bloco.rot}"> ° ${IDIOMA.t("Escala")} <input type="number" id="cad-besc" step="0.1" min="0.01" value="${opc.bloco.escala}"></div>` : ""}
      ${t === "texto" ? `<div class="opcoes">${IDIOMA.t("Altura")} <input type="number" id="cad-th" step="0.1" min="0.1" value="${opc.texto.altura ?? cfgDesenho().altura_texto_mm ?? 2}"> mm
        ${IDIOMA.t("Rotação")} <input type="number" id="cad-tr" step="5" value="${opc.texto.rot}"> °
        <select id="cad-ta"><option value="esquerda" ${opc.texto.alinhar !== "centro" ? "selected" : ""}>${IDIOMA.t("à esquerda")}</option><option value="centro" ${opc.texto.alinhar === "centro" ? "selected" : ""}>${IDIOMA.t("ao centro")}</option></select></div>` : ""}
      ${t === "rodar" ? `<div class="opcoes">${IDIOMA.t("Ângulo")} <input type="number" id="cad-rg" step="1" value="${opc.rotacao}"> ° <button id="cad-rap" ${passo?.base ? "" : "disabled"} title="${IDIOMA.t("Rodar este ângulo (Enter)")}">${IDIOMA.t("Aplicar")}</button>
        <span class="nota">${passo?.base ? IDIOMA.t("ou clique para dar o ângulo com o rato") : passo?.rodar ? IDIOMA.t("clique no ponto base") : IDIOMA.t("clique no objeto (ou selecione antes)")}</span></div>` : ""}
      ${t === "hatch" ? `<div class="opcoes">${IDIOMA.t("Padrão")} <select id="cad-hpad"><option value="diagonal">${IDIOMA.t("Diagonal")}</option><option value="cruzado">${IDIOMA.t("Cruzado")}</option><option value="solido">${IDIOMA.t("Sólido")}</option></select>
        ${IDIOMA.t("Cor")} <input type="color" id="cad-hcor" value="${opc.hatch.cor || "#e6e8ea"}"><label style="margin:0;display:flex;gap:4px;align-items:center"><input type="checkbox" id="cad-hcam" ${opc.hatch.cor ? "" : "checked"}> ${IDIOMA.t("da camada")}</label></div>` : ""}
      ${t && EXT[t]?.painel ? `<div class="opcoes">${EXT[t].painel()}</div>` : ""}
      <p class="nota" style="margin:0 0 6px">${t && FERR[t] ? escapar(FERR[t].ajuda) : IDIOMA.t("Escolha uma ferramenta (ou tecla L para desenhar). Esc cancela; Delete apaga a linha selecionada.")}</p>
      <div class="snaps">${Object.entries(NOMES_SNAP).map(([n, r]) => `<label><input type="checkbox" data-snap="${n}" ${opc.snap[n] ? "checked" : ""}> ${r}</label>`).join("")}</div>
      <div class="grupo-botoes" style="margin-bottom:6px"><button id="cad-dxf-imp" title="${IDIOMA.t("Trazer linhas, arcos, círculos, splines e textos de um DXF (ZWCAD, AutoCAD, Civil 3D)")}">${IDIOMA.t("Importar DXF…")}</button><button id="cad-dxf" title="${IDIOMA.t("DXF da planta, com as linhas; sem superfície, só o desenho")}">${IDIOMA.t("Exportar DXF")}</button><button id="cad-kml" title="${IDIOMA.t("O desenho, os pontos, os perfis e as curvas do projeto, para abrir no Google Earth")}">${IDIOMA.t("Exportar KML")}</button>${t ? `<button id="cad-sair">${IDIOMA.t("Sair do CAD")}</button>` : ""}</div>
      ${htmlImportacao()}
      ${l ? `<div class="sel"><b>${IDIOMA.t("Linha selecionada")}</b>
        <span>${IDIOMA.t("{n} vértices", { n: l.pts.length })} · ${comp(l.fechada ? [...l.pts, l.pts[0]] : l.pts).toFixed(2)} m${l.fechada ? " · " + IDIOMA.t("fechada") : ""} · ${IDIOMA.t("cotas {a} a {b}", { a: Math.min(...l.pts.map((p) => p[2] ?? 0)).toFixed(2), b: Math.max(...l.pts.map((p) => p[2] ?? 0)).toFixed(2) })}</span>
        <label style="margin:0">${IDIOMA.t("Camada")}<select id="cad-sel-cam">${cad.camadas.map((c) => `<option ${c.nome === l.camada ? "selected" : ""}>${escapar(c.nome)}</option>`).join("")}</select></label>
        <label style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" id="cad-sel-limite" ${l.limite ? "checked" : ""} ${l.fechada ? "" : "disabled"}>
          ${l.fechada ? IDIOMA.t("Limite da superfície (apaga os triângulos de fora)") : IDIOMA.t("Limite da superfície (só linhas fechadas)")}</label>
        <div class="grupo-botoes"><button id="cad-sel-fechar">${l.fechada ? IDIOMA.t("Abrir") : IDIOMA.t("Fechar")}</button><button id="cad-sel-inv" title="${IDIOMA.t("Inverter o sentido da linha")}">${IDIOMA.t("Inverter")}</button>
          <button id="cad-sel-exp" title="${IDIOMA.t("Cada troço passa a ser uma linha")}">${IDIOMA.t("Explodir")}</button><button id="cad-sel-bloco" title="${IDIOMA.t("Fazer um bloco com esta linha")}">${IDIOMA.t("Criar bloco")}</button>
          <button class="perigo" id="cad-sel-apagar">${IDIOMA.t("Apagar")}</button></div>
        <details ${l.pts.length <= 12 ? "open" : ""}><summary style="cursor:pointer">${IDIOMA.t("Vértices (E, N, Z editáveis)")}</summary>
          <div style="max-height:240px;overflow:auto"><table style="width:100%;font-size:11px"><thead><tr><th>#</th><th>E</th><th>N</th><th>Z</th><th></th></tr></thead><tbody>
          ${l.pts.slice(0, 400).map((q, i) => `<tr><td>${i + 1}</td>${[0, 1, 2].map((k) => `<td><input data-vx="${i}:${k}" value="${((q[k] ?? 0) + (k === 0 ? S.ox : k === 1 ? S.oy : 0)).toFixed(3)}" style="width:100%;font-size:11px;padding:1px 3px"></td>`).join("")}
            <td><button class="x" data-vdel="${i}" title="${IDIOMA.t("Apagar o vértice")}" style="padding:0 4px">✕</button></td></tr>`).join("")}</tbody></table></div></details></div>` : ""}
      ${selecao.size > 1 ? `<div class="sel"><b>${IDIOMA.t("{size} objetos selecionados", { size: selecao.size })}</b><span class="nota">${IDIOMA.t("Shift + clique junta ou tira; Esc limpa.")}</span>
        <div class="grupo-botoes"><button id="cad-mul-bloco">${IDIOMA.t("Criar bloco")}</button><button id="cad-mul-exp">${IDIOMA.t("Explodir")}</button><button class="perigo" id="cad-mul-apagar">${IDIOMA.t("Apagar")}</button></div></div>` : ""}
      ${(() => { const tx = txtPorId(selTxt); return tx && selecao.size <= 1 ? `<div class="sel"><b>${IDIOMA.t("Texto selecionado")}</b>
        <textarea id="cad-tx-t" rows="2" style="width:100%;font:inherit">${escapar(tx.texto)}</textarea>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px">
          <label style="margin:0">${IDIOMA.t("Altura (mm)")}<input id="cad-tx-h" type="number" step="0.1" min="0.1" value="${alturaMm(tx)}"></label>
          <label style="margin:0">${IDIOMA.t("Rotação (°)")}<input id="cad-tx-r" type="number" step="5" value="${+tx.rot || 0}"></label>
          <label style="margin:0">${IDIOMA.t("Camada")}<select id="cad-tx-c">${cad.camadas.map((c) => `<option ${c.nome === tx.camada ? "selected" : ""}>${escapar(c.nome)}</option>`).join("")}</select></label>
          <label style="margin:0">${IDIOMA.t("Alinhar")}<select id="cad-tx-a"><option value="esquerda" ${tx.alinhar !== "centro" ? "selected" : ""}>${IDIOMA.t("à esquerda")}</option><option value="centro" ${tx.alinhar === "centro" ? "selected" : ""}>${IDIOMA.t("ao centro")}</option></select></label></div>
        <div class="grupo-botoes"><button class="perigo" id="cad-tx-apagar">${IDIOMA.t("Apagar")}</button></div></div>` : ""; })()}
      ${(() => { const ins = insPorId(selIns); return ins && selecao.size <= 1 ? `<div class="sel"><b>${IDIOMA.t("Bloco {bloco}", { bloco: escapar(ins.bloco) })}</b>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:4px">${[["E", 0, S.ox], ["N", 1, S.oy], ["Z", 2, 0]].map(([r, k, o]) => `<label style="margin:0">${r}<input data-ipos="${k}" value="${(ins.pos[k] + o).toFixed(3)}"></label>`).join("")}
          <label style="margin:0">${IDIOMA.t("Rotação (°)")}<input id="cad-irot" value="${ins.rot}"></label><label style="margin:0">${IDIOMA.t("Escala")}<input id="cad-iesc" value="${ins.escala}"></label></div>
        <div class="grupo-botoes"><button id="cad-ins-exp" title="${IDIOMA.t("As linhas do bloco ficam soltas")}">${IDIOMA.t("Explodir")}</button><button class="perigo" id="cad-ins-apagar">${IDIOMA.t("Apagar")}</button></div></div>` : ""; })()}
      <h3 style="margin:10px 0 4px;font-size:13px;display:flex;justify-content:space-between;align-items:center;gap:6px">
        <span>${IDIOMA.t("Camadas")} <small class="nota">${IDIOMA.t("(○ = atual · Q = quebra · 📚 = da Biblioteca)")}</small></span>
        ${cad.camadas.some((c) => daBib(c.nome)) ? `<button id="cad-cam-bib" style="font-size:11px;padding:1px 6px" title="${IDIOMA.t("As camadas com o mesmo nome de uma camada da Biblioteca voltam a ter a cor e o tipo de linha de lá")}">${IDIOMA.t("Estilos da Biblioteca")}</button>` : ""}</h3>
      <label style="display:flex;gap:6px;align-items:center;margin:0 0 4px" title="${IDIOMA.t("Escala do tipo de linha (LTSCALE): estica ou encolhe os tracejados, no ecrã e no DXF")}">${IDIOMA.t("Escala do tipo de linha")}<input type="number" id="cad-ltscale" step="0.1" min="0.01" value="${+cad.ltscale > 0 ? +cad.ltscale : 1}" style="width:70px"></label>
      ${cad.camadas.map((c, i) => {
        const n = cad.linhas.filter((x) => x.camada === c.nome).length;
        return `<div class="cam"><input type="radio" name="cad-atual" data-atual="${i}" ${c.nome === cad.atual ? "checked" : ""} title="${IDIOMA.t("Desenhar nesta camada")}">
          <input type="checkbox" data-vis="${i}" ${c.visivel !== false ? "checked" : ""} title="${IDIOMA.t("Mostrar")}">
          <input type="color" data-cor="${i}" value="${c.cor}" title="${IDIOMA.t("Cor")}">
          <span><b>${escapar(c.nome)}</b>${daBib(c.nome) ? ' <small title="' + IDIOMA.t("Camada da Biblioteca") + '">📚</small>' : ""} <small>${n === 1 ? IDIOMA.t("1 linha") : IDIOMA.t("{n} linhas", { n })}</small></span>
          <div class="l2"><select data-tipo="${i}"><option value="continua" ${c.tipo !== "tracejada" ? "selected" : ""}>${IDIOMA.t("Contínua")}</option><option value="tracejada" ${c.tipo === "tracejada" ? "selected" : ""}>${IDIOMA.t("Tracejada")}</option></select>
          <select data-esp="${i}" title="${IDIOMA.t("Espessura da linha (mm) — no DXF e com ESP ligado na barra de estado")}"><option value="">${IDIOMA.t("Esp. —")}</option>${ESPESSURAS.map((v) => `<option value="${v}" ${+c.espessura === v ? "selected" : ""}>${String(v).replace(".", ",")} mm</option>`).join("")}</select>
          <span><button data-q="${i}" aria-pressed="${!!c.quebra}" title="${IDIOMA.t("Linhas de quebra: a superfície respeita as linhas desta camada")}">Q</button><button data-nome="${i}" title="${IDIOMA.t("Mudar o nome")}">✎</button><button class="x" data-tira="${i}" title="${IDIOMA.t("Tirar a camada")}" ${n ? "disabled" : ""}>✕</button></span></div></div>`;
      }).join("")}
      ${novaCamada ? (() => { const livres = camadasBib().filter((c) => !camada(c.nome)); return `<div class="sel"><b>${IDIOMA.t("Camada nova")}</b>
        ${livres.length ? `<label style="margin:0">${IDIOMA.t("Da Biblioteca")}<select id="cad-nc-bib" size="${Math.min(8, livres.length + 1)}" style="width:100%">
          ${livres.map((c) => `<option value="${escapar(c.nome)}" style="color:${escapar(c.cor)}">● ${escapar(c.nome)}${c.tipo === "tracejada" ? IDIOMA.t(" (tracejada)") : ""}${c.descricao ? ` — ${escapar(c.descricao)}` : ""}</option>`).join("")}</select></label>` : `<span class="nota">${IDIOMA.t("Todas as camadas da Biblioteca já estão no projeto.")}</span>`}
        <label style="margin:0">${IDIOMA.t("Ou só deste projeto, com o nome")}<input id="cad-nc-nome" placeholder="${IDIOMA.t("ex.: BORDO_ESTRADA")}"></label>
        <div class="grupo-botoes"><button class="principal" id="cad-nc-ok">${IDIOMA.t("Acrescentar")}</button><button id="cad-nc-x">${IDIOMA.t("Cancelar")}</button></div></div>`; })()
        : `<div class="grupo-botoes" style="margin-top:6px"><button id="cad-mais">${IDIOMA.t("+ Camada")}</button></div>`}
      <h3 style="margin:12px 0 4px;font-size:13px">${IDIOMA.t("Blocos")}</h3><style>#cad-painel .blc { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 4px; align-items: center; padding: 4px 0; border-bottom: 1px solid var(--linha); font-size: 12px; } #cad-painel .blc button { padding: 0 5px; font-size: 11px; } #cad-painel .blc small { color: var(--suave); }</style>
      <p class="nota" style="margin:0 0 4px"><b>${IDIOMA.t("Do projeto")}</b></p>
      ${Object.keys(cad.blocos).length ? Object.entries(cad.blocos).map(([n, b]) => { const k = cad.insercoes.filter((i) => i.bloco === n).length, naBib = !!blocosBib()[n];
        return `<div class="blc"><span><b>${escapar(n)}</b> <small>${b.linhas.length} ${b.linhas.length === 1 ? "linha" : "linhas"} · ${k} ${k === 1 ? IDIOMA.t("inserção") : IDIOMA.t("inserções")}${b.origem === "biblioteca" ? IDIOMA.t(" · da biblioteca") : ""}</small></span>
          <span><button data-binserir="${escapar(n)}">${IDIOMA.t("Inserir")}</button>${b.origem === "biblioteca" ? "" : `<button data-bbib="${escapar(n)}" title="${naBib ? IDIOMA.t("Já está na biblioteca: clique para a atualizar com esta versão") : IDIOMA.t("Guardar na biblioteca (fica disponível em todos os projetos e nos estilos de ponto)")}">${naBib ? "📚✓" : "📚"}</button>`}
            <button class="x" data-btira="${escapar(n)}" ${k ? "disabled" : ""} title="${IDIOMA.t("Tirar a definição (só sem inserções)")}">✕</button></span></div>`; }).join("")
        : `<p class="nota" style="margin:0">${IDIOMA.t("Selecione linhas (Shift + clique para várias) e use “Criar bloco”: nome, ponto base, e as linhas passam a bloco.")}</p>`}
      ${(() => { const bib = Object.entries(blocosBib()).filter(([n]) => !cad.blocos[n]); return bib.length ? `<p class="nota" style="margin:8px 0 4px"><b>${IDIOMA.t("Da biblioteca")}</b> ${IDIOMA.t("(todos os projetos)")}</p>` +
        bib.map(([n, b]) => `<div class="blc"><span><b>${escapar(n)}</b> <small>${escapar(b.descricao || (b.unidades === "papel_mm" ? IDIOMA.t("em mm de papel") : IDIOMA.t("em metros")))}</small></span>
          <span><button data-binserir="${escapar(n)}" title="${IDIOMA.t("Copia-o para o projeto e insere")}">${IDIOMA.t("Inserir")}</button></span></div>`).join("") : ""; })()}
      <h3 style="margin:12px 0 4px;font-size:13px">${IDIOMA.t("Linhas de quebra e limite")}</h3>
      <p class="nota" style="margin:0 0 6px">${(() => { const q = cad.linhas.filter((x) => camada(x.camada)?.quebra).length, lm = cad.linhas.filter((x) => x.limite && x.fechada).length;
        const tq = q === 1 ? IDIOMA.t("1 linha de quebra") : IDIOMA.t("{n} linhas de quebra", { n: q });
        return lm ? IDIOMA.t("{quebras} e {limites}.", { quebras: tq, limites: lm === 1 ? IDIOMA.t("1 limite") : IDIOMA.t("{n} limites", { n: lm }) }) : tq + "."; })()}
        Os vértices entram na superfície em edição (com a cota da linha) e cada segmento passa a aresta protegida; fora do limite os triângulos apagam-se.
        “Triangular de novo” descarta tudo: volte a aplicar.</p>
      <div class="grupo-botoes"><button class="principal" id="cad-quebras" ${S.tri.length ? "" : "disabled"}>${IDIOMA.t("Aplicar à superfície em edição")}</button></div>
      <p class="nota">${cad.linhas.length === 1 ? IDIOMA.t("1 linha no desenho. Ficam guardadas com a obra (com ou sem superfície) e saem no DXF da planta (polilinhas 3D e hatch).") : IDIOMA.t("{n} linhas no desenho. Ficam guardadas com a obra (com ou sem superfície) e saem no DXF da planta (polilinhas 3D e hatch).", { n: cad.linhas.length })}</p>`;
    ligar();
  }
  function ligar() {
    const $c = (s) => caixa.querySelector(s);
    caixa.querySelectorAll("[data-ferr-cad]").forEach((b) => b.onclick = () => { const n = b.dataset.ferrCad; ferramenta(emCad() && ferr() === n && n !== "selecionar" ? "cad:selecionar" : (n === "linha" ? "cad" : "cad:" + n)); });
    $c("#cad-dxf").onclick = () => $("#btn-exportar").click();
    $c("#cad-kml").onclick = exportarKML;
    $c("#cad-dxf-imp").onclick = () => entradaDXF.click();
    if (importacao) {
      const im = importacao;
      caixa.querySelectorAll("[data-imp-cam]").forEach((x) => x.onchange = () => { x.checked ? im.sel.add(x.dataset.impCam) : im.sel.delete(x.dataset.impCam); $c("#imp-ok").disabled = !im.sel.size; });
      $c("[data-imp-todas]").onclick = (e) => { e.preventDefault(); im.sel = new Set(im.r.camadas.map((c) => c.nome)); painel(); };
      $c("[data-imp-nenhuma]").onclick = (e) => { e.preventDefault(); im.sel.clear(); painel(); };
      $c("#imp-z").onchange = (e) => { im.z = e.target.value; };
      $c("#imp-txt").onchange = (e) => { im.textos = e.target.checked; };
      const blc = $c("#imp-blc"); if (blc) blc.onchange = (e) => { im.blocos = e.target.checked; };
      const subs = $c("#imp-subs"); if (subs) subs.onchange = (e) => { im.substituir = e.target.checked; };
      $c("#imp-ok").onclick = importarDXF;
      $c("#imp-x").onclick = () => { importacao = null; painel(); mensagem(IDIOMA.t("Importação cancelada.")); };
    }
    const sair = $c("#cad-sair"); if (sair) sair.onclick = () => ferramenta("mover");
    const off = $c("#cad-off"); if (off) off.onchange = () => { opc.offset = +off.value; guardarOpc(); };
    const rai = $c("#cad-raio"); if (rai) rai.onchange = () => { opc.raio = +rai.value; guardarOpc(); };
    const esf = $c("#cad-escf"); if (esf) esf.onchange = () => { opc.escalaF = +esf.value; guardarOpc(); };
    const esa = $c("#cad-espap"); if (esa) esa.onchange = () => { opc.espelharApagar = esa.checked; guardarOpc(); };
    const orc = $c("#cad-ortho"); if (orc) orc.onchange = () => { opc.ortho = orc.checked; if (opc.ortho) opc.polar = false; guardarOpc(); barraEstado(); desenhar(); };
    const dv = $c("#cad-dist"), av = $c("#cad-az");
    if (dv) { dv.onchange = () => { opc.dist = dv.value; }; av.onchange = () => { opc.az = av.value; }; }
    const bv = $c("#cad-vert"); if (bv) bv.onclick = () => {
      opc.dist = dv.value; opc.az = av.value; const d = parseFloat(String(dv.value).replace(",", ".")), az = parseFloat(String(av.value).replace(",", "."));
      if (!desenhando?.pts.length) { mensagem(IDIOMA.t("Comece a polilinha com um clique; depois escreva a distância e o azimute do vértice seguinte."), true); return; }
      if (!(d > 0) || !isFinite(az)) { mensagem(IDIOMA.t("Escreva a distância (m) e o azimute (°, a partir do Norte)."), true); return; }
      const u = desenhando.pts[desenhando.pts.length - 1], g = (az * Math.PI) / 180;
      desenhando.pts.push([u[0] + d * Math.sin(g), u[1] + d * Math.cos(g), u[2] ?? 0]);
      mensagem(IDIOMA.t("Vértice a {locale} m, azimute {locale2}°. Outro, clique, ou Enter termina.", { locale: d.toLocaleString(IDIOMA.locale), locale2: az.toLocaleString(IDIOMA.locale) })); desenhar();
    };
    const hp = $c("#cad-hpad"); if (hp) { hp.value = opc.hatch.padrao; hp.onchange = () => { opc.hatch.padrao = hp.value; guardarOpc(); }; }
    const hc = $c("#cad-hcor"), hcam = $c("#cad-hcam");
    if (hc) { hc.onchange = () => { opc.hatch.cor = hc.value; hcam.checked = false; guardarOpc(); }; hcam.onchange = () => { opc.hatch.cor = hcam.checked ? "" : hc.value; guardarOpc(); }; }
    caixa.querySelectorAll("[data-snap]").forEach((x) => x.onchange = () => { opc.snap[x.dataset.snap] = x.checked; guardarOpc(); });
    { const tf = emCad() ? ferr() : null; if (tf && EXT[tf]?.ligar) EXT[tf].ligar(caixa); }
    const bn = $c("#cad-bnome"); if (bn) bn.onchange = () => { opc.bloco.nome = bn.value; guardarOpc(); };
    const br = $c("#cad-brot"); if (br) br.onchange = () => { opc.bloco.rot = +br.value || 0; guardarOpc(); };
    const be = $c("#cad-besc"); if (be) be.onchange = () => { opc.bloco.escala = +be.value || 1; guardarOpc(); };
    caixa.querySelectorAll("[data-binserir]").forEach((b) => b.onclick = () => { opc.bloco.nome = b.dataset.binserir; guardarOpc(); ferramenta("cad:bloco"); });
    caixa.querySelectorAll("[data-bbib]").forEach((b) => b.onclick = () => guardarNaBiblioteca(b.dataset.bbib));
    caixa.querySelectorAll("[data-btira]").forEach((b) => b.onclick = () => { delete cad.blocos[b.dataset.btira]; gravar(); });
    const mb = $c("#cad-mul-bloco"); if (mb) mb.onclick = criarBloco;
    const me = $c("#cad-mul-exp"); if (me) me.onclick = explodirSelecao;
    const ma = $c("#cad-mul-apagar"); if (ma) ma.onclick = () => { for (const id of [...selecao]) apagar(id); };
    const th = $c("#cad-th"); if (th) th.onchange = () => { opc.texto.altura = +th.value || null; guardarOpc(); };
    const tr = $c("#cad-tr"); if (tr) tr.onchange = () => { opc.texto.rot = +tr.value || 0; guardarOpc(); };
    const ta = $c("#cad-ta"); if (ta) ta.onchange = () => { opc.texto.alinhar = ta.value; guardarOpc(); };
    const rg = $c("#cad-rg"); if (rg) { rg.onchange = () => { opc.rotacao = +rg.value || 0; guardarOpc(); };
      rg.onkeydown = (e) => { if (e.key === "Enter") { opc.rotacao = +rg.value || 0; guardarOpc(); aplicarRotacao(opc.rotacao); } }; }
    const rap = $c("#cad-rap"); if (rap) rap.onclick = () => { opc.rotacao = +$c("#cad-rg").value || 0; guardarOpc(); aplicarRotacao(opc.rotacao); };
    const tx = txtPorId(selTxt);
    if (tx && $c("#cad-tx-t")) {
      $c("#cad-tx-t").onchange = (e) => { if (e.target.value.trim()) { tx.texto = e.target.value; gravar(); desenhar(); } };
      $c("#cad-tx-h").onchange = (e) => { tx.altura_mm = Math.max(0.1, +e.target.value || alturaMm(tx)); gravar(); desenhar(); };
      $c("#cad-tx-r").onchange = (e) => { tx.rot = +e.target.value || 0; gravar(); desenhar(); };
      $c("#cad-tx-c").onchange = (e) => { tx.camada = e.target.value; gravar(); desenhar(); };
      $c("#cad-tx-a").onchange = (e) => { tx.alinhar = e.target.value; gravar(); desenhar(); };
      $c("#cad-tx-apagar").onclick = () => { apagar(tx.id); mensagem(IDIOMA.t("Texto apagado.")); };
    }
    const ins = insPorId(selIns);
    if (ins && $c("#cad-irot")) {
      caixa.querySelectorAll("[data-ipos]").forEach((x) => x.onchange = () => { const k = +x.dataset.ipos, v = parseFloat(x.value.replace(",", ".")); if (isFinite(v)) { ins.pos[k] = v - (k === 0 ? S.ox : k === 1 ? S.oy : 0); gravar(); desenhar(); } });
      $c("#cad-irot").onchange = (e) => { ins.rot = parseFloat(e.target.value.replace(",", ".")) || 0; gravar(); desenhar(); };
      $c("#cad-iesc").onchange = (e) => { ins.escala = parseFloat(e.target.value.replace(",", ".")) || 1; gravar(); desenhar(); };
      $c("#cad-ins-exp").onclick = explodirSelecao;
      $c("#cad-ins-apagar").onclick = () => apagar(ins.id);
    }
    const l = linhaPorId(sel);
    if (l) {
      $c("#cad-sel-inv").onclick = () => inverter(l);
      $c("#cad-sel-exp").onclick = () => { selecao = new Set([l.id]); explodirSelecao(); };
      $c("#cad-sel-bloco").onclick = () => { selecao = new Set([l.id]); criarBloco(); };
      caixa.querySelectorAll("[data-vx]").forEach((x) => x.onchange = () => {
        const [i, k] = x.dataset.vx.split(":").map(Number), v = parseFloat(x.value.replace(",", "."));
        if (!isFinite(v)) return; l.pts[i][k] = v - (k === 0 ? S.ox : k === 1 ? S.oy : 0); gravar(); desenhar();
      });
      caixa.querySelectorAll("[data-vdel]").forEach((b) => b.onclick = () => apagarVertice(l, +b.dataset.vdel));
      $c("#cad-sel-cam").onchange = (e) => { l.camada = e.target.value; desenhar(); gravar(); };
      $c("#cad-sel-fechar").onclick = () => { if (!l.fechada && l.pts.length < 3) { mensagem(IDIOMA.t("Para fechar são precisos 3 vértices."), true); return; } l.fechada = !l.fechada; if (!l.fechada) { l.limite = false; l.hatch = null; } desenhar(); gravar(); };
      $c("#cad-sel-apagar").onclick = () => { apagar(l.id); mensagem(IDIOMA.t("Linha apagada.")); };
      $c("#cad-sel-limite").onchange = (e) => { l.limite = e.target.checked; desenhar(); gravar(); };
    }
    caixa.querySelectorAll("[data-atual]").forEach((x) => x.onchange = () => { cad.atual = cad.camadas[+x.dataset.atual].nome; gravar(); });
    caixa.querySelectorAll("[data-vis]").forEach((x) => x.onchange = () => { cad.camadas[+x.dataset.vis].visivel = x.checked; desenhar(); gravar(); });
    caixa.querySelectorAll("[data-cor]").forEach((x) => x.onchange = () => { cad.camadas[+x.dataset.cor].cor = x.value; desenhar(); gravar(); });
    caixa.querySelectorAll("[data-tipo]").forEach((x) => x.onchange = () => { cad.camadas[+x.dataset.tipo].tipo = x.value; desenhar(); gravar(); });
    caixa.querySelectorAll("[data-esp]").forEach((x) => x.onchange = () => { const c = cad.camadas[+x.dataset.esp]; if (x.value) c.espessura = +x.value; else delete c.espessura; desenhar(); gravar(); });
    const lts = $c("#cad-ltscale"); if (lts) lts.onchange = () => { const v = +String(lts.value).replace(",", "."); if (v > 0) cad.ltscale = v; else delete cad.ltscale; desenhar(); gravar(); mensagem(IDIOMA.t("Escala do tipo de linha: {n} (tracejados no ecrã e no DXF).", { n: cad.ltscale || 1 })); };
    caixa.querySelectorAll("[data-q]").forEach((b) => b.onclick = () => { const c = cad.camadas[+b.dataset.q]; c.quebra = !c.quebra; gravar(); });
    $c("#cad-quebras").onclick = aplicarQuebras;
    caixa.querySelectorAll("[data-nome]").forEach((b) => b.onclick = () => {
      const c = cad.camadas[+b.dataset.nome], n = prompt(IDIOMA.t("Nome da camada (no DXF):"), c.nome)?.trim().toUpperCase();
      if (!n || n === c.nome) return;
      if (camada(n)) { mensagem(IDIOMA.t("Já existe uma camada com esse nome."), true); return; }
      for (const x of cad.linhas) if (x.camada === c.nome) x.camada = n;
      if (cad.atual === c.nome) cad.atual = n;
      c.nome = n; desenhar(); gravar();
    });
    caixa.querySelectorAll("[data-tira]").forEach((b) => b.onclick = () => {
      const c = cad.camadas[+b.dataset.tira]; cad.camadas.splice(+b.dataset.tira, 1);
      if (cad.atual === c.nome) cad.atual = cad.camadas[0]?.nome || "0"; gravar();
    });
    const mais = $c("#cad-mais"); if (mais) mais.onclick = () => { novaCamada = true; painel(); };
    const cb = $c("#cad-cam-bib"); if (cb) cb.onclick = () => {
      let k = 0; for (const c of cad.camadas) { const b = daBib(c.nome); if (b) { c.cor = b.cor; c.tipo = b.tipo; k++; } }
      gravar(); desenhar(); mensagem(k === 1 ? IDIOMA.t("1 camada voltou aos estilos da Biblioteca.") : IDIOMA.t("{n} camadas voltaram aos estilos da Biblioteca.", { n: k }));
    };
    if (novaCamada) {
      const sb = $c("#cad-nc-bib"), nm = $c("#cad-nc-nome");
      if (sb) sb.onchange = () => { nm.value = ""; };
      nm.oninput = () => { if (sb) sb.value = ""; };
      $c("#cad-nc-x").onclick = () => { novaCamada = false; painel(); };
      $c("#cad-nc-ok").onclick = () => {
        const b = sb?.value ? daBib(sb.value) : null, n = b ? b.nome : nm.value.trim().toUpperCase();
        if (!n) { mensagem(IDIOMA.t("Escolha uma camada da Biblioteca ou escreva um nome."), true); return; }
        if (camada(n)) { mensagem(IDIOMA.t("Já existe uma camada com esse nome."), true); return; }
        const cores = ["#ba68c8", "#4db6ac", "#ff8a65", "#f06292", "#9575cd", "#e6e8ea"];
        cad.camadas.push(b ? { nome: b.nome, cor: b.cor, tipo: b.tipo, visivel: true } : { nome: n, cor: cores[cad.camadas.length % cores.length], tipo: "continua", visivel: true });
        cad.atual = n; novaCamada = false; gravar();
        mensagem(b ? IDIOMA.t("Camada {n} da Biblioteca acrescentada (passa a ser a atual).", { n }) : IDIOMA.t("Camada {n} acrescentada só a este projeto.", { n }));
      };
    }
  }

  /* ---------------------------------------------------------------- gravar com a obra */
  const dadosAnteriores = window.dadosSuperficie;
  window.dadosSuperficie = () => ({ ...dadosAnteriores(),
    desenho: { camadas: cad.camadas, atual: cad.atual, ...(+cad.ltscale > 0 && +cad.ltscale !== 1 ? { ltscale: +cad.ltscale } : {}),
               linhas: cad.linhas.map((l) => ({ ...l, pts: l.pts.map((p) => [+(p[0] + S.ox).toFixed(4), +(p[1] + S.oy).toFixed(4), +(+(p[2] ?? 0)).toFixed(4)]) })),
               blocos: cad.blocos,   // coordenadas relativas ao ponto base
               insercoes: cad.insercoes.map((i) => ({ ...i, pos: [+(i.pos[0] + S.ox).toFixed(4), +(i.pos[1] + S.oy).toFixed(4), +(+i.pos[2] || 0).toFixed(4)] })),
               textos: cad.textos.map((t) => ({ ...t, pos: [+(t.pos[0] + S.ox).toFixed(4), +(t.pos[1] + S.oy).toFixed(4), +(+t.pos[2] || 0).toFixed(4)] })) } });
  const carregarAnterior = window.carregarSuperficie;
  window.carregarSuperficie = (d) => {
    carregarAnterior(d);
    const dd = d.desenho;
    if (dd && Array.isArray(dd.linhas)) {
      cad = { camadas: Array.isArray(dd.camadas) && dd.camadas.length ? dd.camadas : structuredClone(CAMADAS_PADRAO), atual: dd.atual || "MUROS",
              linhas: dd.linhas.map((l) => ({ ...l, pts: (l.pts || []).map((p) => [p[0] - S.ox, p[1] - S.oy, +p[2] || 0]) })),
              blocos: dd.blocos && typeof dd.blocos === "object" ? dd.blocos : {},
              insercoes: (dd.insercoes || []).map((i) => ({ ...i, pos: [i.pos[0] - S.ox, i.pos[1] - S.oy, +i.pos[2] || 0] })),
              textos: (dd.textos || []).map((t) => ({ ...t, pos: [t.pos[0] - S.ox, t.pos[1] - S.oy, +t.pos[2] || 0] })), ...(+dd.ltscale > 0 ? { ltscale: +dd.ltscale } : {}) };
    }
    sel = null; selIns = null; selTxt = null; selecao = new Set(); desenhando = null; passo = null; painel(); avisar();
  };
  document.querySelector('button[role=tab][data-aba="cad"]')?.addEventListener("click", () => { if (!emCad()) setTimeout(() => ferramenta("cad:selecionar"), 0); });

  /* ---------------------------------------------------------------- menu do botão direito (topo_menu.js) */
  const MC = window.MENU_CONTEXTO;
  const objetoPorId = (id) => linhaPorId(id) || insPorId(id) || txtPorId(id);
  const nomeComando = (f) => { const t = String(f).split(":")[1] || "linha"; return FERR[t]?.nome || t; };
  function escolherObjetos(ids) {
    selecao = new Set(ids); const so = ids.length === 1 ? ids[0] : null;
    sel = so && linhaPorId(so) ? so : null; selIns = so && insPorId(so) ? so : null; selTxt = so && txtPorId(so) ? so : null;
    painel(); desenhar(); mensagem(`${ids.length} ${ids.length === 1 ? IDIOMA.t("objeto selecionado") : IDIOMA.t("objetos selecionados")}.`);
  }
  function mudarCamadaSelecao(nome) {
    let n = 0; for (const id of selecao) { const o = objetoPorId(id); if (o && o.camada !== nome) { o.camada = nome; n++; } }
    const c = camada(nome); if (c && c.visivel === false) c.visivel = true;   // senão os objetos desapareciam
    gravar(); painel(); desenhar(); mensagem(n === 1 ? IDIOMA.t("1 objeto passou para a camada {nome}.", { nome }) : IDIOMA.t("{n} objetos passaram para a camada {nome}.", { n, nome }));
  }
  function verCamadas(fn, aviso) {
    for (const c of cad.camadas) c.visivel = fn(c);
    for (const id of [...selecao]) { const o = objetoPorId(id); if (o && camada(o.camada)?.visivel === false) selecao.delete(id); }
    if (!selecao.size) { sel = null; selIns = null; selTxt = null; }
    gravar(); painel(); desenhar(); mensagem(aviso);
  }
  function comecarComando(f, p, aviso) { if (!emCad() || ferr() !== String(f).split(":")[1]) ferramenta(f); passo = p; if (aviso) mensagem(aviso); desenhar(); painel(); }
  const todosVisiveis = (filtro = () => true) => [...cad.linhas, ...cad.insercoes, ...cad.textos].filter((o) => visivel(o) && filtro(o)).map((o) => o.id);

  // a meio de um comando: só as opções dele
  MC?.registar(() => {
    if (!emCad()) return [];
    if (desenhando?.pts?.length) {
      const n = desenhando.pts.length;
      return [{ cab: n === 1 ? IDIOMA.t("Polilinha · 1 vértice") : IDIOMA.t("Polilinha · {n} vértices", { n }) },
        { rot: IDIOMA.t("Terminar"), titulo: IDIOMA.t("Enter ou espaço"), desligado: n < 2, acao: () => terminar(false) },
        { rot: IDIOMA.t("Fechar"), titulo: "C", desligado: n < 3, acao: () => terminar(true) },
        { rot: IDIOMA.t("Desfazer o último vértice"), titulo: IDIOMA.t("Backspace"), acao: () => { desenhando.pts.pop(); if (!desenhando.pts.length) desenhando = null; desenhar(); } },
        { rot: desenhando.arco ? IDIOMA.t("Voltar às retas") : IDIOMA.t("Arcos"), titulo: "A", acao: () => { desenhando.arco = !desenhando.arco; desenhando.meio = null; desenhar();
          mensagem(desenhando.arco ? IDIOMA.t("Modo arco: clique um ponto intermédio e depois o ponto final de cada arco (A volta às retas).") : IDIOMA.t("Modo retas.")); } },
        { sep: true },
        { rot: IDIOMA.t("Cancelar a linha"), titulo: IDIOMA.t("Esc"), acao: () => { desenhando = null; desenhar(); mensagem(IDIOMA.t("Linha cancelada.")); } }];
    }
    if (!passo) return [];
    const itens = [{ cab: nomeComando(S.ferr) }];
    if (passo.rodar && passo.base) itens.push({ rot: IDIOMA.t("Rodar {g}° (o ângulo do painel)", { g: String(+opc.rotacao || 0).replace(".", ",") }), acao: () => aplicarRotacao(+opc.rotacao || 0) });
    itens.push({ rot: IDIOMA.t("Cancelar"), titulo: IDIOMA.t("Esc"), acao: () => { passo = null; if (["bloco", "base"].includes(ferr())) ferramenta("cad"); desenhar(); painel(); mensagem(IDIOMA.t("Cancelado.")); } },
      { rot: IDIOMA.t("Terminar o comando"), titulo: IDIOMA.t("Espaço: volta a Selecionar"), acao: () => { passo = null; ferramenta("cad:selecionar"); } });
    return itens;
  }, { exclusivo: true, ordem: 0 });

  // objetos do Desenho selecionados (o clique direito num objeto sem nada escolhido escolhe-o)
  MC?.registar((ctx) => {
    if (!selecao.size && !window.SELPONTOS?.n?.()) {
      const o = textoEm(ctx.sx, ctx.sy) || linhaEm(ctx.sx, ctx.sy)?.l || insercaoEm(ctx.sx, ctx.sy);
      if (o) escolherObjetos([o.id]);
    }
    const ids = [...selecao], objs = ids.map(objetoPorId).filter(Boolean); if (!objs.length) return [];
    const ls = objs.filter((o) => o.pts), ins = objs.filter((o) => o.bloco), txs = objs.filter((o) => o.texto != null && !o.pts && !o.bloco);
    const um = objs.length === 1 ? objs[0] : null, l = ls.length === 1 && um ? ls[0] : null;
    const fechadas = ls.filter((x) => x.fechada && x.pts.length >= 3);
    const camadasSel = new Set(objs.map((o) => o.camada));
    const cab = um ? (l ? `${l.fechada ? IDIOMA.t("Polilinha fechada") : IDIOMA.t("Polilinha")} · ${l.camada}` : ins.length ? IDIOMA.t("Bloco {bloco} · {camada}", { bloco: um.bloco, camada: um.camada }) : IDIOMA.t("Texto · {camada}", { camada: um.camada }))
                   : IDIOMA.t("{n} objetos", { n: objs.length });
    const itens = [{ cab },
      { rot: IDIOMA.t("Mudar de camada"), sub: cad.camadas.map((c) => ({ rot: `${camadasSel.size === 1 && camadasSel.has(c.nome) ? "✓ " : ""}${c.nome}${c.visivel === false ? IDIOMA.t(" (escondida)") : ""}`,
        acao: () => mudarCamadaSelecao(c.nome) })) },
      { sep: true }];
    if (um) {
      const p = l ? { linha: l } : ins.length ? { ins: um } : { txt: um };
      itens.push({ rot: IDIOMA.t("Mover"), titulo: "M", acao: () => comecarComando("cad:mover", p, IDIOMA.t("Clique no ponto base (com snap).")) },
        { rot: IDIOMA.t("Copiar"), titulo: "K", acao: () => comecarComando("cad:copiar", { ...p }, IDIOMA.t("Clique no ponto base (com snap).")) });
    }
    itens.push({ rot: IDIOMA.t("Rodar"), acao: () => comecarComando("cad:rodar", null, IDIOMA.t("Rodar: clique no ponto base.")) },
      { rot: IDIOMA.t("Escala"), acao: () => comecarComando("cad:escala", null, IDIOMA.t("Escala: clique no ponto base (fator {escalaF}, no painel).", { escalaF: opc.escalaF })) },
      { rot: IDIOMA.t("Espelhar"), acao: () => comecarComando("cad:espelhar", null, IDIOMA.t("Espelhar: clique o 1.º ponto do eixo de simetria.")) });
    if (l) itens.push({ rot: IDIOMA.t("Paralela (offset)"), acao: () => comecarComando("cad:offset", { linha: l }, IDIOMA.t("Agora clique no lado da paralela (a distância está no painel).")) });
    itens.push({ sep: true });
    if (ls.length || ins.length) itens.push({ rot: IDIOMA.t("Explodir"), acao: () => explodirSelecao() });
    if (ls.length) itens.push({ rot: IDIOMA.t("Criar bloco…"), acao: () => criarBloco() });
    if (l) {
      itens.push({ rot: IDIOMA.t("Inverter o sentido"), acao: () => inverter(l) });
      if (l.fechada || l.pts.length >= 3) itens.push({ rot: l.fechada ? IDIOMA.t("Abrir a polilinha") : IDIOMA.t("Fechar a polilinha"), acao: () => window.CAD.acaoSelecao("fechar", l.id) });
      if (l.fechada) itens.push({ rot: l.limite ? IDIOMA.t("Deixar de ser limite da superfície") : IDIOMA.t("Limite da superfície"), titulo: IDIOMA.t("Os triângulos fora deste polígono não entram na superfície"),
        acao: () => window.CAD.acaoSelecao("limite", l.id, !l.limite) });
    }
    const semelhantes = [{ rot: camadasSel.size === 1 ? IDIOMA.t("Da camada {camadasSel}", { camadasSel: [...camadasSel][0] }) : IDIOMA.t("Das mesmas camadas"), acao: () => escolherObjetos(todosVisiveis((o) => camadasSel.has(o.camada))) }];
    if (ins.length) { const bs = new Set(ins.map((i) => i.bloco)); semelhantes.push({ rot: bs.size === 1 ? IDIOMA.t("Blocos {bs}", { bs: [...bs][0] }) : IDIOMA.t("Os mesmos blocos"), acao: () => escolherObjetos(todosVisiveis((o) => bs.has(o.bloco))) }); }
    if (fechadas.length) semelhantes.push({ rot: IDIOMA.t("Polilinhas fechadas da camada"), acao: () => escolherObjetos(todosVisiveis((o) => o.pts && o.fechada && camadasSel.has(o.camada))) });
    itens.push({ rot: IDIOMA.t("Selecionar semelhantes"), sub: semelhantes },
      { rot: camadasSel.size === 1 ? IDIOMA.t("Isolar a camada {camadasSel}", { camadasSel: [...camadasSel][0] }) : IDIOMA.t("Isolar estas camadas"), acao: () => verCamadas((c) => camadasSel.has(c.nome), IDIOMA.t("Só ficam à vista as camadas da seleção (Mostrar todas as camadas volta atrás).")) },
      { rot: camadasSel.size === 1 ? IDIOMA.t("Esconder a camada") : IDIOMA.t("Esconder estas camadas"), acao: () => verCamadas((c) => !camadasSel.has(c.nome) && c.visivel !== false, IDIOMA.t("Camada escondida.")) });
    if (cad.camadas.some((c) => c.visivel === false)) itens.push({ rot: IDIOMA.t("Mostrar todas as camadas"), acao: () => verCamadas(() => true, IDIOMA.t("Todas as camadas à vista.")) });
    const extra = [];
    if (fechadas.length === 1 && l && window.PARCELAS?.daLinha) extra.push({ rot: IDIOMA.t("Criar parcela"), acao: () => window.PARCELAS.daLinha(l) });
    if (fechadas.length === 1 && l && window.COTAS?.areaDeLinha) extra.push({ rot: IDIOMA.t("Cota de área"), acao: () => window.COTAS.areaDeLinha(l) });
    if (l && !l.fechada && window.PERFIS?.deLinha) extra.push({ rot: IDIOMA.t("Perfil por esta linha"), titulo: IDIOMA.t("Abre um perfil novo com os vértices desta linha"), acao: () => window.PERFIS.deLinha(l.pts) });
    if (objs.length === 1 && l && !l.fechada && l.pts.length >= 2 && window.SIGEF_GABINETE?.desmembrarCom)
      extra.push({ rot: IDIOMA.t("Desmembrar no SIGEF com esta linha"), titulo: IDIOMA.t("Abre o SIGEF com o Desmembrar já feito por esta linha: a parcela que ela atravessa, as duas áreas, e confirma-se lá"),
        acao: () => window.SIGEF_GABINETE.desmembrarCom(l) });
    if (fechadas.length && window.SIGEF_GABINETE) extra.push({ rot: fechadas.length === 1 ? IDIOMA.t("Enviar para o SIGEF") : IDIOMA.t("Enviar {n} para o SIGEF", { n: fechadas.length }), acao: () => window.SIGEF_GABINETE.enviarLinhas(fechadas) });
    if (extra.length) itens.push({ sep: true }, ...extra);
    itens.push({ sep: true }, { rot: objs.length === 1 ? IDIOMA.t("Apagar") : IDIOMA.t("Apagar os {n}", { n: objs.length }), titulo: IDIOMA.t("Delete (Ctrl+Z desfaz)"), perigo: true, acao: () => window.CAD.acaoSelecao("apagar") });
    return itens;
  }, { ordem: 10 });

  // clique num sítio sem nada selecionado
  MC?.registar((ctx) => {
    const itens = [];
    if (emCad() && ferr() !== "selecionar") itens.push({ rot: IDIOMA.t("Terminar o comando ({nome})", { nome: nomeComando(S.ferr) }), titulo: IDIOMA.t("Espaço"), acao: () => { passo = null; ferramenta("cad:selecionar"); } });
    else if (ultimoComando) itens.push({ rot: IDIOMA.t("Repetir {nome}", { nome: nomeComando(ultimoComando) }), titulo: IDIOMA.t("Espaço"), acao: () => ferramenta(ultimoComando) });
    const bt = (id) => document.getElementById(id);
    itens.push({ rot: IDIOMA.t("Desfazer"), titulo: IDIOMA.t("Ctrl+Z"), desligado: !bt("btn-desfazer") || bt("btn-desfazer").disabled, acao: () => bt("btn-desfazer")?.click() },
      { rot: IDIOMA.t("Refazer"), titulo: IDIOMA.t("Ctrl+Y"), desligado: !bt("btn-refazer") || bt("btn-refazer").disabled, acao: () => bt("btn-refazer")?.click() },
      { rot: IDIOMA.t("Ver tudo"), acao: () => bt("btn-ajustar")?.click() },
      { sep: true });
    const tudo = [];
    if (window.SELPONTOS?.todos && window.PONTOS?.lista?.().length) tudo.push({ rot: IDIOMA.t("Os pontos à vista"), acao: () => window.SELPONTOS.todos() });
    if (cad.linhas.length + cad.insercoes.length + cad.textos.length) {
      tudo.push({ rot: IDIOMA.t("Os objetos da camada {atual}", { atual: cad.atual }), acao: () => escolherObjetos(todosVisiveis((o) => o.camada === cad.atual)) },
        { rot: IDIOMA.t("Todos os objetos à vista"), acao: () => escolherObjetos(todosVisiveis()) });
    }
    if (tudo.length) itens.push({ rot: IDIOMA.t("Selecionar tudo"), sub: tudo });
    const E = ctx.wx + S.ox, N = ctx.wy + S.oy, z = zSuperficie(ctx.wx, ctx.wy), zt = Number.isFinite(z) ? z.toFixed(3) : "";
    itens.push({ rot: IDIOMA.t("Copiar as coordenadas daqui"), titulo: `E ${E.toFixed(3)}  N ${N.toFixed(3)}${zt ? `  Z ${zt}` : ""}`, acao: async () => {
      const t = [E.toFixed(3), N.toFixed(3), zt].filter(Boolean).join("\t");
      try { await navigator.clipboard.writeText(t); mensagem(IDIOMA.t("Copiado: {t}", { t: t.replace(/\t/g, "  ") })); } catch (e) { prompt(IDIOMA.t("Coordenadas (copie com Ctrl+C):"), t); } } });
    if (typeof CTX !== "undefined" && CTX?.projeto) itens.push({ rot: IDIOMA.t("Ponto novo aqui…"), acao: async () => {
      const usados = new Set((window.PONTOS?.lista?.() || []).map((p) => String(p.num)));
      let prox = 1 + Math.max(0, ...[...usados].filter((s) => /^\d+$/.test(s)).map(Number)); while (usados.has(String(prox))) prox++;
      const r = prompt(IDIOMA.t("Ponto em E {E}  N {N}\nNúmero e descrição (p. ex. “{prox} MURO”):", { E: E.toFixed(3), N: N.toFixed(3), prox }), `${prox} `); if (r == null || !r.trim()) return;
      const [num, ...resto] = r.trim().split(/\s+/);
      let zz = zt;
      if (!zz) { const q = prompt(IDIOMA.t("Não há superfície aqui. Cota (Z):"), "0"); if (q == null) return; zz = q; }
      try {
        const d = await pedir(`/api/projetos/${encodeURIComponent(CTX.projeto)}/pontos/adicionar`, { pontos: [{ num, x: E.toFixed(3), y: N.toFixed(3), z: zz, desc: resto.join(" "), origem: "" }] });
        if (!d.acrescentados) { mensagem(IDIOMA.t("O ponto {num} já existe.", { num }), true); return; }
        await window.PONTOS?.recarregar?.(); mensagem(IDIOMA.t("Ponto {num} acrescentado.", { num }));
      } catch (e) { mensagem(e.message, true); }
    } });
    return itens;
  }, { vazio: true });

  window.CAD = { linhas: () => cad.linhas, aoMudar: (f) => ouvintes.push(f), emCad, ferr,
    selecionados: () => [...selecao],                     // ids dos objetos escolhidos (topo_sigef.js)
    // painel de Propriedades (topo_propriedades.js): muda o desenho sem perder a seleção, e grava
    mudarPropriedades: (fn) => { fn(cad); gravar(); desenhar(); },
    // ações sobre a seleção, para a coluna Propriedades (as mesmas dos botões do painel)
    acaoSelecao: (nome, a, b, c, d) => {
      const l = linhaPorId(a) || linhaPorId(sel);
      if (nome === "explodir") { if (l && selecao.size <= 1) selecao = new Set([l.id]); explodirSelecao(); return; }
      if (nome === "bloco") { if (l && selecao.size <= 1) selecao = new Set([l.id]); criarBloco(); return; }
      if (nome === "apagar") { const n = selecao.size; for (const id of [...selecao]) apagar(id); mensagem(n === 1 ? IDIOMA.t("Objeto apagado.") : IDIOMA.t("{n} objetos apagados.", { n })); return; }
      if (!l) return;
      if (nome === "fechar") { if (!l.fechada && l.pts.length < 3) { mensagem(IDIOMA.t("Para fechar são precisos 3 vértices."), true); return; } l.fechada = !l.fechada; if (!l.fechada) { l.limite = false; l.hatch = null; } desenhar(); gravar(); }
      else if (nome === "inverter") inverter(l);
      else if (nome === "limite") { l.limite = !!b && l.fechada; desenhar(); gravar(); }
      else if (nome === "vertice") { // b = índice, c = 0/1/2 (E/N/Z), d = valor absoluto
        const v = parseFloat(String(d).replace(",", ".")), q = l.pts[+b];
        if (q && Number.isFinite(v)) { q[+c] = v - (+c === 0 ? S.ox : +c === 1 ? S.oy : 0); gravar(); desenhar(); } }
      else if (nome === "apagarVertice") apagarVertice(l, +b);
    },
    importarDados: (nome, r, extra = {}) => { importacao = { nome, r, sel: new Set(r.camadas.map((c) => c.nome)), z: "dxf", textos: true, blocos: true, ...extra }; painel(); },
    snap: (sx, sy) => pontoNoCursor(sx, sy),   // o mesmo snap do CAD (separador Cotas)
    // linha de comando: corre fn com o ponto [x, y, z?] (locais) no lugar do cursor; o último vértice da polilinha em curso
    comPonto: (pt, fn) => { pontoEscrito = pt; try { return fn(); } finally { pontoEscrito = null; } },
    ultimoVertice: () => desenhando?.pts.at(-1) || null,
    pontoReferencia: () => refPonto(),          // de onde se medem as relativas (@): último vértice, ponto base, "a partir de"...
    entradaDinamica, comecarModificador,        // linha de comando: teclas da entrada dinâmica; DE e M2P
    cursor: () => cursor,                       // testes e outros módulos: o ponto do cursor (snap, guias)
    preSelecao: () => preSelAtual(),
    estadoLigado: (n) => !!opc[n],
    // as opções dos comandos para a linha de comando (topo_comandos.js): ler, mudar (o painel acompanha) e rodar já
    opcaoComando: (n) => opc[n],
    definirOpcaoComando: (n, v) => { opc[n] = v; guardarOpc(); painel(); desenhar(); },
    rodarComAngulo: (g) => { if (!passo?.rodar || !passo.base) return false; opc.rotacao = +g || 0; guardarOpc(); aplicarRotacao(opc.rotacao); return true; },
    rodarTemBase: () => !!(passo?.rodar && passo.base),                         // os botões da barra de estado (SNAP, ORTO, ..., QUAD)
    // ferramentas de outros módulos: def = { nome, ajuda, clique(p, {e, sx, sy}), mover(cursor), desenhar(), painel() → html,
    // ligar(caixa), iniciar(), ref() → ponto de referência, pedeObjeto() → "tudo" | "linhas" | null }
    registarFerramenta: (nome, def) => { EXT[nome] = def; FERR[nome] = { tecla: "", nome: def.nome, ajuda: def.ajuda, oculto: !!def.oculto }; },
    // o núcleo do Desenho, para esses módulos (o documento vivo e as funções de sempre)
    nucleo: { doc: () => cad, gravar: () => gravar(), desenhar: () => desenhar(), painel: () => painel(), novoId, linhaPorId, insPorId, txtPorId,
      objetoPorId: (id) => objetoPorId(id), transformar, tracar, linhaEm, textoEm, insercaoEm, visivel, camada, arco3, rodarPt,
      selecao: () => [...selecao], escolher: (ids) => escolherObjetos(ids), objetosNaArea, dentroDe, tracosDoObjeto, comp,
      emCad, ferr, cursor: () => cursor, refPonto, pontoNoCursor, paraEcra, ctx: () => ctx, blocosBib, blocoNoProjeto,
      opcoesBloco: () => opc.bloco, escapar: (t) => escapar(t), fmtM, azDe },
    marcarSnap: (c) => { if (!c?.snap) return; const [x, y] = paraEcra(c.x, c.y); ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.fillStyle = "#f2c200"; ctx.lineWidth = 2; (MARCAS[c.tipo] || MARCAS.ponto)(x, y);
      ctx.font = "11px Segoe UI, Arial"; ctx.fillStyle = "#f2c200"; ctx.textAlign = "left"; ctx.textBaseline = "bottom"; ctx.fillText(`${c.snap} · ${Number(c.z).toFixed(3)}`, x + 9, y - 6); ctx.restore(); },
    // desfazer/refazer: o estado do desenho e a reposição
    estado: () => ({ camadas: cad.camadas, atual: cad.atual, linhas: cad.linhas, blocos: cad.blocos, insercoes: cad.insercoes, textos: cad.textos }),
    repor: (v) => { cad = structuredClone(v); cad.textos = cad.textos || []; sel = null; selIns = null; selTxt = null; selecao = new Set(); desenhando = null; passo = null; avisar(); painel(); desenhar(); } };
  painel();
})();
