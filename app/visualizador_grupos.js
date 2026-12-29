/* visualizador_grupos.js — Pontos e grupos de pontos dentro do visualizador
 *
 * Separador "Pontos": bloco de visualização (tamanho, rótulos, cor por grupo/origem/código).
 * Separador "Grupos": o gestor dos grupos do projeto (os mesmos da página do projeto, grupos.py):
 *   - lista por prioridade, com à vista ou escondido na nuvem, "ver só este", cor, contagem e as condições em resumo;
 *   - selecionar os pontos de um grupo, enquadrá-los, CSV, mudar a origem, apagar;
 *   - criar e editar com o editor completo (códigos, descrição, números, origem, fonte, cota, zona desenhada,
 *     outros grupos, exclusões, "mostrar na planta como");
 *   - "Novo grupo com a seleção": os pontos selecionados no visualizador viram um grupo.
 * Usa a API que o picker.js expõe (window.picker) e as rotas /api/projetos/<id>/grupos...
 */
(() => {
  "use strict";
  const PARAMS = new URLSearchParams(location.search), PROJETO = PARAMS.get("projeto");
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const milhar = (n) => Number(n).toLocaleString("pt-PT");
  const CORES = ["#f2c200", "#4fc3f7", "#ff8a65", "#81c784", "#ba68c8", "#e57373", "#4db6ac", "#fff176", "#9575cd", "#f06292"];
  const api = (c) => `/api/projetos/${encodeURIComponent(PROJETO)}/${c}`;
  async function pedir(url, corpo) {
    const r = await fetch(url, corpo === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || `Erro ${r.status}`);
    return d;
  }
  const P = () => window.picker;
  const aviso = (t) => P()?.aviso?.(t);

  let grupos = [], total = 0, resumoPts = null, nomesCodigos = [], origens = [];

  /* ================================================================ estilo */
  const css = document.createElement("style");
  css.textContent = `
  #pk-grupos-caixa { display: none !important; }
  #vz-vis { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 10px; margin-bottom: 10px; font-size: 13px; }
  #vz-vis h3 { grid-column: 1 / -1; margin: 0 0 2px; font-size: 13px; color: var(--destaque, #f2c200); }
  #vz-vis label { display: flex; align-items: center; gap: 6px; color: #aab2ba; margin: 0; }
  #vz-vis label.col { flex-direction: column; align-items: stretch; gap: 2px; }
  #vz-vis .linha { grid-column: 1 / -1; display: flex; gap: 12px; flex-wrap: wrap; }
  #vz-vis .legenda { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 12px; color: #aab2ba; }
  #vz-vis .legenda i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 4px; }
`;
  document.head.appendChild(css);

  /* ================================================================ arranque: quando o painel do picker existe */
  const espera = setInterval(() => {
    const painel = document.getElementById("pk-painel");
    if (!painel || !P()?.vis || !painel.querySelector('[role=tabpanel][data-aba="lista"]')) return;
    clearInterval(espera);
    montarVisualizacao(painel);
    if (PROJETO) montarGrupos(painel);
    else { const t = document.getElementById("vz-tab-grupos"); if (t) t.hidden = true; }
  }, 200);

  /* ================================================================ separador Pontos: visualização */
  function montarVisualizacao(painel) {
    const v = P().vis();
    const d = document.createElement("div");
    d.id = "vz-vis";
    d.innerHTML = `<h3>${IDIOMA.t("Visualização")}</h3>
      <label class="col">${IDIOMA.t("Tamanho dos pontos")}<input type="range" id="vz-tam" min="2" max="10" step="1" value="${v.tam}"></label>
      <label class="col">${IDIOMA.t("Cor por")}<select id="vz-cor">
        <option value="grupo" ${v.corPor === "grupo" ? "selected" : ""}>${IDIOMA.t("Grupo")}</option>
        <option value="origem" ${v.corPor === "origem" ? "selected" : ""}>${IDIOMA.t("Origem")}</option>
        <option value="codigo" ${v.corPor === "codigo" ? "selected" : ""}>${IDIOMA.t("Código")}</option>
        <option value="unica" ${v.corPor === "unica" ? "selected" : ""}>${IDIOMA.t("Uma só cor")}</option></select></label>
      <div class="linha"><span style="color:#aab2ba">${IDIOMA.t("Rótulos:")}</span>
        <label><input type="checkbox" id="vz-r-num" ${v.num ? "checked" : ""}> ${IDIOMA.t("número")}</label>
        <label><input type="checkbox" id="vz-r-desc" ${v.desc ? "checked" : ""}> ${IDIOMA.t("descrição")}</label>
        <label><input type="checkbox" id="vz-r-cota" ${v.cota ? "checked" : ""}> ${IDIOMA.t("cota")}</label></div>
      <div class="legenda" id="vz-legenda"></div>`;
    painel.appendChild(d);   // o visualizador_paineis.js leva-o para o separador Pontos
    const mudar = () => {
      P().definirVis({ tam: +$("#vz-tam").value, corPor: $("#vz-cor").value,
                       num: $("#vz-r-num").checked, desc: $("#vz-r-desc").checked, cota: $("#vz-r-cota").checked });
      legenda();
    };
    d.querySelectorAll("input, select").forEach((x) => x.addEventListener(x.type === "range" ? "input" : "change", mudar));
    legenda();
  }
  function legenda() {
    const alvo = $("#vz-legenda"); if (!alvo) return;
    const corPor = P().vis().corPor;
    alvo.innerHTML = corPor === "grupo" && grupos.length
      ? grupos.map((g, i) => `<span><i style="background:${esc(g.cor || CORES[i % CORES.length])}"></i>${esc(g.nome)}</span>`).join("") + `<span><i style="background:#f2c200"></i>${IDIOMA.t("sem grupo")}</span>`
      : corPor === "grupo" ? `<span>${IDIOMA.t("Sem grupos: todos a amarelo.")}</span>` : "";
  }

  /* ================================================================ separador Grupos (gestor comum: grupos_gestor.js) */
  let gestor = null;
  function comprimir(nums) {   // [1,2,3,7,"PT3"] -> "1-3, 7, PT3"
    const ints = [...new Set(nums.filter((n) => /^\d+$/.test(n)).map(Number))].sort((a, b) => a - b), outros = nums.filter((n) => !/^\d+$/.test(n));
    const partes = [];
    for (let i = 0; i < ints.length; ) { let j = i; while (j + 1 < ints.length && ints[j + 1] === ints[j] + 1) j++; partes.push(i === j ? `${ints[i]}` : `${ints[i]}-${ints[j]}`); i = j + 1; }
    return [...partes, ...outros].join(", ");
  }
  const dizerVista = () => aviso(P().visivel() < P().total()
    ? IDIOMA.t("A mostrar {vis} de {n} pontos.", { vis: milhar(P().visivel()), n: milhar(P().total()) }) : IDIOMA.t("A mostrar todos os pontos."));
  function montarGrupos(painel) {
    const d = document.createElement("div");
    d.id = "gr-bloco";
    painel.appendChild(d);   // o visualizador_paineis.js leva-o para o separador Grupos
    gestor = window.GestorGrupos(d, {
      projeto: PROJETO,
      pontos: () => P().pontos(),
      nota: IDIOMA.t("Desmarque um grupo para esconder os pontos dele; ◉ mostra só esse grupo. Cada ponto toma a cor do primeiro grupo a que pertence (de cima para baixo). Os grupos são dinâmicos: um ponto novo que cumpra as condições entra sozinho."),
      ativos: () => P().gruposAtivos(),
      definirAtivos: (ids) => P().definirAtivos(ids),
      mostra: (id) => P().mostraGrupo(id),
      mudarMostra: (id, on) => { P().mudarGrupo(id, on); dizerVista(); },
      aviso,
      depoisDeGravar: () => P().recarregarGrupos(),
      contagem: () => `à vista: ${milhar(P().visivel())}`,
      aoMudar: (lista) => { grupos = lista; legenda(); },
      acoes: [{ id: "so", simbolo: "◉", titulo: IDIOMA.t("Ver só este grupo (outra vez: voltar ao que estava)"),
                ligado: (g) => { const a = P().gruposAtivos(); return a.length === 1 && a[0] === g.id; },
                fazer: (g) => { P().soGrupo(g.id); dizerVista(); } },
              { id: "sel", simbolo: "◎", titulo: IDIOMA.t("Selecionar os pontos do grupo e enquadrá-los"),
                fazer: (g, nums) => { if (!P().mostraGrupo(g.id)) P().mudarGrupo(g.id, true);
                  const n = P().selecionarNums(nums); P().enquadrarNums(nums);
                  aviso(IDIOMA.t("{n} pontos de “{nome}” selecionados. No separador Pontos pode editá-los, exportá-los ou arquivá-los.", { n: milhar(n), nome: g.nome })); } }],
      topo: [{ id: "sel", rotulo: IDIOMA.t("Novo grupo com a seleção"),
               estado: () => { const n = P().selecionadosNums().length; return { ativo: n > 0, rotulo: n ? IDIOMA.t("Novo grupo com a seleção ({n})", { n: milhar(n) }) : IDIOMA.t("Novo grupo com a seleção") }; },
               fazer: async () => {
                 const nums = P().selecionadosNums(); if (!nums.length) return;
                 const nome = await window.PEDIR.um(IDIOMA.t("Nome do grupo com os {n} pontos selecionados:", { n: nums.length }), "Seleção");
                 if (!nome?.trim()) return;
                 await gestor.gravarNovo({ nome: nome.trim(), incluir: { numeros: comprimir(nums) } });
               } }],
      rotuloPrevia: IDIOMA.t("Selecionar na nuvem"),
      selecionarPrevia: (nums) => { P().selecionarNums(nums); P().enquadrarNums(nums);
        aviso(IDIOMA.t("{nums} pontos selecionados na nuvem (o grupo ainda não está guardado).", { nums: milhar(nums.length) })); },
    });
    window.addEventListener("picker:mudou", () => gestor.atualizarTopo());
  }
})();
