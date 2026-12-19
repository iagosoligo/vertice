// topo_cad_edicao.js — Gabinete, Desenho: ferramentas de edição como nos CAD modernos (fase 2).
//
//   - Esticar (S): janela de cruzamento; os vértices lá dentro andam (base → destino); os objetos inteiros mudam-se;
//   - Matriz (AR): em grelha (linhas × colunas), polar (à volta de um centro) ou ao longo de uma linha (caminho);
//   - Chanfro (CHA): duas distâncias, entre dois troços seguidos da mesma linha ou nas pontas de duas linhas;
//   - Alongar (LEN): mais/menos x m, comprimento total ou percentagem, na ponta mais perto do clique;
//   - Alinhar (AL): dois pares de pontos (origem → destino); roda e, se quiser, põe à escala;
//   - Dividir (DIV/ME): em n partes ou a cada x m — vértices na linha, blocos (alinhados ou não) ou partir a linha;
//   - Copiar propriedades (MA): camada (e altura/alinhamento dos textos, preenchimento das fechadas);
//   - Duplicados (OVERKILL): linhas, textos e blocos repetidos e vértices seguidos repetidos;
//   - Seleção rápida (QSELECT): por tipo, camada, comprimento, área, cota, texto ou bloco;
//   - Ctrl+C / Ctrl+V (com o ponto base no canto de baixo à esquerda), Ctrl+Shift+C (escolhe o ponto base) e
//     Ctrl+Shift+V (cola nas coordenadas originais) — também entre projetos (fica neste computador);
//   - grips: arrastar o ponto de inserção de um texto ou bloco selecionado (com snap); "Troço em arco" no botão direito.
// As ferramentas registam-se no topo_cad.js (CAD.registarFerramenta) e usam o núcleo dele (CAD.nucleo).
(function () {
  "use strict";
  const CAD = window.CAD, CG = window.CAD_GEO, cv = document.getElementById("cv");
  if (!CAD?.registarFerramenta || !CAD.nucleo || !CG || !cv) return;
  const N = CAD.nucleo;
  const CHAVE = "cad_edicao_opcoes", COPIA = "vertice:cad-copia";
  const op = { mtipo: "grelha", mlin: 2, mcol: 3, mdx: 10, mdy: 10, mn: 6, mang: 360, mrodar: true, cn: 5, cpasso: "", calinhar: true,
               ch1: 1, ch2: 1, lmodo: "delta", lval: 1, aesc: false, dmodo: "partes", dn: 4, dpasso: 10, dque: "vertices", dbloco: "", dalinhar: true };
  try { Object.assign(op, JSON.parse(localStorage.getItem(CHAVE) || "{}")); } catch (e) { /* opções por omissão */ }
  const guardar = () => { try { localStorage.setItem(CHAVE, JSON.stringify(op)); } catch (e) { /* nada */ } };
  const doc = () => N.doc();
  const fmt = (v, d = 3) => (+v).toLocaleString(IDIOMA.locale, { maximumFractionDigits: d });
  const num = (v) => { const x = parseFloat(String(v).replace(",", ".")); return Number.isFinite(x) ? x : null; };
  const esc = (t) => N.escapar(t);
  const pl = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  // volta ao Selecionar (e deixa no rodapé a mensagem do que se fez, que a ajuda do Selecionar tapava)
  const voltar = (msg) => setTimeout(() => { window.ferramenta("cad:selecionar"); if (msg) mensagem(msg); }, 0);
  let st = {};   // o estado da ferramenta em curso
  const DEF = {};
  const registar = (nome, def) => { DEF[nome] = def; CAD.registarFerramenta(nome, def); };

  /* ---------------------------------------------------------------- utilidades */
  // o objeto do clique: o realçado pela pré-seleção (Tab nos sobrepostos), senão o de sempre
  function objetoNoClique(sx, sy, soLinhas) {
    const o = CAD.preSelecao?.(); if (o) { const x = N.objetoPorId(o.id); if (x && (!soLinhas || x.pts)) return x; }
    return soLinhas ? N.linhaEm(sx, sy)?.l : (N.textoEm(sx, sy) || N.linhaEm(sx, sy)?.l || N.insercaoEm(sx, sy));
  }
  // cópia de um objeto com a transformação f (pontos), a rotação rot (graus) e a escala k
  function transformado(o, f, rot = 0, k = 1) {
    const n = structuredClone(o); n.id = N.novoId();
    if (n.pts) n.pts = n.pts.map((q) => { const r = f(q); return [r[0], r[1], q[2] ?? 0]; });
    else {
      const r = f(n.pos); n.pos = [r[0], r[1], n.pos[2] ?? 0]; n.rot = (+n.rot || 0) + rot;
      if (n.bloco) n.escala = (+n.escala || 1) * k; else if (k !== 1 && n.altura_mm) n.altura_mm = +n.altura_mm * k;
    }
    return n;
  }
  const lista = (o) => (o.pts ? doc().linhas : o.bloco ? doc().insercoes : doc().textos);
  const juntar = (n) => lista(n).push(n);
  const rodarF = (c, g) => { const a = (g * Math.PI) / 180, co = Math.cos(a), s = Math.sin(a); return (q) => [c[0] + (q[0] - c[0]) * co - (q[1] - c[1]) * s, c[1] + (q[0] - c[0]) * s + (q[1] - c[1]) * co]; };
  const moverF = (dx, dy) => (q) => [q[0] + dx, q[1] + dy];
  // o ponto de referência de um objeto (para a matriz polar sem rodar): o centro da caixa
  function centroDe(o) {
    const P = o.pts || (o.bloco ? N.transformar(o).flatMap((l) => l.pts) : [o.pos]); if (!P.length) return o.pos || [0, 0];
    const xs = P.map((q) => q[0]), ys = P.map((q) => q[1]);
    return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  }
  // pré-visualização: traços (mundo) a tracejado amarelo
  function tracejar(objs, cor = "#f2c200") {
    const ctx = N.ctx(); ctx.save(); ctx.strokeStyle = cor; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
    for (const o of objs) for (const q of N.tracosDoObjeto(o, o.pts ? "linha" : o.bloco ? "bloco" : "texto")) { N.tracar(q.pts, q.fechada); ctx.stroke(); }
    ctx.restore();
  }
  function linhaEcra(a, b, cor = "#4cd07d", traco = [4, 4]) {
    const ctx = N.ctx(), [x1, y1] = N.paraEcra(a[0], a[1]), [x2, y2] = N.paraEcra(b[0], b[1]);
    ctx.save(); ctx.strokeStyle = cor; ctx.lineWidth = 1.2; ctx.setLineDash(traco); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.restore();
  }
  const objsSel = () => st.objs.map((id) => N.objetoPorId(id)).filter(Boolean);
  // 1.ª parte de várias ferramentas: os objetos (a seleção que já houver, ou clicar neles e Enter)
  function escolherObjetos(p, ctx, depois) {
    const o = objetoNoClique(ctx.sx, ctx.sy); if (!o) return true;
    const i = st.objs.indexOf(o.id); if (i >= 0) st.objs.splice(i, 1); else st.objs.push(o.id);
    N.escolher(st.objs.slice()); mensagem(st.objs.length === 1 ? IDIOMA.t("1 objeto: clique em mais (outra vez tira) ou Enter para continuar.") : IDIOMA.t("{n} objetos: clique em mais (outra vez tira) ou Enter para continuar.", { n: st.objs.length }));
    return true;
  }
  function comecarComObjetos(nome, depois, seguir) {
    st = { objs: N.selecao(), pronto: false };
    if (st.objs.length) { st.pronto = true; seguir(); }
    else mensagem(IDIOMA.t("{nome}: clique nos objetos e Enter para {depois} (ou selecione antes).", { nome, depois }));
  }

  /* ---------------------------------------------------------------- Esticar */
  registar("esticar", {
    nome: IDIOMA.t("Esticar"), ajuda: IDIOMA.t("Janela de cruzamento (dois cantos): os vértices lá dentro andam do ponto base ao destino; os objetos inteiros lá dentro mudam-se."),
    iniciar() { st = { fase: 0 }; mensagem(IDIOMA.t("Esticar: clique o 1.º canto da janela (o que ficar dentro estica).")); },
    ref: () => (st.fase === 3 ? st.base : st.fase === 1 ? st.c1 : null),
    clique(p) {
      if (st.fase === 0) { st.c1 = [p.x, p.y]; st.fase = 1; mensagem(IDIOMA.t("Agora o canto oposto da janela.")); return true; }
      if (st.fase === 1) {
        const [a, b] = [st.c1, [p.x, p.y]], W = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]], dentro = (q) => N.dentroDe(q[0], q[1], W);
        const alvo = [];
        for (const l of doc().linhas) {
          if (!N.visivel(l)) continue;
          if (l.circulo) { const k = CG.circuloDe(l); if (k && dentro(k.c)) alvo.push({ o: l, todos: true }); continue; }
          const idx = l.pts.map((q, i) => (dentro(q) ? i : -1)).filter((i) => i >= 0);
          if (idx.length) alvo.push({ o: l, idx, todos: idx.length === l.pts.length });
        }
        for (const o of [...doc().textos, ...doc().insercoes]) if (N.camada(o.camada)?.visivel !== false && dentro(o.pos)) alvo.push({ o, todos: true });
        if (!alvo.length) { st = { fase: 0 }; mensagem(IDIOMA.t("Nada dentro da janela. Clique o 1.º canto outra vez."), true); return true; }
        st.alvo = alvo; st.fase = 2; mensagem(alvo.length === 1 ? IDIOMA.t("1 objeto na janela: clique o ponto base (com snap).") : IDIOMA.t("{n} objetos na janela: clique o ponto base (com snap).", { n: alvo.length })); return true;
      }
      if (st.fase === 2) { st.base = [p.x, p.y]; st.fase = 3; mensagem(IDIOMA.t("Agora o ponto de destino (ou @dE,dN / entrada dinâmica).")); return true; }
      const dx = p.x - st.base[0], dy = p.y - st.base[1];
      for (const A of st.alvo) aplicarEsticar(A, dx, dy);
      const n = st.alvo.length; st = { fase: 0 }; N.gravar(); N.desenhar();
      mensagem(n === 1 ? IDIOMA.t("Esticado (1 objeto, {d} m). Clique outra janela ou Esc.", { d: fmt(Math.hypot(dx, dy)) }) : IDIOMA.t("Esticado ({n} objetos, {d} m). Clique outra janela ou Esc.", { n, d: fmt(Math.hypot(dx, dy)) })); return true;
    },
    mover(c) { if (st.fase === 3 && c) st.prev = st.alvo.map((A) => { const o = structuredClone(A.o); aplicarEsticar({ ...A, o }, c.x - st.base[0], c.y - st.base[1]); return o; }); },
    desenhar() {
      const c = N.cursor();
      if (st.fase === 1 && c) { const a = st.c1; const ctx = N.ctx(), P = [[a[0], a[1]], [c.x, a[1]], [c.x, c.y], [a[0], c.y]].map((q) => N.paraEcra(q[0], q[1]));
        ctx.save(); ctx.strokeStyle = "#4cd07d"; ctx.fillStyle = "rgba(76,208,125,.1)"; ctx.setLineDash([6, 4]); ctx.beginPath(); P.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore(); }
      if (st.fase >= 2) { const ctx = N.ctx(); ctx.save(); ctx.strokeStyle = "#f2c200";
        for (const A of st.alvo) for (const q of A.idx ? A.idx.map((i) => A.o.pts[i]) : [A.o.pos || CG.circuloDe(A.o)?.c].filter(Boolean)) { const [x, y] = N.paraEcra(q[0], q[1]); ctx.strokeRect(x - 4, y - 4, 8, 8); }
        ctx.restore(); }
      if (st.fase === 3 && st.prev) { tracejar(st.prev); if (c) linhaEcra(st.base, [c.x, c.y]); }
    },
  });
  function aplicarEsticar(A, dx, dy) {
    const o = A.o;
    if (o.pts) { if (A.todos) o.pts = o.pts.map((q) => [q[0] + dx, q[1] + dy, q[2] ?? 0]); else for (const i of A.idx) o.pts[i] = [o.pts[i][0] + dx, o.pts[i][1] + dy, o.pts[i][2] ?? 0]; }
    else o.pos = [o.pos[0] + dx, o.pos[1] + dy, o.pos[2] ?? 0];
  }

  /* ---------------------------------------------------------------- Matriz */
  function gerarMatriz(c) {
    const objs = objsSel(), out = [];
    if (op.mtipo === "grelha") {
      const nl = Math.max(1, Math.round(+op.mlin || 1)), nc = Math.max(1, Math.round(+op.mcol || 1)), dx = num(op.mdx) ?? 0, dy = num(op.mdy) ?? 0;
      for (let i = 0; i < nl; i++) for (let j = 0; j < nc; j++) if (i || j) for (const o of objs) out.push(transformado(o, moverF(j * dx, i * dy)));
    } else if (op.mtipo === "polar" && c) {
      const n = Math.max(2, Math.round(+op.mn || 2)), A = num(op.mang) ?? 360, passo = Math.abs(Math.abs(A) - 360) < 1e-9 ? A / n : A / (n - 1);
      for (let k = 1; k < n; k++) for (const o of objs) {
        const g = passo * k;
        if (op.mrodar) out.push(transformado(o, rodarF(c, g), g));
        else { const m = centroDe(o), r = rodarF(c, g)(m); out.push(transformado(o, moverF(r[0] - m[0], r[1] - m[1]))); }
      }
    } else if (op.mtipo === "caminho" && c?.pts) {
      const L = N.comp(c.fechada ? [...c.pts, c.pts[0]] : c.pts), passo = num(op.cpasso), n = Math.max(2, Math.round(+op.cn || 2));
      const ds = passo > 0 ? CG.distanciasDivisao(L, { passo }) : Array.from({ length: n - 1 }, (_, k) => (L * (k + 1)) / (n - 1));
      const [p0, ...pk] = CG.pontosAoLongo(c, [0, ...ds]);
      for (const q of pk) for (const o of objs) {
        const mov = transformado(o, moverF(q.p[0] - p0.p[0], q.p[1] - p0.p[1]));
        out.push(op.calinhar ? transformado(mov, rodarF(q.p, q.ang - p0.ang), q.ang - p0.ang) : mov);
      }
    }
    return out;
  }
  function fazerMatriz(c) {
    const novos = gerarMatriz(c); if (!novos.length) { mensagem(IDIOMA.t("A matriz não deu cópias: veja os números no painel."), true); return; }
    for (const n of novos) juntar(n);
    const n = novos.length; N.gravar(); N.escolher([...st.objs, ...novos.map((o) => o.id)]); st = { objs: [], pronto: false };
    voltar(n === 1 ? IDIOMA.t("Matriz feita: 1 cópia (Ctrl+Z desfaz).") : IDIOMA.t("Matriz feita: {n} cópias (Ctrl+Z desfaz).", { n }));
  }
  const pedidoMatriz = () => mensagem(op.mtipo === "grelha" ? IDIOMA.t("Matriz em grelha: veja as linhas e colunas no painel e Enter (ou Aplicar).") :
    op.mtipo === "polar" ? IDIOMA.t("Matriz polar: clique no centro (com snap).") : IDIOMA.t("Matriz ao longo de uma linha: clique na linha do caminho."));
  registar("matriz", {
    nome: IDIOMA.t("Matriz"), ajuda: IDIOMA.t("Cópias em grelha (linhas × colunas), polares (à volta de um centro) ou ao longo de uma linha; opções no painel."),
    iniciar() { comecarComObjetos(IDIOMA.t("Matriz"), "continuar", pedidoMatriz); },
    pedeObjeto: () => (!st.pronto ? "tudo" : op.mtipo === "caminho" ? "linhas" : null),
    clique(p, ctx) {
      if (!st.pronto) return escolherObjetos(p, ctx, "continuar");
      if (op.mtipo === "polar") { fazerMatriz([p.x, p.y]); return true; }
      if (op.mtipo === "caminho") { const l = objetoNoClique(ctx.sx, ctx.sy, true); if (l && !st.objs.includes(l.id)) fazerMatriz(l); else mensagem(IDIOMA.t("Clique numa linha que não esteja na matriz."), true); return true; }
      return true;
    },
    tecla(e) {
      if (e.key !== "Enter" && e.key !== " ") return false;
      if (!st.pronto) { if (!st.objs.length) return false; st.pronto = true; N.painel(); pedidoMatriz(); return true; }
      if (op.mtipo === "grelha") { fazerMatriz(); return true; }
      return false;
    },
    desenhar() {
      if (!st.pronto) return;
      const c = N.cursor();
      if (op.mtipo === "grelha") tracejar(gerarMatriz());
      else if (op.mtipo === "polar" && c) tracejar(gerarMatriz([c.x, c.y]));
      else if (op.mtipo === "caminho") { const o = CAD.preSelecao?.(); const l = o && N.linhaPorId(o.id); if (l && !st.objs.includes(l.id)) tracejar(gerarMatriz(l)); }
    },
    painel: () => `${IDIOMA.t("Matriz")} <select id="ed-mtipo">${[["grelha", IDIOMA.t("em grelha")], ["polar", IDIOMA.t("polar")], ["caminho", IDIOMA.t("ao longo de uma linha")]].map(([v, r]) => `<option value="${v}" ${op.mtipo === v ? "selected" : ""}>${r}</option>`).join("")}</select>
      ${op.mtipo === "grelha" ? `${IDIOMA.t("Linhas")} <input type="number" id="ed-mlin" min="1" step="1" value="${op.mlin}" style="width:50px"> ${IDIOMA.t("× colunas")} <input type="number" id="ed-mcol" min="1" step="1" value="${op.mcol}" style="width:50px">
        <br>${IDIOMA.t("Entre colunas (E)")} <input type="number" id="ed-mdx" step="0.5" value="${op.mdx}" style="width:64px"> ${IDIOMA.t("m · entre linhas (N)")} <input type="number" id="ed-mdy" step="0.5" value="${op.mdy}" style="width:64px"> m
        <button id="ed-maplicar" ${st.pronto ? "" : "disabled"}>${IDIOMA.t("Aplicar")}</button>` : ""}
      ${op.mtipo === "polar" ? `${IDIOMA.t("Itens (com o original)")} <input type="number" id="ed-mn" min="2" step="1" value="${op.mn}" style="width:50px"> ${IDIOMA.t("em")} <input type="number" id="ed-mang" step="15" value="${op.mang}" style="width:60px"> °
        <label style="margin:0;display:inline-flex;gap:4px;align-items:center"><input type="checkbox" id="ed-mrodar" ${op.mrodar ? "checked" : ""}> ${IDIOMA.t("rodar os itens")}</label>
        <span class="nota">${IDIOMA.t("(positivo: sentido contrário ao dos ponteiros)")}</span>` : ""}
      ${op.mtipo === "caminho" ? `${IDIOMA.t("Itens")} <input type="number" id="ed-cn" min="2" step="1" value="${op.cn}" style="width:50px"> ${IDIOMA.t("ou a cada")} <input type="number" id="ed-cpasso" min="0" step="1" value="${op.cpasso}" placeholder="—" style="width:60px"> m
        <label style="margin:0;display:inline-flex;gap:4px;align-items:center"><input type="checkbox" id="ed-calinhar" ${op.calinhar ? "checked" : ""}> ${IDIOMA.t("alinhar com a linha")}</label>` : ""}`,
    ligar(caixa) {
      const campo = (id, chave, conv = (v) => v) => { const x = caixa.querySelector(id); if (x) x.onchange = x.oninput = () => { op[chave] = x.type === "checkbox" ? x.checked : conv(x.value); guardar(); N.desenhar(); }; };
      const t = caixa.querySelector("#ed-mtipo"); if (t) t.onchange = () => { op.mtipo = t.value; guardar(); N.painel(); if (st.pronto) pedidoMatriz(); N.desenhar(); };
      for (const [id, k] of [["#ed-mlin", "mlin"], ["#ed-mcol", "mcol"], ["#ed-mdx", "mdx"], ["#ed-mdy", "mdy"], ["#ed-mn", "mn"], ["#ed-mang", "mang"], ["#ed-mrodar", "mrodar"], ["#ed-cn", "cn"], ["#ed-cpasso", "cpasso"], ["#ed-calinhar", "calinhar"]]) campo(id, k);
      const b = caixa.querySelector("#ed-maplicar"); if (b) b.onclick = () => fazerMatriz();
    },
  });

  /* ---------------------------------------------------------------- Chanfro */
  // a ponta de uma linha aberta mais perto do clique: { l, fim (0 ou 1), P (a ponta), A (o vértice antes dela) }
  function pontaDe(l, s) {
    if (l.fechada || l.pts.length < 2) return null;
    const L = N.comp(l.pts), noInicio = s < L / 2;
    return noInicio ? { l, fim: 0, P: l.pts[0], A: l.pts[1] } : { l, fim: 1, P: l.pts.at(-1), A: l.pts.at(-2) };
  }
  function fazerChanfro(h1, h2) {
    const d1 = num(op.ch1), d2 = num(op.ch2);
    if (!(d1 > 0 && d2 > 0)) { mensagem(IDIOMA.t("Escreva as duas distâncias do chanfro (maiores que 0) no painel."), true); return; }
    if (h1.l === h2.l) {   // dois troços seguidos da mesma linha: corta o vértice entre eles
      const l = h1.l, nseg = CG.segs(l).length, a = Math.min(h1.m.seg, h2.m.seg), b = Math.max(h1.m.seg, h2.m.seg);
      const v = b - a === 1 ? b : (l.fechada && a === 0 && b === nseg - 1 ? 0 : -1);
      if (v < 0) { mensagem(IDIOMA.t("Clique em dois troços seguidos da mesma linha (ou em duas linhas)."), true); return; }
      const n = l.pts.length, P = l.pts[v], Pa = l.pts[(v - 1 + n) % n], Pb = l.pts[(v + 1) % n];
      const primeiro = h1.m.seg === (v - 1 + n) % n ? [d1, d2] : [d2, d1];   // d1 no troço do 1.º clique
      const c = CG.chanfro(Pa, P, Pb, primeiro[0], primeiro[1]); if (!c) { mensagem(IDIOMA.t("Distâncias grandes demais para esses troços."), true); return; }
      const z = P[2] ?? 0; l.pts.splice(v, 1, [c[0][0], c[0][1], z], [c[1][0], c[1][1], z]);
      N.gravar(); N.desenhar(); mensagem(IDIOMA.t("Chanfro de {d1} × {d2} m feito.", { d1: fmt(d1), d2: fmt(d2) })); return;
    }
    const p1 = pontaDe(h1.l, h1.m.s), p2 = pontaDe(h2.l, h2.m.s);
    if (!p1 || !p2) { mensagem(IDIOMA.t("O chanfro entre duas linhas usa as pontas de linhas abertas."), true); return; }
    const X = CG.intersecaoRetas(p1.A, p1.P, p2.A, p2.P); if (!X) { mensagem(IDIOMA.t("As linhas são paralelas."), true); return; }
    const naLinha = (p, d) => { const L = Math.hypot(p.A[0] - X.p[0], p.A[1] - X.p[1]); return L > d ? [X.p[0] + ((p.A[0] - X.p[0]) * d) / L, X.p[1] + ((p.A[1] - X.p[1]) * d) / L, p.P[2] ?? 0] : null; };
    const q1 = naLinha(p1, d1), q2 = naLinha(p2, d2); if (!q1 || !q2) { mensagem(IDIOMA.t("Distâncias grandes demais para essas linhas."), true); return; }
    const pôr = (p, q) => { if (p.fim === 0) p.l.pts[0] = q; else p.l.pts[p.l.pts.length - 1] = q; };
    pôr(p1, q1); pôr(p2, q2);
    doc().linhas.push({ id: N.novoId(), camada: p1.l.camada, pts: [q1, q2], fechada: false });
    N.gravar(); N.desenhar(); mensagem(IDIOMA.t("Chanfro de {d1} × {d2} m feito.", { d1: fmt(d1), d2: fmt(d2) }));
  }
  registar("chanfro", {
    nome: IDIOMA.t("Chanfro"), ajuda: IDIOMA.t("Clique perto da ponta de uma linha e depois de outra (ou em dois troços seguidos da mesma linha); as distâncias estão no painel."),
    iniciar() { st = {}; },
    pedeObjeto: () => "linhas",
    clique(p, ctx) {
      const h = N.linhaEm(ctx.sx, ctx.sy); if (!h) return true;
      if (!st.h) { st.h = h; mensagem(IDIOMA.t("Agora clique na segunda linha (ou no troço seguinte).")); return true; }
      const h1 = st.h; st = {}; fazerChanfro(h1, h); return true;
    },
    painel: () => `${IDIOMA.t("Chanfro: 1.ª distância")} <input type="number" id="ed-ch1" min="0" step="0.1" value="${op.ch1}" style="width:60px"> m · ${IDIOMA.t("2.ª|distância")} <input type="number" id="ed-ch2" min="0" step="0.1" value="${op.ch2}" style="width:60px"> m`,
    ligar(caixa) { for (const k of ["ch1", "ch2"]) { const x = caixa.querySelector("#ed-" + k); if (x) x.oninput = () => { op[k] = x.value; guardar(); }; } },
  });

  /* ---------------------------------------------------------------- Alongar */
  function alongado(l, s) {
    const L = N.comp(l.pts), noInicio = s < L / 2, v = num(op.lval);
    if (v === null) return { erro: IDIOMA.t("Escreva o valor no painel.") };
    const delta = op.lmodo === "delta" ? v : op.lmodo === "total" ? v - L : (L * v) / 100 - L;
    const pts = CG.alongar(l.pts, noInicio, delta);
    return pts ? { pts, L2: N.comp(pts) } : { erro: IDIOMA.t("Ficava sem comprimento.") };
  }
  registar("alongar", {
    nome: IDIOMA.t("Alongar"), ajuda: IDIOMA.t("Clique perto da ponta de uma linha aberta: alonga (ou encurta) essa ponta — mais/menos x m, comprimento total ou percentagem (painel)."),
    iniciar() { st = {}; },
    pedeObjeto: () => "linhas",
    clique(p, ctx) {
      const h = N.linhaEm(ctx.sx, ctx.sy, (l) => !l.fechada); if (!h) return true;
      const r = alongado(h.l, h.m.s); if (r.erro) { mensagem(r.erro, true); return true; }
      const L = N.comp(h.l.pts); h.l.pts = r.pts; N.gravar(); N.desenhar();
      mensagem(IDIOMA.t("Linha com {L2} m (era {L} m). Clique noutra ponta ou Esc.", { L2: fmt(r.L2), L: fmt(L) })); return true;
    },
    desenhar() { const o = CAD.preSelecao?.(), l = o && N.linhaPorId(o.id), c = N.cursor(); if (!l || l.fechada || !c) return;
      const m = CG.maisProximo(l, c.x, c.y), r = alongado(l, m.s); if (r.pts) tracejar([{ pts: r.pts, fechada: false }], "#4cd07d"); },
    painel: () => `${IDIOMA.t("Alongar")} <select id="ed-lmodo">${[["delta", IDIOMA.t("mais/menos (m)")], ["total", IDIOMA.t("comprimento total (m)")], ["pct", IDIOMA.t("percentagem (%)")]].map(([v, r]) => `<option value="${v}" ${op.lmodo === v ? "selected" : ""}>${r}</option>`).join("")}</select>
      <input type="number" id="ed-lval" step="0.1" value="${op.lval}" style="width:70px"> <span class="nota">${IDIOMA.t("(negativo encurta)")}</span>`,
    ligar(caixa) { const m = caixa.querySelector("#ed-lmodo"), v = caixa.querySelector("#ed-lval"); m.onchange = () => { op.lmodo = m.value; guardar(); }; v.oninput = () => { op.lval = v.value; guardar(); }; },
  });

  /* ---------------------------------------------------------------- Alinhar */
  function transformacaoAlinhar(ate) {
    const [s1, d1, s2] = st.pts, d2 = ate || st.pts[3];
    return CG.alinhamento(s1, d1, s2 || null, s2 ? d2 : null, op.aesc);
  }
  function fazerAlinhar(soMover) {
    const t = soMover ? CG.alinhamento(st.pts[0], st.pts[1], null, null, false) : transformacaoAlinhar();
    for (const o of objsSel()) { const n = transformado(o, t.f, t.rot, t.k); n.id = o.id; Object.assign(o, n); }
    const n = st.objs.length; st = { objs: [], pronto: false };
    N.gravar(); N.desenhar(); voltar((n === 1 ? IDIOMA.t("1 objeto alinhado") : IDIOMA.t("{n} objetos alinhados", { n })) + " " + (soMover ? IDIOMA.t("(só movidos)") : t.k !== 1 ? IDIOMA.t("(rodados {r}° e à escala {k})", { r: fmt(t.rot, 2), k: fmt(t.k, 4) }) : IDIOMA.t("(rodados {r}°)", { r: fmt(t.rot, 2) })) + ".");
  }
  const PEDIDO_AL = [IDIOMA.t("1.º ponto de origem"), IDIOMA.t("1.º ponto de destino"), IDIOMA.t("2.º ponto de origem (ou Enter para só mover)"), IDIOMA.t("2.º ponto de destino")];
  registar("alinhar", {
    nome: IDIOMA.t("Alinhar"), ajuda: IDIOMA.t("Objetos, depois dois pares de pontos (origem → destino): movem-se, rodam e, se quiser, ficam à escala (painel)."),
    iniciar() { comecarComObjetos(IDIOMA.t("Alinhar"), "continuar", () => { st.pts = []; mensagem(IDIOMA.t("Alinhar: clique o {PEDIDO_AL} (com snap).", { PEDIDO_AL: PEDIDO_AL[0] })); }); },
    pedeObjeto: () => (!st.pronto ? "tudo" : null),
    ref: () => (st.pts?.length === 1 ? st.pts[0] : st.pts?.length === 3 ? st.pts[2] : null),
    clique(p, ctx) {
      if (!st.pronto) return escolherObjetos(p, ctx, "continuar");
      st.pts.push([p.x, p.y]);
      if (st.pts.length === 4) { fazerAlinhar(false); return true; }
      mensagem(IDIOMA.t("Alinhar: clique o {pts}.", { pts: PEDIDO_AL[st.pts.length] })); return true;
    },
    tecla(e) {
      if (e.key !== "Enter" && e.key !== " ") return false;
      if (!st.pronto) { if (!st.objs.length) return false; st.pronto = true; st.pts = []; mensagem(IDIOMA.t("Alinhar: clique o {PEDIDO_AL} (com snap).", { PEDIDO_AL: PEDIDO_AL[0] })); return true; }
      if (st.pts.length === 2) { fazerAlinhar(true); return true; }
      return false;
    },
    desenhar() {
      if (!st.pronto || !st.pts) return; const c = N.cursor(), P = st.pts;
      if (P.length >= 2) linhaEcra(P[0], P[1]); if (P.length === 3 && c) linhaEcra(P[2], [c.x, c.y]); if (P.length === 1 && c) linhaEcra(P[0], [c.x, c.y]);
      if (P.length === 3 && c) { const t = CG.alinhamento(P[0], P[1], P[2], [c.x, c.y], op.aesc); tracejar(objsSel().map((o) => transformado(o, t.f, t.rot, t.k))); }
      else if (P.length === 2) { const t = CG.alinhamento(P[0], P[1], null, null, false); tracejar(objsSel().map((o) => transformado(o, t.f))); }
    },
    painel: () => `<label style="margin:0;display:inline-flex;gap:4px;align-items:center"><input type="checkbox" id="ed-aesc" ${op.aesc ? "checked" : ""}> ${IDIOMA.t("pôr à escala (a distância entre os destinos manda)")}</label>`,
    ligar(caixa) { const x = caixa.querySelector("#ed-aesc"); x.onchange = () => { op.aesc = x.checked; guardar(); }; },
  });

  /* ---------------------------------------------------------------- Dividir / medir */
  function fazerDividir(l) {
    const Lpts = l.fechada ? [...l.pts, l.pts[0]] : l.pts, L = N.comp(Lpts);
    const ds = CG.distanciasDivisao(L, op.dmodo === "partes" ? { partes: Math.round(+op.dn || 0), fechada: l.fechada } : { passo: num(op.dpasso) });
    if (!ds.length) { mensagem(op.dmodo === "partes" ? IDIOMA.t("Indique 2 ou mais partes.") : IDIOMA.t("A distância tem de ser maior que 0 e menor que a linha."), true); return; }
    const aberta = { pts: Lpts, fechada: false };
    if (op.dque === "blocos") {
      const nome = op.dbloco; if (!N.blocoNoProjeto(nome)) { mensagem(IDIOMA.t("Escolha o bloco no painel."), true); return; }
      for (const q of CG.pontosAoLongo(aberta, ds)) doc().insercoes.push({ id: N.novoId(), bloco: nome, pos: [q.p[0], q.p[1], q.p[2] ?? 0], rot: op.dalinhar ? q.ang : 0, escala: 1, camada: l.camada });
      N.gravar(); N.desenhar(); mensagem(IDIOMA.t("{ds} blocos {nome} ao longo da linha ({L} m).", { ds: ds.length, nome, L: fmt(L) })); return;
    }
    const cortes = [0, ...ds.filter((s) => s > 1e-9 && s < L - 1e-9), L], pedacos = [];
    for (let k = 0; k < cortes.length - 1; k++) pedacos.push(CG.troco(aberta, cortes[k], cortes[k + 1]));
    if (op.dque === "partir") {
      const i = doc().linhas.indexOf(l), novas = pedacos.map((pts) => ({ ...structuredClone(l), id: N.novoId(), pts, fechada: false, limite: false, hatch: null }));
      doc().linhas.splice(i, 1, ...novas);
      N.gravar(); N.escolher(novas.map((x) => x.id)); mensagem(IDIOMA.t("Linha partida em {novas} ({L} m).", { novas: novas.length, L: fmt(L) })); return;
    }
    let pts = pedacos.flatMap((P, k) => (k ? P.slice(1) : P));
    if (l.fechada) pts = pts.slice(0, -1);
    const antes = l.pts.length; l.pts = CG.semVerticesRepetidos(pts, l.fechada, 1e-6);
    N.gravar(); N.desenhar(); mensagem(IDIOMA.t("{n} vértices novos na linha ({L} m).", { n: l.pts.length - antes, L: fmt(L) }));
  }
  registar("dividir", {
    nome: IDIOMA.t("Dividir"), ajuda: IDIOMA.t("Clique numa linha: em n partes iguais ou a cada x m — vértices novos, blocos ou partir a linha (painel)."),
    iniciar() { st = {}; },
    pedeObjeto: () => "linhas",
    clique(p, ctx) { const l = objetoNoClique(ctx.sx, ctx.sy, true); if (l) fazerDividir(l); return true; },
    desenhar() {
      const o = CAD.preSelecao?.(), l = o && N.linhaPorId(o.id); if (!l) return;
      const Lpts = l.fechada ? [...l.pts, l.pts[0]] : l.pts, L = N.comp(Lpts);
      const ds = CG.distanciasDivisao(L, op.dmodo === "partes" ? { partes: Math.round(+op.dn || 0), fechada: l.fechada } : { passo: num(op.dpasso) });
      const ctx = N.ctx(); ctx.save(); ctx.strokeStyle = "#4cd07d"; ctx.lineWidth = 1.5;
      for (const q of CG.pontosAoLongo({ pts: Lpts }, ds.slice(0, 2000))) { const [x, y] = N.paraEcra(q.p[0], q.p[1]); ctx.beginPath(); ctx.moveTo(x - 5, y - 5); ctx.lineTo(x + 5, y + 5); ctx.moveTo(x - 5, y + 5); ctx.lineTo(x + 5, y - 5); ctx.stroke(); }
      ctx.restore();
    },
    painel: () => {
      const blocos = [...new Set([...Object.keys(N.doc().blocos), ...Object.keys(N.blocosBib())])];
      return `${IDIOMA.t("Dividir")} <select id="ed-dmodo"><option value="partes" ${op.dmodo === "partes" ? "selected" : ""}>${IDIOMA.t("em partes iguais")}</option><option value="passo" ${op.dmodo === "passo" ? "selected" : ""}>${IDIOMA.t("a cada (m)")}</option></select>
        ${op.dmodo === "partes" ? `<input type="number" id="ed-dn" min="2" step="1" value="${op.dn}" style="width:55px"> ${IDIOMA.t("partes")}` : `<input type="number" id="ed-dpasso" min="0" step="1" value="${op.dpasso}" style="width:65px"> m`}
        <br>${IDIOMA.t("Pôr")} <select id="ed-dque"><option value="vertices" ${op.dque === "vertices" ? "selected" : ""}>${IDIOMA.t("vértices na linha")}</option><option value="blocos" ${op.dque === "blocos" ? "selected" : ""}>${IDIOMA.t("blocos")}</option><option value="partir" ${op.dque === "partir" ? "selected" : ""}>${IDIOMA.t("partir a linha")}</option></select>
        ${op.dque === "blocos" ? `<select id="ed-dbloco">${blocos.length ? blocos.map((n) => `<option ${n === op.dbloco ? "selected" : ""}>${esc(n)}</option>`).join("") : "<option value=''>" + IDIOMA.t("(sem blocos)") + "</option>"}</select>
          <label style="margin:0;display:inline-flex;gap:4px;align-items:center"><input type="checkbox" id="ed-dalinhar" ${op.dalinhar ? "checked" : ""}> ${IDIOMA.t("alinhados com a linha")}</label>` : ""}`;
    },
    ligar(caixa) {
      const q = (id) => caixa.querySelector(id);
      const m = q("#ed-dmodo"); m.onchange = () => { op.dmodo = m.value; guardar(); N.painel(); };
      const qu = q("#ed-dque"); qu.onchange = () => { op.dque = qu.value; guardar(); N.painel(); };
      for (const k of ["dn", "dpasso"]) { const x = q("#ed-" + k); if (x) x.oninput = () => { op[k] = x.value; guardar(); N.desenhar(); }; }
      const b = q("#ed-dbloco"); if (b) { if (!op.dbloco) { op.dbloco = b.value; guardar(); } b.onchange = () => { op.dbloco = b.value; guardar(); }; }
      const a = q("#ed-dalinhar"); if (a) a.onchange = () => { op.dalinhar = a.checked; guardar(); };
    },
  });

  /* ---------------------------------------------------------------- Copiar propriedades */
  function copiarProp(f, o) {
    o.camada = f.camada;
    const tf = f.texto != null && !f.pts && !f.bloco, to = o.texto != null && !o.pts && !o.bloco;
    if (tf && to) { if (f.altura_mm != null) o.altura_mm = f.altura_mm; else delete o.altura_mm; o.alinhar = f.alinhar; }
    if (f.pts && o.pts && f.fechada && o.fechada) o.hatch = f.hatch ? structuredClone(f.hatch) : null;
    const c = N.camada(o.camada); if (c && c.visivel === false) c.visivel = true;
  }
  registar("copiarprop", {
    nome: IDIOMA.t("Copiar propriedades"), ajuda: IDIOMA.t("Clique no objeto de origem e depois nos de destino: ficam com a camada (e, nos textos, a altura e o alinhamento; nas fechadas, o preenchimento)."),
    iniciar() { st = {}; const s = N.selecao(); if (s.length === 1) { st.fonte = s[0]; mensagem(IDIOMA.t("Copiar propriedades: clique nos objetos de destino (Esc termina).")); } else mensagem(IDIOMA.t("Copiar propriedades: clique no objeto de origem.")); },
    pedeObjeto: () => "tudo",
    clique(p, ctx) {
      const o = objetoNoClique(ctx.sx, ctx.sy); if (!o) return true;
      if (!st.fonte) { st.fonte = o.id; N.escolher([o.id]); mensagem(IDIOMA.t("Origem: camada {camada}. Agora clique nos objetos de destino (Esc termina).", { camada: o.camada })); return true; }
      const f = N.objetoPorId(st.fonte); if (!f || o.id === f.id) return true;
      copiarProp(f, o); N.gravar(); N.desenhar(); mensagem(IDIOMA.t("Propriedades copiadas (camada {camada}). Clique noutro, ou Esc.", { camada: f.camada })); return true;
    },
  });

  /* ---------------------------------------------------------------- Duplicados */
  function limparDuplicados() {
    const s = new Set(N.selecao()), doS = s.size > 0, dentro = (o) => (!doS || s.has(o.id)) && N.camada(o.camada)?.visivel !== false;
    const d = doc(), ls = d.linhas.filter(dentro);
    let nv = 0, curtas = [];
    for (const l of ls) { const n = l.pts.length; l.pts = CG.semVerticesRepetidos(l.pts, l.fechada); nv += n - l.pts.length; if (l.pts.length < 2 || (l.fechada && l.pts.length < 3 && (l.fechada = false, l.pts.length < 2))) curtas.push(l.id); }
    const rep = new Set([...CG.linhasRepetidas(ls.filter((l) => !curtas.includes(l.id))), ...curtas]);
    const perto = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3;
    const rt = new Set(), ri = new Set();
    d.textos.filter(dentro).forEach((t, i, a) => { if (a.slice(0, i).some((o) => !rt.has(o.id) && o.texto === t.texto && o.camada === t.camada && perto(o.pos, t.pos))) rt.add(t.id); });
    d.insercoes.filter(dentro).forEach((t, i, a) => { if (a.slice(0, i).some((o) => !ri.has(o.id) && o.bloco === t.bloco && perto(o.pos, t.pos) && Math.abs((+o.rot || 0) - (+t.rot || 0)) < 1e-6 && Math.abs((+o.escala || 1) - (+t.escala || 1)) < 1e-9)) ri.add(t.id); });
    d.linhas = d.linhas.filter((l) => !rep.has(l.id)); d.textos = d.textos.filter((t) => !rt.has(t.id)); d.insercoes = d.insercoes.filter((t) => !ri.has(t.id));
    const tot = rep.size + rt.size + ri.size;
    if (tot || nv) N.gravar();
    N.escolher([]); N.desenhar();
    const partes = tot ? IDIOMA.t("{linhas}, {textos} e {blocos} {apagados}", { linhas: pl(rep.size, IDIOMA.t("linha"), IDIOMA.t("linhas")), textos: pl(rt.size, IDIOMA.t("texto"), IDIOMA.t("textos")),
      blocos: pl(ri.size, IDIOMA.t("bloco"), IDIOMA.t("blocos")), apagados: tot === 1 ? IDIOMA.t("repetido apagado") : IDIOMA.t("repetidos apagados") }) : IDIOMA.t("nenhum objeto repetido");
    return (doS ? IDIOMA.t("Duplicados (na seleção): {r}", { r: partes }) : IDIOMA.t("Duplicados: {r}", { r: partes })) + (nv ? "; " + IDIOMA.t("{n} vértices repetidos tirados", { n: nv }) : "") + (tot || nv ? " " + IDIOMA.t("(Ctrl+Z desfaz)") : "") + ".";
  }
  registar("duplicados", {
    nome: IDIOMA.t("Duplicados"), ajuda: IDIOMA.t("Apaga linhas, textos e blocos repetidos e vértices seguidos repetidos (na seleção, ou em tudo o que está à vista)."),
    iniciar() { voltar(limparDuplicados()); },
  });

  /* ---------------------------------------------------------------- Seleção rápida */
  let dlg = null;
  function abrirSelecaoRapida() {
    if (!dlg) {
      dlg = document.createElement("dialog"); dlg.id = "cad-selrapida";
      dlg.style.cssText = "background:var(--superficie,#1b2025);color:var(--texto,#e6e8ea);border:1px solid var(--linha,#3a4148);border-radius:6px;padding:14px 16px;min-width:330px;font-size:13px";
      document.body.appendChild(dlg);
    }
    const cams = doc().camadas.map((c) => c.nome), blocos = [...new Set(doc().insercoes.map((i) => i.bloco))];
    const lin = (r, h) => `<label style="display:flex;justify-content:space-between;gap:10px;align-items:center;margin:5px 0">${r} <span>${h}</span></label>`;
    const faixa = (id) => `<input type="number" id="qs-${id}0" step="any" placeholder="${IDIOMA.t("mín.")}" style="width:80px"> a <input type="number" id="qs-${id}1" step="any" placeholder="${IDIOMA.t("máx.")}" style="width:80px">`;
    dlg.innerHTML = `<b style="font-size:14px">${IDIOMA.t("Seleção rápida")}</b>
      ${lin(IDIOMA.t("Tipo"), `<select id="qs-tipo"><option value="">${IDIOMA.t("todos")}</option><option value="aberta">${IDIOMA.t("linhas abertas")}</option><option value="fechada">${IDIOMA.t("linhas fechadas")}</option><option value="circulo">${IDIOMA.t("círculos")}</option><option value="texto">${IDIOMA.t("textos")}</option><option value="bloco">${IDIOMA.t("blocos")}</option></select>`)}
      ${lin(IDIOMA.t("Camada"), `<select id="qs-cam"><option value="">${IDIOMA.t("todas")}</option>${cams.map((c) => `<option>${esc(c)}</option>`).join("")}</select>`)}
      ${lin(IDIOMA.t("Comprimento (m)"), faixa("comp"))}${lin(IDIOMA.t("Área (m², fechadas)"), faixa("area"))}${lin(IDIOMA.t("Cota Z média (m)"), faixa("z"))}
      ${lin(IDIOMA.t("Texto contém"), `<input type="text" id="qs-txt" style="width:172px">`)}
      ${lin(IDIOMA.t("Bloco"), `<select id="qs-bloco"><option value="">${IDIOMA.t("qualquer")}</option>${blocos.map((b) => `<option>${esc(b)}</option>`).join("")}</select>`)}
      <label style="display:flex;gap:6px;align-items:center;margin:8px 0"><input type="checkbox" id="qs-juntar"> ${IDIOMA.t("juntar à seleção atual")}</label>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:10px"><span id="qs-n" class="nota"></span>
        <span><button id="qs-ok">${IDIOMA.t("Selecionar")}</button> <button id="qs-fechar">${IDIOMA.t("Fechar")}</button></span></div>`;
    const q = (id) => dlg.querySelector(id), v = (id) => num(q(id).value);
    function filtrar() {
      const tipo = q("#qs-tipo").value, cam = q("#qs-cam").value, txt = q("#qs-txt").value.trim().toLowerCase(), bl = q("#qs-bloco").value;
      const fx = (val, id) => { const a = v(`#qs-${id}0`), b = v(`#qs-${id}1`); return (a === null || val >= a) && (b === null || val <= b); };
      const usaComp = v("#qs-comp0") !== null || v("#qs-comp1") !== null, usaArea = v("#qs-area0") !== null || v("#qs-area1") !== null, usaZ = v("#qs-z0") !== null || v("#qs-z1") !== null;
      const d = doc(), out = [];
      for (const o of [...d.linhas, ...d.textos, ...d.insercoes]) {
        if (N.camada(o.camada)?.visivel === false || (cam && o.camada !== cam)) continue;
        const t = o.pts ? (o.circulo ? "circulo" : o.fechada ? "fechada" : "aberta") : o.bloco ? "bloco" : "texto";
        if (tipo && t !== tipo) continue;
        if (txt && !(t === "texto" && String(o.texto).toLowerCase().includes(txt))) continue;
        if (bl && o.bloco !== bl) continue;
        if (usaComp && !(o.pts && fx(N.comp(o.fechada ? [...o.pts, o.pts[0]] : o.pts), "comp"))) continue;
        if (usaArea && !(o.pts && o.fechada && fx(Math.abs(CG.areaAssinada(o.pts)), "area"))) continue;
        if (usaZ) { const zs = o.pts ? o.pts.map((p) => p[2] ?? 0) : [o.pos[2] ?? 0]; if (!fx(zs.reduce((s, z) => s + z, 0) / zs.length, "z")) continue; }
        out.push(o.id);
      }
      q("#qs-n").textContent = `${out.length} ${out.length === 1 ? "objeto" : "objetos"}`;
      return out;
    }
    dlg.querySelectorAll("input,select").forEach((x) => { x.oninput = x.onchange = () => filtrar(); });
    q("#qs-ok").onclick = () => { const ids = filtrar(), tudo = q("#qs-juntar").checked ? [...new Set([...N.selecao(), ...ids])] : ids; dlg.close(); N.escolher(tudo);
      mensagem(tudo.length === 1 ? IDIOMA.t("Seleção rápida: 1 objeto selecionado.") : IDIOMA.t("Seleção rápida: {n} objetos selecionados.", { n: tudo.length })); };
    q("#qs-fechar").onclick = () => dlg.close();
    filtrar(); dlg.showModal();
  }
  registar("selrapida", {
    nome: IDIOMA.t("Seleção rápida"), ajuda: IDIOMA.t("Escolhe objetos por tipo, camada, comprimento, área, cota, texto ou bloco."),
    iniciar() { voltar(); setTimeout(abrirSelecaoRapida, 20); },
  });

  /* ---------------------------------------------------------------- Ctrl+C / Ctrl+V */
  function copiarParaArea(ids, base) {
    const d = doc(), objs = ids.map((id) => N.objetoPorId(id)).filter(Boolean); if (!objs.length) return false;
    if (!base) { const P = objs.flatMap((o) => o.pts || [o.pos]); base = [Math.min(...P.map((q) => q[0])), Math.min(...P.map((q) => q[1]))]; }
    const ox = S.ox, oy = S.oy, abs = (q) => [q[0] + ox, q[1] + oy, ...(q.length > 2 ? [q[2]] : [])];
    const o2 = objs.map((o) => { const n = structuredClone(o); if (n.pts) n.pts = n.pts.map(abs); else n.pos = abs(n.pos); return n; });
    const camadas = d.camadas.filter((c) => objs.some((o) => o.camada === c.nome) || objs.some((o) => o.bloco && d.blocos[o.bloco]?.linhas?.some((l) => l.camada === c.nome)));
    const blocos = Object.fromEntries([...new Set(objs.filter((o) => o.bloco).map((o) => o.bloco))].map((n) => [n, d.blocos[n]]).filter(([, b]) => b));
    try { localStorage.setItem(COPIA, JSON.stringify({ base: abs(base), objs: o2, camadas, blocos })); } catch (e) { mensagem(IDIOMA.t("Não foi possível guardar a cópia."), true); return false; }
    mensagem((objs.length === 1 ? IDIOMA.t("1 objeto copiado.") : IDIOMA.t("{n} objetos copiados.", { n: objs.length })) + " " + IDIOMA.t("Ctrl+V cola com o ponto base no cursor; Ctrl+Shift+V cola nas coordenadas originais."));
    return true;
  }
  function lerArea() { try { return JSON.parse(localStorage.getItem(COPIA) || "null"); } catch (e) { return null; } }
  // os objetos da área de transferência, em coordenadas locais, com o ponto base levado a "em" (local) ou no sítio original
  function colados(a, em) {
    const dx = em ? em[0] - (a.base[0] - S.ox) : 0, dy = em ? em[1] - (a.base[1] - S.oy) : 0;
    const loc = (q) => [q[0] - S.ox + dx, q[1] - S.oy + dy, ...(q.length > 2 ? [q[2]] : [])];
    return a.objs.map((o) => { const n = structuredClone(o); n.id = N.novoId(); if (n.pts) n.pts = n.pts.map(loc); else n.pos = loc(n.pos); return n; });
  }
  function colar(a, em) {
    const d = doc();
    for (const c of a.camadas || []) if (!N.camada(c.nome)) d.camadas.push(structuredClone(c));
    for (const [n, b] of Object.entries(a.blocos || {})) if (!d.blocos[n]) d.blocos[n] = structuredClone(b);
    const novos = colados(a, em); for (const n of novos) juntar(n);
    N.gravar(); N.escolher(novos.map((o) => o.id));
    mensagem(em ? (novos.length === 1 ? IDIOMA.t("1 objeto colado.") : IDIOMA.t("{n} objetos colados.", { n: novos.length })) : (novos.length === 1 ? IDIOMA.t("1 objeto colado nas coordenadas originais.") : IDIOMA.t("{n} objetos colados nas coordenadas originais.", { n: novos.length })));
  }
  registar("copiarbase", {
    nome: IDIOMA.t("Copiar com ponto base"), ajuda: IDIOMA.t("Clique no ponto base da cópia (com snap)."), oculto: true,
    iniciar() { st = { ids: N.selecao() }; mensagem(IDIOMA.t("Copiar com ponto base: clique no ponto base (com snap).")); },
    clique(p) { const ids = st.ids; st = {}; copiarParaArea(ids, [p.x, p.y]); const m = document.getElementById("msg")?.textContent; voltar(m); return true; },
  });
  registar("colar", {
    nome: IDIOMA.t("Colar"), ajuda: IDIOMA.t("Clique onde pôr o ponto base dos objetos copiados (com snap)."), oculto: true,
    iniciar() { st = { a: lerArea() }; if (!st.a) { mensagem(IDIOMA.t("Não há nada copiado (Ctrl+C num objeto selecionado)."), true); voltar(); return; } mensagem(st.a.objs.length === 1 ? IDIOMA.t("Colar 1 objeto: clique no ponto de inserção (com snap).") : IDIOMA.t("Colar {n} objetos: clique no ponto de inserção (com snap).", { n: st.a.objs.length })); },
    clique(p) { if (st.a) colar(st.a, [p.x, p.y]); st = {}; voltar(document.getElementById("msg")?.textContent); return true; },
    desenhar() { const c = N.cursor(); if (st.a && c) tracejar(colados(st.a, [c.x, c.y])); },
  });

  /* ---------------------------------------------------------------- Troço em arco (grip) */
  registar("arcotroco", {
    nome: IDIOMA.t("Troço em arco"), ajuda: IDIOMA.t("Clique um ponto por onde o arco passa (com snap)."), oculto: true,
    iniciar() { if (!st.arco) { voltar(); return; } mensagem(IDIOMA.t("Troço em arco: clique um ponto por onde o arco há de passar (com snap); Esc cancela.")); },
    ref: () => (st.arco ? st.arco.l.pts[st.arco.i] : null),
    clique(p) {
      const { l, i, j } = st.arco || {}; if (!l) return true;
      const a = l.pts[i], b = l.pts[j], arc = N.arco3(a, [p.x, p.y, a[2] ?? 0], b);
      if (!arc || arc.length < 3) { mensagem(IDIOMA.t("Esse ponto está alinhado com o troço: escolha outro."), true); return true; }
      const z = (k, n) => (a[2] ?? 0) + ((b[2] ?? 0) - (a[2] ?? 0)) * (k / n), meio = arc.slice(1, -1).map((q, k, A) => [q[0], q[1], z(k + 1, A.length + 1)]);
      if (j === 0) l.pts.push(...meio); else l.pts.splice(j, 0, ...meio);
      st = {}; N.gravar(); N.escolher([l.id]); voltar(IDIOMA.t("Troço passou a arco ({n} troços).", { n: meio.length + 1 })); return true;
    },
    desenhar() { const c = N.cursor(), A = st.arco; if (!A || !c) return; const a = A.l.pts[A.i], b = A.l.pts[A.j], arc = N.arco3(a, [c.x, c.y, 0], b); if (arc) tracejar([{ pts: arc, fechada: false }]); },
  });
  window.MENU_CONTEXTO?.registar((ctx) => {
    if (!N.emCad() || N.ferr() !== "selecionar") return [];
    const ids = N.selecao(), itens = [];
    if (ids.length === 1) {
      const l = N.linhaPorId(ids[0]), h = l && N.linhaEm(ctx.sx, ctx.sy, (x) => x === l);
      if (h && !l.circulo) { const [i, j] = CG.segs(l)[h.m.seg] || [];
        if (j !== undefined) itens.push({ rot: IDIOMA.t("Troço em arco"), titulo: IDIOMA.t("Este troço passa a arco por um ponto que se clica"), acao: () => { st = { arco: { l, i, j } }; window.ferramenta("cad:arcotroco"); } }); }
    }
    if (ids.length) itens.push({ rot: IDIOMA.t("Copiar (Ctrl+C)"), acao: () => copiarParaArea(ids) },
      { rot: IDIOMA.t("Matriz…"), acao: () => window.ferramenta("cad:matriz") }, { rot: IDIOMA.t("Alinhar…"), acao: () => window.ferramenta("cad:alinhar") });
    if (lerArea()) itens.push({ rot: IDIOMA.t("Colar (Ctrl+V)"), acao: () => window.ferramenta("cad:colar") });
    return itens.length ? [{ sep: true }, ...itens] : [];
  }, { ordem: 11 });

  /* ---------------------------------------------------------------- teclas */
  const anteriorTecla = window.teclaAnalise;
  window.teclaAnalise = (f, e) => {
    if (N.emCad()) {
      const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && !e.altKey && k === "c") {
        e.preventDefault?.(); const ids = N.selecao();
        if (!ids.length) { mensagem(IDIOMA.t("Selecione primeiro o que quer copiar."), true); return true; }
        if (e.shiftKey) window.ferramenta("cad:copiarbase"); else copiarParaArea(ids);
        return true;
      }
      if (ctrl && !e.altKey && k === "v") {
        e.preventDefault?.(); const a = lerArea();
        if (!a) { mensagem(IDIOMA.t("Não há nada copiado (Ctrl+C num objeto selecionado)."), true); return true; }
        if (e.shiftKey) colar(a, null); else window.ferramenta("cad:colar");
        return true;
      }
      const d = DEF[N.ferr()];
      if (d?.tecla && d.tecla(e)) { e.preventDefault?.(); return true; }   // Enter/espaço das ferramentas de vários passos
    }
    return anteriorTecla ? anteriorTecla(f, e) : false;
  };

  /* ---------------------------------------------------------------- grip: arrastar textos e blocos */
  let arrasto = null;
  window.addEventListener("mousedown", (e) => {
    if (e.target !== cv || e.button !== 0 || e.shiftKey || e.ctrlKey || !N.emCad() || N.ferr() !== "selecionar") return;
    const ids = N.selecao(); if (ids.length !== 1) return;
    const o = N.insPorId(ids[0]) || N.txtPorId(ids[0]); if (!o) return;
    const r = cv.getBoundingClientRect(), [x, y] = N.paraEcra(o.pos[0], o.pos[1]);
    if (Math.hypot(x - (e.clientX - r.left), y - (e.clientY - r.top)) > 8) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const arr = lista(o), i = arr.indexOf(o); arr.splice(i, 1);   // fora da lista enquanto anda (senão o snap prendia-o a si mesmo)
    arrasto = { o, arr, i };
  }, true);
  window.addEventListener("mousemove", (e) => {
    if (!arrasto) return;
    const r = cv.getBoundingClientRect(), p = CAD.snap(e.clientX - r.left, e.clientY - r.top);
    arrasto.o.pos = [p.x, p.y, p.snap ? p.z : arrasto.o.pos[2] ?? 0]; window.desenharLeve?.();
  });
  window.addEventListener("mouseup", (e) => {
    if (!arrasto) return; e.stopImmediatePropagation();
    const { o, arr, i } = arrasto; arrasto = null; arr.splice(i, 0, o);
    N.gravar(); N.escolher([o.id]); mensagem(o.bloco ? IDIOMA.t("Bloco mudado de sítio.") : IDIOMA.t("Texto mudado de sítio."));
  }, true);
  const sobreAntes = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = (...a) => {
    sobreAntes?.(...a);
    if (arrasto) tracejar([arrasto.o]);
    if (N.emCad() && N.ferr() === "selecionar" && !arrasto) {   // o grip do texto/bloco selecionado
      const ids = N.selecao(), o = ids.length === 1 && (N.insPorId(ids[0]) || N.txtPorId(ids[0]));
      if (o) { const ctx = N.ctx(), [x, y] = N.paraEcra(o.pos[0], o.pos[1]); ctx.save(); ctx.fillStyle = "#4c9dff"; ctx.strokeStyle = "#12161a"; ctx.fillRect(x - 4, y - 4, 8, 8); ctx.strokeRect(x - 4, y - 4, 8, 8); ctx.restore(); }
    }
  };
})();
