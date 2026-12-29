// topo_referencias.js — Gabinete: referências por baixo do desenho (fase 4 do Gabinete tipo CAD), como as XREF e as
// imagens raster do ZWCAD. Ficam ligadas ao ficheiro original (o projeto guarda o caminho em desenho.referencias):
//   - imagens (GeoTIFF, JPG/PNG com .jgw/.pgw…) e PDF (1.ª página ou a escolhida): com georreferência ficam no sítio;
//     sem ela aparecem à vista e colocam-se por 2 pontos (origem na imagem → destino com o snap do CAD, duas vezes:
//     move, roda e põe à escala); opacidade; por baixo do desenho e da ortofoto (por cima do satélite);
//   - DXF: as linhas e os textos (num tom só ou com as cores das camadas, esbatidos), com snap (opcional) — não se
//     editam nem saem no DXF do projeto; "Recarregar" (e ao abrir o projeto) lê de novo se o ficheiro mudou.
// Tudo no separador Referências do Gabinete, com a ortofoto do projeto, a da nuvem e o satélite.
// Servidor: referencias.py (/api/topo/ref/escolher, /ref/ler, /ref/imagem).
(function () {
  "use strict";
  /* ---------------------------------------------------------------- estilo (também da ortofoto e do satélite) */
  const css = document.createElement("style");
  css.textContent = `
  #ref-painel .ref-lista { display: grid; gap: 8px; } #ref-painel .ref-lista:empty { display: none; }
  #ref-painel .ref { border: 1px solid var(--linha, #3a4148); border-radius: 6px; padding: 7px 9px; display: grid; gap: 5px; min-width: 0; font-size: 12px; }
  #ref-painel .ref[hidden] { display: none; }
  #ref-painel .ref label { margin: 0; font-size: 12px; }
  #ref-painel .ref input[type=checkbox] { width: auto; margin: 0; flex: none; }
  #ref-painel .ref .l1 { display: flex; gap: 7px; align-items: center; min-width: 0; } #ref-painel .ref .l1 > span, #ref-painel .ref .l1 > label { flex: 1; min-width: 0; overflow-wrap: anywhere; color: var(--texto); font-weight: 600; }
  #ref-painel .ref small { color: var(--suave, #8a939b); } #ref-painel .ref .erro { color: #ff8a8a; }
  #ref-painel .ref .l2 { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; } #ref-painel .ref .l2 input[type=range] { flex: 1; min-width: 90px; width: auto; }
  #ref-painel .ref .l2 button, #ref-painel .ref .l2 select { padding: 2px 7px; font-size: 11.5px; width: auto; height: auto; }
  #ref-plantas h2 { margin-top: 12px; }`;
  document.head.appendChild(css);
  if (typeof S === "undefined" || typeof cv === "undefined" || typeof CTX === "undefined" || !CTX?.projeto) return;
  const CG = window.CAD_GEO;
  let refs = [];          // o que se grava: { id, tipo, caminho, nome, visivel, opacidade, pagina?, M?, cor?, snap?, textos? }
  const dados = new Map();   // id → { img, largura, altura, linhas, textos, extensao, mtime, erro, aviso }
  const novoId = () => "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const escala = () => +((typeof REGRAS !== "undefined" && REGRAS?.config?.escala) || 500);
  const gravar = () => { agendarGravacao?.(); painel(); desenhar(); };

  /* ---------------------------------------------------------------- servidor */
  async function pedir(url, corpo) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok && !j.cancelado) throw Object.assign(new Error(j.erro || IDIOMA.t("erro {status}", { status: r.status })), { resposta: j });
    return j;
  }
  // imagem: transformação afim píxel → coordenadas absolutas [a, b, c, d, e, f]: E = a + b·px + c·py, N = d + e·px + f·py
  const aplicarM = (M, px, py) => [M[0] + M[1] * px + M[2] * py, M[3] + M[4] * px + M[5] * py];
  function posicaoInicial(r, info) {   // sem georreferência: no centro da vista, a 80 % da largura (o PDF à escala do papel)
    const w = info.largura, h = info.altura;
    let mpp = (0.8 * W() / S.cam.esc) / w;
    if (r.tipo === "pdf" && info.mm_por_pixel) mpp = (info.mm_por_pixel * escala()) / 1000;
    const cx = S.cam.cx + S.ox, cy = S.cam.cy + S.oy;
    return [cx - (w / 2) * mpp, mpp, 0, cy + (h / 2) * mpp, 0, -mpp];
  }
  async function carregar(r, forcar) {
    const d = dados.get(r.id) || {}; dados.set(r.id, d);
    try {
      const info = await pedir("/api/topo/ref/ler", { projeto: CTX.projeto, caminho: r.caminho, pagina: r.pagina || 0 });
      if (!forcar && d.mtime === info.mtime && (d.img || d.linhas)) return;
      Object.assign(d, { erro: null, aviso: info.aviso || "", mtime: info.mtime });
      r.nome = info.nome;
      if (r.tipo === "dxf") {
        d.linhas = (info.linhas || []).map((l, i) => {
          const pts = l.pts.map((q) => [q[0] - S.ox, q[1] - S.oy, q[2] ?? 0]);
          const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
          return { id: `ref:${r.id}:${i}`, camada: l.camada, pts, fechada: !!l.fechada, ref: r.id,
                   caixa: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
        });
        d.textos = (info.textos || []).map((t) => ({ ...t, pos: [t.pos[0] - S.ox, t.pos[1] - S.oy] }));
        d.cores = Object.fromEntries((info.camadas || []).map((c) => [c.nome, c.cor]));
        d.extensao = info.extensao; d.cortado = info.cortado;
      } else {
        d.largura = info.largura; d.altura = info.altura; d.paginas = info.paginas;
        d.original = r.tipo === "imagem" && !info.aviso ? [info.largura_original, info.altura_original] : null; d.det = null; d.pedido = "";
        if (!r.M) { r.M = info.georef || posicaoInicial(r, info); r.georef = !!info.georef; agendarGravacao?.(); }
        const img = new Image();
        img.onload = () => { d.img = img; desenhar(); };
        img.src = `/api/topo/ref/imagem?projeto=${encodeURIComponent(CTX.projeto)}&ficheiro=${encodeURIComponent(info.ficheiro)}&v=${info.mtime}`;
      }
    } catch (e) {
      d.erro = e.message; if (e.resposta?.falta) d.falta = true;
    }
    painel(); desenhar();
  }
  async function juntar() {
    mensagem(IDIOMA.t("Escolha a imagem, o PDF ou o DXF (a janela do Windows pode ficar por trás)."));
    try {
      const pasta = refs.length ? refs.at(-1).caminho.replace(/[\\/][^\\/]*$/, "") : "";
      const info = await pedir("/api/topo/ref/escolher", { projeto: CTX.projeto, pasta });
      if (info.cancelado) { mensagem(IDIOMA.t("Nada escolhido.")); return null; }
      return await juntarInfo(info);
    } catch (e) { mensagem(IDIOMA.t("Não foi possível juntar a referência: ") + e.message, true); return null; }
  }
  async function juntarCaminho(caminho) {   // também para os testes
    const info = await pedir("/api/topo/ref/ler", { projeto: CTX.projeto, caminho });
    return juntarInfo(info);
  }
  async function juntarInfo(info) {
    const r = { id: novoId(), tipo: info.tipo, caminho: info.caminho, nome: info.nome, visivel: true,
                opacidade: info.tipo === "dxf" ? 60 : 80, ...(info.tipo === "dxf" ? { cor: "#8a939b", snap: true, textos: true } : {}) };
    refs.push(r);
    await carregar(r, true);
    const d = dados.get(r.id);
    if (r.tipo === "dxf") mensagem(d?.cortado ? IDIOMA.t("Referência {nome}: {n} linhas (cortado: o desenho é muito grande).", { nome: r.nome, n: d?.linhas?.length || 0 }) : IDIOMA.t("Referência {nome}: {n} linhas.", { nome: r.nome, n: d?.linhas?.length || 0 }));
    else mensagem(r.georef ? IDIOMA.t("Referência {nome}: georreferenciada.", { nome: r.nome }) + (d?.aviso ? " " + d.aviso : "")
                           : IDIOMA.t("Referência {nome}: sem georreferência, ficou à vista. Use \"Colocar por 2 pontos\" no painel das referências.", { nome: r.nome }));
    gravar(); return r;
  }
  function tirar(id) { refs = refs.filter((r) => r.id !== id); dados.delete(id); gravar(); }

  /* ---------------------------------------------------------------- desenhar */
  // imagens: no ecrã, a cada pintura, por cima do satélite e por baixo da ortofoto e do desenho
  // De perto, o PNG reduzido (4096 px) não chega: pede-se ao ficheiro só o bocado à vista, com a resolução do ecrã.
  // esc: píxeis do ecrã por píxel do PNG. O bocado (d.det) fica em píxeis do PNG, por cima dele.
  function pormenor(r, d, esc) {
    if (!d.original || d.original[0] <= d.largura * 1.05) return;
    if (esc <= 1.05) { d.det = null; d.pedido = ""; return; }
    const [a, b, c, e, f, g] = r.M, det = b * g - c * f; if (!det) return;
    const q = [[0, 0], [W(), 0], [0, H()], [W(), H()]].map(([x, y]) => { const m = paraMundo(x, y), u = m[0] + S.ox - a, v = m[1] + S.oy - e; return [(g * u - c * v) / det, (b * v - f * u) / det]; });
    const lim = (i, n) => [Math.max(0, Math.min(...q.map((p) => p[i]))), Math.min(n, Math.max(...q.map((p) => p[i])))];
    const [x0, x1] = lim(0, d.largura), [y0, y1] = lim(1, d.altura); if (x1 <= x0 || y1 <= y0) return;
    const D = d.det, util = Math.min(esc, d.original[0] / d.largura);
    if (D && D.x <= x0 && D.y <= y0 && D.x + D.w >= x1 && D.y + D.h >= y1 && D.esc >= util * 0.7) return;
    clearTimeout(d.espera);
    d.espera = setTimeout(async () => {
      const mx = (x1 - x0) * 0.2, my = (y1 - y0) * 0.2, kx = d.original[0] / d.largura, ky = d.original[1] / d.altura;
      const X0 = Math.floor(Math.max(0, x0 - mx) * kx), X1 = Math.ceil(Math.min(d.largura, x1 + mx) * kx), Y0 = Math.floor(Math.max(0, y0 - my) * ky), Y1 = Math.ceil(Math.min(d.altura, y1 + my) * ky);
      const k = Math.min(util / kx, 4096 / (X1 - X0), 4096 / (Y1 - Y0)), chave = [X0, Y0, X1, Y1, k].join();
      if (d.pedido === chave) return;
      d.pedido = chave;
      try {
        const v = await pedir("/api/topo/ref/recorte", { projeto: CTX.projeto, caminho: r.caminho, janela: [X0, Y0, X1, Y1], largura: Math.ceil((X1 - X0) * k), altura: Math.ceil((Y1 - Y0) * k) });
        const img = new Image();
        img.onload = () => { if (d.pedido !== chave) return; d.det = { img, x: X0 / kx, y: Y0 / ky, w: (X1 - X0) / kx, h: (Y1 - Y0) / ky, esc: k * kx }; desenhar(); };
        img.src = v.img;
      } catch (_) { d.original = null; }          // fica a imagem reduzida
    }, 200);
  }
  const fundoAntes = window.desenharFundoSatelite;
  window.desenharFundoSatelite = (c) => {
    fundoAntes?.(c);
    const base = c.getTransform();
    for (const r of refs) {
      const d = dados.get(r.id);
      if (r.tipo === "dxf" || !r.visivel || !d?.img || !r.M) continue;
      const ec = (px, py) => { const [E, N] = aplicarM(r.M, px, py); return paraEcra(E - S.ox, N - S.oy); };
      const a = ec(0, 0), b = ec(1, 0), e = ec(0, 1);
      c.save(); c.globalAlpha = (r.opacidade ?? 80) / 100;
      c.setTransform(base.multiply(new DOMMatrix([b[0] - a[0], b[1] - a[1], e[0] - a[0], e[1] - a[1], a[0], a[1]])));
      c.imageSmoothingQuality = "high";
      c.drawImage(d.img, 0, 0);
      if (d.det) c.drawImage(d.det.img, d.det.x, d.det.y, d.det.w, d.det.h);
      pormenor(r, d, Math.hypot(b[0] - a[0], b[1] - a[1]) * (window.devicePixelRatio || 1));
      c.setTransform(base); c.restore();
    }
  };
  // DXF: na imagem de base (por baixo de tudo o resto)
  const sobreAntes = window.desenharSobreposicoes;
  window.desenharSobreposicoes = (vx0, vy0, vx1, vy1) => {
    for (const r of refs) {
      const d = dados.get(r.id);
      if (r.tipo !== "dxf" || !r.visivel || !d?.linhas) continue;
      ctx.save(); ctx.globalAlpha = (r.opacidade ?? 60) / 100; ctx.lineWidth = 1;
      const porCor = new Map();
      for (const l of d.linhas) {
        const k = l.caixa; if (k[2] < vx0 || k[0] > vx1 || k[3] < vy0 || k[1] > vy1) continue;
        const cor = r.cor || d.cores?.[l.camada] || "#8a939b";
        if (!porCor.has(cor)) porCor.set(cor, []); porCor.get(cor).push(l);
      }
      for (const [cor, ls] of porCor) {
        ctx.strokeStyle = cor; ctx.beginPath();
        for (const l of ls) { l.pts.forEach((q, i) => { const [x, y] = paraEcra(q[0], q[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); if (l.fechada) ctx.closePath(); }
        ctx.stroke();
      }
      if (r.textos !== false && d.textos?.length) {
        ctx.fillStyle = r.cor || "#8a939b"; ctx.textBaseline = "alphabetic";
        for (const t of d.textos) {
          const px = (+t.altura_m || +t.altura || 1) * S.cam.esc; if (px < 4 || t.pos[0] < vx0 || t.pos[0] > vx1 || t.pos[1] < vy0 || t.pos[1] > vy1) continue;
          const [x, y] = paraEcra(t.pos[0], t.pos[1]);
          ctx.save(); ctx.translate(x, y); ctx.rotate((-(+t.rot || 0) * Math.PI) / 180); ctx.font = `${px * 1.2}px Segoe UI, Arial`;
          String(t.texto || "").split("\n").forEach((ln, i) => ctx.fillText(ln, 0, i * px * 1.5)); ctx.restore();
        }
      }
      ctx.restore();
    }
    sobreAntes?.(vx0, vy0, vx1, vy1);
  };

  /* ---------------------------------------------------------------- colocar por 2 pontos */
  let colocar = null;   // { r, pts: [s1, d1, s2, d2] (absolutos) }
  const PASSOS = [IDIOMA.t("1.º ponto na imagem"), IDIOMA.t("onde fica esse ponto (com snap)"), IDIOMA.t("2.º ponto na imagem"), IDIOMA.t("onde fica o 2.º ponto (com snap)")];
  function comecarColocar(id) {
    const r = refs.find((x) => x.id === id); if (!r || r.tipo === "dxf") return;
    colocar = { r, pts: [] }; cv.style.cursor = "crosshair";
    mensagem(IDIOMA.t("Colocar {nome}: clique o {PASSOS}. Enter depois do 1.º par só move; Esc cancela.", { nome: r.nome, PASSOS: PASSOS[0] })); desenharLeve();
  }
  function aplicarColocar() {
    const { r, pts } = colocar; colocar = null; cv.style.cursor = "";
    if (pts.length < 2) { mensagem(IDIOMA.t("Colocação cancelada.")); desenharLeve(); return; }
    const [s1, d1, s2, d2] = pts;
    const { f, rot, k } = CG.alinhamento(s1, d1, s2, d2, true);
    const P0 = f(aplicarM(r.M, 0, 0)), Px = f(aplicarM(r.M, 1, 0)), Py = f(aplicarM(r.M, 0, 1));
    r.M = [P0[0], Px[0] - P0[0], Py[0] - P0[0], P0[1], Px[1] - P0[1], Py[1] - P0[1]];
    r.georef = false;
    gravar(); mensagem(s2 ? IDIOMA.t("{nome} colocada: rodou {r}° e escala × {k}.", { nome: r.nome, r: IDIOMA.num(rot, 3), k: IDIOMA.num(k, 4) }) : IDIOMA.t("{nome} colocada (só movida).", { nome: r.nome }));
  }
  window.addEventListener("mousedown", (e) => {
    if (!colocar || e.button !== 0 || e.target !== cv) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const R = cv.getBoundingClientRect(), sx = e.clientX - R.left, sy = e.clientY - R.top;
    const destino = colocar.pts.length % 2 === 1;
    const p = destino && window.CAD?.snap ? window.CAD.snap(sx, sy) : null;
    const [x, y] = p ? [p.x, p.y] : paraMundo(sx, sy);
    colocar.pts.push([x + S.ox, y + S.oy]);
    if (colocar.pts.length >= 4) { aplicarColocar(); return; }
    mensagem(IDIOMA.t("Colocar {nome}: clique {passo}.", { nome: colocar.r.nome, passo: PASSOS[colocar.pts.length] }) + (colocar.pts.length === 2 ? " " + IDIOMA.t("(Enter: só mover)") : "")); desenharLeve();
  }, true);
  ["mouseup", "click", "dblclick"].forEach((t) => window.addEventListener(t, (e) => { if (colocar && e.target === cv) e.stopImmediatePropagation(); }, true));
  window.addEventListener("keydown", (e) => {
    if (!colocar) return;
    if (e.key === "Escape") { e.stopImmediatePropagation(); e.preventDefault(); colocar = null; cv.style.cursor = ""; mensagem(IDIOMA.t("Colocação cancelada.")); desenharLeve(); }
    else if (e.key === "Enter" && colocar.pts.length === 2) { e.stopImmediatePropagation(); e.preventDefault(); aplicarColocar(); }
  }, true);
  const sobre2 = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = () => {
    sobre2?.();
    if (!colocar) return;
    ctx.save(); ctx.lineWidth = 1.5;
    colocar.pts.forEach((q, i) => {
      const [x, y] = paraEcra(q[0] - S.ox, q[1] - S.oy);
      ctx.strokeStyle = i % 2 ? "#4caf50" : "#f2c200"; ctx.strokeRect(x - 5, y - 5, 10, 10);
      ctx.fillStyle = ctx.strokeStyle; ctx.font = "11px Segoe UI, Arial"; ctx.fillText(`${i % 2 ? "D" : "O"}${(i >> 1) + 1}`, x + 7, y - 7);
      if (i % 2) { const [ax, ay] = paraEcra(colocar.pts[i - 1][0] - S.ox, colocar.pts[i - 1][1] - S.oy); ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]); }
    });
    ctx.restore();
  };

  /* ---------------------------------------------------------------- snap nas linhas dos DXF de referência (topo_cad.js) */
  // (só as que passam perto do cursor: x, y e o raio em metros, para o snap não ficar lento com DXF grandes)
  const linhasSnap = (x, y, raio = 0) => refs.filter((r) => r.tipo === "dxf" && r.visivel && r.snap !== false)
    .flatMap((r) => (dados.get(r.id)?.linhas || []).filter((l) => x == null || (l.caixa[0] - raio <= x && x <= l.caixa[2] + raio && l.caixa[1] - raio <= y && y <= l.caixa[3] + raio)));

  /* ---------------------------------------------------------------- enquadrar */
  function extensao(r) {
    const d = dados.get(r.id);
    if (r.tipo === "dxf") return d?.extensao ? [d.extensao[0] - S.ox, d.extensao[1] - S.oy, d.extensao[2] - S.ox, d.extensao[3] - S.oy] : null;
    if (!r.M || !d?.largura) return null;
    const c = [[0, 0], [d.largura, 0], [0, d.altura], [d.largura, d.altura]].map(([a, b]) => aplicarM(r.M, a, b));
    const xs = c.map((q) => q[0] - S.ox), ys = c.map((q) => q[1] - S.oy);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  function irPara(id) {
    const r = refs.find((x) => x.id === id), e = r && extensao(r); if (!e) return;
    S.cam.cx = (e[0] + e[2]) / 2; S.cam.cy = (e[1] + e[3]) / 2;
    S.cam.esc = 0.9 * Math.min(W() / Math.max(e[2] - e[0], 1e-3), H() / Math.max(e[3] - e[1], 1e-3)); desenhar();
  }

  /* ---------------------------------------------------------------- plantas da nuvem (planta_nuvem.py) */
  let plantas = null;     // a lista, com o separador aberto
  async function verPlantas() {
    try { plantas = (await pedir("/api/planta/lista", { projeto: CTX.projeto })).plantas; painel(); }
    catch (e) { mensagem(e.message, true); }
  }
  async function juntarPlanta(p) {
    const ja = refs.find((r) => r.caminho.toLowerCase() === p.caminho.toLowerCase());
    try { const r = ja || await juntarCaminho(p.caminho); irPara(r.id); }
    catch (e) { mensagem(IDIOMA.t("Não foi possível juntar a referência: ") + e.message, true); }
  }
  async function importarParedes(p) {
    try {
      const r = await pedir("/api/planta/linhas", { projeto: CTX.projeto, nome: p.nome });
      window.NAVEGACAO?.irSub("desenho", "cad");
      window.CAD.importarDados(p.nome, r);
      mensagem(p.tipo === "terreno" ? IDIOMA.t("Linhas prontas a importar. Confira as camadas no painel do CAD e carregue em Importar.")
        : IDIOMA.t("Paredes prontas a importar. Confira a camada no painel do CAD e carregue em Importar."));
    } catch (e) { mensagem(e.message, true); }
  }
  const noDesenho = (p) => refs.some((r) => r.caminho.toLowerCase() === p.caminho.toLowerCase());
  const botaoImagem = (p) => noDesenho(p) ? `<small>✓ ${IDIOMA.t("No desenho")}</small>` : `<button data-imagem>${IDIOMA.t("Acrescentar a imagem")}</button>`;
  const APAGAR = `<button data-apagar title="${IDIOMA.t("Apagar do disco a imagem e o DXF")}">${IDIOMA.t("Apagar…")}</button>`;
  const emCm = (v) => { const x = +(v * 100).toFixed(2); return IDIOMA.num(x, (String(x).split(".")[1] || "").length); };
  const tamanho = (p) => p.mb >= 1000 ? ` · ${IDIOMA.num(p.mb / 1000, 1)} GB` : p.mb ? ` · ${IDIOMA.num(p.mb, p.mb < 10 ? 1 : 0)} MB` : "";
  async function apagarPlanta(p) {
    const igual = (c) => (c || "").toLowerCase() === p.caminho.toLowerCase(), doProjeto = igual(ORTO.info?.caminho), tam = tamanho(p).slice(3) || "0 MB";
    if (!confirm((noDesenho(p) || doProjeto ? IDIOMA.t("Apagar os ficheiros de {nome} ({tam})? A imagem sai também do desenho; as linhas já importadas ficam.", { nome: p.nome, tam })
      : IDIOMA.t("Apagar os ficheiros de {nome} ({tam})?", { nome: p.nome, tam })) + "\n\n" + IDIOMA.t("Vão para a Reciclagem do Windows. Se a pasta estiver numa drive de rede, ou se não couberem lá, ficam apagados de vez."))) return;
    try {
      const r = await pedir("/api/planta/apagar", { projeto: CTX.projeto, nome: p.nome });
      for (const x of refs.filter((v) => igual(v.caminho))) tirar(x.id);
      window.ORTO_NUVEM?.esquecer(p.nome);
      if (doProjeto) await el("btn-orto-tirar").onclick();
      mensagem(r.outros ? IDIOMA.t("{nome} apagada. A pasta ficou, porque tem lá outros ficheiros.", { nome: p.nome }) : IDIOMA.t("{nome} apagada.", { nome: p.nome }));
    } catch (e) { mensagem(e.message, true); }
    verPlantas();
  }
  function quadroPlantas() {
    if (!plantas.length) return `<p class="nota">${IDIOMA.t("Ainda não há nenhuma. Faça uma ortofoto em Da nuvem…, ou uma planta no Visualizador, em Corte horizontal → Planta para o CAD.")}</p>`;
    const terreno = (p, i) => `<div class="ref" data-planta="${i}"><div class="l1"><span title="${esc(p.caminho)}">${esc(p.nome)}</span></div>
      <small>${IDIOMA.t("Ortofoto da nuvem · píxel {d} cm", { d: emCm(p.pixel) })} · ${IDIOMA.dataHora(new Date(p.criada))}${tamanho(p)}</small>
      <div class="l2">${botaoImagem(p)}${p.paredes ? `<button data-paredes>${p.paredes === 1 ? IDIOMA.t("Importar 1 linha") : IDIOMA.t("Importar as {n} linhas", { n: p.paredes })}</button>` : ""}<button data-pasta>${IDIOMA.t("Abrir a pasta")}</button>${APAGAR}</div></div>`;
    const que = (p) => p.tipo === "fachada" ? IDIOMA.t("Fachada") : IDIOMA.t("Corte vertical");
    return plantas.map((p, i) => p.tipo === "terreno" ? terreno(p, i) : p.tipo === "fachada" || p.tipo === "corte" ? `<div class="ref" data-planta="${i}"><div class="l1"><span title="${esc(p.caminho)}">${esc(p.nome)}</span></div>
      <small>${que(p)} · ${IDIOMA.t("cotas {de} a {ate}", { de: IDIOMA.num(p.de, 2), ate: IDIOMA.num(p.ate, 2) })} · ${IDIOMA.dataHora(new Date(p.criada))}${tamanho(p)}</small>
      <small>${IDIOMA.t("Está deitada no plano (distância e cota), por isso não entra no mapa: abra o DXF no CAD.")}</small>
      <div class="l2"><button data-pasta>${IDIOMA.t("Abrir a pasta")}</button>${APAGAR}</div></div>` : `<div class="ref" data-planta="${i}"><div class="l1"><span title="${esc(p.caminho)}">${esc(p.nome)}</span></div>
      <small>${p.modo === "terreno" ? IDIOMA.t("{de} a {ate} m acima do chão", { de: IDIOMA.num(p.de, 2), ate: IDIOMA.num(p.ate, 2) }) : IDIOMA.t("cotas {de} a {ate}", { de: IDIOMA.num(p.de, 2), ate: IDIOMA.num(p.ate, 2) })} · ${IDIOMA.dataHora(new Date(p.criada))}${tamanho(p)}</small>
      <div class="l2">${botaoImagem(p)}${p.paredes ? `<button data-paredes>${p.paredes === 1 ? IDIOMA.t("Importar 1 parede") : IDIOMA.t("Importar as paredes ({n} linhas)", { n: p.paredes })}</button>` : ""}${APAGAR}</div></div>`).join("");
  }

  /* ---------------------------------------------------------------- painel (separador Referências) */
  // A lista segue a ordem do desenho, de cima para baixo: os DXF, a ortofoto do projeto (topo.html), as imagens e os PDF
  // (a última do array é a de cima) e o satélite (topo_satelite.js).
  const el = (id) => document.getElementById(id);
  const imagens = () => refs.filter((r) => r.tipo !== "dxf");
  function mover(id, passo) {      // passo 1: para cima das outras imagens; -1: para baixo
    const im = imagens(), i = im.findIndex((r) => r.id === id), outra = im[i + passo]; if (i < 0 || !outra) return;
    const a = refs.indexOf(im[i]), b = refs.indexOf(outra); [refs[a], refs[b]] = [refs[b], refs[a]]; gravar();
  }
  const juntarBt = document.createElement("button");
  juntarBt.id = "ref-juntar"; juntarBt.className = "principal"; juntarBt.textContent = IDIOMA.t("+ Acrescentar…");
  juntarBt.title = IDIOMA.t("Acrescentar uma imagem, um PDF ou um DXF por baixo do desenho"); juntarBt.onclick = () => juntar();
  el("ref-botoes").prepend(juntarBt);
  const feitas = document.createElement("div"); feitas.id = "ref-plantas"; el("ref-da-nuvem").append(feitas);
  const abrirPainel = () => window.NAVEGACAO?.irSub("referencias", "lista");
  function cartao(r) {
    const d = dados.get(r.id) || {}, im = imagens(), k = im.indexOf(r);
    const est = d.erro ? `<small class="erro">${esc(d.erro)}</small>` : r.tipo === "dxf" ? `<small>${d.cortado ? IDIOMA.t("DXF · {n} linhas (cortado)", { n: d.linhas?.length ?? "…" }) : IDIOMA.t("DXF · {n} linhas", { n: d.linhas?.length ?? "…" })}</small>`
      : `<small>${r.tipo === "pdf" ? `PDF${d.paginas > 1 ? IDIOMA.t(" · página {n} de {paginas}", { n: (r.pagina || 0) + 1, paginas: d.paginas }) : ""}` : IDIOMA.t("Imagem")} · ${r.georef ? IDIOMA.t("georreferenciada") : IDIOMA.t("colocada à mão")}${d.aviso ? " · " + esc(d.aviso) : ""}</small>`;
    return `<div class="ref" data-id="${r.id}"><div class="l1"><input type="checkbox" data-vis ${r.visivel ? "checked" : ""} title="${IDIOMA.t("Mostrar")}">
        <span title="${esc(r.caminho)}">${esc(r.nome)}</span></div>${est}
      <div class="l2"><label>${IDIOMA.t("Opacidade")}</label><input type="range" data-op min="10" max="100" step="5" value="${r.opacidade ?? 80}"></div>
      ${r.tipo === "dxf" ? `<div class="l2"><label title="${IDIOMA.t("Os snaps do CAD também apanham as linhas desta referência")}"><input type="checkbox" data-snap ${r.snap !== false ? "checked" : ""}> ${IDIOMA.t("snap")}</label>
        <label><input type="checkbox" data-txt ${r.textos !== false ? "checked" : ""}> ${IDIOMA.t("textos")}</label>
        <label title="${IDIOMA.t("Um tom só, ou as cores das camadas do DXF")}"><input type="checkbox" data-cores ${r.cor ? "" : "checked"}> ${IDIOMA.t("cores do DXF")}</label></div>` : ""}
      <div class="l2"><button data-ir title="${IDIOMA.t("Enquadrar")}">◎</button><button data-rec title="${IDIOMA.t("Ler de novo o ficheiro")}">⟳</button>
        ${r.tipo === "dxf" || im.length < 2 ? "" : `<button data-cima title="${IDIOMA.t("Pôr por cima da imagem anterior da lista")}" ${k === im.length - 1 ? "disabled" : ""}>▲</button><button data-baixo title="${IDIOMA.t("Pôr por baixo da imagem seguinte da lista")}" ${k === 0 ? "disabled" : ""}>▼</button>`}
        ${r.tipo === "dxf" ? "" : `<button data-colocar title="${IDIOMA.t("Origem na imagem e destino no desenho, duas vezes: move, roda e põe à escala")}">${IDIOMA.t("Colocar por 2 pontos")}</button>`}
        ${d.paginas > 1 ? `<select data-pag>${Array.from({ length: d.paginas }, (_, i) => `<option value="${i}" ${i === (r.pagina || 0) ? "selected" : ""}>${IDIOMA.t("pág. {n}", { n: i + 1 })}</option>`).join("")}</select>` : ""}
        <button data-x title="${IDIOMA.t("Tirar a referência (o ficheiro fica)")}">${IDIOMA.t("Tirar")}</button></div></div>`;
  }
  function painel() {
    el("ref-dxf").innerHTML = refs.filter((r) => r.tipo === "dxf").map(cartao).join("");
    el("ref-imagens").innerHTML = imagens().reverse().map(cartao).join("");
    el("ref-vazio").hidden = refs.length > 0;
    feitas.innerHTML = plantas ? `<h2>${IDIOMA.t("Feitas da nuvem")}</h2><div class="ref-lista">${quadroPlantas()}</div>` : "";
    feitas.querySelectorAll("[data-planta]").forEach((c) => {
      const p = plantas[+c.dataset.planta];
      const im = c.querySelector("[data-imagem]"); if (im) im.onclick = () => juntarPlanta(p);
      const pa = c.querySelector("[data-pasta]"); if (pa) pa.onclick = () => pedir("/api/planta/pasta", { projeto: CTX.projeto, nome: p.nome }).catch((e) => mensagem(e.message, true));
      const b = c.querySelector("[data-paredes]"); if (b) b.onclick = () => importarParedes(p);
      c.querySelector("[data-apagar]").onclick = () => apagarPlanta(p);
    });
    el("ref-painel").querySelectorAll(".ref[data-id]").forEach((c) => {
      const r = refs.find((x) => x.id === c.dataset.id), q = (s) => c.querySelector(s);
      q("[data-vis]").onchange = (e) => { r.visivel = e.target.checked; gravar(); };
      q("[data-ir]").onclick = () => irPara(r.id);
      q("[data-rec]").onclick = async () => { mensagem(IDIOMA.t("A ler {nome}…", { nome: r.nome })); await carregar(r, true); mensagem(dados.get(r.id)?.erro ? `${r.nome}: ${dados.get(r.id).erro}` : IDIOMA.t("{nome} lida de novo.", { nome: r.nome })); };
      q("[data-x]").onclick = () => window.HISTORICO.apagar(IDIOMA.t("Referência {nome} tirada; o ficheiro fica.", { nome: r.nome }), () => tirar(r.id));
      q("[data-op]").oninput = (e) => { r.opacidade = +e.target.value; desenhar(); };
      q("[data-op]").onchange = () => agendarGravacao?.();
      if (q("[data-cima]")) { q("[data-cima]").onclick = () => mover(r.id, 1); q("[data-baixo]").onclick = () => mover(r.id, -1); }
      if (q("[data-snap]")) q("[data-snap]").onchange = (e) => { r.snap = e.target.checked; gravar(); };
      if (q("[data-txt]")) q("[data-txt]").onchange = (e) => { r.textos = e.target.checked; gravar(); };
      if (q("[data-cores]")) q("[data-cores]").onchange = (e) => { r.cor = e.target.checked ? "" : "#8a939b"; gravar(); };
      if (q("[data-colocar]")) q("[data-colocar]").onclick = () => comecarColocar(r.id);
      if (q("[data-pag]")) q("[data-pag]").onchange = async (e) => { r.pagina = +e.target.value; dados.get(r.id).img = null; await carregar(r, true); agendarGravacao?.(); };
    });
    window.OBJETOS?.atualizar?.();
  }
  // as plantas e ortofotos feitas da nuvem leem-se ao abrir o separador e ao voltar à janela (fazem-se também no Visualizador)
  const aberto = () => !el("ref-painel").hidden;
  document.querySelector("#lateral .rail")?.addEventListener("subaba", (e) => { if (e.detail === "referencias") verPlantas(); });
  window.addEventListener("focus", () => { if (aberto()) verPlantas(); });
  if (aberto()) verPlantas();
  painel();

  /* ---------------------------------------------------------------- gravar e carregar */
  const limpo = (r) => { const { id, tipo, caminho, nome, visivel, opacidade, pagina, M, georef, cor, snap, textos } = r;
    return { id, tipo, caminho, nome, visivel, opacidade, pagina, M, georef, cor, snap, textos }; };
  const dadosAntes = window.dadosSuperficie;
  window.dadosSuperficie = () => { const d = dadosAntes(); d.desenho = { ...(d.desenho || {}), referencias: refs.map(limpo) }; return d; };
  const carregarAntes = window.carregarSuperficie;
  window.carregarSuperficie = (d) => {
    carregarAntes(d);
    refs = Array.isArray(d?.desenho?.referencias) ? d.desenho.referencias.filter((r) => r && r.caminho) : [];
    for (const id of [...dados.keys()]) if (!refs.some((r) => r.id === id)) dados.delete(id);
    for (const r of refs) carregar(r, false);
    painel();
  };

  window.REFERENCIAS = { juntar, juntarCaminho, tirar, lista: () => refs, dados: (id) => dados.get(id), linhasSnap, comecarColocar, irPara,
    juntarPlanta, importarPlanta: importarParedes, verPlantas, mover, atualizar: painel,
    abrirPainel, recarregar: (id) => { const r = refs.find((x) => x.id === id); return r && carregar(r, true); },
    estado: () => refs.map(limpo),
    repor: (v) => { refs = structuredClone(v || []); for (const r of refs) if (!dados.has(r.id)) carregar(r, false); painel(); desenhar(); } };
})();
