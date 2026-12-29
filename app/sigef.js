// sigef.js — Separador SIGEF (sigef.html): o imóvel rural de um projeto para a certificação no INCRA.
//   - parcelas: clicando nos vértices pela ordem (encaixam nos pontos do levantamento ou nos vértices já existentes;
//     fora deles cria-se um vértice virtual); fecham no sentido horário; vértices partilhados entre parcelas;
//   - vértices: código do credenciado (ABCD-M-0001), tipo (M, P, V), método de posicionamento, sigmas e
//     coordenadas geodésicas SIRGAS 2000; os códigos são dados pelo servidor e nunca se repetem (sigef.py);
//   - confrontantes e tipo de limite por lado (ferramenta Confrontante: vértice inicial e final da divisa); no mapa, cada
//     divisa com a cor do confrontante e o nome por fora; validação da precisão pela planilha oficial (sigef_geo.js);
//   - área, perímetro, azimutes e distâncias no SGL (sigef_geo.js); parcelas já certificadas como referência.
// Textos em português do Brasil (o público do SIGEF): é a origem das frases deste separador (IDIOMA.t), traduzidas
// para inglês e espanhol; em português de Portugal o SIGEF continua em português do Brasil.
(function () {
  "use strict";
  const G = window.SIGEF_GEO;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LOCALE = ["en", "es"].includes(window.IDIOMA?.atual) ? window.IDIOMA.locale : "pt-BR";   // números como no idioma
  const num = (v, c = 2) => Number(v).toLocaleString(LOCALE, { minimumFractionDigits: c, maximumFractionDigits: c });
  const PID = new URLSearchParams(location.search).get("projeto") || window.BARRA?.projeto?.();
  const nt = (s) => s;    // só marca a frase para o extrator: as listas oficiais gravam-se assim e traduzem-se ao mostrar
  const NATUREZAS = [nt("Assentamento"), nt("Assentamento Parcela"), nt("Estrada"), nt("Ferrovia"), nt("Floresta Pública"), nt("Gleba Pública"), nt("Particular"), nt("Perímetro Urbano"),
    nt("Terra Indígena"), nt("Terreno de Marinha"), nt("Terreno Marginal"), nt("Território Quilombola"), nt("Unidade de Conservação")];
  const CORES = ["#4fc3f7", "#81c784", "#ffb74d", "#ba68c8", "#f06292", "#4db6ac", "#fff176", "#9575cd"];

  async function pedir(url, corpo) {
    const r = await fetch(url, corpo === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    let d = {}; try { d = await r.json(); } catch (e) { /* sem corpo */ }
    if (!r.ok || d.erro) throw new Error(d.erro || IDIOMA.t("Erro {n}", { n: r.status }));
    return d;
  }
  function aviso(t, tipo) {
    const el = document.createElement("div"); if (tipo) el.className = tipo; el.textContent = t;
    $("#avisos").appendChild(el); setTimeout(() => el.remove(), tipo === "erro" ? 9000 : 5000);
  }

  /* ---------------------------------------------------------------- estado */
  let PROJ = null, pontos = [], cred = null, cert = null;
  // trocou-se de perfil no ⚙: o código do credenciado (e os contadores) passam a ser os do perfil novo
  window.addEventListener("perfil-mudou", async () => {
    try { cred = (await pedir("/api/sigef/credenciado")).credenciado; if (PROJ) painelEsq(); } catch (e) { /* nada */ }
  });
  let todosPontos = [], gruposPontos = [], grupoVisto = "";      // filtro dos pontos por grupo (os grupos do Gabinete)
  let sig = { imovel: {}, vertices: {}, parcelas: [], confrontantes: [] };
  let ox = 0, oy = 0;
  const cam = { cx: 0, cy: 0, esc: 1 };
  let ferr = "selecionar", sel = null, nova = [], rato = null, sujo = false;
  const geoCache = new Map();       // "e,n" → [lat, lon]
  const pilha = [], refazer = [];
  let mostrar = { pontos: true, nums: false, cert: true };
  try { Object.assign(mostrar, JSON.parse(localStorage.getItem("sigef_mostrar") || "{}")); } catch (e) { /* nada */ }

  const novoId = (pref) => pref + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const V = (id) => sig.vertices[id];
  const sigmasDoPonto = (num) => {
    const s = sig.sigmas_pontos?.[String(num)];
    return s ? Object.fromEntries(["lat", "lon", "h"].filter((k) => s[k] != null).map((k) => [k, s[k]])) : null;
  };
  const metodoDoPonto = (num) => sig.sigmas_pontos?.[String(num)]?.metodo || "";      // vindo do separador GNSS
  const parcelaSel = () => (sel?.tipo === "parcela" ? sig.parcelas.find((p) => p.id === sel.id) : null);
  const chaveGeo = (v) => `${v.e.toFixed(3)},${v.n.toFixed(3)}`;
  const geoDe = (v) => geoCache.get(chaveGeo(v));

  // confrontantes: lista do imóvel (descritivo, CNS, matrícula); cada parcela guarda, por lado, o tipo de limite e o
  // confrontante em p.lados[<vértice de partida>] = { limite, conf } (o lado vai desse vértice ao seguinte)
  const ladoDe = (p, id) => (p?.lados || {})[id] || {};
  const confDe = (id) => (sig.confrontantes || []).find((c) => c.id === id);
  const textoConf = (c) => (c ? [c.cns && `CNS: ${c.cns}`, c.matricula && `Mat. ${c.matricula}`, c.descritivo].filter(Boolean).join(" | ") : "");
  function limitesDoVertice(id) {         // os tipos de limite dos lados que chegam e partem do vértice (em todas as parcelas)
    const l = [];
    for (const p of sig.parcelas) {
      const k = p.vertices.indexOf(id); if (k < 0) continue;
      l.push(ladoDe(p, p.vertices[(k - 1 + p.vertices.length) % p.vertices.length]).limite, ladoDe(p, id).limite);
    }
    return l.filter(Boolean);
  }
  const CORES_CONF = ["#ff8a65", "#4dd0e1", "#aed581", "#f48fb1", "#ffd54f", "#9fa8da", "#80cbc4", "#ce93d8"];
  // cada confrontante fica com a sua cor enquanto a página está aberta: criar ou tirar um não muda as dos outros
  const coresDadas = new Map();
  function corConf(id) {
    if (!coresDadas.has(id)) {
      const usos = CORES_CONF.map(() => 0);
      for (const c of sig.confrontantes || []) if (coresDadas.has(c.id)) usos[coresDadas.get(c.id)]++;
      coresDadas.set(id, usos.indexOf(Math.min(...usos)));
    }
    return CORES_CONF[coresDadas.get(id)];
  }

  function instantaneo() { pilha.push(JSON.stringify(sig)); if (pilha.length > 100) pilha.shift(); refazer.length = 0; }
  // aviso com o botão Desfazer, logo a seguir a apagar (que já guardou o instantâneo e chamou mudou)
  function apagado(texto, depois) { const n = pilha.length, r = refazer.length, q = pilha[n - 1]; window.APAGADO(texto, () => { desfazer(); depois?.(); }, () => pilha.length === n && refazer.length === r && pilha[n - 1] === q); }
  function mudou() { limparSituacaoAtual(); sujo = true; estadoGravar(); atualizarGeo(); tudo(); }
  // situação atual (parcela guardada ao desmembrar): só as partes que ainda existem
  function limparSituacaoAtual() {
    for (const q of sig.parcelas) if (q.atual) q.partes = (q.partes || []).filter((id) => sig.parcelas.some((o) => o.id === id && !o.atual));
  }
  const maeDe = (id) => sig.parcelas.find((q) => q.atual && (q.partes || []).includes(id));
  function desfazer() { if (!pilha.length) return; refazer.push(JSON.stringify(sig)); sig = JSON.parse(pilha.pop()); validarSel(); mudou(); }
  function refazerF() { if (!refazer.length) return; pilha.push(JSON.stringify(sig)); sig = JSON.parse(refazer.pop()); validarSel(); mudou(); }
  // várias parcelas escolhidas com Ctrl (para as saídas); vazio = só a selecionada (sel)
  const escolhidas = new Set();
  let paraEscolhidas = false, juntarFolha = false;      // juntarFolha: as parcelas da saída numa só planta/layout
  const idsEscolhidos = () => (escolhidas.size ? sig.parcelas.filter((p) => escolhidas.has(p.id)).map((p) => p.id) : parcelaSel() ? [parcelaSel().id] : []);
  const idsSaida = () => { const ids = idsEscolhidos(); return paraEscolhidas && ids.length ? ids : null; };
  const escolhida = (id) => escolhidas.has(id) || (sel?.tipo === "parcela" && sel.id === id);
  function alternarEscolhida(id) {
    if (!escolhidas.size && sel?.tipo === "parcela" && sel.id !== id) escolhidas.add(sel.id);   // o Ctrl junta à que já estava
    if (escolhidas.has(id)) {
      escolhidas.delete(id);
      const resto = [...escolhidas];
      sel = resto.length ? { tipo: "parcela", id: resto[resto.length - 1] } : null;
    } else { escolhidas.add(id); sel = { tipo: "parcela", id }; }
    if (escolhidas.size === 1) { sel = { tipo: "parcela", id: [...escolhidas][0] }; escolhidas.clear(); }
    paraEscolhidas = idsEscolhidos().length > 0;
    tudo();
  }
  function validarSel() {
    for (const id of [...escolhidas]) if (!sig.parcelas.some((p) => p.id === id)) escolhidas.delete(id);
    if (sel?.tipo === "parcela" && !sig.parcelas.some((p) => p.id === sel.id)) sel = null;
    if (sel?.tipo === "vertice" && !V(sel.id)) sel = null;
  }
  function estadoGravar(t, erro) {
    const el = $("#estado-gravar");
    el.textContent = t || (sujo ? IDIOMA.t("Alterações não salvas") : "");
    el.className = erro ? "erro" : sujo ? "sujo" : "";
    $("#btn-gravar").disabled = !sujo;
    $("#btn-desfazer").disabled = !pilha.length; $("#btn-refazer").disabled = !refazer.length;
  }
  async function gravar() {
    if (!PROJ) return;
    try {
      const r = await pedir("/api/sigef/gravar", { projeto: PID, sigef: sig });
      sujo = false; estadoGravar(IDIOMA.t("Salvo às {hora}", { hora: r.gravado_em.slice(11, 16) }));
    } catch (e) { estadoGravar(IDIOMA.t("Falha ao salvar"), true); aviso(e.message, "erro"); }
  }
  // sistema de coordenadas do projeto (o mesmo da página Projeto); depois de mudar, a página recarrega
  async function mudarSistemaProjeto(sel) {
    let v = sel.value;
    if (v === "outro") {
      const t = await window.PEDIR.um(IDIOMA.t("Código EPSG do sistema (ex.: 31983 para SIRGAS 2000 / UTM 23S):"), PROJ.epsg_indicado ? PROJ.epsg : "", { tipo: "numero" });
      if (!t || !(parseInt(t, 10) > 0)) { sel.innerHTML = window.SISTEMAS_COORD.opcoes(PROJ.epsg_indicado ? PROJ.epsg : null, true); return; }
      v = parseInt(t, 10);
    }
    try {
      if (sujo) await gravar();
      await pedir("/api/projetos/" + encodeURIComponent(PID), { epsg: v ? +v : "" });
      location.reload();
    } catch (e) {
      aviso(e.message, "erro");
      sel.innerHTML = window.SISTEMAS_COORD.opcoes(PROJ.epsg_indicado ? PROJ.epsg : null, true);
    }
  }
  window.addEventListener("beforeunload", (e) => { if (sujo) { e.preventDefault(); e.returnValue = ""; } });
  window.addEventListener("load", () => setTimeout(() => window.TRANSLADAR?.avisoDepois(PID), 800));   // depois de transladar

  /* ---------------------------------------------------------------- coordenadas geodésicas */
  let tGeo = null;
  function atualizarGeo() {
    clearTimeout(tGeo);
    tGeo = setTimeout(async () => {
      const falta = Object.values(sig.vertices).filter((v) => !geoCache.has(chaveGeo(v)));
      if (!falta.length) return;
      try {
        const r = await pedir("/api/sigef/geodesicas", { projeto: PID, pts: falta.map((v) => [v.e, v.n]) });
        falta.forEach((v, i) => geoCache.set(chaveGeo(v), r.geo[i]));
        painelDir();
        painelEsq();
      } catch (e) { aviso(e.message, "erro"); }
    }, 150);
  }
  // área, perímetro e lados da parcela no SGL (null enquanto faltam as geodésicas)
  function calculo(p) {
    const vs = p.vertices.map(V).filter(Boolean);
    if (vs.length < 3) return null;
    const geo = vs.map((v) => { const g = geoDe(v); return g ? [g[0], g[1], v.h ?? 0] : null; });
    if (geo.some((g) => !g)) return null;
    const c = G.calcularParcela(geo);
    c.areaUtm = Math.abs(G.areaAssinada(vs.map((v) => [v.e, v.n])));
    return c;
  }

  /* ---------------------------------------------------------------- avisos de cada vértice */
  function problemas(v) {
    const l = [];
    if (!v.codigo) l.push(IDIOMA.t("sem código"));
    else if (G.tipoDoCodigo(v.codigo) !== v.tipo) l.push(IDIOMA.t("o código é de {a} mas o tipo é {b}", { a: G.tipoDoCodigo(v.codigo), b: v.tipo }));
    if (!v.metodo) l.push(IDIOMA.t("sem método de posicionamento"));
    else if (!G.metodoServe(v.metodo, v.tipo)) l.push(IDIOMA.t("o método {metodo} não serve para vértices do tipo {tipo}", { metodo: v.metodo, tipo: v.tipo }));
    const s = v.sig || {};
    if (![s.lat, s.lon, s.h].every((x) => Number.isFinite(x))) l.push(IDIOMA.t("faltam sigmas"));
    // precisão e combinação método + tipo de vértice + tipo de limite (validação da planilha oficial do SIGEF)
    const lims = limitesDoVertice(v.id);
    if (v.metodo && G.metodoServe(v.metodo, v.tipo)) l.push(...G.validarVertice(v, lims.length ? lims : ["LA7"]).map((x) => lims.length ? x : IDIOMA.t("{aviso} (limite artificial, enquanto os lados não têm tipo)", { aviso: x })));
    if (v.h == null) l.push(IDIOMA.t("sem altitude"));
    return l;
  }

  // pendências de uma parcela, uma por vértice ou lado: [{v, b?, txt}] (b = vértice seguinte, se é um lado)
  function pendenciasParcela(p) {
    const ids = p.vertices.filter((id) => V(id)), n = ids.length, l = [];
    const nome = (id) => V(id)?.codigo || IDIOMA.t("vértice {n}", { n: ids.indexOf(id) + 1 });
    ids.forEach((id) => { const pr = problemas(V(id)); if (pr.length) l.push({ v: id, txt: `${nome(id)}: ${pr.join("; ")}` }); });
    ids.forEach((id, i) => {
      const lado = ladoDe(p, id);
      const falta = !lado.limite && !lado.conf ? IDIOMA.t("sem tipo de limite e sem confrontante")
        : !lado.limite ? IDIOMA.t("sem tipo de limite") : !lado.conf ? IDIOMA.t("sem confrontante") : "";
      if (falta) l.push({ v: id, b: ids[(i + 1) % n], txt: IDIOMA.t("Lado {a} → {b}: {falta}", { a: nome(id), b: nome(ids[(i + 1) % n]), falta }) });
    });
    return l;
  }
  let realce = null;          // {a, b?, ate}: o vértice ou o lado mostrado a partir da lista de pendências
  function irParaPendencia(pd) {
    const a = V(pd.v), b = pd.b ? V(pd.b) : null; if (!a) return;
    const pts = [[a.e, a.n], ...(b ? [[b.e, b.n]] : [])], folga = 25;
    enquadrar([...pts, [Math.min(...pts.map((q) => q[0])) - folga, Math.min(...pts.map((q) => q[1])) - folga], [Math.max(...pts.map((q) => q[0])) + folga, Math.max(...pts.map((q) => q[1])) + folga]]);
    if (sel?.tipo === "parcela") sel.v = pd.v;
    realce = { a: pd.v, b: pd.b, ate: Date.now() + 2600 };
    desenhar(); setTimeout(desenhar, 2700);
    const tr = document.querySelector(`#painel-dir tr[data-v="${pd.v}"], tr[data-v="${pd.v}"]`);
    if (tr) { tr.scrollIntoView({ block: "nearest" }); tr.classList.add("sel"); setTimeout(() => tr.classList.remove("sel"), 2600); }
  }

  /* ---------------------------------------------------------------- mapa */
  const cv = $("#mapa"), ctx = cv.getContext("2d");
  const W = () => cv.clientWidth, H = () => cv.clientHeight;
  const ecra = (x, y) => [W() / 2 + (x - ox - cam.cx) * cam.esc, H() / 2 - (y - oy - cam.cy) * cam.esc];
  const terreno = (sx, sy) => [(sx - W() / 2) / cam.esc + cam.cx + ox, -(sy - H() / 2) / cam.esc + cam.cy + oy];
  function redimensionar() {
    const r = window.devicePixelRatio || 1;
    cv.width = Math.round(W() * r); cv.height = Math.round(H() * r); ctx.setTransform(r, 0, 0, r, 0, 0); desenhar();
  }
  function enquadrar(xy) {
    if (!xy.length) return;
    if (!W() || !H()) { requestAnimationFrame(() => enquadrar(xy)); return; }      // a página ainda não tem tamanho
    const xs = xy.map((p) => p[0] - ox), ys = xy.map((p) => p[1] - oy);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    cam.cx = (x0 + x1) / 2; cam.cy = (y0 + y1) / 2;
    // folga para as etiquetas dos confrontantes, por fora das divisas
    cam.esc = Math.min(Math.min(Math.max(W() - 260, 100) / Math.max(x1 - x0, 1), Math.max(H() - 160, 100) / Math.max(y1 - y0, 1)), 20);
    desenhar();
  }
  function verTudo() {
    const xy = [...Object.values(sig.vertices).map((v) => [v.e, v.n]), ...pontos.map((p) => [p.x, p.y])];
    if (!xy.length && cert?.feicoes?.length) for (const f of cert.feicoes) for (const a of f.aneis) xy.push(...a);
    enquadrar(xy);
  }
  function caminho(pts) { ctx.beginPath(); pts.forEach((p, i) => { const [sx, sy] = ecra(p[0], p[1]); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); }); }
  function desenhar() {
    ctx.clearRect(0, 0, W(), H());
    window.SIGEF_FUNDO?.desenhar(ctx);       // satélite (sigef_incra.js)
    window.SIGEF_MUNICIPIOS?.desenhar(ctx);  // divisas municipais (sigef_municipios.js)
    // parcelas certificadas
    if (mostrar.cert && cert?.feicoes) {
      ctx.setLineDash([6, 4]); ctx.lineWidth = 1;
      cert.feicoes.forEach((f, i) => {
        const s = sel?.tipo === "cert" && sel.i === i;
        for (const a of f.aneis) { caminho(a); ctx.closePath(); ctx.fillStyle = s ? "rgba(230,200,110,.22)" : "rgba(230,200,110,.06)"; ctx.fill(); ctx.strokeStyle = s ? "#f0d070" : "#b8a46a"; ctx.stroke(); }
      });
      ctx.setLineDash([]);
    }
    // pontos do levantamento
    if (mostrar.pontos) {
      ctx.font = "11px Segoe UI, Arial"; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
      for (const p of pontos) {
        const [sx, sy] = ecra(p.x, p.y);
        if (sx < -20 || sy < -20 || sx > W() + 20 || sy > H() + 20) continue;
        ctx.fillStyle = "#8a949d"; ctx.fillRect(sx - 2, sy - 2, 4, 4);
        if (mostrar.nums) { ctx.fillStyle = "#aab3bb"; ctx.fillText(p.num, sx + 4, sy - 2); }
      }
    }
    // parcelas
    sig.parcelas.forEach((p, i) => {
      const vs = p.vertices.map(V).filter(Boolean); if (vs.length < 2) return;
      const cor = CORES[i % CORES.length], s = escolhida(p.id);
      if (p.atual) {                                    // situação atual: só o contorno tracejado (as partes estão por cima)
        caminho(vs.map((v) => [v.e, v.n])); ctx.closePath();
        if (s) { ctx.globalAlpha = 0.12; ctx.fillStyle = cor; ctx.fill(); ctx.globalAlpha = 1; }
        ctx.setLineDash([10, 6]); ctx.lineWidth = s ? 3 : 2; ctx.strokeStyle = cor; ctx.stroke(); ctx.setLineDash([]);
        return;
      }
      caminho(vs.map((v) => [v.e, v.n])); ctx.closePath();
      ctx.globalAlpha = s ? 0.22 : 0.1; ctx.fillStyle = cor; ctx.fill(); ctx.globalAlpha = 1;
      ctx.lineWidth = s ? 2.5 : 1.5; ctx.strokeStyle = cor; ctx.stroke();
      const cx = vs.reduce((a, v) => a + v.e, 0) / vs.length, cy = vs.reduce((a, v) => a + v.n, 0) / vs.length;
      const [sx, sy] = ecra(cx, cy), c = calculo(p);
      ctx.font = "600 12px Segoe UI, Arial"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#e6e8ea";
      ctx.fillText(p.nome || IDIOMA.t("Parcela"), sx, sy - 7);
      if (c) { ctx.font = "11px Segoe UI, Arial"; ctx.fillText(`${num(c.area / 10000, 4)} ha`, sx, sy + 8); }
    });
    // confrontantes: cada lado com a cor do confrontante (tracejado nos limites naturais) e o nome por fora da divisa
    for (const p of sig.parcelas) {
      if (p.atual) continue;                            // os lados são os das partes
      const ids = p.vertices.filter((id) => V(id)), n = ids.length; if (n < 3) continue;
      for (let i = 0; i < n; i++) {
        const l = ladoDe(p, ids[i]); if (!l.conf && !l.limite) continue;
        const a = V(ids[i]), b = V(ids[(i + 1) % n]);
        caminho([[a.e, a.n], [b.e, b.n]]); ctx.lineWidth = 4; ctx.strokeStyle = l.conf ? corConf(l.conf) : "#8a949d";
        ctx.setLineDash(l.limite?.startsWith("LN") ? [9, 5] : []); ctx.globalAlpha = 0.85; ctx.stroke(); ctx.globalAlpha = 1; ctx.setLineDash([]);
      }
      // uma etiqueta por troço seguido com o mesmo confrontante, no meio do troço
      const ini = ids.findIndex((id, i) => ladoDe(p, id).conf !== ladoDe(p, ids[(i - 1 + n) % n]).conf);
      const comeco = ini < 0 ? 0 : ini;
      for (let i = 0; i < n;) {
        const c0 = ladoDe(p, ids[(comeco + i) % n]).conf; let j = i;
        while (j < n && ladoDe(p, ids[(comeco + j) % n]).conf === c0) j++;
        const c = confDe(c0);
        if (c) {
          // ponto do meio do troço (no meio do lado do meio, ou no vértice do meio); a etiqueta vai para fora
          // (à esquerda de quem anda no sentido horário)
          const m = Math.floor((i + j - 1) / 2), a = V(ids[(comeco + m) % n]), b = V(ids[(comeco + m + 1) % n]);
          const [ax, ay] = ecra(a.e, a.n), [bx, by] = ecra(b.e, b.n);
          const par = (j - i) % 2 === 0, mx = par ? bx : (ax + bx) / 2, my = par ? by : (ay + by) / 2;
          const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
          const nx = dy / L, ny = -dx / L;        // normal para fora (no ecrã, com y para baixo)
          const tx = mx + nx * 14, ty = my + ny * 14;
          ctx.textAlign = nx > 0.3 ? "left" : nx < -0.3 ? "right" : "center";
          const lim = ladoDe(p, ids[(comeco + m) % n]).limite;
          const linhas = [c.descritivo, [c.matricula && `Mat. ${c.matricula}`, lim].filter(Boolean).join(" · ")].filter(Boolean);
          const alto = linhas.length * 13, y0 = ny > 0.3 ? ty : ny < -0.3 ? ty - alto : ty - alto / 2;
          ctx.textBaseline = "top"; ctx.fillStyle = corConf(c.id);
          linhas.forEach((s, k) => { ctx.font = k ? "11px Segoe UI, Arial" : "600 11px Segoe UI, Arial"; ctx.fillText(s, tx, y0 + k * 13); });
        }
        i = j;
      }
    }
    window.SIGEF_SERVIDAO?.desenhar(ctx);    // caminhos de servidão (sigef_servidao.js)
    window.SIGEF_DIVISAO?.desenhar(ctx);     // desmembrar / unir (sigef_divisao.js)
    window.SIGEF_MATRICULA?.desenhar(ctx);   // restituir matrícula (sigef_matricula.js)
    // início escolhido com a ferramenta Confrontante
    if (confIni && V(confIni.v)) { const [sx, sy] = ecra(V(confIni.v).e, V(confIni.v).n); ctx.beginPath(); ctx.arc(sx, sy, 11, 0, 2 * Math.PI); ctx.lineWidth = 2; ctx.strokeStyle = "#ffd54f"; ctx.stroke(); }
    // parcela em construção
    if (nova.length) {
      const pts = nova.map(V).filter(Boolean).map((v) => [v.e, v.n]);
      if (rato) pts.push(rato);
      caminho(pts); ctx.lineWidth = 1.5; ctx.strokeStyle = "#ffd54f"; ctx.setLineDash([5, 3]); ctx.stroke(); ctx.setLineDash([]);
    }
    // vértices
    const selP = parcelaSel(), daSel = new Set(selP ? selP.vertices : []);
    for (const v of Object.values(sig.vertices)) {
      const [sx, sy] = ecra(v.e, v.n), s = (sel?.tipo === "vertice" && sel.id === v.id) || sel?.v === v.id || nova.includes(v.id);
      const r = s ? 6 : 4.5, mal = problemas(v).length > 0;
      ctx.lineWidth = 1.5; ctx.strokeStyle = s ? "#ffffff" : "#1b1f23"; ctx.fillStyle = mal ? "#ffb347" : "#7ee0a0";
      ctx.beginPath();
      if (v.tipo === "M") ctx.rect(sx - r, sy - r, 2 * r, 2 * r);
      else if (v.tipo === "V") { ctx.moveTo(sx, sy - r - 1); ctx.lineTo(sx + r + 1, sy + r); ctx.lineTo(sx - r - 1, sy + r); ctx.closePath(); }
      else ctx.arc(sx, sy, r, 0, 2 * Math.PI);
      ctx.fill(); ctx.stroke();
      if (cam.esc > 0.15 || daSel.has(v.id)) {
        ctx.font = "11px Segoe UI, Arial"; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
        ctx.fillStyle = v.codigo ? "#e6e8ea" : "#8a949d"; ctx.fillText(v.codigo || IDIOMA.t("(sem código)"), sx + 7, sy - 4);
      }
    }
    // pendência escolhida na lista: o lado ou o vértice a piscar
    if (realce && Date.now() < realce.ate && V(realce.a)) {
      const [ax, ay] = ecra(V(realce.a).e, V(realce.a).n);
      ctx.save(); ctx.strokeStyle = "#ff5252"; ctx.lineWidth = 6; ctx.globalAlpha = 0.85;
      if (realce.b && V(realce.b)) { const [bx, by] = ecra(V(realce.b).e, V(realce.b).n); ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); }
      else { ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(ax, ay, 14, 0, 2 * Math.PI); ctx.stroke(); }
      ctx.restore();
    }
    // edição: ＋ no meio de cada lado e o alvo do arrasto
    const pe = parcelaEd();
    if (pe) {
      ctx.font = "600 13px Segoe UI, Arial"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      for (const m of meiosDosLados(pe)) {
        const [sx, sy] = ecra(m.e, m.n);
        ctx.beginPath(); ctx.arc(sx, sy, 7, 0, 2 * Math.PI); ctx.fillStyle = "rgba(27,31,35,.85)"; ctx.fill();
        ctx.lineWidth = 1.2; ctx.strokeStyle = "#ffd54f"; ctx.stroke(); ctx.fillStyle = "#ffd54f"; ctx.fillText("+", sx, sy + 0.5);
      }
      if (pega?.alvo && pega.moveu && pega.alvo.tipo !== "livre") {
        const [sx, sy] = ecra(pega.alvo.e, pega.alvo.n);
        ctx.beginPath(); ctx.arc(sx, sy, 10, 0, 2 * Math.PI); ctx.lineWidth = 2; ctx.strokeStyle = "#ffd54f"; ctx.stroke();
        const t = pega.alvo.tipo === "ponto" ? IDIOMA.t("ponto {n}", { n: pega.alvo.q.num }) : pega.alvo.tipo === "vertice" ? (pega.alvo.w.codigo || IDIOMA.t("vértice")) : (pega.alvo.vc.codigo || IDIOMA.t("vértice certificado"));
        ctx.font = "11px Segoe UI, Arial"; ctx.textAlign = "left"; ctx.textBaseline = "top"; ctx.fillStyle = "#ffd54f"; ctx.fillText(t, sx + 12, sy + 6);
      }
    }
    // escala
    const m = 100 / cam.esc, pot = Math.pow(10, Math.floor(Math.log10(m))), passo = [1, 2, 5, 10].find((k) => k * pot >= m) * pot;
    $("#escala-txt").textContent = `${passo >= 1000 ? num(passo / 1000, 0) + " km" : num(passo, passo < 1 ? 2 : 0) + " m"} ≈ ${Math.round(passo * cam.esc)} px`;
  }

  /* ---------------------------------------------------------------- encontrar coisas no mapa */
  function vMaisProximo(sx, sy, lista, xy, raio = 10) {
    let melhor = null, d = raio;
    for (const o of lista) { const [x, y] = xy(o), [px, py] = ecra(x, y), dd = Math.hypot(px - sx, py - sy); if (dd < d) { d = dd; melhor = o; } }
    return melhor;
  }
  function dentro(x, y, a) {
    let c = false;
    for (let i = 0, j = a.length - 1; i < a.length; j = i++) if ((a[i][1] > y) !== (a[j][1] > y) && x < (a[j][0] - a[i][0]) * (y - a[i][1]) / (a[j][1] - a[i][1]) + a[i][0]) c = !c;
    return c;
  }
  // o vértice no sítio do clique: um existente, ou um novo num ponto do levantamento, ou um novo virtual
  function verticeEm(sx, sy) {
    const v = vMaisProximo(sx, sy, Object.values(sig.vertices), (o) => [o.e, o.n]);
    if (v) return v.id;
    const p = mostrar.pontos ? vMaisProximo(sx, sy, pontos, (o) => [o.x, o.y]) : null;
    const padrao = sig.imovel.metodo || "";
    const vc = !p ? verticeCertificadoEm(sx, sy) : null;
    let nv;
    if (vc) {
      // vértice de uma parcela já certificada: coordenadas do INCRA; código e altitude se o memorial já foi lido
      nv = { id: novoId("v"), e: vc.e, n: vc.n, h: vc.h ?? null, ponto: null, tipo: vc.tipo || (vc.codigo ? G.tipoDoCodigo(vc.codigo) : (sig.imovel.tipo || "P")),
             metodo: vc.metodo || "", sig: { ...(vc.sig || {}) }, codigo: vc.codigo || null, certificado: vc.parcela || true };
    } else if (p) {
      const nome = String(p.num ?? "").trim().toUpperCase();
      const cod = G.codigoValido(nome) ? nome : null;
      nv = { id: novoId("v"), e: p.x, n: p.y, h: p.z, ponto: p.num, tipo: cod ? G.tipoDoCodigo(cod) : (sig.imovel.tipo || "P"), metodo: metodoDoPonto(p.num) || padrao, sig: { ...(sig.imovel.sigmas || {}), ...(sigmasDoPonto(p.num) || {}) }, codigo: cod };
      // ponto que é um vértice já certificado (juntado aos pontos): método, sigmas e tipo do SIGEF
      const ic = infoCertificada(p.x, p.y);
      if (ic) Object.assign(nv, { codigo: ic.codigo || nv.codigo, tipo: ic.tipo || nv.tipo, metodo: ic.metodo || nv.metodo, sig: ic.sig ? { ...ic.sig } : nv.sig, h: ic.h ?? nv.h, certificado: ic.parcela || true });
    } else {
      const [x, y] = terreno(sx, sy);
      nv = { id: novoId("v"), e: x, n: y, h: null, ponto: null, tipo: "V", metodo: "", sig: {}, codigo: null };
    }
    sig.vertices[nv.id] = nv;
    return nv.id;
  }

  function verticeNoSitio(x, y, tol = 0.02) {
    const ja = Object.values(sig.vertices).find((w) => Math.hypot(w.e - x, w.n - y) <= tol);
    if (ja) return ja.id;
    let p = null, d = tol;
    for (const q of todosPontos) { const dd = Math.hypot(q.x - x, q.y - y); if (dd <= d) { d = dd; p = q; } }
    let nv;
    if (p) {
      const nome = String(p.num ?? "").trim().toUpperCase();
      const cod = G.codigoValido(nome) ? nome : null;
      nv = { id: novoId("v"), e: p.x, n: p.y, h: p.z, ponto: p.num, tipo: cod ? G.tipoDoCodigo(cod) : (sig.imovel.tipo || "P"), metodo: metodoDoPonto(p.num) || sig.imovel.metodo || "",
             sig: { ...(sig.imovel.sigmas || {}), ...(sigmasDoPonto(p.num) || {}) }, codigo: cod };
      const ic = infoCertificada(p.x, p.y);
      if (ic) Object.assign(nv, { codigo: ic.codigo || nv.codigo, tipo: ic.tipo || nv.tipo, metodo: ic.metodo || nv.metodo, sig: ic.sig ? { ...ic.sig } : nv.sig, h: ic.h ?? nv.h, certificado: ic.parcela || true });
    } else {
      const ic = infoCertificada(x, y);
      nv = { id: novoId("v"), e: x, n: y, h: ic?.h ?? null, ponto: null, tipo: ic?.tipo || "V", metodo: ic?.metodo || "", sig: ic?.sig ? { ...ic.sig } : {}, codigo: ic?.codigo || null, ...(ic ? { certificado: ic.parcela || true } : {}) };
    }
    sig.vertices[nv.id] = nv;
    return nv.id;
  }
  // parcelas vindas de fora (Gabinete): [{nome, pts: [[e, n]]}] → parcelas no sentido horário, com os vértices ligados
  // aos que já existem e aos pontos do levantamento (até 2 cm). Devolve quantas entraram e quantos vértices são virtuais.
  function receberParcelas(lista) {
    instantaneo();
    let n = 0, virtuais = 0, ligados = 0;
    for (const q of lista) {
      const pts = (q.pts || []).filter((c, i, a) => i === 0 || Math.hypot(c[0] - a[i - 1][0], c[1] - a[i - 1][1]) > 0.001);
      if (pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.001) pts.pop();
      if (pts.length < 3) continue;
      const antes = new Set(Object.keys(sig.vertices));
      let ids = pts.map(([x, y]) => verticeNoSitio(x, y));
      ids = ids.filter((id, i) => id !== ids[(i - 1 + ids.length) % ids.length]);
      if (ids.length < 3) continue;
      if (G.areaAssinada(ids.map((id) => [V(id).e, V(id).n])) > 0) ids = [ids[0], ...ids.slice(1).reverse()];     // sentido horário
      for (const id of ids) { if (!antes.has(id)) { if (V(id).ponto == null && !V(id).certificado) virtuais++; } else ligados++; }
      sig.parcelas.push({ id: novoId("p"), nome: q.nome || IDIOMA.t("Parcela {n}", { n: sig.parcelas.length + 1 }), vertices: ids });
      n++;
    }
    if (n) { const ult = sig.parcelas[sig.parcelas.length - 1]; sel = { tipo: "parcela", id: ult.id }; mudou(); verTudo(); }
    else pilha.pop();
    return { n, virtuais, ligados };
  }

  // vértices das parcelas certificadas à vista (o anel do INCRA; com o memorial lido, também código e altitude)
  function verticeCertificadoEm(sx, sy) {
    if (!mostrar.cert || !cert?.feicoes) return null;
    let melhor = null, d = 10;
    for (const f of cert.feicoes) for (const a of f.aneis) for (const [x, y] of a) {
      const [px, py] = ecra(x, y), dd = Math.hypot(px - sx, py - sy);
      if (dd < d) { d = dd; melhor = { e: x, n: y, f }; }
    }
    if (!melhor) return null;
    const info = infoCertificada(melhor.e, melhor.n);
    return { ...(info || {}), e: melhor.e, n: melhor.n, parcela: info?.parcela || melhor.f.props?.parcela_codigo };
  }
  // os dados de um vértice certificado no sítio (x, y), de qualquer parcela com memorial ou CSV do SIGEF lidos
  function infoCertificada(x, y) {
    for (const f of cert?.feicoes || []) {
      const w = (f.vertices || []).find((q) => Math.abs(q.e - x) < 0.02 && Math.abs(q.n - y) < 0.02);
      if (w) return { codigo: w.codigo, h: w.h, metodo: w.metodo, tipo: w.tipo, sig: w.sig, parcela: f.props?.parcela_codigo };
    }
    return null;
  }

  /* ---------------------------------------------------------------- ferramentas */
  function ferramenta(f) {
    if (ferr === "parcela" && f !== "parcela") cancelarNova();
    if (f !== "selecionar") editar = null;
    ferr = f;
    $("#f-selecionar").classList.toggle("ativo", f === "selecionar");
    $("#f-parcela").classList.toggle("ativo", f === "parcela");
    $("#f-conf").classList.toggle("ativo", f === "confrontante");
    confIni = null;
    cv.classList.toggle("desenhar", f === "parcela" || f === "confrontante");
    if (f === "confrontante") { dica(IDIOMA.t("Confrontante: clique no vértice onde começa a divisa e no vértice onde acaba (no sentido horário da parcela). Clicar duas vezes no mesmo vértice = o lado que parte dele ou o perímetro todo.")); desenhar(); return; }
    dica(f === "parcela" ? IDIOMA.t("Clique nos vértices pela ordem (nos pontos do levantamento, nos vértices das parcelas certificadas ou fora deles para um vértice virtual). Clique no primeiro ou Enter para fechar; Backspace desfaz o último; Esc cancela.") : "");
    desenhar();
  }
  function dica(t) { const d = $("#dica"); d.textContent = t; d.hidden = !t; }
  let antesNova = null, confIni = null;
  function cancelarNova() {
    if (antesNova) { sig = JSON.parse(antesNova); antesNova = null; }
    nova = []; rato = null; desenhar();
  }
  function fecharNova() {
    if (nova.length < 3) { aviso(IDIOMA.t("Uma parcela precisa de pelo menos 3 vértices.")); return; }
    const vs = nova.map(V);
    if (G.areaAssinada(vs.map((v) => [v.e, v.n])) > 0) nova = [nova[0], ...nova.slice(1).reverse()];   // sentido horário
    const p = { id: novoId("p"), nome: IDIOMA.t("Parcela {n}", { n: sig.parcelas.length + 1 }), vertices: nova.slice() };
    const antes = antesNova; antesNova = null;
    pilha.push(antes); if (pilha.length > 100) pilha.shift(); refazer.length = 0;
    sig.parcelas.push(p); nova = []; rato = null; sel = { tipo: "parcela", id: p.id };
    ferramenta("selecionar"); mudou();
    aviso(IDIOMA.t("Parcela criada no sentido horário. Confira os tipos, os métodos e os sigmas dos vértices e atribua os códigos."), "ok");
  }

  /* ---------------------------------------------------------------- editar a parcela no mapa */
  // editar = id da parcela em edição. Arrastar um vértice (agarra aos vértices de outras parcelas, aos pontos do
  // levantamento e aos vértices certificados; Alt = livre), "+" no meio de um lado acrescenta um vértice, Delete tira
  // o vértice escolhido. Um vértice partilhado por várias parcelas move-se em todas (a divisa continua a mesma).
  let editar = null, pega = null;
  const parcelaEd = () => (editar && sel?.tipo === "parcela" && sel.id === editar ? sig.parcelas.find((q) => q.id === editar) : null);
  function editarParcela(id) {
    if (ferr !== "selecionar") ferramenta("selecionar");
    editar = id; sel = { tipo: "parcela", id };
    dica(id ? IDIOMA.t("Editar: arraste um vértice para outro ponto (agarra aos pontos e vértices; Alt = livre). O ＋ no meio de um lado acrescenta um vértice. Delete tira o vértice escolhido. Esc ou Concluir para sair.") : "");
    tudo();
  }
  function meiosDosLados(p) {          // [{i, e, n}] o meio do lado que parte do vértice i
    const ids = p.vertices.filter((id) => V(id)), l = [];
    ids.forEach((id, i) => { const a = V(id), b = V(ids[(i + 1) % ids.length]); l.push({ i: p.vertices.indexOf(id), e: (a.e + b.e) / 2, n: (a.n + b.n) / 2 }); });
    return l;
  }
  // onde larga o vértice: noutro vértice, num ponto, num vértice certificado ou livre
  function alvoArrasto(sx, sy, livre, idProprio) {
    if (!livre) {
      const w = vMaisProximo(sx, sy, Object.values(sig.vertices).filter((o) => o.id !== idProprio), (o) => [o.e, o.n]);
      if (w) return { tipo: "vertice", e: w.e, n: w.n, w };
      const q = mostrar.pontos ? vMaisProximo(sx, sy, pontos, (o) => [o.x, o.y]) : null;
      if (q) return { tipo: "ponto", e: q.x, n: q.y, q };
      const vc = verticeCertificadoEm(sx, sy);
      if (vc) return { tipo: "cert", e: vc.e, n: vc.n, vc };
    }
    const [x, y] = terreno(sx, sy);
    return { tipo: "livre", e: x, n: y };
  }
  function largarVertice(pg) {
    const v = V(pg.id), p = parcelaEd(), a = pg.alvo;
    if (!v || !p || !a) return false;
    if (a.tipo === "vertice") {
      // juntar a um vértice que já existe: esta parcela passa a usar esse (o arrastado volta ao sítio nas outras)
      const antes = JSON.parse(pg.antes).vertices[pg.id];
      if (p.vertices.includes(a.w.id)) { aviso(IDIOMA.t("Esse vértice já está nesta parcela.")); return false; }
      Object.assign(v, { e: antes?.e ?? v.e, n: antes?.n ?? v.n });
      p.vertices = p.vertices.map((x) => (x === pg.id ? a.w.id : x));
      if (p.lados?.[pg.id]) { p.lados = { ...p.lados, [a.w.id]: p.lados[pg.id] }; delete p.lados[pg.id]; }
      if (sel) sel.v = a.w.id;
      limparOrfaos();
      return true;
    }
    v.e = a.e; v.n = a.n;
    if (a.tipo === "ponto") {
      v.ponto = a.q.num; v.h = a.q.z;
      if (!v.codigo && v.tipo === "V") {          // um vértice virtual (ex.: o do ＋) que passa a um ponto medido
        v.tipo = sig.imovel.tipo || "P"; v.metodo = v.metodo || metodoDoPonto(a.q.num) || sig.imovel.metodo || "";
        if (!Object.values(v.sig || {}).some((x) => x != null)) v.sig = { ...(sig.imovel.sigmas || {}) };
      }
      const sp = sigmasDoPonto(a.q.num); if (sp) v.sig = { ...(v.sig || {}), ...sp };      // sigmas importados deste ponto
      const nome = String(a.q.num ?? "").trim().toUpperCase();
      if (G.codigoValido(nome) && v.codigo !== nome) {
        if (!v.codigo || confirm(IDIOMA.t("O ponto {nome} tem nome de código de vértice. Trocar o código {codigo} do vértice por {nome}?", { nome, codigo: v.codigo }))) { v.codigo = nome; v.tipo = G.tipoDoCodigo(nome); }
      }
      const ic = infoCertificada(a.q.x, a.q.y);
      if (ic) Object.assign(v, { codigo: ic.codigo || v.codigo, tipo: ic.tipo || v.tipo, metodo: ic.metodo || v.metodo, sig: ic.sig ? { ...ic.sig } : v.sig, h: ic.h ?? v.h, certificado: ic.parcela || true });
    } else if (a.tipo === "cert") {
      Object.assign(v, { ponto: null, h: a.vc.h ?? v.h, certificado: a.vc.parcela || true });
      if (a.vc.codigo) Object.assign(v, { codigo: a.vc.codigo, tipo: a.vc.tipo || G.tipoDoCodigo(a.vc.codigo), metodo: a.vc.metodo || v.metodo, sig: a.vc.sig ? { ...a.vc.sig } : v.sig });
    } else {
      v.ponto = null; delete v.certificado;
    }
    return true;
  }
  function tirarVerticeEd(id) {
    const p = parcelaEd(); if (!p || !p.vertices.includes(id)) return;
    if (p.vertices.length <= 3) { aviso(IDIOMA.t("A parcela ficaria com menos de 3 vértices.")); return; }
    instantaneo();
    p.vertices = p.vertices.filter((x) => x !== id);
    if (p.lados) { p.lados = { ...p.lados }; delete p.lados[id]; }
    if (sel) sel.v = null;
    limparOrfaos(); limparConfrontantes(); mudou();
  }
  // no rato: devolve true se a edição ficou com o clique
  function rato_editar(sx, sy, e) {
    const p = parcelaEd(); if (!p || e.button !== 0) return false;
    const v = vMaisProximo(sx, sy, p.vertices.map(V).filter(Boolean), (o) => [o.e, o.n]);
    if (v) { pega = { id: v.id, antes: JSON.stringify(sig), sx, sy, moveu: false, alvo: null }; sel.v = v.id; desenhar(); return true; }
    const m = vMaisProximo(sx, sy, meiosDosLados(p), (o) => [o.e, o.n], 9);
    if (m) {
      const antes = JSON.stringify(sig), de = p.vertices[m.i];
      const nv = { id: novoId("v"), e: m.e, n: m.n, h: null, ponto: null, tipo: "V", metodo: "", sig: {}, codigo: null };
      sig.vertices[nv.id] = nv;
      p.vertices.splice(m.i + 1, 0, nv.id);
      if (p.lados?.[de]) p.lados = { ...p.lados, [nv.id]: { ...p.lados[de] } };     // o lado partido fica com o mesmo confrontante
      pega = { id: nv.id, antes, sx, sy, moveu: true, alvo: { tipo: "livre", e: m.e, n: m.n }, novo: true };
      sel.v = nv.id; desenhar(); return true;
    }
    return false;
  }

  let arrasto = null;
  cv.addEventListener("mousedown", (e) => {
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (editar && ferr === "selecionar" && rato_editar(sx, sy, e)) return;
    if (e.button === 1 || (e.button === 0 && ferr === "selecionar")) { arrasto = { sx, sy, cx: cam.cx, cy: cam.cy, moveu: false }; return; }
    if (e.button === 0 && ferr === "confrontante") { cliqueConfrontante(sx, sy); return; }
    if (e.button !== 0 || ferr !== "parcela") return;
    if (!nova.length) antesNova = JSON.stringify(sig);
    const id = verticeEm(sx, sy);
    if (nova.length >= 3 && id === nova[0]) { fecharNova(); return; }
    if (nova.includes(id)) { aviso(IDIOMA.t("Esse vértice já está na parcela.")); return; }
    nova.push(id); atualizarGeo(); desenhar();
  });
  window.addEventListener("mousemove", (e) => {
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (pega) {
      if (Math.hypot(sx - pega.sx, sy - pega.sy) > 3) pega.moveu = true;
      if (!pega.moveu) return;
      const v = V(pega.id); pega.alvo = alvoArrasto(sx, sy, e.altKey, pega.id);
      if (pega.alvo.tipo !== "vertice") { v.e = pega.alvo.e; v.n = pega.alvo.n; }
      desenhar(); return;
    }
    if (arrasto) {
      if (Math.hypot(sx - arrasto.sx, sy - arrasto.sy) > 3) { arrasto.moveu = true; cv.classList.add("arrastar"); }
      cam.cx = arrasto.cx - (sx - arrasto.sx) / cam.esc; cam.cy = arrasto.cy + (sy - arrasto.sy) / cam.esc; desenhar(); return;
    }
    if (e.target !== cv) return;
    const [x, y] = terreno(sx, sy);
    $("#cursor-txt").textContent = `E ${num(x, 2)}  N ${num(y, 2)}  (EPSG ${PROJ?.epsg ?? ""})`;
    if (nova.length) { rato = [x, y]; desenhar(); }
  });
  window.addEventListener("mouseup", (e) => {
    if (pega) {
      const pg = pega; pega = null;
      if (!pg.moveu) { painelDir(); return; }
      if (largarVertice(pg)) { pilha.push(pg.antes); if (pilha.length > 100) pilha.shift(); refazer.length = 0; mudou(); }
      else { sig = JSON.parse(pg.antes); validarSel(); tudo(); }
      return;
    }
    if (!arrasto) return;
    const a = arrasto; arrasto = null; cv.classList.remove("arrastar");
    if (a.moveu || e.button !== 0 || ferr !== "selecionar") return;
    selecionarEm(a.sx, a.sy, e.ctrlKey || e.metaKey);
  });
  // ferramenta Confrontante: vértice inicial e final de uma divisa (no sentido horário da parcela)
  function cliqueConfrontante(sx, sy) {
    const v = vMaisProximo(sx, sy, Object.values(sig.vertices), (o) => [o.e, o.n]);
    if (!v) { aviso(IDIOMA.t("Clique num vértice de uma parcela.")); return; }
    if (!confIni) {
      const sp = parcelaSel();
      const p = sp && sp.vertices.includes(v.id) ? sp : sig.parcelas.find((q) => q.vertices.includes(v.id));
      if (!p) return;
      sel = { tipo: "parcela", id: p.id }; confIni = { p: p.id, v: v.id };
      tudo();
      dica(IDIOMA.t("Início: {v}. Agora clique no vértice onde acaba a divisa com este confrontante (o mesmo vértice = só esse lado ou o perímetro todo). Esc cancela.",
        { v: v.codigo || IDIOMA.t("vértice {n}", { n: p.vertices.indexOf(v.id) + 1 }) }));
      return;
    }
    const p = sig.parcelas.find((q) => q.id === confIni.p);
    if (!p.vertices.includes(v.id)) { aviso(IDIOMA.t("Esse vértice não é desta parcela.")); return; }
    const n = p.vertices.length, a = p.vertices.indexOf(confIni.v), b = p.vertices.indexOf(v.id);
    const troco = (de, quantos) => Array.from({ length: quantos }, (_, i) => p.vertices[(de + i) % n]);
    // o mesmo vértice: o perímetro todo só é a proposta enquanto não há confrontantes; depois, só o lado que parte dele.
    // dois vértices: no sentido horário; o outro lado fica à escolha, para quem clicou ao contrário
    const comConf = p.vertices.some((id) => ladoDe(p, id).conf);
    const opcoes = a !== b ? [troco(a, (b - a + n) % n), troco(b, (a - b + n) % n)] : comConf ? [troco(a, 1), troco(a, n)] : [troco(a, n), troco(a, 1)];
    confIni = null;
    dialogoConfrontante(p, opcoes[0], { opcoes }).finally(() => ferramenta("confrontante"));
  }
  // o confrontante a pôr nos lados: o escolhido (selId), um igual que já exista ou um novo. Com dados diferentes dos do
  // escolhido, todos = true muda-o em todos os lados onde está; false deixa-o como está e usa outro nestes lados
  function confrontanteCom(selId, dados, todos) {
    sig.confrontantes = sig.confrontantes || [];
    const igual = (x) => x.descritivo === dados.descritivo && (x.matricula || "") === dados.matricula && (x.cns || "") === dados.cns;
    let c = confDe(selId);
    if (c && !todos && !(igual(c) && (c.cpf || "") === dados.cpf)) c = null;
    if (c) return Object.assign(c, dados);
    c = sig.confrontantes.find((x) => x.id !== selId && igual(x) && (!dados.cpf || !x.cpf || x.cpf === dados.cpf));
    if (c) { if (dados.cpf) c.cpf = dados.cpf; return c; }
    c = { id: novoId("c"), ...dados }; sig.confrontantes.push(c);
    return c;
  }
  // a janela do confrontante e do tipo de limite para os lados ids (vértices de partida) da parcela p.
  // opcoes: conjuntos de lados à escolha; todos: aberta para editar o próprio confrontante (lista do painel)
  function dialogoConfrontante(p, ids, { opcoes = [ids], todos = false } = {}) {
    return new Promise((fim) => {
      const atual = ladoDe(p, ids[0]), confs = sig.confrontantes || [];
      const nome = (id) => V(id)?.codigo || IDIOMA.t("vértice {n}", { n: p.vertices.indexOf(id) + 1 });
      const descrever = (l) => l.length === p.vertices.length ? IDIOMA.t("{parcela}: o perímetro todo ({n} lados).", { parcela: p.nome, n: l.length })
        : IDIOMA.t("{parcela}: {n} lado(s), de {a} até {b}.", { parcela: p.nome, n: l.length, a: nome(l[0]), b: nome(p.vertices[(p.vertices.indexOf(l[l.length - 1]) + 1) % p.vertices.length]) });
      const d = document.createElement("dialog");
      d.innerHTML = `<h2>${IDIOMA.t("Confrontante")}</h2>
        ${opcoes.length > 1 ? `<label class="campo">${IDIOMA.t("Lados a mudar")}<select id="dc-lados">${opcoes.map((l, i) => `<option value="${i}">${esc(descrever(l))}</option>`).join("")}</select></label>`
          : `<p class="suave" style="margin:0 0 6px">${esc(descrever(ids))}</p>`}
        <p class="alerta" id="dc-troca" hidden></p>
        <label class="campo">${IDIOMA.t("Confrontante")}<select id="dc-sel"><option value="">${IDIOMA.t("— novo confrontante —")}</option>${confs.map((c) => `<option value="${c.id}" ${c.id === atual.conf ? "selected" : ""}>${esc(c.descritivo || IDIOMA.t("(sem nome)"))}${c.matricula ? " — Mat. " + esc(c.matricula) : ""}</option>`).join("")}</select></label>
        <label class="campo">${IDIOMA.t("Descritivo (nome do confrontante, estrada, rio…)")}<input type="text" id="dc-desc"></label>
        <div class="linha-campos"><label class="campo">${IDIOMA.t("CNS do cartório")}<input type="text" id="dc-cns" placeholder="04.729-0"></label><label class="campo">${IDIOMA.t("Matrícula")}<input type="text" id="dc-mat"></label></div>
        <label class="campo">${IDIOMA.t("CPF/CNPJ (só para a planta: assinatura dos confrontantes)")}<input type="text" id="dc-cpf"></label>
        <label class="campo">${IDIOMA.t("Tipo de limite")}<select id="dc-lim"><option value="">—</option>${Object.entries(G.LIMITES).map(([k, n]) => `<option value="${k}" ${k === atual.limite ? "selected" : ""}>${k} — ${esc(IDIOMA.t(n))}</option>`).join("")}</select></label>
        <label class="check" id="dc-todos-l" hidden><input type="checkbox" id="dc-todos"> <span id="dc-todos-t"></span></label>
        <p class="tenue">${IDIOMA.t("Rios e estradas costumam não ter CNS nem matrícula.")}</p>
        <div class="botoes" style="justify-content:space-between"><button id="dc-tirar" class="perigo">${IDIOMA.t("Tirar dos lados")}</button><span style="display:flex;gap:6px"><button id="dc-cancelar">${IDIOMA.t("Cancelar")}</button><button id="dc-ok" class="principal">${IDIOMA.t("Aplicar")}</button></span></div>`;
      document.body.appendChild(d);
      const q = (s) => d.querySelector(s);
      const encher = () => { const c = confDe(q("#dc-sel").value); q("#dc-desc").value = c?.descritivo || ""; q("#dc-cns").value = c ? c.cns || "" : sig.imovel.cns || ""; q("#dc-mat").value = c?.matricula || ""; q("#dc-cpf").value = c?.cpf || ""; tocado = false; rever(); };
      const lidos = () => ({ descritivo: q("#dc-desc").value.trim(), cns: q("#dc-cns").value.trim(), matricula: q("#dc-mat").value.trim(), cpf: q("#dc-cpf").value.trim() });
      let tocado = false;                // o utilizador já mexeu na opção "também nos outros lados"
      // o que vai acontecer: confrontantes que estes lados perdem, e os outros lados do escolhido se os dados dele mudarem
      const rever = () => {
        const c = confDe(q("#dc-sel").value), novo = lidos();
        const outros = c ? sig.parcelas.reduce((s, r) => s + r.vertices.filter((id) => ladoDe(r, id).conf === c.id && !(r === p && ids.includes(id))).length, 0) : 0;
        const difere = !!c && ["descritivo", "cns", "matricula", "cpf"].some((k) => (c[k] || "") !== novo[k]);
        q("#dc-todos-l").hidden = !(difere && outros);
        q("#dc-todos-t").textContent = IDIOMA.t("Mudar «{nome}» também nos outros {n} lado(s) onde está", { nome: c?.descritivo || "", n: outros });
        // completar o CNS, a matrícula ou o CPF é do confrontante; outro nome é, em princípio, outro confrontante
        if (!tocado) q("#dc-todos").checked = todos || (!!c && c.descritivo === novo.descritivo);
        const perdem = [...new Set(ids.map((id) => ladoDe(p, id).conf).filter((x) => x && x !== c?.id))].map((x) => confDe(x)?.descritivo).filter(Boolean);
        const t = q("#dc-troca"); t.hidden = !(ids.length > 1 && perdem.length);
        t.textContent = IDIOMA.t("Estes lados deixam de ter: {nomes}.", { nomes: perdem.join(", ") });
      };
      q("#dc-todos").onchange = () => { tocado = true; };
      ["#dc-desc", "#dc-cns", "#dc-mat", "#dc-cpf"].forEach((s) => q(s).addEventListener("input", rever));
      if (q("#dc-lados")) q("#dc-lados").onchange = () => {
        ids = opcoes[+q("#dc-lados").value];
        q("#dc-sel").value = ladoDe(p, ids[0]).conf || ""; q("#dc-lim").value = ladoDe(p, ids[0]).limite || ""; encher();
      };
      q("#dc-sel").onchange = encher; encher();
      const fechar = () => { d.close(); d.remove(); fim(); };
      q("#dc-cancelar").onclick = fechar;
      d.addEventListener("cancel", (e) => { e.preventDefault(); fechar(); });
      q("#dc-tirar").onclick = () => {
        instantaneo(); p.lados = { ...(p.lados || {}) }; for (const id of ids) delete p.lados[id];
        limparConfrontantes(); mudou(); fechar();
      };
      q("#dc-ok").onclick = () => {
        const dados = lidos(), lim = q("#dc-lim").value;
        if (!dados.descritivo) { q("#dc-desc").focus(); aviso(IDIOMA.t("Escreva o descritivo do confrontante.")); return; }
        instantaneo();
        const c = confrontanteCom(q("#dc-sel").value, dados, q("#dc-todos-l").hidden || q("#dc-todos").checked);
        p.lados = { ...(p.lados || {}) };
        for (const id of ids) p.lados[id] = { ...(p.lados[id] || {}), conf: c.id, ...(lim ? { limite: lim } : {}) };
        limparConfrontantes(); mudou(); fechar();
      };
      d.showModal(); q(confs.length ? "#dc-sel" : "#dc-desc").focus();
    });
  }
  // lados das parcelas do imóvel que seguem a divisa da parcela certificada f (as duas pontas e o meio do lado em cima
  // do anel dela, até 5 cm); com os dados do SIGEF puxados, também o tipo de limite do lado do vizinho
  function ladosDaCertificada(f) {
    const TOL = 0.05, segs = [];
    for (const a of f.aneis) for (let j = 0; j + 1 < a.length; j++) segs.push([a[j], a[j + 1]]);
    const distSeg = (x, y, [[x1, y1], [x2, y2]]) => {
      const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l2)) : 0;
      return Math.hypot(x - x1 - t * dx, y - y1 - t * dy);
    };
    const segEm = (x, y) => { let m = null, d = TOL; for (const sg of segs) { const dd = distSeg(x, y, sg); if (dd <= d) { d = dd; m = sg; } } return m; };
    const limiteEm = (sg) => {          // o lado do vizinho começa num dos dois vértices do segmento (conforme o sentido dele)
      for (const [x, y] of sg) {
        const w = (f.vertices || []).find((q) => Math.abs(q.e - x) < 0.02 && Math.abs(q.n - y) < 0.02);
        if (w?.limite && G.LIMITES[w.limite]) return w.limite;
      }
      return "";
    };
    const res = [];
    for (const p of sig.parcelas) {
      const n = p.vertices.length;
      for (let k = 0; k < n; k++) {
        const va = V(p.vertices[k]), vb = V(p.vertices[(k + 1) % n]);
        if (!va || !vb || !segEm(va.e, va.n) || !segEm(vb.e, vb.n)) continue;
        const sg = segEm((va.e + vb.e) / 2, (va.n + vb.n) / 2);
        if (!sg) continue;
        res.push({ p, id: p.vertices[k], limite: limiteEm(sg) });
      }
    }
    return res;
  }
  // a parcela certificada f como confrontante: cria (ou reaproveita, pela matrícula e o CNS) o confrontante e põe-no nos
  // lados que seguem a divisa dela; os lados que já têm outro confrontante só mudam se se pedir
  function dialogoConfrontanteCert(f) {
    return new Promise((fim) => {
      const lados = ladosDaCertificada(f);
      if (!lados.length) { aviso(IDIOMA.t("Nenhum lado das parcelas do imóvel segue a divisa desta parcela certificada (os vértices têm de coincidir, até 5 cm).")); fim(false); return; }
      const partes = (t) => [...new Set(String(t || "").split(/[;,]/).map((x) => x.trim()).filter(Boolean))];
      const cnsC = partes(f.props.registro_cns).join(", "), matC = partes(f.props.registro_matricula).join(", ");
      const descC = (f.props.nome_area || f.memorial?.denominacao || "").trim();
      const confs = sig.confrontantes || [];
      // candidatos: a mesma matrícula (uma delas) e o mesmo CNS; entre vários, o que já está em mais destes lados
      const mats = new Set(partes(f.props.registro_matricula));
      const cands = mats.size ? confs.filter((c) => partes(c.matricula).some((m) => mats.has(m)) && (!c.cns || !cnsC || partes(f.props.registro_cns).includes(c.cns))) : [];
      const usos = (c) => lados.filter((l) => ladoDe(l.p, l.id).conf === c.id).length;
      const pre = cands.sort((x, y) => usos(y) - usos(x))[0] || confs.find((c) => c.descritivo === descC);
      const porParcela = [...new Set(lados.map((l) => l.p))].map((p) => esc(IDIOMA.t("{parcela}: {n} lado(s)", { parcela: p.nome, n: lados.filter((l) => l.p === p).length }))).join("<br>");
      const comLim = lados.filter((l) => l.limite).length;
      const d = document.createElement("dialog");
      d.innerHTML = `<h2>${IDIOMA.t("Usar como confrontante")}</h2>
        <p class="suave" style="margin:0 0 6px"><b>${esc(f.props.nome_area || "")}</b><br>${IDIOMA.t("Lados que seguem a divisa desta parcela:")}<br>${porParcela}</p>
        <label class="campo">${IDIOMA.t("Confrontante")}<select id="dk-sel"><option value="">${IDIOMA.t("— novo confrontante —")}</option>${confs.map((c) => `<option value="${c.id}" ${c === pre ? "selected" : ""}>${esc(c.descritivo || IDIOMA.t("(sem nome)"))}${c.matricula ? " — Mat. " + esc(c.matricula) : ""}${cands.includes(c) ? " " + IDIOMA.t("(mesma matrícula)") : ""}</option>`).join("")}</select></label>
        <label class="campo">${IDIOMA.t("Descritivo (nome do confrontante)")}<input type="text" id="dk-desc"></label>
        <div class="linha-campos"><label class="campo">${IDIOMA.t("CNS do cartório")}<input type="text" id="dk-cns"></label><label class="campo">${IDIOMA.t("Matrícula")}<input type="text" id="dk-mat"></label></div>
        <label class="campo">${IDIOMA.t("CPF/CNPJ (só para a planta)")}<input type="text" id="dk-cpf"></label>
        <label class="check"><input type="checkbox" id="dk-lim" ${comLim ? "checked" : "disabled"}> ${comLim ? IDIOMA.t("Tipo de limite do SIGEF ({n} de {total} lados)", { n: comLim, total: lados.length }) : IDIOMA.t("Tipo de limite do SIGEF (puxe primeiro os dados do SIGEF desta parcela)")}</label>
        <label class="check" id="dk-subst-l"><input type="checkbox" id="dk-subst"> <span id="dk-subst-t"></span></label>
        <p class="tenue">${IDIOMA.t("O INCRA não publica o nome do proprietário: o descritivo proposto é o nome da área. Coloque o nome do confrontante, se for o caso. CNS e matrícula vêm do INCRA.")}</p>
        <div class="botoes" style="justify-content:flex-end"><button id="dk-cancelar">${IDIOMA.t("Cancelar")}</button><button id="dk-ok" class="principal">${IDIOMA.t("Aplicar")}</button></div>`;
      document.body.appendChild(d);
      const q = (sl) => d.querySelector(sl);
      const outros = () => lados.filter((l) => { const c = ladoDe(l.p, l.id).conf; return c && c !== q("#dk-sel").value; }).length;
      const encher = () => {
        const c = confDe(q("#dk-sel").value);
        q("#dk-desc").value = c ? c.descritivo || "" : descC; q("#dk-cns").value = c ? c.cns || "" : cnsC;
        q("#dk-mat").value = c ? c.matricula || "" : matC; q("#dk-cpf").value = c?.cpf || "";
        const n = outros(); q("#dk-subst-l").hidden = !n;
        q("#dk-subst-t").textContent = IDIOMA.t("Substituir também os {n} lado(s) que já têm outro confrontante", { n });
      };
      q("#dk-sel").onchange = encher; encher();
      const fechar = (ok) => { d.close(); d.remove(); fim(ok); };
      q("#dk-cancelar").onclick = () => fechar(false);
      d.addEventListener("cancel", (e) => { e.preventDefault(); fechar(false); });
      q("#dk-ok").onclick = () => {
        const desc = q("#dk-desc").value.trim(), cns = q("#dk-cns").value.trim(), mat = q("#dk-mat").value.trim(), cpf = q("#dk-cpf").value.trim();
        if (!desc) { q("#dk-desc").focus(); aviso(IDIOMA.t("Escreva o descritivo do confrontante.")); return; }
        const subst = q("#dk-subst").checked, comLimite = q("#dk-lim").checked, selId = q("#dk-sel").value;
        instantaneo();
        sig.confrontantes = sig.confrontantes || [];
        let c = confDe(selId);
        if (!c) c = sig.confrontantes.find((x) => x.descritivo === desc && (x.matricula || "") === mat && (x.cns || "") === cns);
        if (!c) { c = { id: novoId("c") }; sig.confrontantes.push(c); }
        Object.assign(c, { descritivo: desc, cns, matricula: mat, cpf });
        let feitos = 0, deixados = 0, lims = 0;
        for (const l of lados) {
          const at = ladoDe(l.p, l.id);
          if (at.conf && at.conf !== c.id && at.conf !== selId && !subst) { deixados++; continue; }
          l.p.lados = { ...(l.p.lados || {}) };
          l.p.lados[l.id] = { ...at, conf: c.id, ...(comLimite && l.limite ? { limite: l.limite } : {}) };
          feitos++; if (comLimite && l.limite) lims++;
        }
        limparConfrontantes(); mudou(); fechar(true);
        aviso(IDIOMA.t("{nome}: {n} lado(s) com este confrontante", { nome: desc, n: feitos })
          + (lims ? IDIOMA.t(", {n} com o tipo de limite do SIGEF", { n: lims }) : "")
          + (deixados ? IDIOMA.t("; {n} ficaram com o confrontante que já tinham", { n: deixados }) : "") + IDIOMA.t(". Ctrl+Z desfaz."), "ok");
      };
      d.showModal(); q("#dk-desc").focus();
    });
  }
  function limparConfrontantes() {         // confrontantes que já não estão em lado nenhum saem da lista
    const usados = new Set(sig.parcelas.flatMap((p) => Object.values(p.lados || {}).map((l) => l.conf)));
    sig.confrontantes = (sig.confrontantes || []).filter((c) => usados.has(c.id));
  }
  function selecionarEm(sx, sy, ctrl) {
    if (editar) { editar = null; dica(""); }
    if (ctrl) {                                     // Ctrl: junta ou tira a parcela debaixo do rato da escolha
      const [x, y] = terreno(sx, sy);
      const p = [...sig.parcelas].reverse().find((q) => { const vs = q.vertices.map(V).filter(Boolean); return !q.atual && vs.length >= 3 && dentro(x, y, vs.map((w) => [w.e, w.n])); });
      if (p) alternarEscolhida(p.id);
      return;
    }
    escolhidas.clear(); paraEscolhidas = false;
    const v = vMaisProximo(sx, sy, Object.values(sig.vertices), (o) => [o.e, o.n]);
    const [x, y] = terreno(sx, sy);
    if (v) sel = { tipo: "vertice", id: v.id };
    else {
      const p = [...sig.parcelas].reverse().find((q) => { const vs = q.vertices.map(V).filter(Boolean); return !q.atual && vs.length >= 3 && dentro(x, y, vs.map((w) => [w.e, w.n])); });
      if (p) sel = { tipo: "parcela", id: p.id };
      else {
        const i = mostrar.cert && cert?.feicoes ? cert.feicoes.findIndex((f) => f.aneis.some((a) => dentro(x, y, a))) : -1;
        sel = i >= 0 ? { tipo: "cert", i } : null;
      }
    }
    tudo();
  }
  cv.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const [x0, y0] = terreno(sx, sy), f = Math.exp(-e.deltaY * 0.0015);
    cam.esc = Math.min(Math.max(cam.esc * f, 1e-4), 200);
    const [x1, y1] = terreno(sx, sy); cam.cx += x0 - x1; cam.cy += y0 - y1; desenhar();
  }, { passive: false });
  document.addEventListener("keydown", (e) => {
    const escrever = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "");
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); gravar(); return; }
    if (escrever) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); desfazer(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); refazerF(); return; }
    if (e.key === "Escape" && editar) { editarParcela(null); return; }
    if (editar && (e.key === "Delete" || e.key === "Backspace") && sel?.v) { e.preventDefault(); tirarVerticeEd(sel.v); return; }
    if (e.key === "Delete" && !editar && ferr === "selecionar") {   // a parcela escolhida (com confirmação), ou o que falta
      const b = document.getElementById("p-apagar");
      if (sel?.v && parcelaSel()) aviso(IDIOMA.t("Para apagar um vértice, edite primeiro a parcela (tecla E)."));
      else if (parcelaSel() && b) b.click();
      else aviso(IDIOMA.t("Selecione uma parcela para apagar com Delete."));
      return;
    }
    if (e.key.toLowerCase() === "e" && !e.ctrlKey && !e.metaKey && parcelaSel() && ferr === "selecionar") { editarParcela(editar ? null : parcelaSel().id); return; }
    if (e.key === "Escape") { ferramenta("selecionar"); return; }
    if (e.key.toLowerCase() === "n" && !e.ctrlKey) { ferramenta("parcela"); return; }
    if (e.key.toLowerCase() === "c" && !e.ctrlKey && !e.metaKey) { ferramenta("confrontante"); return; }
    if (ferr === "parcela" && e.key === "Enter") { fecharNova(); return; }
    if (ferr === "parcela" && e.key === "Backspace" && nova.length) {
      const id = nova.pop(); const v = V(id);
      if (v && !sig.parcelas.some((p) => p.vertices.includes(id)) && !nova.includes(id) && !JSON.parse(antesNova || "{}").vertices?.[id]) delete sig.vertices[id];
      desenhar();
    }
  });

  /* ---------------------------------------------------------------- vértices: mudar e numerar */
  function limparOrfaos() {
    const usados = new Set(sig.parcelas.flatMap((p) => p.vertices));
    for (const id of Object.keys(sig.vertices)) if (!usados.has(id)) delete sig.vertices[id];
  }
  async function atribuirCodigos(lista) {
    const sem = lista.map(V).filter((v) => v && !v.codigo);
    if (!sem.length) { aviso(IDIOMA.t("Todos os vértices já têm código.")); return; }
    if (!cred?.codigo) { aviso(IDIOMA.t("Indique primeiro o código do credenciado (à esquerda)."), "erro"); return; }
    const quantos = { M: 0, P: 0, V: 0 }; sem.forEach((v) => quantos[v.tipo]++);
    const txt = Object.entries(quantos).filter(([, n]) => n).map(([t, n]) => IDIOMA.t("{n} do tipo {tipo} (a partir de {codigo})", { n, tipo: t, codigo: `${cred.codigo}-${t}-${String(cred.proximo[t]).padStart(4, "0")}` })).join(", ");
    if (!confirm(IDIOMA.t("Vão ser usados {n} códigos: {lista}.\n\nOs números dados não voltam a ser usados, mesmo que o vértice seja apagado depois. Confira antes os tipos (M, P, V). Continuar?", { n: sem.length, lista: txt }))) return;
    try {
      const r = await pedir("/api/sigef/codigos/reservar", { projeto: PID, quantos });
      instantaneo();
      const pos = { M: 0, P: 0, V: 0 };
      sem.forEach((v) => { v.codigo = r.codigos[v.tipo][pos[v.tipo]++]; });
      cred = r.credenciado; mudou(); await gravar();
      aviso(IDIOMA.t("{n} códigos atribuídos (e o imóvel foi salvo).", { n: sem.length }), "ok");
    } catch (e) { aviso(e.message, "erro"); }
  }
  function mudarVertice(id, campo, valor) {
    const v = V(id); if (!v) return;
    instantaneo();
    if (campo === "tipo") {
      if (v.codigo && G.tipoDoCodigo(v.codigo) !== valor && !confirm(IDIOMA.t("O vértice {codigo} já tem código do tipo {tipo}. Mudar o tipo deixa o código errado: terá de lhe tirar o código e atribuir outro. Mudar mesmo assim?", { codigo: v.codigo, tipo: G.tipoDoCodigo(v.codigo) }))) { pilha.pop(); painelDir(); return; }
      v.tipo = valor;
    } else if (campo === "metodo") v.metodo = valor;
    else if (campo === "codigo") {
      const c = String(valor || "").trim().toUpperCase();
      if (c && !G.codigoValido(c)) { pilha.pop(); aviso(IDIOMA.t("Código inválido (ex.: ABCD-M-0001)."), "erro"); painelDir(); return; }
      if (c && Object.values(sig.vertices).some((w) => w.id !== id && w.codigo === c)) { pilha.pop(); aviso(IDIOMA.t("O código {codigo} já está noutro vértice.", { codigo: c }), "erro"); painelDir(); return; }
      v.codigo = c || null; if (c) v.tipo = G.tipoDoCodigo(c);
    } else if (campo === "h") v.h = valor === "" ? null : +String(valor).replace(",", ".");
    else if (campo.startsWith("sig.")) { v.sig = v.sig || {}; const k = campo.slice(4); v.sig[k] = valor === "" ? null : +String(valor).replace(",", "."); }
    mudou();
  }

  /* ---------------------------------------------------------------- painel da esquerda */
  function painelEsq() {
    const el = $("#lado-esq"), im = sig.imovel || {};
    if (!PROJ) return;
    // as opções gravam-se em português do Brasil (valores da planilha) e mostram-se traduzidas
    const escolha = (k, rot, ops, padrao) => `<label class="campo">${rot}<select data-im="${k}">${ops.map((o) => `<option value="${esc(o)}" ${(im[k] || padrao || ops[0]) === o ? "selected" : ""}>${esc(IDIOMA.t(o))}</option>`).join("")}</select></label>`;
    const campo = (k, rot, ph = "") => `<label class="campo">${rot}<input type="text" data-im="${k}" value="${esc(im[k] || "")}" placeholder="${esc(ph)}"></label>`;
    el.innerHTML = `
      <section>
        <h2>${IDIOMA.t("Credenciado")}</h2>
        <div class="linha-campos">
          <label class="campo">${IDIOMA.t("Código (3 ou 4 caracteres)")}<input type="text" id="cr-codigo" maxlength="4" value="${esc(cred.codigo)}" placeholder="ABCD" style="text-transform:uppercase"></label>
          <label class="campo">${IDIOMA.t("Nome")}<input type="text" id="cr-nome" value="${esc(cred.nome)}"></label>
        </div>
        <div class="linha-campos tres">
          ${G && ["M", "P", "V"].map((t) => `<label class="campo" title="${esc(IDIOMA.t(G.TIPOS_VERTICE[t]))}">${IDIOMA.t("Próximo {tipo}", { tipo: t })}<input type="number" min="1" step="1" data-prox="${t}" value="${cred.proximo[t]}"></label>`).join("")}
        </div>
        <p class="tenue">${IDIOMA.t("O código e os contadores são deste computador e valem para todos os projetos: os números já dados nunca se repetem. Se já numerou vértices em outro programa, acerte aqui o próximo número.")}</p>
        <div class="botoes"><button id="cr-gravar" class="mini">${IDIOMA.t("Salvar credenciado")}</button></div>
      </section>
      <section>
        <h2>${IDIOMA.t("Imóvel")}</h2>
        ${escolha("natureza_servico", IDIOMA.t("Natureza do serviço"), [nt("Particular"), nt("Contrato com Administração Pública")])}
        <div class="subt">${IDIOMA.t("Detentor")}</div>
        <div class="linha-campos">${escolha("tipo_pessoa", IDIOMA.t("Tipo de pessoa"), [nt("Física"), nt("Jurídica")])}${campo("cpf", im.tipo_pessoa === "Jurídica" ? "CNPJ" : "CPF")}</div>
        ${campo("nome", IDIOMA.t("Nome"))}
        <label class="campo">${IDIOMA.t("Outros proprietários (um por linha, ou separados por ; se ocuparem várias linhas)")}<textarea data-im="outros">${esc(im.outros || "")}</textarea></label>
        <div class="subt">${IDIOMA.t("Área")}</div>
        ${campo("denominacao", IDIOMA.t("Denominação"), IDIOMA.t("Fazenda Boa Vista – Gleba A"))}
        <div class="linha-campos">${escolha("situacao", IDIOMA.t("Situação"), [nt("Imóvel Registrado"), nt("Área Titulada não Registrada"), nt("Área não Titulada")])}${escolha("natureza_area", IDIOMA.t("Natureza da área"), NATUREZAS, "Particular")}</div>
        <div class="linha-campos">${campo("codigo_incra", IDIOMA.t("Código do imóvel (SNCR/INCRA)"))}${campo("cns", IDIOMA.t("CNS do cartório"), "04.729-0")}</div>
        <div class="linha-campos">${campo("matricula", IDIOMA.t("Matrícula"))}${campo("comarca", IDIOMA.t("Comarca"))}</div>
        <div class="subt">${IDIOMA.t("Para a planta")}</div>
        ${campo("descricao_projeto", IDIOMA.t("Descrição do projeto"), IDIOMA.t("Projeto de desmembramento"))}
        <div class="linha-campos">${campo("local", IDIOMA.t("Local"), IDIOMA.t("Bairro São Luís"))}${campo("art", IDIOMA.t("ART / documento de RT"), "MG20231877916")}</div>
        ${campo("municipios", IDIOMA.t("Município(s)"), IDIOMA.t("Jacutinga-MG (vários: separe por ;)"))}
        <details class="dobra"><summary>${IDIOMA.t("Valores padrão dos vértices novos")}</summary>
          <div class="linha-campos">
            <label class="campo">${IDIOMA.t("Tipo")}<select data-im="tipo">${["P", "M", "V"].map((t) => `<option ${((im.tipo || "P") === t) ? "selected" : ""}>${t}</option>`).join("")}</select></label>
            <label class="campo">${IDIOMA.t("Método")}<select data-im="metodo">${opcoesMetodo(im.metodo, null)}</select></label>
          </div>
          <div class="linha-campos tres">
            ${["lat", "lon", "h"].map((k) => `<label class="campo">${k === "lat" ? IDIOMA.t("σ latitude (m)") : k === "lon" ? IDIOMA.t("σ longitude (m)") : IDIOMA.t("σ altitude (m)")}<input type="text" data-sigpad="${k}" value="${im.sigmas?.[k] ?? ""}"></label>`).join("")}
          </div>
        </details>
        <div class="botoes" style="align-items:center"><button class="mini" id="b-sigmas" title="${IDIOMA.t("Sigmas de cada ponto a partir do relatório do processamento (CSV/TXT): pelo nome do ponto ou, se não bater, pela posição")}">${IDIOMA.t("Importar sigmas…")}</button><button class="mini" id="b-imp-pontos" title="${IDIOMA.t("Pontos de um CSV/TXT (nome, E, N, H e, se houver, as precisões σ): os que não existem entram no projeto e as precisões vão para a tabela do SIGEF")}">${IDIOMA.t("Importar pontos…")}</button><button class="mini" id="b-transladar" title="${IDIOMA.t("Deslocar os pontos, os vértices e o desenho em ΔX, ΔY, ΔZ (ou pela base corrigida)")}">${IDIOMA.t("Transladar…")}</button>
          <span class="tenue">${Object.keys(sig.sigmas_pontos || {}).length ? IDIOMA.t("{n} ponto(s) com sigmas importados", { n: Object.keys(sig.sigmas_pontos).length }) : ""}</span></div>
        <label class="campo">${IDIOMA.t("Sistema de coordenadas dos pontos")}
          <select id="sig-epsg">${window.SISTEMAS_COORD.opcoes(PROJ.epsg_indicado ? PROJ.epsg : null, true)}</select></label>
        ${PROJ.epsg_indicado ? "" : `<p class="tenue" style="color:var(--destaque, #e0a040)">${IDIOMA.t("Sistema não indicado: o programa está usando PT-TM06 (Portugal) e os pontos podem cair no lugar errado. Escolha o sistema em que os pontos foram levantados (ex.: SIRGAS 2000 / UTM 23S).")}</p>`}
        <p class="tenue">${IDIOMA.t("As coordenadas dos pontos não são convertidas: o sistema só diz onde elas estão. Os vértices saem em geodésicas SIRGAS 2000; a área, o perímetro, os azimutes e as distâncias calculam-se no SGL.")}</p>
      </section>
      <section>
        <h2>${IDIOMA.t("Parcelas")}<span class="folga"></span><button class="mini" id="b-nova">${IDIOMA.t("＋ Nova")}</button></h2>
        <div id="lista-parcelas">${sig.parcelas.length ? sig.parcelas.map((p, i) => {
          const c = calculo(p), mal = p.vertices.map(V).filter(Boolean).filter((v) => problemas(v).length).length;
          const parte = !p.atual && maeDe(p.id);
          return `<div class="item ${escolhida(p.id) ? "sel" : ""}" data-parcela="${p.id}" ${parte ? 'style="padding-left:18px"' : ""} title="${p.atual ? IDIOMA.t("Situação atual (antes do desmembramento): não entra nas saídas de todas as parcelas; escolha-a para a planta atual × pretendida.") + " " : ""}${IDIOMA.t("Ctrl + clique junta ou tira a parcela da escolha (para as saídas)")}"><span class="cor" style="background:${CORES[i % CORES.length]}${p.atual ? ";opacity:.45" : ""}"></span><span class="nome">${parte ? "↳ " : ""}${esc(p.nome)}${p.atual ? ` <span class="tenue">${IDIOMA.t("(situação atual)")}</span>` : ""}</span>${mal ? `<span class="mal" title="${IDIOMA.t("{n} vértice(s) com pendências", { n: mal })}" style="color:#ffb347">⚠ ${mal}</span>` : ""}<span class="fim">${c ? num(c.area / 10000, 4) + " ha" : p.vertices.length + " v."}</span></div>`;
        }).join("") : `<div class="vazio">${IDIOMA.t("Nenhuma parcela. Use “＋ Nova” e clique nos vértices no mapa.")}</div>`}</div>
      </section>
      <section>
        <h2>${IDIOMA.t("Saídas")}</h2>
        ${sig.parcelas.length > 1 ? (() => {
          const ids = idsEscolhidos(), nomes = sig.parcelas.filter((p) => ids.includes(p.id)).map((p) => p.nome);
          return `<label class="campo" title="${IDIOMA.t("Para escolher várias: Ctrl + clique nas parcelas, no mapa ou na lista")}">${IDIOMA.t("Gerar para")}<select id="x-para">
            <option value="todas">${sig.parcelas.some((p) => p.atual) ? IDIOMA.t("Todas as parcelas ({n}, sem a situação atual)", { n: sig.parcelas.filter((p) => !p.atual).length }) : IDIOMA.t("Todas as parcelas ({n})", { n: sig.parcelas.length })}</option>
            <option value="escolhidas" ${paraEscolhidas && ids.length ? "selected" : ""} ${ids.length ? "" : "disabled"}>${ids.length ? `${ids.length === 1 ? IDIOMA.t("A escolhida") : IDIOMA.t("As {n} escolhidas", { n: ids.length })}: ${esc(nomes.join(", "))}` : IDIOMA.t("As escolhidas (Ctrl + clique nas parcelas)")}</option></select></label>
            <label class="check" title="${IDIOMA.t("Só a planta e Planta em layout: as parcelas desenhadas juntas na mesma folha, com o quadro de coordenadas de cada uma e um quadro de áreas (em vez de uma planta por parcela)")}"><input type="checkbox" id="x-juntar" ${juntarFolha ? "checked" : ""}> ${IDIOMA.t("Plantas: todas numa só folha")}</label>`;
        })() : ""}
        <div class="botoes" style="margin-top:0">
          <button class="mini principal" id="x-tudo" title="${IDIOMA.t("Planilha .ods, memorial de cada parcela (HTML, PDF e .docx para retoques no Word) e planta de cada parcela (DXF e PDF)")}">${IDIOMA.t("Gerar tudo")}</button>
          <button class="mini" id="x-ods" title="${IDIOMA.t("Só a planilha .ods (modelo oficial 1.4)")}">${IDIOMA.t("Só a planilha")}</button>
          <button class="mini" id="x-planta" title="${IDIOMA.t("Só a planta de cada parcela: DXF à escala (para acabar no CAD) e PDF")}">${IDIOMA.t("Só a planta")}</button>
          <button class="mini" id="x-sigri" title="${IDIOMA.t("Polígono de cada parcela (todas ou as escolhidas, em «Gerar para») para o Mapa do Registro de Imóveis do ONR (antigo SIG-RI): shapefile (.shp, .shx, .dbf, .prj e também num .zip) em SIRGAS 2000, graus decimais, com a altitude")}">SIG-RI</button><button class="mini" id="x-kml" title="${IDIOMA.t("As parcelas (todas ou as escolhidas, em «Gerar para») com os vértices e os confrontantes, para abrir no Google Earth")}">KML</button><button class="mini" id="x-layout" title="${IDIOMA.t("A planta de cada parcela (todas ou as escolhidas, em «Gerar para») como layout editável: mover blocos, mudar textos e tamanhos, e imprimir em PDF/DXF na página Layout")}">${IDIOMA.t("Planta em layout")}</button>
          <button class="mini" id="x-gabinete" title="${IDIOMA.t("Leva o desenho do imóvel (parcelas, vértices, códigos, confrontantes, servidões) para o CAD do Gabinete, em camadas SIGEF_, para editar lá")}">${IDIOMA.t("Enviar para o Gabinete")}</button>
          <button class="mini fantasma" id="x-pasta" title="${IDIOMA.t("Abrir a pasta SIGEF das saídas do projeto")}">${IDIOMA.t("Abrir pasta")}</button>
        </div>
        <div class="linha-campos">
          <label class="campo">${IDIOMA.t("Folha da planta")}<select data-pl="folha">${["auto", "A3", "A2", "A1", "A0"].map((f) => `<option value="${f}" ${(im.planta?.folha || "auto") === f ? "selected" : ""}>${f === "auto" ? IDIOMA.t("Automática") : f}</option>`).join("")}</select></label>
          <label class="campo">${IDIOMA.t("Escala 1:")}<input type="text" data-pl="escala" value="${esc(im.planta?.escala || "")}" placeholder="${IDIOMA.t("automática")}"></label>
        </div>
        <div class="linha-campos">
          <label class="campo" title="${IDIOMA.t("Altura dos códigos dos vértices na folha (mm). Os códigos procuram um lugar livre à volta do vértice; se ficarem longe, levam uma linha de chamada")}">${IDIOMA.t("Texto dos vértices (mm)")}<input type="text" data-pl="altura_cod" value="${esc(im.planta?.altura_cod || "")}" placeholder="${IDIOMA.num(1.5, 1)}"></label>
          <label class="campo" title="${IDIOMA.t("O quadro de coordenadas leva sempre o código completo")}">${IDIOMA.t("Rótulo dos vértices")}<select data-pl="rotulo"><option value="completo">${IDIOMA.t("Completo (ABCD-P-0001)")}</option><option value="curto" ${im.planta?.rotulo === "curto" ? "selected" : ""}>${IDIOMA.t("Curto (P-0001)")}</option></select></label>
        </div>
        <div class="linha-campos">
          <label class="campo" title="${IDIOMA.t("No carimbo da planta (por omissão, o responsável técnico)")}">${IDIOMA.t("Desenhista/projetista")}<input type="text" data-pl="desenhista" value="${esc(im.planta?.desenhista || "")}" placeholder="${IDIOMA.t("(o responsável técnico)")}"></label>
          <label class="campo" title="${IDIOMA.t("Em baixo, na zona do desenho. Vazio = a nota de sempre; um traço (-) = sem nota")}">${IDIOMA.t("Nota técnica da planta")}<input type="text" data-pl="nota" value="${esc(im.planta?.nota ?? "")}" placeholder="${IDIOMA.t("A medição respeitou plenamente as divisas…")}"></label>
        </div>
        <div id="x-resultado"></div>
        <p class="tenue">${IDIOMA.t("Vão para a pasta de saídas do projeto, em SIGEF. O cabeçalho e a assinatura do memorial vêm das configurações ({ligacao}).", { ligacao: `<a href="#" id="x-perfil">${IDIOMA.t("⚙ responsável técnico e empresa")}</a>` })}</p>
      </section>
      <section>
        <h2>${IDIOMA.t("Confrontantes")}</h2>
        ${(sig.confrontantes || []).length ? (sig.confrontantes || []).map((c) => {
          const n = sig.parcelas.reduce((s, p) => s + Object.values(p.lados || {}).filter((l) => l.conf === c.id).length, 0);
          return `<div class="item" data-conf="${c.id}" title="${esc(textoConf(c))}"><span class="cor" style="background:${corConf(c.id)}"></span><span class="nome">${esc(c.descritivo)}</span><span class="fim">${c.matricula ? "Mat. " + esc(c.matricula) + " · " : ""}${IDIOMA.t("{n} lado(s)", { n })}</span></div>`;
        }).join("") : `<div class="vazio">${IDIOMA.t("Nenhum. Selecione uma parcela e use a ferramenta Confrontante (C).")}</div>`}
      </section>
      <section>
        <h2>${IDIOMA.t("Parcelas certificadas")}</h2>
        ${cert?.feicoes?.length ? `<p class="suave" style="margin:0">${IDIOMA.t("{n} parcelas", { n: cert.feicoes.length.toLocaleString(LOCALE) })}${cert.recortado ? " " + IDIOMA.t("num raio de 5 km do levantamento") : ""}${cert.cortadas ? " " + IDIOMA.t("(limitado a 20 000)") : ""}.<br><span class="tenue">${esc(cert.fonte || "")} · ${esc((cert.importado_em || "").replace("T", " ").slice(0, 16))}</span></p>` : `<p class="suave" style="margin:0">${IDIOMA.t("Nenhuma importada.")}</p>`}
        <div class="botoes"><button class="mini" id="b-cert-incra" title="${IDIOMA.t("Parcelas do SIGEF num raio de 5 km do levantamento, direto do GeoPortal do INCRA")}">${IDIOMA.t("Baixar do INCRA")}</button><button class="mini fantasma" id="b-cert">${IDIOMA.t("Importar arquivo…")}</button>${cert?.feicoes?.length ? `<button class="mini fantasma" id="b-cert-limpar">${IDIOMA.t("Tirar")}</button>` : ""}</div>
        <details class="dobra"><summary>${IDIOMA.t("Onde baixar")}</summary>
          <p class="tenue">${IDIOMA.t("• <b>Baixar do INCRA</b> usa o GeoPortal do INCRA (geoportal.incra.gov.br, camada SIGEF) e traz só o que fica a 5 km do levantamento. Precisa de internet; o SNCI (certificações antigas) não está lá.")}<br>
          ${IDIOMA.t("• <b>Importar arquivo</b>: shapefile do estado no GeoPortal (WFS ou QGIS) ou do <b>SIGEF</b> (sigef.incra.gov.br → Consultar parcelas → abrir a parcela → exportar o shapefile). O Acervo Fundiário antigo saiu do ar.")}<br>
          ${IDIOMA.t("Aceita .shp, .zip, KML/KMZ, GeoJSON e GeoPackage. Clique numa parcela no mapa para ver os dados.")}</p>
        </details>
      </section>`;
    el.querySelector("#b-sigmas")?.addEventListener("click", () => window.SIGEF_SIGMAS?.abrir());
    el.querySelector("#b-imp-pontos")?.addEventListener("click", () => window.SIGEF_SIGMAS?.abrir({ pontos: true }));
    el.querySelector("#b-transladar")?.addEventListener("click", () => window.TRANSLADAR?.abrir({
      projeto: PID, br: true, antes: async () => { if (sujo) await gravar(); return !sujo; } }));
    const selEpsg = el.querySelector("#sig-epsg");
    if (selEpsg) selEpsg.onchange = () => mudarSistemaProjeto(selEpsg);
    el.querySelectorAll("[data-im]").forEach((i) => i.onchange = () => { instantaneo(); sig.imovel = { ...sig.imovel, [i.dataset.im]: i.value.trim() }; mudou(); });
    el.querySelectorAll("[data-sigpad]").forEach((i) => i.onchange = () => {
      instantaneo(); const s = { ...(sig.imovel.sigmas || {}) }; const v = i.value.trim().replace(",", ".");
      s[i.dataset.sigpad] = v === "" ? null : +v; sig.imovel = { ...sig.imovel, sigmas: s }; mudou();
    });
    $("#cr-gravar").onclick = async () => {
      const proximo = {}; el.querySelectorAll("[data-prox]").forEach((i) => proximo[i.dataset.prox] = +i.value);
      try { const r = await pedir("/api/sigef/credenciado", { codigo: $("#cr-codigo").value, nome: $("#cr-nome").value, proximo }); cred = r.credenciado; aviso(IDIOMA.t("Credenciado salvo."), "ok"); painelEsq(); window.PERFIL?.atualizar(); }
      catch (e) { aviso(e.message, "erro"); }
    };
    $("#b-nova").onclick = () => ferramenta("parcela");
    const selPara = $("#x-para");
    if (selPara) selPara.onchange = () => { paraEscolhidas = selPara.value === "escolhidas"; };
    const chJuntar = $("#x-juntar");
    if (chJuntar) chJuntar.onchange = () => { juntarFolha = chJuntar.checked; };
    $("#x-tudo").onclick = () => exportar({ ods: true, memorial: true, pdf: true, planta: true });
    $("#x-ods").onclick = () => exportar({ ods: true, memorial: false });
    $("#x-planta").onclick = () => exportar({ ods: false, memorial: false, planta: true });
    $("#x-layout").onclick = async () => {
      if (sujo) await gravar();
      const ids = idsSaida(), p = ids?.length === 1 ? sig.parcelas.find((q) => q.id === ids[0]) : null;
      // já há layouts da planta destas parcelas? atualizar (mantendo as edições) ou criar novos
      let atualizar = false;
      const todasIds = sig.parcelas.filter((q) => q.vertices.length >= 3).map((q) => q.id);
      const junta = juntarFolha && (ids || todasIds).length > 1, chave = (a) => [...a].sort().join("+");
      try {
        const ls = (await pedir(`/api/layout/lista?projeto=${encodeURIComponent(PID)}`)).layouts || [];
        const ja = ls.filter((l) => l.origem?.tipo === "sigef_planta" && (junta ? l.origem.parcelas && chave(l.origem.parcelas) === chave(ids || todasIds)
          : !l.origem.parcelas && (!ids || ids.includes(l.origem.parcela))));
        if (ja.length) {
          const resp = await escolhaLayoutPlanta(ja.length, !!p && !junta);
          if (!resp) return;
          atualizar = resp === "atualizar";
        }
      } catch (e) { /* sem lista: cria novos */ }
      const quais = p && !junta ? IDIOMA.t("a planta de {nome}", { nome: p.nome }) : junta ? IDIOMA.t("a planta de {n} parcelas numa folha", { n: (ids || todasIds).length })
        : ids ? IDIOMA.t("as plantas de {n} parcelas", { n: ids.length }) : IDIOMA.t("as plantas");
      aviso(atualizar ? IDIOMA.t("A atualizar {quais} em layout…", { quais }) : IDIOMA.t("A montar {quais} em layout…", { quais }));
      try {
        const r = await pedir("/api/sigef/planta-layout", { projeto: PID, parcelas: ids, juntar: juntarFolha, atualizar_existentes: atualizar });
        if (r.avisos?.length) aviso(IDIOMA.t("Atenção: {avisos}", { avisos: r.avisos.join(" ") }));
        for (const [nome, m] of Object.entries(r.atualizados || {}))
          aviso(IDIOMA.t("{nome}: layout atualizado", { nome }) + (m.mantidos ? " · " + IDIOMA.t("{n} elemento(s) editado(s) mantido(s)", { n: m.mantidos }) : "")
            + (m.apagados ? " · " + IDIOMA.t("{n} continuam apagados", { n: m.apagados }) : "")
            + (m.acrescentados ? " · " + IDIOMA.t("{n} acrescentado(s) no layout mantido(s)", { n: m.acrescentados }) : "") + ".", "ok");
        if (r.layouts?.length) location.href = `/app/layout.html?projeto=${encodeURIComponent(PID)}&layout=${encodeURIComponent(r.layouts[0])}${r.layouts.length > 1 ? `&criados=${r.layouts.length}` : ""}`;
      } catch (e) { aviso(e.message, "erro"); }
    };
    function escolhaLayoutPlanta(n, uma) {
      return new Promise((fim) => {
        const d = document.createElement("dialog");
        const frase = n === 1 ? (uma ? IDIOMA.t("Já existe um layout da planta desta parcela.") : IDIOMA.t("Já existe um layout da planta destas parcelas."))
          : (uma ? IDIOMA.t("Já existem {n} layouts de plantas desta parcela.", { n }) : IDIOMA.t("Já existem {n} layouts de plantas destas parcelas.", { n }));
        d.innerHTML = `<h2 style="margin-top:0">${IDIOMA.t("Planta em layout")}</h2>
          <p>${frase}</p>
          <p class="nota">${IDIOMA.t("Atualizar refaz a planta com os dados de agora e mantém o que foi editado na página Layout (blocos movidos ou escalados, textos mudados, elementos apagados ou acrescentados).")}</p>
          <div class="grupo-botoes"><button class="principal" data-r="atualizar">${IDIOMA.t("Atualizar o existente")}</button><button data-r="novo">${IDIOMA.t("Criar um novo")}</button><button data-r="">${IDIOMA.t("Cancelar")}</button></div>`;
        document.body.appendChild(d);
        const sair = (v) => { d.close(); d.remove(); fim(v); };
        d.querySelectorAll("[data-r]").forEach((b) => b.onclick = () => sair(b.dataset.r));
        d.addEventListener("cancel", (e) => { e.preventDefault(); sair(""); });
        d.showModal();
      });
    }
    $("#x-sigri").onclick = async () => {
      if (sujo) await gravar();
      try {
        const r = await pedir("/api/sigef/sigri", { projeto: PID, parcelas: idsSaida() });
        const n = r.arquivos.filter((a) => a.endsWith(".shp")).length;
        if (r.avisos?.length) aviso(r.avisos.join(" "), "erro");
        aviso(IDIOMA.t("Mapa do Registro de Imóveis: {n} shapefile(s) em SIRGAS 2000 (graus decimais), cada um também num .zip, em {pasta}. No Mapa: Gerenciador de Imóveis → + Imóvel → Upload de arquivo (o .zip ou os 4 arquivos); informe o cartório e o número do protocolo.", { n, pasta: r.pasta }), "ok");
        pedir("/api/sigef/abrir", { projeto: PID, pasta: "SIG-RI" }).catch(() => {});
      } catch (e) { aviso(e.message, "erro"); }
    };
    $("#x-kml").onclick = async () => {
      if (sujo) await gravar();
      try {
        const r = await pedir("/api/sigef/kml", { projeto: PID, parcelas: idsSaida() });
        aviso(IDIOMA.t("KML guardado, com {n} parcela(s): {arquivo}", { n: r.contagem.parcelas, arquivo: r.arquivo }), "ok");
        pedir("/api/sigef/abrir", { projeto: PID }).catch(() => {});
      } catch (e) { aviso(e.message, "erro"); }
    };
    $("#x-gabinete").onclick = async () => { if (sujo) await gravar(); if (!sujo) location.href = `/app/topo.html?projeto=${encodeURIComponent(PID)}&sigef=1`; };
    el.querySelectorAll("[data-pl]").forEach((i) => i.onchange = () => {
      const v = i.dataset.pl === "escala" ? (parseInt(i.value.split(":").pop().replace(/\D/g, ""), 10) || "")    // escala: "1:1000" ou "1000"
        : i.dataset.pl === "altura_cod" ? (parseFloat(i.value.replace(",", ".")) || "") : i.value;
      instantaneo(); sig.imovel = { ...sig.imovel, planta: { ...(sig.imovel.planta || {}), [i.dataset.pl]: v } }; mudou();
    });
    $("#x-pasta").onclick = () => pedir("/api/sigef/abrir", { projeto: PID }).catch((e) => aviso(e.message, "erro"));
    $("#x-perfil").onclick = (e) => { e.preventDefault(); window.PERFIL?.abrir(); };
    el.querySelectorAll("[data-conf]").forEach((d) => d.onclick = () => {      // editar: abre a janela nos lados dele
      const c = confDe(d.dataset.conf);
      const p = sig.parcelas.find((q) => Object.values(q.lados || {}).some((l) => l.conf === c.id)); if (!p) return;
      const ids = p.vertices.filter((id) => ladoDe(p, id).conf === c.id);
      sel = { tipo: "parcela", id: p.id }; tudo(); dialogoConfrontante(p, ids, { todos: true });
    });
    el.querySelectorAll("[data-parcela]").forEach((d) => d.onclick = (ev) => {
      if (ev.ctrlKey || ev.metaKey) { alternarEscolhida(d.dataset.parcela); return; }
      escolhidas.clear(); paraEscolhidas = false; sel = { tipo: "parcela", id: d.dataset.parcela }; const p = parcelaSel();
      tudo(); enquadrar(p.vertices.map(V).filter(Boolean).map((v) => [v.e, v.n]));      // depois do painel abrir: o mapa encolhe
    });
    $("#b-cert").onclick = async () => {
      aviso(IDIOMA.t("Escolha o arquivo na janela que se abriu (pode estar atrás desta)."));
      try {
        const r = await pedir("/api/sigef/certificadas/importar", { projeto: PID });
        if (r.cancelado) return;
        await carregarCert();
        aviso(r.recortado ? IDIOMA.t("{n} parcelas certificadas importadas (perto do levantamento).", { n: r.n.toLocaleString(LOCALE) })
          : IDIOMA.t("{n} parcelas certificadas importadas.", { n: r.n.toLocaleString(LOCALE) }), "ok");
        if (!pontos.length && !Object.keys(sig.vertices).length) verTudo();
      } catch (e) { aviso(e.message, "erro"); }
    };
    $("#b-cert-incra").onclick = async (ev) => {
      const b = ev.currentTarget; b.disabled = true; const texto = b.textContent; b.textContent = IDIOMA.t("Baixando…");
      aviso(IDIOMA.t("Baixando as parcelas certificadas do GeoPortal do INCRA…"));
      try {
        const r = await pedir("/api/sigef/certificadas/baixar-incra", { projeto: PID });
        await carregarCert();
        aviso(r.n ? (r.cortadas ? IDIOMA.t("{n} parcelas certificadas baixadas do INCRA (raio de 5 km do levantamento), limitado a 20 000.", { n: r.n.toLocaleString(LOCALE) })
          : IDIOMA.t("{n} parcelas certificadas baixadas do INCRA (raio de 5 km do levantamento).", { n: r.n.toLocaleString(LOCALE) }))
          : IDIOMA.t("O INCRA não tem parcelas certificadas (SIGEF) num raio de 5 km do levantamento."), "ok");
        if (!pontos.length && !Object.keys(sig.vertices).length) verTudo();
      } catch (e) { aviso(e.message, "erro"); }
      finally { if (b.isConnected) { b.disabled = false; b.textContent = texto; } }
    };
    const bl = $("#b-cert-limpar");
    if (bl) bl.onclick = async () => { if (!confirm(IDIOMA.t("Remover as parcelas certificadas deste projeto?"))) return; await pedir("/api/sigef/certificadas/limpar", { projeto: PID }); cert = null; if (sel?.tipo === "cert") sel = null; tudo(); };
  }
  // saídas: grava primeiro (o servidor usa o sigef.json) e mostra o que saiu e o que falta
  async function exportar(o) {
    if (!sig.parcelas.length) { aviso(IDIOMA.t("Ainda não há parcelas.")); return; }
    const caixa = $("#x-resultado");
    caixa.innerHTML = `<div class="alerta">${IDIOMA.t("A gerar…")}</div>`;
    try {
      if (sujo) await gravar();
      const r = await pedir("/api/sigef/exportar", { projeto: PID, ...o, parcelas: idsSaida(), juntar: juntarFolha });
      const nome = (f) => f.split(/[\\/]/).pop();
      caixa.innerHTML = (r.plantas?.length ? `<div class="suave">${r.plantas.map(esc).join("<br>")}</div>` : "") + (r.avisos.length ? `<div class="alerta">${IDIOMA.t("Atenção: {avisos}", { avisos: r.avisos.map(esc).join("<br>") })}</div>` : "")
        + `<div class="alerta ok">${r.arquivos.map((f) => `<a href="#" data-arq="${esc(f)}">${esc(nome(f))}</a>`).join("<br>")}</div>`;
      caixa.querySelectorAll("[data-arq]").forEach((a) => a.onclick = (e) => { e.preventDefault(); pedir("/api/sigef/abrir", { projeto: PID, arquivo: a.dataset.arq }).catch((x) => aviso(x.message, "erro")); });
    } catch (e) { caixa.innerHTML = ""; aviso(e.message, "erro"); }
  }
  function opcoesMetodo(atual, tipo) {
    const grupos = { PG: "GNSS", PT: IDIOMA.t("Topográficos"), PA: IDIOMA.t("Geometria analítica"), PS: IDIOMA.t("Sensoriamento remoto"), PB: IDIOMA.t("Base cartográfica") };
    let h = `<option value="">—</option>`;
    for (const [g, rot] of Object.entries(grupos)) {
      h += `<optgroup label="${rot}">`;
      for (const [k, [nome, tipos]] of Object.entries(G.METODOS)) if (k.startsWith(g))
        h += `<option value="${k}" ${k === atual ? "selected" : ""} ${tipo && !tipos.includes(tipo) ? 'style="color:#888"' : ""}>${k} — ${esc(IDIOMA.t(nome))}</option>`;
      h += `</optgroup>`;
    }
    return h;
  }

  /* ---------------------------------------------------------------- painel da direita */
  const sigTxt = (x) => (Number.isFinite(x) ? String(x).replace(".", ",") : "");
  function linhaVertice(v, i, lado, emParcela) {
    const g = geoDe(v), pr = problemas(v);
    return `<tr data-v="${v.id}" class="${sel?.v === v.id ? "sel" : ""}">
      ${emParcela ? `<td class="num">${i + 1}</td>` : ""}
      <td>${v.codigo ? `<span class="cod">${esc(v.codigo)}</span>` : `<span class="falta">${IDIOMA.t("sem código")}</span>`}${v.ponto != null ? `<div class="tenue">${esc(IDIOMA.t("ponto {n}", { n: v.ponto }))}</div>` : `<div class="tenue">${IDIOMA.t("virtual")}</div>`}</td>
      <td><select data-c="tipo">${["M", "P", "V"].map((t) => `<option ${v.tipo === t ? "selected" : ""} title="${esc(IDIOMA.t(G.TIPOS_VERTICE[t]))}">${t}</option>`).join("")}</select></td>
      <td><select data-c="metodo" style="max-width:76px">${opcoesMetodo(v.metodo, v.tipo)}</select></td>
      <td><input class="sig" data-c="sig.lat" value="${sigTxt(v.sig?.lat)}" title="${IDIOMA.t("σ latitude (m)")}"><input class="sig" data-c="sig.lon" value="${sigTxt(v.sig?.lon)}" title="${IDIOMA.t("σ longitude (m)")}"><input class="sig" data-c="sig.h" value="${sigTxt(v.sig?.h)}" title="${IDIOMA.t("σ altitude (m)")}"></td>
      <td class="num">${g ? `${G.gms(g[0], 3, true)}<br>${G.gms(g[1], 3, true)}` : "…"}</td>
      <td class="num"><input class="sig" data-c="h" value="${v.h == null ? "" : num(v.h, 3).replace(/\./g, "")}" title="${IDIOMA.t("Altitude (m)")}" style="width:62px"></td>
      ${emParcela ? `<td class="num">${lado ? `${G.gms(lado.az, 0)}<br>${num(lado.dist, 2)} m` : ""}</td>` : ""}
      ${emParcela ? celulaLado(v) : ""}
      <td>${pr.length ? `<span class="mal" title="${esc(pr.join("; "))}">⚠</span>` : `<span style="color:var(--ok)">✓</span>`}
        ${emParcela ? `<button class="mini fantasma" data-acao="primeiro" title="${IDIOMA.t("Começar a parcela neste vértice")}">${IDIOMA.t("1º")}</button><button class="mini fantasma" data-acao="tirar" title="${IDIOMA.t("Tirar o vértice da parcela")}">✕</button>` : ""}</td>
    </tr>`;
  }
  function celulaLado(v) {
    const l = ladoDe(parcelaSel(), v.id);
    return `<td><select data-l="limite" style="max-width:70px"><option value="">—</option>${Object.entries(G.LIMITES).map(([k, n]) => `<option value="${k}" title="${esc(IDIOMA.t(n))}" ${k === l.limite ? "selected" : ""}>${k}</option>`).join("")}</select><br>`
      + `<select data-l="conf" style="max-width:130px"><option value="">${IDIOMA.t("— sem confrontante —")}</option>${(sig.confrontantes || []).map((c) => `<option value="${c.id}" ${c.id === l.conf ? "selected" : ""}>${esc(c.descritivo)}</option>`).join("")}</select></td>`;
  }
  function cabecalho(emParcela) {
    return `<tr>${emParcela ? "<th>#</th>" : ""}<th>${IDIOMA.t("Código")}</th><th>${IDIOMA.t("Tipo")}</th><th>${IDIOMA.t("Método")}</th><th title="${IDIOMA.t("σ latitude, σ longitude, σ altitude (m)")}">${IDIOMA.t("σ lat · lon · h (m)")}</th><th>${IDIOMA.t("Latitude")}<br>${IDIOMA.t("Longitude")}</th><th>${IDIOMA.t("Altitude")}</th>${emParcela ? `<th>${IDIOMA.t("Azimute")}<br>${IDIOMA.t("Distância")}</th><th title="${IDIOMA.t("Do vértice para o seguinte")}">${IDIOMA.t("Limite")}<br>${IDIOMA.t("Confrontante")}</th>` : ""}<th></th></tr>`;
  }
  function ligarTabela(caixa) {
    caixa.querySelectorAll("tr[data-v]").forEach((tr) => {
      const id = tr.dataset.v;
      tr.querySelectorAll("[data-c]").forEach((i) => i.onchange = () => mudarVertice(id, i.dataset.c, i.value));
      tr.querySelectorAll("[data-l]").forEach((i) => i.onchange = () => {
        const p = parcelaSel(); if (!p) return;
        instantaneo(); p.lados = { ...(p.lados || {}) };
        const l = { ...(p.lados[id] || {}) }; if (i.value) l[i.dataset.l] = i.value; else delete l[i.dataset.l];
        if (l.limite || l.conf) p.lados[id] = l; else delete p.lados[id];
        limparConfrontantes(); mudou();
      });
      tr.querySelector("[data-acao=primeiro]")?.addEventListener("click", () => {
        const p = parcelaSel(); const k = p.vertices.indexOf(id); if (k <= 0) return;
        instantaneo(); p.vertices = [...p.vertices.slice(k), ...p.vertices.slice(0, k)]; mudou();
      });
      tr.querySelector("[data-acao=tirar]")?.addEventListener("click", () => {
        const p = parcelaSel(); if (p.vertices.length <= 3) { aviso(IDIOMA.t("A parcela ficaria com menos de 3 vértices.")); return; }
        instantaneo(); p.vertices = p.vertices.filter((x) => x !== id); if (p.lados) { p.lados = { ...p.lados }; delete p.lados[id]; } limparOrfaos(); limparConfrontantes(); mudou();
      });
      tr.addEventListener("mouseenter", () => { sel.v = id; desenhar(); });
    });
  }
  function painelDir() {
    const el = $("#lado-dir");
    if (!sel) { el.hidden = true; requestAnimationFrame(redimensionar); return; }
    const estava = el.hidden; el.hidden = false; if (estava) requestAnimationFrame(redimensionar);
    if (sel.tipo === "cert") {
      const f = cert?.feicoes?.[sel.i]; if (!f) { el.hidden = true; return; }
      const nv = f.aneis.reduce((s, a) => s + a.length - 1, 0), comCod = (f.vertices || []).length;
      const deQue = !comCod ? " · " + IDIOMA.t("sem códigos nem altitudes (o INCRA só publica o polígono)")
        : " · " + (f.vertices.every((w) => w.metodo) ? IDIOMA.t("códigos, altitudes, métodos e sigmas de: {arquivo}", { arquivo: esc(f.memorial?.arquivo || "") })
          : IDIOMA.t("códigos e altitudes de: {arquivo}", { arquivo: esc(f.memorial?.arquivo || "") }));
      el.innerHTML = `<section><h2>${IDIOMA.t("Parcela certificada")}<span class="folga"></span><button class="mini fantasma" id="fechar">✕</button></h2>
        <p class="suave" style="margin:0 0 6px"><b>${esc(f.props.nome_area || f.memorial?.denominacao || "")}</b><br>${IDIOMA.t("{n} vértices", { n: nv })}${deQue}</p>
        <div class="botoes">${f.props.parcela_codigo ? `<button class="mini principal" id="cert-puxar" title="${IDIOMA.t("Os CSV de Vértices e Limites desta parcela no SIGEF: códigos, altitudes, métodos, sigmas, tipos de limite e confrontantes. Se for preciso, abre o SIGEF com a parcela já preenchida e só falta marcar o CAPTCHA")}">${IDIOMA.t("Puxar do SIGEF")}</button>` : ""}
          <button class="mini" id="cert-abrir" title="${IDIOMA.t("Abre o SIGEF numa janela do programa (por exemplo para entrar com o gov.br: a sessão fica guardada entre arranques). Para puxar uma parcela não é preciso: o Puxar do SIGEF abre-a já preenchida")}">${IDIOMA.t("Abrir o SIGEF…")}</button></div>
        <div class="botoes"><button class="mini fantasma" id="cert-csv" title="${IDIOMA.t("Os CSV que baixou à mão no SIGEF (Consultar parcelas → a parcela → Vértices e Limites em CSV); escolha os dois de uma vez")}">${IDIOMA.t("Importar CSV do SIGEF…")}</button>
          <button class="mini fantasma" id="cert-memorial" title="${IDIOMA.t("O memorial descritivo em PDF que o SIGEF gera: dá os códigos e as altitudes dos vértices")}">${IDIOMA.t("Ler memorial (PDF)…")}</button>
          <button class="mini fantasma" id="cert-conf" title="${IDIOMA.t("Esta parcela passa a confrontante do imóvel: nos lados das suas parcelas que seguem a divisa dela (com CNS, matrícula e, se puxou os dados do SIGEF, o tipo de limite)")}">${IDIOMA.t("Usar como confrontante")}</button>
          <button class="mini fantasma" id="cert-pontos" title="${comCod ? IDIOMA.t("Os vértices desta parcela passam a pontos do projeto (número = código do vértice)") : IDIOMA.t("Os vértices desta parcela passam a pontos do projeto (INCRA-1, INCRA-2…, Z=0)")}">${IDIOMA.t("Juntar aos pontos")}</button></div>
        <p class="tenue">${comCod ? IDIOMA.t("Ao desenhar uma parcela, os vértices das certificadas encaixam no clique, com as coordenadas do INCRA e o código.") : IDIOMA.t("Ao desenhar uma parcela, os vértices das certificadas encaixam no clique, com as coordenadas do INCRA.")}</p>
        ${f.props.parcela_codigo ? `<p class="tenue">${IDIOMA.t("Ver no SIGEF (pede uma consulta com CAPTCHA):")} <a href="https://sigef.incra.gov.br/geo/parcela/detalhe/${esc(f.props.parcela_codigo)}/" target="_blank" rel="noopener">${IDIOMA.t("abrir a parcela")}</a></p>` : ""}
        <details class="dobra"><summary>${IDIOMA.t("Dados do INCRA")}</summary>
        <table class="attr">${Object.entries(f.props).filter(([, v]) => v !== null && v !== "").map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table></details>
        <p class="tenue">${IDIOMA.t("Área no plano do projeto: {area} ha (aprox.).", { area: num(Math.abs(f.aneis.reduce((s, a) => s + G.areaAssinada(a), 0)) / 10000, 4) })}</p></section>`;
      $("#fechar").onclick = () => { sel = null; tudo(); };
      const depoisDeLer = async (r, de) => {
        if (r.aviso) aviso(r.aviso, "ok");
        await carregarCert(); sel = { tipo: "cert", i: r.i }; tudo();
        aviso(IDIOMA.t("{de}: {n} vértices com código e altitude", { de, n: r.vertices }) + (r.completos ? IDIOMA.t(", método e sigmas") : "")
          + (r.com_limites ? IDIOMA.t(", tipo de limite e confrontante") : "")
          + (r.desvio_max_m > 0.01 ? " " + IDIOMA.t("(atenção: até {d} m de diferença para o polígono do INCRA)", { d: num(r.desvio_max_m, 3) }) : "") + ".", r.desvio_max_m > 0.01 ? "" : "ok");
      };
      const abrirSigef = async () => {
        try {
          await pedir("/api/sigef/incra/sigef-abrir", {});
          aviso(IDIOMA.t("Na janela do SIGEF, faça uma consulta qualquer (marque o CAPTCHA e Pesquisar). Depois volte e use \"Puxar do SIGEF\"."));
        } catch (e) { aviso(e.message, "erro"); }
      };
      $("#cert-abrir").onclick = abrirSigef;
      $("#cert-puxar")?.addEventListener("click", async (ev) => {
        const b = ev.currentTarget; b.disabled = true; b.textContent = IDIOMA.t("Puxando…");
        try {
          let r = await pedir("/api/sigef/incra/sigef-puxar", { projeto: PID, parcela: f.props.parcela_codigo });
          if (r.pendente) {
            // a sessão do SIGEF não serve: a janela do SIGEF abriu já com a parcela; falta o CAPTCHA
            b.textContent = IDIOMA.t("À espera do CAPTCHA…");
            aviso(IDIOMA.t("Na janela do SIGEF, marque “Sou humano” (CAPTCHA). A pesquisa segue sozinha e os dados vêm para aqui."));
            const id = r.pendente;
            for (;;) {
              await new Promise((ok) => setTimeout(ok, 1500));
              const e = await pedir("/api/sigef/incra/sigef-estado", { id });
              if (e.estado === "pendente") continue;
              if (e.estado === "erro") throw new Error(e.resultado?.erro || IDIOMA.t("Não foi possível puxar os dados do SIGEF."));
              r = e.resultado; break;
            }
          }
          await depoisDeLer(r, IDIOMA.t("Dados do SIGEF"));
          const fc = cert?.feicoes?.[r.i];
          if (fc && ladosDaCertificada(fc).length && !ladosDaCertificada(fc).every((l) => ladoDe(l.p, l.id).conf)) await dialogoConfrontanteCert(fc);
        } catch (e) { aviso(e.message, "erro"); }
        finally { if (b.isConnected) { b.disabled = false; b.textContent = IDIOMA.t("Puxar do SIGEF"); } }
      });
      $("#cert-csv").onclick = async () => {
        aviso(IDIOMA.t("Escolha os CSV (Vértices e Limites) na janela que se abriu (pode estar atrás desta)."));
        try {
          const r = await pedir("/api/sigef/incra/sigef-csv", { projeto: PID, parcela_codigo: f.props.parcela_codigo || null });
          if (!r.cancelado) await depoisDeLer(r, IDIOMA.t("CSV do SIGEF"));
        } catch (e) { aviso(e.message, "erro"); }
      };
      $("#cert-memorial").onclick = async () => {
        aviso(IDIOMA.t("Escolha o PDF do memorial na janela que se abriu (pode estar atrás desta)."));
        try {
          const r = await pedir("/api/sigef/incra/memorial", { projeto: PID, parcela_codigo: f.props.parcela_codigo || null });
          if (r.cancelado) return;
          await depoisDeLer(r, IDIOMA.t("Memorial lido"));
        } catch (e) { aviso(e.message, "erro"); }
      };
      $("#cert-conf").onclick = () => dialogoConfrontanteCert(f);
      $("#cert-pontos").onclick = async () => {
        try {
          const r = await pedir("/api/sigef/incra/pontos", { projeto: PID, i: sel.i });
          await recarregarPontos();
          aviso(r.acrescentados ? IDIOMA.t("{n} pontos acrescentados ao projeto", { n: r.acrescentados })
            + (r.sem_altitude ? " " + IDIOMA.t("({n} sem código nem altitude: Z=0)", { n: r.sem_altitude }) : "")
            + (r.ja_existiam ? IDIOMA.t("; {n} já existiam", { n: r.ja_existiam }) : "") + "."
            : IDIOMA.t("Os vértices desta parcela já estão nos pontos do projeto."), "ok");
        } catch (e) { aviso(e.message, "erro"); }
      };
      return;
    }
    if (sel.tipo === "vertice") {
      const v = V(sel.id); if (!v) { el.hidden = true; return; }
      const em = sig.parcelas.filter((p) => p.vertices.includes(v.id)).map((p) => p.nome);
      el.innerHTML = `<section><h2>${esc(IDIOMA.t("Vértice {codigo}", { codigo: v.codigo || "" }))}<span class="folga"></span><button class="mini fantasma" id="fechar">✕</button></h2>
        <p class="suave" style="margin:0">${esc(IDIOMA.t("Nas parcelas: {lista}.", { lista: em.join(", ") || IDIOMA.t("nenhuma") }))} E ${num(v.e, 3)} · N ${num(v.n, 3)}</p>
        <table class="vert">${cabecalho(false)}${linhaVertice(v, 0, null, false)}</table>
        <label class="campo">${IDIOMA.t("Código (só para vértices já certificados por outro credenciado ou já numerados)")}<input type="text" id="v-codigo" value="${esc(v.codigo || "")}" placeholder="ABCD-M-0001"></label>
        ${problemas(v).map((t) => `<div class="alerta">${esc(t)}</div>`).join("")}
        <div class="botoes">${!v.codigo ? `<button class="mini principal" id="v-codigos">${IDIOMA.t("Atribuir código")}</button>` : ""}</div></section>`;
      ligarTabela(el);
      $("#v-codigo").onchange = (e) => mudarVertice(v.id, "codigo", e.target.value);
      $("#v-codigos")?.addEventListener("click", () => atribuirCodigos([v.id]));
      $("#fechar").onclick = () => { sel = null; tudo(); };
      return;
    }
    const p = parcelaSel(); if (!p) { el.hidden = true; return; }
    const vs = p.vertices.map(V).filter(Boolean), c = calculo(p);
    const mal = vs.filter((v) => problemas(v).length).length, semCod = vs.filter((v) => !v.codigo).length;
    const semConf = vs.filter((v) => !ladoDe(p, v.id).conf).length, semLim = vs.filter((v) => !ladoDe(p, v.id).limite).length;
    el.innerHTML = `<section>
      <h2><input type="text" id="p-nome" value="${esc(p.nome)}" style="flex:1;font-weight:600"><button class="mini fantasma" id="fechar">✕</button></h2>
      <div class="numeros">
        <span>${IDIOMA.t("Área (SGL)")}</span><b>${c ? `${num(c.area / 10000, 4)} ha  ·  ${num(c.area, 2)} m²` : "…"}</b>
        <span>${IDIOMA.t("Perímetro (SGL)")}</span><b>${c ? `${num(c.perimetro, 2)} m` : "…"}</b>
        <span class="tenue">${IDIOMA.t("Área no plano do projeto")}</span><span class="tenue">${c ? IDIOMA.t("{area} ha (EPSG {epsg}, para comparar)", { area: num(c.areaUtm / 10000, 4), epsg: PROJ.epsg }) : "…"}</span>
        <span>${IDIOMA.t("Vértices")}</span><b>${vs.length} (${["M", "P", "V"].map((t) => `${vs.filter((v) => v.tipo === t).length} ${t}`).join(", ")})</b>
      </div>
      ${p.atual ? `<div class="alerta" style="display:block">${esc(IDIOMA.t("Situação atual, guardada ao desmembrar. Partes: {lista}.", { lista: (p.partes || []).map((id) => sig.parcelas.find((o) => o.id === id)?.nome).filter(Boolean).join(", ") || IDIOMA.t("nenhuma") }))}
        ${IDIOMA.t("Não entra nas saídas de todas as parcelas (planilha, memoriais, plantas); só se for escolhida.")}
        <div class="botoes"><button class="mini principal" id="p-atual-partes" title="${IDIOMA.t("Escolhe esta parcela e as partes, com as plantas numa só folha: depois Só a planta ou Planta em layout")}">${IDIOMA.t("Planta atual × pretendida")}</button></div></div>` : ""}
      <div class="linha-campos"><label class="campo">${IDIOMA.t("Número da parcela")}<input type="text" id="p-num" value="${esc(p.numero || String(sig.parcelas.indexOf(p) + 1).padStart(3, "0"))}"></label><label class="campo">${IDIOMA.t("Lado")}<input type="text" value="${IDIOMA.t("Externo")}" readonly></label></div>
      ${(() => {
        const pend = pendenciasParcela(p);
        if (!pend.length) return `<div class="alerta ok">${IDIOMA.t("Todos os vértices têm código, método e sigmas dentro da precisão, e todos os lados têm confrontante e tipo de limite.")}</div>`;
        const resumo = [mal && IDIOMA.t("{n} vértice(s) com pendências", { n: mal }), semConf && IDIOMA.t("{n} lado(s) sem confrontante", { n: semConf }), semLim && IDIOMA.t("{n} lado(s) sem tipo de limite", { n: semLim })].filter(Boolean).join(", ");
        return `<details class="dobra pendencias" open><summary class="alerta" style="cursor:pointer">${IDIOMA.t("{resumo}. Clique numa linha para ver no mapa.", { resumo })}</summary>
          <ul style="list-style:none;margin:4px 0 8px;padding:0;max-height:180px;overflow:auto">${pend.map((pd, k) => `<li><button class="mini fantasma" data-pend="${k}" style="width:100%;display:block;text-align:left;white-space:normal">${pd.b ? "↔" : "⚠"} ${esc(pd.txt)}</button></li>`).join("")}</ul>
          ${semConf || semLim ? `<p class="tenue" style="margin:0 0 6px">${IDIOMA.t("Lados: use a ferramenta Confrontante (C): clique no vértice inicial e no final da divisa.")}</p>` : ""}</details>`;
      })()}
      <div class="botoes">
        <button class="mini principal" id="p-codigos" ${semCod ? "" : "disabled"}>${IDIOMA.t("Atribuir códigos ({n})", { n: semCod })}</button>
        <button class="mini" id="p-conf" title="${IDIOMA.t("Confrontante: vértice inicial e final da divisa (C)")}">${IDIOMA.t("Confrontante…")}</button>
        <button class="mini ${editar === p.id ? "principal" : ""}" id="p-editar" title="${IDIOMA.t("Arrastar, acrescentar e tirar vértices no mapa (E)")}">${editar === p.id ? IDIOMA.t("Concluir edição") : IDIOMA.t("Editar vértices")}</button>
        ${editar === p.id ? `<button class="mini" id="p-tirar-v" ${sel?.v && p.vertices.includes(sel.v) ? "" : "disabled"} title="${IDIOMA.t("Tira da parcela o vértice escolhido no mapa (Delete)")}">${IDIOMA.t("Tirar o vértice")}</button>` : ""}
        <button class="mini" id="p-ver">${IDIOMA.t("Enquadrar")}</button>
        <button class="mini perigo" id="p-apagar">${IDIOMA.t("Apagar parcela")}</button>
      </div>
      <details class="dobra"><summary>${IDIOMA.t("Mudar todos os vértices desta parcela")}</summary>
        <div class="linha-campos">
          <label class="campo">${IDIOMA.t("Tipo")}<select id="t-tipo"><option value="">${IDIOMA.t("(não mudar)")}</option><option>M</option><option>P</option><option>V</option></select></label>
          <label class="campo">${IDIOMA.t("Método")}<select id="t-metodo"><option value="">${IDIOMA.t("(não mudar)")}</option>${opcoesMetodo("", null).replace('<option value="">—</option>', "")}</select></label>
        </div>
        <div class="linha-campos tres">${["lat", "lon", "h"].map((k) => `<label class="campo">σ ${k} (m)<input type="text" id="t-${k}" placeholder="${IDIOMA.t("(não mudar)")}"></label>`).join("")}</div>
        <label class="campo">${IDIOMA.t("Tipo de limite de todos os lados")}<select id="t-lim"><option value="">${IDIOMA.t("(não mudar)")}</option>${Object.entries(G.LIMITES).map(([k, n]) => `<option value="${k}">${k} — ${esc(IDIOMA.t(n))}</option>`).join("")}</select></label>
        <p class="tenue">${IDIOMA.t("Os vértices que já têm código mantêm o tipo.")}</p>
        <div class="botoes"><button class="mini" id="t-aplicar">${IDIOMA.t("Aplicar")}</button></div>
      </details>
      <div class="rolo"><table class="vert">${cabecalho(true)}${vs.map((v, i) => linhaVertice(v, i, c?.lados[i], true)).join("")}</table></div>
      <p class="tenue">${IDIOMA.t("Sentido horário, a começar no vértice 1. Azimutes, distâncias, limite e confrontante: do vértice para o seguinte (no SGL; no memorial os azimutes saem truncados ao minuto). Os sigmas e o método vêm do processamento (relatório GNSS ou da poligonal).")}</p>
    </section>`;
    ligarTabela(el);
    $("#p-nome").onchange = (e) => { instantaneo(); p.nome = e.target.value.trim() || p.nome; mudou(); };
    $("#p-codigos").onclick = () => atribuirCodigos(p.vertices);
    $("#p-conf").onclick = () => ferramenta("confrontante");
    $("#p-num").onchange = (e) => { instantaneo(); p.numero = e.target.value.trim(); mudou(); };
    $("#p-ver").onclick = () => enquadrar(vs.map((v) => [v.e, v.n]));
    $("#p-atual-partes")?.addEventListener("click", () => {
      escolhidas.clear(); [p.id, ...(p.partes || [])].forEach((id) => escolhidas.add(id));
      paraEscolhidas = true; juntarFolha = true; tudo();
      $("#x-para")?.scrollIntoView({ block: "center" });
      aviso(IDIOMA.t("Escolhidas a situação atual e as partes, numa só folha: use Só a planta ou Planta em layout nas Saídas."), "ok");
    });
    $("#p-editar").onclick = () => editarParcela(editar === p.id ? null : p.id);
    { const pend = pendenciasParcela(p); el.querySelectorAll("[data-pend]").forEach((b) => b.onclick = () => irParaPendencia(pend[+b.dataset.pend])); }
    $("#p-tirar-v")?.addEventListener("click", () => sel?.v && tirarVerticeEd(sel.v));
    $("#p-apagar").onclick = () => {
      instantaneo(); sig.parcelas = sig.parcelas.filter((q) => q.id !== p.id); limparOrfaos(); limparConfrontantes(); sel = null; mudou();
      apagado(IDIOMA.t("Parcela “{nome}” apagada. Os códigos já dados aos vértices não voltam a ser usados.", { nome: p.nome }));
    };
    $("#t-aplicar").onclick = () => {
      const tipo = $("#t-tipo").value, metodo = $("#t-metodo").value, lim = $("#t-lim").value;
      const s = {}; for (const k of ["lat", "lon", "h"]) { const x = $("#t-" + k).value.trim().replace(",", "."); if (x !== "") s[k] = +x; }
      if (!tipo && !metodo && !lim && !Object.keys(s).length) return;
      instantaneo();
      if (lim) { p.lados = { ...(p.lados || {}) }; for (const v of vs) p.lados[v.id] = { ...(p.lados[v.id] || {}), limite: lim }; }
      for (const v of vs) { if (tipo && !v.codigo) v.tipo = tipo; if (metodo) v.metodo = metodo; if (Object.keys(s).length) v.sig = { ...(v.sig || {}), ...s }; }
      mudou();
    };
    $("#fechar").onclick = () => { sel = null; tudo(); };
  }

  function tudo() { painelEsq(); painelDir(); desenhar(); }

  /* ---------------------------------------------------------------- arranque */
  async function recarregarPontos() {
    try { const r = await pedir(`/api/sigef/projeto?projeto=${encodeURIComponent(PID)}`); todosPontos = r.pontos; gruposPontos = r.grupos || []; filtrarPontos(); } catch (e) { /* fica como estava */ }
    tudo();
  }
  // só os pontos do grupo escolhido (vazio = todos); o filtro fica lembrado por projeto
  function filtrarPontos() {
    const g = gruposPontos.find((x) => x.id === grupoVisto);
    if (!g) grupoVisto = "";
    const nums = g ? new Set(g.nums.map(String)) : null;
    pontos = nums ? todosPontos.filter((q) => nums.has(String(q.num))) : todosPontos;
    const sel = $("#c-grupo");
    if (sel) {
      sel.innerHTML = `<option value="">${IDIOMA.t("Todos os grupos")}</option>` + gruposPontos.map((x) => `<option value="${esc(x.id)}" ${x.id === grupoVisto ? "selected" : ""}>${esc(x.nome)} (${x.nums.length})</option>`).join("");
      sel.hidden = !gruposPontos.length;
    }
  }
  async function carregarCert() {
    try { cert = await pedir(`/api/sigef/certificadas?projeto=${encodeURIComponent(PID)}`); } catch (e) { cert = null; }
    tudo();
  }
  async function arrancar() {
    if (!PID) { $("main").innerHTML = `<div class="sem-projeto">${IDIOMA.t("Abra primeiro um projeto (no Início). O SIGEF usa os pontos do levantamento do projeto.")}</div>`; return; }
    try {
      const r = await pedir(`/api/sigef/projeto?projeto=${encodeURIComponent(PID)}`);
      PROJ = r.projeto; todosPontos = r.pontos; gruposPontos = r.grupos || []; cred = r.credenciado;
      try { grupoVisto = localStorage.getItem("sigef_grupo_" + PID) || ""; } catch (e) { grupoVisto = ""; }
      filtrarPontos();
      const selG = $("#c-grupo");
      if (selG) selG.onchange = () => { grupoVisto = selG.value; try { localStorage.setItem("sigef_grupo_" + PID, grupoVisto); } catch (e) { /* nada */ } filtrarPontos(); tudo(); };
      sig = { imovel: {}, vertices: {}, parcelas: [], confrontantes: [], ...r.sigef };
      // os valores das listas da planilha que o utilizador não mudou também ficam gravados
      sig.imovel = { natureza_servico: "Particular", tipo_pessoa: "Física", situacao: "Imóvel Registrado", natureza_area: "Particular", ...sig.imovel };
      $("#contexto").textContent = PROJ.nome;
      const base = pontos[0] ? [pontos[0].x, pontos[0].y] : Object.values(sig.vertices)[0] ? [Object.values(sig.vertices)[0].e, Object.values(sig.vertices)[0].n] : [0, 0];
      ox = Math.round(base[0]); oy = Math.round(base[1]);
      if (r.tem_certificadas) cert = await pedir(`/api/sigef/certificadas?projeto=${encodeURIComponent(PID)}`).catch(() => null);
      if (!pontos.length && !Object.keys(sig.vertices).length && cert?.feicoes?.[0]) { ox = Math.round(cert.feicoes[0].aneis[0][0][0]); oy = Math.round(cert.feicoes[0].aneis[0][0][1]); }
      redimensionar(); verTudo(); atualizarGeo(); tudo(); estadoGravar();
      if (!PROJ.epsg_indicado) aviso(IDIOMA.t("O projeto não tem sistema de coordenadas indicado (está usando PT-TM06). Escolha o sistema dos pontos no painel do imóvel."), "erro");
      if (!pontos.length) aviso(IDIOMA.t("O projeto não tem pontos. Importe os pontos do levantamento (página Projeto ou Gabinete → Pontos) ou pesquise um imóvel no INCRA (caixa no canto do mapa)."));
    } catch (e) { aviso(e.message, "erro"); }
  }
  $("#f-selecionar").onclick = () => ferramenta("selecionar");
  $("#f-parcela").onclick = () => ferramenta("parcela");
  $("#f-conf").onclick = () => ferramenta("confrontante");
  $("#ver-tudo").onclick = verTudo;
  $("#btn-gravar").onclick = gravar;
  $("#btn-desfazer").onclick = desfazer;
  $("#btn-refazer").onclick = refazerF;
  for (const k of ["pontos", "nums", "cert"]) {
    const c = $("#c-" + k); c.checked = !!mostrar[k];
    c.onchange = () => { mostrar[k] = c.checked; try { localStorage.setItem("sigef_mostrar", JSON.stringify(mostrar)); } catch (e) { /* nada */ } desenhar(); };
  }
  new ResizeObserver(() => redimensionar()).observe(cv);
  window.SIGEF = { estado: () => sig, ferramenta, gravar, ecra };      // (para ensaios)
  // para o sigef_incra.js (pesquisa no INCRA e fundo de satélite)
  window.SIGEF_PAGINA = {
    pid: PID, ecra, terreno, desenhar, enquadrar, carregarCert, recarregarPontos, aviso, pedir,
    estado: () => sig, pontos: () => pontos, todosPontos: () => todosPontos, instantaneo, mudou, apagado,          // sigef_sigmas.js
    receberParcelas,                                                       // sigef_receber.js (parcelas do Gabinete)
    calculo, verticeNoSitio, novoId, ferramenta, tudo, parcelaSel,         // sigef_divisao.js (desmembrar / unir)
    selecionar(id) { escolhidas.clear(); paraEscolhidas = false; sel = id ? { tipo: "parcela", id } : null; tudo(); },
    escolhidas: idsEscolhidos,                                             // sigef_documentos.js
    pendenciasParcela, atribuirCodigos, limparOrfaos, limparConfrontantes,    // sigef_ia.js (ligação às IAs)
    gravarSeSujo: async () => { if (sujo) await gravar(); },                  // sigef_notas.js (o ofício lê o sigef.json)
    escala: () => cam.esc, largura: W, altura: H,
    // projeto sem pontos: a origem do mapa passa para o primeiro sítio que se encontra (as contas ficam pequenas)
    origem(x, y) { if (!pontos.length && !Object.keys(sig.vertices).length) { ox = Math.round(x); oy = Math.round(y); } },
    selecionarCert(cod) { const i = cert?.feicoes?.findIndex((f) => f.props?.parcela_codigo === cod) ?? -1; if (i >= 0) { sel = { tipo: "cert", i }; tudo(); } },
  };
  arrancar();
})();
