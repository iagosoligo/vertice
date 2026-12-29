// topo_comecar.js — Gabinete vazio: no meio do mapa, por onde começar (importar pontos, digitar, DXF, nuvem).
// Aparece num projeto sem pontos, sem desenho, sem superfície e sem referências; sai sozinho assim que houver alguma
// coisa, quando se começa a desenhar ou com o ✕ (até se voltar a abrir a página).
(function () {
  "use strict";
  const vista = document.getElementById("vista"), ferrs = document.getElementById("ferramentas");
  if (!vista || !ferrs || !window.CAD) return;
  const t = IDIOMA.t, projeto = new URLSearchParams(location.search).get("projeto");
  if (!projeto) return;
  const css = document.createElement("style");
  css.textContent = `
  #gab-comecar { position: absolute; left: calc(50% + var(--ferr-w) / 2); top: 50%; transform: translate(-50%, -50%); z-index: 4; width: min(460px, calc(100% - var(--ferr-w) - 40px));
    box-sizing: border-box; padding: 16px 18px 18px; background: var(--superficie); border: 1px solid var(--linha); border-radius: 8px; }
  #vista.com-fita #gab-comecar { left: 50%; top: calc(50% + var(--fita-h) / 2); }
  #gab-comecar h2 { margin: 0 0 2px; font-size: 16px; } #gab-comecar p { margin: 0 0 12px; color: var(--suave); font-size: 13px; }
  #gab-comecar .gc-bts { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  #gab-comecar .gc-bts button { flex-direction: column; align-items: flex-start; gap: 1px; padding: 9px 12px; text-align: left; white-space: normal; }
  #gab-comecar .gc-bts small { font-weight: 400; font-size: 11.5px; opacity: .8; }
  #gab-comecar .gc-x { position: absolute; top: 8px; right: 8px; padding: 2px 8px; border-color: transparent; background: none; }`;
  document.head.appendChild(css);
  const caixa = document.createElement("div"); caixa.id = "gab-comecar"; caixa.hidden = true;
  caixa.innerHTML = `<button type="button" class="gc-x" title="${t("Fechar e começar em branco")}" aria-label="${t("Fechar")}">✕</button>
    <h2>${t("Projeto vazio")}</h2><p>${t("Por onde quer começar?")}</p>
    <div class="gc-bts">
      <button type="button" class="principal" data-gc="importar">${t("Importar pontos")}<small>${t("CSV ou TXT da estação total ou do GNSS")}</small></button>
      <button type="button" data-gc="digitar">${t("Digitar pontos")}<small>${t("Número, coordenadas e descrição")}</small></button>
      <button type="button" data-gc="dxf">${t("Importar DXF")}<small>${t("Linhas, blocos e textos do CAD")}</small></button>
      <button type="button" data-gc="nuvem">${t("Tirar da nuvem")}<small></small></button></div>`;
  vista.appendChild(caixa);
  const temNuvem = () => !document.getElementById("btn-nuvem").hidden;
  const pontos = (acao) => { window.NAVEGACAO.irSub("dados", "pontos"); document.querySelector(`#pontos-painel [data-gp="${acao}"]`)?.click(); };
  const ACOES = {
    importar: () => pontos("importar"), digitar: () => pontos("digitar"),
    dxf: () => { window.NAVEGACAO.irSub("desenho", "cad"); document.getElementById("cad-dxf-imp")?.click(); },
    nuvem: () => { location.href = (temNuvem() ? "/app/visualizador.html" : "/app/projeto.html") + "?projeto=" + encodeURIComponent(projeto); },
  };
  let fechado = false;
  caixa.querySelector(".gc-x").onclick = () => { fechado = true; ver(); };
  caixa.querySelectorAll("[data-gc]").forEach((b) => b.onclick = () => { if (b.dataset.gc !== "dxf" && b.dataset.gc !== "nuvem") fechado = true; ACOES[b.dataset.gc](); ver(); });
  function vazio() {
    const e = window.CAD.estado();
    return !S.pontos.length && !(window.PONTOS?.lista?.().length) && !e.linhas.length && !(e.textos || []).length && !(e.insercoes || []).length
      && !(window.REFERENCIAS?.lista?.().length) && !ORTO.info && !(window.ESTRADAS?.lista?.().length);
  }
  let desde = 0;   // os pontos e a obra chegam um pouco depois da página: espera-se um instante antes de dizer "vazio"
  function ver() {
    const v = !ferrs.hidden && vazio();
    desde = v ? desde || Date.now() : 0;
    document.getElementById("resumo").hidden = !S.pontos.length;   // sem superfície, os contadores a zero não dizem nada
    caixa.hidden = fechado || !v || Date.now() - desde < 700 || S.ferr !== "cad:selecionar";
    if (!caixa.hidden) caixa.querySelector("[data-gc=nuvem] small").textContent = temNuvem() ? t("Marcar pontos na nuvem do projeto") : t("Acrescente primeiro uma nuvem, na página Projeto");
  }
  setInterval(ver, 300);
  // ao escolher uma ferramenta sai logo, senão apanhava os primeiros cliques no desenho
  const anteriorFerr = window.ferramenta;
  window.ferramenta = (f) => { const r = anteriorFerr(f); ver(); return r; };
  window.COMECAR = { ver, aberto: () => !caixa.hidden };
})();
