// modulos.js — Módulos à escolha (carregado pelo barra.js em todas as páginas): que separadores de cima aparecem.
// SIGEF, Layout, Fotogrametria e Voos podem desligar-se; Início, Projeto, Visualizador, Gabinete e Biblioteca ficam
// sempre. Um módulo desligado deixa de aparecer (o separador e os botões que levam a ele), mas continua instalado e a
// página abre-se pelo endereço. A escolha fica em %APPDATA%\Vertice\modulos.json (modulos.py); a 1.ª vez pergunta-se
// no Início, depois muda-se no ⚙ → "Módulos…". O barra.js já aplica a última escolha (localStorage) antes de isto correr.
(function () {
  "use strict";
  if (window.MODULOS) return;
  const t = window.IDIOMA ? IDIOMA.t : (f) => f.replace(/\|[^|]*$/, "");   // idioma.js (no <head> da página)
  const LISTA = [
    { id: "sigef", nome: t("SIGEF"), dica: t("Imóveis rurais para a certificação no INCRA (Brasil)") },
    { id: "layout", nome: t("Layout"), dica: t("Folhas de impressão com desenho, tabelas e textos (PDF e DXF)") },
    { id: "fotogrametria", nome: t("Fotogrametria"), dica: t("Das fotos do drone à nuvem, ortofoto e MDS") },
    { id: "voos", nome: t("Planeador de Voos"), dica: t("Preparar e planear voos de drone: blocos, autorizações, missões (dados de base de Portugal: concelhos e zonas UAS)") },
    { id: "gnss", nome: t("GNSS"), dica: t("Pós-processamento GNSS estático: RINEX, estações RBMC/ReNEP, efemérides") },
    { id: "redes", nome: t("Redes"), dica: t("Ajustamento de poligonais e redes topográficas por MMQ") },
    { id: "ia", nome: t("Ligação às IAs"), dica: t("Deixa a sua IA (Claude, Gemini, Copilot…, pelo protocolo MCP) ler e editar as parcelas e o SIGEF do projeto aberto; tudo entra no Desfazer") },
  ];
  const IDS = LISTA.map((m) => m.id);
  const SO_A_MAO = ["ia"];        // não vêm ligados nos atalhos nem na 1.ª vez: só com escolha do utilizador
  const BASE = IDS.filter((m) => !SO_A_MAO.includes(m));
  const ATALHOS = { Portugal: BASE.filter((m) => m !== "sigef"), Brasil: BASE.filter((m) => m !== "voos"), Tudo: BASE };
  const CACHE = "vertice_modulos";
  // botões de outras páginas que levam a um módulo (os separadores têm data-modulo, posto pelo barra.js)
  const BOTOES = { sigef: ["#cad-para-sigef", "#pc-para-sigef"], layout: ["#cad-para-layout"], fotogrametria: ["#ir-foto"], voos: ["#pl-para-planeador", "#pl-antigo > summary"], gnss: [], redes: [], ia: [] };

  const css = document.createElement("style");
  css.textContent = IDS.map((m) => [`html.sem-${m} nav.abas [data-modulo="${m}"]:not([aria-current])`, ...BOTOES[m].map((s) => `html.sem-${m} ${s}`)].join(", ") +
    " { display: none !important; }").join("\n") + `
  #modulos-dlg { border: 1px solid var(--linha, #333); border-radius: 10px; background: var(--superficie, #20252a); color: var(--texto, #e6e8ea); padding: 18px 20px; width: min(520px, 94vw); }
  #modulos-dlg::backdrop { background: rgba(10, 12, 14, .6); }
  #modulos-dlg h2 { margin: 0 0 4px; font-size: 17px; }
  #modulos-dlg .nota { font-size: 12px; color: var(--tenue, #7d868e); margin: 4px 0 0; }
  #modulos-dlg .atalhos { display: flex; gap: 6px; margin: 12px 0 10px; }
  #modulos-dlg .sempre { font-size: 12px; color: var(--suave, #9aa3ab); margin: 0 0 6px; }
  #modulos-dlg label.mod { display: grid; grid-template-columns: auto 1fr; gap: 0 8px; align-items: start; padding: 6px 4px; border-radius: 6px; cursor: pointer; }
  #modulos-dlg label.mod:hover { background: rgba(255,255,255,.04); }
  #modulos-dlg label.mod input { margin-top: 3px; }
  #modulos-dlg label.mod small { grid-column: 2; color: var(--suave, #9aa3ab); font-size: 12px; }
  #modulos-dlg .ia-config { font-size: 12px; margin: 0 4px 4px 30px; }
  #modulos-dlg .ia-config pre { background: rgba(0,0,0,.25); padding: 6px 8px; border-radius: 6px; white-space: pre-wrap; word-break: break-all; user-select: all; margin: 4px 0; }
  #modulos-dlg .botoes { display: flex; gap: 8px; justify-content: flex-end; margin-top: 14px; }`;
  document.head.appendChild(css);

  let ligados = IDS.slice();
  try { const c = JSON.parse(localStorage.getItem(CACHE) || "null"); if (c) ligados = IDS.filter((m) => !c.desligados.includes(m)); } catch (e) { /* nada */ }

  function aplicar(lista) {
    ligados = IDS.filter((m) => lista.includes(m));
    for (const m of IDS) document.documentElement.classList.toggle("sem-" + m, !ligados.includes(m));
    try { localStorage.setItem(CACHE, JSON.stringify({ desligados: IDS.filter((m) => !ligados.includes(m)) })); } catch (e) { /* nada */ }
  }

  function abrir({ primeira = false } = {}) {
    return new Promise((resolver) => {
      document.getElementById("modulos-dlg")?.remove();
      const d = document.createElement("dialog"); d.id = "modulos-dlg";
      const marcados = primeira ? BASE : ligados;
      d.innerHTML = `<h2>${primeira ? t("Bem-vindo ao Vértice") : t("Módulos")}</h2>
        <p class="nota">${t("Que módulos quer usar? Os que não escolher deixam de aparecer, mas continuam instalados: pode voltar a ligá-los quando quiser no ⚙ (Módulos…).")}</p>
        <div class="atalhos">${Object.keys(ATALHOS).map((k) => `<button type="button" data-atalho="${k}">${{ Portugal: t("Portugal"), Brasil: t("Brasil"), Tudo: t("Tudo") }[k]}</button>`).join("")}</div>
        <p class="sempre">${t("Sempre: {lista}", { lista: [t("Início"), t("Projeto"), t("Visualizador"), t("Gabinete"), t("Biblioteca")].join(" · ") })}</p>
        ${LISTA.map((m) => `<label class="mod"><input type="checkbox" data-m="${m.id}" ${marcados.includes(m.id) ? "checked" : ""}>
          <span>${m.nome}</span><small>${m.dica}</small></label>${m.id === "ia" ? `<details class="ia-config"><summary>${t("Como ligar a sua IA")}</summary><div id="ia-config">…</div></details>` : ""}`).join("")}
        <div class="botoes">${primeira ? "" : '<button type="button" id="modulos-cancelar">' + t("Cancelar") + '</button>'}
          <button type="button" class="principal" id="modulos-gravar">${primeira ? t("Começar") : t("Guardar")}</button></div>`;
      document.body.appendChild(d);
      const caixa = (m) => d.querySelector(`[data-m="${m}"]`);
      const fechar = (r) => { d.close(); d.remove(); resolver(r); };
      d.addEventListener("cancel", (e) => { e.preventDefault(); if (!primeira) fechar(null); });
      d.querySelector("#modulos-cancelar")?.addEventListener("click", () => fechar(null));
      d.querySelectorAll("[data-atalho]").forEach((b) => { b.onclick = () => { for (const m of IDS) caixa(m).checked = ATALHOS[b.dataset.atalho].includes(m); }; });
      // o SIGEF precisa do Layout (a planta abre-se lá)
      caixa("sigef").onchange = () => { if (caixa("sigef").checked) caixa("layout").checked = true; };
      caixa("layout").onchange = () => { if (!caixa("layout").checked) caixa("sigef").checked = false; };
      d.querySelector("#modulos-gravar").onclick = async () => {
        const escolha = IDS.filter((m) => caixa(m).checked);
        try {
          const resp = await fetch("/api/modulos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ligados: escolha }) });
          const j = await resp.json(); if (!resp.ok || j.erro) throw new Error(j.erro || t("Falha ao guardar."));
          aplicar(j.ligados); fechar(j.ligados);
        } catch (e) { alert(t("Não foi possível guardar a escolha: {erro}", { erro: e.message })); }
      };
      const cfg = d.querySelector("#ia-config");
      if (cfg) fetch("/api/ia/config").then((r) => r.json()).then((r) => {
        const pre = document.createElement("pre"); pre.textContent = JSON.stringify(r.config, null, 2);
        cfg.textContent = (t("Na aplicação de IA, acrescente este servidor MCP (no Claude Desktop: Definições → Programador → Editar configuração, ficheiro claude_desktop_config.json) e reinicie-a. O Vértice tem de estar aberto; a IA só edita a página aberta do projeto e não guarda."));
        cfg.appendChild(pre);
      }).catch(() => { cfg.textContent = t("Não foi possível ler a configuração."); });
      d.showModal();
    });
  }

  window.MODULOS = { ligado: (m) => ligados.includes(m), lista: () => LISTA.map((m) => ({ ...m })), abrir, aplicar };
  fetch("/api/modulos").then((r) => r.json()).then((r) => {
    if (!r || !Array.isArray(r.ligados)) return;
    aplicar(r.ligados);
    const inicio = (location.pathname.split("/").pop() || "inicio.html") === "inicio.html";
    if (!r.escolhido && inicio) abrir({ primeira: true });
  }).catch(() => { /* sem servidor: fica a última escolha conhecida */ });
})();
