// topo_perfis.js — Gestor de perfis (separador "Perfis" da barra lateral). Os perfis ficam todos "vivos" na obra:
//   - criar: desenhando no mapa, por coordenadas (vértices E N) ou por alinhamento (PIs com R e A: retas, curvas e
//     clotoides, com o motor das estradas) e PK inicial;
//   - cada um: mostrar/esconder no mapa, cor, mostrar/esconder as transversais, abrir (painel do perfil, volumes,
//     relatório), editar a geometria, renomear, duplicar, apagar;
//   - tudo se guarda sozinho com a obra.
(function () {
  "use strict";
  const AN = window.ANALISE, A = AN.A, G = window.ESTRADA_GEO;
  const fmt = (v, c = 1) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
  const num = (t) => parseFloat(String(t ?? "").trim().replace(",", "."));
  const CORES = ["#7FB8FF", "#FF8A65", "#81C784", "#BA68C8", "#4DB6AC", "#FFD54F", "#F06292", "#9575CD"];
  let form = null;   // { id|null, nome, tipo, pk0, linhas: [{E, N, R, A}], esp, esq, dir, ligar }
  let mover = false, arrastar = null;   // mover os pontos do perfil aberto no mapa

  const css = document.createElement("style");
  css.textContent = `
  #lista-perfis { display: none; }
  #perfis-painel .topo { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; margin-bottom: 8px; }
  #perfis-painel .topo .principal { grid-column: 1 / -1; }
  #perfis-painel .topo button { font-size: 12.5px; padding: 6px 4px; }
  #perfis-painel .obj { display: grid; grid-template-columns: 16px 22px 1fr auto; gap: 6px; align-items: center; padding: 6px; border: 1px solid transparent; border-bottom-color: var(--linha); }
  #perfis-painel .obj.aberto { border: 1px solid var(--destaque); border-radius: 6px; }
  #perfis-painel .obj input[type=color] { width: 20px; height: 20px; padding: 0; border: 1px solid #3a434b; background: none; cursor: pointer; }
  #perfis-painel .obj input[type=checkbox] { margin: 0; }
  #perfis-painel .nm { min-width: 0; font-size: 13px; } #perfis-painel .nm b { font-weight: 600; }
  #perfis-painel .nm small { display: block; color: var(--suave); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #perfis-painel .etq { font-size: 10px; padding: 0 5px; border-radius: 3px; margin-left: 4px; font-weight: 600; background: var(--destaque); color: #1c2126; }
  #perfis-painel .bts { display: flex; gap: 2px; } #perfis-painel .bts button, #perfis-painel .bts select { padding: 2px 6px; font-size: 12px; width: auto; }
  #perfis-painel .bts select { width: 26px; } #perfis-painel .bts button[aria-pressed=true] { color: var(--destaque); border-color: var(--destaque); }
  #perfis-painel .form { border: 1px dashed var(--destaque); border-radius: 6px; padding: 8px; margin-bottom: 10px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; font-size: 12px; min-width: 0; }
  #perfis-painel .form label { margin: 0; } #perfis-painel .form .par { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; }
  #perfis-painel .form input:not([type=checkbox]):not([type=radio]), #perfis-painel .form textarea { width: 100%; min-width: 0; }
  #perfis-painel .form label { min-width: 0; }
  #perfis-painel .form .pf-radios { display: flex; flex-wrap: wrap; gap: 4px 16px; }
  #perfis-painel .form .pf-opcoes { grid-template-columns: 1fr 1fr; }
  #perfis-painel .form .pf-opcoes > label:first-child { grid-column: 1 / -1; }
  #perfis-painel .form .pf-linha { display: grid; grid-template-columns: 30px minmax(0, 1fr) minmax(0, 1fr) 28px; gap: 4px; align-items: center; }
  #perfis-painel .form .pf-cab { color: var(--suave); font-size: 11px; }
  #perfis-painel .form .pf-linha.al { padding-bottom: 6px; margin-bottom: 2px; border-bottom: 1px solid var(--linha-suave); }
  #perfis-painel .form .pf-linha .r { grid-column: 2; } #perfis-painel .form .pf-linha .a { grid-column: 3; }
  #perfis-painel .form .pf-linha .x { padding: 2px 0; }
  #perfis-painel .form .grupo-botoes > * { flex: 1 1 0; min-width: 0; }
  #perfis-painel .form td input { width: 100%; padding: 2px 4px; font-size: 12px; text-align: right; } #perfis-painel .form textarea { width: 100%; font-family: Consolas, monospace; font-size: 12px; }
  #perfis-painel .avisos { color: #ff8a8a; font-size: 12px; } #perfis-painel .avisos:empty { display: none; }`;
  document.head.appendChild(css);
  const caixa = document.getElementById("perfis-painel");

  // linha do eixo (coordenadas locais) a partir do formulário; num alinhamento, a geometria das estradas densificada
  function geometria(f) {
    const pts = f.linhas.map((l) => ({ x: num(l.E) - S.ox, y: num(l.N) - S.oy, R: num(l.R) || 0, A: num(l.A) || 0 })).filter((p) => isFinite(p.x) && isFinite(p.y));
    if (pts.length < 2) return { erro: IDIOMA.t("São precisos pelo menos 2 vértices (ou PIs) com E e N.") };
    if (f.tipo !== "alinhamento") return { linha: pts.map((p) => [p.x, p.y]), avisos: [] };
    const g = G.diretriz(pts, num(f.pk0) || 0);
    if (g.erro) return { erro: g.erro };
    return { linha: G.densificar(g, 0.5), pis: pts, comprimento: g.comprimento, avisos: g.avisos || [] };
  }
  function abrirForm(q, tipo) {
    if (q) {
      const fonte = q.tipo === "alinhamento" && q.pis ? q.pis.map((p) => ({ E: (p.x + S.ox).toFixed(3), N: (p.y + S.oy).toFixed(3), R: p.R || "", A: p.A || "" }))
                                                    : q.linha.map((p) => ({ E: (p[0] + S.ox).toFixed(3), N: (p[1] + S.oy).toFixed(3), R: "", A: "" }));
      form = { id: q.id, nome: q.nome, tipo: q.tipo || "linha", pk0: q.pk0 || 0, linhas: fonte, esp: q.esp ?? 20, esq: q.esq ?? 15, dir: q.dir ?? 15, ligar: !!q.ligar };
    } else form = { id: null, nome: IDIOMA.t("Perfil {n}", { n: A.perfis.length + 1 }), tipo, pk0: 0, linhas: [{ E: "", N: "", R: "", A: "" }, { E: "", N: "", R: "", A: "" }], esp: 20, esq: 15, dir: 15, ligar: false };
    atualizar();
    caixa.querySelector("#pf-nome")?.focus();
  }
  function htmlForm() {
    const f = form, al = f.tipo === "alinhamento", g = geometria(f);
    return `<div class="form">
      <b>${f.id ? IDIOMA.t("Geometria do perfil") : al ? IDIOMA.t("Novo perfil por alinhamento") : IDIOMA.t("Novo perfil por coordenadas")}</b>
      <label>${IDIOMA.t("Nome")}<input id="pf-nome" value="${escapar(f.nome)}"></label>
      <div class="par pf-radios"><label style="display:flex;gap:4px;align-items:center"><input type="radio" name="pf-tipo" value="linha" ${al ? "" : "checked"}> ${IDIOMA.t("Vértices")}</label>
        <label style="display:flex;gap:4px;align-items:center"><input type="radio" name="pf-tipo" value="alinhamento" ${al ? "checked" : ""}> ${IDIOMA.t("Alinhamento (PI com R e A)")}</label></div>
      ${al ? `<label>${IDIOMA.t("PK inicial (m)")}<input id="pf-pk0" value="${f.pk0}"></label>` : ""}
      <div class="pf-linha pf-cab"><span>#</span><span>E</span><span>N</span><span></span></div>
      ${al ? `<p class="nota" style="margin:0">${IDIOMA.t("Em cada PI: E e N em cima; por baixo, R (raio) e A (clotoide), opcionais.")}</p>` : ""}
      ${f.linhas.map((l, i) => { const ext = i === 0 || i === f.linhas.length - 1;
        return `<div class="pf-linha ${al ? "al" : ""}"><span class="nota">${al ? "PI" : ""}${i}</span>
          <input data-pf="${i}:E" value="${escapar(l.E)}" aria-label="${IDIOMA.t("E do ponto {i}", { i })}" placeholder="E"><input data-pf="${i}:N" value="${escapar(l.N)}" aria-label="${IDIOMA.t("N do ponto {i}", { i })}" placeholder="N">
          <button class="x" data-pf-tira="${i}" ${f.linhas.length <= 2 ? "disabled" : ""} aria-label="${IDIOMA.t("Tirar o ponto {i}", { i })}">✕</button>
          ${al ? `<input class="r" data-pf="${i}:R" value="${escapar(l.R)}" placeholder="R (m)" title="${IDIOMA.t("Raio da curva (m)")}" aria-label="${IDIOMA.t("Raio do PI {i}", { i })}" ${ext ? "disabled" : ""}><input class="a" data-pf="${i}:A" value="${escapar(l.A)}" placeholder="${IDIOMA.t("A clotoide")}" title="${IDIOMA.t("Parâmetro A da clotoide")}" aria-label="${IDIOMA.t("Clotoide do PI {i}", { i })}" ${ext ? "disabled" : ""}>` : ""}</div>`; }).join("")}
      <div class="grupo-botoes"><button id="pf-mais">+ ${al ? "PI" : IDIOMA.t("Vértice")}</button><button id="pf-colar">${IDIOMA.t("Colar lista…")}</button></div>
      <textarea id="pf-texto" rows="4" hidden placeholder="${al ? IDIOMA.t("E N R A (uma linha por PI; R e A opcionais)") : IDIOMA.t("E N (uma linha por vértice)")}"></textarea>
      <div class="par pf-opcoes"><label style="display:flex;gap:4px;align-items:center"><input type="checkbox" id="pf-ligar" ${f.ligar ? "checked" : ""}> ${IDIOMA.t("Transversais")}</label>
        <label>${IDIOMA.t("a cada (m)")}<input id="pf-esp" value="${f.esp}"></label><label>${IDIOMA.t("esq. / dir. (m)")}<input id="pf-larg" value="${f.esq} / ${f.dir}"></label></div>
      <p class="nota" id="pf-comp" style="margin:0">${g.erro ? "" : IDIOMA.t("Comprimento {L} m", { L: fmt(g.comprimento ?? AN.comprimento(g.linha), 2) })}</p>
      <div class="avisos" id="pf-avisos">${(g.erro ? [g.erro] : g.avisos).map((a) => `<div>${escapar(a)}</div>`).join("")}</div>
      <div class="grupo-botoes"><button class="principal" id="pf-ok">${f.id ? IDIOMA.t("Aplicar") : IDIOMA.t("Criar perfil")}</button><button id="pf-cancelar">${IDIOMA.t("Cancelar")}</button></div>
    </div>`;
  }
  function lerForm() {
    form.nome = caixa.querySelector("#pf-nome").value.trim() || form.nome;
    const pk = caixa.querySelector("#pf-pk0"); if (pk) form.pk0 = num(pk.value) || 0;
    form.ligar = caixa.querySelector("#pf-ligar").checked; form.esp = Math.max(1, num(caixa.querySelector("#pf-esp").value) || 20);
    const [e, d] = caixa.querySelector("#pf-larg").value.split("/").map(num); form.esq = e >= 0 ? e : 15; form.dir = d >= 0 ? d : form.esq;
  }
  function aplicarForm() {
    lerForm();
    const g = geometria(form); if (g.erro) { mensagem(g.erro, true); return; }
    const q = A.perfis.find((x) => x.id === form.id);
    const dados = { nome: form.nome, tipo: form.tipo, pk0: form.tipo === "alinhamento" ? form.pk0 : 0, linha: g.linha, pis: g.pis || null,
                    esp: form.esp, esq: form.esq, dir: form.dir, ligar: form.ligar };
    if (q && A.perfil?.id !== q.id) { Object.assign(q, dados); agendarGravacao(); desenhar(); }
    else {   // novo, ou o que está aberto: abre-se com a geometria nova (e guarda-se sozinho)
      A.perfil = { ...(q ? A.perfil : { id: null, visivel: true, mostrarTransv: true, cor: CORES[A.perfis.length % CORES.length] }), ...dados, vista: -1 };
      AN.mostrarOpcoesTransversais(A.perfil); AN.calcularPerfil();
    }
    mensagem(q ? IDIOMA.t("Perfil “{nome}” atualizado.", { nome: form.nome }) : IDIOMA.t("Perfil “{nome}” criado.", { nome: form.nome }));
    form = null; atualizar();
  }

  /* ---------------------------------------------------------------- lista */
  function alterar(id, campos) {
    const q = A.perfis.find((x) => x.id === id); if (!q) return;
    Object.assign(q, campos); if (A.perfil?.id === id) Object.assign(A.perfil, campos);
    agendarGravacao(); desenhar();
  }
  function atualizar() {
    if (!caixa) return;
    const aberto = A.perfil && !A.perfil.estrada ? A.perfil.id : null;
    caixa.innerHTML = `
      <div class="topo"><button class="principal" data-novo="desenhar" title="${IDIOMA.t("Clique os vértices no mapa e termine com duplo clique ou Enter")}">${IDIOMA.t("Desenhar no mapa")}</button>
        <button data-novo="linha" title="${IDIOMA.t("Vértices com E e N (pode colar uma lista)")}">${IDIOMA.t("Por coordenadas")}</button>
        <button data-novo="alinhamento" title="${IDIOMA.t("PIs com raio e clotoide, como uma estrada, e PK inicial")}">${IDIOMA.t("Por alinhamento")}</button></div>
      ${form ? htmlForm() : ""}
      <p class="nota" style="margin-top:0">${IDIOMA.t("Os perfis ficam todos guardados com a obra. Marque para mostrar no mapa; ✎ abre no painel do perfil (volumes pelas transversais, CSV, DXF e relatório).")}</p>
      ${A.perfis.length ? A.perfis.map((q, i) => {
        const cor = q.cor || CORES[i % CORES.length], L = q.linha?.length ? AN.comprimento(q.linha) : 0;
        return `<div class="obj ${q.id === aberto ? "aberto" : ""}">
          <input type="checkbox" data-vis="${escapar(q.id)}" ${q.visivel === false && q.id !== aberto ? "" : "checked"} ${q.id === aberto ? "disabled" : ""} title="${IDIOMA.t("Mostrar no mapa")}" aria-label="${IDIOMA.t("Mostrar {nome}", { nome: escapar(q.nome) })}">
          <input type="color" data-cor="${escapar(q.id)}" value="${cor}" title="${IDIOMA.t("Cor no mapa")}" aria-label="${IDIOMA.t("Cor de {nome}", { nome: escapar(q.nome) })}">
          <span class="nm"><b>${escapar(q.nome)}</b>${q.id === aberto ? `<span class="etq">${IDIOMA.t("EM EDIÇÃO")}</span>` : ""}
            <small>${fmt(L, 2)} m · ${q.tipo === "alinhamento" ? (q.pk0 ? IDIOMA.t("alinhamento, PK inicial {pk}", { pk: AN.pk(q.pk0) }) : IDIOMA.t("alinhamento")) : IDIOMA.t("{n} vértices", { n: q.linha?.length || 0 })}${q.ligar ? IDIOMA.t(" · transversais de {esp} em {esp} m", { esp: q.esp }) : ""}</small></span>
          <span class="bts">${q.ligar ? `<button data-tr="${escapar(q.id)}" aria-pressed="${q.mostrarTransv !== false}" title="${IDIOMA.t("Mostrar as transversais no mapa")}">T</button>
              <button data-pk="${escapar(q.id)}" aria-pressed="${!!q.mostrarPK}" title="${IDIOMA.t("Escrever o PK de cada transversal no mapa")}">${IDIOMA.t("PK")}</button>` : ""}
            <button data-pts="${escapar(q.id)}" aria-pressed="${!!q.mostrarPontos}" title="${IDIOMA.t("Mostrar os pontos da geometria (vértices, ou PIs com R e A)")}">•</button>
            ${q.id === aberto ? `<button data-mover aria-pressed="${mover}" title="${IDIOMA.t("Mover os pontos do perfil: arraste um vértice (ou PI) no mapa")}">✥</button>` : ""}
            ${q.id === aberto ? `<button data-fechar title="${IDIOMA.t("Fechar o painel do perfil (fica guardado)")}">✕</button>` : `<button data-abrir="${escapar(q.id)}" title="${IDIOMA.t("Abrir no painel do perfil")}">✎</button>`}
            <select data-mais="${escapar(q.id)}" title="${IDIOMA.t("Mais ações")}" aria-label="${IDIOMA.t("Mais ações de {nome}", { nome: escapar(q.nome) })}"><option value="">⋯</option>
              <option value="geo">${IDIOMA.t("Editar a geometria…")}</option><option value="estrada">${IDIOMA.t("Criar estrada a partir deste perfil")}</option><option value="nome">${IDIOMA.t("Renomear…")}</option><option value="dup">${IDIOMA.t("Duplicar")}</option><option value="apagar">${IDIOMA.t("Apagar")}</option></select></span>
        </div>`; }).join("") : `<p class="nota">${IDIOMA.t("Ainda sem perfis.")}</p>`}`;
    ligar();
  }
  function ligar() {
    caixa.querySelectorAll("[data-novo]").forEach((b) => b.onclick = () => {
      if (b.dataset.novo === "desenhar") { form = null; atualizar(); ferramenta("perfil"); mensagem(IDIOMA.t("Clique os vértices do eixo no mapa e termine com duplo clique (ou Enter).")); }
      else abrirForm(null, b.dataset.novo);
    });
    caixa.querySelectorAll("[data-vis]").forEach((x) => x.onchange = () => alterar(x.dataset.vis, { visivel: x.checked }));
    caixa.querySelectorAll("[data-cor]").forEach((x) => x.onchange = () => alterar(x.dataset.cor, { cor: x.value }));
    caixa.querySelectorAll("[data-tr]").forEach((b) => b.onclick = () => { const q = A.perfis.find((x) => x.id === b.dataset.tr); alterar(q.id, { mostrarTransv: q.mostrarTransv === false }); atualizar(); });
    caixa.querySelectorAll("[data-pk]").forEach((b) => b.onclick = () => { const q = A.perfis.find((x) => x.id === b.dataset.pk); alterar(q.id, { mostrarPK: !q.mostrarPK }); atualizar(); });
    caixa.querySelectorAll("[data-pts]").forEach((b) => b.onclick = () => { const q = A.perfis.find((x) => x.id === b.dataset.pts); alterar(q.id, { mostrarPontos: !q.mostrarPontos }); atualizar(); });
    caixa.querySelectorAll("[data-mover]").forEach((b) => b.onclick = () => {
      mover = !mover; if (mover) ferramenta("cad:selecionar");   // Navegar: um clique fora dos pontos não começa um perfil novo
      atualizar(); desenhar();
      mensagem(mover ? IDIOMA.t("Arraste um ponto amarelo do perfil no mapa; ao largar, o perfil e as transversais recalculam. Carregue em ✥ para terminar.") : IDIOMA.t("Mover pontos desligado."));
    });
    caixa.querySelectorAll("[data-abrir]").forEach((b) => b.onclick = () => { AN.abrirPerfil(b.dataset.abrir); atualizar(); });
    caixa.querySelectorAll("[data-fechar]").forEach((b) => b.onclick = () => { document.getElementById("perfil-fechar").click(); atualizar(); });
    caixa.querySelectorAll("[data-mais]").forEach((s) => s.onchange = async () => {
      const q = A.perfis.find((x) => x.id === s.dataset.mais), acao = s.value; s.value = ""; if (!q) return;
      if (acao === "geo") abrirForm(q);
      else if (acao === "estrada") {
        if (A.perfil?.id === q.id) document.getElementById("perfil-fechar").click();   // o painel do perfil passa a ser o da estrada
        window.ESTRADAS?.criarDePerfil(q);
      }
      else if (acao === "nome") { const n = await window.PEDIR.um(IDIOMA.t("Novo nome:"), q.nome); if (n?.trim()) { alterar(q.id, { nome: n.trim() }); if (A.perfil?.id === q.id) document.getElementById("perfil-nome").value = n.trim(); } }
      else if (acao === "dup") { let n = q.nome + IDIOMA.t(" (cópia)"), k = 2; while (A.perfis.some((x) => x.nome === n)) n = IDIOMA.t("{nome} (cópia {k})", { nome: q.nome, k: k++ });
        A.perfis.push({ ...structuredClone(q), id: "p" + Date.now().toString(36), nome: n }); agendarGravacao(); desenhar(); }
      else if (acao === "apagar") {
        window.HISTORICO.apagar(IDIOMA.t("Perfil “{nome}” apagado.", { nome: q.nome }), () => {
          if (A.perfil?.id === q.id) document.getElementById("perfil-fechar").click();
          A.perfis = A.perfis.filter((x) => x !== q); agendarGravacao(); desenhar();
        });
      }
      atualizar();
    });
    if (!form) return;
    const reler = () => { lerForm(); atualizar(); };
    // escrever E, N, R ou A não refaz o painel (senão perdia-se o foco ao passar ao campo seguinte, e o clique em "Criar perfil"): só se atualiza o comprimento e os avisos
    const resumoForm = () => {
      const g = geometria(form), c = caixa.querySelector("#pf-comp"), a = caixa.querySelector("#pf-avisos");
      if (c) c.textContent = g.erro ? "" : IDIOMA.t("Comprimento {L} m", { L: fmt(g.comprimento ?? AN.comprimento(g.linha), 2) });
      if (a) a.innerHTML = (g.erro ? [g.erro] : g.avisos).map((t) => `<div>${escapar(t)}</div>`).join("");
    };
    caixa.querySelectorAll("[data-pf]").forEach((x) => x.onchange = () => { const [i, k] = x.dataset.pf.split(":"); form.linhas[+i][k] = x.value; lerForm(); resumoForm(); });
    caixa.querySelectorAll("[data-pf-tira]").forEach((b) => b.onclick = () => { form.linhas.splice(+b.dataset.pfTira, 1); reler(); });
    caixa.querySelectorAll('[name="pf-tipo"]').forEach((r) => r.onchange = () => { form.tipo = r.value; reler(); });
    caixa.querySelector("#pf-mais").onclick = () => { form.linhas.push({ E: "", N: "", R: "", A: "" }); reler(); };
    caixa.querySelector("#pf-colar").onclick = () => {
      const t = caixa.querySelector("#pf-texto");
      if (t.hidden) { t.hidden = false; t.focus(); return; }
      // "E N", "E;N", "E<tab>N" (vírgula decimal aceite) ou "E,N" com ponto decimal; R e A a seguir, num alinhamento
      const linhas = t.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
        const v = /[;\t ]/.test(l) ? l.split(/[;\t ]+/) : l.split(",");
        return { E: v[0] || "", N: v[1] || "", R: v[2] || "", A: v[3] || "" };
      }).filter((l) => isFinite(num(l.E)) && isFinite(num(l.N)));
      if (linhas.length < 2) { mensagem(IDIOMA.t("Não encontrei pelo menos 2 linhas com E e N."), true); return; }
      form.linhas = linhas; reler(); mensagem(form.tipo === "alinhamento" ? IDIOMA.t("{n} PIs colados.", { n: linhas.length }) : IDIOMA.t("{n} vértices colados.", { n: linhas.length }));
    };
    caixa.querySelector("#pf-ok").onclick = aplicarForm;
    caixa.querySelector("#pf-cancelar").onclick = () => { form = null; atualizar(); };
  }

  /* ---------------------------------------------------------------- mover os pontos do perfil aberto */
  // os eventos apanham-se antes dos do mapa (fase de captura), para a vista não se deslocar enquanto se arrasta
  const cv = document.getElementById("cv");
  const editavel = () => (mover && A.perfil && !A.perfil.estrada ? A.perfil : null);
  const pontosDe = (P) => (P.tipo === "alinhamento" && P.pis?.length ? P.pis.map((p) => [p.x, p.y]) : P.linha);
  function pontoPerto(P, sx, sy) {
    let melhor = -1, dm = 10;
    pontosDe(P).forEach((p, i) => { const [x, y] = paraEcra(p[0], p[1]), d = Math.hypot(x - sx, y - sy); if (d < dm) { dm = d; melhor = i; } });
    return melhor;
  }
  function refazerLinha(P) {
    if (P.tipo === "alinhamento" && P.pis?.length) { const g = G.diretriz(P.pis, P.pk0 || 0); if (!g.erro) P.linha = G.densificar(g, 0.5); }
  }
  cv.addEventListener("mousedown", (e) => {
    const P = editavel(); if (!P || e.button !== 0) return;
    const r = cv.getBoundingClientRect(), i = pontoPerto(P, e.clientX - r.left, e.clientY - r.top);
    if (i < 0) return;
    e.stopImmediatePropagation(); e.preventDefault();
    arrastar = { i };
  }, true);
  window.addEventListener("mousemove", (e) => {
    const P = editavel(); if (!P) return;
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (!arrastar) { cv.style.cursor = pontoPerto(P, sx, sy) >= 0 ? "move" : ""; return; }
    e.stopImmediatePropagation();
    const [x, y] = paraMundo(sx, sy);
    if (P.tipo === "alinhamento" && P.pis?.length) { P.pis[arrastar.i].x = x; P.pis[arrastar.i].y = y; refazerLinha(P); }
    else P.linha[arrastar.i] = [x, y];
    P.transv = [];   // as transversais voltam ao largar
    document.getElementById("coords").textContent = `E ${(x + S.ox).toFixed(3)}   N ${(y + S.oy).toFixed(3)}`;
    desenhar();
  }, true);
  window.addEventListener("mouseup", (e) => {
    if (!arrastar) return;
    e.stopImmediatePropagation(); arrastar = null; cv.style.cursor = "";
    AN.calcularPerfil();   // recalcula o perfil, as transversais e os volumes, e guarda
    mensagem(IDIOMA.t("Ponto movido. O perfil foi recalculado e guardado."));
  }, true);

  let t = null;
  window.PERFIS = {
    // menu do botão direito: um perfil novo com os vértices de uma linha do CAD (abre o formulário para gravar)
    deLinha: (pts) => {
      window.NAVEGACAO?.irSub?.("analise", "perfis");
      abrirForm(null, "linha");
      form.linhas = pts.map((p) => ({ E: (p[0] + S.ox).toFixed(3), N: (p[1] + S.oy).toFixed(3), R: "", A: "" }));
      atualizar();
    },
    atualizar: () => { if (form) return; if (!(A.perfil && !A.perfil.estrada)) mover = false; clearTimeout(t); t = setTimeout(atualizar, 60); },
                    mover: () => !!editavel() };
  const carregarAnterior = window.carregarSuperficie;
  window.carregarSuperficie = (d) => { carregarAnterior(d); window.PERFIS.atualizar(); };
  setTimeout(atualizar, 0);
})();
