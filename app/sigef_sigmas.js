// sigef_sigmas.js — SIGEF: importar os sigmas (σ latitude/norte, σ longitude/este, σ altitude) de um ficheiro
// (CSV/TXT do relatório GNSS ou da poligonal). Cada linha liga-se a um ponto do levantamento pelo nome (número ou
// descrição) e, se o nome não bater (pontos renomeados), pela posição: o ponto mais próximo até à tolerância.
// Os sigmas ficam no imóvel (sig.sigmas_pontos[num]) — os vértices criados depois nesses pontos já os trazem — e
// passam logo para os vértices que já existem nesses pontos. Não mexe nos pontos do projeto.
// Modo "pontos" (botão "Importar pontos…"): o mesmo arquivo com nome, E, N, H e (se houver) os sigmas; as linhas que
// não ligam a nenhum ponto criam pontos novos no projeto (/api/projetos/<id>/pontos/adicionar) e os sigmas vão junto.
// A parte pura (ler, adivinhar colunas, casar) também corre no node: require("./sigef_sigmas.js").
(function (raiz) {
  "use strict";

  /* ---------------------------------------------------------------- ler o ficheiro */
  function lerTabela(texto) {
    const linhas = String(texto || "").replace(/^﻿/, "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    const amostra = linhas.slice(0, 30);
    // separador: o que dá o mesmo número de colunas (≥ 3) em mais linhas
    let melhor = null;
    for (const sep of [";", "\t", ",", "|", "espacos"]) {
      const partir = (l) => (sep === "espacos" ? l.split(/\s+/) : l.split(sep)).map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
      const n = amostra.map((l) => partir(l).length);
      const moda = n.sort((a, b) => n.filter((x) => x === b).length - n.filter((x) => x === a).length)[0];
      const certas = amostra.filter((l) => partir(l).length === moda).length;
      if (moda >= 3 && (!melhor || certas > melhor.certas)) melhor = { sep, partir, certas };
    }
    if (!melhor) return { cabecalho: null, linhas: [] };
    const tabela = linhas.map(melhor.partir);
    const ehNumero = (c) => numero(c) !== null;
    // cabeçalho: a primeira linha com mais textos do que números
    const t0 = tabela[0] || [];
    const cab = t0.filter((c) => c && !ehNumero(c)).length > t0.length / 2 ? t0 : null;
    return { cabecalho: cab, linhas: cab ? tabela.slice(1) : tabela, separador: melhor.sep };
  }
  function numero(c) {
    let t = String(c ?? "").trim();
    if (!t) return null;
    if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(t)) t = t.replace(/\./g, "");      // 1.234,56
    t = t.replace(",", ".");
    return /^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(t) ? +t : null;
  }

  /* ---------------------------------------------------------------- adivinhar as colunas */
  const SIGMA = /(σ|sigma|\bsd\b|std|desv|rms|prec|acur|erro|\berr|incert|qualid)/i;
  function adivinhar(cab, linhas) {
    const r = { nome: -1, e: -1, n: -1, h: -1, sn: -1, se: -1, sh: -1, unidade: "m" };
    if (cab) {
      const c = cab.map((x) => String(x).toLowerCase());
      const acha = (f) => c.findIndex((x, i) => f(x, i) && !Object.values(r).includes(i));
      r.sn = acha((x) => SIGMA.test(x) && /(\bn\b|norte|north|lat|\by\b|σn|sn\b)/.test(x));
      r.se = acha((x) => SIGMA.test(x) && /(\be\b|este|east|leste|lon|\bx\b|σe|se\b)/.test(x));
      r.sh = acha((x) => SIGMA.test(x) && /(\bh\b|alt|elev|cota|\bup\b|\bz\b|vert|σh|sh\b|σu)/.test(x));
      r.nome = acha((x) => /^(nome|name|ponto|point|pt|id|estac|station|c[oó]d|descri|label)/.test(x));
      r.e = acha((x) => !SIGMA.test(x) && /^(e|este|east|easting|leste|x|coord.*e)\b|easting|leste/.test(x));
      r.n = acha((x) => !SIGMA.test(x) && /^(n|norte|north|northing|y|coord.*n)\b|northing|norte/.test(x));
      r.h = acha((x) => !SIGMA.test(x) && /^(h|z|alt|altitude|altura|cota|elev|elevation|height|ortho|geo)/.test(x));
      if (/\bmm\b|\(mm\)|\[mm\]/.test(c.join(" "))) r.unidade = "mm";
      else if (/\bcm\b|\(cm\)|\[cm\]/.test(c.join(" "))) r.unidade = "cm";
    }
    // sem cabeçalho (ou o que faltou): nome, E, N, (H), e os três últimos números pequenos = σN, σE, σh
    const l0 = linhas.find((l) => l.length >= 4) || [];
    if (r.nome < 0) r.nome = 0;
    const grandes = l0.map((c, i) => [i, numero(c)]).filter(([i, v]) => v !== null && Math.abs(v) > 1000 && i !== r.nome).map(([i]) => i);
    if (r.e < 0 && grandes.length >= 2) r.e = grandes[0];
    if (r.n < 0 && grandes.length >= 2) r.n = grandes[1];
    if (r.sn < 0 && r.se < 0 && r.sh < 0) {
      const peq = l0.map((c, i) => [i, numero(c)]).filter(([i, v]) => v !== null && v >= 0 && v < 1 && i !== r.nome && !grandes.includes(i)).map(([i]) => i);
      if (peq.length >= 3) [r.sn, r.se, r.sh] = peq.slice(-3);
      else if (peq.length === 2) [r.sn, r.se] = peq;
    }
    // H: o primeiro número depois de E e N que não é nome, E, N nem sigma
    if (r.h < 0 && r.e >= 0 && r.n >= 0) {
      const usados = [r.nome, r.e, r.n, r.sn, r.se, r.sh];
      r.h = l0.findIndex((c, i) => i > Math.max(r.e, r.n) && !usados.includes(i) && numero(c) !== null);
    }
    return r;
  }

  /* ---------------------------------------------------------------- casar com os pontos */
  const norm = (t) => String(t ?? "").trim().toUpperCase();
  // col: {nome, e, n, sn, se, sh, unidade}; pontos: [{num, x, y, desc}]; tol em metros
  // comPontos: também as linhas sem sigmas (para criar pontos)
  function casar(linhas, col, pontos, tol, comPontos) {
    const fator = col.unidade === "mm" ? 0.001 : col.unidade === "cm" ? 0.01 : 1;
    const porNum = new Map(), porDesc = new Map();
    for (const p of pontos) { porNum.set(norm(p.num), p); if (p.desc && !porDesc.has(norm(p.desc))) porDesc.set(norm(p.desc), p); }
    const res = [], usados = new Set();
    for (const l of linhas) {
      const s = (i) => { const v = i >= 0 ? numero(l[i]) : null; return v === null ? null : +(v * fator).toFixed(4); };
      const sig = { lat: s(col.sn), lon: s(col.se), h: s(col.sh) };
      const nome = col.nome >= 0 ? String(l[col.nome] ?? "").trim() : "";
      const e = col.e >= 0 ? numero(l[col.e]) : null, n = col.n >= 0 ? numero(l[col.n]) : null;
      const h = col.h >= 0 ? numero(l[col.h]) : null;
      const semSig = sig.lat === null && sig.lon === null && sig.h === null;
      if (semSig && !(comPontos && e !== null && n !== null)) continue;            // linha sem sigmas (ex.: título)
      let p = nome ? porNum.get(norm(nome)) || porDesc.get(norm(nome)) : null, como = p ? "nome" : null, dist = null;
      if (p && e !== null && n !== null) {
        dist = Math.hypot(p.x - e, p.y - n);
        if (dist > Math.max(tol, 1)) { p = null; como = null; }                    // o mesmo nome noutro sítio: não é este
      }
      if (!p && e !== null && n !== null) {
        let d = tol;
        for (const q of pontos) { const dd = Math.hypot(q.x - e, q.y - n); if (dd <= d) { d = dd; p = q; } }
        if (p) { como = "posicao"; dist = d; }
      }
      if (p && usados.has(norm(p.num))) { res.push({ nome, e, n, h, sig, ponto: null, como: "repetido" }); continue; }
      if (p) usados.add(norm(p.num));
      res.push({ nome, e, n, h, sig, ponto: p ? p.num : null, como: como || "sem", dist, semSig });
    }
    return res;
  }

  const API = { lerTabela, numero, adivinhar, casar };
  if (typeof module !== "undefined" && module.exports) { module.exports = API; return; }

  /* ---------------------------------------------------------------- diálogo (página) */
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function abrir(op) {
    const P = raiz.SIGEF_PAGINA; if (!P) return;
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".csv,.txt,.tsv,.prn,.dat";
    inp.onchange = async () => { const f = inp.files?.[0]; if (f) dialogo(P, f.name, await f.text(), op?.pontos); };
    inp.click();
  }
  function dialogo(P, nomeArq, texto, modoPontos) {
    const t = lerTabela(texto);
    if (!t.linhas.length) { P.aviso(IDIOMA.t("Não encontrei uma tabela nesse arquivo (esperava colunas separadas por ; , tab ou espaços)."), "erro"); return; }
    const col = adivinhar(t.cabecalho, t.linhas);
    const ncol = Math.max(...t.linhas.slice(0, 30).map((l) => l.length), t.cabecalho?.length || 0);
    const nomes = Array.from({ length: ncol }, (_, i) => (t.cabecalho?.[i] ? `${i + 1}: ${t.cabecalho[i]}` : IDIOMA.t("Coluna {n}", { n: i + 1 })));
    const sel = (k, rot) => `<label class="campo">${rot}<select data-col="${k}"><option value="-1">—</option>${nomes.map((n, i) => `<option value="${i}" ${col[k] === i ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>`;
    const d = document.createElement("dialog");
    d.style.width = "min(760px, 96vw)";
    d.innerHTML = `<h2>${modoPontos ? IDIOMA.t("Importar pontos e precisões") : IDIOMA.t("Importar sigmas")}</h2>
      <p class="suave" style="margin:0 0 6px">${esc(nomeArq)}: ${t.cabecalho ? IDIOMA.t("{n} linhas (com cabeçalho). Confira as colunas.", { n: t.linhas.length }) : IDIOMA.t("{n} linhas. Confira as colunas.", { n: t.linhas.length })}</p>
      <div class="linha-campos tres">${sel("nome", IDIOMA.t("Nome do ponto"))}${sel("e", IDIOMA.t("E (este)"))}${sel("n", IDIOMA.t("N (norte)"))}</div>
      ${modoPontos ? `<div class="linha-campos tres">${sel("h", IDIOMA.t("H (altitude)"))}
        <label class="campo" title="${IDIOMA.t("O nome do arquivo vira o número do ponto (se ainda não existir) ou a descrição, com o número seguinte livre")}">${IDIOMA.t("O nome vira")}<select id="ss-nome"><option value="num">${IDIOMA.t("o número do ponto")}</option><option value="desc">${IDIOMA.t("a descrição (número seguinte)")}</option></select></label>
        <label class="campo">${IDIOMA.t("Origem (código) dos pontos novos")}<input type="text" id="ss-org" placeholder="${IDIOMA.t("opcional")}"></label></div>` : ""}
      <div class="linha-campos tres">${sel("sn", IDIOMA.t("σ latitude / σ N"))}${sel("se", IDIOMA.t("σ longitude / σ E"))}${sel("sh", IDIOMA.t("σ altitude / σ h"))}</div>
      <div class="linha-campos tres">
        <label class="campo">${IDIOMA.t("Unidade dos sigmas")}<select id="ss-un">${["m", "cm", "mm"].map((u) => `<option ${col.unidade === u ? "selected" : ""}>${u}</option>`).join("")}</select></label>
        <label class="campo" title="${IDIOMA.t("Se o nome não bater (pontos renomeados), liga ao ponto mais próximo até esta distância")}">${IDIOMA.t("Tolerância da posição (m)")}<input type="text" id="ss-tol" value="${IDIOMA.atual === "en" ? "0.10" : "0,10"}"></label>
        <label class="check" style="align-self:end;margin-bottom:8px"><input type="checkbox" id="ss-subst" checked> ${IDIOMA.t("Substituir os sigmas que os vértices já têm")}</label>
      </div>
      <div id="ss-res" style="max-height:240px;overflow:auto;margin-top:6px"></div>
      <p class="tenue">${modoPontos ? IDIOMA.t("As linhas que não ligam a nenhum ponto do projeto (nem pelo nome, nem pela posição) viram pontos novos; as que ligam só recebem os sigmas (as coordenadas do projeto não mudam).") + " " : ""}${IDIOMA.t("σ latitude ≈ σ N e σ longitude ≈ σ E (em metros). Os sigmas ficam guardados no imóvel: os vértices que já existem nesses pontos recebem-nos agora e os que forem criados depois também.")}</p>
      <div class="botoes" style="justify-content:flex-end"><button id="ss-cancelar">${IDIOMA.t("Cancelar")}</button><button id="ss-ok" class="principal">${IDIOMA.t("Importar")}</button></div>`;
    document.body.appendChild(d);
    const q = (s) => d.querySelector(s);
    let res = [];
    const ler = () => {
      d.querySelectorAll("[data-col]").forEach((s) => { col[s.dataset.col] = +s.value; });
      col.unidade = q("#ss-un").value;
      const tol = Math.max(numero(q("#ss-tol").value) ?? 0.1, 0);
      res = casar(t.linhas, col, (P.todosPontos || P.pontos)(), tol, modoPontos);
      const conta = (c) => res.filter((r) => r.como === c).length;
      const sigTxt = (v) => (v === null ? "—" : v.toFixed(3).replace(".", ","));
      const vs = Object.values(P.estado().vertices);
      const nosVert = res.filter((r) => r.ponto !== null && vs.some((v) => String(v.ponto) === String(r.ponto))).length;
      const novos = modoPontos ? res.filter((r) => r.como === "sem" && r.e !== null && r.n !== null && r.h !== null).length : 0;
      const semH = modoPontos ? res.filter((r) => r.como === "sem" && r.h === null).length : 0;
      q("#ss-res").innerHTML = `<div class="alerta ${(modoPontos ? semH : conta("sem")) + conta("repetido") ? "" : "ok"}">${IDIOMA.t("{a} pelo nome, {b} pela posição", { a: conta("nome"), b: conta("posicao") })}${modoPontos ? `, <b>${IDIOMA.t("{n} ponto(s) novo(s)", { n: novos })}</b>${semH ? ", " + IDIOMA.t("{n} sem H (não entram)", { n: semH }) : ""}` : conta("sem") ? ", " + IDIOMA.t("{n} sem ponto", { n: conta("sem") }) : ""}${conta("repetido") ? ", " + IDIOMA.t("{n} repetido(s)", { n: conta("repetido") }) : ""} · ${IDIOMA.t("{n} já são vértices de parcelas.", { n: nosVert })}</div>
        <table class="vert" style="width:100%"><tr><th>${IDIOMA.t("Arquivo")}</th><th>${IDIOMA.t("σ lat · lon · h (m)")}</th><th>${IDIOMA.t("Ponto do projeto")}</th></tr>
        ${res.slice(0, 300).map((r) => `<tr><td>${esc(r.nome || "—")}</td><td>${sigTxt(r.sig.lat)} · ${sigTxt(r.sig.lon)} · ${sigTxt(r.sig.h)}</td>
          <td>${r.ponto !== null ? `${esc(r.ponto)} <span class="tenue">(${r.como === "nome" ? IDIOMA.t("nome") : IDIOMA.t("posição, {d} m", { d: (r.dist ?? 0).toFixed(3).replace(".", ",") })})</span>` : `<span class="tenue">${r.como === "repetido" ? IDIOMA.t("repetido (outra linha já ligou a este ponto)") : modoPontos && r.h !== null && r.e !== null ? `<b>${IDIOMA.t("novo")}</b>` : modoPontos ? IDIOMA.t("sem H: não entra") : IDIOMA.t("nenhum")}</span>`}</td></tr>`).join("")}</table>`;
      q("#ss-ok").disabled = !res.some((r) => r.ponto !== null) && !novos;
    };
    d.querySelectorAll("select, input").forEach((i) => { i.onchange = ler; });
    q("#ss-tol").oninput = ler;
    const fechar = () => { d.close(); d.remove(); };
    q("#ss-cancelar").onclick = fechar;
    d.addEventListener("cancel", (e) => { e.preventDefault(); fechar(); });
    q("#ss-ok").onclick = async () => {
      if (modoPontos) {
        q("#ss-ok").disabled = true;
        try { await criarPontos(P, res, q("#ss-nome").value, q("#ss-org").value.trim()); }
        catch (e) { P.aviso(IDIOMA.t("Não foi possível criar os pontos: {erro}", { erro: e.message }), "erro"); q("#ss-ok").disabled = false; return; }
      }
      aplicar(P, res, q("#ss-subst").checked, nomeArq); fechar();
    };
    ler();
    d.showModal();
  }
  // as linhas sem ponto (e com E, N e H) viram pontos novos; cada uma fica com o número criado (r.ponto)
  async function criarPontos(P, res, nomeVira, origem) {
    const novas = res.filter((r) => r.ponto === null && r.como === "sem" && r.e !== null && r.n !== null && r.h !== null);
    if (!novas.length) return;
    const existentes = (P.todosPontos || P.pontos)();
    const usados = new Set(existentes.map((p) => norm(p.num)));
    let prox = Math.max(0, ...existentes.map((p) => (/^\d+$/.test(String(p.num)) ? +p.num : 0))) + 1;
    const livre = () => { while (usados.has(String(prox))) prox++; usados.add(String(prox)); return String(prox++); };
    const lista = novas.map((r) => {
      let num = nomeVira === "num" && r.nome && !usados.has(norm(r.nome)) ? r.nome : null;
      if (num) usados.add(norm(num)); else num = livre();
      r.ponto = num; r.como = "novo";
      return { num, x: r.e, y: r.n, z: r.h, desc: nomeVira === "desc" || num !== r.nome ? r.nome : "", origem };
    });
    const rr = await P.pedir(`/api/projetos/${encodeURIComponent(P.pid)}/pontos/adicionar`, { pontos: lista });
    await P.recarregarPontos();
    P.aviso(IDIOMA.t("{n} ponto(s) novo(s) no projeto", { n: rr.acrescentados })
      + (rr.repetidos?.length ? " " + IDIOMA.t("(já existiam: {lista})", { lista: rr.repetidos.join(", ") }) : "") + ".", "ok");
  }
  function aplicar(P, res, substituir, nomeArq) {
    const ok = res.filter((r) => r.ponto !== null && !r.semSig);
    if (!ok.length) return;
    P.instantaneo();
    const sig = P.estado();
    sig.sigmas_pontos = { ...(sig.sigmas_pontos || {}) };
    let nv = 0;
    for (const r of ok) {
      const s = Object.fromEntries(Object.entries(r.sig).filter(([, v]) => v !== null));
      sig.sigmas_pontos[String(r.ponto)] = { ...(sig.sigmas_pontos[String(r.ponto)] || {}), ...s, arquivo: nomeArq };
      for (const v of Object.values(sig.vertices)) {
        if (String(v.ponto) !== String(r.ponto) || v.ponto == null) continue;
        const atual = v.sig || {};
        v.sig = substituir ? { ...atual, ...s } : { ...s, ...Object.fromEntries(Object.entries(atual).filter(([, x]) => x !== null && x !== undefined && x !== "")) };
        nv++;
      }
    }
    P.mudou();
    P.aviso(IDIOMA.t("Sigmas de {n} ponto(s) importados", { n: ok.length }) + (nv ? IDIOMA.t("; {n} vértice(s) atualizados", { n: nv }) : "")
      + ". " + IDIOMA.t("Os vértices criados depois nesses pontos já os recebem."), "ok");
  }

  raiz.SIGEF_SIGMAS = { ...API, abrir, abrirTexto: (nome, texto, op) => raiz.SIGEF_PAGINA && dialogo(raiz.SIGEF_PAGINA, nome, texto, op?.pontos) };
})(typeof window !== "undefined" ? window : globalThis);
