// topo_estradas.js — Estradas no separador Superfície (fase 1: diretriz, rasante e perfil longitudinal)
// Usa estrada_geo.js (geometria) e as peças do topo_analise.js (window.ANALISE): o eixo da estrada
// passa a ser o "perfil" aberto, com a rasante por cima do terreno e as transversais na geometria exata.

(function () {
  "use strict";
  const G = window.ESTRADA_GEO, AN = window.ANALISE, A = AN.A;
  const fmt = (v, c = 2) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
  const num = (t) => parseFloat(String(t).replace(",", "."));

  let estradas = [];   // guardadas com a superfície (coordenadas locais): { id, nome, pk0, pis:[{x,y,R,A}], pivs:[{d,z,R}], ligar, esp, esq, dir }
  let atual = null;    // estrada aberta (cópia em edição)
  let geo = null, ras = null;

  /* ---------------------------------------------------------------- estilo e painel */
  const css = document.createElement("style");
  css.textContent = `
  #painel-estrada { position: absolute; top: calc(var(--fita-h, 44px) + 10px); right: 12px; width: 470px; max-height: calc(100% - max(42%, 260px) - var(--fita-h, 44px) - var(--cmd-h, 0px) - 20px); box-sizing: border-box; overflow-y: auto; z-index: 5;
    background: rgba(28,33,38,.97); border: 1px solid var(--linha); border-radius: 8px; padding: 10px 12px; font-size: 13px; }
  #painel-estrada h4 { margin: 12px 0 6px; font-size: 13px; color: var(--destaque); display: flex; gap: 8px; align-items: baseline; }
  #painel-estrada h4 small { color: var(--suave); font-weight: 400; }
  #painel-estrada .pe-cab { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  #painel-estrada .pe-cab strong { font-size: 14px; margin-right: 2px; }
  #painel-estrada input { font: inherit; color: var(--texto); background: #12161a; border: 1px solid var(--linha); border-radius: 3px; padding: 2px 4px; }
  #painel-estrada table { width: 100%; border-collapse: collapse; }
  #painel-estrada th { color: var(--suave); font-weight: 500; text-align: left; padding: 2px 3px; font-size: 12px; }
  #painel-estrada td { padding: 1px 2px; }
  #painel-estrada td input { width: 100%; text-align: right; font-size: 12px; font-variant-numeric: tabular-nums; }
  #painel-estrada td.rot { color: var(--suave); white-space: nowrap; padding-right: 4px; }
  #painel-estrada td.info { color: var(--suave); font-size: 11px; white-space: nowrap; text-align: right; }
  #painel-estrada button { font-size: 12px; padding: 2px 8px; }
  #painel-estrada .pe-acoes { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
  #painel-estrada .pe-avisos { color: #FF8A8A; font-size: 12px; margin-top: 6px; }
  #painel-estrada .pe-avisos:empty { display: none; }
  #painel-estrada .pe-nota { color: var(--suave); font-size: 12px; margin: 4px 0 0; }
  #painel-estrada button.x { padding: 0 6px; color: #ff8a8a; }`;
  document.head.appendChild(css);
  const painel = document.createElement("div");
  painel.id = "painel-estrada"; painel.hidden = true;
  $("#ed-ponto").parentElement.appendChild(painel);
  const ficheiro = Object.assign(document.createElement("input"), { type: "file", accept: ".dxf", hidden: true });
  document.body.appendChild(ficheiro);

  // lista na barra lateral, a seguir aos perfis
  const caixaLista = document.createElement("div");
  caixaLista.innerHTML = `<h3>${IDIOMA.t("Estradas")}</h3>
    <p class="nota" style="margin-top:0">${IDIOMA.t("Diretriz com curvas e clotoides, rasante e perfil longitudinal de projeto.")}</p>
    <div class="grupo-botoes"><button id="btn-estrada-nova">${IDIOMA.t("Nova estrada")}</button><button id="btn-estrada-dxf">${IDIOMA.t("Eixo de DXF…")}</button></div>
    <div class="lista-perfis" id="lista-estradas"></div>`;
  $("#lista-perfis").after(caixaLista);

  /* ---------------------------------------------------------------- PIs com identificador e PK que acompanham a planta */
  // cada PI tem um id fixo: a sobreelevação (guardada pelo número do PI) passa para o número novo quando se
  // acrescentam ou tiram PIs; e, quando a diretriz muda em planta, o que está guardado por PK (rasante, troços e
  // variações da secção tipo, ajustes) é levado para o eixo novo (ESTRADA_GEO.remapearPK)
  const idsPI = new Map();      // id da estrada -> ids dos PIs da última vez
  let refPlanta = null;         // { id, assinatura, geo }: a planta da última vez (null ao abrir: nada a remapear)
  let ultimoRemap = null;
  const novoIdPI = () => "pi" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  function garantirIdsPI(e) { for (const p of e?.pis || []) if (!p.id) p.id = novoIdPI(); }
  const assinaturaPlanta = (e) => JSON.stringify(e.pis.map((p) => [+p.x, +p.y, +p.R || 0, +p.A || 0, p.A2 ?? null]));
  function renumerarSobre(e) {
    const agora = e.pis.map((p) => p.id), antes = idsPI.get(e.id); idsPI.set(e.id, agora);
    if (!antes || !e.sobre?.curvas || antes.join() === agora.join()) return;
    if (!antes.some((id) => agora.includes(id))) return;   // diretriz toda nova: fica como estava
    const novo = {};
    for (const [k, v] of Object.entries(e.sobre.curvas)) { const i = agora.indexOf(antes[+k]); if (i > 0 && i < agora.length - 1) novo[i] = v; }
    e.sobre.curvas = novo;
  }
  function remapearPlanta(e, gA, gB) {
    const pk0 = +e.pk0 || 0, lista = [];   // [objeto, campo, "d" | "pk"]
    (e.pivs || []).forEach((v, k) => { if (k > 0 && k < e.pivs.length - 1) lista.push([v, "d", "d"]); });
    const seccoes = Array.isArray(e.seccoes) ? e.seccoes : [];
    seccoes.forEach((t, k) => { if (k > 0 && isFinite(+t.desde)) lista.push([t, "desde", "pk"]); });
    for (const sec of [...seccoes.map((t) => t.seccao), e.seccao]) for (const lado of ["direita", "esquerda"])
      for (const c of sec?.[lado] || []) for (const v of c.variacoes || []) { if (isFinite(+v.pk_ini)) lista.push([v, "pk_ini", "pk"]); if (isFinite(+v.pk_fim)) lista.push([v, "pk_fim", "pk"]); }
    const aj = window.AJUSTES?.pontosDaEstrada?.(e.id) || [];   // [{ obj, campo }] em d
    for (const q of aj) lista.push([q.obj, q.campo, "d"]);
    if (!lista.length) { const r = G.remapearPK(gA, gB, []); return { zona: r.zona, nZona: 0, n: 0 }; }
    const r = G.remapearPK(gA, gB, lista.map(([o, c, t]) => (t === "pk" ? +o[c] - pk0 : +o[c])));
    let nZona = 0;
    lista.forEach(([o, c, t], k) => { const q = r.ds[k]; if (q.naZona) nZona++; const v = Math.round(q.d * 1000) / 1000; o[c] = t === "pk" ? v + pk0 : v; });
    if (aj.length) window.AJUSTES.depoisDeRemapear?.();
    return { zona: r.zona, nZona, n: lista.length };
  }

  /* ---------------------------------------------------------------- cálculo */
  // troços livres (troco_livre.js): sem os dois PIs de ligação, o troço deixa de existir e os PIs da rua ficam PIs normais
  function limparTrocos(e) {
    if (!e?.livres?.length && !e?.pis?.some((p) => p.livre || p.liga)) return;
    const ok = new Set((e.livres || []).filter((t) => e.pis.some((p) => p.liga?.troco === t.id && p.liga.ponta === "ini") && e.pis.some((p) => p.liga?.troco === t.id && p.liga.ponta === "fim")).map((t) => t.id));
    e.livres = (e.livres || []).filter((t) => ok.has(t.id)); if (!e.livres.length) delete e.livres;
    for (const p of e.pis) { if (p.livre && !ok.has(p.livre)) delete p.livre; if (p.liga && !ok.has(p.liga.troco)) delete p.liga; }
  }
  function recalcular(manterVista = true) {
    if (!atual) return;
    limparTrocos(atual);
    garantirIdsPI(atual); renumerarSobre(atual);
    geo = G.diretriz(atual.pis, atual.pk0);
    if (geo.erro) { mensagem(geo.erro, true); return; }
    const assin = assinaturaPlanta(atual);
    ultimoRemap = null;
    if (refPlanta && refPlanta.id === atual.id && refPlanta.assinatura !== assin && !refPlanta.geo.erro) {
      try { ultimoRemap = remapearPlanta(atual, refPlanta.geo, geo); } catch (e) { console.error(e); }
      atual.pivs.sort((a, b) => a.d - b.d);
    }
    refPlanta = { id: atual.id, assinatura: assin, geo };
    // a rasante acompanha as pontas do eixo (o comprimento muda quando se mexe nas curvas)
    const L = geo.comprimento, V = atual.pivs;
    if (V.length >= 2) {
      atual.pivs = V.filter((v, k) => k === 0 || k === V.length - 1 || (v.d > 1 && v.d < L - 1));
      atual.pivs[0].d = 0; atual.pivs[atual.pivs.length - 1].d = L;
    }
    ras = G.rasante(atual.pivs, L);
    const vista = manterVista && A.perfil?.estrada ? A.perfil.vista : -1;
    A.perfil = { id: atual.id, nome: atual.nome, linha: G.densificar(geo, 1), estrada: { geo, ras, pk0: atual.pk0 },
                 ligar: atual.ligar, esp: atual.esp, esq: atual.esq, dir: atual.dir, vista };
    AN.mostrarOpcoesTransversais(A.perfil);
    AN.calcularPerfil();
    const avisos = [...geo.avisos, ...(ras.erro ? [ras.erro] : ras.avisos)];
    $("#perfil-info").textContent += IDIOMA.t(" · {n} curvas · {n2} PIV", { n: geo.curvas.length, n2: atual.pivs.length }) + (avisos.length ? IDIOMA.t(" · {n} avisos", { n: avisos.length }) : "");
    desenharPainel(avisos);
    autoguardar();
  }
  // cada alteração fica guardada na lista da obra (criar ou abrir outra estrada nunca perde esta)
  function autoguardar() {
    if (!atual) return;
    try { if (A.perfil?.estrada) AN.lerOpcoesTransversais(atual); } catch (e) {}
    const copia = structuredClone(atual); delete copia.redesenhar;
    const i = estradas.findIndex((e) => e.id === atual.id);
    if (i >= 0) estradas[i] = { ...estradas[i], ...copia }; else estradas.push({ visivel: true, ...copia });
    agendarGravacao(); desenharLista(); window.OBRA?.atualizar();
  }

  /* ---------------------------------------------------------------- painel */
  function desenharPainel(avisos = []) {
    if (!atual) { painel.hidden = true; return; }
    painel.hidden = false;
    const curva = (i) => geo?.curvas.find((c) => c.pi === i);
    const n = atual.pis.length;
    const linhasPI = atual.pis.map((p, i) => {
      const c = curva(i), ponta = i === 0 || i === n - 1, daRua = !!p.livre, liga = !!p.liga;
      const bloqXY = daRua || liga ? "disabled" : "", bloqRA = daRua ? "disabled" : "";
      const info = c ? `Δ ${fmt(Math.abs(c.delta), 2)}° ${c.lado === "esquerda" ? "esq" : "dir"} · T ${fmt(c.T, 1)}` : "";
      const marca = daRua ? ` <span title="${IDIOMA.t("Da rua existente (troço livre): para o mudar, edite a polilinha no CAD")}">⛓</span>` : liga ? ` <span title="${IDIOMA.t("PI de ligação ao troço livre: desliza na tangente da rua (arraste-o no mapa); R e A livres")}">↔</span>` : "";
      return `<tr><td class="rot">${IDIOMA.t("PI{i}{marca}", { i, marca })}</td>
        <td><input data-pi="${i}" data-c="x" value="${(p.x + S.ox).toFixed(3)}" ${bloqXY} aria-label="${IDIOMA.t("E do PI{i}", { i })}"></td>
        <td><input data-pi="${i}" data-c="y" value="${(p.y + S.oy).toFixed(3)}" ${bloqXY} aria-label="${IDIOMA.t("N do PI{i}", { i })}"></td>
        <td><input data-pi="${i}" data-c="R" value="${ponta || !p.R ? "" : +(+p.R).toFixed(3)}" ${ponta ? "disabled" : bloqRA} placeholder="${ponta ? "" : "0"}" aria-label="${IDIOMA.t("Raio do PI{i}", { i })}"></td>
        <td><input data-pi="${i}" data-c="A" value="${ponta || !p.A ? "" : +(+p.A).toFixed(3)}" ${ponta ? "disabled" : bloqRA} placeholder="${ponta ? "" : "0"}" aria-label="${IDIOMA.t("Clotoide de entrada do PI{i}", { i })}"></td>
        <td><input data-pi="${i}" data-c="A2" value="${ponta || p.A2 === undefined || p.A2 === null || p.A2 === "" ? "" : +(+p.A2).toFixed(3)}" ${ponta ? "disabled" : bloqRA} placeholder="${ponta ? "" : "= A"}" title="${IDIOMA.t("Clotoide de saída (vazio = igual à de entrada; 0 = sem clotoide de saída)")}" aria-label="${IDIOMA.t("Clotoide de saída do PI{i}", { i })}"></td>
        <td>${!ponta && n > 2 && !daRua && !liga ? `<button class="x" data-tirar-pi="${i}" aria-label="${IDIOMA.t("Tirar PI{i}", { i })}">✕</button>` : ""}</td></tr>
        ${info ? `<tr><td></td><td colspan="5" class="info">${info}${c.Ls || c.Ls2 ? ` · Ls ${fmt(c.Ls, 1)}${c.Ls2 !== c.Ls ? `/${fmt(c.Ls2, 1)}` : ""}` : ""}${c.T2 && Math.abs(c.T2 - c.T) > 1e-3 ? ` · T ${fmt(c.T, 2)}/${fmt(c.T2, 2)}` : ""} · Lc ${fmt(c.Lc, 1)}</td><td></td></tr>` : ""}`;
    }).join("");
    const i = ras && !ras.erro ? ras.i : [];
    const linhasPIV = atual.pivs.map((v, k) => {
      const ponta = k === 0 || k === atual.pivs.length - 1, c = ras?.concord?.find((q) => q.k === k);
      return `<tr><td class="rot">${IDIOMA.t("PIV{k}", { k })}</td>
        <td><input data-piv="${k}" data-c="pk" value="${(v.d + atual.pk0).toFixed(2)}" aria-label="${IDIOMA.t("PK do PIV{k}", { k })}"></td>
        <td><input data-piv="${k}" data-c="z" value="${v.z.toFixed(3)}" aria-label="${IDIOMA.t("Cota do PIV{k}", { k })}"></td>
        <td><input data-piv="${k}" data-c="R" value="${ponta ? "" : v.R || ""}" ${ponta ? "disabled" : ""} placeholder="${ponta ? "" : "0"}" aria-label="${IDIOMA.t("Raio vertical do PIV{k}", { k })}"></td>
        <td class="info">${k < i.length ? `${i[k] >= 0 ? "+" : ""}${fmt(100 * i[k], 2)} %` : ""}${c?.L ? `<br>L ${fmt(c.L, 1)}` : ""}</td>
        <td>${!ponta ? `<button class="x" data-tirar-piv="${k}" aria-label="${IDIOMA.t("Tirar PIV{k}", { k })}">✕</button>` : ""}</td></tr>`;
    }).join("");
    painel.innerHTML = `
      <div class="pe-cab"><strong>${IDIOMA.t("Estrada")}</strong>
        <input id="pe-nome" value="${escapar(atual.nome)}" style="width:150px" aria-label="${IDIOMA.t("Nome da estrada")}">
        <label style="color:var(--suave)">${IDIOMA.t("PK inicial")} <input id="pe-pk0" value="${atual.pk0}" style="width:70px"></label>
        <span style="margin-left:auto"></span><button id="pe-fechar" aria-label="${IDIOMA.t("Fechar a estrada")}">✕</button></div>
      <h4>${IDIOMA.t("Diretriz")} <small>${geo ? fmt(geo.comprimento) + " m" : ""}</small></h4>
      <table><thead><tr><th></th><th>E</th><th>N</th><th>R (m)</th><th title="${IDIOMA.t("Parâmetro da clotoide de entrada")}">${IDIOMA.t("A entrada")}</th><th title="${IDIOMA.t("Parâmetro da clotoide de saída (vazio = igual à de entrada; 0 = sem clotoide de saída)")}">${IDIOMA.t("A saída")}</th><th></th></tr></thead><tbody>${linhasPI}</tbody></table>
      <div class="pe-acoes"><button id="pe-editar-mapa" title="${IDIOMA.t("Arrastar PIs, curvas e clotoides no mapa")}" aria-pressed="${S.ferr === "est:editar"}">${IDIOMA.t("✥ Editar no mapa")}</button><button id="pe-troco-livre" title="${IDIOMA.t("Encaixar a estrada numa rua existente: clique numa polilinha do CAD")}">${IDIOMA.t("⛓ Troço livre…")}</button><button id="pe-redesenhar">${IDIOMA.t("Desenhar de novo")}</button><button id="pe-dxf">${IDIOMA.t("Eixo de DXF…")}</button></div>
      <h4>${IDIOMA.t("Rasante")} <small>${IDIOMA.t("i = inclinação do trainel seguinte")}</small></h4>
      <table><thead><tr><th></th><th>${IDIOMA.t("PK")}</th><th>${IDIOMA.t("Cota")}</th><th>${IDIOMA.t("R vertical")}</th><th>i</th><th></th></tr></thead><tbody>${linhasPIV}</tbody></table>
      <div class="pe-acoes"><button id="pe-piv-mais">${IDIOMA.t("+ PIV")}</button><button id="pe-ras-terreno">${IDIOMA.t("Rasante pelo terreno")}</button></div>
      <p class="pe-nota">${IDIOMA.t("Duplo clique no gráfico do perfil acrescenta um PIV nesse ponto. As concordâncias são parabólicas (L = R·{di}).", { di: "|Δi|" })}</p>
      <div id="pe-livres-caixa"></div>
      <div id="pe-seccao-caixa"></div>
      <div id="pe-norma-caixa"></div>
      <div class="pe-avisos">${avisos.map((a) => `<div>${escapar(a)}</div>`).join("")}</div>
      <div class="pe-acoes" style="margin-top:10px">
        <button id="pe-exportar">${IDIOMA.t("Exportar DXF")}</button>
        <button id="pe-implantacao" title="${IDIOMA.t("Eixo, pontos notáveis, rasante e linhas da secção, em CSV e DXF, para o campo")}">${IDIOMA.t("Pontos de implantação…")}</button>
        ${estradas.some((e) => e.id === atual.id) ? `<button class="perigo" id="pe-apagar">${IDIOMA.t("Apagar")}</button>` : ""}</div>`;
    ligarPainel();
    if (window.SECCAO) window.SECCAO.resumoPainel($("#pe-seccao-caixa"));
    if (window.NORMA) window.NORMA.painel($("#pe-norma-caixa"), atual, geo);
    window.TROCO_LIVRE?.painel?.($("#pe-livres-caixa"), atual);   // verificação da norma de traçado (topo_norma.js)
  }

  function ligarPainel() {
    painel.querySelectorAll("[data-pi]").forEach((inp) => inp.onchange = () => {
      const p = atual.pis[+inp.dataset.pi], c = inp.dataset.c, v = num(inp.value);
      if (c === "x") p.x = v - S.ox; else if (c === "y") p.y = v - S.oy;
      else if (c === "A2" && !isFinite(v)) delete p.A2;   // vazio: igual à de entrada (0 escrito: sem clotoide de saída)
      else if (c === "A2") p.A2 = Math.max(0, v);
      else p[c] = isFinite(v) && v > 0 ? v : 0;
      if (!isFinite(p.x) || !isFinite(p.y)) { mensagem(IDIOMA.t("Coordenada inválida."), true); return; }
      setTimeout(recalcular, 0);
    });
    painel.querySelectorAll("[data-piv]").forEach((inp) => inp.onchange = () => {
      const v = atual.pivs[+inp.dataset.piv], c = inp.dataset.c, x = num(inp.value);
      if (!isFinite(x) && c !== "R") { mensagem(IDIOMA.t("Valor inválido."), true); return; }
      if (c === "pk") v.d = x - atual.pk0; else if (c === "z") v.z = x; else v.R = isFinite(x) && x > 0 ? x : 0;
      atual.pivs.sort((a, b) => a.d - b.d);
      setTimeout(recalcular, 0);
    });
    painel.querySelectorAll("[data-tirar-pi]").forEach((b) => b.onclick = () => { atual.pis.splice(+b.dataset.tirarPi, 1); recalcular(); });
    painel.querySelectorAll("[data-tirar-piv]").forEach((b) => b.onclick = () => { atual.pivs.splice(+b.dataset.tirarPiv, 1); recalcular(); });
    $("#pe-nome").onchange = (e) => { atual.nome = e.target.value.trim() || atual.nome; if (A.perfil) A.perfil.nome = atual.nome; autoguardar(); };
    $("#pe-pk0").onchange = (e) => { const v = num(e.target.value); atual.pk0 = isFinite(v) ? v : 0; recalcular(); };
    $("#pe-fechar").onclick = fechar;
    $("#pe-troco-livre").onclick = () => ferramenta("est:livre");
    $("#pe-editar-mapa").onclick = () => ferramenta(S.ferr === "est:editar" ? "cad:selecionar" : "est:editar");
    $("#pe-redesenhar").onclick = () => desenharNovo(true);
    $("#pe-dxf").onclick = () => ficheiro.click();
    $("#pe-piv-mais").onclick = () => {
      // no meio do maior intervalo, à cota da rasante atual
      let k = 0, maior = -1;
      for (let j = 0; j + 1 < atual.pivs.length; j++) { const g = atual.pivs[j + 1].d - atual.pivs[j].d; if (g > maior) { maior = g; k = j; } }
      const d = (atual.pivs[k].d + atual.pivs[k + 1].d) / 2;
      adicionarPIV(d, ras && !ras.erro ? ras.cota(d) : atual.pivs[k].z);
    };
    $("#pe-ras-terreno").onclick = () => { if (!atual.pivs.length || confirm(IDIOMA.t("Substituir a rasante por uma que segue o terreno?"))) { rasantePeloTerreno(); recalcular(); } };
    $("#pe-exportar").onclick = () => $("#perfil-dxf").click();
    $("#pe-implantacao").onclick = () => window.IMPLANTACAO?.abrir();
    const ap = $("#pe-apagar");
    if (ap) ap.onclick = () => {
      window.HISTORICO.apagar(IDIOMA.t("“{nome}” apagada.", { nome: atual.nome }), () => { estradas = estradas.filter((e) => e.id !== atual.id); agendarGravacao(); fechar(); desenharLista(); });
    };
  }

  /* ---------------------------------------------------------------- ações */
  function novaEstrada(pis, opc = {}) {
    atual = { id: "e" + Date.now().toString(36), nome: opc.nome || IDIOMA.t("Estrada {n}", { n: estradas.length + 1 }), pk0: opc.pk0 || 0, pis, pivs: [],
              ligar: !!opc.ligar, esp: opc.esp ?? 20, esq: opc.esq ?? 15, dir: opc.dir ?? 15 };
    refPlanta = null;
    recalcular(false);
    rasantePeloTerreno();
    recalcular(false);
    mensagem(IDIOMA.t("Estrada criada. Dê raio (R) e clotoide (A) a cada PI no painel; a rasante começou a seguir o terreno."));
  }
  function criarDe(pts) {
    const pis = pts.map((p, i) => ({ x: p[0], y: p[1], R: 0, A: 0 }));
    if (atual && atual.redesenhar) { atual.pis = pis; delete atual.redesenhar; recalcular(); mensagem(IDIOMA.t("Diretriz desenhada de novo.")); }
    else novaEstrada(pis);
  }
  // estrada nova com a geometria de um perfil (o perfil fica como está): num perfil por alinhamento passam os PIs
  // com R e A e o PK inicial; num perfil por vértices, cada vértice é um PI (R e A dão-se depois no painel)
  function criarDePerfil(q) {
    const pis = q.tipo === "alinhamento" && q.pis?.length >= 2 ? q.pis.map((p) => ({ x: p.x, y: p.y, R: +p.R || 0, A: +p.A || 0, ...(+p.A2 > 0 ? { A2: +p.A2 } : {}) }))
                                                              : (q.linha || []).map((p) => ({ x: p[0], y: p[1], R: 0, A: 0 }));
    if (pis.length < 2) { mensagem(IDIOMA.t("Esse perfil não tem geometria suficiente para uma estrada."), true); return; }
    let nome = q.nome, k = 2;
    while (estradas.some((e) => e.nome === nome)) nome = `${q.nome} (${k++})`;
    if (atual) fechar();   // a que estiver aberta já está guardada
    novaEstrada(pis, { nome, pk0: q.tipo === "alinhamento" ? q.pk0 || 0 : 0, ligar: q.ligar, esp: q.esp, esq: q.esq, dir: q.dir });
    mensagem(IDIOMA.t("Estrada “{nome}” criada a partir do perfil “{nome2}” (o perfil continua na lista). ", { nome, nome2: q.nome }) +
             (q.tipo === "alinhamento" ? IDIOMA.t("Os PIs vieram com o R, o A e o PK inicial; ") : IDIOMA.t("Cada vértice passou a PI: dê-lhes R e A no painel; ")) +
             IDIOMA.t("a rasante começou a seguir o terreno."));
  }
  function desenharNovo(substituir) {
    if (substituir && atual) atual.redesenhar = true;
    ferramenta("perfil");
    A.desenho = { tipo: "estrada", pts: [] };
    mensagem(IDIOMA.t("Clique os vértices (PI) do eixo da estrada. Termine com duplo clique ou Enter; Backspace apaga o último; Esc cancela."));
  }
  function rasantePeloTerreno() {
    // PIV no início, no fim e de ~100 em ~100 m, à cota do terreno (a seguir afina-se à mão)
    const L = geo.comprimento, n = Math.max(1, Math.round(L / 100)), ser = A.perfil?.serieAtual || [];
    const zEm = (d) => {
      const z = AN.cotaEm(ser, d); if (z === z) return z;
      let m = null, dm = Infinity; for (const q of ser) if (q && Math.abs(q[0] - d) < dm) { dm = Math.abs(q[0] - d); m = q[1]; }
      return m ?? 0;
    };
    atual.pivs = Array.from({ length: n + 1 }, (_, k) => { const d = (L * k) / n; return { d, z: +zEm(d).toFixed(3), R: k === 0 || k === n ? 0 : 2000 }; });
    ajustarRaios(atual.pivs.map((_, k) => k));
  }
  // maior raio vertical (múltiplo de 50, até 2000) cuja concordância cabe entre os PIV vizinhos
  function raioQueCabe(k) {
    const V = atual.pivs; if (k <= 0 || k >= V.length - 1) return 0;
    const g1 = (V[k].z - V[k - 1].z) / (V[k].d - V[k - 1].d), g2 = (V[k + 1].z - V[k].z) / (V[k + 1].d - V[k].d);
    const dg = Math.abs(g2 - g1); if (dg < 1e-9) return 2000;
    const folga = 0.9 * Math.min(V[k].d - V[k - 1].d, V[k + 1].d - V[k].d);
    return Math.max(0, Math.min(2000, Math.floor(folga / dg / 50) * 50));
  }
  function ajustarRaios(ks) { for (const k of ks) if (k > 0 && k < atual.pivs.length - 1) atual.pivs[k].R = Math.min(atual.pivs[k].R || 2000, raioQueCabe(k)); }
  function adicionarPIV(d, z) {
    if (!atual) return;
    const novo = { d, z: +z.toFixed(3), R: 2000 };
    atual.pivs.push(novo);
    atual.pivs.sort((a, b) => a.d - b.d);
    const k = atual.pivs.indexOf(novo); ajustarRaios([k - 1, k, k + 1]);
    recalcular();
    mensagem(IDIOMA.t("PIV acrescentado no PK {n}, cota {z}. Ajuste-o no painel.", { n: AN.pk(d + atual.pk0), z: fmt(z, 3) }));
  }
  function abrir(id) {
    const e = estradas.find((x) => x.id === id); if (!e) return;
    if (e.visivel === false) e.visivel = true;
    atual = structuredClone(e); refPlanta = null; garantirIdsPI(atual); idsPI.set(atual.id, atual.pis.map((p) => p.id)); recalcular(false);
    window.OBRA?.atualizar();
  }
  // só o Guardar do cabeçalho do perfil: cada alteração já se guarda sozinha
  function guardar() {
    if (!atual) return;
    autoguardar(); AN.preencherReferencias?.();
    mensagem(IDIOMA.t("Estrada “{nome}” guardada (as alterações também se guardam sozinhas).", { nome: atual.nome }));
  }
  function fechar() {
    atual = null; painel.hidden = true; AN.preencherReferencias?.();   // a superfície de projeto pode servir de referência
    if (A.perfil?.estrada) { A.perfil = null; $("#painel-perfil").hidden = true; }
    desenhar(); window.OBRA?.atualizar();
  }
  function desenharLista() {
    $("#lista-estradas").innerHTML = estradas.map((e) => {
      const g = G.diretriz(e.pis, e.pk0);
      return `<div class="item-perfil"><span>${escapar(e.nome)}<small>${g.erro ? "" : fmt(g.comprimento) + " m · " + g.curvas.length + IDIOMA.t(" curvas")}</small></span>
        <button data-estrada="${escapar(e.id)}">${IDIOMA.t("Abrir")}</button><span></span></div>`;
    }).join("");
    $("#lista-estradas").querySelectorAll("[data-estrada]").forEach((b) => b.onclick = () => abrir(b.dataset.estrada));
  }

  /* -- eixo a partir de um DXF (polilinha com arcos) */
  async function importarDXF(texto) {
    let r;
    try { r = await pedir("/api/topo/eixo-dxf", { texto }); }
    catch (e) { mensagem(IDIOMA.t("Não foi possível ler o DXF: ") + e.message, "erro"); return; }
    let ex = r.eixos[0];
    if (r.eixos.length > 1) {
      const lista = r.eixos.map((x, i) => IDIOMA.t("{n}. camada {camada} · {comprimento} m · {vertices} vértices · {arcos} arcos", { n: i + 1, camada: x.camada, comprimento: fmt(x.comprimento), vertices: x.vertices, arcos: x.arcos }));
      const escolha = parseInt(await window.PEDIR.um(IDIOMA.t("Há várias polilinhas. Qual é o eixo? (a mais comprida é a 1)"), "1", { tipo: "lista", opcoes: lista.map((x, i) => [String(i + 1), x]) }), 10);
      if (!(escolha >= 1 && escolha <= r.eixos.length)) return;
      ex = r.eixos[escolha - 1];
    }
    const pis = ex.pis.map((p) => ({ x: p[0] - S.ox, y: p[1] - S.oy, R: p[2] || 0, A: 0 }));
    if (atual) {
      const alvo = atual, r = await window.ESCOLHA(IDIOMA.t("O eixo do DXF ({pis} PI) substitui a diretriz de “{nome}” ou fica numa estrada nova?", { nome: alvo.nome, pis: pis.length }),
        [{ valor: "nova", rot: IDIOMA.t("Criar estrada nova"), principal: true }, { valor: "substituir", rot: IDIOMA.t("Substituir a diretriz"), perigo: true }]);
      if (!r) { mensagem(IDIOMA.t("Cancelado: o eixo não foi importado.")); return; }
      if (r === "substituir") { alvo.pis = pis; recalcular(); } else novaEstrada(pis);
    } else novaEstrada(pis);
    mensagem(IDIOMA.t("Eixo lido do DXF: {pis} PI, {arcos} curvas com raio. As clotoides acrescentam-se no parâmetro A de cada PI.", { pis: pis.length, arcos: ex.arcos }));
  }
  ficheiro.onchange = async () => { const f = ficheiro.files[0]; ficheiro.value = ""; if (f) importarDXF(await f.text()); };

  /* ---------------------------------------------------------------- desenho no mapa */
  window.desenharEstrada = (traco) => {
    if (!atual || !geo) { if (!painel.hidden && !A.perfil?.estrada) painel.hidden = true; return; }
    if (!A.perfil?.estrada) { painel.hidden = true; return; }
    ctx.save(); ctx.setLineDash([6, 5]); traco(geo.pis.map((p) => [p.x, p.y]), false, "rgba(230,232,234,.45)", 1); ctx.restore();
    ctx.font = "12px Segoe UI, Arial"; ctx.textBaseline = "bottom"; ctx.textAlign = "left";
    geo.pis.forEach((p, i) => {
      const [x, y] = paraEcra(p.x, p.y);
      ctx.strokeStyle = "#e6e8ea"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "#e6e8ea"; ctx.fillText(IDIOMA.t("PI{i}", { i }), x + 7, y - 4);
    });
    ctx.fillStyle = "#f2c200";
    for (const nt of geo.notaveis) {
      if (nt.nome === "Início" || nt.nome === "Fim") continue;
      const [x, y] = paraEcra(nt.x, nt.y); ctx.fillRect(x - 3, y - 3, 6, 6);
      if (S.cam.esc > 0.6) ctx.fillText(nt.nome, x + 5, y + 14);
    }
  };

  /* ---------------------------------------------------------------- dados para o DXF */
  function dadosDXF(abs) {
    const graus = (c, p) => Math.atan2(p[1] - c[1], p[0] - c[0]) * 180 / Math.PI;
    const elementos = geo.els.map((e) => {
      const ini = G.avaliarElemento(e, 0).xy, fim = G.avaliarElemento(e, e.L).xy;
      if (e.tipo === "reta") return { tipo: "reta", pontos: [abs(ini), abs(fim)] };
      if (e.tipo === "arco") return { tipo: "arco", centro: abs(e.centro), R: e.R, s: e.s, a0: graus(e.centro, ini), a1: graus(e.centro, fim) };
      const n = Math.max(8, Math.ceil(e.L));
      return { tipo: "clotoide", pontos: Array.from({ length: n + 1 }, (_, k) => abs(G.avaliarElemento(e, (e.L * k) / n).xy)) };
    });
    const pivs = ras && !ras.erro ? ras.V.map((v, k) => {
      const c = ras.concord.find((q) => q.k === k);
      return { d: v.d, z: v.z, R: v.R, L: c?.L || 0, d0: c?.d0 ?? v.d, d1: c?.d1 ?? v.d };
    }) : [];
    return { ...(window.SECCAO?.dadosDXF(abs) || {}), pk0: atual.pk0, rasante: A.perfil.serieRasante, pivs, elementos,
             pis: geo.pis.map((p) => [...abs([p.x, p.y]), p.R, p.A]),
             notaveis: geo.notaveis.map((nt) => { const [x, y] = abs([nt.x, nt.y]); return { nome: nt.nome, d: nt.d, x, y }; }),
             curvas: geo.curvas.map((c) => ({ pi: c.pi, R: c.R, A: c.A, A2: c.A2, Ls: c.Ls, Ls2: c.Ls2, Lc: c.Lc, T: c.T, T2: c.T2, delta: c.delta, lado: c.lado, d0: c.d0, d1: c.d1 })) };
  }

  /* ---------------------------------------------------------------- gravar com a superfície */
  const dadosAnteriores = window.dadosSuperficie;
  window.dadosSuperficie = () => ({ ...dadosAnteriores(),
    estradas: estradas.map((e) => {
      const g = G.diretriz(e.pis, e.pk0);
      return { ...e, pis: e.pis.map((p) => ({ ...p, x: p.x + S.ox, y: p.y + S.oy })),
               // eixo denso em coordenadas reais, para o KML
               linha: g.erro ? [] : G.densificar(g, 2).map((p) => [+(p[0] + S.ox).toFixed(3), +(p[1] + S.oy).toFixed(3)]) };
    }) });
  const carregarAnterior = window.carregarSuperficie;
  window.carregarSuperficie = (d) => {
    carregarAnterior(d);
    estradas = (Array.isArray(d.estradas) ? d.estradas : []).map((e) => ({ ...e, linha: undefined,
      pis: e.pis.map((p) => ({ ...p, x: p.x - S.ox, y: p.y - S.oy })) }));
    for (const e of estradas) { garantirIdsPI(e); idsPI.set(e.id, e.pis.map((p) => p.id)); }
    atual = null; refPlanta = null; painel.hidden = true; desenharLista();
  };

  // nova estrada: a que estiver aberta já está guardada (gravação automática)
  const novaDesenhada = () => { atual = null; painel.hidden = true; desenharNovo(false); };
  $("#btn-estrada-nova").onclick = novaDesenhada;
  $("#btn-estrada-dxf").onclick = () => ficheiro.click();
  $("#perfil-fechar").addEventListener("click", () => { atual = null; painel.hidden = true; });

  // usados pelo gestor da obra (topo_obra.js)
  function alterar(id, campos) {
    const e = estradas.find((x) => x.id === id); if (!e) return;
    Object.assign(e, campos);
    if (atual?.id === id) { Object.assign(atual, campos); if (campos.nome) { const n = $("#pe-nome"); if (n) n.value = campos.nome; if (A.perfil) A.perfil.nome = campos.nome; } }
    agendarGravacao(); desenharLista(); desenhar(); AN.preencherReferencias?.();
  }
  function apagar(id) {
    if (atual?.id === id) fechar();
    estradas = estradas.filter((e) => e.id !== id);
    agendarGravacao(); desenharLista(); desenhar(); AN.preencherReferencias?.();
  }
  function duplicar(id) {
    const e = estradas.find((x) => x.id === id); if (!e) return;
    let nome = e.nome + IDIOMA.t(" (cópia)"), k = 2; while (estradas.some((x) => x.nome === nome)) nome = IDIOMA.t("{nome} (cópia {k})", { nome: e.nome, k: k++ });
    const c = { ...structuredClone(e), id: "e" + Date.now().toString(36), nome };
    estradas.push(c); agendarGravacao(); desenharLista(); return c.id;
  }
  // desfazer/refazer (topo_historico.js): repõe a lista e reabre o que estava aberto, se ainda existir
  function repor(lista) {
    const id = atual?.id; estradas = structuredClone(lista);
    for (const e of estradas) idsPI.set(e.id, (e.pis || []).map((p) => p.id));
    if (id && estradas.some((x) => x.id === id)) abrir(id); else if (atual) fechar();
    desenharLista(); desenhar(); window.OBRA?.atualizar();
  }
  // muda a planta de uma estrada (aberta ou guardada) com fn(e); o que está guardado por PK acompanha
  function mudarPlanta(id, fn) {
    if (atual?.id === id) { fn(atual); recalcular(); return; }
    const e = estradas.find((x) => x.id === id); if (!e) return;
    const gA = G.diretriz(e.pis, e.pk0); fn(e); limparTrocos(e); garantirIdsPI(e); renumerarSobre(e);
    const gB = G.diretriz(e.pis, e.pk0);
    if (!gA.erro && !gB.erro) { try { remapearPlanta(e, gA, gB); e.pivs?.sort((a, b) => a.d - b.d); if (e.pivs?.length >= 2) { e.pivs[0].d = 0; e.pivs[e.pivs.length - 1].d = gB.comprimento; } } catch (er) { console.error(er); } }
    agendarGravacao(); desenharLista(); desenhar(); window.OBRA?.atualizar();
  }
  window.ESTRADAS = { mudarPlanta, repor, criarDe, adicionarPIV, guardar, dadosDXF, atual: () => atual, lista: () => estradas, recalcular: () => recalcular(),
                      abrir, fechar, alterar, apagar, duplicar, novaDesenhada, importarDXF: () => ficheiro.click(), criarDePerfil,
                      geo: () => geo, ultimoRemap: () => ultimoRemap, novoIdPI };
})();
