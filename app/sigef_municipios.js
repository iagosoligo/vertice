// sigef_municipios.js — SIGEF: camada "Municípios" com as divisas municipais do IBGE (sigef_municipios.py).
// Caixa na barra do mapa (fica lembrada neste computador). Pede ao servidor os municípios à volta da vista (com folga)
// e só volta a pedir quando a vista sai dessa zona. Desenha-se por cima do satélite e por baixo do resto
// (o sigef.js chama window.SIGEF_MUNICIPIOS.desenhar). Referência cartográfica, não é a divisa legal.
(function () {
  "use strict";
  const P = () => window.SIGEF_PAGINA;
  let ligado = false;
  try { ligado = localStorage.getItem("sigef_municipios") === "1"; } catch (e) { /* nada */ }
  let dados = [], zona = null, aPedir = false, erro = "";

  function vista() {
    const p = P(); if (!p) return null;
    const [ax, ay] = p.terreno(0, p.altura()), [bx, by] = p.terreno(p.largura(), 0);
    return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
  }
  async function pedirZona(v) {
    if (aPedir) return;
    const lx = v[2] - v[0], ly = v[3] - v[1];
    const caixa = [v[0] - lx, v[1] - ly, v[2] + lx, v[3] + ly];          // o triplo da vista: pode-se andar sem pedir
    aPedir = true;
    try {
      const r = await P().pedir("/api/sigef/municipios", { projeto: P().pid, caixa });
      dados = r.municipios || []; zona = caixa; erro = r.fora ? IDIOMA.t("Fora do Brasil: sem divisas do IBGE.") : "";
      if (r.grande) zona = null;
    } catch (e) { erro = e.message; zona = caixa; dados = []; P().aviso(e.message, "erro"); }
    finally { aPedir = false; }
    P().desenhar();
  }

  function desenhar(ctx) {
    if (!ligado) return;
    const v = vista(); if (!v) return;
    if (v[2] - v[0] > 300000) return;                                     // vista enorme
    const dentro = zona && v[0] >= zona[0] && v[1] >= zona[1] && v[2] <= zona[2] && v[3] <= zona[3];
    const muitoMenor = zona && (zona[2] - zona[0]) > 12 * (v[2] - v[0]);   // aproximou muito: pede outra vez à volta
    if (!dentro || muitoMenor) pedirZona(v);
    if (!dados.length) return;
    const p = P();
    ctx.save();
    ctx.lineWidth = 2; ctx.strokeStyle = "rgba(255, 120, 200, .9)"; ctx.setLineDash([10, 4, 2, 4]);
    for (const m of dados) for (const a of m.aneis) {
      ctx.beginPath();
      a.forEach(([x, y], i) => { const [sx, sy] = p.ecra(x, y); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
      ctx.closePath(); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.font = "600 13px Segoe UI, Arial"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(20, 22, 26, .85)"; ctx.fillStyle = "#ff9ad5";
    for (const m of dados) {
      const [sx, sy] = p.ecra(m.rotulo[0], m.rotulo[1]);
      if (sx < -100 || sy < -30 || sx > p.largura() + 100 || sy > p.altura() + 30) continue;
      const t = `${m.nome}-${m.uf}`;
      ctx.strokeText(t, sx, sy); ctx.fillText(t, sx, sy);
    }
    ctx.restore();
  }

  function caixa() {
    const sat = document.getElementById("c-satelite")?.closest("label");
    if (!sat || document.getElementById("c-municipios")) return;
    const l = document.createElement("label");
    l.title = IDIOMA.t("Divisas municipais do IBGE (referência cartográfica, não é a divisa legal; baixa-se uma vez por UF)");
    l.innerHTML = `<input type="checkbox" id="c-municipios" ${ligado ? "checked" : ""}>${IDIOMA.t("Municípios")}`;
    sat.after(l);
    l.querySelector("input").onchange = (e) => {
      ligado = e.target.checked;
      try { localStorage.setItem("sigef_municipios", ligado ? "1" : "0"); } catch (err) { /* nada */ }
      P()?.desenhar();
    };
  }

  window.SIGEF_MUNICIPIOS = { desenhar, erro: () => erro };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", caixa); else caixa();
})();
