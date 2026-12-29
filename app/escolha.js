// escolha.js — as janelas pequenas do Vértice: ESCOLHA (perguntas), PEDIR (escrever valores) e APAGADO (aviso com Desfazer).
//   PEDIR(titulo, campos, { ok }): campos [{ id, rot, valor, tipo: "texto"|"numero"|"longo"|"lista", opcoes: [[valor, rot]…],
//     sugestoes: [...], dica, obrigatorio }]. Devolve uma promessa com { id: texto } ou null (Cancelar, Esc).
//     PEDIR.um(titulo, valor, campo): um só valor; devolve o texto ou null.
//   APAGADO(texto, desfazer, vale): "X apagado. [Desfazer]" em baixo, uns segundos; sai logo que vale() deixe de ser
//     verdade (já houve outra ação), para o botão nunca desfazer outra coisa.
// window.ESCOLHA(texto, botoes): pergunta com botões que dizem o que fazem, em vez do OK/Cancelar do browser.
//   botoes: [{ valor, rot, principal, perigo }]. Devolve uma promessa com o valor escolhido, ou null em Cancelar, Esc ou
//   ao fechar. Cancelar está sempre lá, é o que fica com o foco e nunca executa nada.
(function () {
  "use strict";
  window.ESCOLHA = (texto, botoes, { cancelar } = {}) => new Promise((resolver) => {
    const d = document.createElement("dialog");
    d.className = "escolha";
    d.style.cssText = "max-width:460px;padding:18px 20px;background:var(--superficie);color:var(--texto);border:1px solid var(--linha);border-radius:10px;font:14px/1.5 var(--letra)";
    const p = document.createElement("p"); p.style.cssText = "margin:0 0 16px;white-space:pre-line"; p.textContent = texto;
    const f = document.createElement("div"); f.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end";
    let valor = null;
    const botao = (rot, classe, acao) => {
      const b = document.createElement("button"); b.type = "button"; b.textContent = rot; b.className = classe; b.onclick = acao; f.appendChild(b); return b;
    };
    for (const o of botoes) botao(o.rot, o.perigo ? "perigo" : o.principal ? "principal" : "", () => { valor = o.valor; d.close(); });
    const c = botao(cancelar || IDIOMA.t("Cancelar"), "", () => d.close());
    d.append(p, f);
    // as teclas são da pergunta: não chegam aos atalhos da página
    d.addEventListener("keydown", (e) => e.stopPropagation());
    d.addEventListener("close", () => { d.remove(); resolver(valor); });
    document.body.appendChild(d);
    d.showModal(); c.focus();
  });

  const CAIXA = "max-width:460px;padding:18px 20px;background:var(--superficie);color:var(--texto);border:1px solid var(--linha);border-radius:10px;font:14px/1.5 var(--letra)";
  window.PEDIR = (titulo, campos, { ok } = {}) => new Promise((resolver) => {
    const d = document.createElement("dialog"); d.className = "pedir"; d.style.cssText = CAIXA + ";width:min(400px,92vw);box-sizing:border-box";
    const f = document.createElement("form"); f.method = "dialog"; f.noValidate = true;
    const h = document.createElement("p"); h.style.cssText = "margin:0 0 12px;font-weight:600;white-space:pre-line"; h.textContent = titulo; f.appendChild(h);
    const els = campos.map((c, i) => {
      const l = document.createElement("label"); l.style.cssText = "display:block;margin:0 0 10px";
      if (c.rot) { const s = document.createElement("span"); s.style.cssText = "display:block;margin-bottom:3px;color:var(--suave);font-size:13px"; s.textContent = c.rot; l.appendChild(s); }
      const e = document.createElement(c.tipo === "lista" ? "select" : c.tipo === "longo" ? "textarea" : "input");
      e.name = c.id; e.style.cssText = "width:100%;box-sizing:border-box;padding:8px 10px;background:var(--fundo);color:var(--texto);border:1px solid var(--linha);border-radius:6px;font:inherit"; if (!c.rot) e.setAttribute("aria-label", titulo);
      if (c.tipo === "lista") for (const [v, r] of c.opcoes) e.add(new Option(r, v)); else e.autocomplete = "off";
      if (c.tipo === "numero") e.inputMode = "decimal";
      if (c.tipo === "longo") e.rows = 3;
      if (c.sugestoes?.length) { const dl = document.createElement("datalist"); dl.id = "pedir-sug-" + i; for (const v of c.sugestoes) dl.appendChild(new Option(v, v)); l.appendChild(dl); e.setAttribute("list", dl.id); }
      if (c.valor != null) e.value = c.valor;
      e.addEventListener("input", () => { e.style.borderColor = ""; });
      l.appendChild(e);
      if (c.dica) { const s = document.createElement("small"); s.style.cssText = "display:block;margin-top:3px;color:var(--suave)"; s.textContent = c.dica; l.appendChild(s); }
      f.appendChild(l); return e;
    });
    const b = document.createElement("div"); b.style.cssText = "display:flex;gap:8px;justify-content:flex-end;margin-top:14px";
    const cancelar = document.createElement("button"); cancelar.type = "button"; cancelar.textContent = IDIOMA.t("Cancelar"); cancelar.onclick = () => d.close();
    const bOk = document.createElement("button"); bOk.type = "submit"; bOk.className = "principal"; bOk.textContent = ok || "OK";
    b.append(cancelar, bOk); f.appendChild(b); d.appendChild(f);
    let valor = null;
    const numero = (t) => t.trim() !== "" && isFinite(Number(t.trim().replace(",", ".")));
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const mau = campos.findIndex((c, i) => { const v = els[i].value; return (c.obrigatorio && !v.trim()) || (c.tipo === "numero" && v.trim() && !numero(v)); });
      if (mau >= 0) { els[mau].style.borderColor = "var(--erro, #e5534b)"; els[mau].focus(); return; }   // falta ou não é um número: fica à espera
      valor = Object.fromEntries(campos.map((c, i) => [c.id, c.tipo === "numero" ? els[i].value.trim().replace(",", ".") : els[i].value])); d.close();
    });
    d.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.target.tagName === "TEXTAREA") { e.preventDefault(); f.requestSubmit(); }   // Shift+Enter muda de linha
    });
    d.addEventListener("close", () => { d.remove(); resolver(valor); });
    document.body.appendChild(d); d.showModal(); els[0].focus(); els[0].select?.();
  });
  window.PEDIR.um = async (titulo, valor, campo = {}) => { const r = await window.PEDIR(titulo, [{ id: "v", valor, obrigatorio: true, ...campo }], { ok: campo.ok }); return r ? r.v : null; };

  let aviso = null;
  window.APAGADO = (texto, desfazer, vale) => {
    aviso?.fechar();
    const d = document.createElement("div"); d.id = "aviso-apagado"; d.setAttribute("role", "status");
    d.style.cssText = "position:fixed;left:50%;bottom:64px;transform:translateX(-50%);z-index:10020;display:flex;align-items:center;gap:14px;max-width:min(620px,92vw);padding:8px 10px 8px 16px;background:var(--elevado);color:var(--texto);border:1px solid var(--linha);border-radius:8px;box-shadow:var(--sombra);font:14px/1.4 var(--letra)";
    const s = document.createElement("span"); s.textContent = texto;
    const b = document.createElement("button"); b.type = "button"; b.textContent = IDIOMA.t("Desfazer");
    d.append(s, b); document.body.appendChild(d);
    const fim = Date.now() + 8000;
    const eu = aviso = { fechar() { clearInterval(t); d.remove(); if (aviso === eu) aviso = null; } };
    const t = setInterval(() => { if (Date.now() > fim && !d.matches(":hover") || vale && !vale()) eu.fechar(); }, 250);
    b.onclick = () => { const bom = !vale || vale(); eu.fechar(); if (bom) desfazer(); };
  };
})();
