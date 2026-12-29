// transladar.js — Janela "Transladar" (deslocar pontos e desenho em ΔE, ΔN, ΔH), comum ao Gabinete e ao SIGEF.
// O trabalho faz-se no servidor (transladar.py, com cópia de segurança antes); depois a página recarrega.
// Gabinete: botão no painel dos Pontos (pt-PT). SIGEF: TRANSLADAR.abrir({ br: true, ... }) (textos em pt-BR).
(function () {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pedir = async (url, corpo) => {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.erro) throw new Error(d.erro || IDIOMA.t("Erro {status}", { status: r.status }));
    return d;
  };
  const num = (v) => { const x = parseFloat(String(v ?? "").replace(",", ".")); return Number.isFinite(x) ? x : 0; };
  const f3 = (v) => (v >= 0 ? "+" : "") + IDIOMA.num(v, 3);

  // textos: pt-PT (Gabinete) ou pt-BR (SIGEF)
  const T = {
    pt: { titulo: IDIOMA.t("Transladar pontos e desenho"), valores: IDIOMA.t("Escrever o deslocamento"), base: IDIOMA.t("Pela base (coordenadas corrigidas de um ponto)"),
      ponto: IDIOMA.t("Ponto da base (número)"), novas: IDIOMA.t("Coordenadas corrigidas"), pontos: IDIOMA.t("Pontos"), todos: IDIOMA.t("Todos os pontos"), grupo: IDIOMA.t("Só os do grupo"),
      nenhum: IDIOMA.t("Nenhum ponto"), desenho: IDIOMA.t("Desenho CAD (linhas, textos, blocos, cotas, parcelas)"), sigef: IDIOMA.t("SIGEF (vértices e servidões)"),
      nota: IDIOMA.t("Antes de mudar faz-se uma cópia de segurança do projeto. O Z do desenho só muda onde já há cota. As parcelas certificadas do INCRA não se mexem. Desfaz-se com o deslocamento contrário."),
      ok: IDIOMA.t("Transladar"), cancelar: IDIOMA.t("Cancelar"), zero: IDIOMA.t("O deslocamento é zero."), feito: IDIOMA.t("Transladado"), desfazer: IDIOMA.t("Desfazer (deslocamento contrário)"),
      aGravar: IDIOMA.t("A guardar e a transladar…"), confirmar: (d) => IDIOMA.t("Deslocar em ΔE {de} m, ΔN {dn} m, ΔH {dh} m?", { de: d.de, dn: d.dn, dh: d.dh }) },
    br: { titulo: IDIOMA.t("Transladar pontos e desenho"), valores: IDIOMA.t("Digitar o deslocamento"), base: IDIOMA.t("Pela base (coordenadas corrigidas de um ponto)"),
      ponto: IDIOMA.t("Ponto da base (número)"), novas: IDIOMA.t("Coordenadas corrigidas"), pontos: IDIOMA.t("Pontos"), todos: IDIOMA.t("Todos os pontos"), grupo: IDIOMA.t("Só os do grupo"),
      nenhum: IDIOMA.t("Nenhum ponto"), desenho: IDIOMA.t("Desenho CAD do Gabinete (linhas, textos, blocos, cotas, parcelas)"), sigef: IDIOMA.t("SIGEF (vértices e servidões)"),
      nota: IDIOMA.t("Antes de mudar é feita uma cópia de segurança do projeto. O Z do desenho só muda onde já tem cota. As parcelas certificadas do INCRA não se mexem. Para desfazer, use o deslocamento contrário."),
      ok: IDIOMA.t("Transladar"), cancelar: IDIOMA.t("Cancelar"), zero: IDIOMA.t("O deslocamento é zero."), feito: IDIOMA.t("Transladado"), desfazer: IDIOMA.t("Desfazer (deslocamento contrário)"),
      aGravar: IDIOMA.t("Salvando e transladando…"), confirmar: (d) => IDIOMA.t("Deslocar em ΔE {de} m, ΔN {dn} m, ΔH {dh} m?", { de: d.de, dn: d.dn, dh: d.dh }) },
  };

  /** opcoes: { projeto, br, antes: async () => bool (gravar o que houver; false = não seguir), depois: () => (recarregar) } */
  async function abrir(op) {
    const t = op.br ? T.br : T.pt;
    let info = { grupos: [], pontos: 0, desenho: 0, sigef: false };
    try { info = await pedir("/api/projeto/transladar/info", { projeto: op.projeto }); } catch (e) { /* segue sem grupos */ }
    const d = document.createElement("dialog");
    d.className = "dlg-transladar";
    d.style.width = "min(560px, 94vw)";
    d.innerHTML = `<style>.dlg-transladar input[type=text]{width:100%;box-sizing:border-box;min-width:0}.dlg-transladar label{min-width:0}</style>
      <h2 style="margin-top:0">${t.titulo}</h2>
      <label style="display:flex;gap:6px;align-items:center"><input type="radio" name="tr-modo" value="valores" checked style="width:auto;margin:0"> ${t.valores}</label>
      <div id="tr-valores" style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin:4px 0 8px 22px">
        <label>ΔE / ΔX (m)<input type="text" id="tr-de" value="0"></label>
        <label>ΔN / ΔY (m)<input type="text" id="tr-dn" value="0"></label>
        <label>ΔH / ΔZ (m)<input type="text" id="tr-dh" value="0"></label>
      </div>
      <label style="display:flex;gap:6px;align-items:center"><input type="radio" name="tr-modo" value="base" style="width:auto;margin:0"> ${t.base}</label>
      <div id="tr-base" style="margin:4px 0 8px 22px" hidden>
        <label>${t.ponto}<input type="text" id="tr-num" placeholder="${IDIOMA.t("ex.: 1 ou BASE")}"></label>
        <div class="nota" id="tr-atual"></div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px">
          <label>E (m)<input type="text" id="tr-e" placeholder="${esc(t.novas)}"></label>
          <label>N (m)<input type="text" id="tr-n"></label>
          <label>H (m)<input type="text" id="tr-h" placeholder="${IDIOMA.t("(vazio: não muda)")}"></label>
        </div>
      </div>
      <fieldset style="border:1px solid var(--borda,#555);padding:6px 8px;margin:6px 0">
        <legend>${t.pontos} (${info.pontos})</legend>
        <label style="display:flex;gap:6px;align-items:center"><input type="radio" name="tr-pts" value="todos" checked style="width:auto;margin:0"> ${t.todos}</label>
        ${info.grupos.length ? `<label style="display:flex;gap:6px;align-items:center"><input type="radio" name="tr-pts" value="grupo" style="width:auto;margin:0"> ${t.grupo}
          <select id="tr-grupo" style="width:auto">${info.grupos.map((g) => `<option value="${esc(g.id)}">${esc(g.nome)} (${g.n})</option>`).join("")}</select></label>` : ""}
        <label style="display:flex;gap:6px;align-items:center"><input type="radio" name="tr-pts" value="nenhum" style="width:auto;margin:0"> ${t.nenhum}</label>
      </fieldset>
      <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="tr-des" ${info.desenho ? "checked" : "disabled"} style="width:auto;margin:0"> ${t.desenho}${info.desenho ? ` (${info.desenho})` : ""}</label>
      <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="tr-sig" ${info.sigef ? "checked" : "disabled"} style="width:auto;margin:0"> ${t.sigef}</label>
      <p class="nota">${t.nota}</p>
      <div class="grupo-botoes"><button class="principal" id="tr-ok">${t.ok}</button><button id="tr-x">${t.cancelar}</button></div>`;
    document.body.appendChild(d);
    const q = (s) => d.querySelector(s);
    const modo = () => d.querySelector("[name=tr-modo]:checked").value;
    d.querySelectorAll("[name=tr-modo]").forEach((r) => r.onchange = () => { q("#tr-valores").hidden = modo() !== "valores"; q("#tr-base").hidden = modo() !== "base"; });
    const fechar = () => { d.close(); d.remove(); };
    q("#tr-num").onchange = async () => {      // as coordenadas atuais do ponto da base, para comparar
      const n = q("#tr-num").value.trim(); q("#tr-atual").textContent = "";
      if (!n) return;
      try {
        const r = await pedir("/api/projeto/transladar/info", { projeto: op.projeto, ponto: n });
        const p = r.ponto;
        q("#tr-atual").textContent = p ? (op.br ? IDIOMA.t("Atual: E {e} · N {n} · H {h}", { e: p.x.toFixed(3), n: p.y.toFixed(3), h: p.z == null ? "—" : p.z.toFixed(3) }) : IDIOMA.t("Atuais: E {e} · N {n} · H {h}", { e: p.x.toFixed(3), n: p.y.toFixed(3), h: p.z == null ? "—" : p.z.toFixed(3) })) : IDIOMA.t("Esse ponto não existe no projeto.");
      } catch (e) { /* nada */ }
    };
    q("#tr-x").onclick = fechar;
    d.addEventListener("cancel", (e) => { e.preventDefault(); fechar(); });
    q("#tr-ok").onclick = async () => {
      const corpo = { projeto: op.projeto, pontos: d.querySelector("[name=tr-pts]:checked").value, grupo: q("#tr-grupo")?.value,
        desenho: q("#tr-des").checked, sigef: q("#tr-sig").checked };
      if (modo() === "valores") {
        Object.assign(corpo, { de: num(q("#tr-de").value), dn: num(q("#tr-dn").value), dh: num(q("#tr-dh").value) });
        if (!corpo.de && !corpo.dn && !corpo.dh) { alert(t.zero); return; }
        if (!confirm(t.confirmar({ de: f3(corpo.de), dn: f3(corpo.dn), dh: f3(corpo.dh) }))) return;
      } else {
        corpo.base = { num: q("#tr-num").value.trim(), e: q("#tr-e").value, n: q("#tr-n").value, h: q("#tr-h").value };
      }
      q("#tr-ok").disabled = true; q("#tr-ok").textContent = t.aGravar;
      try {
        if (op.antes && (await op.antes()) === false) { q("#tr-ok").disabled = false; q("#tr-ok").textContent = t.ok; return; }
        const r = await pedir("/api/projeto/transladar", corpo);
        const c = r.contagem;
        try {
          sessionStorage.setItem("vertice_transladado", JSON.stringify({ projeto: op.projeto, br: !!op.br, de: r.de, dn: r.dn, dh: r.dh,
            corpo: { ...corpo, base: undefined }, texto: c.servidoes ? IDIOMA.t("{feito}: ΔE {de} · ΔN {dn} · ΔH {dh} m — {pontos} pontos, {desenho} elementos do desenho, {vertices} vértices, {servidoes} servidões.", { feito: t.feito, de: f3(r.de), dn: f3(r.dn), dh: f3(r.dh), pontos: c.pontos, desenho: c.desenho, vertices: c.vertices, servidoes: c.servidoes })
              : IDIOMA.t("{feito}: ΔE {de} · ΔN {dn} · ΔH {dh} m — {pontos} pontos, {desenho} elementos do desenho, {vertices} vértices.", { feito: t.feito, de: f3(r.de), dn: f3(r.dn), dh: f3(r.dh), pontos: c.pontos, desenho: c.desenho, vertices: c.vertices }), avisos: r.avisos }));
        } catch (e) { /* sem sessionStorage */ }
        fechar();
        (op.depois || (() => location.reload()))();
      } catch (e) { q("#tr-ok").disabled = false; q("#tr-ok").textContent = t.ok; alert(e.message); }
    };
    d.showModal();
  }

  // depois de recarregar: o aviso do que se fez, com "Desfazer" (o deslocamento contrário)
  function avisoDepois(projeto, mostrar) {
    let s = null;
    try { s = JSON.parse(sessionStorage.getItem("vertice_transladado") || "null"); sessionStorage.removeItem("vertice_transladado"); } catch (e) { return; }
    if (!s || s.projeto !== projeto) return;
    const t = s.br ? T.br : T.pt;
    const caixa = document.createElement("div");
    caixa.style.cssText = "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:9999;background:var(--fundo-painel,#222);color:var(--texto,#eee);border:1px solid var(--destaque,#e6b800);border-radius:6px;padding:8px 12px;max-width:640px;font-size:13px;box-shadow:0 4px 14px rgba(0,0,0,.4)";
    caixa.innerHTML = `<div>${esc(s.texto)}</div>${(s.avisos || []).map((a) => `<div style="opacity:.8;margin-top:3px">${esc(a)}</div>`).join("")}
      <div style="margin-top:6px;display:flex;gap:6px;justify-content:flex-end"><button class="mini" id="tr-desfazer">${t.desfazer}</button><button class="mini" id="tr-fechar">${"OK"}</button></div>`;
    document.body.appendChild(caixa);
    caixa.querySelector("#tr-fechar").onclick = () => caixa.remove();
    caixa.querySelector("#tr-desfazer").onclick = async () => {
      caixa.querySelector("#tr-desfazer").disabled = true;
      try {
        await pedir("/api/projeto/transladar", { ...s.corpo, projeto, de: -s.de, dn: -s.dn, dh: -s.dh });
        location.reload();
      } catch (e) { alert(e.message); caixa.querySelector("#tr-desfazer").disabled = false; }
    };
    mostrar?.(s);
  }

  window.TRANSLADAR = { abrir, avisoDepois };

  // Gabinete: botão "Transladar…" no painel dos Pontos
  if (typeof CTX !== "undefined" && CTX?.projeto && document.getElementById("pontos-painel")) {
    const botao = () => {
      const p = document.getElementById("pontos-painel");
      if (!p || p.querySelector("#btn-transladar") || !p.querySelector("button")) return;
      const b = document.createElement("button");
      b.id = "btn-transladar"; b.className = "mini"; b.textContent = IDIOMA.t("Transladar…");
      b.title = IDIOMA.t("Deslocar os pontos e o desenho em ΔX, ΔY, ΔZ (ou pela base corrigida)");
      const div = document.createElement("div"); div.className = "grupo-botoes"; div.appendChild(b);
      p.appendChild(div);
      b.onclick = () => abrir({
        projeto: CTX.projeto,
        antes: async () => { if (typeof temporizador !== "undefined" && temporizador && typeof gravarAgora === "function") await gravarAgora(); return true; },
      });
    };
    let pendente = false;
    new MutationObserver(() => { if (pendente) return; pendente = true; setTimeout(() => { pendente = false; botao(); }, 120); })
      .observe(document.body, { childList: true, subtree: true });
    window.addEventListener("load", () => setTimeout(() => avisoDepois(CTX.projeto), 800));
  }
})();
