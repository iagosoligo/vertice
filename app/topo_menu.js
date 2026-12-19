// topo_menu.js — Menu do botão direito no desenho do Gabinete (como nos CAD).
//   - Carregar e largar o botão direito sem mexer o rato abre o menu; carregar e arrastar continua a mover a vista.
//   - O que aparece depende do que está selecionado (fase 1):
//       pontos selecionados: Adicionar ao grupo ▸, Tirar do grupo ▸, Criar grupo com a seleção…, Aproximar, Inverter,
//         Limpar, Apagar;
//       polilinhas fechadas selecionadas no Desenho: Pontos dentro ▸ (Selecionar / Juntar), Apagar os pontos fora…,
//         Apagar os pontos dentro….
//   - Submenus, teclado (setas, Enter, Esc) e clique fora fecha. Outros módulos podem acrescentar opções com
//     window.MENU_CONTEXTO.registar((ctx) => [itens]); item: { rot, acao, sub: [itens], perigo, titulo, sep, cab }.
//   Grupos: os grupos são dinâmicos e todas as condições de "incluir" têm de se cumprir; por isso, num grupo com outras
//   condições, "Adicionar" põe os números num grupo auxiliar "<nome> · manual" incluído nele. "Tirar" tira-os dos
//   números (do grupo ou do auxiliar) e, se o grupo tiver outras condições, põe-nos nas exclusões.
(function () {
  "use strict";
  if (typeof cv === "undefined") return;
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const nfmt = (n) => Number(n).toLocaleString(IDIOMA.locale);
  // fornecedores de opções: { fn(ctx) -> itens, ordem (menor primeiro), exclusivo (sozinho, p. ex. a meio de um
  // comando), vazio (só quando mais nenhum tem opções: o clique num sítio sem nada selecionado) }
  const fornecedores = [];
  function registar(fn, o = {}) { fornecedores.push({ fn, ordem: o.ordem ?? 50, exclusivo: !!o.exclusivo, vazio: !!o.vazio }); }

  /* ---------------------------------------------------------------- o menu */
  let niveis = [];   // [{ el, itens, i }]
  const aberto = () => niveis.length > 0;
  function fechar() { for (const n of niveis) n.el.remove(); niveis = []; }
  function fecharDesde(k) { while (niveis.length > k) niveis.pop().el.remove(); }
  function nivel(itens, x, y, k) {
    fecharDesde(k);
    const el = document.createElement("div"); el.className = "mc-menu"; el.setAttribute("role", "menu");
    el.innerHTML = itens.map((it, i) => it.sep ? `<div class="mc-sep" role="separator"></div>`
      : it.cab ? `<div class="mc-cab">${esc(it.cab)}</div>`
      : `<button type="button" role="menuitem" class="mc-it${it.perigo ? " perigo" : ""}" data-i="${i}" ${it.desligado ? "disabled" : ""} title="${esc(it.titulo || "")}">
           <span>${esc(it.rot)}</span>${it.sub ? `<span class="mc-seta">▸</span>` : ""}</button>`).join("");
    document.body.appendChild(el);
    const w = el.offsetWidth, h = el.offsetHeight;   // não sair da janela
    if (x + w > innerWidth - 4) x = k ? niveis[k - 1].el.getBoundingClientRect().left - w + 2 : innerWidth - w - 4;
    if (y + h > innerHeight - 4) y = Math.max(4, innerHeight - h - 4);
    el.style.left = `${Math.max(4, x)}px`; el.style.top = `${y}px`;
    const n = { el, itens, i: -1 }; niveis[k] = n;
    el.addEventListener("mousemove", (e) => {
      const b = e.target.closest(".mc-it"); if (!b || b.disabled) return;
      const i = +b.dataset.i; if (n.i === i) return;
      marcar(k, i);
      clearTimeout(n.t); n.t = setTimeout(() => { if (itens[i].sub) abrirSub(k, i); else fecharDesde(k + 1); }, 150);
    });
    el.addEventListener("click", (e) => { const b = e.target.closest(".mc-it"); if (b && !b.disabled) escolher(k, +b.dataset.i); });
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    return n;
  }
  function marcar(k, i) {
    const n = niveis[k]; n.i = i;
    n.el.querySelectorAll(".mc-it").forEach((b) => b.classList.toggle("ativo", +b.dataset.i === i));
    n.el.querySelector(`.mc-it[data-i="${i}"]`)?.focus({ preventScroll: true });
  }
  function abrirSub(k, i) {
    const it = niveis[k].itens[i]; if (!it?.sub?.length) return;
    const r = niveis[k].el.querySelector(`.mc-it[data-i="${i}"]`).getBoundingClientRect();
    nivel(it.sub, r.right - 2, r.top - 4, k + 1);
  }
  function escolher(k, i) {
    const it = niveis[k]?.itens[i]; if (!it || it.desligado) return;
    if (it.sub) { abrirSub(k, i); const p = niveis[k + 1]; if (p) marcar(k + 1, proximo(p.itens, -1, 1)); return; }
    fechar();
    Promise.resolve().then(() => it.acao?.()).catch((e) => mensagem(String(e?.message || e), "erro"));
  }
  const ativavel = (it) => it && !it.sep && !it.cab && !it.desligado;
  function proximo(itens, i, d) { for (let k = 1; k <= itens.length; k++) { const j = (i + d * k + itens.length * 2) % itens.length; if (ativavel(itens[j])) return j; } return i; }
  function abrir(x, y, itens) { fechar(); if (itens.length) nivel(itens, x, y, 0); }

  // teclado: em captura e antes dos outros módulos (este ficheiro carrega cedo), para o Esc só fechar o menu
  window.addEventListener("keydown", (e) => {
    if (!aberto()) return;
    const k = niveis.length - 1, n = niveis[k];
    const parar = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.key === "Escape" || e.key === "ArrowLeft") { parar(); if (k && e.key === "ArrowLeft") { fecharDesde(k); niveis[k - 1].el.querySelector(".mc-it.ativo")?.focus(); } else if (e.key === "Escape") fechar(); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { parar(); marcar(k, proximo(n.itens, n.i, e.key === "ArrowDown" ? 1 : -1)); return; }
    if (e.key === "ArrowRight") { parar(); if (n.itens[n.i]?.sub) escolher(k, n.i); return; }
    if (e.key === "Enter" || e.key === " ") { parar(); if (n.i >= 0) escolher(k, n.i); return; }
    if (e.key === "Tab") { parar(); return; }
    fechar();
  }, true);
  // clique fora fecha (e não faz mais nada: não seleciona nem começa uma janela)
  window.addEventListener("mousedown", (e) => {
    if (!aberto() || e.target.closest?.(".mc-menu")) return;
    fechar();
    if (e.target === cv) { e.stopImmediatePropagation(); e.preventDefault(); }
  }, true);
  window.addEventListener("resize", fechar);
  window.addEventListener("blur", fechar);
  cv.addEventListener("wheel", fechar, { passive: true });

  /* ---------------------------------------------------------------- o botão direito no desenho */
  let dir = null;
  cv.addEventListener("mousedown", (e) => {
    if (e.button !== 2) return;
    dir = { x: e.clientX, y: e.clientY };
    // a lista dos grupos (o servidor conta os pontos de cada um: com muitos pontos pesa, por isso no máximo a cada 15 s)
    if (window.SELPONTOS?.n?.() && Date.now() - lidoEm > 15000) lerGrupos().catch(() => {});
  }, true);
  window.addEventListener("mouseup", (e) => {
    if (e.button !== 2 || !dir) return;
    const d = dir; dir = null;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 4) return;   // arrastou: moveu a vista
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top, [wx, wy] = paraMundo(sx, sy);
    const ctx = { sx, sy, wx, wy };
    const corre = (f) => { try { return f.fn(ctx) || []; } catch (er) { console.error(er); return []; } };
    const ord = fornecedores.slice().sort((a, b) => a.ordem - b.ordem);
    // um "exclusivo" com opções (a meio de um comando) fica sozinho; os "vazio" só quando nenhum outro tem opções
    const excl = ord.filter((f) => f.exclusivo).map(corre).find((l) => l.length);
    let partes = excl ? [excl] : ord.filter((f) => !f.exclusivo && !f.vazio).map(corre).filter((l) => l.length);
    if (!excl && !partes.length) partes = ord.filter((f) => f.vazio).map(corre).filter((l) => l.length);
    const itens = partes.flatMap((l, i) => (i ? [{ sep: true }, ...l] : l));
    if (itens.length) abrir(e.clientX + 2, e.clientY + 2, itens);
  });

  /* ---------------------------------------------------------------- números dos pontos (como o grupos.py) */
  const ehInt = (s) => /^\d+$/.test(s);
  function comprimir(nums) {
    const ints = [...new Set(nums.map(String).filter(ehInt).map(Number))].sort((a, b) => a - b);
    const outros = [...new Set(nums.map(String).filter((s) => !ehInt(s)))].sort();
    const partes = [];
    for (let i = 0; i < ints.length;) { let j = i; while (j + 1 < ints.length && ints[j + 1] === ints[j] + 1) j++; partes.push(i === j ? String(ints[i]) : `${ints[i]}-${ints[j]}`); i = j + 1; }
    return [...partes, ...outros].join(", ");
  }
  function ler(txt) {   // "1-100, 205, PT3" -> { iv: [[a, b]...], tx: Set }
    const iv = [], tx = new Set();
    for (const p of String(txt || "").split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean)) {
      const m = p.match(/^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)$/);
      if (m) { const a = +m[1], b = +m[2]; iv.push([Math.min(a, b), Math.max(a, b)]); }
      else if (/^\d+(?:\.\d+)?$/.test(p)) iv.push([+p, +p]);
      else tx.add(p.toUpperCase());
    }
    return { iv, tx };
  }
  function escrever({ iv, tx }) {   // funde os intervalos (inteiros seguidos também) e escreve
    const s = iv.slice().sort((a, b) => a[0] - b[0]), out = [];
    for (const [a, b] of s) { const u = out[out.length - 1]; if (u && a <= u[1] + (Number.isInteger(a) && Number.isInteger(u[1]) ? 1 : 0)) u[1] = Math.max(u[1], b); else out.push([a, b]); }
    return [...out.map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)), ...[...tx].sort()].join(", ");
  }
  function unir(txt, nums) { const a = ler(txt), b = ler(comprimir(nums)); return escrever({ iv: [...a.iv, ...b.iv], tx: new Set([...a.tx, ...b.tx]) }); }
  function tirar(txt, nums) {   // os números de "nums" saem do texto (os intervalos partem-se)
    const a = ler(txt), ints = [...new Set(nums.map(String).filter(ehInt).map(Number))].sort((x, y) => x - y);
    const txs = new Set(nums.map((n) => String(n).toUpperCase()));
    const iv = [];
    for (let [x, y] of a.iv) {
      if (!Number.isInteger(x) || !Number.isInteger(y)) { if (!(x === y && ints.includes(x))) iv.push([x, y]); continue; }
      let lo = 0, hi = ints.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ints[m] < x) lo = m + 1; else hi = m; }   // o primeiro >= x
      for (let k = lo; k < ints.length && ints[k] <= y; k++) { if (ints[k] > x) iv.push([x, ints[k] - 1]); x = ints[k] + 1; }
      if (x <= y) iv.push([x, y]);
    }
    return escrever({ iv, tx: new Set([...a.tx].filter((t) => !txs.has(t))) });
  }

  /* ---------------------------------------------------------------- grupos */
  const api = (c) => `/api/projetos/${encodeURIComponent(CTX.projeto)}/${c}`;
  let gruposCache = [], lidoEm = 0;
  async function lerGrupos() { if (typeof CTX === "undefined" || !CTX?.projeto) return []; lidoEm = Date.now(); const d = await pedir(api("grupos")); gruposCache = d.grupos || []; return gruposCache; }
  const SUF = " · manual";
  const CAMPOS = ["codigos", "descricao", "origens", "fontes", "cota", "e", "n", "zona"];
  const preenchido = (v) => !(v == null || v === "" || (Array.isArray(v) && (!v.length || v.every((x) => x == null))));
  const outrasCondicoes = (g) => CAMPOS.some((k) => preenchido(g.incluir?.[k]));
  const novoId = (gs) => { let id; do { id = "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); } while (gs.some((g) => g.id === id)); return id; };
  const auxiliarDe = (gs, g) => gs.find((h) => (g.incluir?.grupos || []).includes(h.id) && h.nome === g.nome + SUF);
  async function gravarGrupos(gs, aviso) {
    const limpos = gs.map(({ pontos, resumo, ...g }) => g);
    await pedir(api("grupos"), { grupos: limpos });
    if (typeof gruposDoProjeto === "function") await gruposDoProjeto();
    window.GRUPOS_SUP?.recarregar?.();
    await lerGrupos().catch(() => {});
    mensagem(aviso);
  }
  async function adicionarAoGrupo(gid) {
    const nums = window.SELPONTOS.selecionados().map((p) => p.num); if (!nums.length) return;
    const gs = await lerGrupos(), g = gs.find((x) => x.id === gid); if (!g) return;
    g.incluir = g.incluir || {}; g.excluir = g.excluir || {};
    if (!outrasCondicoes(g)) g.incluir.numeros = unir(g.incluir.numeros, nums);
    else {   // as condições do grupo têm de se cumprir todas: os números vão para um grupo auxiliar incluído nele
      let h = auxiliarDe(gs, g);
      if (!h) {
        let nome = g.nome + SUF, k = 2; while (gs.some((x) => x.nome.toLowerCase() === nome.toLowerCase())) nome = `${g.nome}${SUF} ${k++}`;
        h = { id: novoId(gs), nome, incluir: {}, excluir: {}, cor: g.cor };
        gs.splice(gs.indexOf(g) + 1, 0, h); g.incluir.grupos = [...(g.incluir.grupos || []), h.id];
      }
      h.incluir = { ...(h.incluir || {}), numeros: unir(h.incluir?.numeros, nums) };
    }
    if (g.excluir.numeros) g.excluir.numeros = tirar(g.excluir.numeros, nums);   // estavam excluídos: deixam de estar
    await gravarGrupos(gs, nums.length === 1 ? IDIOMA.t("1 ponto acrescentado ao grupo “{grupo}”.", { grupo: g.nome }) : IDIOMA.t("{n} pontos acrescentados ao grupo “{grupo}”.", { n: nfmt(nums.length), grupo: g.nome }));
  }
  async function tirarDoGrupo(gid) {
    const nums = window.SELPONTOS.selecionados().map((p) => p.num); if (!nums.length) return;
    const gs = await lerGrupos(), g = gs.find((x) => x.id === gid); if (!g) return;
    g.incluir = g.incluir || {}; g.excluir = g.excluir || {};
    if (g.incluir.numeros) g.incluir.numeros = tirar(g.incluir.numeros, nums);
    const h = auxiliarDe(gs, g); if (h?.incluir?.numeros) h.incluir.numeros = tirar(h.incluir.numeros, nums);
    // se ainda podem entrar por outra via (condições ou outros grupos), ficam excluídos
    const outrosGrupos = (g.incluir.grupos || []).filter((id) => id !== h?.id);
    if (outrasCondicoes(g) || outrosGrupos.length) g.excluir.numeros = unir(g.excluir.numeros, nums);
    await gravarGrupos(gs, nums.length === 1 ? IDIOMA.t("1 ponto tirado do grupo “{grupo}”.", { grupo: g.nome }) : IDIOMA.t("{n} pontos tirados do grupo “{grupo}”.", { n: nfmt(nums.length), grupo: g.nome }));
  }
  async function criarGrupo() {
    const nums = window.SELPONTOS.selecionados().map((p) => p.num); if (!nums.length) return;
    const gs = await lerGrupos();
    const nome = prompt(IDIOMA.t("Nome do grupo novo ({nums} pontos):", { nums: nfmt(nums.length) }), IDIOMA.t("Grupo {n}", { n: gs.length + 1 }))?.trim(); if (!nome) return;
    if (gs.some((x) => x.nome.toLowerCase() === nome.toLowerCase())) { mensagem(IDIOMA.t("Já há um grupo “{nome}”.", { nome }), "erro"); return; }
    gs.push({ id: novoId(gs), nome, incluir: { numeros: comprimir(nums) }, excluir: {} });
    await gravarGrupos(gs, IDIOMA.t("Grupo “{nome}” criado com {n} pontos.", { nome, n: nfmt(nums.length) }));
  }

  /* ---------------------------------------------------------------- opções: pontos selecionados */
  registar(() => {
    const SP = window.SELPONTOS, n = SP?.n?.() || 0; if (!n) return [];
    const gs = gruposCache;
    const lista = (fn) => gs.length ? gs.map((g) => ({ rot: g.nome, acao: () => fn(g.id) })) : [{ cab: IDIOMA.t("(não há grupos)") }];
    return [
      { cab: n === 1 ? IDIOMA.t("1 ponto selecionado") : IDIOMA.t("{n} pontos selecionados", { n: nfmt(n) }) },
      { rot: IDIOMA.t("Adicionar ao grupo"), sub: [...lista(adicionarAoGrupo), { sep: true }, { rot: IDIOMA.t("Novo grupo com a seleção…"), acao: criarGrupo }] },
      { rot: IDIOMA.t("Tirar do grupo"), sub: lista(tirarDoGrupo), desligado: !gs.length },
      { rot: IDIOMA.t("Criar grupo com a seleção…"), acao: criarGrupo },
      { sep: true },
      { rot: IDIOMA.t("Aproximar"), acao: () => SP.aproximar() },
      { rot: IDIOMA.t("Inverter a seleção"), titulo: IDIOMA.t("Ficam selecionados os outros pontos à vista"), acao: () => SP.inverter() },
      { rot: IDIOMA.t("Limpar a seleção"), acao: () => SP.limpar() },
      { sep: true },
      { rot: IDIOMA.t("Apagar…"), perigo: true, acao: () => SP.apagar() },
    ];
  }, { ordem: 20 });
  /* ---------------------------------------------------------------- opções: polilinhas fechadas selecionadas */
  registar(() => {
    const SP = window.SELPONTOS; if (!SP || !window.PONTOS?.lista?.().length) return [];
    const ids = window.CAD?.selecionados?.() || [], ls = (window.CAD?.linhas?.() || []).filter((l) => ids.includes(l.id) && l.fechada && l.pts.length >= 3);
    if (!ls.length) return [];
    const k = ls.length;
    return [
      { cab: k === 1 ? IDIOMA.t("1 polilinha fechada") : IDIOMA.t("{n} polilinhas fechadas", { n: k }) },
      { rot: IDIOMA.t("Pontos dentro"), sub: [{ rot: IDIOMA.t("Selecionar"), acao: () => SP.dentroDasLinhas("novo") }, { rot: IDIOMA.t("Juntar à seleção"), acao: () => SP.dentroDasLinhas("juntar") }] },
      { rot: IDIOMA.t("Apagar os pontos fora…"), perigo: true, titulo: IDIOMA.t("Fica só com os pontos à vista dentro destas áreas (pede confirmação; Repor volta a pô-los)"),
        acao: async () => { SP.dentroDasLinhas("novo"); SP.inverter(); if (!SP.n()) { mensagem(k === 1 ? IDIOMA.t("Não há pontos à vista fora da área.") : IDIOMA.t("Não há pontos à vista fora das {k} áreas.", { k })); return; } await SP.apagar((t) => k === 1 ? IDIOMA.t("Apagar os {t} pontos fora da área?", { t }) : IDIOMA.t("Apagar os {t} pontos fora das {k} áreas?", { t, k })); } },
      { rot: IDIOMA.t("Apagar os pontos dentro…"), perigo: true, titulo: IDIOMA.t("Apaga os pontos à vista dentro destas áreas (pede confirmação; Repor volta a pô-los)"),
        acao: async () => { SP.dentroDasLinhas("novo"); if (!SP.n()) { mensagem(k === 1 ? IDIOMA.t("Não há pontos à vista dentro da área.") : IDIOMA.t("Não há pontos à vista dentro das {k} áreas.", { k })); return; } await SP.apagar((t) => k === 1 ? IDIOMA.t("Apagar os {t} pontos dentro da área?", { t }) : IDIOMA.t("Apagar os {t} pontos dentro das {k} áreas?", { t, k })); } },
    ];
  }, { ordem: 30 });

  /* ---------------------------------------------------------------- estilo */
  const css = document.createElement("style");
  css.textContent = `
  .mc-menu { position: fixed; z-index: 3000; min-width: 190px; max-width: 320px; max-height: 70vh; overflow-y: auto; padding: 4px; background: var(--painel, #1c2126);
    border: 1px solid var(--linha, #2e363d); border-radius: 6px; box-shadow: 0 8px 24px rgba(0,0,0,.45); font: 12.5px var(--letra, "Segoe UI"), sans-serif; }
  .mc-menu .mc-it { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 16px; height: 26px; padding: 0 10px; margin: 0;
    border: 0; border-radius: 4px; background: none; color: var(--texto, #e6e8ea); text-align: left; font: inherit; cursor: default; outline: none; }
  .mc-menu .mc-it span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mc-menu .mc-it.ativo, .mc-menu .mc-it:hover:not(:disabled) { background: var(--elevado, #2a3138); }
  .mc-menu .mc-it.perigo { color: #ff8a80; }
  .mc-menu .mc-it:disabled { opacity: .45; }
  .mc-menu .mc-seta { color: var(--suave, #9aa3ab); font-size: 10px; }
  .mc-menu .mc-sep { height: 1px; margin: 4px 6px; background: var(--linha, #2e363d); }
  .mc-menu .mc-cab { padding: 4px 10px 3px; color: var(--suave, #9aa3ab); font-size: 11px; }`;
  document.head.appendChild(css);

  lerGrupos().catch(() => {});   // para o primeiro menu já ter a lista dos grupos
  window.MENU_CONTEXTO = { registar, abrir, fechar, aberto,
    _numeros: { comprimir, unir, tirar } };   // (_numeros: para testar)
})();
