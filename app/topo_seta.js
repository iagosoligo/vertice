// topo_seta.js — Gabinete: a seta (Selecionar), igual em todos os separadores.
//   - Uma só ferramenta (S.ferr = "cad:selecionar") e um só filtro: Tudo, Pontos, Desenho ou Cotas. O filtro vale em todos
//     os separadores, fica guardado neste computador e não muda sozinho; mudá-lo larga o que ele deixa de fora.
//   - Clique escolhe (desenho, depois cota, depois ponto); num sítio vazio, clique-clique = retângulo e carregar e
//     arrastar = laço; para a direita só o que está inteiro lá dentro, para a esquerda também o cruzado.
//     Shift junta, Ctrl tira. O botão do meio e o direito movem a vista (Navegar, N, move com o esquerdo).
//   - Delete apaga o que está escolhido, seja qual for o separador; Esc faz uma coisa de cada vez: larga o que está em
//     curso, volta à seta, limpa a seleção.
// Carrega-se no fim: os arrastos dos outros módulos (vértices, cotas, ajustes, perfis) apanham o rato primeiro.
(function () {
  "use strict";
  const SETA = "cad:selecionar", CHAVE = "vertice:seta-filtro";
  if (!window.CAD?.nucleo) return;
  const N = window.CAD.nucleo;
  const TIPOS = [["tudo", IDIOMA.t("Tudo")], ["pontos", IDIOMA.t("Pontos")], ["desenho", IDIOMA.t("Desenho")], ["cotas", IDIOMA.t("Cotas")]];
  let filtro = "tudo";
  try { const v = localStorage.getItem(CHAVE); if (TIPOS.some(([k]) => k === v)) filtro = v; } catch (e) { /* nada */ }
  const ativa = () => S.ferr === SETA;
  const deixa = (tipo) => filtro === "tudo" || filtro === tipo;
  const nfmt = (n) => Number(n).toLocaleString(IDIOMA.locale);

  /* ---------------------------------------------------------------- o que está escolhido */
  const conta = () => ({ desenho: N.selecao().length, cotas: window.COTAS?.selecionadas?.().length || 0,
    pontos: window.SELPONTOS?.n?.() || (window.PONTOS?.escolhido?.() ? 1 : 0) });
  function descrever(c) {
    const p = [];
    if (c.desenho) p.push(c.desenho === 1 ? IDIOMA.t("1 objeto do desenho") : IDIOMA.t("{n} objetos do desenho", { n: nfmt(c.desenho) }));
    if (c.cotas) p.push(c.cotas === 1 ? IDIOMA.t("1 cota") : IDIOMA.t("{n} cotas", { n: nfmt(c.cotas) }));
    if (c.pontos) p.push(c.pontos === 1 ? IDIOMA.t("1 ponto") : IDIOMA.t("{n} pontos", { n: nfmt(c.pontos) }));
    return p.join(" · ");
  }
  // larga a seleção dos tipos que não estão em "ficam"
  function largar(ficam = []) {
    if (!ficam.includes("desenho") && N.selecao().length) N.escolher([]);
    if (!ficam.includes("cotas")) window.COTAS?.limpar?.();
    if (!ficam.includes("pontos")) { window.SELPONTOS?.limpar?.(); window.PONTOS?.escolher?.(null); }
  }
  function limpar() { largar(); window.PARCELAS?.selecionar?.(null); desenhar(); }

  /* ---------------------------------------------------------------- escolher */
  const modo = (e) => (e.ctrlKey || e.metaKey ? "tirar" : e.shiftKey ? "juntar" : "novo");
  function objetoEm(sx, sy) {
    if (deixa("desenho") && (N.textoEm(sx, sy) || N.linhaEm(sx, sy) || N.insercaoEm(sx, sy))) return { tipo: "desenho" };
    const c = deixa("cotas") && window.COTAS?.em?.(sx, sy); if (c) return { tipo: "cotas", id: c.id };
    const p = deixa("pontos") && window.PONTOS?.pontoEm?.(sx, sy); if (p) return { tipo: "pontos", id: String(p.num) };
    return null;
  }
  function clicar(o, m, sx, sy, e) {
    if (m === "novo") largar([o.tipo]);
    if (o.tipo === "desenho") {
      if (m !== "tirar") { const [wx, wy] = paraMundo(sx, sy); window.cliqueAnalise?.(SETA, wx, wy, e); return; }
      const t = N.textoEm(sx, sy), id = t ? t.id : N.linhaEm(sx, sy)?.l.id || N.insercaoEm(sx, sy)?.id, ids = N.selecao();
      if (ids.includes(id)) N.escolher(ids.filter((x) => x !== id));
      else mensagem(IDIOMA.t("Ctrl + clique tira da seleção. Para apagar um troço de uma linha: clique direito nele › Apagar este troço."));
      return;
    }
    if (o.tipo === "cotas") {
      const ids = window.COTAS.selecionadas().map((c) => c.id), tem = ids.includes(o.id);
      window.COTAS.escolher(m === "novo" ? [o.id] : m === "tirar" || tem ? ids.filter((x) => x !== o.id) : [...ids, o.id]);
      return;
    }
    const nums = window.SELPONTOS?.numeros?.() || [], tem = nums.includes(o.id);
    window.SELPONTOS?.definir?.(m === "novo" ? [o.id] : m === "tirar" || tem ? nums.filter((x) => x !== o.id) : [...nums, o.id], m === "novo");
  }
  function aplicarArea(P, cruzar, m, como) {
    const junta = (antes, novos) => (m === "novo" ? novos : m === "juntar" ? [...new Set([...antes, ...novos])] : antes.filter((x) => !novos.includes(x)));
    const ids = deixa("desenho") ? N.objetosNaArea(P, cruzar) : [], cs = deixa("cotas") ? window.COTAS?.naArea?.(P, cruzar) || [] : [];
    const ps = deixa("pontos") ? window.SELPONTOS?.naArea?.(P) || [] : [], tirar = m === "tirar" ? new Set(ps) : null, antesP = window.SELPONTOS?.numeros?.() || [];
    N.escolher(junta(N.selecao(), ids));
    window.COTAS?.escolher?.(junta(window.COTAS.selecionadas().map((c) => c.id), cs));
    window.SELPONTOS?.definir?.(tirar ? antesP.filter((x) => !tirar.has(x)) : junta(antesP, ps));
    const c = conta(), lista = descrever(c);
    mensagem(lista ? IDIOMA.t("{como}: {lista}. Shift junta, Ctrl tira; Delete apaga; Esc limpa.", { como, lista })
      : filtro === "tudo" ? IDIOMA.t("{como}: nada escolhido.", { como }) : IDIOMA.t("{como}: nada escolhido (o filtro está em {filtro}).", { como, filtro: TIPOS.find(([k]) => k === filtro)[1] }));
    desenhar();
  }

  /* ---------------------------------------------------------------- rato */
  let janela = null, gesto = null, rato = null;   // janela: 1.º canto (ecrã e mundo); gesto: botão em baixo
  const noEcra = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener("mousedown", (e) => {
    if (!ativa() || e.button !== 0) return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();   // o Esc e o Delete têm de chegar ao desenho
    const [sx, sy] = noEcra(e); gesto = { sx, sy, pts: [paraMundo(sx, sy)], moveu: false, cruzar: false };
  }, true);
  window.addEventListener("mousemove", (e) => {
    if (!ativa()) return;
    const [sx, sy] = noEcra(e), g = gesto; rato = [sx, sy];
    if (g && (e.buttons & 1) && !janela) {
      if (!g.moveu && Math.hypot(sx - g.sx, sy - g.sy) > 5) { g.moveu = true; g.cruzar = sx < g.sx; }
      const u = paraEcra(...g.pts[g.pts.length - 1]);
      if (g.moveu && Math.hypot(sx - u[0], sy - u[1]) > 3) g.pts.push(paraMundo(sx, sy));
    }
    if (janela || g?.moveu) desenharLeve();
  });
  window.addEventListener("mouseup", (e) => {
    const g = gesto; if (!g || e.button !== 0) return;
    gesto = null;
    if (!ativa()) return;
    const [sx, sy] = noEcra(e), m = modo(e);
    if (g.moveu && !janela) { g.pts.push(paraMundo(sx, sy)); if (g.pts.length >= 3) aplicarArea(g.pts, g.cruzar, m, IDIOMA.t("Laço")); else desenhar(); return; }
    if (janela) {   // segundo canto
      const j = janela; janela = null;
      if (Math.hypot(sx - j.sx, sy - j.sy) < 4) { if (m === "novo") limpar(); desenhar(); return; }
      const [ax, ay] = j.w, [bx, by] = paraMundo(sx, sy);
      aplicarArea([[ax, ay], [bx, ay], [bx, by], [ax, by]], sx < j.sx, m, IDIOMA.t("Retângulo")); return;
    }
    const o = objetoEm(sx, sy);
    if (o) { clicar(o, m, sx, sy, e); return; }
    janela = { sx, sy, w: paraMundo(sx, sy) }; desenharLeve();
    mensagem(IDIOMA.t("Retângulo: clique no canto oposto — para a direita só o que está lá dentro, para a esquerda também o cruzado (o mesmo sítio limpa a seleção; Esc cancela)."));
  });
  // o retângulo ou o laço a desenhar: azul contínuo (só os de dentro) ou verde tracejado (também os cruzados)
  const sobreAntes = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = (...a) => {
    sobreAntes?.(...a);
    if (!ativa()) return;
    let P = null, cruzar = false;
    if (janela && rato) { const { sx: x0, sy: y0 } = janela, [x1, y1] = rato; P = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; cruzar = x1 < x0; }
    else if (gesto?.moveu) { P = gesto.pts.map((q) => paraEcra(q[0], q[1])); if (rato) P.push(rato); cruzar = gesto.cruzar; }
    if (!P) return;
    ctx.save(); ctx.lineWidth = 1.5; ctx.strokeStyle = cruzar ? "#4cd07d" : "#4c9dff"; ctx.fillStyle = cruzar ? "rgba(76,208,125,.12)" : "rgba(76,157,255,.12)";
    if (cruzar) ctx.setLineDash([6, 4]);
    ctx.beginPath(); P.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  };

  /* ---------------------------------------------------------------- apagar */
  async function apagar() {
    const c = conta(), tipos = Object.keys(c).filter((k) => c[k]), lista = descrever(c);
    if (!tipos.length) {
      const nav = window.NAVEGACAO?.atual?.();
      if (nav?.s === "parcelas" && window.PARCELAS?.selecionada?.()) { window.PARCELAS.apagarSelecionada(); return; }
      mensagem(IDIOMA.t("Não há nada escolhido para apagar: escolha com a seta e carregue em Delete."), true); return;
    }
    const antes = window.HISTORICO?.topo();
    if (c.pontos) {   // os pontos são do projeto (servidor): saem primeiro, e só depois o resto
      if (!window.SELPONTOS.n()) window.SELPONTOS.definir([String(window.PONTOS.escolhido().num)], true);
      const ok = await window.SELPONTOS.apagar();
      if (!ok || tipos.length === 1) return;
    }
    if (c.desenho) window.CAD.acaoSelecao("apagar");
    if (c.cotas) window.COTAS.apagarSelecionadas();
    if (tipos.length > 1) { mensagem(IDIOMA.t("Apagado: {lista}. Ctrl+Z desfaz.", { lista })); window.HISTORICO?.avisar(IDIOMA.t("Apagado: {lista}.", { lista }), antes); }
  }

  /* ---------------------------------------------------------------- teclado */
  // com a linha de comando escondida, as letras do Terreno são as dos botões dele (com ela à vista escrevem-se nela)
  const TERRENO = { v: "virar", a: "apagar", r: "remover", f: "forcar", e: "editar" };
  const teclaAntes = window.teclaAnalise;
  window.teclaAnalise = (f, e) => {
    const mod = e.ctrlKey || e.metaKey || e.altKey;
    if (f === SETA && e.key === "Escape") {
      if (janela || gesto) { janela = null; gesto = null; desenhar(); mensagem(IDIOMA.t("Cancelado.")); return true; }
      const c = conta(); if (c.desenho || c.cotas || c.pontos || window.PARCELAS?.selecionada?.()) { limpar(); mensagem(IDIOMA.t("Seleção limpa.")); }
      return true;
    }
    if (e.key === "Delete" && !mod && f !== "cad:parcela" && !window.CAD.ultimoVertice?.()) {
      const c = conta();
      if (f === SETA && c.desenho && !c.cotas && !c.pontos) return teclaAntes ? teclaAntes(f, e) : false;   // (num vértice, apaga só o vértice)
      apagar(); return true;
    }
    if (f === SETA && !mod && window.NAVEGACAO?.atual?.().g === "terreno" && TERRENO[e.key.toLowerCase()]) { ferramenta(TERRENO[e.key.toLowerCase()]); return true; }
    return teclaAntes ? teclaAntes(f, e) : false;
  };

  /* ---------------------------------------------------------------- a ferramenta e o filtro */
  const ferrAntes = window.ferramenta;
  window.ferramenta = (f) => {
    janela = null; gesto = null;
    ferrAntes(f === "pt:selecionar" || f === "cota:selecionar" ? SETA : f);   // os nomes antigos continuam a servir
  };
  const lista = document.createElement("select");
  lista.id = "seta-filtro"; lista.title = IDIOMA.t("O que a seta escolhe, em todos os separadores"); lista.setAttribute("aria-label", IDIOMA.t("Filtro da seleção"));
  lista.innerHTML = TIPOS.map(([k, n]) => `<option value="${k}">${n}</option>`).join(""); lista.value = filtro;
  function definirFiltro(k) {
    if (!TIPOS.some(([t]) => t === k)) return;
    filtro = k; lista.value = k; try { localStorage.setItem(CHAVE, k); } catch (e) { /* nada */ }
    if (k !== "tudo") largar([k]);
    if (k === "pontos" && window.PONTOS && !window.PONTOS.visiveis()) window.PONTOS.mostrar(true);
    ferramenta(SETA);
    mensagem(k === "tudo" ? IDIOMA.t("A seta escolhe tudo: pontos, desenho e cotas.") : k === "pontos" ? IDIOMA.t("A seta só escolhe pontos.") : k === "desenho" ? IDIOMA.t("A seta só escolhe o desenho.") : IDIOMA.t("A seta só escolhe cotas."));
  }
  lista.addEventListener("change", () => { definirFiltro(lista.value); lista.blur(); });
  (document.querySelector("#ferramentas .fita-seta .fita-bts") || document.getElementById("ferramentas")).appendChild(lista);
  const css = document.createElement("style");
  css.textContent = `
  #ferramentas #seta-filtro { width: auto; margin: 0; padding: 2px 4px; font-size: 11.5px; }
  #vista.com-fita #ferramentas #seta-filtro { align-self: center; height: 26px; }
  #vista:not(.com-fita) #ferramentas #seta-filtro { width: 100%; margin: 2px 0 8px; }`;
  document.head.appendChild(css);

  window.SETA = { nome: SETA, ativa, deixa, filtro: () => filtro, definirFiltro, conta, descrever, limpar, largar, apagar };
})();
