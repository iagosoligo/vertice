// topo_referencias.js — Gabinete: referências por baixo do desenho (fase 4 do Gabinete tipo CAD), como as XREF e as
// imagens raster do ZWCAD. Ficam ligadas ao ficheiro original (o projeto guarda o caminho em desenho.referencias):
//   - imagens (GeoTIFF, JPG/PNG com .jgw/.pgw…) e PDF (1.ª página ou a escolhida): com georreferência ficam no sítio;
//     sem ela aparecem à vista e colocam-se por 2 pontos (origem na imagem → destino com o snap do CAD, duas vezes:
//     move, roda e põe à escala); opacidade; por baixo do desenho e da ortofoto (por cima do satélite);
//   - DXF: as linhas e os textos (num tom só ou com as cores das camadas, esbatidos), com snap (opcional) — não se
//     editam nem saem no DXF do projeto; "Recarregar" (e ao abrir o projeto) lê de novo se o ficheiro mudou.
// Servidor: referencias.py (/api/topo/ref/escolher, /ref/ler, /ref/imagem).
(function () {
  "use strict";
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

  /* ---------------------------------------------------------------- painel (janela flutuante) */
  const css = document.createElement("style");
  css.textContent = `
  #ref-painel { position: fixed; z-index: 55; width: 360px; max-height: 70vh; overflow: auto; background: var(--fundo-2, #1c2126);
    border: 1px solid var(--linha, #3a4148); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.5); font-size: 12px; }
  #ref-painel header { display: flex; justify-content: space-between; align-items: center; padding: 8px 10px; border-bottom: 1px solid var(--linha, #3a4148); cursor: move; }
  #ref-painel header b { font-size: 13px; } #ref-painel .corpo { padding: 8px 10px; display: grid; gap: 8px; }
  #ref-painel .ref { border: 1px solid var(--linha, #3a4148); border-radius: 6px; padding: 6px 8px; display: grid; gap: 4px; }
  #ref-painel .ref .l1 { display: flex; gap: 6px; align-items: center; } #ref-painel .ref .l1 span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #ref-painel .ref small { color: var(--suave, #8a939b); } #ref-painel .ref .erro { color: #ff8a8a; }
  #ref-painel .ref .l2 { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; } #ref-painel .ref .l2 input[type=range] { flex: 1; min-width: 90px; }
  #ref-painel button { padding: 2px 7px; font-size: 11.5px; } #ref-painel .nota { color: var(--suave, #8a939b); margin: 0; }`;
  document.head.appendChild(css);
  let caixa = null;
  function abrirPainel() { if (caixa) { caixa.remove(); caixa = null; return; } caixa = document.createElement("div"); caixa.id = "ref-painel"; document.body.appendChild(caixa);
    const b = document.getElementById("ref-botao")?.getBoundingClientRect();
    caixa.style.left = `${Math.max(8, Math.min(innerWidth - 370, (b?.right ?? innerWidth - 20) - 360))}px`; caixa.style.top = `${(b?.bottom ?? 120) + 6}px`;
    painel(); }
  function painel() {
    if (!caixa) return;
    caixa.innerHTML = `<header><b>${IDIOMA.t("Referências")}</b><span><button id="ref-juntar" class="principal">${IDIOMA.t("+ Juntar…")}</button> <button id="ref-fechar" title="${IDIOMA.t("Fechar")}">✕</button></span></header>
      <div class="corpo">${refs.length ? refs.map((r) => { const d = dados.get(r.id) || {};
        const est = d.erro ? `<small class="erro">${esc(d.erro)}</small>` : r.tipo === "dxf" ? `<small>${d.cortado ? IDIOMA.t("DXF · {n} linhas (cortado)", { n: d.linhas?.length ?? "…" }) : IDIOMA.t("DXF · {n} linhas", { n: d.linhas?.length ?? "…" })}</small>`
          : `<small>${r.tipo === "pdf" ? `PDF${d.paginas > 1 ? IDIOMA.t(" · página {n} de {paginas}", { n: (r.pagina || 0) + 1, paginas: d.paginas }) : ""}` : IDIOMA.t("Imagem")} · ${r.georef ? "georreferenciada" : IDIOMA.t("colocada à mão")}${d.aviso ? " · " + esc(d.aviso) : ""}</small>`;
        return `<div class="ref" data-id="${r.id}"><div class="l1"><input type="checkbox" data-vis ${r.visivel ? "checked" : ""} title="${IDIOMA.t("Mostrar")}">
          <span title="${esc(r.caminho)}">${r.tipo === "dxf" ? "⬚" : "▣"} ${esc(r.nome)}</span>
          <button data-ir title="${IDIOMA.t("Enquadrar")}">◎</button><button data-rec title="${IDIOMA.t("Ler de novo o ficheiro")}">⟳</button><button data-x title="${IDIOMA.t("Tirar a referência (o ficheiro fica)")}">✕</button></div>${est}
          <div class="l2"><label style="margin:0">${IDIOMA.t("Opacidade")}</label><input type="range" data-op min="10" max="100" step="5" value="${r.opacidade ?? 80}">
          ${r.tipo === "dxf" ? `<label style="margin:0" title="${IDIOMA.t("Os snaps do CAD também apanham as linhas desta referência")}"><input type="checkbox" data-snap ${r.snap !== false ? "checked" : ""}> ${IDIOMA.t("snap")}</label>
            <label style="margin:0"><input type="checkbox" data-txt ${r.textos !== false ? "checked" : ""}> ${IDIOMA.t("textos")}</label>
            <label style="margin:0" title="${IDIOMA.t("Um tom só, ou as cores das camadas do DXF")}"><input type="checkbox" data-cores ${r.cor ? "" : "checked"}> ${IDIOMA.t("cores do DXF")}</label>`
          : `<button data-colocar title="${IDIOMA.t("Origem na imagem e destino no desenho, duas vezes: move, roda e põe à escala")}">${IDIOMA.t("Colocar por 2 pontos")}</button>
            ${d.paginas > 1 ? `<select data-pag>${Array.from({ length: d.paginas }, (_, i) => `<option value="${i}" ${i === (r.pagina || 0) ? "selected" : ""}>${IDIOMA.t("pág. {n}", { n: i + 1 })}</option>`).join("")}</select>` : ""}`}</div></div>`; }).join("")
        : `<p class="nota">${IDIOMA.t("Imagens (GeoTIFF, JPG/PNG com .jgw/.pgw…), PDF ou DXF por baixo do desenho, ligados ao ficheiro: quando ele muda, a referência acompanha (⟳ ou ao abrir o projeto). Não entram no DXF do projeto.")}</p>`}</div>`;
    const $ = (s) => caixa.querySelector(s);
    $("#ref-fechar").onclick = () => { caixa.remove(); caixa = null; };
    $("#ref-juntar").onclick = () => juntar();
    caixa.querySelectorAll(".ref").forEach((el) => {
      const r = refs.find((x) => x.id === el.dataset.id), q = (s) => el.querySelector(s);
      q("[data-vis]").onchange = (e) => { r.visivel = e.target.checked; gravar(); };
      q("[data-ir]").onclick = () => irPara(r.id);
      q("[data-rec]").onclick = async () => { mensagem(IDIOMA.t("A ler {nome}…", { nome: r.nome })); await carregar(r, true); mensagem(dados.get(r.id)?.erro ? `${r.nome}: ${dados.get(r.id).erro}` : IDIOMA.t("{nome} lida de novo.", { nome: r.nome })); };
      q("[data-x]").onclick = () => { if (confirm(IDIOMA.t("Tirar a referência {nome}? (o ficheiro não é apagado)", { nome: r.nome }))) tirar(r.id); };
      q("[data-op]").oninput = (e) => { r.opacidade = +e.target.value; desenhar(); };
      q("[data-op]").onchange = () => agendarGravacao?.();
      if (q("[data-snap]")) q("[data-snap]").onchange = (e) => { r.snap = e.target.checked; gravar(); };
      if (q("[data-txt]")) q("[data-txt]").onchange = (e) => { r.textos = e.target.checked; gravar(); };
      if (q("[data-cores]")) q("[data-cores]").onchange = (e) => { r.cor = e.target.checked ? "" : "#8a939b"; gravar(); };
      if (q("[data-colocar]")) q("[data-colocar]").onclick = () => comecarColocar(r.id);
      if (q("[data-pag]")) q("[data-pag]").onchange = async (e) => { r.pagina = +e.target.value; dados.get(r.id).img = null; await carregar(r, true); agendarGravacao?.(); };
    });
    // arrastar a janela pelo título
    const hd = caixa.querySelector("header");
    hd.onmousedown = (e) => { if (e.target.closest("button")) return; const x0 = e.clientX - caixa.offsetLeft, y0 = e.clientY - caixa.offsetTop;
      const mv = (ev) => { caixa.style.left = `${ev.clientX - x0}px`; caixa.style.top = `${ev.clientY - y0}px`; };
      const up = () => { removeEventListener("mousemove", mv); removeEventListener("mouseup", up); }; addEventListener("mousemove", mv); addEventListener("mouseup", up); };
  }
  function botao() {
    const bts = document.querySelector("#ferramentas .fita-vista .fita-bts");
    if (!bts || document.getElementById("ref-botao")) return;
    const b = document.createElement("button");
    b.type = "button"; b.id = "ref-botao"; b.title = IDIOMA.t("Referências: imagens, PDF e DXF por baixo do desenho (como as XREF)");
    b.innerHTML = `<svg class="fita-ic" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M3 5h10v10H3zM7 3h10v10M5 12l3-3 2 2 2-2"/></svg><span class="fita-nome" data-curto="Refs">${IDIOMA.t("Referências")}</span>`;
    b.onclick = abrirPainel;
    const zoom = document.getElementById("vista-zoom");
    if (zoom) zoom.after(b); else bts.prepend(b);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", botao); else botao();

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
    abrirPainel, recarregar: (id) => { const r = refs.find((x) => x.id === id); return r && carregar(r, true); },
    estado: () => refs.map(limpo),
    repor: (v) => { refs = structuredClone(v || []); for (const r of refs) if (!dados.has(r.id)) carregar(r, false); painel(); desenhar(); } };
})();
