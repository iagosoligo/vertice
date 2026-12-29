// topo_objetos.js — Gabinete: coluna "Objetos" à esquerda do desenho (à maneira do Prospector do Civil 3D). Passo 2 da
// disposição tipo CAD (passo 1: separadores em cima; passo 3: Propriedades e camadas à direita).
//   Árvore: Pontos, Superfícies, Desenho CAD (por camada), Parcelas, Cotas, Perfis e Obra (estradas, rotundas,
//   ligações, drenagem, ajustes). Em cada objeto: o olho mostra/esconde (o campo "visivel" de cada módulo; nas camadas,
//   a da camada), um clique abre o painel dele à direita (e escolhe-o, quando o módulo o permite) e um duplo clique
//   aproxima o desenho a ele. Recolhe-se com o botão do separador Vista ou Ctrl+Shift+O (fica lembrado).
// Só lê os módulos (window.PONTOS, SUPS, CAD, PARCELAS, COTAS, ANALISE, ESTRADAS…); refaz-se a cada gravação.
(function () {
  "use strict";
  const main = document.querySelector("main"), lateral = document.getElementById("lateral");
  if (!main || document.getElementById("objetos")) return;
  const CHAVE = "vertice:coluna-objetos", ABERTOS = "vertice:objetos-abertos";
  const N = () => window.NAVEGACAO;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let abertos = new Set(["pontos", "cad", "parcelas", "obra"]);
  try { const a = JSON.parse(localStorage.getItem(ABERTOS) || "null"); if (Array.isArray(a)) abertos = new Set(a); } catch (e) { /* nada */ }

  const col = document.createElement("aside");
  col.id = "objetos"; col.hidden = true; col.setAttribute("aria-label", IDIOMA.t("Objetos do desenho"));
  col.innerHTML = `<div class="obj-cab"><b>${IDIOMA.t("Objetos")}</b><button type="button" id="obj-fechar" title="${IDIOMA.t("Recolher a coluna (Ctrl+Shift+O)")}" aria-label="${IDIOMA.t("Recolher")}">‹</button></div><div class="obj-arv" role="tree"></div>`;
  main.insertBefore(col, main.firstChild);
  const arv = col.querySelector(".obj-arv");

  /* ---------------------------------------------------------------- geometria: aproximar a um objeto */
  // junta todos os pontos {x, y} ou [x, y] (coordenadas locais) que houver dentro do objeto
  function caixaDe(o, ac = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }, fundo = 0) {
    if (!o || fundo > 6) return ac;
    const junta = (x, y) => { if (Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) < 1e6 && Math.abs(y) < 1e6) { ac.x0 = Math.min(ac.x0, x); ac.y0 = Math.min(ac.y0, y); ac.x1 = Math.max(ac.x1, x); ac.y1 = Math.max(ac.y1, y); } };
    if (Array.isArray(o)) {
      if (o.length >= 2 && typeof o[0] === "number" && typeof o[1] === "number") { junta(o[0], o[1]); return ac; }
      for (const q of o) caixaDe(q, ac, fundo + 1);
      return ac;
    }
    if (typeof o === "object") {
      if (typeof o.x === "number" && typeof o.y === "number") junta(o.x, o.y);
      for (const [k, v] of Object.entries(o)) if (v && typeof v === "object" && !k.startsWith("_")) caixaDe(v, ac, fundo + 1);
    }
    return ac;
  }
  function aproximar(c) {
    if (!c || !(c.x1 >= c.x0)) { window.mensagem?.(IDIOMA.t("Esse objeto não tem posição no desenho."), true); return; }
    const dx = Math.max(1, c.x1 - c.x0), dy = Math.max(1, c.y1 - c.y0);
    S.cam.cx = (c.x0 + c.x1) / 2; S.cam.cy = (c.y0 + c.y1) / 2;
    S.cam.esc = 0.8 * Math.min(W() / dx, H() / dy);
    desenhar();
  }
  const mudou = () => { desenhar(); agendarGravacao(); montar(); };

  /* ---------------------------------------------------------------- os ramos */
  // cada ramo: {id, nome, n, itens: [{id, nome, extra, vis?, alternar?, abrir, ver}], abrir, ver, vis?, alternar?}
  function ramos() {
    const R = [], ir = (g, s) => () => N()?.irSub(g, s);
    // Pontos
    if (window.PONTOS) {
      const pts = window.PONTOS.lista() || [], cb = document.getElementById("pp-mostrar");
      R.push({ id: "pontos", nome: IDIOMA.t("Pontos"), n: pts.length, abrir: ir("dados", "pontos"), ver: () => window.PONTOS.enquadrar(),
        vis: cb ? cb.checked : undefined, alternar: cb ? () => cb.click() : null,
        itens: [{ id: "grupos", nome: IDIOMA.t("Grupos de pontos"), abrir: ir("dados", "grupos") }] });
    }
    // Superfícies
    if (window.SUPS?.opcoes) {
      const ss = window.SUPS.opcoes();
      R.push({ id: "sups", nome: IDIOMA.t("Superfícies"), n: ss.length, abrir: ir("terreno", "sups"),
        itens: ss.map((s) => ({ id: s.id, nome: s.nome, abrir: ir("terreno", "sups"),
          ver: () => { if (/em edição/.test(s.nome)) document.getElementById("btn-ajustar")?.click(); else location.href = `/app/topo.html?projeto=${encodeURIComponent(CTX.projeto)}&sup=${encodeURIComponent(s.id)}`; } })) });
    }
    // Referências: de cima para baixo, como no separador
    const rs = window.REFERENCIAS?.lista() || [], verR = ir("referencias", "lista"), orto = typeof ORTO !== "undefined" && ORTO.info;
    const itemR = (r) => ({ id: r.id, nome: r.nome, vis: r.visivel !== false, alternar: () => { r.visivel = r.visivel === false; mudou(); window.REFERENCIAS.atualizar(); }, abrir: verR, ver: () => window.REFERENCIAS.irPara(r.id) });
    R.push({ id: "referencias", nome: IDIOMA.t("Referências"), n: rs.length + (orto ? 1 : 0), abrir: verR,
      itens: [...rs.filter((r) => r.tipo === "dxf").map(itemR),
        ...(orto ? [{ id: "orto", nome: orto.nome, vis: document.getElementById("v-orto").checked, alternar: () => document.getElementById("v-orto").click(), abrir: verR, ver: () => irOrto() }] : []),
        ...rs.filter((r) => r.tipo !== "dxf").reverse().map(itemR)] });
    // Desenho CAD, por camada
    if (window.CAD) {
      const e = window.CAD.estado(), cont = new Map();
      for (const l of e.linhas || []) cont.set(l.camada, (cont.get(l.camada) || 0) + 1);
      for (const t of e.textos || []) cont.set(t.camada, (cont.get(t.camada) || 0) + 1);
      for (const i of e.insercoes || []) cont.set(i.camada, (cont.get(i.camada) || 0) + 1);
      const total = [...cont.values()].reduce((s, n) => s + n, 0);
      R.push({ id: "cad", nome: IDIOMA.t("Desenho CAD"), n: total, abrir: ir("desenho", "cad"),
        itens: (e.camadas || []).filter((c) => cont.get(c.nome)).map((c) => ({ id: c.nome, nome: c.nome, n: cont.get(c.nome), cor: c.cor,
          vis: c.visivel !== false, alternar: () => { const v = window.CAD.estado(); const cc = v.camadas.find((x) => x.nome === c.nome); if (cc) cc.visivel = cc.visivel === false; window.CAD.repor(v); mudou(); },
          abrir: ir("desenho", "cad"),
          ver: () => { const v = window.CAD.estado(); aproximar(caixaDe([...v.linhas.filter((l) => l.camada === c.nome).map((l) => l.pts), ...(v.textos || []).filter((t) => t.camada === c.nome).map((t) => t.pos), ...(v.insercoes || []).filter((t) => t.camada === c.nome).map((t) => t.pos)])); } })) });
    }
    // Parcelas
    if (window.PARCELAS) {
      const ps = window.PARCELAS.lista();
      R.push({ id: "parcelas", nome: IDIOMA.t("Parcelas"), n: ps.length, abrir: ir("desenho", "parcelas"),
        itens: ps.map((p) => ({ id: p.id, nome: p.nome, extra: window.PARCELAS.txtArea(window.PARCELAS.area(p)), cor: p.cor,
          vis: p.visivel !== false, alternar: () => { p.visivel = p.visivel === false; window.PARCELAS.atualizar(); montar(); },
          abrir: () => { N()?.irSub("desenho", "parcelas"); window.PARCELAS.selecionar(p.id); }, ver: () => aproximar(caixaDe(p.pts)) })) });
    }
    // Cotas
    if (window.COTAS) {
      const cs = window.COTAS.estado().cotas || [];
      const nomes = { distancia: IDIOMA.t("Distância"), area: IDIOMA.t("Área"), angulo: IDIOMA.t("Ângulo"), inclinacao: IDIOMA.t("Inclinação"), rumo: IDIOMA.t("Rumo"), coord: IDIOMA.t("Coordenadas") };
      R.push({ id: "cotas", nome: IDIOMA.t("Cotas"), n: cs.length, abrir: ir("desenho", "cotas"),
        itens: cs.map((c, i) => ({ id: c.id || String(i), nome: `${nomes[c.tipo] || c.tipo || IDIOMA.t("Cota")} ${i + 1}`, vis: c.visivel !== false,
          alternar: () => { c.visivel = c.visivel === false; mudou(); }, abrir: ir("desenho", "cotas"), ver: () => aproximar(caixaDe(c.pts)) })) });
    }
    // Perfis
    const perfis = window.ANALISE?.A?.perfis || [];
    R.push({ id: "perfis", nome: IDIOMA.t("Perfis"), n: perfis.length, abrir: ir("analise", "perfis"),
      itens: perfis.map((p) => ({ id: p.id, nome: p.nome || IDIOMA.t("Perfil"), vis: p.visivel !== false, alternar: () => { p.visivel = p.visivel === false; mudou(); },
        abrir: ir("analise", "perfis"), ver: () => aproximar(caixaDe([p.linha, p.pis])) })) });
    // Obra
    const obra = [];
    const tipo = (mod, sub, nome) => {
      const M = window[mod]; if (!M?.lista) return;
      const l = M.lista() || [];
      obra.push({ id: sub, nome, n: l.length, abrir: ir("obra", sub),
        itens: l.map((o) => ({ id: o.id, nome: o.nome || nome, vis: o.visivel !== false, alternar: () => { o.visivel = o.visivel === false; mudou(); },
          abrir: () => { N()?.irSub("obra", sub); if (typeof M.abrir === "function") M.abrir(o.id); }, ver: () => aproximar(caixaDe(o)) })) });
    };
    tipo("ESTRADAS", "estradas", IDIOMA.t("Estradas")); tipo("ROTUNDAS", "rotundas", IDIOMA.t("Rotundas")); tipo("LIGACOES", "ligacoes", IDIOMA.t("Ligações"));
    tipo("DRENAGEM", "drenagem", IDIOMA.t("Drenagem")); tipo("AJUSTES", "ajustes", IDIOMA.t("Ajustes"));
    R.push({ id: "obra", nome: IDIOMA.t("Obra"), n: obra.reduce((s, o) => s + o.n, 0), abrir: () => N()?.irGrupo("obra"), sub: obra });
    return R;
  }

  /* ---------------------------------------------------------------- desenhar a árvore */
  let acoes = new Map(), seq = 0;
  const olho = (it) => it.alternar ? `<button type="button" class="obj-olho" data-k="${guardar(it, "alternar")}" aria-pressed="${it.vis !== false}" title="${it.vis !== false ? IDIOMA.t("Esconder") : IDIOMA.t("Mostrar")}">${it.vis !== false ? "◉" : "○"}</button>` : `<span class="obj-olho"></span>`;
  function guardar(it, qual) { const k = "a" + seq++; acoes.set(k, () => it[qual]?.()); return k; }
  function linha(it, nivel, chave, temFilhos) {
    const ab = temFilhos && abertos.has(chave);
    return `<div class="obj-l" role="treeitem" style="--n:${nivel}" ${temFilhos ? `aria-expanded="${ab}"` : ""} data-abrir="${guardar(it, "abrir")}" data-ver="${guardar(it, "ver")}" title="${IDIOMA.t("Clique: abrir · duplo clique: aproximar")}">
      ${temFilhos ? `<button type="button" class="obj-seta" data-alt="${esc(chave)}" aria-label="${ab ? IDIOMA.t("Fechar") : IDIOMA.t("Abrir")}">${ab ? "▾" : "▸"}</button>` : `<span class="obj-seta"></span>`}
      ${olho(it)}${it.cor ? `<span class="obj-cor" style="background:${esc(it.cor)}"></span>` : ""}
      <span class="obj-nome">${esc(it.nome)}</span>${it.n != null ? `<span class="obj-n">${it.n}</span>` : it.extra ? `<span class="obj-n">${esc(it.extra)}</span>` : ""}</div>`;
  }
  function montar() {
    if (col.hidden) return;
    acoes = new Map(); seq = 0;
    let h = "";
    for (const r of ramos()) {
      const filhos = r.sub || r.itens || [];
      h += linha(r, 0, r.id, filhos.length > 0);
      if (!abertos.has(r.id)) continue;
      for (const f of filhos) {
        const netos = f.itens || [], ch = r.id + "/" + f.id;
        h += linha(f, 1, ch, netos.length > 0);
        if (netos.length && abertos.has(ch)) for (const n of netos) h += linha(n, 2, ch + "/" + n.id, false);
      }
    }
    const topo = arv.scrollTop;
    arv.innerHTML = h || `<p class="nota">${IDIOMA.t("Abra uma superfície ou comece sem superfície.")}</p>`;
    arv.scrollTop = topo;
  }
  let t = null;
  const agendar = () => { clearTimeout(t); t = setTimeout(montar, 150); };
  arv.addEventListener("click", (e) => {
    const alt = e.target.closest("[data-alt]");
    if (alt) { const k = alt.dataset.alt; abertos.has(k) ? abertos.delete(k) : abertos.add(k); try { localStorage.setItem(ABERTOS, JSON.stringify([...abertos])); } catch (er) { /* nada */ } montar(); return; }
    const o = e.target.closest(".obj-olho[data-k]");
    if (o) { acoes.get(o.dataset.k)?.(); agendar(); return; }
    const l = e.target.closest(".obj-l");
    if (!l) return;
    arv.querySelectorAll(".obj-l.sel").forEach((x) => x.classList.remove("sel")); l.classList.add("sel");
    const k = l.dataset.abrir; clearTimeout(l._t); l._t = setTimeout(() => acoes.get(k)?.(), 220);   // à espera de um duplo clique
  });
  arv.addEventListener("dblclick", (e) => {
    const l = e.target.closest(".obj-l"); if (!l || e.target.closest("[data-alt], .obj-olho")) return;
    clearTimeout(l._t); acoes.get(l.dataset.ver)?.();
  });

  // refazer quando o desenho muda (cada gravação), ao carregar e quando o painel muda
  const agAntes = window.agendarGravacao;
  if (typeof agAntes === "function") window.agendarGravacao = function () { const r = agAntes.apply(this, arguments); agendar(); return r; };
  const carAntes = window.carregarSuperficie;
  if (typeof carAntes === "function") window.carregarSuperficie = function () { const r = carAntes.apply(this, arguments); agendar(); return r; };
  window.CAD?.aoMudar?.(agendar);
  const faixa = document.getElementById("nav-subs");
  if (faixa) new MutationObserver(agendar).observe(faixa, { childList: true });

  /* ---------------------------------------------------------------- mostrar / recolher */
  let querer = true;
  try { querer = localStorage.getItem(CHAVE) !== "0"; } catch (e) { /* nada */ }
  function aplicar() {
    // só com o desenho aberto (o painel lateral aparece com a superfície ou "sem superfície")
    const pode = lateral && !lateral.hidden;
    col.hidden = !(pode && querer);
    document.querySelectorAll("[data-objetos-alt]").forEach((b) => b.setAttribute("aria-pressed", String(querer)));
    window.dispatchEvent(new Event("resize"));
    montar();
  }
  function alternar(v) { querer = v === undefined ? !querer : !!v; try { localStorage.setItem(CHAVE, querer ? "1" : "0"); } catch (e) { /* nada */ } aplicar(); }
  col.querySelector("#obj-fechar").onclick = () => alternar(false);
  if (lateral) new MutationObserver(aplicar).observe(lateral, { attributes: true, attributeFilter: ["hidden"] });
  window.addEventListener("keydown", (e) => { if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "o") { e.preventDefault(); alternar(); } });

  /* ---------------------------------------------------------------- estilo */
  const css = document.createElement("style");
  css.textContent = `
  main { --obj-0: 220px; } @media (max-width: 1400px) { main { --obj-0: 184px; } }
  main:has(> #objetos:not([hidden])) { grid-template-columns: var(--obj-w, var(--obj-0)) 1fr auto; }
  main:has(> #objetos:not([hidden])):has(#lateral[hidden]) { grid-template-columns: var(--obj-w, var(--obj-0)) 1fr; }
  #objetos { display: flex; flex-direction: column; min-height: 0; overflow: hidden; border-right: 1px solid var(--linha); background: var(--painel, var(--fundo)); font-size: 12px; }
  #objetos .obj-cab { display: flex; align-items: center; justify-content: space-between; padding: 6px 8px; border-bottom: 1px solid var(--linha);
    font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--suave); }
  #objetos .obj-cab button { padding: 0 6px; height: 20px; border: 0; background: none; color: var(--suave); font-size: 14px; }
  #objetos .obj-arv { flex: 1; overflow: auto; padding: 4px 0 12px; }
  #objetos .obj-l { display: flex; align-items: center; gap: 3px; padding: 2px 6px 2px calc(4px + var(--n) * 14px); cursor: default; white-space: nowrap; user-select: none; }
  #objetos .obj-l:hover { background: var(--elevado); }
  #objetos .obj-l.sel { background: var(--destaque-suave); color: var(--destaque); }
  #objetos .obj-l[style*="--n:0"] { font-weight: 600; margin-top: 3px; }
  #objetos .obj-seta, #objetos .obj-olho { flex: none; width: 16px; height: 18px; padding: 0; border: 0; background: none; color: var(--suave); font-size: 11px; line-height: 18px; text-align: center; }
  #objetos .obj-olho[aria-pressed=false] { opacity: .55; }
  #objetos .obj-seta { font-size: 13px; color: var(--texto); opacity: .7; }
  #objetos .obj-cor { flex: none; width: 9px; height: 9px; border-radius: 2px; margin-right: 2px; }
  #objetos .obj-nome { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  #objetos .obj-n { flex: none; color: var(--suave); font-size: 11px; font-weight: 400; }
  #objetos .nota { padding: 8px; }
  @media (max-width: 800px) { #objetos { display: none; } main:has(> #objetos) { grid-template-columns: 1fr !important; } }`;
  document.head.appendChild(css);
  window.OBJETOS = { alternar, montar, atualizar: agendar, visivel: () => !col.hidden };
  setTimeout(aplicar, 0);
})();
