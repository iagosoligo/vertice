// topo_sigef.js — Gabinete: receber o desenho do SIGEF (botão "Enviar para o Gabinete" da página SIGEF).
// A página SIGEF abre o Gabinete com ?sigef=1; aqui vai-se ao separador CAD e abre-se o painel de importação (o mesmo
// do DXF) já com as camadas SIGEF_ do imóvel: parcelas por tipo de limite, vértices, códigos, confrontantes, mudança
// de confrontação, nome/área das parcelas e servidões (sigef_gabinete.py). "Substituir" tira primeiro o que já tinha
// vindo do SIGEF nessas camadas; o resto do desenho não muda. Ctrl+Z desfaz.
// No sentido contrário (Gabinete → SIGEF): "Enviar para o SIGEF" com polilinhas fechadas escolhidas no CAD, ou no
// separador Parcelas (escolher quais). As parcelas vão por localStorage e a página SIGEF abre com ?receber=1
// (sigef_receber.js), onde os vértices se ligam aos pontos do levantamento. Uma linha aberta (botão direito →
// "Desmembrar no SIGEF com esta linha") vai como divisa: o SIGEF abre com ?divisa=1 e o Desmembrar já preenchido.
(function () {
  "use strict";
  if (typeof CTX === "undefined" || !CTX?.projeto) return;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------------------------------------------------------------- Gabinete → SIGEF */
  function enviarParaSigef(lista) {
    if (!lista.length) return;
    try { localStorage.setItem("vertice_para_sigef_" + CTX.projeto, JSON.stringify(lista)); }
    catch (e) { window.mensagem?.(IDIOMA.t("Não foi possível passar as parcelas para o SIGEF: ") + e.message, true); return; }
    location.href = `/app/sigef.html?projeto=${encodeURIComponent(CTX.projeto)}&receber=1`;
  }
  const abs = (pts) => pts.map((q) => [+(q[0] + S.ox).toFixed(4), +(q[1] + S.oy).toFixed(4)]);
  // CAD: com polilinhas fechadas escolhidas aparece o botão
  function botaoCad() {
    const caixa = document.getElementById("cad-painel"); if (!caixa || !window.CAD?.selecionados) return;
    const ids = new Set(window.CAD.selecionados());
    const fechadas = window.CAD.linhas().filter((l) => ids.has(l.id) && l.fechada && l.pts.length >= 3);
    const ja = caixa.querySelector("#cad-para-sigef");
    if (!fechadas.length) { ja?.remove(); return; }
    if (ja && +ja.dataset.n === fechadas.length) return;
    ja?.remove();
    const d = document.createElement("div");
    d.id = "cad-para-sigef"; d.dataset.n = fechadas.length; d.className = "grupo-botoes"; d.style.margin = "4px 0 8px";
    d.innerHTML = `<button title="${IDIOMA.t("As polilinhas fechadas escolhidas passam a parcelas do imóvel no SIGEF (vértices ligados aos pontos do levantamento)")}">${fechadas.length === 1 ? IDIOMA.t("Enviar para o SIGEF (1 polilinha fechada)") : IDIOMA.t("Enviar para o SIGEF ({n} polilinhas fechadas)", { n: fechadas.length })}</button>`;
    d.querySelector("button").onclick = () => enviarParaSigef(fechadas.map((l, i) => ({ nome: fechadas.length === 1 ? IDIOMA.t("Parcela ({camada})", { camada: l.camada }) : IDIOMA.t("Parcela {n} ({camada})", { n: i + 1, camada: l.camada }), pts: abs(l.pts) })));
    caixa.prepend(d);
  }
  // Parcelas: botão ao lado do quadro de áreas, com a escolha das parcelas
  function botaoParcelas() {
    const csv = document.getElementById("pc-csv");
    if (!csv || document.getElementById("pc-para-sigef")) return;
    const b = document.createElement("button");
    b.id = "pc-para-sigef"; b.textContent = IDIOMA.t("Enviar para o SIGEF…"); b.title = IDIOMA.t("As parcelas escolhidas passam a parcelas do imóvel no SIGEF");
    csv.after(b);
    b.onclick = () => {
      const ps = (window.PARCELAS?.lista?.() || []).filter((p) => p.pts?.length >= 3);
      if (!ps.length) { window.mensagem?.(IDIOMA.t("Ainda não há parcelas com polígono."), true); return; }
      const d = document.createElement("dialog");
      d.innerHTML = `<h2 style="margin-top:0">${IDIOMA.t("Enviar parcelas para o SIGEF")}</h2>
        <div style="max-height:50vh;overflow:auto;display:grid;gap:4px">${ps.map((p, i) => `<label style="display:flex;gap:6px;align-items:center;margin:0"><input type="checkbox" data-i="${i}" checked> ${esc(p.nome)}</label>`).join("")}</div>
        <p class="nota">${IDIOMA.t("Os vértices ligam-se aos pontos do levantamento (até 2 cm) e aos vértices que já existem no SIGEF; os outros ficam virtuais.")}</p>
        <div class="grupo-botoes"><button class="principal" id="ps-ok">${IDIOMA.t("Enviar")}</button><button id="ps-x">${IDIOMA.t("Cancelar")}</button></div>`;
      document.body.appendChild(d);
      const fechar = () => { d.close(); d.remove(); };
      d.querySelector("#ps-x").onclick = fechar;
      d.addEventListener("cancel", (e) => { e.preventDefault(); fechar(); });
      d.querySelector("#ps-ok").onclick = () => {
        const esc_ = [...d.querySelectorAll("[data-i]:checked")].map((c) => ps[+c.dataset.i]);
        fechar(); enviarParaSigef(esc_.map((p) => ({ nome: p.nome, pts: abs(p.pts) })));
      };
      d.showModal();
    };
  }
  let pendente = false;
  new MutationObserver(() => { if (pendente) return; pendente = true; setTimeout(() => { pendente = false; botaoCad(); botaoParcelas(); }, 60); })
    .observe(document.body, { childList: true, subtree: true });

  // menu do botão direito (topo_menu.js / topo_cad.js): enviar polilinhas fechadas
  // uma linha aberta como divisa de um desmembramento: o SIGEF abre o Desmembrar com ela (sigef_divisao.js, ?divisa=1)
  function desmembrarCom(l) {
    try { localStorage.setItem("vertice_divisa_sigef_" + CTX.projeto, JSON.stringify({ pts: abs(l.pts), camada: l.camada || "" })); }
    catch (e) { window.mensagem?.(IDIOMA.t("Não foi possível passar a linha para o SIGEF: ") + e.message, true); return; }
    location.href = `/app/sigef.html?projeto=${encodeURIComponent(CTX.projeto)}&divisa=1`;
  }
  const API_SIGEF = { enviarLinhas: (ls) => enviarParaSigef(ls.map((l, i) => ({ nome: ls.length === 1 ? IDIOMA.t("Parcela ({camada})", { camada: l.camada }) : IDIOMA.t("Parcela {n} ({camada})", { n: i + 1, camada: l.camada }), pts: abs(l.pts) }))),
    desmembrarCom };
  // com o módulo SIGEF desligado (modulos.js), as ações do menu do botão direito do CAD não aparecem
  Object.defineProperty(window, "SIGEF_GABINETE", { configurable: true, get: () => (window.MODULOS?.ligado?.("sigef") === false ? undefined : API_SIGEF) });

  /* ---------------------------------------------------------------- SIGEF → Gabinete */
  const url = new URLSearchParams(location.search);
  if (!url.has("sigef")) return;

  async function receber() {
    if (!window.CAD?.importarDados || !window.NAVEGACAO) { setTimeout(receber, 300); return; }
    // só uma vez (recarregar a página não volta a importar)
    url.delete("sigef");
    history.replaceState(null, "", location.pathname + (url.toString() ? "?" + url : ""));
    window.NAVEGACAO.irSub("desenho", "cad");
    try {
      const r = await fetch("/api/sigef/para-gabinete", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projeto: CTX.projeto }) }).then((x) => x.json());
      if (r.erro) throw new Error(r.erro);
      const ja = (window.CAD.estado().linhas || []).some((l) => String(l.camada).startsWith("SIGEF_"));
      window.CAD.importarDados(IDIOMA.t("o imóvel do SIGEF"), r, { sigef: true, substituir: true });
      window.mensagem?.(IDIOMA.t("SIGEF: {l} linhas e {t} textos prontos a importar", { l: r.linhas.length, t: r.textos.length }) + (ja ? " " + IDIOMA.t("(substituem os que vieram antes)") : "") + ". " + IDIOMA.t("Confira as camadas no painel do CAD e carregue em Importar."));
    } catch (e) {
      window.mensagem?.(IDIOMA.t("Não foi possível trazer o desenho do SIGEF: ") + e.message, true);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(receber, 500)); else setTimeout(receber, 500);
})();
