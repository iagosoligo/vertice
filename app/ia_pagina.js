// ia_pagina.js — Ligação às IAs, lado da página (ver ia.py e vertice_mcp.py).
// Cada página que aceita pedidos da IA chama IA_PAGINA.registar(tipo, projeto, acoes), com acoes = {ferramenta: async
// (args) => resultado}. A página pergunta ao servidor de meio em meio segundo se há pedidos para ela, executa-os com as
// funções dos botões (o Desfazer apanha tudo) e devolve o resultado. Com o módulo "ia" desligado, pergunta devagar.
// Enquanto uma IA está a usar o Vértice, aparece o indicador "IA ligada" no canto.
(function () {
  "use strict";
  if (window.IA_PAGINA) return;
  const ID = "pg" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  let reg = null, aCorrer = false, indicador = null;

  function mostrar(ativa, ocupada) {
    if (!indicador) {
      indicador = document.createElement("div");
      indicador.id = "ia-indicador";
      indicador.title = "Uma IA está ligada a este projeto pelo protocolo MCP (⚙ → Módulos → Ligação às IAs). As mudanças dela entram no Desfazer; é você quem salva.";
      indicador.style.cssText = "position:fixed;left:10px;bottom:10px;z-index:9999;padding:4px 10px;border-radius:12px;font:12px system-ui,sans-serif;"
        + "background:rgba(30,40,50,.92);color:#cfe8ff;border:1px solid #4f7fa8;pointer-events:auto;display:none";
      document.body.appendChild(indicador);
    }
    indicador.style.display = ativa || ocupada ? "" : "none";
    indicador.textContent = ocupada ? "IA a trabalhar…" : "IA ligada";
  }

  async function responder(corpo) {
    try {
      await fetch("/api/ia/resposta", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    } catch (e) { /* o servidor fechou */ }
  }

  async function executar(p) {
    const f = reg.acoes[p.ferramenta];
    if (!f) return responder({ id: p.id, erro: `Esta página não faz ${p.ferramenta}.` });
    mostrar(true, true);
    try {
      const resultado = await f(p.args || {});
      await responder({ id: p.id, resultado: resultado ?? { ok: true } });
    } catch (e) {
      await responder({ id: p.id, erro: e?.message || String(e) });
    } finally { mostrar(true, false); }
  }

  async function ciclo() {
    let espera = 500;
    try {
      const q = new URLSearchParams({ pagina: ID, tipo: reg.tipo, projeto: reg.projeto });
      const r = await (await fetch("/api/ia/pedidos?" + q)).json();
      if (!r.ligado) espera = 5000;
      mostrar(r.ligado && r.ativa, false);
      for (const p of r.pedidos || []) await executar(p);      // um de cada vez, pela ordem
    } catch (e) { espera = 3000; }
    setTimeout(ciclo, espera);
  }

  window.IA_PAGINA = {
    registar(tipo, projeto, acoes) {
      if (!projeto) return;
      reg = { tipo, projeto, acoes };
      if (!aCorrer) { aCorrer = true; ciclo(); }
    },
    // erro com uma mensagem para a IA (lista o que existe, para ela se corrigir)
    erro(msg) { return new Error(msg); },
  };
})();
