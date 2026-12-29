// topo_layout.js — Gabinete → Layout: "Enviar para layout…" no painel do CAD. Cria uma vista do desenho CAD (sempre o
// atual: a vista lê o desenho gravado) num layout novo, a ocupar a folha, ou num que já existe, ao centro.
// Zona: a vista do ecrã ou o que está escolhido no CAD; camadas: as visíveis agora; escala automática (redonda, a
// caber) ou escrita. Depois abre a página Layout com esse layout (layout.py → /api/layout/vista-nova).
(function () {
  "use strict";
  if (typeof CTX === "undefined" || !CTX?.projeto) return;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pedir = async (url, corpo) => {
    const r = await fetch(url, corpo === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.erro) throw new Error(d.erro || IDIOMA.t("Erro {status}", { status: r.status }));
    return d;
  };

  function zonaVista() {
    if (S.cam?.esc > 0 && W() > 0 && H() > 0) {
      const a = paraMundo(0, H()), b = paraMundo(W(), 0);
      if ([...a, ...b].every(Number.isFinite)) return [a[0] + S.ox, a[1] + S.oy, b[0] + S.ox, b[1] + S.oy];
    }
    // sem vista no ecrã (ainda não desenhada): todo o desenho visível
    const e = window.CAD.estado(), vis = new Set((e.camadas || []).filter((c) => c.visivel !== false).map((c) => c.nome));
    const pts = [...e.linhas.filter((l) => vis.has(l.camada)).flatMap((l) => l.pts), ...(e.textos || []).filter((t) => vis.has(t.camada)).map((t) => t.pos)];
    if (!pts.length) return null;
    const xs = pts.map((q) => q[0] + S.ox), ys = pts.map((q) => q[1] + S.oy);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  function zonaEscolhida() {
    const ids = new Set(window.CAD?.selecionados?.() || []);
    if (!ids.size) return null;
    const e = window.CAD.estado();
    const pts = [...e.linhas.filter((l) => ids.has(l.id)).flatMap((l) => l.pts), ...(e.textos || []).filter((t) => ids.has(t.id)).map((t) => t.pos)];
    if (!pts.length) return null;
    const xs = pts.map((q) => q[0] + S.ox), ys = pts.map((q) => q[1] + S.oy);
    const folga = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.05;
    return [Math.min(...xs) - folga, Math.min(...ys) - folga, Math.max(...xs) + folga, Math.max(...ys) + folga];
  }

  async function dialogo() {
    let lista = [];
    try { lista = (await pedir(`/api/layout/lista?projeto=${encodeURIComponent(CTX.projeto)}`)).layouts; } catch (e) { /* sem lista */ }
    const temSel = !!zonaEscolhida();
    const d = document.createElement("dialog");
    d.innerHTML = `<h2 style="margin-top:0">${IDIOMA.t("Enviar para layout")}</h2>
      <label>${IDIOMA.t("Zona")}<select id="tl-zona"><option value="vista">${IDIOMA.t("A vista do ecrã")}</option><option value="sel" ${temSel ? "selected" : "disabled"}>${IDIOMA.t("O que está escolhido no CAD")}</option></select></label>
      <label>${IDIOMA.t("Layout")}<select id="tl-lay"><option value="">${IDIOMA.t("— Layout novo —")}</option>${lista.map((l) => `<option value="${esc(l.id)}">${esc(l.nome)} (${esc(l.folha || "")})</option>`).join("")}</select></label>
      <div id="tl-novo" style="display:grid;grid-template-columns:2fr 1fr 1fr;gap:6px">
        <label>${IDIOMA.t("Nome")}<input type="text" id="tl-nome" value="Layout do Gabinete"></label>
        <label>${IDIOMA.t("Folha")}<select id="tl-folha"><option>A4</option><option selected>A3</option><option>A2</option><option>A1</option><option>A0</option></select></label>
        <label>${IDIOMA.t("Orientação")}<select id="tl-or"><option value="paisagem">${IDIOMA.t("Ao baixo")}</option><option value="retrato">${IDIOMA.t("Ao alto")}</option></select></label>
      </div>
      <label>${IDIOMA.t("Escala 1:")}<input type="text" id="tl-esc" placeholder="${IDIOMA.t("automática (a zona cabe na folha)")}"></label>
      <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="tl-pts"> ${IDIOMA.t("Pontos do levantamento")}</label>
      <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="tl-nums"> ${IDIOMA.t("Números dos pontos")}</label>
      <p class="nota">${IDIOMA.t("Vão as camadas visíveis agora no CAD (mudam-se depois no layout). A vista mostra sempre o desenho guardado do Gabinete.")}</p>
      <div class="grupo-botoes"><button class="principal" id="tl-ok">${IDIOMA.t("Criar a vista")}</button><button id="tl-x">${IDIOMA.t("Cancelar")}</button></div>`;
    document.body.appendChild(d);
    const q = (s) => d.querySelector(s);
    q("#tl-lay").onchange = () => { q("#tl-novo").style.display = q("#tl-lay").value ? "none" : "grid"; };
    const fechar = () => { d.close(); d.remove(); };
    q("#tl-x").onclick = fechar;
    d.addEventListener("cancel", (e) => { e.preventDefault(); fechar(); });
    q("#tl-ok").onclick = async () => {
      const caixa = q("#tl-zona").value === "sel" ? zonaEscolhida() : zonaVista();
      if (!caixa) { window.mensagem?.(IDIOMA.t("Não há desenho para pôr na vista."), true); return; }
      const camadas = (window.CAD.estado().camadas || []).filter((c) => c.visivel !== false).map((c) => c.nome);
      q("#tl-ok").disabled = true;
      try {
        if (typeof temporizador !== "undefined" && temporizador && typeof gravarAgora === "function") await gravarAgora();   // a vista lê o desenho gravado
        const r = await pedir("/api/layout/vista-nova", { projeto: CTX.projeto, layout: q("#tl-lay").value, nome: q("#tl-nome").value,
          folha: q("#tl-folha").value, orientacao: q("#tl-or").value, caixa, camadas, escala: q("#tl-esc").value,
          pontos: q("#tl-pts").checked, nums: q("#tl-nums").checked });
        fechar();
        location.href = `/app/layout.html?projeto=${encodeURIComponent(CTX.projeto)}&layout=${encodeURIComponent(r.id)}`;
      } catch (e) { q("#tl-ok").disabled = false; window.mensagem?.(IDIOMA.t("Não foi possível criar a vista: ") + e.message, true); }
    };
    d.showModal();
  }

  function botao() {
    const exp = document.getElementById("cad-dxf");
    if (!exp || document.getElementById("cad-para-layout")) return;
    const b = document.createElement("button");
    b.id = "cad-para-layout"; b.textContent = IDIOMA.t("Enviar para layout…");
    b.title = IDIOMA.t("Uma vista deste desenho (a do ecrã ou o que está escolhido) num layout de impressão");
    exp.after(b);
    b.onclick = dialogo;
  }
  let pendente = false;
  new MutationObserver(() => { if (pendente) return; pendente = true; setTimeout(() => { pendente = false; botao(); }, 80); })
    .observe(document.body, { childList: true, subtree: true });
})();
