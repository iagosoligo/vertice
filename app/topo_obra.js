// topo_obra.js — Gestor da obra (separador "Obra" da barra lateral): estradas, rotundas e ligações como objetos.
//   Cada objeto: mostrar/esconder no mapa, cor, nome e resumo, abrir para editar, renomear, duplicar, apagar.
//   Tudo se guarda sozinho (gravação automática em topo_estradas/topo_rotundas/topo_ligacoes): criar ou abrir
//   outro objeto nunca perde o que estava aberto.
(function () {
  "use strict";
  const G = window.ESTRADA_GEO;
  const fmt = (v, c = 0) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
  const PADRAO = { estrada: "#ff6b6b", rotunda: "#ff6b6b", ligacao: "#ff6b6b" };
  const TIPOS = [
    { tipo: "estrada", titulo: IDIOMA.t("Estradas"), api: () => window.ESTRADAS,
      info: (e) => { const g = G.diretriz(e.pis, e.pk0); if (g.erro) return IDIOMA.t("diretriz por acabar");
        return IDIOMA.t("{comprimento} m · {n} curvas", { comprimento: fmt(g.comprimento, 1), n: g.curvas.length }) + (window.SECCAO?.temSeccao?.(e) ? IDIOMA.t(" · com secção") : "") + (e.sobre?.ativa ? IDIOMA.t(" · sobreelevação") : ""); } },
    { tipo: "rotunda", titulo: IDIOMA.t("Rotundas"), api: () => window.ROTUNDAS,
      info: (r) => IDIOMA.t("R {R} m · anel {anel} m · {n} ramos", { R: fmt(r.Re, 1), anel: fmt(r.anel, 1), n: r.ramos?.length || 0 }) },
    { tipo: "ligacao", titulo: IDIOMA.t("Ligações"), api: () => window.LIGACOES,
      info: (l) => { const es = window.ESTRADAS?.lista?.() || [], n = (id) => es.find((e) => e.id === id)?.nome || "?";
        return `${n(l.principal)} × ${n(l.secundaria)}`; } },
  ];

  const css = document.createElement("style");
  css.textContent = `
  #obra-estradas, #obra-rotundas, #obra-ligacoes { display: none; }
  #obra-gestor .topo { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 10px; }
  #obra-gestor h4 { margin: 12px 0 4px; font-size: 12px; color: var(--suave); text-transform: uppercase; letter-spacing: .04em; display: flex; justify-content: space-between; }
  #obra-gestor .obj { display: grid; grid-template-columns: 16px 22px 1fr auto; gap: 6px; align-items: center; padding: 6px 6px; border: 1px solid transparent; border-bottom-color: var(--linha); }
  #obra-gestor .obj.aberto { border: 1px solid var(--destaque); border-radius: 6px; }
  #obra-gestor .obj input[type=color] { width: 20px; height: 20px; padding: 0; border: 1px solid #3a434b; background: none; cursor: pointer; }
  #obra-gestor .obj input[type=checkbox] { margin: 0; }
  #obra-gestor .nm { min-width: 0; font-size: 13px; }
  #obra-gestor .nm b { font-weight: 600; }
  #obra-gestor .nm small { display: block; color: var(--suave); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #obra-gestor .etq { font-size: 10px; padding: 0 5px; border-radius: 3px; margin-left: 4px; font-weight: 600; background: var(--destaque); color: #1c2126; }
  #obra-gestor .bts { display: flex; gap: 2px; }
  #obra-gestor .bts button, #obra-gestor .bts select { padding: 2px 6px; font-size: 12px; width: auto; }
  #obra-gestor .bts select { width: 26px; }
  #obra-gestor .vazio { color: var(--suave); font-size: 12px; margin: 2px 0 6px; }`;
  document.head.appendChild(css);

  const caixa = document.createElement("section");
  caixa.id = "obra-gestor";
  document.querySelector('[role=tabpanel][data-aba="obra"] .titulo-painel')?.after(caixa);

  function abertoDe(t) { return t.api()?.atual?.()?.id || null; }
  // filtro: null mostra os três tipos; "estrada" | "rotunda" | "ligacao" só um (separadores da Obra, topo_navegacao.js)
  let filtro = null;
  const NOVOS = {
    estrada: `<button class="principal" data-novo="estrada" title="${IDIOMA.t("Desenhe o eixo no mapa: clique os PI e termine com duplo clique")}">${IDIOMA.t("+ Estrada")}</button>
        <button data-novo="dxf" title="${IDIOMA.t("Eixo a partir de uma polilinha de um DXF (com os arcos)")}">${IDIOMA.t("Eixo de DXF…")}</button>`,
    rotunda: `<button data-novo="rotunda" title="${IDIOMA.t("Clique no centro da rotunda")}">${IDIOMA.t("+ Rotunda")}</button>`,
    ligacao: `<button data-novo="ligacao" title="${IDIOMA.t("Entroncamento em T ou cruzamento entre duas estradas")}">${IDIOMA.t("+ Ligação")}</button>` };
  function atualizar() {
    if (!TIPOS.every((t) => t.api())) return;
    const tipos = filtro ? TIPOS.filter((t) => t.tipo === filtro) : TIPOS;
    caixa.innerHTML = `
      <div class="topo">
        ${tipos.map((t) => NOVOS[t.tipo]).join("")}
      </div>
      <p class="nota" style="margin-top:0">${IDIOMA.t("Tudo o que se faz fica guardado sozinho. Marque para mostrar no mapa; ✎ abre para editar.")}</p>
      ${tipos.map((t) => {
        const lista = t.api().lista() || [], aberto = abertoDe(t);
        return `<h4><span>${t.titulo}</span><span>${lista.length}</span></h4>` + (lista.length ? lista.map((o) => `
          <div class="obj ${o.id === aberto ? "aberto" : ""}">
            <input type="checkbox" data-vis="${t.tipo}:${escapar(o.id)}" ${o.visivel === false && o.id !== aberto ? "" : "checked"} ${o.id === aberto ? "disabled" : ""} title="${IDIOMA.t("Mostrar no mapa")}" aria-label="${IDIOMA.t("Mostrar {nome}", { nome: escapar(o.nome) })}">
            <input type="color" data-cor="${t.tipo}:${escapar(o.id)}" value="${escapar(o.cor || PADRAO[t.tipo])}" title="${IDIOMA.t("Cor no mapa")}" aria-label="${IDIOMA.t("Cor de {nome}", { nome: escapar(o.nome) })}">
            <span class="nm"><b>${escapar(o.nome)}</b>${o.id === aberto ? `<span class="etq">${IDIOMA.t("EM EDIÇÃO")}</span>` : ""}<small>${escapar(t.info(o))}</small></span>
            <span class="bts">${o.id === aberto ? `<button data-fechar="${t.tipo}" title="${IDIOMA.t("Fechar o editor (fica guardado)")}">✕</button>`
                                                   : `<button data-abrir="${t.tipo}:${escapar(o.id)}" title="${IDIOMA.t("Abrir para editar")}">✎</button>`}
              <select data-mais="${t.tipo}:${escapar(o.id)}" title="${IDIOMA.t("Mais ações")}" aria-label="${IDIOMA.t("Mais ações de {nome}", { nome: escapar(o.nome) })}"><option value="">⋯</option>
                <option value="nome">${IDIOMA.t("Renomear…")}</option><option value="dup">${IDIOMA.t("Duplicar")}</option><option value="apagar">${IDIOMA.t("Apagar")}</option></select></span>
          </div>`).join("") : `<p class="vazio">${IDIOMA.t("Ainda nenhuma.")}</p>`);
      }).join("")}
      <div class="grupo-botoes" style="margin-top:12px"><button data-novo="obra-dxf" title="${IDIOMA.t("Estradas, rotundas e ligações numa só superfície (3DFACE)")}">${IDIOMA.t("Superfície da obra (DXF)")}</button></div>`;
    caixa.querySelector("[data-novo=estrada]")?.classList.toggle("principal", !(window.ESTRADAS.lista() || []).length);   // o próximo passo
    ligar();
  }
  const tipoDe = (t) => TIPOS.find((x) => x.tipo === t);
  // só um editor aberto de cada vez (os painéis ficam no mesmo sítio)
  function fecharOutros(tipo) { for (const t of TIPOS) if (t.tipo !== tipo && abertoDe(t)) t.api().fechar(); }
  function ligar() {
    caixa.querySelectorAll("[data-novo]").forEach((b) => b.onclick = () => {
      const v = b.dataset.novo;
      if (v === "estrada") { fecharOutros("estrada"); window.ESTRADAS.novaDesenhada(); }
      else if (v === "dxf") { fecharOutros("estrada"); window.ESTRADAS.importarDXF(); }
      else if (v === "rotunda") { fecharOutros("rotunda"); window.ROTUNDAS.nova(); }
      else if (v === "ligacao") { fecharOutros("ligacao"); window.LIGACOES.nova(); }
      else if (v === "obra-dxf") window.LIGACOES.dxfObra();
    });
    caixa.querySelectorAll("[data-abrir]").forEach((b) => b.onclick = () => {
      const [t, id] = b.dataset.abrir.split(":"); fecharOutros(t); tipoDe(t).api().abrir(id); atualizar();
    });
    caixa.querySelectorAll("[data-fechar]").forEach((b) => b.onclick = () => { tipoDe(b.dataset.fechar).api().fechar(); atualizar(); });
    caixa.querySelectorAll("[data-vis]").forEach((x) => x.onchange = () => {
      const [t, id] = x.dataset.vis.split(":"); tipoDe(t).api().alterar(id, { visivel: x.checked });
    });
    caixa.querySelectorAll("[data-cor]").forEach((x) => x.onchange = () => {
      const [t, id] = x.dataset.cor.split(":"); tipoDe(t).api().alterar(id, { cor: x.value });
    });
    caixa.querySelectorAll("[data-mais]").forEach((s) => s.onchange = async () => {
      const [t, id] = s.dataset.mais.split(":"), acao = s.value, api = tipoDe(t).api(), o = api.lista().find((x) => x.id === id);
      s.value = ""; if (!o) return;
      if (acao === "nome") {
        const n = await window.PEDIR.um(IDIOMA.t("Novo nome:"), o.nome); if (!n?.trim()) return;
        api.alterar(id, { nome: n.trim() });
      } else if (acao === "dup") { api.duplicar(id); mensagem(IDIOMA.t("“{nome}” duplicada.", { nome: o.nome })); }
      else if (acao === "apagar") {
        const ligadas = t === "estrada" ? [...(window.ROTUNDAS.lista() || []).filter((r) => r.ramos?.some((q) => q.estrada === id)).map((r) => r.nome),
                                            ...(window.LIGACOES.lista() || []).filter((l) => l.principal === id || l.secundaria === id).map((l) => l.nome)] : [];
        window.HISTORICO.apagar(ligadas.length ? IDIOMA.t("“{nome}” apagada. Ficam sem esta estrada: {lista}.", { nome: o.nome, lista: ligadas.join(", ") }) : IDIOMA.t("“{nome}” apagada.", { nome: o.nome }), () => api.apagar(id));
      }
      atualizar();
    });
  }

  // as listas mudam também por fora (carregar a superfície, gravação automática): atualiza com calma
  let t = null;
  window.OBRA = { atualizar: () => { clearTimeout(t); t = setTimeout(atualizar, 60); },
                  filtrar: (f) => { filtro = TIPOS.some((x) => x.tipo === f) ? f : null; atualizar(); } };
  const carregarAnterior = window.carregarSuperficie;
  window.carregarSuperficie = (d) => { carregarAnterior(d); window.OBRA.atualizar(); };
  setTimeout(atualizar, 0);
})();
