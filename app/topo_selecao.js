// topo_selecao.js — Apagar triângulos por polígono (desenhado) ou por uma polilinha fechada do CAD (dentro ou fora),
// além do clique e da janela retangular. Conta o centro de cada triângulo. Ctrl+Z desfaz.
(function () {
  "use strict";
  let pol = null, rato = null;   // polígono a desenhar (coordenadas locais)
  const dentroPol = (x, y, P) => { let d = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d; } return d; };
  function apagarPorPoligono(P, fora) {
    if (!P || P.length < 3) return;
    const c = (t) => [(S.X[t[0]] + S.X[t[1]] + S.X[t[2]]) / 3, (S.Y[t[0]] + S.Y[t[1]] + S.Y[t[2]]) / 3];
    const ficam = S.tri.filter((t) => { const [x, y] = c(t), d = dentroPol(x, y, P); return fora ? d : !d; });
    const n = S.tri.length - ficam.length;
    if (!n) { mensagem(fora ? IDIOMA.t("Não há triângulos fora dessa área.") : IDIOMA.t("Não há triângulos dentro dessa área."), true); desenhar(); return; }
    guardarHistorico(); S.tri = ficam; S.realce = null; reconstruir();
    mensagem(fora ? (n === 1 ? IDIOMA.t("1 triângulo apagado fora da área. Ctrl+Z desfaz.") : IDIOMA.t("{n} triângulos apagados fora da área. Ctrl+Z desfaz.", { n })) : (n === 1 ? IDIOMA.t("1 triângulo apagado dentro da área. Ctrl+Z desfaz.") : IDIOMA.t("{n} triângulos apagados dentro da área. Ctrl+Z desfaz.", { n })));
  }
  // botões no grupo das ferramentas, a seguir ao "Apagar triângulos"
  const ba = document.querySelector('[data-ferr="apagar"]');
  if (ba) {
    const mk = (nome, txt, tit) => { const b = document.createElement("button"); b.setAttribute("aria-pressed", "false"); b.dataset.ferr = nome; b.title = tit; b.textContent = txt; b.onclick = () => { pol = null; ferramenta(nome); }; return b; };
    const b2 = mk("apagar-linha", IDIOMA.t("Apagar por polilinha"), IDIOMA.t("Clique numa polilinha fechada do CAD e escolha apagar os triângulos dentro ou fora dela"));
    const b1 = mk("apagar-pol", IDIOMA.t("Apagar por polígono"), IDIOMA.t("Clique os vértices de um polígono; Enter ou duplo clique apaga os triângulos lá dentro"));
    ba.after(b1); b1.after(b2);
  }
  window.MENSAGENS_ANALISE = { ...(window.MENSAGENS_ANALISE || {}),
    "apagar-pol": IDIOMA.t("Clique os vértices do polígono à volta dos triângulos a apagar; Enter ou duplo clique apaga (conta o centro de cada triângulo); Backspace tira o último; Esc cancela."),
    "apagar-linha": IDIOMA.t("Clique numa polilinha fechada do CAD: depois escolhe apagar os triângulos dentro ou fora dela.") };
  const pr = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener("click", (e) => {
    if (S.ferr === "apagar-pol") {
      e.stopImmediatePropagation(); e.preventDefault();
      (pol = pol || []).push(paraMundo(...pr(e))); desenharLeve(); return;
    }
    if (S.ferr === "apagar-linha") {
      e.stopImmediatePropagation(); e.preventDefault();
      const [sx, sy] = pr(e); let melhor = null, dm = 10;
      for (const l of window.CAD?.linhas?.() || []) {
        if (!l.fechada || l.pts.length < 3) continue;
        for (let i = 0; i < l.pts.length; i++) { const a = paraEcra(l.pts[i][0], l.pts[i][1]), b = paraEcra(l.pts[(i + 1) % l.pts.length][0], l.pts[(i + 1) % l.pts.length][1]);
          const vx = b[0] - a[0], vy = b[1] - a[1], t = Math.max(0, Math.min(1, ((sx - a[0]) * vx + (sy - a[1]) * vy) / (vx * vx + vy * vy || 1))), d = Math.hypot(a[0] + t * vx - sx, a[1] + t * vy - sy);
          if (d < dm) { dm = d; melhor = l; } }
      }
      if (!melhor) { mensagem(IDIOMA.t("Clique em cima de uma polilinha fechada do CAD."), true); return; }
      const P = melhor.pts.map((q) => [q[0], q[1]]);
      window.ESCOLHA(IDIOMA.t("Polilinha da camada {camada}: que triângulos quer apagar?", { camada: melhor.camada }),
        [{ valor: "dentro", rot: IDIOMA.t("Apagar os de dentro"), perigo: true }, { valor: "fora", rot: IDIOMA.t("Apagar os de fora"), perigo: true }])
        .then((r) => { if (r) apagarPorPoligono(P, r === "fora"); else mensagem(IDIOMA.t("Cancelado: nada foi apagado.")); });
    }
  }, true);
  cv.addEventListener("dblclick", (e) => { if (S.ferr !== "apagar-pol") return; e.stopImmediatePropagation(); e.preventDefault(); if (pol && pol.length > 3) pol.pop(); const P = pol; pol = null; apagarPorPoligono(P, false); }, true);
  cv.addEventListener("mousemove", (e) => { if (S.ferr === "apagar-pol" && pol) { rato = paraMundo(...pr(e)); desenharLeve(); } });
  document.addEventListener("keydown", (e) => {
    if (S.ferr !== "apagar-pol" || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopImmediatePropagation(); const P = pol; pol = null; apagarPorPoligono(P, false); }
    else if (e.key === "Backspace" && pol?.length) { e.preventDefault(); e.stopImmediatePropagation(); pol.pop(); desenharLeve(); }
    else if (e.key === "Escape") { e.stopImmediatePropagation(); pol = null; desenharLeve(); }
  }, true);
  // o polígono a desenhar, por cima de tudo
  const anterior = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = (...a) => {
    if (anterior) anterior(...a);
    if (S.ferr !== "apagar-pol" || !pol?.length) return;
    const P = [...pol, ...(rato ? [rato] : [])];
    ctx.save(); ctx.strokeStyle = "#ff5252"; ctx.fillStyle = "rgba(255,82,82,.12)"; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.beginPath();
    P.forEach((q, i) => { const [x, y] = paraEcra(q[0], q[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  };
  window.SELECAO = { apagarPorPoligono };
})();
