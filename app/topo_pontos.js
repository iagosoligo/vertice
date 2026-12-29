// topo_pontos.js — Separador "Pontos" da Superfície: os pontos do projeto, independentes de qualquer superfície.
//   - mostrar no desenho: como na planta (símbolo e etiqueta do código, ou o estilo imposto pelo grupo) ou simples
//     (ponto com a cor do grupo e o número); o filtro dos grupos também se aplica;
//   - a lista, importar CSV (com pré-visualização), digitar, editar, apagar e exportar: o gestor comum (pontos_gestor.js);
//   - os pontos vivem na base do projeto (pontos.json): os mesmos da página do projeto, do visualizador e dos grupos.
(function () {
  "use strict";
  if (typeof CTX === "undefined" || !CTX?.projeto) { const t = document.getElementById("tab-pontos"); if (t) t.hidden = true; return; }
  const api = (c) => `/api/projetos/${encodeURIComponent(CTX.projeto)}/${c}`;
  const fmt3 = (v) => Number(v).toFixed(3);
  const CHAVE = "sup_pontos_" + CTX.projeto;
  let pts = [];
  // mostrar: null = automático (sim quando não há superfície); etq: o que se escreve ao lado de cada ponto no modo simples
  let opc = { mostrar: null, modo: "planta", etq: { num: true, cota: false, desc: false } };
  try { Object.assign(opc, JSON.parse(localStorage.getItem(CHAVE) || "{}")); } catch (e) {}
  opc.etq = { num: true, cota: false, desc: false, ...(opc.etq || {}) };
  const guardarOpc = () => { try { localStorage.setItem(CHAVE, JSON.stringify(opc)); } catch (e) {} };
  const mostrar = () => (opc.mostrar === null ? !S.tri.length : opc.mostrar);

  async function carregar() {
    try { pts = await pontosPickados(); } catch (e) { pts = []; }
    painel(); desenhar(); window.OBJETOS?.montar?.();   // a contagem na coluna Objetos
  }
  // depois de mudar a base: grupos e listas que dependem dos pontos
  async function mudou() {                                           // a base mudou por fora (ex.: picados): também a lista
    await carregar(); await gestor?.carregar();
    if (typeof gruposDoProjeto === "function") await gruposDoProjeto();
    window.GRUPOS_SUP?.recarregar?.();
  }

  /* ---------------------------------------------------------------- desenho */
  const anterior = window.desenharSobreposicoes;
  window.desenharSobreposicoes = (vx0, vy0, vx1, vy1) => {
    anterior?.(vx0, vy0, vx1, vy1);
    if (!mostrar() || !pts.length) return;
    const margem = 60 / S.cam.esc;
    // etiquetas: as do modo simples ou, em qualquer modo, a opção "Etiquetas dos pontos" do separador Ver (todas)
    const verTodas = !!document.getElementById("v-etq-pontos")?.checked;
    const campos = verTodas ? { num: true, cota: true, desc: true } : opc.modo !== "planta" ? opc.etq : null;
    const etiquetas = [];
    for (const p of pts) {
      const x = p.e - S.ox, y = p.n - S.oy;
      if (x < vx0 - margem || x > vx1 + margem || y < vy0 - margem || y > vy1 + margem) continue;
      const [sx, sy] = paraEcra(x, y);
      if (window.corPontoSup && window.corPontoSup(p) === null) continue;   // escondido pelo filtro de grupos
      if (opc.modo === "planta" && typeof REGRAS !== "undefined" && REGRAS) desenharPontoPlanta(p, p.z, sx, sy);
      else { const cg = window.corPontoSup ? window.corPontoSup(p) : undefined; ctx.fillStyle = cg || "#f2c200"; ctx.fillRect(sx - 2.5, sy - 2.5, 5, 5); }
      if (campos && sx > -40 && sy > -40 && sx < W() + 40 && sy < H() + 40) etiquetas.push([p, sx, sy]);
    }
    desenharEtiquetas(etiquetas, campos);
    const pe = escolhido && pts.find((p) => p.num === escolhido);   // o ponto escolhido (Propriedades): um anel
    if (pe) { const [sx, sy] = paraEcra(pe.e - S.ox, pe.n - S.oy); ctx.save(); ctx.strokeStyle = "#f2c200"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sx, sy, 8, 0, 2 * Math.PI); ctx.stroke(); ctx.restore(); }
  };
  // ponto escolhido (número), para a coluna Propriedades
  let escolhido = null;
  function pontoEm(sx, sy, raio = 7) {
    if (!mostrar()) return null;
    let melhor = null, dm = raio;
    for (const p of pts) {
      if (window.corPontoSup && window.corPontoSup(p) === null) continue;
      const [x, y] = paraEcra(p.e - S.ox, p.n - S.oy), d = Math.hypot(x - sx, y - sy);
      if (d < dm) { dm = d; melhor = p; }
    }
    return melhor;
  }
  // número (branco), cota (amarelo) e descrição (cinzento), como as etiquetas dos pontos da superfície
  function desenharEtiquetas(lista, campos) {
    if (!lista.length || !campos || !(campos.num || campos.cota || campos.desc)) return;
    if (lista.length > 1500 || S.cam.esc <= 0.3) {
      ctx.fillStyle = "#9aa3ab"; ctx.font = "13px Segoe UI, Arial, sans-serif"; ctx.textAlign = "right"; ctx.textBaseline = "bottom";
      ctx.fillText(IDIOMA.t("Aproxime para ver as etiquetas dos pontos"), W() - 12, H() - 10); return;
    }
    ctx.save();
    ctx.font = "11px Segoe UI, Arial, sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.85)"; ctx.lineJoin = "round";
    for (const [p, x, y] of lista) {
      const linhas = [campos.num && [p.num, "#e6e8ea"], campos.cota && Number.isFinite(+p.z) && [fmt3(p.z), "#f2c200"],
                      campos.desc && p.desc && [p.desc, "#9aa3ab"]].filter((l) => l && l[0] !== undefined && l[0] !== "");
      linhas.forEach(([t, cor], k) => { const ty = y + 3 + k * 12; ctx.strokeText(t, x + 5, ty); ctx.fillStyle = cor; ctx.fillText(t, x + 5, ty); });
    }
    ctx.restore();
  }
  function enquadrar(lista) {
    lista = lista || pts; if (!lista.length) return;
    const xs = lista.map((p) => p.e - S.ox), ys = lista.map((p) => p.n - S.oy);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    S.cam.cx = (x0 + x1) / 2; S.cam.cy = (y0 + y1) / 2;
    S.cam.esc = Math.min(0.9 * Math.min(W() / Math.max(x1 - x0, 1), H() / Math.max(y1 - y0, 1)), lista.length === 1 ? 8 : 1e9);
    desenhar();
  }

  /* ---------------------------------------------------------------- painel */
  // em cima, o que é só do Gabinete (mostrar no desenho); por baixo, o gestor comum dos pontos (pontos_gestor.js)
  const caixa = document.getElementById("pontos-painel");
  let opcoesEl = null, gestor = null;
  function painel() {
    if (!caixa) return;
    if (!opcoesEl) {
      caixa.innerHTML = `<div id="pp-opcoes"></div><div id="pp-gestor"></div>`;
      opcoesEl = caixa.querySelector("#pp-opcoes");
      gestor = window.GestorPontos?.(caixa.querySelector("#pp-gestor"), {
        projeto: CTX.projeto,
        aviso: (t, erro) => mensagem(t, erro ? "erro" : undefined),
        aoMudar: async () => { await carregar(); if (typeof gruposDoProjeto === "function") await gruposDoProjeto(); window.GRUPOS_SUP?.recarregar?.();
                               if (!opc.mostrar) { opc.mostrar = true; guardarOpc(); painel(); desenhar(); } },
        irPara: (p) => { escolhido = String(p.num); enquadrar([{ e: +p.x, n: +p.y }]); opc.mostrar = true; guardarOpc(); painel(); },
        topo: [{ id: "ver", rotulo: IDIOMA.t("Ver tudo"), titulo: IDIOMA.t("Enquadrar todos os pontos"), fazer: () => enquadrar() }],
      });
    }
    opcoesEl.innerHTML = `
      <p class="nota" style="margin-top:0">${IDIOMA.t("{locale} pontos no projeto (pickados, importados e digitados). São os mesmos dos grupos, do visualizador e da página do projeto.", { locale: pts.length.toLocaleString(IDIOMA.locale) })}</p>
      <label class="check" style="display:flex;gap:6px;align-items:center;margin:0 0 4px"><input type="checkbox" id="pp-mostrar" ${mostrar() ? "checked" : ""}> ${IDIOMA.t("Mostrar os pontos no desenho")}</label>
      <div style="display:flex;gap:14px;margin:0 0 10px 22px;font-size:12px">
        <label style="margin:0;display:flex;gap:4px;align-items:center"><input type="radio" name="pp-modo" value="planta" ${opc.modo === "planta" ? "checked" : ""}> ${IDIOMA.t("Como na planta (estilos)")}</label>
        <label style="margin:0;display:flex;gap:4px;align-items:center"><input type="radio" name="pp-modo" value="simples" ${opc.modo !== "planta" ? "checked" : ""}> ${IDIOMA.t("Simples")}</label></div>
      <div style="display:flex;flex-wrap:wrap;gap:4px 12px;margin:-4px 0 10px 22px;font-size:12px;align-items:center" title="${IDIOMA.t("No modo Como na planta, as etiquetas são as da Biblioteca; a opção Etiquetas dos pontos (separador Ver) mostra tudo em qualquer modo")}">
        <span class="nota" style="margin:0">${IDIOMA.t("Etiquetas:")}</span>
        ${[["num", IDIOMA.t("Número")], ["cota", IDIOMA.t("Cota")], ["desc", IDIOMA.t("Descrição")]].map(([k, n]) => `<label style="margin:0;display:flex;gap:4px;align-items:center"><input type="checkbox" data-pp-etq="${k}" ${opc.etq[k] ? "checked" : ""} ${opc.modo === "planta" ? "disabled" : ""}> ${n}</label>`).join("")}</div>`;
    opcoesEl.querySelector("#pp-mostrar").onchange = (e) => { opc.mostrar = e.target.checked; guardarOpc(); desenhar(); };
    opcoesEl.querySelectorAll('[name="pp-modo"]').forEach((r) => r.onchange = () => { opc.modo = r.value; guardarOpc(); painel(); desenhar(); });
    opcoesEl.querySelectorAll("[data-pp-etq]").forEach((c) => c.onchange = () => { opc.etq[c.dataset.ppEtq] = c.checked; guardarOpc(); desenhar(); });
  }

  window.PONTOS = { enquadrar: (l) => enquadrar(l), recarregar: mudou, lista: () => pts, visiveis: () => mostrar(),
    mostrar: (v) => { opc.mostrar = !!v; guardarOpc(); painel(); desenhar(); },   // (seleção de pontos: têm de estar à vista)
    pontoEm, escolhido: () => (escolhido && pts.find((p) => p.num === escolhido)) || null,
    escolher: (num) => { const a = escolhido; escolhido = num == null ? null : String(num); if (a !== escolhido) desenhar(); } };
  carregar();
})();
