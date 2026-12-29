// topo_grupos.js — Grupos de pontos no separador Superfície (o gestor é o comum: grupos_gestor.js)
//   - a caixa de cada grupo é "à vista" (como no visualizador): desmarcar (fora) esconde os pontos dele
//   - ◉ "ver só este" (ativos): só os pontos desses grupos, com a cor do grupo; enquanto durar, manda sobre os escondidos
//   - "colorir por grupo": todos os pontos com a cor do primeiro grupo a que pertencem
//   - ▦ cria uma superfície nova com os pontos do grupo; ＋ junta-os à superfície em edição
//   - "Mostrar na planta": vê os pontos de um grupo ainda por guardar
(function () {
  "use strict";
  if (typeof CTX === "undefined" || !CTX?.projeto) {   // numa nuvem avulsa não há grupos
    const t = document.getElementById("tab-grupos"); if (t) t.hidden = true;
    return;
  }
  const CHAVE = "sup_grupos_" + CTX.projeto;
  let ativos = new Set(), fora = new Set(), colorir = false, membros = [], previa = null, pontosProjeto = [];
  try { const g = JSON.parse(localStorage.getItem(CHAVE) || "{}"); ativos = new Set(g.ativos || []); fora = new Set(g.fora || []); colorir = !!g.colorir; } catch (e) {}
  const guardarEstado = () => { try { localStorage.setItem(CHAVE, JSON.stringify({ ativos: [...ativos], fora: [...fora], colorir })); } catch (e) {} };

  async function lerMembros() {
    try {
      const d = await pedir(`/api/projetos/${encodeURIComponent(CTX.projeto)}/grupos/membros`);
      membros = (d.grupos || []).map((g) => ({ ...g, set: new Set(g.numeros) }));
      cacheRegra = new Map();
      for (const id of [...ativos]) if (!membros.some((g) => g.id === id)) ativos.delete(id);
      for (const id of [...fora]) if (!membros.some((g) => g.id === id)) fora.delete(id);
    } catch (e) {}
    try { pontosProjeto = (await pontosPickados()).map((p) => ({ num: p.num, x: p.e, y: p.n })); } catch (e) {}
    desenhar();
  }
  // vista Planta: o estilo imposto pelo grupo (o primeiro com estilo próprio ganha), por cima da regra do código
  let cacheRegra = new Map();
  window.regraGrupo = (p) => {
    if (!membros.some((g) => g.mostrar_como || g.estilo_ponto || g.estilo_etiqueta || g.camada) || typeof REGRAS === "undefined" || !REGRAS) return null;
    const n = String(p.num);
    if (cacheRegra.has(n)) return cacheRegra.get(n);
    let r = null;
    for (const g of membros) {
      if (!(g.mostrar_como || g.estilo_ponto || g.estilo_etiqueta || g.camada) || !g.set.has(n)) continue;
      const base = (g.mostrar_como && [...(REGRAS.regras || []), REGRAS.regra_geral].find((x) => x.nome === g.mostrar_como)) || regraDoPonto(p.desc);
      r = { ...base };
      if (g.estilo_ponto && REGRAS.estilos_ponto?.[g.estilo_ponto]) r.simbolo = REGRAS.estilos_ponto[g.estilo_ponto];
      if (g.estilo_etiqueta === "__nenhuma") r.etiqueta = null;
      else if (g.estilo_etiqueta && REGRAS.estilos_etiqueta?.[g.estilo_etiqueta]) r.etiqueta = REGRAS.estilos_etiqueta[g.estilo_etiqueta];
      break;
    }
    cacheRegra.set(n, r);
    return r;
  };
  window.corPontoSup = (p) => {
    const n = String(p.num);
    if (previa) return previa.has(n) ? "#f2c200" : null;
    if (ativos.size) {
      for (const g of membros) if (ativos.has(g.id) && g.set.has(n)) return g.cor || "#f2c200";
      return null;   // "ver só": só os pontos desses grupos
    }
    if (fora.size && membros.some((g) => fora.has(g.id) && g.set.has(n))) return null;
    if (colorir) for (const g of membros) if (g.set.has(n)) return g.cor || "#f2c200";
    return undefined;
  };

  const caixa = document.getElementById("grupos-painel");
  caixa.innerHTML = `<label class="check" style="display:flex;gap:6px;align-items:center;margin:0 0 8px"><input type="checkbox" id="gs-colorir" ${colorir ? "checked" : ""}> ${IDIOMA.t("Colorir os pontos por grupo na planta")}</label>
    <div class="grupo-botoes" style="margin-bottom:8px"><button id="gs-cmp-todos" title="${IDIOMA.t("Diferença entre a cota de cada ponto e a de uma superfície")}">${IDIOMA.t("Comparar todos os pontos com uma superfície…")}</button></div>
    <div id="gs-cmp" hidden></div>
    <div id="gs-gestor"></div>`;
  document.getElementById("gs-cmp-todos").onclick = () => abrirComparacao(null);

  /* -- comparação pontos x superfície (relatório HTML, CSV e DXF com a diferença por baixo de cada ponto) */
  const fmt3 = (v, sinal) => v == null ? "—" : (sinal && v > 0 ? "+" : "") + Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  function abrirComparacao(g) {
    const c = document.getElementById("gs-cmp"), sups = window.SUPS?.opcoes?.() || [];
    c.hidden = false;
    c.innerHTML = `<div style="border:1px solid var(--destaque);border-radius:6px;padding:8px;display:grid;gap:6px;margin-bottom:8px">
      <b>${g ? IDIOMA.t("Comparar “{nome}” ({pontos} pontos) com uma superfície", { nome: escapar(g.nome), pontos: g.pontos }) : IDIOMA.t("Comparar todos os pontos com uma superfície")}</b>
      <label style="margin:0">${IDIOMA.t("Superfície")}<select id="gc-sup">${sups.map((o) => `<option value="${escapar(o.id)}">${escapar(o.nome)}</option>`).join("")}</select></label>
      <label style="margin:0">${IDIOMA.t("Tolerância (m)")}<input id="gc-tol" type="number" step="0.005" min="0" value="0.05"></label>
      <label style="margin:0">${IDIOMA.t("PK do alinhamento")}<select id="gc-eixo"><option value="">${IDIOMA.t("Sem alinhamento")}</option>
        ${(window.ESTRADAS?.lista?.() || []).map((e) => `<option value="${escapar(e.id)}">${escapar(e.nome)}</option>`).join("")}</select></label>
      <label style="margin:0;display:flex;gap:6px;align-items:center;flex-wrap:wrap"><input type="checkbox" id="gc-borda">
        Fora da superfície: usar a borda mais próxima, até <input id="gc-borda-max" type="number" step="1" min="0" value="20" style="width:60px"> m</label>
      <div class="grupo-botoes"><button class="principal" id="gc-ir">${IDIOMA.t("Comparar")}</button><button id="gc-fechar">${IDIOMA.t("Fechar")}</button></div>
      <div id="gc-res"></div></div>`;
    document.getElementById("gc-fechar").onclick = () => { c.hidden = true; };
    document.getElementById("gc-ir").onclick = async () => {
      const res = document.getElementById("gc-res");
      res.innerHTML = `<p class="nota">${IDIOMA.t("A comparar…")}</p>`;
      try {
        if (typeof temporizador !== "undefined" && temporizador) await gravarAgora();   // a superfície em edição como está agora
        // eixo da estrada escolhida, denso (0,5 m) e em coordenadas reais, para o PK e o afastamento
        let eixo = null;
        const est = (window.ESTRADAS?.lista?.() || []).find((e) => e.id === document.getElementById("gc-eixo").value);
        if (est) {
          const G = window.ESTRADA_GEO, geo = G.diretriz(est.pis, est.pk0);
          if (!geo.erro) {
            const pts = [];
            for (let d = 0; d < geo.comprimento; d += 0.5) { const q = G.avaliarDiretriz(geo.els, d).xy; pts.push([q[0] + S.ox, q[1] + S.oy, d]); }
            const f = G.avaliarDiretriz(geo.els, geo.comprimento).xy; pts.push([f[0] + S.ox, f[1] + S.oy, geo.comprimento]);
            eixo = { nome: est.nome, pk0: est.pk0 || 0, pts };
          }
        }
        const r = await pedir("/api/topo/comparar", { ...CTX, grupo: g?.id || "", sup: document.getElementById("gc-sup").value,
                                                    tolerancia: document.getElementById("gc-tol").value, eixo,
                                                    borda_max: document.getElementById("gc-borda").checked ? document.getElementById("gc-borda-max").value : null });
        const e = r.estatisticas, linha = (t, v) => `<tr><td style="color:var(--suave)">${t}</td><td style="text-align:right">${v}</td></tr>`;
        const piores = [...r.linhas].filter((x) => x.dif != null).sort((a, b) => Math.abs(b.dif) - Math.abs(a.dif)).slice(0, 8);
        res.innerHTML = `<table style="width:100%;font-size:12px">
            ${linha(IDIOMA.t("Pontos comparados"), e.fora ? IDIOMA.t("{c} de {p} ({f} fora da superfície)", { c: e.comparados, p: e.pontos, f: e.fora }) : IDIOMA.t("{c} de {p}", { c: e.comparados, p: e.pontos }))}
            ${e.pela_borda ? linha(IDIOMA.t("Com a cota da borda mais próxima"), e.pela_borda) : ""}
            ${e.eixo ? linha(IDIOMA.t("PK e afastamento ao eixo de"), escapar(e.eixo)) : ""}
            ${e.comparados ? linha(IDIOMA.t("Média (ponto − superfície)"), fmt3(e.media, true) + " m") + linha(IDIOMA.t("Desvio padrão"), fmt3(e.desvio) + " m") + linha(IDIOMA.t("EMQ"), fmt3(e.emq) + " m")
              + linha(IDIOMA.t("Máximo / mínimo"), `${fmt3(e.max, true)} / ${fmt3(e.min, true)} m`)
              + linha(IDIOMA.t("Dentro de ±{tol} m", { tol: fmt3(e.tolerancia) }), IDIOMA.t("<b style=\"color:#81c784\">{dentro}</b> · acima <b style=\"color:#ff8a8a\">{acima}</b> · abaixo <b style=\"color:#7fb8ff\">{abaixo}</b>", { dentro: e.dentro, acima: e.acima, abaixo: e.abaixo })) : ""}
          </table>
          ${piores.length ? `<p class="nota" style="margin:6px 0 2px">${IDIOMA.t("Maiores diferenças")}</p><table style="width:100%;font-size:12px">${piores.map((x) =>
            `<tr><td>${escapar(x.num)}</td><td>${x.pk != null ? `PK ${window.ANALISE.pk(x.pk)} ${x.afast < 0 ? IDIOMA.t("E|esquerda") : IDIOMA.t("D|direita")}${Math.abs(x.afast).toFixed(2)}` : escapar(x.desc)}</td><td style="text-align:right;color:${x.estado === "dentro" ? "#81c784" : x.dif > 0 ? "#ff8a8a" : "#7fb8ff"}">${fmt3(x.dif, true)}</td></tr>`).join("")}</table>` : ""}
          <p class="nota" style="margin:6px 0 0">${IDIOMA.t("Guardados: <b>{html}</b> (relatório para ler e imprimir), {csv} e <b>{dxf}</b> (pontos com etiqueta e a diferença por baixo: verde dentro da tolerância, vermelho acima, azul abaixo). Use \"Abrir pasta\".", { html: escapar(r.ficheiros.html), csv: escapar(r.ficheiros.csv), dxf: escapar(r.ficheiros.dxf) })}</p>`;
      } catch (err) { res.innerHTML = `<p class="nota" style="color:#ff8a8a">${escapar(err.message)}</p>`; }
    };
  }
  document.getElementById("gs-colorir").onchange = (e) => { colorir = e.target.checked; previa = null; guardarEstado(); desenhar(); };

  const mostra = (id) => (ativos.size ? ativos.has(id) : !fora.has(id));
  function filtroMudou() {
    previa = null; guardarEstado(); desenhar();
    mensagem(ativos.size ? IDIOMA.t("Na planta só aparecem os pontos dos grupos marcados.")
      : fora.size ? IDIOMA.t("Na planta não aparecem os pontos dos grupos desmarcados.") : IDIOMA.t("Na planta aparecem todos os pontos."));
  }
  const gestor = window.GestorGrupos(document.getElementById("gs-gestor"), {
    projeto: CTX.projeto,
    nota: IDIOMA.t("Desmarque um grupo para esconder na planta os pontos dele; ◉ mostra só esse grupo, com a cor dele. Os grupos são os do projeto (os mesmos do visualizador e da página do projeto)."),
    pontos: () => pontosProjeto,
    ativos: () => [...ativos],
    definirAtivos: (ids) => { ativos = new Set(ids); filtroMudou(); },
    mostra,
    mudarMostra: (id, on) => {
      if (ativos.size) {
        on ? ativos.add(id) : ativos.delete(id);
        if (!ativos.size) fora.add(id);   // desmarcar o último do "ver só" não pode voltar a mostrá-lo
      } else on ? fora.delete(id) : fora.add(id);
      filtroMudou();
    },
    aviso: (t) => mensagem(t),
    depoisDeGravar: async () => { previa = null; await lerMembros(); if (typeof gruposDoProjeto === "function") await gruposDoProjeto(); },
    acoes: [
      { id: "so", simbolo: "◉", titulo: IDIOMA.t("Ver só este grupo (outra vez: voltar ao que estava)"),
        ligado: (g) => ativos.size === 1 && ativos.has(g.id),
        fazer: (g) => { ativos = new Set(ativos.size === 1 && ativos.has(g.id) ? [] : [g.id]); filtroMudou(); } },
      { id: "cmp", simbolo: "Δ", titulo: IDIOMA.t("Comparar estes pontos com uma superfície (relatório e DXF)"), fazer: (g) => abrirComparacao(g) },
      { id: "sup", simbolo: "▦", titulo: IDIOMA.t("Criar uma superfície nova com os pontos deste grupo"),
        fazer: async (g) => { if (confirm(IDIOMA.t("Criar uma superfície nova com os {pontos} pontos de “{nome}”? A superfície em edição fica guardada.", { pontos: g.pontos, nome: g.nome })))
          try { await window.SUPS.novaDeGrupo(g.id, g.nome); } catch (e) { mensagem(e.message, "erro"); } } },
      { id: "juntar", simbolo: "＋", titulo: IDIOMA.t("Acrescentar os pontos deste grupo à superfície em edição"),
        fazer: async (g, nums) => {
          if (!S.tri.length) { mensagem(IDIOMA.t("A superfície em edição ainda está vazia: crie-a primeiro (ou use ▦)."), true); return; }
          const set = new Set(nums), pts = (await pontosPickados()).filter((p) => set.has(String(p.num)));
          if (!pts.length) { mensagem(IDIOMA.t("Esse grupo não tem pontos."), true); return; }
          juntarPontos(pts);
        } },
    ],
    rotuloPrevia: IDIOMA.t("Mostrar na planta"),
    selecionarPrevia: (nums) => { previa = new Set(nums); desenhar(); mensagem(IDIOMA.t("{nums} pontos do grupo (ainda por guardar) realçados na planta; os outros escondem-se até guardar ou mudar o filtro.", { nums: nums.length })); },
  });
  lerMembros();
  window.GRUPOS_SUP = { recarregar: () => { lerMembros(); gestor.carregar(); } };   // os pontos do projeto mudaram (separador Pontos)
})();
