// sigef_servidao.js — SIGEF: caminhos de servidão (opcionais). Ferramenta "Servidão" na barra do mapa: clicar nos
// pontos do eixo (agarra aos pontos do levantamento e aos vértices; fora deles fica livre), Enter acaba, Backspace
// tira o último, Esc cancela. Depois: nome, largura para cada lado (2 m por omissão) e prefixo dos pontos (E).
// A faixa calcula-se com servidao_geo.js (cortada na divisa da parcela onde está o eixo) e os pontos E1, E2, … gravam-se
// no imóvel (sig.servidoes). Não usam os códigos do INCRA. Secção "Servidões" no painel da esquerda: tabela (altitude
// interpolada pelo servidor), mudar larguras, refazer o eixo, juntar aos pontos do projeto, apagar.
// Não mexe nos ouvintes do sigef.js: quando a ferramenta está ligada, apanha o rato e as teclas antes dele.
(function () {
  "use strict";
  const P = () => window.SIGEF_PAGINA;
  const G = () => window.SERVIDAO_GEO;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LOCALE = ["en", "es"].includes(IDIOMA.atual) ? IDIOMA.locale : "pt-BR";   // números como no idioma
  const num = (v, c = 2) => Number(v).toLocaleString(LOCALE, { minimumFractionDigits: c, maximumFractionDigits: c });
  let ativo = false, eixo = [], rato = null, refazer = null;     // refazer: id da servidão cujo eixo se está a refazer

  const lista = () => (P().estado().servidoes ||= []);
  const parcelas = () => P().estado().parcelas || [];
  const anelParcela = (q) => q.vertices.map((id) => P().estado().vertices[id]).filter(Boolean).map((v) => [v.e, v.n]);
  function dentro(x, y, a) {
    let c = false;
    for (let i = 0, j = a.length - 1; i < a.length; j = i++) if ((a[i][1] > y) !== (a[j][1] > y) && x < (a[j][0] - a[i][0]) * (y - a[i][1]) / (a[j][1] - a[i][1]) + a[i][0]) c = !c;
    return c;
  }
  // a parcela onde está o eixo (a que contém mais pontos do eixo e o meio dele)
  function parcelaDoEixo(e) {
    let melhor = null, nm = -1;
    for (const q of parcelas()) {
      const a = anelParcela(q); if (a.length < 3) continue;
      const meio = e[Math.floor(e.length / 2)];
      const n = e.filter((p) => dentro(p[0], p[1], a)).length + (dentro(meio[0], meio[1], a) ? 0.5 : 0);
      if (n > nm) { nm = n; melhor = q; }
    }
    return nm > 0 ? melhor : null;
  }
  // recalcula o polígono e os pontos de uma servidão
  function calcular(sv) {
    const q = parcelas().find((x) => x.id === sv.parcela);
    const r = G().faixa(sv.eixo, +sv.esq, +sv.dir, q ? anelParcela(q) : null);
    if (r.erro) { P().aviso(r.erro, "erro"); return false; }
    const pre = (sv.prefixo || "E").trim() || "E";
    sv.pontos = r.anel.map(([e, n], i) => ({ nome: `${pre}${i + 1}`, e: +e.toFixed(4), n: +n.toFixed(4) }));
    sv.area_plana = G().area(r.anel);
    return true;
  }

  /* ---------------------------------------------------------------- rato e teclas (só com a ferramenta ligada) */
  function agarrar(sx, sy) {
    const p = P(), raio = 10;
    let melhor = null, d = raio;
    const ver = (x, y) => { const [px, py] = p.ecra(x, y), dd = Math.hypot(px - sx, py - sy); if (dd < d) { d = dd; melhor = [x, y]; } };
    for (const v of Object.values(p.estado().vertices || {})) ver(v.e, v.n);
    if (!melhor) for (const q of p.pontos()) ver(q.x, q.y);
    return melhor || p.terreno(sx, sy);
  }
  function ligar(id = null) {
    if (window.SIGEF?.ferramenta) window.SIGEF.ferramenta("selecionar");
    ativo = true; eixo = []; rato = null; refazer = id;
    document.getElementById("f-servidao")?.classList.add("ativo");
    document.getElementById("mapa")?.classList.add("desenhar");
    const d = document.getElementById("dica");
    if (d) { d.textContent = IDIOMA.t("Servidão: clique nos pontos do eixo (agarra aos pontos e vértices). Enter acaba; Backspace tira o último; Esc cancela. Comece e acabe perto da divisa para a faixa ser cortada nela."); d.hidden = false; }
    P().desenhar();
  }
  function desligar() {
    ativo = false; eixo = []; rato = null; refazer = null;
    document.getElementById("f-servidao")?.classList.remove("ativo");
    document.getElementById("mapa")?.classList.remove("desenhar");
    const d = document.getElementById("dica"); if (d) d.hidden = true;
    P().desenhar();
  }
  async function acabar() {
    if (eixo.length < 2) { P().aviso(IDIOMA.t("O eixo precisa de pelo menos 2 pontos.")); return; }
    const e = eixo.slice(), alvo = refazer ? lista().find((s) => s.id === refazer) : null;
    desligar();
    if (alvo) {
      P().instantaneo(); alvo.eixo = e; alvo.parcela = parcelaDoEixo(e)?.id || alvo.parcela;
      if (calcular(alvo)) P().mudou();
      return;
    }
    const q = parcelaDoEixo(e);
    const sv = await dialogoDados({ nome: lista().length ? IDIOMA.t("Servidão de passagem {n}", { n: lista().length + 1 }) : IDIOMA.t("Servidão de passagem"), esq: 2, dir: 2, prefixo: "E" }, q);
    if (!sv) return;
    P().instantaneo();
    const nova = { id: "s" + Date.now().toString(36), parcela: q?.id || null, eixo: e, ...sv };
    if (!calcular(nova)) return;
    lista().push(nova); P().mudou();
    P().aviso(IDIOMA.t("{nome}: {n} pontos ({primeiro} a {ultimo})", { nome: nova.nome, n: nova.pontos.length, primeiro: nova.prefixo + "1", ultimo: nova.prefixo + nova.pontos.length })
      + (q ? "" : " — " + IDIOMA.t("o eixo não está dentro de nenhuma parcela: as pontas ficaram retas")) + ".", "ok");
  }
  function ligarRato() {
    const cv = document.getElementById("mapa"); if (!cv) return;
    cv.addEventListener("mousedown", (ev) => {
      if (!ativo || ev.button !== 0) return;
      ev.stopImmediatePropagation(); ev.preventDefault();
      const r = cv.getBoundingClientRect();
      eixo.push(agarrar(ev.clientX - r.left, ev.clientY - r.top)); P().desenhar();
    }, true);
    cv.addEventListener("mousemove", (ev) => {
      if (!ativo) return;
      const r = cv.getBoundingClientRect(); rato = P().terreno(ev.clientX - r.left, ev.clientY - r.top); P().desenhar();
    });
    window.addEventListener("keydown", (ev) => {
      if (!ativo || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "")) return;
      if (ev.key === "Enter") { ev.preventDefault(); ev.stopImmediatePropagation(); acabar(); }
      else if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); desligar(); }
      else if (ev.key === "Backspace") { ev.preventDefault(); ev.stopImmediatePropagation(); eixo.pop(); P().desenhar(); }
    }, true);
  }

  /* ---------------------------------------------------------------- desenho */
  function desenhar(ctx) {
    const p = P(); if (!p?.estado) return;
    const caminho = (pts) => { ctx.beginPath(); pts.forEach(([x, y], i) => { const [sx, sy] = p.ecra(x, y); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); }); };
    ctx.save();
    for (const sv of lista()) {
      const a = (sv.pontos || []).map((q) => [q.e, q.n]); if (a.length < 3) continue;
      caminho(a); ctx.closePath(); ctx.fillStyle = "rgba(235, 64, 64, .45)"; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = "#ff5050"; ctx.stroke();
      if (p.escala() > 0.4) {
        ctx.font = "11px Segoe UI, Arial"; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
        for (const q of sv.pontos) {
          const [sx, sy] = p.ecra(q.e, q.n);
          ctx.beginPath(); ctx.arc(sx, sy, 3, 0, 2 * Math.PI); ctx.fillStyle = "#ffd0d0"; ctx.fill();
          ctx.lineWidth = 3; ctx.strokeStyle = "rgba(20,22,26,.85)"; ctx.strokeText(q.nome, sx + 5, sy - 2); ctx.fillStyle = "#ff9a9a"; ctx.fillText(q.nome, sx + 5, sy - 2);
        }
      }
    }
    if (ativo && (eixo.length || rato)) {
      const pts = [...eixo, ...(rato ? [rato] : [])];
      caminho(pts); ctx.setLineDash([6, 4]); ctx.lineWidth = 2; ctx.strokeStyle = "#ff7070"; ctx.stroke(); ctx.setLineDash([]);
      for (const [x, y] of eixo) { const [sx, sy] = p.ecra(x, y); ctx.beginPath(); ctx.arc(sx, sy, 4, 0, 2 * Math.PI); ctx.fillStyle = "#ff7070"; ctx.fill(); }
    }
    ctx.restore();
  }

  /* ---------------------------------------------------------------- diálogos */
  function dialogoDados(atual, parcela) {
    return new Promise((fim) => {
      const d = document.createElement("dialog");
      d.innerHTML = `<h2>${IDIOMA.t("Caminho de servidão")}</h2>
        ${parcela ? `<p class="suave" style="margin:0 0 6px">${esc(IDIOMA.t("Na parcela {nome}: as pontas são cortadas na divisa dela.", { nome: parcela.nome }))}</p>` : `<p class="alerta">${IDIOMA.t("O eixo não está dentro de nenhuma parcela: as pontas ficam retas.")}</p>`}
        <label class="campo">${IDIOMA.t("Nome")}<input type="text" id="sv-nome" value="${esc(atual.nome)}"></label>
        <div class="linha-campos tres">
          <label class="campo">${IDIOMA.t("Largura à esquerda (m)")}<input type="text" id="sv-esq" value="${num(atual.esq)}"></label>
          <label class="campo">${IDIOMA.t("Largura à direita (m)")}<input type="text" id="sv-dir" value="${num(atual.dir)}"></label>
          <label class="campo">${IDIOMA.t("Prefixo dos pontos")}<input type="text" id="sv-pre" value="${esc(atual.prefixo)}"></label>
        </div>
        <p class="tenue">${esc(IDIOMA.t("Esquerda e direita de quem anda no eixo do primeiro clique para o último. Os pontos da servidão ({a}, {b}…) não usam os códigos do INCRA.", { a: atual.prefixo + "1", b: atual.prefixo + "2" }))}</p>
        <div class="botoes" style="justify-content:flex-end"><button id="sv-cancelar">${IDIOMA.t("Cancelar")}</button><button id="sv-ok" class="principal">${IDIOMA.t("Aplicar")}</button></div>`;
      document.body.appendChild(d);
      const q = (s) => d.querySelector(s);
      const fechar = (v) => { d.close(); d.remove(); fim(v); };
      q("#sv-cancelar").onclick = () => fechar(null);
      d.addEventListener("cancel", (e) => { e.preventDefault(); fechar(null); });
      q("#sv-ok").onclick = () => {
        const n = (s) => parseFloat(String(q(s).value).replace(",", "."));
        const esq = n("#sv-esq"), dir = n("#sv-dir");
        if (!(esq > 0) || !(dir > 0)) { P().aviso(IDIOMA.t("As larguras têm de ser maiores que zero."), "erro"); return; }
        fechar({ nome: q("#sv-nome").value.trim() || IDIOMA.t("Servidão de passagem"), esq, dir, prefixo: q("#sv-pre").value.trim() || "E" });
      };
      d.showModal(); q("#sv-esq").select();
    });
  }
  async function dialogoTabela(sv) {
    let r;
    try { r = await P().pedir("/api/sigef/servidao/tabela", { projeto: P().pid, servidao: sv }); } catch (e) { P().aviso(e.message, "erro"); return; }
    const d = document.createElement("dialog");
    d.style.width = "min(820px, 96vw)";
    d.innerHTML = `<h2>${esc(sv.nome)}</h2>
      <div style="max-height:60vh;overflow:auto"><table class="vert" style="width:100%"><tr><th>${IDIOMA.t("De")}</th><th>${IDIOMA.t("Latitude")}</th><th>${IDIOMA.t("Longitude")}</th><th>${IDIOMA.t("Altitude")}</th><th>${IDIOMA.t("Para")}</th><th>${IDIOMA.t("Azimute")}</th><th>${IDIOMA.t("Distância")}</th></tr>
      ${r.linhas.map((l) => `<tr><td>${esc(l.de)}</td><td>${esc(l.lat)}</td><td>${esc(l.lon)}</td><td class="num">${num(l.h, 2)}</td><td>${esc(l.para)}</td><td>${esc(l.az)}</td><td class="num">${num(l.dist, 2)} m</td></tr>`).join("")}</table></div>
      <p><b>${IDIOMA.t("Área (SGL):")}</b> ${num(r.area / 10000, 4)} ha (${num(r.area, 2)} m²) · <b>${IDIOMA.t("Perímetro:")}</b> ${num(r.perimetro, 2)} m</p>
      <p class="tenue">${IDIOMA.t("Altitudes interpoladas nos pontos do levantamento. O memorial da servidão sai com \"Gerar tudo\" (ou \"Só o memorial\").")}</p>
      <div class="botoes" style="justify-content:flex-end"><button id="st-fechar">${IDIOMA.t("Fechar")}</button></div>`;
    document.body.appendChild(d);
    const fechar = () => { d.close(); d.remove(); };
    d.querySelector("#st-fechar").onclick = fechar;
    d.addEventListener("cancel", (e) => { e.preventDefault(); fechar(); });
    d.showModal();
  }

  /* ---------------------------------------------------------------- secção no painel */
  function secao() {
    const p = P(); if (!p?.estado) return;
    const ancora = document.getElementById("b-nova")?.closest("section");
    if (!ancora || document.getElementById("sec-servidoes")) return;
    const s = document.createElement("section");
    s.id = "sec-servidoes";
    const ls = lista();
    s.innerHTML = `<h2>${IDIOMA.t("Servidões")}<span class="folga"></span><button class="mini" id="sv-nova" title="${IDIOMA.t("Desenhar o eixo de um caminho de servidão no mapa")}">${IDIOMA.t("＋ Nova")}</button></h2>
      ${ls.length ? ls.map((sv, i) => `<div class="item" style="display:block;padding:6px 0;border-bottom:1px solid var(--linha-suave)">
          <div><span class="cor" style="background:#ff5050;display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px"></span><b>${esc(sv.nome)}</b>
            <span class="tenue"> · ${num(+sv.esq + +sv.dir, 2)} m · ${IDIOMA.t("{n} pontos", { n: sv.pontos?.length || 0 })} · ${num((sv.area_plana || 0) / 10000, 4)} ha</span></div>
          <div class="botoes" style="margin-top:4px">
            <button class="mini" data-sv="tabela" data-i="${i}">${IDIOMA.t("Tabela")}</button>
            <button class="mini" data-sv="dados" data-i="${i}">${IDIOMA.t("Larguras…")}</button>
            <button class="mini" data-sv="eixo" data-i="${i}" title="${IDIOMA.t("Desenhar o eixo outra vez")}">${IDIOMA.t("Refazer eixo")}</button>
            <button class="mini" data-sv="pontos" data-i="${i}" title="${IDIOMA.t("Os pontos da servidão (com altitude interpolada) entram nos pontos do projeto, para implantar")}">${IDIOMA.t("Juntar aos pontos")}</button>
            <button class="mini perigo" data-sv="apagar" data-i="${i}">${IDIOMA.t("Apagar")}</button>
          </div></div>`).join("")
        : `<p class="tenue" style="margin:4px 0">${IDIOMA.t("Opcional. Um caminho de servidão é uma faixa à volta de um eixo (ex.: 2 m para cada lado), com memorial e tabela próprios. Os pontos não usam os códigos do INCRA.")}</p>`}`;
    ancora.after(s);
    s.querySelector("#sv-nova").onclick = () => ligar();
    s.querySelectorAll("[data-sv]").forEach((b) => b.onclick = async () => {
      const sv = lista()[+b.dataset.i]; if (!sv) return;
      const acao = b.dataset.sv;
      if (acao === "tabela") dialogoTabela(sv);
      else if (acao === "eixo") ligar(sv.id);
      else if (acao === "apagar") {
        if (!confirm(IDIOMA.t("Apagar {nome}?", { nome: sv.nome }))) return;
        p.instantaneo(); p.estado().servidoes = lista().filter((x) => x !== sv); p.mudou();
      } else if (acao === "dados") {
        const q = parcelas().find((x) => x.id === sv.parcela);
        const r = await dialogoDados(sv, q); if (!r) return;
        p.instantaneo(); Object.assign(sv, r); if (calcular(sv)) p.mudou();
      } else if (acao === "pontos") {
        if (!confirm(IDIOMA.t("Juntar os {n} pontos de {nome} aos pontos do projeto? Os que já existem com o mesmo nome são substituídos.", { n: sv.pontos.length, nome: sv.nome }))) return;
        try {
          const r = await p.pedir("/api/sigef/servidao/pontos", { projeto: p.pid, servidao: sv });
          await p.recarregarPontos();
          p.aviso(IDIOMA.t("Pontos da servidão: {a} acrescentados, {b} substituídos.", { a: r.acrescentados || 0, b: r.substituidos || 0 }), "ok");
        } catch (e) { p.aviso(e.message, "erro"); }
      }
    });
  }

  function botao() {
    const conf = document.getElementById("f-conf");
    if (!conf || document.getElementById("f-servidao")) return;
    const b = document.createElement("button");
    b.id = "f-servidao"; b.textContent = IDIOMA.t("Servidão"); b.title = IDIOMA.t("Caminho de servidão: clique nos pontos do eixo; Enter acaba");
    conf.after(b);
    b.onclick = () => (ativo ? desligar() : ligar());
    for (const id of ["f-selecionar", "f-parcela", "f-conf"]) document.getElementById(id)?.addEventListener("click", () => { if (ativo) desligar(); });
  }

  window.SIGEF_SERVIDAO = { desenhar, ativo: () => ativo };
  function iniciar() {
    botao(); ligarRato();
    let pendente = false;
    new MutationObserver(() => { if (pendente) return; pendente = true; setTimeout(() => { pendente = false; secao(); }, 30); })
      .observe(document.body, { childList: true, subtree: true });
    secao();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar); else iniciar();
})();
