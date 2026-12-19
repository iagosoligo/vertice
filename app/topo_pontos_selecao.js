// topo_pontos_selecao.js — Selecionar pontos do projeto no desenho (separador Pontos), como nos CAD mais novos:
//   - Selecionar (pt:selecionar): clique num ponto; clique-clique num sítio vazio = retângulo; carregar e arrastar = laço;
//   - Polígono (pt:poligono): clicar os vértices, Enter ou duplo clique fecha;
//   - Dentro de linhas (pt:linha): clique numa polilinha fechada do desenho (as áreas de um DXF, por exemplo);
//     se já houver polilinhas fechadas selecionadas no Desenho, usa-as logo.
//   Shift junta à seleção, Ctrl tira; sem tecla substitui. Só contam os pontos à vista (o filtro dos grupos aplica-se).
//   Nestas ferramentas o botão esquerdo seleciona; o do meio e o direito movem a vista (como já faziam).
//   Os selecionados vêem-se nas Propriedades: Aproximar, Inverter, Limpar e Apagar (com confirmação). Logo a seguir,
//   Ctrl+Z (numa destas ferramentas) ou "Repor" volta a pôr os pontos apagados tal como estavam.
(function () {
  "use strict";
  if (typeof CTX === "undefined" || !CTX?.projeto || !window.PONTOS) return;
  const api = (c) => `/api/projetos/${encodeURIComponent(CTX.projeto)}/${c}`;
  const nfmt = (n) => Number(n).toLocaleString(IDIOMA.locale);
  let sel = new Set();          // números (texto) dos pontos selecionados
  let versao = 0;               // muda a cada alteração da seleção (para as Propriedades)
  let pol = null;               // polígono a desenhar (coordenadas locais)
  let ret = null;               // primeiro canto do retângulo (coordenadas locais) e o modo
  let laco = null;              // laço: { pts: [[x, y]...] (locais), sx, sy, moveu }
  let rato = null;              // posição do rato (locais)
  let baixo = false;            // o botão esquerdo foi carregado no desenho (não num painel por cima)
  let apagados = null;          // os registos apagados da última vez (para repor)
  const ehPt = () => String(S.ferr || "").startsWith("pt:");

  /* ---------------------------------------------------------------- geometria */
  const dentroPol = (x, y, P) => { let d = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d; } return d; };
  const caixa = (P) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of P) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return { x0, y0, x1, y1 }; };
  // os pontos à vista (o filtro dos grupos esconde alguns)
  function visiveis() {
    if (!window.PONTOS.visiveis()) return [];
    const f = window.corPontoSup;
    return window.PONTOS.lista().filter((p) => !f || f(p) !== null);
  }
  // os pontos dentro de um ou mais polígonos (locais); um ponto conta se estiver dentro de algum
  function dentroDe(polis) {
    polis = polis.filter((P) => P && P.length >= 3).map((P) => ({ P, c: caixa(P) }));
    if (!polis.length) return [];
    return visiveis().filter((p) => { const x = p.e - S.ox, y = p.n - S.oy;
      return polis.some(({ P, c }) => x >= c.x0 && x <= c.x1 && y >= c.y0 && y <= c.y1 && dentroPol(x, y, P)); });
  }
  const modo = (e) => (e.ctrlKey || e.metaKey ? "tirar" : e.shiftKey ? "juntar" : "novo");
  function aplicar(lista, m, como) {
    const nums = lista.map((p) => String(p.num));
    if (m === "novo") sel = new Set(nums);
    else if (m === "juntar") nums.forEach((n) => sel.add(n));
    else nums.forEach((n) => sel.delete(n));
    mudou();
    const n = sel.size;
    const qt = lista.length === 1 ? (m === "tirar" ? IDIOMA.t("1 ponto tirado") : IDIOMA.t("1 ponto")) : (m === "tirar" ? IDIOMA.t("{n} pontos tirados", { n: nfmt(lista.length) }) : IDIOMA.t("{n} pontos", { n: nfmt(lista.length) }));
    const sl = n === 1 ? IDIOMA.t("1 selecionado") : IDIOMA.t("{n} selecionados", { n: nfmt(n) });
    mensagem((como ? como + ": " : "") + IDIOMA.t("{qt}. {sl} (Shift junta, Ctrl tira; Delete apaga; Esc limpa).", { qt, sl }));
  }
  function mudou() {
    versao++;
    // um só ponto: é o "escolhido" das Propriedades (descrição, origem...)
    window.PONTOS.escolher(sel.size === 1 ? [...sel][0] : null);
    desenhar();
  }
  function limpar() { if (!sel.size) return; sel.clear(); mudou(); }
  function inverter() {
    const vis = visiveis(); sel = new Set(vis.map((p) => String(p.num)).filter((n) => !sel.has(n))); mudou();
    mensagem(sel.size === 1 ? IDIOMA.t("Seleção invertida: 1 ponto selecionado (dos {vis} à vista).", { vis: nfmt(vis.length) }) : IDIOMA.t("Seleção invertida: {n} pontos selecionados (dos {vis} à vista).", { n: nfmt(sel.size), vis: nfmt(vis.length) }));
  }
  const selecionados = () => { const pts = window.PONTOS.lista(); return pts.filter((p) => sel.has(String(p.num))); };

  /* ---------------------------------------------------------------- apagar e repor */
  async function apagar(pergunta) {   // pergunta(n): o texto da confirmação, se não for o habitual
    const lista = selecionados(); if (!lista.length) return;
    if (!confirm((typeof pergunta === "function" ? pergunta(nfmt(lista.length)) : lista.length === 1 ? IDIOMA.t("Apagar 1 ponto do projeto?") : IDIOMA.t("Apagar {n} pontos do projeto?", { n: nfmt(lista.length) })) + "\n\n" + IDIOMA.t("Logo a seguir pode repô-los (Ctrl+Z ou \"Repor\")."))) return;
    try {
      const r = await pedir(api("pontos/apagar"), { nums: lista.map((p) => p.num) });
      apagados = Array.isArray(r.removidos) && r.removidos.length ? r.removidos : null;
      sel.clear(); versao++; window.PONTOS.escolher(null);
      await window.PONTOS.recarregar();
      mensagem((r.apagados === 1 ? IDIOMA.t("1 ponto apagado.") : IDIOMA.t("{n} pontos apagados.", { n: nfmt(r.apagados) })) + (apagados ? " " + IDIOMA.t("Ctrl+Z ou “Repor” volta a pô-los.") : ""));
      bloco();
    } catch (e) { mensagem(IDIOMA.t("Não foi possível apagar: ") + e.message, "erro"); }
  }
  async function repor() {
    if (!apagados) return;
    try {
      const r = await pedir(api("pontos/repor"), { pontos: apagados });
      const nums = apagados.map((p) => String(p.num)); apagados = null;
      await window.PONTOS.recarregar();
      sel = new Set(nums.filter((n) => window.PONTOS.lista().some((p) => String(p.num) === n))); mudou();
      mensagem(r.repostos === 1 ? IDIOMA.t("1 ponto reposto (fica selecionado).") : IDIOMA.t("{n} pontos repostos (ficam selecionados).", { n: nfmt(r.repostos) }));
      bloco();
    } catch (e) { mensagem(IDIOMA.t("Não foi possível repor: ") + e.message, "erro"); }
  }

  /* ---------------------------------------------------------------- ferramentas */
  window.MENSAGENS_ANALISE = { ...(window.MENSAGENS_ANALISE || {}),
    "pt:selecionar": IDIOMA.t("Clique num ponto; num sítio vazio, clique e clique outra vez = retângulo; carregue e arraste = laço. Shift junta, Ctrl tira. O botão do meio ou o direito movem a vista."),
    "pt:poligono": IDIOMA.t("Clique os vértices do polígono; Enter ou duplo clique fecha e seleciona os pontos lá dentro. Backspace tira o último; Esc cancela. Shift junta, Ctrl tira."),
    "pt:linha": IDIOMA.t("Clique numa polilinha fechada do desenho (por exemplo uma área do DXF): seleciona os pontos lá dentro. Shift junta, Ctrl tira.") };
  const FERR = [["pt:selecionar", IDIOMA.t("Selecionar"), IDIOMA.t("Clique num ponto; clique-clique = retângulo; arrastar = laço"), "M3 3h6M3 3v6M17 17h-6M17 17v-6M7 7l6 6"],
    ["pt:poligono", IDIOMA.t("Polígono"), IDIOMA.t("Selecionar os pontos dentro de um polígono desenhado"), "M4 15 3 6l7-3 7 4-2 9z"],
    ["pt:linha", IDIOMA.t("Dentro de linhas"), IDIOMA.t("Selecionar os pontos dentro de polilinhas fechadas do desenho (áreas de um DXF)"), "M3 4h14v12H3zM7 8h1M11 8h1M9 11h1M7 13h1M12 12h1"]];
  function usarFerr(f) {
    pol = null; ret = null; laco = null;
    if (!window.PONTOS.visiveis()) { window.PONTOS.mostrar(true); }   // só se selecionam os pontos à vista
    if (f === "pt:linha") {   // polilinhas fechadas já selecionadas no Desenho: usa-as logo
      const ids = window.CAD?.selecionados?.() || [], ls = (window.CAD?.linhas?.() || []).filter((l) => ids.includes(l.id) && l.fechada && l.pts.length >= 3);
      if (ls.length) { dentroDasLinhas(); return; }
    }
    ferramenta(f);
  }
  // as polilinhas fechadas selecionadas no Desenho: os pontos dentro delas (a ferramenta passa a Selecionar)
  function dentroDasLinhas(m = "novo") {   // m: "novo" ou "juntar"
    const ids = window.CAD?.selecionados?.() || [], ls = (window.CAD?.linhas?.() || []).filter((l) => ids.includes(l.id) && l.fechada && l.pts.length >= 3);
    if (!ls.length) { mensagem(IDIOMA.t("Selecione no Desenho uma ou mais polilinhas fechadas."), true); return; }
    if (!window.PONTOS.visiveis()) window.PONTOS.mostrar(true);
    ferramenta("pt:selecionar");
    aplicar(dentroDe(ls.map((l) => l.pts.map((q) => [q[0], q[1]]))), m, ls.length === 1 ? IDIOMA.t("Dentro de 1 polilinha") : IDIOMA.t("Dentro de {n} polilinhas", { n: ls.length }));
  }
  // botões na sub-barra do separador Pontos (fita) — o estado "carregado" vem do ferramenta() da página
  function botoesFita() {
    const g = document.querySelector('#ferramentas .ferr-grupo[data-grupo="sep-pontos"]');
    if (!g || g.querySelector("[data-pps]")) return;
    const s = document.createElement("div"); s.className = "fita-sec sep-extra"; s.dataset.pps = "1";
    s.innerHTML = `<div class="fita-bts"></div><div class="fita-rot">${IDIOMA.t("Selecionar")}</div>`;
    for (const [f, txt, dica, d] of FERR) {
      const b = document.createElement("button"); b.type = "button"; b.title = dica; b.dataset.ferr = f; b.setAttribute("aria-pressed", "false");
      b.innerHTML = `<svg class="fita-ic" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="${d}"/></svg><span class="fita-nome" data-curto="${txt}">${txt}</span>`;
      b.addEventListener("click", () => usarFerr(f));
      s.querySelector(".fita-bts").appendChild(b);
    }
    const ac = [...g.querySelectorAll(".fita-sec .fita-rot")].find((r) => r.textContent === IDIOMA.t("Ações"))?.parentElement;
    ac ? ac.after(s) : g.appendChild(s);
  }
  // no painel dos Pontos (serve também na disposição em coluna): as ferramentas e o "Repor"
  function bloco() {
    const caixaP = document.getElementById("pontos-painel"), gest = caixaP?.querySelector("#pp-gestor");
    if (!gest) return;
    let b = caixaP.querySelector("#pps-bloco");
    if (!b) { b = document.createElement("div"); b.id = "pps-bloco"; b.style.margin = "0 0 10px"; gest.before(b); }
    b.innerHTML = `<div class="nota" style="margin:0 0 4px">${IDIOMA.t("Selecionar pontos no desenho")}${sel.size ? " · " + IDIOMA.t("<b>{n}</b> selecionados", { n: nfmt(sel.size) }) : ""}</div>
      <div class="grupo-botoes">${FERR.map(([f, txt, dica]) => `<button type="button" data-pps-f="${f}" title="${dica}">${txt}</button>`).join("")}</div>
      ${apagados ? `<div class="grupo-botoes" style="margin-top:6px"><button type="button" data-pps-repor title="${IDIOMA.t("Voltar a pôr os pontos apagados, tal como estavam")}">${apagados.length === 1 ? IDIOMA.t("Repor 1 ponto apagado") : IDIOMA.t("Repor {n} pontos apagados", { n: nfmt(apagados.length) })}</button></div>` : ""}`;
    b.querySelectorAll("[data-pps-f]").forEach((x) => x.onclick = () => usarFerr(x.dataset.ppsF));
    b.querySelector("[data-pps-repor]")?.addEventListener("click", repor);
  }
  let ultBloco = -1;
  setInterval(() => { botoesFita(); if (!document.getElementById("pps-bloco") || ultBloco !== versao) { ultBloco = versao; bloco(); } }, 400);

  /* ---------------------------------------------------------------- rato */
  const pr = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  // o botão esquerdo é da seleção: não deixa a página arrastar a vista nem tratar o clique
  cv.addEventListener("mousedown", (e) => {
    if (!ehPt() || e.button !== 0) return;
    e.stopImmediatePropagation(); e.preventDefault(); baixo = true;
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();   // (o Esc e o Delete têm de chegar ao desenho)
    const [sx, sy] = pr(e);
    if (S.ferr === "pt:selecionar" && !ret) laco = { pts: [paraMundo(sx, sy)], sx, sy, moveu: false };
  }, true);
  window.addEventListener("mousemove", (e) => {
    if (!ehPt()) return;
    const [sx, sy] = pr(e); rato = paraMundo(sx, sy);
    if (laco && (e.buttons & 1)) {
      if (!laco.moveu && Math.hypot(sx - laco.sx, sy - laco.sy) > 5) laco.moveu = true;
      const u = laco.pts[laco.pts.length - 1], [ux, uy] = paraEcra(u[0], u[1]);
      if (laco.moveu && Math.hypot(sx - ux, sy - uy) > 3) laco.pts.push(rato);
    }
    if (laco?.moveu || ret || pol) desenharLeve();
  });
  window.addEventListener("mouseup", (e) => {
    if (!ehPt() || e.button !== 0 || !baixo) return;
    baixo = false;
    const [sx, sy] = pr(e), dentroCv = sx >= 0 && sy >= 0 && sx <= cv.clientWidth && sy <= cv.clientHeight;
    const L = laco; laco = null;
    if (S.ferr === "pt:selecionar") {
      if (L?.moveu) { L.pts.push(paraMundo(sx, sy)); aplicar(dentroDe([L.pts]), modo(e), IDIOMA.t("Laço")); return; }
      if (!dentroCv || !L && !ret) return;
      const w = paraMundo(sx, sy);
      if (ret) {   // segundo canto do retângulo
        const a = ret; ret = null;
        if (Math.hypot(...paraEcra(a[0], a[1]).map((v, k) => v - [sx, sy][k])) < 4) { desenhar(); return; }
        aplicar(dentroDe([[a, [w[0], a[1]], w, [a[0], w[1]]]]), modo(e), IDIOMA.t("Retângulo")); return;
      }
      const p = window.PONTOS.pontoEm(sx, sy);
      if (p) { aplicar([p], modo(e).replace("tirar", sel.has(String(p.num)) ? "tirar" : "juntar")); return; }
      ret = w; desenharLeve(); mensagem(IDIOMA.t("Retângulo: clique no canto oposto (Esc cancela)."));
      return;
    }
    if (!dentroCv) return;
    if (S.ferr === "pt:poligono") { (pol = pol || []).push(paraMundo(sx, sy)); desenharLeve(); return; }
    if (S.ferr === "pt:linha") {
      let melhor = null, dm = 10;
      for (const l of window.CAD?.linhas?.() || []) {
        if (!l.fechada || l.pts.length < 3) continue;
        for (let i = 0; i < l.pts.length; i++) { const a = paraEcra(l.pts[i][0], l.pts[i][1]), b = paraEcra(l.pts[(i + 1) % l.pts.length][0], l.pts[(i + 1) % l.pts.length][1]);
          const vx = b[0] - a[0], vy = b[1] - a[1], t = Math.max(0, Math.min(1, ((sx - a[0]) * vx + (sy - a[1]) * vy) / (vx * vx + vy * vy || 1))), d = Math.hypot(a[0] + t * vx - sx, a[1] + t * vy - sy);
          if (d < dm) { dm = d; melhor = l; } }
      }
      if (!melhor) { mensagem(IDIOMA.t("Clique em cima de uma polilinha fechada do desenho."), true); return; }
      aplicar(dentroDe([melhor.pts.map((q) => [q[0], q[1]])]), modo(e), IDIOMA.t("Dentro da polilinha ({camada})", { camada: melhor.camada }));
    }
  });
  function fecharPol(e) {
    const P = pol; pol = null;
    if (!P || P.length < 3) { mensagem(IDIOMA.t("O polígono precisa de pelo menos 3 vértices."), true); desenhar(); return; }
    aplicar(dentroDe([P]), modo(e), IDIOMA.t("Polígono"));
  }
  cv.addEventListener("dblclick", (e) => {
    if (S.ferr !== "pt:poligono") return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (pol && pol.length > 3) pol.pop();   // o duplo clique pôs o último vértice duas vezes
    fecharPol(e);
  }, true);
  // o clique da página (cliqueAnalise) não serve nestas ferramentas
  cv.addEventListener("click", (e) => { if (ehPt()) { e.stopImmediatePropagation(); } }, true);

  /* ---------------------------------------------------------------- teclado */
  // (na janela, em captura, e antes do topo_historico.js: o Ctrl+Z depois de apagar pontos é o "Repor")
  window.addEventListener("keydown", (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) return;
    const pt = ehPt();
    if (pt && S.ferr === "pt:poligono" && pol) {
      if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); fecharPol(e); return; }
      if (e.key === "Backspace") { e.preventDefault(); e.stopImmediatePropagation(); pol.pop(); if (!pol.length) pol = null; desenharLeve(); return; }
    }
    if (e.key === "Escape" && (pol || ret || laco)) { e.stopImmediatePropagation(); pol = null; ret = null; laco = null; desenhar(); mensagem(IDIOMA.t("Cancelado.")); return; }
    if (e.key === "Escape" && sel.size && (pt || !window.CAD?.selecionados?.().length)) { limpar(); return; }
    if (pt && (e.key === "Delete") && sel.size) { e.preventDefault(); e.stopImmediatePropagation(); apagar(); return; }
    if (pt && apagados && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") { e.preventDefault(); e.stopImmediatePropagation(); repor(); }
  }, true);

  /* ---------------------------------------------------------------- desenho */
  const anterior = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = (...a) => {
    if (anterior) anterior(...a);
    if (sel.size && window.PONTOS.visiveis()) {   // os selecionados: um quadrado azul-claro
      const w = W(), h = H(); ctx.save(); ctx.strokeStyle = "#3fd0ff"; ctx.lineWidth = 1.6;
      for (const p of window.PONTOS.lista()) {
        if (!sel.has(String(p.num))) continue;
        const [x, y] = paraEcra(p.e - S.ox, p.n - S.oy); if (x < -8 || y < -8 || x > w + 8 || y > h + 8) continue;
        ctx.strokeRect(x - 5, y - 5, 10, 10);
      }
      ctx.restore();
    }
    if (!ehPt()) return;
    const traco = (P, fechar, cor, fundo) => {
      if (!P?.length) return;
      ctx.save(); ctx.strokeStyle = cor; ctx.fillStyle = fundo; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]); ctx.beginPath();
      P.forEach((q, i) => { const [x, y] = paraEcra(q[0], q[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      if (fechar) { ctx.closePath(); ctx.fill(); } ctx.stroke(); ctx.restore();
    };
    if (laco?.moveu) traco(laco.pts, true, "#3fd0ff", "rgba(63,208,255,.10)");
    if (ret && rato) traco([ret, [rato[0], ret[1]], rato, [ret[0], rato[1]]], true, "#3fd0ff", "rgba(63,208,255,.10)");
    if (pol) traco([...pol, ...(rato ? [rato] : [])], true, "#3fd0ff", "rgba(63,208,255,.10)");
  };

  window.SELPONTOS = { n: () => sel.size,
    todos: () => { if (!window.PONTOS.visiveis()) window.PONTOS.mostrar(true); aplicar(visiveis(), "novo", IDIOMA.t("Todos os pontos à vista")); }, versao: () => versao, selecionados, limpar, inverter, apagar, repor,
    temApagados: () => !!apagados, dentroDasLinhas, aproximar: () => window.PONTOS.enquadrar(selecionados()) };
})();
