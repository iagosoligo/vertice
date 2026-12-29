// layout.js — Editor de layouts de impressão (página Layout). Formato dos elementos: ver layout.py.
// A folha desenha-se em SVG (mm de papel, y para baixo); o mesmo desenho, sem a seleção, é o que vai para o PDF.
// Escolher: clique (o grupo todo), Alt+clique (só a peça), Shift+clique (junta), arrastar no vazio (retângulo).
// Mover: arrastar ou setas. Escalar: os cantos da seleção (os textos crescem com ela). Propriedades à direita.
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v, c = 1) => Number(v).toLocaleString("pt-PT", { minimumFractionDigits: 0, maximumFractionDigits: c });
  const PID = new URLSearchParams(location.search).get("projeto");
  const FOLHAS = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841] };
  const FONTE = 1 / 0.716;          // altura das maiúsculas → tamanho da letra (Arial)
  const LINHA = 5 / 3;              // espaçamento das linhas (× altura)
  const NS = "http://www.w3.org/2000/svg";

  let L = null, lista = [], sel = new Set(), pilha = [], refazer = [], sujo = false, tGravar = null;
  let ferr = "selecionar", acao = null, espaco = false, linhaNova = null, janela = null;   // janela: 1.º canto do retângulo de seleção (mm do papel)
  const vista = { zoom: 1, ox: 0, oy: 0 };
  const svg = $("#folha");
  let caixas = new Map();           // id → {x0, y0, x1, y1} (mm), do último desenho
  const MODS = new Map(), aCarregar = new Map();   // desenhos para as vistas (/api/layout/modelo): "gabinete" ou "sigef|escala"
  const ESCALAS = [50, 100, 125, 150, 200, 250, 300, 400, 500, 600, 750, 800, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 2750, 3000, 3500, 4000, 4500, 5000, 6000, 7500, 8000, 10000, 12500, 15000, 17500, 20000, 25000, 30000, 40000, 50000, 75000, 100000];
  const chaveModelo = (e) => (e?.fonte === "sigef" ? `sigef|${Math.round(+e.escala || 1000)}` : "gabinete");
  function carregarModelo(forcar, e) {
    const ch = chaveModelo(e);
    if (aCarregar.has(ch) && !forcar) return aCarregar.get(ch);
    const url = `/api/layout/modelo?projeto=${encodeURIComponent(PID)}` + (e?.fonte === "sigef" ? `&fonte=sigef&escala=${ch.split("|")[1]}` : "");
    const p = pedir(url).then((m) => { MODS.set(ch, m); desenhar(); painel(); return m; })
      .catch((x) => { aviso(e?.fonte === "sigef" ? IDIOMA.t("Não foi possível ler o desenho do SIGEF: {erro}", { erro: x.message }) : IDIOMA.t("Não foi possível ler o desenho do Gabinete: {erro}", { erro: x.message }), "erro"); });
    aCarregar.set(ch, p);
    return p;
  }
  // o modelo de uma vista; enquanto o da escala nova não chega, serve outro da mesma fonte
  function modeloDe(e) {
    const ch = chaveModelo(e);
    if (MODS.has(ch)) return MODS.get(ch);
    carregarModelo(false, e);
    if (e?.fonte === "sigef") for (const [k, m] of MODS) if (k.startsWith("sigef|")) return m;
    return null;
  }
  function recarregarModelos() {
    MODS.clear(); aCarregar.clear();
    for (const e of L?.elementos || []) if (e.tipo === "vista") carregarModelo(false, e);
  }

  async function pedir(url, corpo) {
    const r = await fetch(url, corpo === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.erro) throw new Error(d.erro || `Erro ${r.status}`);
    return d;
  }
  function aviso(t, tipo) {
    const el = document.createElement("div"); if (tipo) el.className = tipo; el.textContent = t;
    $("#avisos").appendChild(el); setTimeout(() => el.remove(), tipo === "erro" ? 9000 : 5000);
  }
  const tamanho = () => { const [w, h] = FOLHAS[L?.folha] || FOLHAS.A3; return L?.orientacao === "retrato" ? [h, w] : [w, h]; };
  const novoId = () => "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const porId = (id) => L.elementos.find((e) => e.id === id);

  /* ---------------------------------------------------------------- medir e partir texto */
  const medidor = document.createElement("canvas").getContext("2d");
  function largura(t, h, negrito) { medidor.font = `${negrito ? "bold " : ""}${h * FONTE * 10}px Arial`; return medidor.measureText(t).width / 10; }
  function linhasDe(e) {
    const blocos = String(e.texto ?? "").split("\n");
    if (!e.quebra) return blocos;
    const out = [];
    for (const b of blocos) {
      let atual = "";
      for (const p of b.split(" ")) {
        const t = atual ? atual + " " + p : p;
        if (atual && largura(t, e.h, e.negrito) * (e.larg || 1) > e.quebra) { out.push(atual); atual = p; } else atual = t;
      }
      out.push(atual);
    }
    return out;
  }

  /* ---------------------------------------------------------------- desenho dos elementos (SVG) */
  function svgElemento(e, editor) {
    const id = editor ? ` data-id="${e.id}"` : "";
    if (e.tipo === "linha") {
      const d = (e.pts || []).map((p, i) => `${i ? "L" : "M"}${(+p[0]).toFixed(3)} ${(+p[1]).toFixed(3)}`).join(" ") + (e.fechada ? " Z" : "");
      const tr = e.cor && +e.esp > 0 ? ` stroke="${e.cor}" stroke-width="${+e.esp}"${e.traco ? ` stroke-dasharray="${e.traco}"` : ""}` : ` stroke="none"`;
      const pr = e.preench ? ` fill="${e.preench}" fill-opacity="${e.opac ?? 1}"` : ` fill="none"`;
      const toque = editor ? `<path d="${d}" fill="none" stroke="transparent" stroke-width="${Math.max(1.5, 6 / vista.zoom)}"/>` : "";
      return `<g${id}><path d="${d}"${pr}${tr} stroke-linejoin="round" stroke-linecap="round"/>${toque}</g>`;
    }
    if (e.tipo === "circulo") {
      return `<g${id}><circle cx="${e.cx}" cy="${e.cy}" r="${e.r}" fill="${e.preench || "none"}" stroke="${e.cor || "none"}" stroke-width="${+e.esp || 0.18}"/></g>`;
    }
    if (e.tipo === "imagem") {
      return `<g${id}><image x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" href="${e.src}" preserveAspectRatio="none"/></g>`;
    }
    if (e.tipo === "vista") return svgVista(e, id, editor);
    if (e.tipo === "texto") {
      const h = +e.h || 2.5, ls = linhasDe(e), passo = h * LINHA, total = h + (ls.length - 1) * passo;
      const av = e.av || "base";
      // y da primeira linha de base
      const y0 = av === "topo" ? +e.y + h : av === "meio" ? +e.y - total / 2 + h : av === "baixo" ? +e.y - total + h : +e.y;
      const larg = +e.larg || 1, rot = +e.rot || 0;
      const tr = [rot ? `rotate(${-rot} ${e.x} ${e.y})` : "", larg !== 1 ? `translate(${e.x} 0) scale(${larg} 1) translate(${-e.x} 0)` : ""].filter(Boolean).join(" ");
      const spans = ls.map((l, k) => `<tspan x="${e.x}" y="${(y0 + k * passo).toFixed(3)}">${esc(l) || " "}</tspan>`).join("");
      return `<g${id}><text font-size="${(h * FONTE).toFixed(3)}" fill="${e.cor || "#000"}" text-anchor="${e.ah || "start"}"${e.negrito ? ' font-weight="bold"' : ""}${tr ? ` transform="${tr}"` : ""} xml:space="preserve">${spans}</text></g>`;
    }
    return "";
  }
  function svgVista(e, id, editor) {
    const s = (+e.escala || 500) / 1000, [cx, cy] = e.centro || [0, 0], vw = e.w * s, vh = e.h * s;
    const MOD = modeloDe(e);
    const moldura = e.moldura !== false ? `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="none" stroke="#000" stroke-width="0.35"/>` : "";
    const toque = editor ? `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="transparent"/>` : "";
    if (!MOD) return `<g${id}>${toque}${moldura}${editor ? `<text x="${e.x + 3}" y="${e.y + 6}" font-size="4" fill="#888">${IDIOMA.t("A carregar o desenho…")}</text>` : ""}</g>`;
    const cam = new Map(MOD.camadas.map((c) => [c.nome, c]));
    const vis = e.camadas ? new Set(e.camadas) : null;
    const ok = (n) => (vis ? vis.has(n) : cam.get(n)?.visivel !== false);
    const x0 = cx - vw / 2, x1 = cx + vw / 2, y0 = cy - vh / 2, y1 = cy + vh / 2;
    const dentro = (pts) => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const q of pts) { a = Math.min(a, q[0]); b = Math.min(b, q[1]); c = Math.max(c, q[0]); d = Math.max(d, q[1]); } return !(c < x0 || a > x1 || d < y0 || b > y1); };
    const esp = 0.25 * s, partes = [];
    for (const l of MOD.linhas) {
      if (!ok(l.camada) || !dentro(l.pts)) continue;
      const c = cam.get(l.camada), cor = c?.cor || "#000";
      const d = l.pts.map((q, i) => `${i ? "L" : "M"}${q[0].toFixed(3)} ${(-q[1]).toFixed(3)}`).join(" ") + (l.fechada ? " Z" : "");
      partes.push(`<path d="${d}" fill="${l.hatch ? cor : "none"}"${l.hatch ? ' fill-opacity="0.3"' : ""} stroke="${cor}" stroke-width="${esp.toFixed(4)}"${c?.tipo === "tracejada" ? ` stroke-dasharray="${(3 * s).toFixed(3)} ${(1.5 * s).toFixed(3)}"` : ""} stroke-linejoin="round"/>`);
    }
    for (const t of MOD.textos) {
      if (!ok(t.camada) || !dentro([t.pos])) continue;
      const h = t.h * s, cor = cam.get(t.camada)?.cor || "#000", centro = t.alinhar === "centro";
      const ls = String(t.texto).split("\n"), x = t.pos[0], y = -t.pos[1];
      const y0t = centro ? y - ((ls.length - 1) * h * 1.45) / 2 : y;
      partes.push(`<text font-size="${(h * FONTE).toFixed(4)}" fill="${cor}" text-anchor="${centro ? "middle" : "start"}"${centro ? ' dominant-baseline="central"' : ""}${t.rot ? ` transform="rotate(${-t.rot} ${x} ${y})"` : ""}>${ls.map((l, k) => `<tspan x="${x}" y="${(y0t + k * h * 1.45).toFixed(3)}">${esc(l)}</tspan>`).join("")}</text>`);
    }
    if (e.pontos) for (const q of MOD.pontos) {
      if (q.x < x0 || q.x > x1 || q.y < y0 || q.y > y1) continue;
      partes.push(`<circle cx="${q.x}" cy="${-q.y}" r="${(0.4 * s).toFixed(3)}" fill="#fff" stroke="#000" stroke-width="${(0.15 * s).toFixed(4)}"/>`
        + (e.nums ? `<text x="${q.x + 0.7 * s}" y="${-q.y - 0.5 * s}" font-size="${(1.5 * s * FONTE).toFixed(4)}" fill="#333">${esc(q.num)}</text>` : ""));
    }
    return `<g${id}>${toque}<svg x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" viewBox="${x0} ${-y1} ${vw} ${vh}" overflow="hidden" preserveAspectRatio="none">${partes.join("")}</svg>${moldura}</g>`;
  }
  // enquadra o desenho (camadas da vista) na moldura, com uma escala redonda
  function enquadrarVista(e, semDesfazer) {
    const MOD = modeloDe(e);
    if (!MOD) return;
    const cam = new Map(MOD.camadas.map((c) => [c.nome, c])), vis = e.camadas ? new Set(e.camadas) : null;
    const ok = (n) => (vis ? vis.has(n) : cam.get(n)?.visivel !== false);
    const pts = [...MOD.linhas.filter((l) => ok(l.camada)).flatMap((l) => l.pts), ...MOD.textos.filter((t) => ok(t.camada)).map((t) => t.pos), ...(e.pontos ? MOD.pontos.map((q) => [q.x, q.y]) : [])];
    if (!pts.length) { aviso(IDIOMA.t("A vista não tem desenho nessas camadas.")); if (semDesfazer) mudou(); return; }
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const dx = Math.max(...xs) - Math.min(...xs), dy = Math.max(...ys) - Math.min(...ys);
    if (!semDesfazer) instantaneo();
    e.centro = [+((Math.max(...xs) + Math.min(...xs)) / 2).toFixed(3), +((Math.max(...ys) + Math.min(...ys)) / 2).toFixed(3)];
    e.escala = ESCALAS.find((x) => x >= Math.max(dx * 1000 / e.w, dy * 1000 / e.h) * 1.05) || ESCALAS[ESCALAS.length - 1];
    mudou();
  }
  // uma vista nova (do Gabinete ou do SIGEF) a 60% da folha, ao centro, já enquadrada
  async function novaVista(fonte) {
    if (!L) return;
    const [W, H] = tamanho();
    const e = { id: novoId(), tipo: "vista", fonte, x: +(W * 0.2).toFixed(2), y: +(H * 0.2).toFixed(2), w: +(W * 0.6).toFixed(2), h: +(H * 0.6).toFixed(2),
      escala: 1000, centro: [0, 0], camadas: null, pontos: false, nums: false, moldura: true, camada: "VISTA" };
    if (!(await carregarModelo(false, e))) return;
    instantaneo(); L.elementos.push(e); sel = new Set([e.id]);
    enquadrarVista(e, true);
  }
  function svgFolha() {      // para o PDF: só a folha
    const [W, H] = tamanho();
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}" font-family="Arial, Helvetica, sans-serif">`
      + `<rect width="${W}" height="${H}" fill="#fff"/>` + L.elementos.map((e) => svgElemento(e, false)).join("") + "</svg>";
  }

  function desenhar() {
    if (!L) { svg.innerHTML = ""; $("#vazio").hidden = false; return; }
    $("#vazio").hidden = true;
    const [W, H] = tamanho();
    svg.innerHTML = `<g id="g-vista" transform="translate(${vista.ox} ${vista.oy}) scale(${vista.zoom})" font-family="Arial, Helvetica, sans-serif">
      <rect x="1.5" y="1.5" width="${W}" height="${H}" fill="rgba(0,0,0,.35)"/><rect width="${W}" height="${H}" fill="#fff"/>
      <g id="g-elems">${L.elementos.map((e) => svgElemento(e, true)).join("")}</g></g><g id="g-sel"></g>`;
    caixas = new Map();
    for (const g of svg.querySelectorAll("#g-elems > g[data-id]")) {
      try { const b = g.getBBox(); caixas.set(g.dataset.id, { x0: b.x, y0: b.y, x1: b.x + b.width, y1: b.y + b.height }); } catch (err) { /* nada */ }
    }
    desenharSelecao();
  }
  const caixaSel = () => {
    let c = null;
    for (const id of sel) { const b = caixas.get(id); if (!b) continue; c = c ? { x0: Math.min(c.x0, b.x0), y0: Math.min(c.y0, b.y0), x1: Math.max(c.x1, b.x1), y1: Math.max(c.y1, b.y1) } : { ...b }; }
    return c;
  };
  const ecra = (x, y) => [vista.ox + x * vista.zoom, vista.oy + y * vista.zoom];
  const papel = (sx, sy) => [(sx - vista.ox) / vista.zoom, (sy - vista.oy) / vista.zoom];
  function desenharSelecao(extra = "") {
    const g = svg.querySelector("#g-sel"); if (!g) return;
    let out = "";
    const c = caixaSel();
    if (c) {
      const [a, b] = ecra(c.x0, c.y0), [d, f] = ecra(c.x1, c.y1);
      out += `<rect x="${a - 3}" y="${b - 3}" width="${d - a + 6}" height="${f - b + 6}" fill="none" stroke="#f2c200" stroke-width="1" stroke-dasharray="4 3"/>`;
      for (const [hx, hy, k] of [[a - 3, b - 3, "nw"], [d + 3, b - 3, "ne"], [a - 3, f + 3, "sw"], [d + 3, f + 3, "se"]]) {
        out += `<rect data-pega="${k}" x="${hx - 5}" y="${hy - 5}" width="10" height="10" fill="#f2c200" stroke="#1c2126" stroke-width="1" style="cursor:${k === "nw" || k === "se" ? "nwse" : "nesw"}-resize"/>`;
      }
    }
    const area = acao?.tipo === "laco" && acao.moveu ? acao : janela?.rato ? { pts: cantos(janela.p, janela.rato), cruzar: janela.rato[0] < janela.p[0] } : null;
    if (area) {   // azul: só os de dentro; verde tracejado: também os cruzados (como no Gabinete)
      out += `<polygon points="${area.pts.map((p) => ecra(p[0], p[1]).join(",")).join(" ")}" fill="${area.cruzar ? "rgba(76,208,125,.12)" : "rgba(76,157,255,.12)"}" stroke="${area.cruzar ? "#4cd07d" : "#4c9dff"}" stroke-width="1.5"${area.cruzar ? ' stroke-dasharray="6 4"' : ""}/>`;
    }
    if (linhaNova?.pts.length) {
      const pts = [...linhaNova.pts, ...(linhaNova.rato ? [linhaNova.rato] : [])].map((p) => ecra(p[0], p[1]).join(",")).join(" ");
      out += `<polyline points="${pts}" fill="none" stroke="#f2c200" stroke-width="1.5" stroke-dasharray="5 3"/>`;
    }
    g.innerHTML = out + extra;
    info();
  }
  function info() {
    const c = caixaSel();
    $("#info").textContent = L ? `${L.folha} ${L.orientacao === "retrato" ? "ao alto" : "ao baixo"} · ${L.elementos.length} elementos`
      + (sel.size ? ` · ${sel.size} escolhido(s)${c ? ` · ${num(c.x1 - c.x0)} × ${num(c.y1 - c.y0)} mm` : ""}` : "") + ` · zoom ${num(vista.zoom * 100 / 3.78, 0)}%` : "";
  }
  function ajustar() {
    if (!L) return;
    const [W, H] = tamanho(), r = svg.getBoundingClientRect();
    if (r.width < 80 || r.height < 80) { setTimeout(ajustar, 250); return; }       // a página ainda não tem tamanho
    vista.zoom = Math.min((r.width - 40) / W, (r.height - 40) / H);
    vista.ox = (r.width - W * vista.zoom) / 2; vista.oy = (r.height - H * vista.zoom) / 2;
    desenhar();
  }

  /* ---------------------------------------------------------------- mudar os elementos */
  function mover(e, dx, dy) {
    if (e.tipo === "linha") e.pts = e.pts.map((p) => [+(p[0] + dx).toFixed(3), +(p[1] + dy).toFixed(3)]);
    else if (e.tipo === "circulo") { e.cx = +(e.cx + dx).toFixed(3); e.cy = +(e.cy + dy).toFixed(3); }
    else { e.x = +(+e.x + dx).toFixed(3); e.y = +(+e.y + dy).toFixed(3); }
  }
  function escalar(e, f, ax, ay) {
    const S = (x, y) => [+(ax + (x - ax) * f).toFixed(3), +(ay + (y - ay) * f).toFixed(3)];
    if (e.tipo === "linha") e.pts = e.pts.map((p) => S(p[0], p[1]));
    else if (e.tipo === "circulo") { [e.cx, e.cy] = S(e.cx, e.cy); e.r = +(e.r * f).toFixed(3); }
    else if (e.tipo === "imagem" || e.tipo === "vista") { [e.x, e.y] = S(+e.x, +e.y); e.w = +(e.w * f).toFixed(3); e.h = +(e.h * f).toFixed(3); }
    else if (e.tipo === "texto") { [e.x, e.y] = S(+e.x, +e.y); e.h = +(e.h * f).toFixed(3); if (e.quebra) e.quebra = +(e.quebra * f).toFixed(3); }
  }
  function instantaneo() { pilha.push(JSON.stringify(L.elementos)); if (pilha.length > 80) pilha.shift(); refazer.length = 0; }
  function mudou() { sujo = true; estado(); clearTimeout(tGravar); tGravar = setTimeout(gravar, 1500); desenhar(); painel(); }
  function estado(t) {
    $("#estado-gravar").textContent = t || (sujo ? IDIOMA.t("Alterações por guardar") : "");
    $("#btn-gravar").disabled = !sujo || !L; $("#btn-desfazer").disabled = !pilha.length; $("#btn-refazer").disabled = !refazer.length;
  }
  function desfazer() { if (!pilha.length) return; refazer.push(JSON.stringify(L.elementos)); L.elementos = JSON.parse(pilha.pop()); limparSel(); mudou(); }
  function refazerF() { if (!refazer.length) return; pilha.push(JSON.stringify(L.elementos)); L.elementos = JSON.parse(refazer.pop()); limparSel(); mudou(); }
  function limparSel() { const ids = new Set(L.elementos.map((e) => e.id)); sel = new Set([...sel].filter((i) => ids.has(i))); }
  async function gravar() {
    if (!L || !sujo) return;
    clearTimeout(tGravar);
    try { const r = await pedir("/api/layout/gravar", { projeto: PID, layout: L }); L.id = r.id; sujo = false; estado(IDIOMA.t("Guardado às {hora}", { hora: r.atualizado_em.slice(11, 16) })); carregarLista(); }
    catch (e) { estado(IDIOMA.t("Falha ao guardar")); aviso(e.message, "erro"); }
  }

  // escolher: com o grupo todo (a não ser com Alt)
  function escolher(id, juntar, peca) {
    const e = porId(id); if (!e) return;
    const ids = !peca && e.grupo ? L.elementos.filter((x) => x.grupo === e.grupo).map((x) => x.id) : [id];
    if (juntar) { const todos = ids.every((i) => sel.has(i)); ids.forEach((i) => (todos ? sel.delete(i) : sel.add(i))); }
    else if (!ids.every((i) => sel.has(i))) sel = new Set(ids);
  }

  /* ---------------------------------------------------------------- escolher por área (as regras da seta do Gabinete) */
  // num sítio vazio: clique-clique = retângulo; carregar e arrastar = laço. Para a direita só o que está inteiro lá
  // dentro; para a esquerda também o cruzado. Shift junta, Ctrl tira.
  const cantos = (a, b) => [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
  const dentroPol = (x, y, P) => { let d = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d; } return d; };
  function escolherArea(P, cruzar, modo) {
    const lado = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) > 0;
    const corta = (a, b, c, d) => lado(c, d, a) !== lado(c, d, b) && lado(a, b, c) !== lado(a, b, d);
    if (modo === "novo") sel = new Set();
    for (const e of L.elementos) {
      const b = caixas.get(e.id); if (!b || e.bloqueado) continue;
      const C = cantos([b.x0, b.y0], [b.x1, b.y1]), d = C.map((q) => dentroPol(q[0], q[1], P));
      const ok = d.every(Boolean) || (cruzar && (d.some(Boolean) || C.some((q, i) => P.some((a, k) => corta(q, C[(i + 1) % 4], a, P[(k + 1) % P.length])))));
      if (ok) (modo === "tirar" ? sel.delete(e.id) : sel.add(e.id));
    }
    desenharSelecao(); painel();
  }
  const modoSel = (ev) => (ev.ctrlKey || ev.metaKey ? "tirar" : ev.shiftKey ? "juntar" : "novo");

  /* ---------------------------------------------------------------- rato */
  const ponto = (ev) => { const r = svg.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  const passo = (v, ev) => ($("#c-grelha").checked && !ev.altKey ? Math.round(v * 2) / 2 : v);
  svg.addEventListener("mousedown", (ev) => {
    if (!L) return;
    const [sx, sy] = ponto(ev);
    if (ev.button === 1 || (ev.button === 0 && espaco)) { vistaMexida = true; acao = { tipo: "pan", sx, sy, ox: vista.ox, oy: vista.oy }; svg.classList.add("arrastar"); ev.preventDefault(); return; }
    if (ev.button !== 0) return;
    const [x, y] = papel(sx, sy);
    if (ferr === "texto") {
      instantaneo();
      const e = { id: novoId(), tipo: "texto", x: passo(x, ev), y: passo(y, ev), texto: IDIOMA.t("Texto"), h: 3, ah: "start", av: "base", cor: "#000000" };
      L.elementos.push(e); sel = new Set([e.id]); ferramenta("selecionar"); mudou();
      setTimeout(() => { const t = $("#p-texto"); t?.focus(); t?.select(); }, 30);
      return;
    }
    if (ferr === "retangulo") { acao = { tipo: "ret", x0: passo(x, ev), y0: passo(y, ev), x1: x, y1: y }; return; }
    if (ferr === "linha") {
      linhaNova = linhaNova || { pts: [] };
      linhaNova.pts.push([passo(x, ev), passo(y, ev)]);
      if (ev.detail >= 2) acabarLinha(); else desenharSelecao();
      return;
    }
    if (janela) {   // segundo canto do retângulo (o mesmo sítio limpa a seleção)
      const a = janela.p; janela = null;
      if (Math.hypot(x - a[0], y - a[1]) * vista.zoom < 4) { if (modoSel(ev) === "novo") sel = new Set(); desenharSelecao(); painel(); }
      else escolherArea(cantos(a, [x, y]), x < a[0], modoSel(ev));
      return;
    }
    const pega = ev.target.closest?.("[data-pega]");
    if (pega) {
      const c = caixaSel(); if (!c) return;
      const k = pega.dataset.pega;
      const ax = k.includes("w") ? c.x1 : c.x0, ay = k.includes("n") ? c.y1 : c.y0;
      acao = { tipo: "escala", ax, ay, d0: Math.hypot(x - ax, y - ay) || 1, f: 1, antes: JSON.stringify(L.elementos) };
      return;
    }
    const alvo = ev.target.closest?.("[data-id]");
    const ev_ = alvo ? porId(alvo.dataset.id) : null;
    if (ev_?.tipo === "vista" && (ev.ctrlKey || ev.metaKey)) {
      sel = new Set([ev_.id]); painel();
      acao = { tipo: "panvista", e: ev_, x0: x, y0: y, c0: [...ev_.centro], antes: JSON.stringify(L.elementos) };
      return;
    }
    if (alvo) {
      const e = porId(alvo.dataset.id);
      if (e?.bloqueado && !ev.altKey) { acao = { tipo: "laco", sx, sy, pts: [[x, y]], moveu: false, cruzar: false }; return; }
      if (ev.ctrlKey || ev.metaKey) { if (sel.has(alvo.dataset.id)) escolher(alvo.dataset.id, true, ev.altKey); desenharSelecao(); painel(); return; }   // Ctrl tira
      escolher(alvo.dataset.id, ev.shiftKey, ev.altKey);
      acao = { tipo: "mover", x0: x, y0: y, dx: 0, dy: 0, antes: JSON.stringify(L.elementos) };
      desenharSelecao(); painel();
      return;
    }
    acao = { tipo: "laco", sx, sy, pts: [[x, y]], moveu: false, cruzar: false };
  });
  window.addEventListener("mousemove", (ev) => {
    if (!acao && janela) { janela.rato = papel(...ponto(ev)); desenharSelecao(); return; }
    if (!acao) { if (linhaNova && ferr === "linha") { const [sx, sy] = ponto(ev); linhaNova.rato = papel(sx, sy); desenharSelecao(); } return; }
    const [sx, sy] = ponto(ev), [x, y] = papel(sx, sy);
    if (acao.tipo === "pan") { vista.ox = acao.ox + sx - acao.sx; vista.oy = acao.oy + sy - acao.sy; svg.querySelector("#g-vista")?.setAttribute("transform", `translate(${vista.ox} ${vista.oy}) scale(${vista.zoom})`); desenharSelecao(); return; }
    if (acao.tipo === "panvista") {
      const s = acao.e.escala / 1000;
      acao.e.centro = [+(acao.c0[0] - (x - acao.x0) * s).toFixed(3), +(acao.c0[1] + (y - acao.y0) * s).toFixed(3)];
      if (!acao.pendente) { acao.pendente = true; requestAnimationFrame(() => { if (acao) acao.pendente = false; desenhar(); }); }
      return;
    }
    if (acao.tipo === "mover") {
      acao.dx = passo(x - acao.x0, ev); acao.dy = passo(y - acao.y0, ev);
      for (const id of sel) svg.querySelector(`#g-elems > [data-id="${id}"]`)?.setAttribute("transform", `translate(${acao.dx} ${acao.dy})`);
      const c = caixaSel();
      if (c) { const [a, b] = ecra(c.x0 + acao.dx, c.y0 + acao.dy), [d, f] = ecra(c.x1 + acao.dx, c.y1 + acao.dy);
        svg.querySelector("#g-sel").innerHTML = `<rect x="${a - 3}" y="${b - 3}" width="${d - a + 6}" height="${f - b + 6}" fill="none" stroke="#f2c200" stroke-dasharray="4 3"/>`; }
      $("#info").textContent = `Δ ${num(acao.dx)} ; ${num(acao.dy)} mm`;
      return;
    }
    if (acao.tipo === "escala") {
      acao.f = Math.max(0.05, Math.hypot(x - acao.ax, y - acao.ay) / acao.d0);
      for (const id of sel) svg.querySelector(`#g-elems > [data-id="${id}"]`)?.setAttribute("transform", `translate(${acao.ax} ${acao.ay}) scale(${acao.f}) translate(${-acao.ax} ${-acao.ay})`);
      $("#info").textContent = `Escala ${num(acao.f * 100, 0)}%`;
      return;
    }
    if (acao.tipo === "laco") {
      if (!acao.moveu && Math.hypot(sx - acao.sx, sy - acao.sy) > 5) { acao.moveu = true; acao.cruzar = sx < acao.sx; }
      if (acao.moveu) { acao.pts.push([x, y]); desenharSelecao(); }
      return;
    }
    if (acao.tipo === "ret") { acao.x1 = passo(x, ev); acao.y1 = passo(y, ev);
      { const [a, b] = ecra(Math.min(acao.x0, acao.x1), Math.min(acao.y0, acao.y1)), [d, f] = ecra(Math.max(acao.x0, acao.x1), Math.max(acao.y0, acao.y1));
        svg.querySelector("#g-sel").innerHTML = `<rect x="${a}" y="${b}" width="${d - a}" height="${f - b}" fill="none" stroke="#f2c200" stroke-dasharray="5 3"/>`; } }
  });
  window.addEventListener("mouseup", (ev) => {
    const a = acao; acao = null; svg.classList.remove("arrastar");
    if (!a) return;
    if (a.tipo === "panvista") { pilha.push(a.antes); refazer.length = 0; mudou(); return; }
    if (a.tipo === "mover" && (a.dx || a.dy)) { pilha.push(a.antes); refazer.length = 0; for (const id of sel) mover(porId(id), a.dx, a.dy); mudou(); return; }
    if (a.tipo === "escala" && Math.abs(a.f - 1) > 1e-4) { pilha.push(a.antes); refazer.length = 0; for (const id of sel) escalar(porId(id), a.f, a.ax, a.ay); mudou(); return; }
    if (a.tipo === "laco") {
      if (a.moveu) escolherArea(a.pts, a.cruzar, modoSel(ev));
      else { janela = { p: a.pts[0], rato: null }; aviso(IDIOMA.t("Retângulo: clique no canto oposto (o mesmo sítio limpa a seleção; Esc cancela).")); }
      return;
    }
    if (a.tipo === "ret") {
      const x0 = Math.min(a.x0, a.x1), x1 = Math.max(a.x0, a.x1), y0 = Math.min(a.y0, a.y1), y1 = Math.max(a.y0, a.y1);
      if (x1 - x0 < 1 || y1 - y0 < 1) { desenharSelecao(); return; }
      instantaneo();
      const e = { id: novoId(), tipo: "linha", pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], fechada: true, cor: "#000000", esp: 0.25 };
      L.elementos.push(e); sel = new Set([e.id]); ferramenta("selecionar"); mudou(); return;
    }
    desenharSelecao();
    if (a.tipo === "mover" || a.tipo === "escala") { desenhar(); painel(); }
  });
  svg.addEventListener("wheel", (ev) => {
    if (!L) return;
    ev.preventDefault();
    const [sx, sy] = ponto(ev), [x, y] = papel(sx, sy);
    const vAlvo = (ev.ctrlKey || ev.metaKey) && ev.target.closest?.("[data-id]") ? porId(ev.target.closest("[data-id]").dataset.id) : null;
    if (vAlvo?.tipo === "vista") {
      const i = ESCALAS.findIndex((v) => v >= vAlvo.escala), j = Math.min(Math.max((i < 0 ? ESCALAS.length - 1 : i) + (ev.deltaY > 0 ? 1 : -1), 0), ESCALAS.length - 1);
      instantaneo(); vAlvo.escala = ESCALAS[j]; mudou(); return;
    }
    vistaMexida = true;
    vista.zoom = Math.min(Math.max(vista.zoom * Math.exp(-ev.deltaY * 0.0015), 0.2), 60);
    vista.ox = sx - x * vista.zoom; vista.oy = sy - y * vista.zoom;
    desenhar();
  }, { passive: false });
  svg.addEventListener("dblclick", (ev) => {
    if (ferr !== "selecionar") return;
    const alvo = ev.target.closest?.("[data-id]"); if (!alvo) return;
    const e = porId(alvo.dataset.id);
    if (e?.tipo === "texto") { sel = new Set([e.id]); painel(); desenharSelecao(); setTimeout(() => { const t = $("#p-texto"); t?.focus(); t?.select(); }, 30); }
  });
  function acabarLinha() {
    const ln = linhaNova; linhaNova = null;
    if (!ln || ln.pts.length < 2) { desenharSelecao(); return; }
    const pts = ln.pts.filter((p, i) => i === 0 || Math.hypot(p[0] - ln.pts[i - 1][0], p[1] - ln.pts[i - 1][1]) > 0.01);
    if (pts.length < 2) { desenharSelecao(); return; }
    instantaneo();
    const e = { id: novoId(), tipo: "linha", pts, fechada: false, cor: "#000000", esp: 0.25 };
    L.elementos.push(e); sel = new Set([e.id]); ferramenta("selecionar"); mudou();
  }

  /* ---------------------------------------------------------------- teclado */
  document.addEventListener("keydown", (ev) => {
    const escrever = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "");
    const ctrl = ev.ctrlKey || ev.metaKey, k = ev.key.toLowerCase();
    if (ctrl && k === "s") { ev.preventDefault(); gravar(); return; }
    if (escrever || !L) return;
    if (ev.key === " ") { espaco = true; ev.preventDefault(); return; }
    if (ctrl && k === "z") { ev.preventDefault(); desfazer(); return; }
    if (ctrl && k === "y") { ev.preventDefault(); refazerF(); return; }
    if (ctrl && k === "a") { ev.preventDefault(); sel = new Set(L.elementos.filter((e) => !e.bloqueado).map((e) => e.id)); desenharSelecao(); painel(); return; }
    if (ctrl && k === "d") { ev.preventDefault(); duplicar(); return; }
    if (ctrl && k === "g") { ev.preventDefault(); ev.shiftKey ? desagrupar() : agrupar(); return; }
    if (ev.key === "Delete" || ev.key === "Backspace") { if (sel.size) { ev.preventDefault(); apagarSel(); } return; }
    if (ev.key === "Escape") { if (janela) { janela = null; desenharSelecao(); return; } if (ferr !== "selecionar") { linhaNova = null; ferramenta("selecionar"); desenharSelecao(); return; } if (linhaNova) { linhaNova = null; desenharSelecao(); return; } ferramenta("selecionar"); sel = new Set(); desenharSelecao(); painel(); return; }
    if (ev.key === "Enter" && linhaNova) { acabarLinha(); return; }
    if (k === "f" && !ctrl) { ajustar(); return; }
    if (!ctrl && { t: "texto", r: "retangulo", l: "linha" }[k]) { ferramenta({ t: "texto", r: "retangulo", l: "linha" }[k]); return; }
    const setas = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
    if (setas && sel.size) {
      ev.preventDefault(); const d = ev.shiftKey ? 5 : 0.5;
      instantaneo(); for (const id of sel) mover(porId(id), setas[0] * d, setas[1] * d); mudou();
    }
  });
  document.addEventListener("keyup", (ev) => { if (ev.key === " ") espaco = false; });

  /* ---------------------------------------------------------------- ações sobre a seleção */
  function duplicar() {
    if (!sel.size) return;
    instantaneo();
    const grupos = new Map(), novos = [];
    for (const id of sel) {
      const e = structuredClone(porId(id)); e.id = novoId();
      if (e.grupo) { if (!grupos.has(e.grupo)) grupos.set(e.grupo, "g" + novoId()); e.grupo = grupos.get(e.grupo); }
      mover(e, 5, 5); novos.push(e);
    }
    L.elementos.push(...novos); sel = new Set(novos.map((e) => e.id)); mudou();
  }
  function apagarSel() { instantaneo(); L.elementos = L.elementos.filter((e) => !sel.has(e.id)); sel = new Set(); mudou(); }
  function agrupar() { if (sel.size < 2) return; instantaneo(); const g = "g" + novoId(); for (const id of sel) porId(id).grupo = g; mudou(); aviso(IDIOMA.t("{n} elementos agrupados.", { n: sel.size }), "ok"); }
  function desagrupar() { if (!sel.size) return; instantaneo(); for (const id of sel) delete porId(id).grupo; mudou(); aviso(IDIOMA.t("Desagrupado: cada peça escolhe-se sozinha."), "ok"); }
  function ordem(frente) {
    if (!sel.size) return;
    instantaneo();
    const s = L.elementos.filter((e) => sel.has(e.id)), r = L.elementos.filter((e) => !sel.has(e.id));
    L.elementos = frente ? [...r, ...s] : [...s, ...r]; mudou();
  }
  function aTodos(f) { instantaneo(); for (const id of sel) f(porId(id)); mudou(); }

  /* ---------------------------------------------------------------- painel das propriedades */
  function painel() {
    const el = $("#painel");
    if (!L) { el.innerHTML = ""; return; }
    const es = [...sel].map(porId).filter(Boolean);
    if (!es.length) {
      el.innerHTML = `<section><h2>${IDIOMA.t("Nada escolhido")}</h2><p class="tenue">${IDIOMA.t("Clique num elemento da folha para o editar. Os elementos agrupados (tabelas, carimbo, quadrícula…) escolhem-se juntos; Alt+clique escolhe só uma peça.")}</p></section>`;
      return;
    }
    const txt = es.filter((e) => e.tipo === "texto"), lin = es.filter((e) => e.tipo === "linha" || e.tipo === "circulo"), img = es.filter((e) => e.tipo === "imagem");
    const um = es.length === 1 ? es[0] : null;
    const MOD = um?.tipo === "vista" ? modeloDe(um) : null;
    const igual = (l, k) => (l.every((e) => e[k] === l[0][k]) ? l[0][k] : undefined);
    const cor = (c) => (/^#[0-9a-f]{6}$/i.test(c || "") ? c : "#000000");
    const camadas = [...new Set(es.map((e) => e.camada || ""))];
    el.innerHTML = `<section><h2>${um ? { texto: IDIOMA.t("Texto"), linha: um.fechada ? "Polígono" : "Linha", circulo: "Círculo", imagem: "Imagem", vista: "Vista" }[um.tipo] : `${es.length} elementos`}</h2>
        <p class="tenue" style="margin:0">${camadas.length === 1 && camadas[0] ? `Camada ${esc(camadas[0])}` : ""}${es.some((e) => e.grupo) ? " · em grupo" : ""}</p>
        <div class="botoes">
          <button class="mini" id="p-dup" title="${IDIOMA.t("Ctrl+D")}">${IDIOMA.t("Duplicar")}</button><button class="mini perigo" id="p-apagar" title="${IDIOMA.t("Delete")}">${IDIOMA.t("Apagar")}</button>
          <button class="mini" id="p-frente">${IDIOMA.t("Para a frente")}</button><button class="mini" id="p-tras">${IDIOMA.t("Para trás")}</button>
          ${es.length > 1 ? `<button class="mini" id="p-agrupar" title="${IDIOMA.t("Ctrl+G")}">${IDIOMA.t("Agrupar")}</button>` : ""}${es.some((e) => e.grupo) ? `<button class="mini" id="p-desagrupar" title="${IDIOMA.t("Ctrl+Shift+G")}">${IDIOMA.t("Desagrupar")}</button>` : ""}
          <button class="mini" id="p-bloq" title="${IDIOMA.t("Bloqueado: não se escolhe com um clique (Alt+clique escolhe)")}">${es.every((e) => e.bloqueado) ? "Desbloquear" : "Bloquear"}</button>
        </div>
        <div class="linha-campos">
          <label class="campo" title="${IDIOMA.t("Reduz ou amplia tudo o que está escolhido (textos incluídos). Numa vista muda a moldura; a escala do mapa muda-se em baixo")}">${IDIOMA.t("Tamanho (%)")}<input type="number" id="p-pct" value="100" step="5" min="1"></label>
          <label class="campo">${IDIOMA.t("A partir de")}<select id="p-anc"><option value="c">${IDIOMA.t("o centro")}</option><option value="tl">${IDIOMA.t("o canto de cima à esquerda")}</option><option value="bl">${IDIOMA.t("o canto de baixo à esquerda")}</option></select></label>
        </div></section>
      ${txt.length ? `<section><h2>Texto${txt.length > 1 ? ` (${txt.length})` : ""}</h2>
        ${txt.length === 1 ? `<label class="campo">${IDIOMA.t("Conteúdo")}<textarea id="p-texto" rows="3">${esc(txt[0].texto)}</textarea></label>` : ""}
        <div class="linha-campos">
          <label class="campo">${IDIOMA.t("Altura (mm)")}<input type="number" id="p-h" step="0.1" min="0.3" value="${igual(txt, "h") ?? ""}" placeholder="${IDIOMA.t("várias")}"></label>
          <label class="campo">${IDIOMA.t("Rotação (°)")}<input type="number" id="p-rot" step="1" value="${igual(txt, "rot") ?? (txt.every((e) => !e.rot) ? 0 : "")}"></label>
        </div>
        <div class="botoes"><button class="mini" id="p-menor" title="${IDIOMA.t("Todos os textos escolhidos 10% mais pequenos")}">A−</button><button class="mini" id="p-maior" title="${IDIOMA.t("10% maiores")}">A+</button>
          <button class="mini" id="p-neg" aria-pressed="${txt.every((e) => e.negrito)}">${IDIOMA.t("<b>N</b>egrito")}</button></div>
        <div class="linha-campos">
          <label class="campo">${IDIOMA.t("Alinhar")}<select id="p-ah"><option value="">—</option>${[["start", "à esquerda"], ["middle", "ao centro"], ["end", "à direita"]].map(([v, n]) => `<option value="${v}" ${igual(txt, "ah") === v ? "selected" : ""}>${n}</option>`).join("")}</select></label>
          <label class="campo">${IDIOMA.t("Cor")}<input type="color" id="p-cort" value="${cor(igual(txt, "cor"))}"></label>
        </div>
        ${txt.length === 1 ? `<label class="campo">${IDIOMA.t("Partir em linhas a (mm)")}<input type="number" id="p-quebra" step="1" min="0" value="${txt[0].quebra || ""}" placeholder="${IDIOMA.t("não partir")}"></label>` : ""}
      </section>` : ""}
      ${lin.length ? `<section><h2>${IDIOMA.t("Traço")}${lin.length > 1 ? ` (${lin.length})` : ""}</h2>
        <div class="linha-campos">
          <label class="campo">${IDIOMA.t("Cor")}<input type="color" id="p-cor" value="${cor(igual(lin, "cor"))}"></label>
          <label class="campo">${IDIOMA.t("Espessura (mm)")}<input type="number" id="p-esp" step="0.05" min="0" value="${igual(lin, "esp") ?? ""}" placeholder="${IDIOMA.t("várias")}"></label>
        </div>
        <label class="campo">${IDIOMA.t("Tipo")}<select id="p-traco"><option value="">—</option><option value="continua" ${lin.every((e) => !e.traco) ? "selected" : ""}>${IDIOMA.t("contínuo")}</option><option value="3 1.5" ${lin.every((e) => e.traco) ? "selected" : ""}>${IDIOMA.t("tracejado")}</option></select></label>
        <div class="linha-campos">
          <label class="campo">Preenchimento${lin.every((e) => !e.preench) ? " (nenhum)" : ""}<input type="color" id="p-pre" value="${igual(lin, "preench") ? cor(igual(lin, "preench")) : "#ffffff"}"></label>
          <label class="campo">&nbsp;<button class="mini" id="p-sempre" style="margin-top:3px">${IDIOMA.t("Sem preenchimento")}</button></label>
        </div>
      </section>` : ""}
      ${um?.tipo === "vista" ? `<section><h2>Vista ${um.fonte === "sigef" ? "do SIGEF" : "do Gabinete"}</h2>
        <div class="linha-campos">
          <label class="campo">${IDIOMA.t("Escala 1:")}<input type="number" id="p-esc" min="1" step="1" value="${um.escala}"></label>
          <label class="campo">&nbsp;<button class="mini" id="p-enq" style="margin-top:3px" title="${IDIOMA.t("Todo o desenho das camadas da vista dentro da moldura")}">${IDIOMA.t("Enquadrar o desenho")}</button></label>
        </div>
        <div class="linha-campos">
          <label class="campo">${IDIOMA.t("Centro E")}<input type="number" id="p-ce" step="0.01" value="${um.centro[0]}"></label>
          <label class="campo">${IDIOMA.t("Centro N")}<input type="number" id="p-cn" step="0.01" value="${um.centro[1]}"></label>
        </div>
        ${um.fonte === "sigef" ? "" : `<label class="campo" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="p-pts" ${um.pontos ? "checked" : ""} style="width:auto;margin:0"> ${IDIOMA.t("Pontos do levantamento")}</label>
        <label class="campo" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="p-nums" ${um.nums ? "checked" : ""} ${um.pontos ? "" : "disabled"} style="width:auto;margin:0"> ${IDIOMA.t("Números dos pontos")}</label>`}
        <label class="campo" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="p-mold" ${um.moldura !== false ? "checked" : ""} style="width:auto;margin:0"> ${IDIOMA.t("Moldura")}</label>
        <div class="campo">Camadas ${um.camadas ? "" : um.fonte === "sigef" ? "(todas)" : "(as visíveis no CAD)"}</div>
        <div style="max-height:200px;overflow:auto;margin-top:4px">${(MOD?.camadas || []).map((c) => `<label style="display:flex;gap:6px;align-items:center;font-size:12px;margin:2px 0"><input type="checkbox" data-vcam="${esc(c.nome)}" ${(um.camadas ? um.camadas.includes(c.nome) : c.visivel) ? "checked" : ""} style="width:auto;margin:0"><span style="width:10px;height:10px;background:${c.cor};display:inline-block"></span>${esc(c.nome)}</label>`).join("")}</div>
        <div class="botoes"><button class="mini" id="p-recarregar" title="Ler outra vez o desenho ${um.fonte === "sigef" ? "do SIGEF" : "do Gabinete"}">${IDIOMA.t("Atualizar o desenho")}</button></div>
        <p class="tenue">${IDIOMA.t("Ctrl+arrastar dentro da vista mexe no desenho; Ctrl+roda muda a escala. Os cantos mudam o tamanho da moldura (a escala fica).")}</p>
      </section>` : ""}
      ${img.length === 1 ? `<section><h2>${IDIOMA.t("Imagem")}</h2><div class="botoes"><button class="mini" id="p-img">${IDIOMA.t("Trocar a imagem…")}</button></div>
        <p class="tenue">${IDIOMA.t("Escale pelos cantos (mantém a proporção).")}</p></section>` : ""}`;
    const liga = (id, f, ev = "onchange") => { const x = $("#" + id, el); if (x) x[ev] = f; };
    liga("p-dup", duplicar, "onclick"); liga("p-apagar", apagarSel, "onclick");
    liga("p-frente", () => ordem(true), "onclick"); liga("p-tras", () => ordem(false), "onclick");
    liga("p-agrupar", agrupar, "onclick"); liga("p-desagrupar", desagrupar, "onclick");
    liga("p-bloq", () => { const b = !es.every((e) => e.bloqueado); aTodos((e) => { if (b) e.bloqueado = true; else delete e.bloqueado; }); if (b) { sel = new Set(); desenharSelecao(); painel(); } }, "onclick");
    liga("p-pct", (e) => {
      const f = parseFloat(String(e.target.value).replace(",", ".")) / 100, c = caixaSel();
      if (!(f > 0) || Math.abs(f - 1) < 1e-6 || !c) return;
      const anc = $("#p-anc", el).value, ax = anc === "c" ? (c.x0 + c.x1) / 2 : c.x0, ay = anc === "c" ? (c.y0 + c.y1) / 2 : anc === "tl" ? c.y0 : c.y1;
      aTodos((x) => escalar(x, f, ax, ay));
    });
    liga("p-texto", (e) => { instantaneo(); txt[0].texto = e.target.value; mudou(); });
    liga("p-h", (e) => { const v = parseFloat(e.target.value); if (v > 0) aTodos((x) => { if (x.tipo === "texto") x.h = v; }); });
    liga("p-rot", (e) => { const v = parseFloat(e.target.value) || 0; aTodos((x) => { if (x.tipo === "texto") x.rot = v; }); });
    liga("p-menor", () => aTodos((x) => { if (x.tipo === "texto") x.h = +(x.h * 0.9).toFixed(3); }), "onclick");
    liga("p-maior", () => aTodos((x) => { if (x.tipo === "texto") x.h = +(x.h * 1.1).toFixed(3); }), "onclick");
    liga("p-neg", () => { const v = !txt.every((e) => e.negrito); aTodos((x) => { if (x.tipo === "texto") x.negrito = v; }); }, "onclick");
    liga("p-ah", (e) => { if (e.target.value) aTodos((x) => { if (x.tipo === "texto") x.ah = e.target.value; }); });
    liga("p-cort", (e) => aTodos((x) => { if (x.tipo === "texto") x.cor = e.target.value; }));
    liga("p-quebra", (e) => { const v = parseFloat(e.target.value); aTodos((x) => { if (v > 0) x.quebra = v; else delete x.quebra; }); });
    liga("p-cor", (e) => aTodos((x) => { if (x.tipo === "linha" || x.tipo === "circulo") x.cor = e.target.value; }));
    liga("p-esp", (e) => { const v = parseFloat(e.target.value); if (v >= 0) aTodos((x) => { if (x.tipo === "linha" || x.tipo === "circulo") x.esp = v; }); });
    liga("p-traco", (e) => { const v = e.target.value; if (v) aTodos((x) => { if (x.tipo === "linha") { if (v === "continua") delete x.traco; else x.traco = v; } }); });
    liga("p-pre", (e) => aTodos((x) => { if (x.tipo === "linha" || x.tipo === "circulo") { x.preench = e.target.value; x.opac = x.opac ?? 1; } }));
    liga("p-sempre", () => aTodos((x) => { delete x.preench; }), "onclick");
    liga("p-esc", (e) => { const v = parseInt(e.target.value, 10); if (v > 0) aTodos((x) => { x.escala = v; }); });
    liga("p-enq", () => enquadrarVista(um), "onclick");
    liga("p-ce", (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) aTodos((x) => { x.centro = [v, x.centro[1]]; }); });
    liga("p-cn", (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) aTodos((x) => { x.centro = [x.centro[0], v]; }); });
    liga("p-pts", (e) => aTodos((x) => { x.pontos = e.target.checked; }));
    liga("p-nums", (e) => aTodos((x) => { x.nums = e.target.checked; }));
    liga("p-mold", (e) => aTodos((x) => { x.moldura = e.target.checked; }));
    liga("p-recarregar", recarregarModelos, "onclick");
    el.querySelectorAll("[data-vcam]").forEach((c) => c.onchange = () => {
      const nomes = [...el.querySelectorAll("[data-vcam]:checked")].map((x) => x.dataset.vcam);
      aTodos((x) => { x.camadas = nomes; });
    });
    liga("p-img", () => escolherImagem((src, w, h) => { instantaneo(); img[0].src = src; img[0].h = +(img[0].w * h / w).toFixed(3); mudou(); }), "onclick");
  }

  /* ---------------------------------------------------------------- ferramentas e imagens */
  function ferramenta(f) {
    if (f === "vista-gabinete" || f === "vista-sigef") { novaVista(f.slice(6)); f = "selecionar"; }
    if (f === "imagem") {
      escolherImagem((src, w, h) => {
        const [W, H] = tamanho(), lw = Math.min(80, W / 4), lh = lw * h / w;
        instantaneo();
        const e = { id: novoId(), tipo: "imagem", x: +(W / 2 - lw / 2).toFixed(2), y: +(H / 2 - lh / 2).toFixed(2), w: +lw.toFixed(2), h: +lh.toFixed(2), src };
        L.elementos.push(e); sel = new Set([e.id]); mudou();
      });
      f = "selecionar";
    }
    ferr = f; linhaNova = null;
    document.querySelectorAll("#ferramentas [data-ferr]").forEach((b) => b.classList.toggle("ativo", b.dataset.ferr === f));
    svg.classList.toggle("colocar", f !== "selecionar");
    desenharSelecao();
  }
  function escolherImagem(fim) {
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/png,image/jpeg";
    inp.onchange = () => {
      const f = inp.files?.[0]; if (!f) return;
      if (f.size > 8 * 1024 * 1024) { aviso(IDIOMA.t("Imagem grande demais (máximo 8 MB)."), "erro"); return; }
      const r = new FileReader();
      r.onload = () => { const im = new Image(); im.onload = () => fim(r.result, im.naturalWidth, im.naturalHeight); im.src = r.result; };
      r.readAsDataURL(f);
    };
    inp.click();
  }
  document.querySelectorAll("#ferramentas [data-ferr]").forEach((b) => b.onclick = () => ferramenta(b.dataset.ferr));

  /* ---------------------------------------------------------------- layouts: lista, abrir, novo */
  async function carregarLista() {
    try { lista = (await pedir(`/api/layout/lista?projeto=${encodeURIComponent(PID)}`)).layouts; } catch (e) { lista = []; }
    $("#lista-layouts").innerHTML = lista.length ? lista.map((l) => `<div class="item ${L?.id === l.id ? "atual" : ""}" data-lay="${esc(l.id)}">
        <span class="nome" title="${esc(l.nome)}">${esc(l.nome)}</span><span class="tenue">${esc(l.folha || "")}</span></div>`).join("")
      : `<p class="tenue">${IDIOMA.t("Ainda não há layouts neste projeto.")}</p>`;
    document.querySelectorAll("[data-lay]").forEach((d) => d.onclick = () => abrir(d.dataset.lay));
  }
  async function abrir(id) {
    if (sujo) await gravar();
    try { L = (await pedir(`/api/layout/ler?projeto=${encodeURIComponent(PID)}&id=${encodeURIComponent(id)}`)).layout; }
    catch (e) { aviso(e.message, "erro"); return; }
    L.elementos = L.elementos || [];
    sel = new Set(); pilha.length = 0; refazer.length = 0; sujo = false;
    const u = new URL(location.href); u.searchParams.set("layout", L.id); history.replaceState(null, "", u);
    mostrarFolha(); ajustar(); painel(); estado(); carregarLista();
    recarregarModelos();
  }
  function mostrarFolha() {
    for (const s of ["#sec-folha", "#sec-ferr", "#sec-saidas"]) $(s).hidden = !L;
    if (!L) return;
    $("#sec-planta").hidden = L.origem?.tipo !== "sigef_planta";
    if (L.origem?.tipo === "sigef_planta") {
      const ped = L.origem.escala_pedida, atual = L.origem.escala;
      const fmt = (n) => "1:" + Number(n).toLocaleString(IDIOMA.locale);
      $("#f-esc-planta").innerHTML = `<option value="sigef" ${ped == null ? "selected" : ""}>${atual ? IDIOMA.t("Como no SIGEF (agora {escala})", { escala: fmt(atual) }) : IDIOMA.t("Como no SIGEF")}</option>`
        + `<option value="0" ${ped === 0 ? "selected" : ""}>${IDIOMA.t("Automática")}</option>`
        + ESCALAS_PLANTA.map((n) => `<option value="${n}" ${ped === n ? "selected" : ""}>${fmt(n)}</option>`).join("");
    }
    $("#f-nome").value = L.nome || ""; $("#f-folha").value = L.folha || "A3"; $("#f-orient").value = L.orientacao || "paisagem";
  }
  // planta do SIGEF: refazer com os dados de agora, sem perder as edições (sigef_planta_layout.py)
  const ESCALAS_PLANTA = [100, 125, 150, 200, 250, 300, 400, 500, 600, 750, 800, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 2750, 3000, 3500, 4000, 4500, 5000, 6000, 7500, 8000, 10000, 12500, 15000, 20000, 25000, 30000, 40000, 50000];
  $("#f-esc-planta").onchange = (e) => atualizarPlanta(e.target.value === "sigef" ? null : +e.target.value);
  $("#b-atualizar-planta").onclick = () => atualizarPlanta();
  // refaz a planta (com a escala pedida, se vier) mantendo as edições
  async function atualizarPlanta(escala) {
    if (!L) return;
    if (sujo) await gravar();
    if (sujo) return;
    const b = $("#b-atualizar-planta"); b.disabled = true;
    try {
      const r = await pedir("/api/sigef/planta-layout", { projeto: PID, atualizar: L.id, ...(escala !== undefined ? { escala } : {}) });
      const id = L.id; sujo = false; L = null;
      await abrir(id);
      const m = Object.values(r.atualizados || {})[0];
      aviso(IDIOMA.t("Planta atualizada") + (m?.mantidos ? " · " + IDIOMA.t("{n} elemento(s) editado(s) mantido(s)", { n: m.mantidos }) : "") +
        (m?.apagados ? " · " + IDIOMA.t("{n} continuam apagados", { n: m.apagados }) : "") +
        (m?.acrescentados ? " · " + IDIOMA.t("{n} acrescentado(s) aqui mantido(s)", { n: m.acrescentados }) : "") + ".");
      for (const a of r.avisos || []) aviso(a);
    } catch (e) { aviso(e.message, "erro"); }
    finally { b.disabled = false; }
  }
  $("#f-nome").onchange = (e) => { if (!L) return; L.nome = e.target.value.trim() || L.nome; sujo = true; gravar(); };
  // trocar a folha: se houver elementos, pergunta se o conteúdo se ajusta à folha nova (como numa fotocópia reduzida
  // ou ampliada, ao centro); as vistas mudam a escala na mesma proporção, para mostrarem o mesmo desenho
  function mudarFolha(chave, valor) {
    if (!L) return;
    const [W0, H0] = tamanho();
    const antes = { folha: L.folha, orientacao: L.orientacao };
    L[chave] = valor;
    const [W1, H1] = tamanho();
    if (L.elementos.length && (W0 !== W1 || H0 !== H1)
        && confirm(`Ajustar o conteúdo à folha nova (${L.folha}, ${L.orientacao === "retrato" ? "ao alto" : "ao baixo"})?

OK: tudo é reduzido ou ampliado na mesma proporção e centrado; as vistas mudam de escala.
Cancelar: os elementos ficam como estão.`)) {
      const k = Math.min(W1 / W0, H1 / H0), dx = (W1 - W0 * k) / 2, dy = (H1 - H0 * k) / 2;
      instantaneo();
      // numa planta do SIGEF, a base guardada acompanha (a redução não conta como edição; a planta passa a fazer-se nesta folha)
      const planta = L.origem?.tipo === "sigef_planta" && Array.isArray(L.origem.base);
      if (planta) L.origem.folha = L.folha;
      for (const e of [...L.elementos, ...(planta ? L.origem.base : [])]) {
        escalar(e, k, 0, 0); mover(e, dx, dy);
        if (e.tipo === "vista") e.escala = Math.max(1, Math.round((+e.escala || 500) / k));
        // textos que são só uma escala ("1 / 2000", "1:2.000", como no carimbo da planta): o número acompanha
        const m = e.tipo === "texto" && /^(\s*1\s*[/:]\s*)([\d.]+)(\s*)$/.exec(e.texto || "");
        if (m) e.texto = m[1] + String(Math.round(+m[2].replace(/\./g, "") / k)) + m[3];
      }
      aviso(IDIOMA.t("Conteúdo ajustado à folha {folha} ({n}%).", { folha: L.folha, n: Math.round(k * 100) }));
    }
    if (antes.folha !== L.folha || antes.orientacao !== L.orientacao) { sujo = true; ajustar(); mudou(); }
  }
  $("#f-folha").onchange = (e) => mudarFolha("folha", e.target.value);
  $("#f-orient").onchange = (e) => mudarFolha("orientacao", e.target.value);
  $("#b-novo").onclick = async () => {
    const nome = await window.PEDIR.um(IDIOMA.t("Nome do layout:"), `Layout ${lista.length + 1}`); if (!nome) return;
    if (sujo) await gravar();
    L = { id: "", nome: nome.trim(), folha: "A3", orientacao: "paisagem", elementos: [] };
    sujo = true; await gravar(); if (L.id) abrir(L.id);
  };
  $("#b-duplicar-lay").onclick = async () => {
    if (!L) return; if (sujo) await gravar();
    const c = structuredClone(L); c.id = ""; c.nome = IDIOMA.t("{nome} (cópia)", { nome: L.nome });
    try { const r = await pedir("/api/layout/gravar", { projeto: PID, layout: c }); abrir(r.id); } catch (e) { aviso(e.message, "erro"); }
  };
  $("#b-apagar-lay").onclick = async () => {
    if (!L || !confirm(IDIOMA.t("Apagar o layout \"{nome}\"? (vai para layouts\\_apagados)", { nome: L.nome }))) return;
    try { await pedir("/api/layout/apagar", { projeto: PID, id: L.id }); L = null; sujo = false; mostrarFolha(); desenhar(); painel(); estado(); carregarLista(); }
    catch (e) { aviso(e.message, "erro"); }
  };

  /* ---------------------------------------------------------------- saídas */
  $("#b-pdf").onclick = async () => {
    if (!L) return; if (sujo) await gravar();
    const [w, h] = tamanho(); aviso(IDIOMA.t("A fazer o PDF…"));
    try { const r = await pedir("/api/layout/pdf", { projeto: PID, nome: L.nome, svg: svgFolha(), w, h }); aviso(IDIOMA.t("PDF guardado: {arquivo}", { arquivo: r.arquivo }), "ok"); }
    catch (e) { aviso(e.message, "erro"); }
  };
  $("#b-dxf").onclick = async () => {
    if (!L) return; if (sujo) await gravar();
    try { const r = await pedir("/api/layout/dxf", { projeto: PID, layout: L }); aviso(IDIOMA.t("DXF guardado: {arquivo}", { arquivo: r.arquivo }), "ok"); }
    catch (e) { aviso(e.message, "erro"); }
  };
  $("#b-pasta").onclick = () => pedir("/api/layout/pasta", { projeto: PID }).catch((e) => aviso(e.message, "erro"));
  $("#btn-gravar").onclick = gravar;
  $("#btn-desfazer").onclick = desfazer;
  $("#btn-refazer").onclick = refazerF;
  window.addEventListener("beforeunload", (e) => { if (sujo) { e.preventDefault(); e.returnValue = ""; } });
  window.addEventListener("resize", () => { if (L) desenhar(); });
  let vistaMexida = false;          // enquanto não se mexe na vista, a folha acompanha o tamanho da área
  new ResizeObserver(() => { if (L && (!vistaMexida || !(vista.zoom > 0.05))) ajustar(); }).observe(svg);

  window.LAYOUT = { estado: () => L, selecao: () => [...sel], abrir, svgFolha };     // (para ensaios)

  /* ---------------------------------------------------------------- arranque */
  (async function arrancar() {
    if (!PID) { $("#vazio").textContent = IDIOMA.t("Abra primeiro um projeto (no Início)."); return; }
    try { const p = await pedir(`/api/projetos/${encodeURIComponent(PID)}`); $("#contexto").textContent = p.nome || PID; } catch (e) { /* nada */ }
    await carregarLista();
    const pedido = new URLSearchParams(location.search).get("layout");
    if (pedido && lista.some((l) => l.id === pedido)) abrir(pedido);
    else if (lista[0]) abrir(lista[0].id);
    else { desenhar(); painel(); }
    // vindo do SIGEF com várias parcelas: um layout por parcela, todos na lista
    const criados = +new URLSearchParams(location.search).get("criados") || 0;
    if (criados > 1) aviso(IDIOMA.t("{criados} layouts criados, um por parcela: estão todos na lista à esquerda.", { criados }), "ok");
  })();
})();
