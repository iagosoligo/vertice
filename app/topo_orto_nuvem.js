// topo_orto_nuvem.js — Gabinete: ortofoto tirada da nuvem, com as linhas a sobressair (Referências → Da nuvem…).
// Só a interface: quem lê a nuvem e grava é o orto_nuvem.py (/api/ortonuvem/*). O realce da imagem e as linhas em vetor são
// opções à parte. O resultado fica na lista "Feitas da nuvem" das Referências.
(function () {
  "use strict";
  if (typeof CTX === "undefined" || !CTX?.projeto || !document.getElementById("ref-da-nuvem")) return;
  const t = IDIOMA.t, el = (id) => document.getElementById(id), MAPA = "orto-nuvem", MAPA_LINHA = "orto-nuvem-linha";
  let nuvens = null, zona = null, canto = null, rato = null;      // zona em coordenadas locais; null: o que está à vista
  let aCorrer = false, feito = null;

  const cm = (v) => { const x = +(v * 100).toFixed(2); return IDIOMA.num(x, (String(x).split(".")[1] || "").length); };       // só as casas precisas
  const botao = document.createElement("button");
  botao.id = "btn-orto-nuvem"; botao.textContent = t("Da nuvem…");
  botao.title = t("Tirar da nuvem uma ortofoto à escala, com lancis, muros, taludes e telhados a sobressair");
  el("btn-orto").after(botao);
  const painel = document.createElement("div");
  painel.id = "orto-nuvem"; painel.hidden = true; painel.style.marginTop = "10px";
  const caixa = (id, texto, dica, ligada) => `<div class="opcao" title="${dica}"><input type="checkbox" id="${id}" ${ligada ? "checked" : ""}><label for="${id}">${texto}</label></div>`;
  painel.innerHTML = `
    <label>${t("Nuvens")}</label><div id="on-nuvens"></div>
    <label for="on-zona">${t("Zona")}</label>
    <select id="on-zona" style="width:100%">
      <option value="vista">${t("Só o que está à vista")}</option>
      <option value="ret">${t("Um retângulo (2 cliques)")}</option>
      <option value="linha">${t("Uma polilinha fechada do CAD")}</option>
    </select>
    <label for="on-fundo" title="${t("Cor, cinzento e relevo mostram o que se vê de cima. A densidade vertical mostra também o que está por baixo: paredes, pilares e postes saem escuros, chão e telhados claros")}">${t("Imagem")}</label>
    <select id="on-fundo" style="width:100%">
      <option value="cor">${t("Cor real")}</option><option value="cinza">${t("Tons de cinzento")}</option><option value="relevo">${t("Relevo sombreado")}</option><option value="densidade">${t("Densidade vertical (mais escuro = mais alto)")}</option>
    </select>
    <label for="on-realce">${t("Realce das arestas na imagem")}</label>
    <select id="on-realce" style="width:100%">
      <option value="nao">${t("Sem realce")}</option><option value="suave" selected>${t("Suave")}</option><option value="forte">${t("Forte")}</option>
    </select>
    <label for="on-pixel">${t("Píxel")}</label>
    <select id="on-pixel" style="width:100%"><option value="0">${t("Automático, pela densidade da nuvem")}</option>${[0.002, 0.003, 0.005, 0.0075, 0.01, 0.015, 0.02, 0.025, 0.03, 0.04, 0.05, 0.075, 0.1, 0.15, 0.2, 0.3, 0.5].map((v) => `<option value="${v}">${cm(v)} cm</option>`).join("")}</select>
    ${caixa("on-chao", t("Só o chão"), t("Tira da imagem o que está acima do chão: árvores, cabos, viaturas e edifícios"))}
    ${caixa("on-arestas", t("Desenhar as arestas em linhas"), t("Polilinhas com cota: a aresta de cima e a de baixo de lancis, muros, degraus e taludes"))}
    ${caixa("on-edificios", t("Desenhar os edifícios"), t("O contorno dos telhados, com os cantos direitos"))}
    ${caixa("on-paredes", t("Desenhar as paredes"), t("Linhas no que sobe a pique, mesmo debaixo dos telhados: paredes, muros e pilares, com a cota do chão ao pé"))}
    <div id="on-alto" hidden>
      <label for="on-altura">${t("Altura mínima da parede (m)")}</label>
      <input type="number" id="on-altura" min="0.5" max="10" step="0.5" value="1.5">
    </div>
    <div id="on-linhas" hidden>
      <label for="on-sens">${t("Que arestas")}</label>
      <select id="on-sens" style="width:100%"><option value="fortes">${t("Só as mais fortes")}</option><option value="normal" selected>${t("Normal")}</option><option value="detalhe">${t("Mais detalhe (e mais ruído)")}</option></select>
      <label for="on-min">${t("Comprimento mínimo (m)")}</label>
      <input type="number" id="on-min" min="0.5" max="50" step="0.5" value="3">
    </div>
    <label for="on-nome">${t("Nome")}</label>
    <input type="text" id="on-nome" maxlength="60" placeholder="ortofoto_nuvem" style="width:100%;box-sizing:border-box">
    <p class="nota" id="on-nota"></p>
    <div class="grupo-botoes"><button id="on-gerar" class="primario">${t("Gerar")}</button><button id="on-cancelar" hidden>${t("Cancelar")}</button></div>
    <div class="grupo-botoes" id="on-fim" hidden><button id="on-imagem">${t("Acrescentar a imagem")}</button><button id="on-importar">${t("Importar as linhas")}</button><button id="on-pasta">${t("Abrir a pasta")}</button></div>`;
  el("ref-da-nuvem").prepend(painel);

  const nota = (texto) => { el("on-nota").textContent = texto; };
  const vista = () => [[0, H()], [W(), H()], [W(), 0], [0, 0]].map(([x, y]) => paraMundo(x, y));
  const nPts = (P) => { const x = P.map((q) => q[0]), y = P.map((q) => q[1]); return [Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)]; };
  function resumo() {
    if (aCorrer) return;
    const que = el("on-zona").value;
    if (que !== "vista" && !zona) return nota(que === "ret" ? t("Marque no mapa dois cantos opostos.") : t("Clique no mapa numa polilinha fechada."));
    const [a, b] = nPts(que === "vista" ? vista() : zona);
    const d = { a: IDIOMA.num(a, 0), b: IDIOMA.num(b, 0) }, px = parseFloat(el("on-pixel").value);
    if (!px) return nota(t("Zona de {a} × {b} m.", d));
    const w = Math.ceil(a / px), h = Math.ceil(b / px), n = Math.ceil(w / 8000) * Math.ceil(h / 8000);      // blocos de 8000 px (orto_nuvem.py)
    Object.assign(d, { w: IDIOMA.num(w, 0), h: IDIOMA.num(h, 0), n });
    nota(n > 400 ? t("Zona de {a} × {b} m: a imagem ficava grande demais com este píxel. Escolha um píxel maior ou uma zona mais pequena.", d)
      : n > 1 ? t("Zona de {a} × {b} m: {w} × {h} píxeis, em {n} blocos.", d) : t("Zona de {a} × {b} m: {w} × {h} píxeis.", d));
  }
  function botoes() {
    painel.querySelectorAll("select, input").forEach((i) => { i.disabled = aCorrer; });
    // na densidade veem-se todos os pontos: o realce e "só o chão" são do que se vê de cima
    if (el("on-fundo").value === "densidade") el("on-realce").disabled = el("on-chao").disabled = true;
    el("on-gerar").disabled = aCorrer; el("on-cancelar").hidden = !aCorrer;
    el("on-fim").hidden = aCorrer || !feito; el("on-importar").hidden = !feito?.paredes;
    el("on-linhas").hidden = !el("on-arestas").checked; el("on-alto").hidden = !el("on-paredes").checked;
  }
  async function abrir() {
    if (!painel.hidden) { painel.hidden = true; largar(); desenhar(); return; }
    if (!nuvens) {
      try { const p = await (await fetch("/api/projetos/" + encodeURIComponent(CTX.projeto))).json(); nuvens = (p.nuvens || []).filter((n) => !(p.faltam || []).includes(n)); }
      catch (e) { mensagem(e.message, true); return; }
    }
    if (!nuvens.length) { nuvens = null; mensagem(t("Este projeto não tem nuvens de pontos. Junte-as no Projeto."), true); return; }
    if (!el("on-nuvens").children.length) nuvens.forEach((n, i) => {
      const d = document.createElement("div"), c = document.createElement("input"), l = document.createElement("label");
      d.className = "opcao"; c.type = "checkbox"; c.id = "on-nv-" + i; c.value = n; c.checked = i === 0; l.htmlFor = c.id; l.textContent = n.replace(/\.copc\.laz$/, "");
      d.append(c, l); el("on-nuvens").append(d);
    });
    painel.hidden = false; botoes();
    if (!aCorrer && !feito) resumo();
    painel.scrollIntoView({ block: "nearest" });
  }

  /* ------------------------------------------------------------ a zona no mapa */
  window.MENSAGENS_ANALISE = { ...(window.MENSAGENS_ANALISE || {}),
    [MAPA]: t("Marque dois cantos opostos da zona; Esc cancela."), [MAPA_LINHA]: t("Clique numa polilinha fechada do CAD para ser a zona.") };
  function largar() { canto = null; if (S.ferr === MAPA || S.ferr === MAPA_LINHA) ferramenta("cad:selecionar"); }
  const pr = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const ret = (a, b) => [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
  function escolhida(P) { zona = P; largar(); feito = null; botoes(); resumo(); desenhar(); }
  cv.addEventListener("click", (e) => {
    if (S.ferr !== MAPA && S.ferr !== MAPA_LINHA) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const s = pr(e);
    if (S.ferr === MAPA) {
      const q = paraMundo(...s);
      if (!canto) { canto = rato = q; return; }
      if (Math.abs(q[0] - canto[0]) < 1 || Math.abs(q[1] - canto[1]) < 1) { mensagem(t("A zona é pequena demais."), true); return; }
      return escolhida(ret(canto, q));
    }
    let melhor = null, dm = 10;
    for (const l of window.CAD?.linhas?.() || []) {
      if (!l.fechada || l.pts.length < 3) continue;
      l.pts.forEach((p, i) => {
        const a = paraEcra(p[0], p[1]), w = l.pts[(i + 1) % l.pts.length], b = paraEcra(w[0], w[1]), vx = b[0] - a[0], vy = b[1] - a[1];
        const u = Math.max(0, Math.min(1, ((s[0] - a[0]) * vx + (s[1] - a[1]) * vy) / (vx * vx + vy * vy || 1)));
        const d = Math.hypot(a[0] + u * vx - s[0], a[1] + u * vy - s[1]);
        if (d < dm) { dm = d; melhor = l; }
      });
    }
    if (!melhor) { mensagem(t("Clique em cima de uma polilinha fechada do CAD."), true); return; }
    escolhida(melhor.pts.map((q) => [q[0], q[1]]));
  }, true);
  cv.addEventListener("mousemove", (e) => { if (S.ferr === MAPA && canto) { rato = paraMundo(...pr(e)); desenharLeve(); } });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || (S.ferr !== MAPA && S.ferr !== MAPA_LINHA)) return;
    e.stopImmediatePropagation(); largar(); if (!zona) el("on-zona").value = "vista"; resumo(); desenhar();
  }, true);
  const antes = window.desenharAnaliseSobre;
  window.desenharAnaliseSobre = (...a) => {
    if (antes) antes(...a);
    const P = S.ferr === MAPA && canto ? ret(canto, rato || canto) : !painel.hidden && el("on-zona").value !== "vista" ? zona : null;
    if (!P) return;
    ctx.save(); ctx.strokeStyle = "#3fb6ff"; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.beginPath();
    P.forEach((q, i) => { const [x, y] = paraEcra(q[0], q[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); ctx.stroke(); ctx.restore();
  };

  /* ------------------------------------------------------------ gerar */
  async function gerar() {
    if (aCorrer) return;
    const que = el("on-zona").value;
    if (que !== "vista" && !zona) { resumo(); ferramenta(que === "ret" ? MAPA : MAPA_LINHA); return; }
    const lig = [...el("on-nuvens").querySelectorAll("input:checked")].map((i) => i.value);
    if (!lig.length) return nota(t("Escolha pelo menos uma nuvem."));
    const p = { projeto: CTX.projeto, nome: el("on-nome").value, nuvens: lig, zona: (que === "vista" ? vista() : zona).map(([x, y]) => [x + S.ox, y + S.oy]),
      pixel: parseFloat(el("on-pixel").value) || 0, fundo: el("on-fundo").value, realce: el("on-realce").value, so_chao: el("on-chao").checked,
      arestas: el("on-arestas").checked, edificios: el("on-edificios").checked, sensibilidade: el("on-sens").value, minimo: parseFloat(el("on-min").value) || 3,
      paredes: el("on-paredes").checked, altura: parseFloat(el("on-altura").value) || 1.5 };
    try { await pedir("/api/ortonuvem/gerar", p); } catch (e) { nota(e.message); return; }
    feito = null; aCorrer = true; botoes();
    let r = {}, falhas = 0;
    for (;;) {
      try { r = await pedir("/api/ortonuvem/estado", { projeto: CTX.projeto }); falhas = 0; } catch (e) { if (++falhas > 5) { r = { estado: "erro", erro: e.message }; break; } }
      if (r.estado !== "a_gerar") break;
      nota(t("A gerar a ortofoto da nuvem… {n}%", { n: r.progresso || 0 }));
      await new Promise((ok) => setTimeout(ok, 500));
    }
    aCorrer = false;
    if (r.estado === "feito") {
      feito = r;
      const partes = [t("Pronta: {nome}, com o píxel de {d} cm.", { nome: r.nome, d: cm(r.pixel) })];
      if (p.arestas) partes.push(t("Arestas: {a} de cima e {b} de baixo.", { a: r.linhas.cima, b: r.linhas.baixo }));
      if (p.edificios) partes.push(t("Edifícios: {n}.", { n: r.linhas.edificios }));
      if (p.paredes) partes.push(t("Paredes: {n} linhas.", { n: r.linhas.paredes }));
      if (r.paredes) partes.push(t("São para rever: vegetação, entulho e viaturas também dão linhas."));
      if (r.aviso) partes.push(r.aviso);
      nota(partes.join(" "));
      window.REFERENCIAS?.verPlantas();
    } else nota(r.estado === "cancelado" ? t("Cancelado. Não ficou nada guardado.") : r.erro || t("Não foi possível gerar a ortofoto."));
    botoes();
  }

  botao.onclick = abrir;
  el("on-gerar").onclick = gerar;
  el("on-cancelar").onclick = () => pedir("/api/ortonuvem/cancelar", { projeto: CTX.projeto }).catch(() => {});
  el("on-imagem").onclick = () => feito && REFERENCIAS.juntarPlanta(feito);
  el("on-importar").onclick = () => feito && REFERENCIAS.importarPlanta(feito);
  el("on-pasta").onclick = () => feito && pedir("/api/planta/pasta", { projeto: CTX.projeto, nome: feito.nome }).catch((e) => nota(e.message));
  el("on-arestas").onchange = el("on-paredes").onchange = el("on-fundo").onchange = botoes;
  el("on-pixel").onchange = resumo;
  el("on-zona").onchange = () => {
    const que = el("on-zona").value;
    zona = null; largar(); resumo(); desenhar();
    if (que !== "vista") ferramenta(que === "ret" ? MAPA : MAPA_LINHA);
  };
  painel.addEventListener("pointerenter", () => { if (!feito && el("on-zona").value === "vista") resumo(); });
  window.ORTO_NUVEM = { esquecer: (nome) => { if (feito?.nome === nome) { feito = null; botoes(); resumo(); } }, abrir, gerar, estado: () => ({ aCorrer, feito, zona }) };
})();
