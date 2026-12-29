// topo_zona_nuvem.js — Gabinete → Superfícies → "Superfície de uma zona da nuvem…"
// A zona é um polígono desenhado no mapa ou uma polilinha fechada do CAD. Pede ao servidor os keypoints das nuvens
// do projeto só dentro dela (keypoints.py --zona) e, quando acabam, cria uma superfície nova com eles e abre-a.
(function () {
  "use strict";
  if (typeof CTX === "undefined" || !CTX?.projeto) return;

  let pol = null, rato = null;          // polígono a desenhar (coordenadas locais)
  let zona = null;                       // polígono escolhido (locais)
  let seguir = null, aGerar = null;      // trabalho em curso: { nome, slug, tol, classes }
  let nuvens = null;

  const slug = (t) => String(t || "zona").replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "zona";
  const dentroPol = (x, y, P) => { let d = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d; } return d; };
  const area = (P) => Math.abs(P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

  /* ------------------------------------------------------------ cartão */
  const css = document.createElement("style");
  css.textContent = `
  #zn-cartao { position: fixed; right: 16px; bottom: 16px; width: 300px; z-index: 50; background: var(--superficie, #242a30);
    border: 1px solid var(--destaque, #f2c200); border-radius: 8px; padding: 10px 12px; box-shadow: 0 6px 24px #0008; font-size: 12px; }
  #zn-cartao h3 { margin: 0 0 6px; font-size: 13px; }
  #zn-cartao label { display: block; margin: 6px 0 0; color: var(--suave, #aab2ba); }
  #zn-cartao label input, #zn-cartao label select { width: 100%; box-sizing: border-box; margin-top: 2px; }
  #zn-cartao .zn-grade { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 8px; }
  #zn-cartao .zn-ajuda { color: var(--suave, #8b949c); margin: 6px 0 0; }
  #zn-cartao .zn-estado { margin: 6px 0 0; white-space: pre-wrap; color: var(--destaque, #f2c200); }
  #zn-cartao .zn-estado.erro { color: #ff6b6b; }
  #zn-cartao .zn-estado:empty { display: none; }
  #zn-cartao .zn-fechar { position: absolute; top: 6px; right: 8px; background: none; border: none; color: var(--suave); cursor: pointer; font-size: 14px; }`;
  document.head.appendChild(css);

  function abrir() {
    let c = document.getElementById("zn-cartao");
    if (c) { c.hidden = false; return; }
    c = document.createElement("div");
    c.id = "zn-cartao";
    c.innerHTML = `<button class="zn-fechar" title="${IDIOMA.t("Fechar")}">✕</button>
      <h3>${IDIOMA.t("Superfície de uma zona da nuvem")}</h3>
      <p class="zn-ajuda">${IDIOMA.t("Keypoints só dos pontos das nuvens do projeto dentro da zona; no fim cria e abre a superfície.")}</p>
      <div class="zn-grade"><button id="zn-desenhar">${IDIOMA.t("Desenhar a zona")}</button><button id="zn-linha">${IDIOMA.t("Polilinha do CAD")}</button></div>
      <p class="zn-ajuda" id="zn-zona">${IDIOMA.t("Ainda sem zona.")}</p>
      <label>${IDIOMA.t("Nome da superfície")}<input id="zn-nome" type="text" maxlength="60" value="Zona 1"></label>
      <div class="zn-grade" style="margin-top:0">
        <label>${IDIOMA.t("Tolerância (cm)")}<input id="zn-tol" type="number" min="0.5" max="100" step="0.5" value="5"></label>
        <label>${IDIOMA.t("Pontos")}<select id="zn-classes"><option value="solo">${IDIOMA.t("Só o solo")}</option><option value="todos">${IDIOMA.t("Todos menos o ruído")}</option></select></label>
      </div>
      <p class="zn-ajuda">${IDIOMA.t("Tolerância maior = superfície mais simplificada. \"Todos menos o ruído\" serve para montes de terras ou nuvens sem classes.")}</p>
      <div class="zn-grade"><button class="principal" id="zn-gerar" disabled>${IDIOMA.t("Gerar a superfície")}</button><button id="zn-cancelar">${IDIOMA.t("Fechar")}</button></div>
      <p class="zn-estado" id="zn-estado"></p>`;
    document.body.appendChild(c);
    const fechar = () => { if (aGerar) { c.hidden = true; return; } c.remove(); zona = null; pol = null; if (S.ferr?.startsWith("zona-nuvem")) ferramenta("cad:selecionar"); else desenhar(); };
    c.querySelector(".zn-fechar").onclick = fechar;
    c.querySelector("#zn-cancelar").onclick = fechar;
    c.querySelector("#zn-desenhar").onclick = () => { pol = null; zona = null; ferramenta("zona-nuvem"); atualizar(); };
    c.querySelector("#zn-linha").onclick = () => { pol = null; ferramenta("zona-nuvem-linha"); };
    c.querySelector("#zn-gerar").onclick = gerar;
    atualizar();
  }

  function atualizar() {
    const z = document.getElementById("zn-zona"), g = document.getElementById("zn-gerar");
    if (!z) return;
    z.textContent = zona ? IDIOMA.t("Zona com {n} vértices, {area} m².", { n: zona.length, area: fmtN(area(zona)) }) : IDIOMA.t("Ainda sem zona.");
    g.disabled = !zona || !!aGerar;
  }
  function estado(t, erro) { const p = document.getElementById("zn-estado"); if (p) { p.textContent = t; p.classList.toggle("erro", !!erro); } }
  const fmtN = (v) => Math.round(v).toLocaleString(IDIOMA.locale);

  /* ------------------------------------------------------------ botão no painel das superfícies */
  function porBotao() {
    const nova = document.getElementById("sup-nova");
    if (!nova || document.getElementById("sup-zona-nuvem")) return;
    const b = document.createElement("button");
    b.id = "sup-zona-nuvem";
    b.textContent = IDIOMA.t("Superfície de uma zona da nuvem…");
    b.title = IDIOMA.t("Desenhe uma zona (ou escolha uma polilinha fechada do CAD) e gere a superfície só com os pontos da nuvem lá dentro");
    b.onclick = async () => {
      if (nuvens === null) {
        try { const p = await (await fetch("/api/projetos/" + encodeURIComponent(CTX.projeto))).json(); nuvens = (p.nuvens || []).filter((n) => !(p.faltam || []).includes(n)); }
        catch (e) { nuvens = []; }
      }
      if (!nuvens.length) { mensagem(IDIOMA.t("Este projeto não tem nuvens de pontos. Junte-as no Projeto."), true); return; }
      abrir();
    };
    nova.after(b);
  }
  const painelSups = document.getElementById("sups-painel");
  if (painelSups) new MutationObserver(porBotao).observe(painelSups, { childList: true, subtree: true });
  porBotao();

  /* ------------------------------------------------------------ escolher a zona no mapa */
  window.MENSAGENS_ANALISE = { ...(window.MENSAGENS_ANALISE || {}),
    "zona-nuvem": IDIOMA.t("Clique os vértices da zona; Enter ou duplo clique conclui; Backspace tira o último; Esc cancela."),
    "zona-nuvem-linha": IDIOMA.t("Clique numa polilinha fechada do CAD para ser a zona.") };
  const pr = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function concluirPol() {
    const P = pol; pol = null;
    if (!P || P.length < 3) { mensagem(IDIOMA.t("A zona precisa de pelo menos 3 vértices."), true); return; }
    zona = P; ferramenta("cad:selecionar"); atualizar(); mensagem(IDIOMA.t("Zona escolhida. Carregue em “Gerar a superfície”."));
  }
  cv.addEventListener("click", (e) => {
    if (S.ferr === "zona-nuvem") {
      e.stopImmediatePropagation(); e.preventDefault();
      (pol = pol || []).push(paraMundo(...pr(e))); desenharLeve(); return;
    }
    if (S.ferr === "zona-nuvem-linha") {
      e.stopImmediatePropagation(); e.preventDefault();
      const [sx, sy] = pr(e); let melhor = null, dm = 10;
      for (const l of window.CAD?.linhas?.() || []) {
        if (!l.fechada || l.pts.length < 3) continue;
        for (let i = 0; i < l.pts.length; i++) {
          const a = paraEcra(l.pts[i][0], l.pts[i][1]), b = paraEcra(l.pts[(i + 1) % l.pts.length][0], l.pts[(i + 1) % l.pts.length][1]);
          const vx = b[0] - a[0], vy = b[1] - a[1], t = Math.max(0, Math.min(1, ((sx - a[0]) * vx + (sy - a[1]) * vy) / (vx * vx + vy * vy || 1)));
          const d = Math.hypot(a[0] + t * vx - sx, a[1] + t * vy - sy);
          if (d < dm) { dm = d; melhor = l; }
        }
      }
      if (!melhor) { mensagem(IDIOMA.t("Clique em cima de uma polilinha fechada do CAD."), true); return; }
      zona = melhor.pts.map((q) => [q[0], q[1]]);
      ferramenta("cad:selecionar"); atualizar(); mensagem(IDIOMA.t("Zona = polilinha da camada {camada}. Carregue em “Gerar a superfície”.", { camada: melhor.camada }));
    }
  }, true);
  cv.addEventListener("dblclick", (e) => { if (S.ferr !== "zona-nuvem") return; e.stopImmediatePropagation(); e.preventDefault(); if (pol && pol.length > 3) pol.pop(); concluirPol(); }, true);
  cv.addEventListener("mousemove", (e) => { if (S.ferr === "zona-nuvem" && pol) { rato = paraMundo(...pr(e)); desenharLeve(); } });
  document.addEventListener("keydown", (e) => {
    if (S.ferr !== "zona-nuvem" || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) return;
    if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); concluirPol(); }
    else if (e.key === "Backspace" && pol?.length) { e.preventDefault(); e.stopImmediatePropagation(); pol.pop(); desenharLeve(); }
    else if (e.key === "Escape") { e.stopImmediatePropagation(); pol = null; desenharLeve(); }
  }, true);
  const anterior = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = (...a) => {
    if (anterior) anterior(...a);
    const P = S.ferr === "zona-nuvem" && pol?.length ? [...pol, ...(rato ? [rato] : [])] : document.getElementById("zn-cartao") ? zona : null;
    if (!P?.length) return;
    ctx.save(); ctx.strokeStyle = "#3fb6ff"; ctx.fillStyle = "rgba(63,182,255,.12)"; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.beginPath();
    P.forEach((q, i) => { const [x, y] = paraEcra(q[0], q[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  };

  /* ------------------------------------------------------------ gerar */
  async function gerar() {
    if (!zona || aGerar) return;
    const nome = document.getElementById("zn-nome").value.trim() || IDIOMA.t("Zona");
    const tol = parseFloat(document.getElementById("zn-tol").value);
    const classes = document.getElementById("zn-classes").value;
    if (!(tol >= 0.5 && tol <= 100)) { estado(IDIOMA.t("A tolerância deve estar entre 0,5 e 100 cm."), true); return; }
    const pedido = { projeto: CTX.projeto, zona: zona.map(([x, y]) => [x + S.ox, y + S.oy]), zona_nome: slug(nome), classes,
                     tolerancia_cm: tol, malha: 10, aresta: 20, celula: Math.max(tol / 10, 0.2) };
    aGerar = { nome, slug: slug(nome), tol, classes };
    atualizar(); estado(IDIOMA.t("A iniciar…"));
    try {
      const r = await fetch("/api/keypoints", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pedido) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.erro || r.status);
    } catch (e) { aGerar = null; atualizar(); estado(IDIOMA.t("Não foi possível iniciar: ") + e.message, true); return; }
    acompanhar();
  }

  function acompanhar() {
    clearTimeout(seguir);
    seguir = setTimeout(async () => {
      let e;
      try { e = await (await fetch("/api/processamento")).json(); } catch (err) { return acompanhar(); }
      const linhas = e.saida || [];
      if (e.estado === "a_processar") { estado(IDIOMA.t("A gerar os keypoints… ") + (linhas.slice(-1)[0] || "")); return acompanhar(); }
      fetch("/api/processamento/limpar", { method: "POST" }).catch(() => {});
      const g = aGerar; aGerar = null; atualizar();
      const cartao = document.getElementById("zn-cartao"); if (cartao) cartao.hidden = false;
      if (e.estado !== "concluido") {
        estado(e.estado === "cancelado" ? IDIOMA.t("Interrompido. Nada foi guardado.") : IDIOMA.t("Falhou:") + "\n" + linhas.slice(-4).join("\n"), true);
        return;
      }
      try {
        const kps = await pedir("/api/topo/keypoints" + QS);
        const kp = kps.filter((k) => k.origem === "Projeto" && k.zona === g.slug && (k.classes || "solo") === g.classes
                                  && Math.abs((k.tolerancia || 0) * 100 - g.tol) < 1e-6)
                      .sort((a, b) => String(b.gerado_em || "").localeCompare(String(a.gerado_em || "")))[0];
        if (!kp) throw new Error(IDIOMA.t("não encontrei os keypoints gerados"));
        estado((linhas.filter((l) => l.startsWith("Concluído")).pop() || IDIOMA.t("Keypoints prontos.")) + "\n" + IDIOMA.t("A criar a superfície…"));
        let nomeSup = g.nome, k = 2;
        const existentes = new Set((window.SUPS?.opcoes?.() || []).map((s) => s.nome.replace(/ \(em edição\)$/, "").toLowerCase()));
        while (existentes.has(nomeSup.toLowerCase())) nomeSup = `${g.nome} (${k++})`;
        const r = await pedir("/api/topo/sups/nova", { projeto: CTX.projeto, nome: nomeSup });
        if (window.SUPS?.irPara) window.SUPS.irPara(r.id, "kp:" + kp.arquivo);
        else location.href = `/app/topo.html?projeto=${encodeURIComponent(CTX.projeto)}&sup=${encodeURIComponent(r.id)}&fonte=${encodeURIComponent("kp:" + kp.arquivo)}`;
      } catch (err) {
        estado(IDIOMA.t("Os keypoints estão prontos, mas não consegui criar a superfície ({erro}). Use “Nova superfície” e escolha-os na lista.", { erro: err.message }), true);
      }
    }, 1200);
  }
})();
