/* pontos_gestor.js — Gestor dos pontos de um projeto, comum à página do Projeto e ao Gabinete (como o grupos_gestor.js)
 *
 *   window.GestorPontos(caixa, opcoes) monta na "caixa":
 *     - importar CSV com pré-visualização (formato PENZD/PNEZD, origem, números repetidos; extensão, avisos e amostra
 *       antes de importar; ficheiros ANSI lidos à mesma);
 *     - digitar pontos (Enter acrescenta e prepara o seguinte);
 *     - a lista com procura (número, descrição ou origem), editar descrição e origem, apagar e exportar CSV.
 *   Os pontos são os da base do projeto (pontos.json, /api/projetos/<id>/pontos): os mesmos do visualizador e dos grupos.
 *   Opções:
 *     projeto            id do projeto
 *     aviso(texto, erro) mensagem para o utilizador
 *     aoMudar()          (async) depois de importar, digitar, editar ou apagar: a página volta a ler o que precisa
 *     irPara(ponto)      opcional: botão ◎ em cada ponto (ex.: enquadrar no mapa); ponto = {num, x, y, z, desc, origem}
 *     topo               opcional: [{ id, rotulo, titulo, fazer() }] botões a mais ao lado de Importar / Digitar
 *     maxLista           pontos mostrados de cada vez (por defeito 300; o resto pela procura)
 *   Devolve { carregar, pontos() }.
 */
(() => {
  "use strict";
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const milhar = (n) => Number(n).toLocaleString(IDIOMA.locale);
  const f3 = (v) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  async function pedir(url, corpo) {
    const r = await fetch(url, corpo === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || IDIOMA.t("Erro {status}", { status: r.status }));
    return d;
  }
  // CSV do Windows vêm muitas vezes em ANSI (Windows-1252): tenta UTF-8 e recua se não for válido
  const lerTexto = (f) => f.arrayBuffer().then((buf) => { try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); }
                                                          catch (e) { return new TextDecoder("windows-1252").decode(buf); } });

  const css = document.createElement("style");
  css.textContent = `
  .gp { font-size: 13px; }
  .gp .gp-bts { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 10px; }
  .gp .gp-bloco { border: 1px dashed var(--destaque, #f2c200); border-radius: 6px; padding: 10px; margin: 0 0 10px; display: grid; gap: 8px; font-size: 12.5px; }
  .gp .gp-bloco b { font-size: 13px; }
  .gp .gp-par { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; }
  .gp .gp-bloco label { display: grid; gap: 3px; margin: 0; color: var(--suave, #9aa3ab); }
  .gp .gp-bloco input:not([type=checkbox]):not([type=radio]), .gp .gp-bloco select { width: 100%; min-width: 0; box-sizing: border-box; }
  .gp .gp-avisos { color: #ffcc66; margin: 2px 0; }
  .gp .gp-amostra { max-height: 180px; overflow: auto; border: 1px solid var(--linha, #343d46); border-radius: 4px; }
  .gp .gp-amostra table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
  .gp .gp-amostra th, .gp .gp-amostra td { padding: 2px 6px; text-align: left; border-bottom: 1px solid var(--linha, #343d46); white-space: nowrap; }
  .gp .gp-amostra .n { text-align: right; }
  .gp .gp-busca { width: 100%; box-sizing: border-box; margin: 0 0 6px; }
  .gp .gp-lista { font-size: 12px; font-variant-numeric: tabular-nums; }
  .gp .gp-pt { display: grid; grid-template-columns: 64px minmax(0, 1fr) 70px auto; gap: 6px; align-items: center; padding: 3px 0; border-bottom: 1px solid var(--linha, #343d46); }
  .gp .gp-pt span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .gp .gp-pt small { color: var(--suave, #9aa3ab); }
  .gp .gp-pt .bt { display: flex; gap: 2px; } .gp .gp-pt button { padding: 0 6px; font-size: 12px; }
  .gp .gp-nota { color: var(--suave, #9aa3ab); font-size: 12px; margin: 6px 0; }`;
  document.head.appendChild(css);

  window.GestorPontos = function (caixa, o) {
    if (!caixa || !o || !o.projeto) return null;
    const api = (c) => `/api/projetos/${encodeURIComponent(o.projeto)}/${c}`;
    const aviso = (t, erro) => (o.aviso ? o.aviso(t, erro) : null);
    const MAX = o.maxLista || 300;
    let pts = [], origens = [], busca = "", modo = null, imp = null;   // modo: null | "importar" | "digitar"; imp: { nome, texto, previa }
    caixa.classList.add("gp");

    async function carregar() {
      try { pts = ((await pedir(api("pontos"))).pontos || []).map((p) => ({ ...p, num: String(p.num), desc: p.desc || "", origem: p.origem || "" })); }
      catch (e) { pts = []; }
      desenhar();
    }
    async function mudou() { await carregar(); if (o.aoMudar) await o.aoMudar(); }
    const proximo = () => { const n = pts.map((p) => parseInt(p.num, 10)).filter((v) => isFinite(v)); return n.length ? Math.max(...n) + 1 : 1; };
    const opcoesOrigem = (atual) => [...new Set([...origens, atual].filter(Boolean))].map((x) => `<option ${x === atual ? "selected" : ""}>${esc(x)}</option>`).join("");

    function blocoImportar() {
      if (modo !== "importar") return "";
      const pv = imp && imp.previa;
      const ext = pv && pv.extensao;
      return `<div class="gp-bloco"><b>${IDIOMA.t("Importar pontos de um CSV")}</b>
        <label>${IDIOMA.t("Ficheiro (CSV, TXT, PNEZD…)")}<input type="file" data-gp="fich" accept=".csv,.txt,.xyz,.pnezd,.penzd"></label>
        <div class="gp-par">
          <label>${IDIOMA.t("Ordem das colunas")}<select data-gp="fmt"><option value="PENZD">${IDIOMA.t("P, E, N, Z, D (este, norte)")}</option><option value="PNEZD">${IDIOMA.t("P, N, E, Z, D (norte, este)")}</option></select></label>
          <label>${IDIOMA.t("Origem destes pontos")}<select data-gp="org"><option value="">${IDIOMA.t("Sem origem")}</option>${opcoesOrigem(imp && imp.origem)}</select></label>
          <label>${IDIOMA.t("Números que já existem")}<select data-gp="rep"><option value="ignorar">${IDIOMA.t("Ignorar o ponto do CSV")}</option><option value="substituir">${IDIOMA.t("Substituir o que existe")}</option><option value="renumerar">${IDIOMA.t("Importar com número novo")}</option></select></label>
        </div>
        ${pv ? `<div>
          <p style="margin:2px 0">${ext ? IDIOMA.t("{lidos} pontos lidos de {nome}. E {e0} a {e1} · N {n0} a {n1} · Z {z0} a {z1}.", { lidos: milhar(pv.lidos), nome: esc(imp.nome), e0: f3(ext.e[0]), e1: f3(ext.e[1]), n0: f3(ext.n[0]), n1: f3(ext.n[1]), z0: f3(ext.z[0]), z1: f3(ext.z[1]) }) : IDIOMA.t("{lidos} pontos lidos de {nome}.", { lidos: milhar(pv.lidos), nome: esc(imp.nome) })}</p>
          ${pv.repetidos_no_projeto ? `<p class="gp-avisos">${pv.repetidos_no_projeto === 1 ? IDIOMA.t("1 número já existe no projeto: veja a opção acima.") : IDIOMA.t("{n} números já existem no projeto: veja a opção acima.", { n: milhar(pv.repetidos_no_projeto) })}</p>` : ""}
          ${pv.repetidos_no_ficheiro ? `<p class="gp-avisos">${IDIOMA.t("O ficheiro tem {repetidos_no_ficheiro} números repetidos; os repetidos recebem número novo.", { repetidos_no_ficheiro: milhar(pv.repetidos_no_ficheiro) })}</p>` : ""}
          ${(pv.avisos || []).map((a) => `<p class="gp-avisos">${esc(a)}</p>`).join("")}
          ${pv.amostra && pv.amostra.length ? `<div class="gp-amostra"><table><thead><tr><th>P</th><th class="n">E</th><th class="n">N</th><th class="n">Z</th><th>${IDIOMA.t("Descrição")}</th></tr></thead><tbody>
            ${pv.amostra.map((p) => `<tr><td>${esc(p.num)}</td><td class="n">${Number(p.x).toFixed(3)}</td><td class="n">${Number(p.y).toFixed(3)}</td><td class="n">${Number(p.z).toFixed(3)}</td><td>${esc(p.desc)}</td></tr>`).join("")}</tbody></table></div>` : ""}
          <p class="gp-nota" style="margin:4px 0 0">${IDIOMA.t("Confira se o E e o N estão nas colunas certas (o E de PT-TM06 vai de cerca de -120 000 a 170 000; o N de -300 000 a 280 000).")}</p></div>`
          : imp && imp.erro ? `<p class="gp-avisos">${esc(imp.erro)}</p>` : `<p class="gp-nota" style="margin:0">${IDIOMA.t("Escolha o ficheiro: antes de importar mostra quantos pontos tem, a extensão e uma amostra.")}</p>`}
        <div class="gp-bts" style="margin:0"><button class="principal" data-gp="imp-ok" ${pv ? "" : "disabled"}>${pv ? IDIOMA.t("Importar {n} pontos", { n: milhar(pv.lidos) }) : IDIOMA.t("Importar")}</button><button data-gp="fechar">${IDIOMA.t("Cancelar")}</button></div></div>`;
    }
    function blocoDigitar() {
      if (modo !== "digitar") return "";
      return `<div class="gp-bloco"><b>${IDIOMA.t("Digitar um ponto")}</b>
        <div class="gp-par"><label>${IDIOMA.t("Número")}<input data-gp="d-num" value="${esc(proximo())}"></label><label>${IDIOMA.t("Descrição")}<input data-gp="d-desc" placeholder="${IDIOMA.t("código e texto")}"></label>
          <label>${IDIOMA.t("Origem")}<input data-gp="d-org" list="gp-origens" placeholder="${IDIOMA.t("ex.: GNSS")}"></label></div>
        <div class="gp-par"><label>E<input data-gp="d-e" inputmode="decimal"></label><label>N<input data-gp="d-n" inputmode="decimal"></label><label>Z<input data-gp="d-z" inputmode="decimal"></label></div>
        <div class="gp-bts" style="margin:0"><button class="principal" data-gp="d-ok">${IDIOMA.t("Acrescentar")}</button><button data-gp="fechar">${IDIOMA.t("Fechar")}</button></div>
        <p class="gp-nota" style="margin:0">${IDIOMA.t("Enter acrescenta e prepara o seguinte (o número avança sozinho).")}</p></div>`;
    }
    function desenhar() {
      const q = busca.trim().toLowerCase();
      const filtrados = q ? pts.filter((p) => p.num.toLowerCase().includes(q) || p.desc.toLowerCase().includes(q) || p.origem.toLowerCase().includes(q)) : pts;
      const lista = filtrados.slice(0, MAX);
      caixa.innerHTML = `
        <div class="gp-bts">
          <button class="so-coluna ${modo === "importar" ? "" : "principal"}" data-gp="importar">${IDIOMA.t("Importar CSV…")}</button>
          <button class="so-coluna" data-gp="digitar">${IDIOMA.t("Digitar pontos…")}</button>
          <button class="so-coluna" data-gp="csv" ${pts.length ? "" : "disabled"} title="${IDIOMA.t("Todos os pontos, ou só os da procura")}">${IDIOMA.t("Exportar CSV")}</button>
          ${(o.topo || []).map((t) => `<button data-gp-topo="${esc(t.id)}" title="${esc(t.titulo || "")}">${esc(t.rotulo)}</button>`).join("")}
        </div>
        ${blocoImportar()}${blocoDigitar()}
        <datalist id="gp-origens">${origens.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
        <input type="search" class="gp-busca" data-gp="busca" value="${esc(busca)}" placeholder="${IDIOMA.t("Procurar (número, descrição ou origem)")}" aria-label="${IDIOMA.t("Procurar pontos")}">
        <div class="gp-lista">${lista.map((p) => `<div class="gp-pt"><span><b>${esc(p.num)}</b></span>
            <span title="${esc(p.desc)}">${esc(p.desc) || "<small>" + IDIOMA.t("sem descrição") + "</small>"}${p.origem ? ` <small>· ${esc(p.origem)}</small>` : ""}</span>
            <span style="text-align:right">${Number(p.z).toFixed(3)}</span>
            <span class="bt">${o.irPara ? `<button data-ir="${esc(p.num)}" title="${IDIOMA.t("Ir para o ponto")}" aria-label="${IDIOMA.t("Ir para o ponto {num}", { num: esc(p.num) })}">◎</button>` : ""}<button data-ed="${esc(p.num)}" title="${IDIOMA.t("Editar descrição e origem")}" aria-label="${IDIOMA.t("Editar o ponto {num}", { num: esc(p.num) })}">✎</button><button class="x" data-del="${esc(p.num)}" title="${IDIOMA.t("Apagar o ponto")}" aria-label="${IDIOMA.t("Apagar o ponto {num}", { num: esc(p.num) })}">✕</button></span></div>`).join("")}
          ${filtrados.length > lista.length ? `<p class="gp-nota">${IDIOMA.t("… e mais {n} (use a procura).", { n: milhar(filtrados.length - lista.length) })}</p>` : ""}
          ${!pts.length ? `<p class="gp-nota">${IDIOMA.t("Ainda sem pontos: importe um CSV de campo, digite-os ou pique-os no visualizador.")}</p>` : ""}
          ${pts.length && q && !filtrados.length ? `<p class="gp-nota">${IDIOMA.t("Nenhum ponto com “{busca}”.", { busca: esc(busca) })}</p>` : ""}</div>`;
      ligar(filtrados);
    }
    const $c = (s) => caixa.querySelector(`[data-gp="${s}"]`);
    async function previa() {
      if (!imp || !imp.texto) return;
      imp.formato = $c("fmt").value; imp.origem = $c("org").value; imp.rep = $c("rep").value;
      try { imp.previa = await pedir(api("importar-csv"), { texto: imp.texto, nome: imp.nome, formato: imp.formato, origem: imp.origem, repetidos: imp.rep, simular: true }); imp.erro = null; }
      catch (e) { imp.previa = null; imp.erro = e.message; }
      desenhar();
    }
    function ligar(filtrados) {
      $c("importar").onclick = () => { modo = modo === "importar" ? null : "importar"; if (modo) imp = { origem: origens.find((x) => /gnss/i.test(x)) || "" }; desenhar(); };
      $c("digitar").onclick = () => { modo = modo === "digitar" ? null : "digitar"; desenhar(); $c("d-e")?.focus(); };
      $c("csv").onclick = () => exportar(filtrados);
      caixa.querySelectorAll("[data-gp-topo]").forEach((b) => b.onclick = () => (o.topo || []).find((t) => t.id === b.dataset.gpTopo)?.fazer());
      caixa.querySelectorAll('[data-gp="fechar"]').forEach((b) => b.onclick = () => { modo = null; imp = null; desenhar(); });
      const b = $c("busca");
      b.oninput = () => { busca = b.value; const pos = b.selectionStart; desenhar(); const nb = $c("busca"); nb.focus(); nb.setSelectionRange(pos, pos); };
      caixa.querySelectorAll("[data-ir]").forEach((x) => x.onclick = () => { const p = pts.find((q) => q.num === x.dataset.ir); if (p) o.irPara(p); });
      caixa.querySelectorAll("[data-ed]").forEach((x) => x.onclick = async () => {
        const p = pts.find((q) => q.num === x.dataset.ed); if (!p) return;
        const r = await window.PEDIR(IDIOMA.t("Ponto {num}", { num: p.num }), [{ id: "desc", rot: IDIOMA.t("Descrição"), valor: p.desc }, { id: "origem", rot: IDIOMA.t("Origem"), valor: p.origem, sugestoes: origens }]); if (!r) return;
        const d = r.desc, g = r.origem;
        try { await pedir(api("pontos/editar"), { num: p.num, desc: d, origem: g }); aviso(IDIOMA.t("Ponto {num} alterado.", { num: p.num })); await mudou(); }
        catch (e) { aviso(e.message, true); }
      });
      caixa.querySelectorAll("[data-del]").forEach((x) => x.onclick = async () => {
        if (!window.HISTORICO && !confirm(IDIOMA.t("Apagar o ponto {del} do projeto?", { del: x.dataset.del }) + "\n\n" + IDIOMA.t("Não se pode desfazer nesta página."))) return;   // no Gabinete, o Ctrl+Z repõe-no
        try { const r = await pedir(api("pontos/apagar"), { nums: [x.dataset.del] }); window.HISTORICO?.pontosApagados?.(r.removidos); aviso(IDIOMA.t("Ponto {del} apagado.", { del: x.dataset.del })); await mudou(); }
        catch (e) { aviso(e.message, true); }
      });
      if (modo === "importar") {
        if (imp && imp.formato) { $c("fmt").value = imp.formato; $c("rep").value = imp.rep || "ignorar"; }
        $c("fich").onchange = async (e) => { const f = e.target.files[0]; if (!f) return; imp = { ...imp, nome: f.name, texto: await lerTexto(f) }; previa(); };
        $c("fmt").onchange = previa; $c("rep").onchange = previa; $c("org").onchange = () => { if (imp) imp.origem = $c("org").value; };
        $c("imp-ok").onclick = async () => {
          if (!imp || !imp.texto) return;
          $c("imp-ok").disabled = true;
          try {
            const r = await pedir(api("importar-csv"), { texto: imp.texto, nome: imp.nome, formato: $c("fmt").value, origem: $c("org").value, repetidos: $c("rep").value });
            const partes = [IDIOMA.t("{n} pontos importados de {nome}", { n: milhar(r.acrescentados ?? 0), nome: imp.nome })];
            if (r.substituidos) partes.push(IDIOMA.t("{substituidos} substituídos", { substituidos: milhar(r.substituidos) }));
            if (r.renumerados) partes.push(IDIOMA.t("{renumerados} com número novo (a descrição diz o antigo)", { renumerados: milhar(r.renumerados) }));
            if (r.ignorados) partes.push(IDIOMA.t("{ignorados} ignorados por o número já existir", { ignorados: milhar(r.ignorados) }));
            aviso(partes.join(", ") + ".");
            modo = null; imp = null; await mudou();
          } catch (e) { aviso(IDIOMA.t("Não foi possível importar: ") + e.message, true); const k = $c("imp-ok"); if (k) k.disabled = false; }
        };
      }
      if (modo === "digitar") {
        const ok = async () => {
          const p = { num: $c("d-num").value.trim(), x: $c("d-e").value, y: $c("d-n").value, z: $c("d-z").value, desc: $c("d-desc").value, origem: $c("d-org").value };
          if (![p.x, p.y, p.z].every((v) => isFinite(parseFloat(String(v).replace(",", "."))))) { aviso(IDIOMA.t("Preencha E, N e Z."), true); return; }
          try {
            const r = await pedir(api("pontos/adicionar"), { pontos: [p] });
            if (!r.acrescentados) { aviso(IDIOMA.t("O ponto {num} já existe.", { num: p.num }), true); return; }
            const desc = p.desc, org = p.origem;
            aviso(IDIOMA.t("Ponto {num} acrescentado.", { num: p.num })); await mudou();
            if (modo === "digitar") { $c("d-desc").value = desc; $c("d-org").value = org; $c("d-e").focus(); }   // pronto para o seguinte
          } catch (e) { aviso(e.message, true); }
        };
        $c("d-ok").onclick = ok;
        caixa.querySelectorAll(".gp-bloco input").forEach((i) => i.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ok(); } }));
      }
    }
    function exportar(lista) {
      if (!lista.length) return;
      const linhas = lista.map((p) => [p.num, Number(p.x).toFixed(3), Number(p.y).toFixed(3), Number(p.z).toFixed(3), `"${String(p.desc).replace(/"/g, '""')}"`].join(","));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([linhas.join("\r\n") + "\r\n"], { type: "text/csv" }));
      a.download = `pontos_${o.projeto}${busca.trim() ? "_procura" : ""}.csv`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      aviso(IDIOMA.t("{lista} pontos exportados (P, E, N, Z, descrição).", { lista: milhar(lista.length) }));
    }

    pedir("/api/topo/biblioteca").then((lib) => { origens = lib.origens || []; if (modo) desenhar(); }).catch(() => {});
    carregar();
    return { carregar, pontos: () => pts };
  };
})();
