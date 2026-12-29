/* grupos_gestor.js — Gestor dos grupos de pontos de um projeto, comum ao visualizador e à Superfície
 *
 *   window.GestorGrupos(caixa, opcoes) monta na "caixa" a lista e o editor dos grupos (os mesmos da página
 *   do projeto, avaliados no servidor por grupos.py). Cada página diz o que é seu através das opções:
 *     projeto            id do projeto
 *     pontos()           [{ num, x, y }] para o mini-mapa da zona (coordenadas reais)
 *     ativos() / definirAtivos(ids)   grupos marcados (filtro e cor no ecrã da página)
 *     mostra(id) / mudarMostra(id, on)   em vez do filtro acima, a caixa é "à vista": desmarcar esconde o grupo
 *     acoes[].ligado(g)   ação que fica ligada (botão premido)
 *     aviso(texto)       mensagem para o utilizador
 *     depoisDeGravar()   (async) a página volta a ler as pertenças (ex.: o picker recarrega os grupos)
 *     contagem()         texto extra no fim da lista (ex.: "à vista: 81")
 *     acoes              [{ id, simbolo, titulo, fazer(grupo, numeros) }] botões próprios em cada grupo
 *     topo               [{ id, rotulo, principal, fazer(), ativo() }] botões em cima (além de IDIOMA.t("Novo grupo"))
 *     selecionarPrevia(numeros)   opcional: mostra na página os pontos de um grupo ainda por guardar
 *   Devolve { carregar, grupos, gravarNovo(grupo) }.
 */
(() => {
  "use strict";
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const milhar = (n) => Number(n).toLocaleString(IDIOMA.locale);
  const CORES = ["#f2c200", "#4fc3f7", "#ff8a65", "#81c784", "#ba68c8", "#e57373", "#4db6ac", "#fff176", "#9575cd", "#f06292"];
  async function pedir(url, corpo) {
    const r = await fetch(url, corpo === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || IDIOMA.t("Erro {status}", { status: r.status }));
    return d;
  }

  const css = document.createElement("style");
  css.textContent = `
  .gg { font-size: 13px; }
  .gg .topo { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 6px; }
  .gg .nota { color: #8b949c; font-size: 12px; margin: 4px 0 8px; }
  .gg .gr { display: grid; grid-template-columns: 16px 22px 1fr auto; gap: 6px; align-items: center; padding: 6px 4px; border-bottom: 1px solid #2a3138; }
  .gg .gr input[type=color] { width: 20px; height: 20px; padding: 0; border: 1px solid #3a434b; background: none; cursor: pointer; }
  .gg .gr .nm { min-width: 0; }
  .gg .gr .nm b { font-weight: 600; }
  .gg .gr .nm .n { color: #f2c200; margin-left: 4px; }
  .gg .gr .nm small { display: block; color: #8b949c; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .gg .gr .bts { display: flex; gap: 2px; }
  .gg .gr.duas .nm, .gg .gr.duas .bts { grid-column: 3 / -1; }   /* muitas ações: os botões por baixo do nome */
  .gg .gr .bts button, .gg .gr .bts select { padding: 2px 5px; font-size: 12px; width: auto; }
  .gg .gr .bts button[aria-pressed=true] { background: #f2c200; color: #1c2126; }
  .gg .gr .bts select { width: 26px !important; }
  .gg .ed { border: 1px solid #f2c200; border-radius: 6px; padding: 8px; margin-top: 8px; display: grid; gap: 6px; }
  .gg .ed h4 { margin: 6px 0 0; font-size: 12px; color: #f2c200; text-transform: uppercase; letter-spacing: .03em; }
  .gg .ed label { display: flex; flex-direction: column; gap: 2px; color: #aab2ba; font-size: 12px; margin: 0; }
  .gg .ed .par { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .gg .ed .fichas { display: flex; flex-wrap: wrap; gap: 3px; }
  .gg .ed .fichas label { flex-direction: row; align-items: center; gap: 4px; padding: 2px 7px; border: 1px solid #3a434b; border-radius: 10px; cursor: pointer; color: #e6e8ea; }
  .gg .ed .fichas label:has(input:checked) { border-color: #f2c200; background: rgba(242,194,0,.12); }
  .gg .ed .fichas input { margin: 0; width: auto; }
  .gg .ed .conta b { color: #f2c200; }
  .gg .ed canvas { width: 100%; height: 220px; background: #12161a; border: 1px solid #3a434b; border-radius: 4px; cursor: crosshair; display: block; }
  .gg .ed .acoes { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }`;
  document.head.appendChild(css);

  window.GestorGrupos = function (caixa, O) {
    // sem ativos()/definirAtivos() (página sem mapa nem nuvem, como a do Projeto): não há filtro "mostrar"
    const semFiltro = typeof O.ativos !== "function";
    if (semFiltro) { O = { ...O, ativos: () => [], definirAtivos: () => {} }; }
    const api = (c) => `/api/projetos/${encodeURIComponent(O.projeto)}/${c}`;
    const aviso = (t) => O.aviso?.(t);
    let grupos = [], total = 0, resumoPts = null, nomesCodigos = [], origens = [], emEdicao = null, zona = [], vista = null;
    let estPonto = [], estEtiqueta = [], camadas = [];   // estilos da biblioteca (separador Códigos)
    const q = (s) => caixa.querySelector(s) || document.getElementById("doca-corpo")?.querySelector(s);   // o mapa da zona pode estar na doca

    caixa.classList.add("gg");
    caixa.innerHTML = `
      <div class="topo"><button class="principal" data-gg="novo">${IDIOMA.t("Novo grupo")}</button>${(O.topo || []).map((t) => `<button data-gg-topo="${esc(t.id)}">${esc(t.rotulo)}</button>`).join("")}</div>
      <p class="nota">${esc(O.nota || IDIOMA.t("Marque grupos para mostrar só esses pontos. Cada ponto toma a cor do primeiro grupo a que pertence (de cima para baixo). Os grupos são dinâmicos: um ponto novo que cumpra as condições entra sozinho."))}</p>
      <div data-gg="lista"></div>
      <div class="ed" data-gg="ed" hidden></div>`;
    q('[data-gg="novo"]').onclick = () => abrirEditor(null);
    for (const t of O.topo || []) q(`[data-gg-topo="${t.id}"]`).onclick = () => t.fazer();
    const atualizarTopo = () => { for (const t of O.topo || []) { const b = q(`[data-gg-topo="${t.id}"]`); if (b && t.estado) { const e = t.estado(); b.disabled = !e.ativo; b.textContent = e.rotulo; } } };
    pedir("/api/topo/biblioteca").then((lib) => {
      nomesCodigos = [...(lib.codigos || []).map((c) => c.nome), lib.geral?.nome || IDIOMA.t("Geral")];
      origens = lib.origens || [];
      estPonto = Object.keys(lib.estilos_ponto || {}); estEtiqueta = Object.keys(lib.estilos_etiqueta || {});
      camadas = [...new Set([...(lib.camadas || []).map((c) => c.nome), ...(lib.codigos || []).map((c) => c.camada), lib.geral?.camada].filter(Boolean))];   // as padrão da Biblioteca primeiro
    }).catch(() => {});

    async function carregar() {
      try {
        const [g, r] = await Promise.all([pedir(api("grupos")), pedir(api("pontos/resumo"))]);
        grupos = g.grupos; total = g.total; resumoPts = r;
      } catch (e) { return; }
      lista(); O.aoMudar?.(grupos);
    }
    function lista() {
      const ativos = new Set(O.ativos());
      q('[data-gg="lista"]').innerHTML = grupos.length ? grupos.map((g, i) => `
        <div class="gr${(O.acoes || []).length > 3 ? " duas" : ""}">
          ${semFiltro ? "<span></span>" : `<input type="checkbox" data-mostrar="${i}" ${(O.mostra ? O.mostra(g.id) : ativos.has(g.id)) ? "checked" : ""} title="${O.mostra ? IDIOMA.t("À vista: desmarque para esconder os pontos do grupo") : IDIOMA.t("Mostrar só os grupos marcados")}" aria-label="${IDIOMA.t("Mostrar {nome}", { nome: esc(g.nome) })}">`}
          <input type="color" data-cor="${i}" value="${esc(g.cor || CORES[i % CORES.length])}" title="${IDIOMA.t("Cor do grupo")}" aria-label="${IDIOMA.t("Cor de {nome}", { nome: esc(g.nome) })}">
          <span class="nm"><b>${esc(g.nome)}</b><span class="n">${milhar(g.pontos)}</span>
            <small title="${esc(g.resumo)}">${esc(g.resumo)}${estiloTxt(g)}</small></span>
          <span class="bts">
            <button data-subir="${i}" ${i ? "" : "disabled"} title="${IDIOMA.t("Subir na prioridade")}">▲</button>
            ${(O.acoes || []).map((a) => `<button data-acao="${esc(a.id)}:${i}" title="${esc(a.titulo)}"${a.ligado ? ` aria-pressed="${a.ligado(g)}"` : ""}>${esc(a.simbolo)}</button>`).join("")}
            <button data-editar="${i}" title="${IDIOMA.t("Editar as condições")}">✎</button>
            <select data-mais="${i}" title="${IDIOMA.t("Mais ações")}" aria-label="${IDIOMA.t("Mais ações de {nome}", { nome: esc(g.nome) })}"><option value="">⋯</option>
              <option value="csv:PENZD">${IDIOMA.t("Exportar CSV (PENZD)")}</option><option value="csv:PNEZD">${IDIOMA.t("Exportar CSV (PNEZD)")}</option>
              <option value="origem">${IDIOMA.t("Mudar a origem dos pontos…")}</option><option value="dup">${IDIOMA.t("Duplicar")}</option><option value="apagar">${IDIOMA.t("Apagar")}</option></select>
          </span>
        </div>`).join("") + `<p class="nota">${IDIOMA.t("Todos os pontos do projeto: {n}", { n: milhar(total) })}${O.contagem ? " · " + esc(O.contagem()) : ""}</p>`
        : `<p class="nota">${IDIOMA.t("Ainda sem grupos. Crie o primeiro com “Novo grupo”.")}</p>`;
      const L = q('[data-gg="lista"]');
      L.querySelectorAll("[data-mostrar]").forEach((x) => x.onchange = () => {
        const ids = new Set(O.ativos()), g = grupos[+x.dataset.mostrar];
        if (O.mostra) { O.mudarMostra(g.id, x.checked); lista(); return; }
        x.checked ? ids.add(g.id) : ids.delete(g.id);
        O.definirAtivos([...ids]); lista();
      });
      L.querySelectorAll("[data-cor]").forEach((x) => x.onchange = () => { grupos[+x.dataset.cor].cor = x.value; gravar(); });
      L.querySelectorAll("[data-subir]").forEach((b) => b.onclick = () => { const i = +b.dataset.subir; [grupos[i - 1], grupos[i]] = [grupos[i], grupos[i - 1]]; gravar(IDIOMA.t("Prioridade atualizada.")); });
      L.querySelectorAll("[data-acao]").forEach((b) => b.onclick = async () => {
        const [id, i] = b.dataset.acao.split(":"), g = grupos[+i], a = O.acoes.find((x) => x.id === id);
        const m = (await pedir(api("grupos/membros"))).grupos.find((x) => x.id === g.id);
        a.fazer(g, m?.numeros || []);
        if (O.mostra) lista();
      });
      L.querySelectorAll("[data-editar]").forEach((b) => b.onclick = () => abrirEditor(grupos[+b.dataset.editar]));
      L.querySelectorAll("[data-mais]").forEach((s) => s.onchange = () => { const v = s.value; s.value = ""; mais(grupos[+s.dataset.mais], v); });
      atualizarTopo();
    }
    const paraGravar = () => grupos.map(({ id, nome, incluir, excluir, mostrar_como, cor, estilo_ponto, estilo_etiqueta, camada }) =>
      ({ id, nome, incluir, excluir, mostrar_como, cor, estilo_ponto, estilo_etiqueta, camada }));
    const estiloTxt = (g) => {
      const p = [];
      if (g.mostrar_como) p.push(IDIOMA.t("como {mostrar_como}", { mostrar_como: g.mostrar_como }));
      if (g.estilo_ponto) p.push(IDIOMA.t("ponto {estilo_ponto}", { estilo_ponto: g.estilo_ponto }));
      if (g.estilo_etiqueta) p.push(g.estilo_etiqueta === "__nenhuma" ? IDIOMA.t("sem etiqueta") : IDIOMA.t("etiqueta {estilo_etiqueta}", { estilo_etiqueta: g.estilo_etiqueta }));
      if (g.camada) p.push(IDIOMA.t("camada {camada}", { camada: g.camada }));
      return p.length ? " · " + IDIOMA.t("na planta: {lista}", { lista: esc(p.join(", ")) }) : "";
    };
    async function gravar(texto) {
      try {
        const r = await pedir(api("grupos"), { grupos: paraGravar() });
        grupos = r.grupos; total = r.total;
        await O.depoisDeGravar?.();
        lista(); O.aoMudar?.(grupos); if (texto) aviso(texto);
        return true;
      } catch (e) { aviso(IDIOMA.t("Não foi possível guardar os grupos: ") + e.message); await carregar(); return false; }
    }
    async function mais(g, acao) {
      if (!acao) return;
      if (acao.startsWith("csv:")) {
        const fmt = acao.slice(4), r = await pedir(api(`grupos/${encodeURIComponent(g.id)}/csv?formato=${fmt}`));
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([r.texto], { type: "text/csv" }));
        a.download = `${g.nome}_${fmt}.csv`.replace(/[^\w\-. ]+/g, "_"); a.click(); URL.revokeObjectURL(a.href);
        aviso(IDIOMA.t("{pontos} pontos de “{nome}” exportados em {fmt}.", { pontos: r.pontos, nome: g.nome, fmt }));
      } else if (acao === "origem") {
        const v = await window.PEDIR.um(IDIOMA.t("Origem dos {n} pontos de “{nome}”:", { n: g.pontos, nome: g.nome }), "", { obrigatorio: false, sugestoes: origens });
        if (v === null) return;
        const r = await pedir(api(`grupos/${encodeURIComponent(g.id)}/origem`), { origem: v.trim() });
        aviso(v.trim() ? IDIOMA.t("{n} pontos passaram a {origem}.", { n: r.alterados, origem: v.trim() }) : IDIOMA.t("{n} pontos passaram a sem origem.", { n: r.alterados }));
        carregar();
      } else if (acao === "dup") {
        const c = structuredClone(g); c.id = "g" + Date.now().toString(36); c.nome = novoNome(g.nome + " " + IDIOMA.t("(cópia)"));
        grupos.splice(grupos.indexOf(g) + 1, 0, c); gravar(IDIOMA.t("Grupo “{nome}” criado.", { nome: c.nome }));
      } else if (acao === "apagar") {
        if (!confirm(IDIOMA.t("Apagar o grupo “{nome}”? Os pontos não são apagados.", { nome: g.nome }))) return;
        grupos = grupos.filter((x) => x !== g).map((x) => ({ ...x,
          incluir: { ...x.incluir, grupos: (x.incluir?.grupos || []).filter((k) => k !== g.id) },
          excluir: { ...x.excluir, grupos: (x.excluir?.grupos || []).filter((k) => k !== g.id) } }));
        O.definirAtivos(O.ativos().filter((k) => k !== g.id));
        gravar(IDIOMA.t("Grupo “{nome}” apagado.", { nome: g.nome }));
      }
    }
    function novoNome(base) { let n = base, k = 2; while (grupos.some((g) => g.nome.toLowerCase() === n.toLowerCase())) n = `${base} ${k++}`; return n; }
    // novo grupo já feito (ex.: com os pontos selecionados no visualizador)
    async function gravarNovo(g) {
      if (grupos.some((x) => x.nome.toLowerCase() === g.nome.toLowerCase())) { aviso(IDIOMA.t("Já existe um grupo com esse nome.")); return false; }
      grupos.push({ id: "g" + Date.now().toString(36), incluir: {}, excluir: {}, mostrar_como: null, cor: CORES[grupos.length % CORES.length], ...g });
      return gravar(IDIOMA.t("Grupo “{nome}” criado.", { nome: g.nome }));
    }

    /* -- editor */
    const numOuNada = (v) => { const t = String(v).trim().replace(",", "."); return t === "" || isNaN(+t) ? null : +t; };
    const fichas = (opcoes, marcadas, attr) => opcoes.length
      ? opcoes.map(([v, r]) => `<label><input type="checkbox" ${attr}="${esc(v)}" ${marcadas.includes(v) ? "checked" : ""}>${esc(r)}</label>`).join("")
      : `<span style="color:#8b949c">${IDIOMA.t("(nenhuma)")}</span>`;
    function abrirEditor(g) {
      emEdicao = g ? structuredClone(g) : { id: "g" + Date.now().toString(36), nome: "", incluir: {}, excluir: {}, mostrar_como: null, cor: CORES[grupos.length % CORES.length] };
      const inc = emEdicao.incluir || {}, exc = emEdicao.excluir || {};
      zona = Array.isArray(inc.zona) && inc.zona.length >= 3 ? inc.zona.map((p) => [+p[0], +p[1]]) : [];
      const ors = [...new Set([...origens, ...Object.keys(resumoPts?.por_origem || {}).filter((o) => o !== "Sem origem")])];
      const opOr = [...ors.map((o) => [o, o]), ["", "(vazia)"]];
      const outros = grupos.filter((x) => x.id !== emEdicao.id).map((x) => [x.id, x.nome]);
      window.DOCA?.fechar("grupos");
      const ed = q('[data-gg="ed"]');
      ed.hidden = false;
      ed.innerHTML = `
        <div class="par"><label>${IDIOMA.t("Nome")}<input type="text" data-c="nome" value="${esc(emEdicao.nome)}"></label><label>${IDIOMA.t("Cor")}<input type="color" data-c="cor" value="${esc(emEdicao.cor)}"></label></div>
        <h4>${IDIOMA.t("Incluir quando cumpre todas")}</h4>
        <label>${IDIOMA.t("Códigos")}<input type="text" data-c="codigos" value="${esc(inc.codigos || "")}" placeholder="${IDIOMA.t("ex.: TN, CRT*, M?")}"></label>
        <div class="par"><label>${IDIOMA.t("Descrição contém")}<input type="text" data-c="desc" value="${esc(inc.descricao || "")}"></label>
          <label>${IDIOMA.t("Números")}<input type="text" data-c="nums" value="${esc(inc.numeros || "")}" placeholder="1-500, 905"></label></div>
        <label>${IDIOMA.t("Origem")}<span class="fichas">${fichas(opOr, inc.origens || [], "data-io")}</span></label>
        <label>${IDIOMA.t("Fonte")}<span class="fichas">${fichas((resumoPts?.fontes || []).map((f) => [f.fonte, f.nome]), inc.fontes || [], "data-if")}</span></label>
        <div class="par"><label>${IDIOMA.t("Cota mín.")}<input type="text" data-c="c0" value="${inc.cota?.[0] ?? ""}"></label><label>${IDIOMA.t("Cota máx.")}<input type="text" data-c="c1" value="${inc.cota?.[1] ?? ""}"></label></div>
        <label>${IDIOMA.t("Zona")} <span style="color:#8b949c">${IDIOMA.t("(clique para pôr vértices; arraste para mover; roda para aproximar)")}</span><canvas data-c="mapa"></canvas></label>
        <div class="acoes"><span data-c="zona" style="color:#8b949c"></span><button data-c="zdesf">${IDIOMA.t("Desfazer vértice")}</button><button data-c="ztirar">${IDIOMA.t("Tirar a zona")}</button>${window.DOCA ? `<button data-c="zdoca" title="${IDIOMA.t("O mapa da zona abre-se em baixo, em grande")}">${IDIOMA.t("Zona maior (em baixo)")}</button>` : ""}</div>
        <label>${IDIOMA.t("Mais os pontos dos grupos")}<span class="fichas">${fichas(outros, inc.grupos || [], "data-ig")}</span></label>
        <h4>${IDIOMA.t("Excluir quando cumpre alguma")}</h4>
        <div class="par"><label>${IDIOMA.t("Códigos")}<input type="text" data-c="xcod" value="${esc(exc.codigos || "")}"></label><label>${IDIOMA.t("Números")}<input type="text" data-c="xnum" value="${esc(exc.numeros || "")}"></label></div>
        <label>${IDIOMA.t("Origem")}<span class="fichas">${fichas(opOr, exc.origens || [], "data-xo")}</span></label>
        <label>${IDIOMA.t("Pontos dos grupos")}<span class="fichas">${fichas(outros, exc.grupos || [], "data-xg")}</span></label>
        <h4>${IDIOMA.t("Na planta (DXF e vista Planta)")}</h4>
        <div class="par">
          <label>${IDIOMA.t("Estilo do ponto")}<select data-c="eponto"><option value="">${IDIOMA.t("O do código")}</option>
            ${[...new Set([...estPonto, emEdicao.estilo_ponto].filter(Boolean))].map((n) => `<option ${n === emEdicao.estilo_ponto ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
          <label>${IDIOMA.t("Estilo da etiqueta")}<select data-c="eetq"><option value="">${IDIOMA.t("O do código")}</option>
            <option value="__nenhuma" ${emEdicao.estilo_etiqueta === "__nenhuma" ? "selected" : ""}>${IDIOMA.t("Sem etiqueta")}</option>
            ${[...new Set([...estEtiqueta, emEdicao.estilo_etiqueta].filter((n) => n && n !== "__nenhuma"))].map((n) => `<option ${n === emEdicao.estilo_etiqueta ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
        </div>
        <div class="par">
          <label>${IDIOMA.t("Camada")}<input type="text" data-c="camada" list="gg-camadas" value="${esc(emEdicao.camada || "")}" placeholder="${IDIOMA.t("A do código")}"><datalist id="gg-camadas">${camadas.map((c) => `<option value="${esc(c)}">`).join("")}</datalist></label>
          <label>${IDIOMA.t("Ou tudo como o código")}<select data-c="como"><option value="">—</option>
            ${[...new Set([...nomesCodigos, emEdicao.mostrar_como].filter(Boolean))].map((n) => `<option ${n === emEdicao.mostrar_como ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
        </div>
        <p style="color:#8b949c;font-size:11px;margin:0">${IDIOMA.t("Os estilos criam-se no separador Códigos (Estilos). O que fica em “o do código” segue a regra do código de cada ponto (ou o código escolhido em “ou tudo como”). Se um ponto estiver em vários grupos, vale o de cima.")}</p>
        <div class="conta" data-c="conta"></div>
        <div class="acoes"><button class="principal" data-c="guardar">${IDIOMA.t("Guardar grupo")}</button>${O.selecionarPrevia ? `<button data-c="mostrar">${esc(O.rotuloPrevia || IDIOMA.t("Mostrar os pontos"))}</button>` : ""}<button data-c="cancelar">${IDIOMA.t("Cancelar")}</button></div>`;
      const c = (k) => ed.querySelector(`[data-c="${k}"]`);
      ed.oninput = previa; ed.onchange = previa;
      c("cancelar").onclick = () => { window.DOCA?.fechar("grupos"); emEdicao = null; ed.hidden = true; };
      c("guardar").onclick = async () => {
        const gg = ler();
        if (!gg.nome) { c("nome").focus(); return; }
        const i = grupos.findIndex((x) => x.id === gg.id);
        if (i >= 0) grupos[i] = gg; else grupos.push(gg);
        if (await gravar(IDIOMA.t("Grupo “{nome}” guardado.", { nome: gg.nome }))) { window.DOCA?.fechar("grupos"); emEdicao = null; ed.hidden = true; }
      };
      if (c("mostrar")) c("mostrar").onclick = async () => {
        try {
          const r = await pedir(api("grupos/previa"), { grupo: { ...ler(), todos: true }, grupos: paraGravar() });
          const nums = r.numeros || [];
          if (!nums.length) { aviso(IDIOMA.t("Com estas condições o grupo não tem pontos.")); return; }
          O.selecionarPrevia(nums);
        } catch (e) { aviso(e.message); }
      };
      c("zdesf").onclick = () => { zona.pop(); mapa(); previa(); };
      c("ztirar").onclick = () => { zona = []; mapa(); previa(); };
      if (c("zdoca")) c("zdoca").onclick = () => {
        const cv = q('[data-c="mapa"]'); if (!cv) return;
        window.DOCA.abrir({ id: "grupos", titulo: IDIOMA.t("Zona do grupo · clique para pôr vértices; arraste para mover; roda para aproximar"), no: cv, aoMudar: () => mapa(),
                            aoFechar: () => setTimeout(() => { if (q('[data-c="mapa"]')) { ligarMapa(); mapa(); } }, 0) });
        setTimeout(() => { ligarMapa(); mapa(); }, 60);   // reenquadra ao tamanho da doca
      };
      ligarMapa();
      ed.scrollIntoView({ block: "nearest" });
      previa();
    }
    function ler() {
      const ed = q('[data-gg="ed"]'), c = (k) => ed.querySelector(`[data-c="${k}"]`);
      const sel = (a) => [...ed.querySelectorAll(`[${a}]:checked`)].map((x) => x.getAttribute(a));
      const g = emEdicao;
      g.nome = c("nome").value.trim(); g.cor = c("cor").value;
      g.incluir = { codigos: c("codigos").value.trim(), descricao: c("desc").value.trim(), numeros: c("nums").value.trim(),
                    origens: sel("data-io"), fontes: sel("data-if"), grupos: sel("data-ig"),
                    cota: [numOuNada(c("c0").value), numOuNada(c("c1").value)] };
      if (zona.length >= 3) g.incluir.zona = zona.map((p) => [+p[0].toFixed(3), +p[1].toFixed(3)]);
      g.excluir = { codigos: c("xcod").value.trim(), numeros: c("xnum").value.trim(), origens: sel("data-xo"), grupos: sel("data-xg") };
      g.mostrar_como = c("como").value || null;
      g.estilo_ponto = c("eponto").value || null;
      g.estilo_etiqueta = c("eetq").value || null;
      g.camada = c("camada").value.trim() || null;
      return g;
    }
    let tPrevia = null;
    function previa() {
      clearTimeout(tPrevia);
      tPrevia = setTimeout(async () => {
        if (!emEdicao) return;
        const ed = q('[data-gg="ed"]'), c = (k) => ed.querySelector(`[data-c="${k}"]`);
        c("zona").textContent = zona.length >= 3 ? IDIOMA.t("Zona com {n} vértices", { n: zona.length }) : zona.length ? IDIOMA.t("{n} vértices (faltam {f})", { n: zona.length, f: 3 - zona.length }) : IDIOMA.t("Sem zona");
        try {
          const r = await pedir(api("grupos/previa"), { grupo: ler(), grupos: paraGravar() });
          c("conta").innerHTML = IDIOMA.t("<b>{n}</b> de {total} pontos neste grupo.", { n: milhar(r.pontos), total: milhar(r.total ?? total) }) + (r.aviso ? ` <span style="color:#ff8a8a">${esc(r.aviso)}</span>` : "");
        } catch (e) { c("conta").textContent = e.message; }
      }, 250);
    }
    /* -- mini-mapa da zona (planta dos pontos do projeto, coordenadas reais) */
    function ligarMapa() {
      const cv = q('[data-c="mapa"]'), pts = O.pontos();
      const todos = [...pts.map((p) => [p.x, p.y]), ...zona];
      if (todos.length) {
        const xs = todos.map((p) => p[0]), ys = todos.map((p) => p[1]), w = cv.clientWidth, h = cv.clientHeight;
        const dx = Math.max(...xs) - Math.min(...xs) || 10, dy = Math.max(...ys) - Math.min(...ys) || 10;
        vista = { cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2, s: 0.9 * Math.min(w / dx, h / dy) };
      } else vista = { cx: 0, cy: 0, s: 1 };
      let arr = null;
      const mundo = (sx, sy) => [vista.cx + (sx - cv.clientWidth / 2) / vista.s, vista.cy - (sy - cv.clientHeight / 2) / vista.s];
      cv.onmousedown = (e) => { arr = { x: e.offsetX, y: e.offsetY, cx: vista.cx, cy: vista.cy, moveu: false }; };
      cv.onmousemove = (e) => {
        if (!arr) return;
        if (Math.hypot(e.offsetX - arr.x, e.offsetY - arr.y) > 4) arr.moveu = true;
        if (arr.moveu) { vista.cx = arr.cx - (e.offsetX - arr.x) / vista.s; vista.cy = arr.cy + (e.offsetY - arr.y) / vista.s; mapa(); }
      };
      cv.onmouseup = (e) => { if (arr && !arr.moveu) { zona.push(mundo(e.offsetX, e.offsetY)); mapa(); previa(); } arr = null; };
      cv.onmouseleave = () => { arr = null; };
      cv.onwheel = (e) => { e.preventDefault(); const [x, y] = mundo(e.offsetX, e.offsetY); vista.s *= e.deltaY < 0 ? 1.25 : 0.8;
        const [x2, y2] = mundo(e.offsetX, e.offsetY); vista.cx += x - x2; vista.cy += y - y2; mapa(); };
      mapa();
    }
    function mapa() {
      const cv = q('[data-c="mapa"]'); if (!cv || !vista) return;
      const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
      cv.width = w * dpr; cv.height = h * dpr;
      const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
      const E = (x, y) => [w / 2 + (x - vista.cx) * vista.s, h / 2 - (y - vista.cy) * vista.s];
      const dentro = (x, y) => { let d = false; for (let i = 0, j = zona.length - 1; i < zona.length; j = i++) {
        const [xi, yi] = zona[i], [xj, yj] = zona[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) d = !d; } return d; };
      const cor = q('[data-c="cor"]')?.value || "#f2c200";
      for (const p of O.pontos()) {
        const [sx, sy] = E(p.x, p.y); if (sx < -3 || sy < -3 || sx > w + 3 || sy > h + 3) continue;
        g.fillStyle = zona.length >= 3 && dentro(p.x, p.y) ? cor : "#6f7880"; g.fillRect(sx - 1.5, sy - 1.5, 3, 3);
      }
      if (zona.length) {
        g.strokeStyle = "#f2c200"; g.fillStyle = "rgba(242,194,0,.1)"; g.lineWidth = 2; g.beginPath();
        zona.forEach(([x, y], i) => { const [sx, sy] = E(x, y); i ? g.lineTo(sx, sy) : g.moveTo(sx, sy); });
        if (zona.length >= 3) { g.closePath(); g.fill(); }
        g.stroke();
      }
    }

    carregar();
    return { carregar, grupos: () => grupos, gravarNovo, lista: () => lista(), atualizarTopo };
  };
})();
