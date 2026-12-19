// topo_parcelas_ia.js — Gabinete: as ações das parcelas que uma IA pode pedir (ligação às IAs: ia.py, ia_pagina.js).
// Criar uma parcela pelos pontos faz o mesmo que "Desenhar" nas Parcelas: polilinha fechada na camada PARCELAS e a
// parcela ligada a ela (fica no Desfazer, como tudo o que se grava no Gabinete).
(function () {
  "use strict";
  const PID = new URLSearchParams(location.search).get("projeto");
  if (!PID || !window.IA_PAGINA || !window.PARCELAS || !window.CAD) return;
  const erro = (m) => new Error(m);
  const norm = (t) => String(t ?? "").trim().toUpperCase();
  const r2 = (x) => Math.round(x * 100) / 100;
  const abs = (q) => [Math.round((q[0] + S.ox) * 1000) / 1000, Math.round((q[1] + S.oy) * 1000) / 1000];
  const perim = (pts) => pts.reduce((s, q, i) => { const b = pts[(i + 1) % pts.length]; return s + Math.hypot(b[0] - q[0], b[1] - q[1]); }, 0);
  const resumo = (p) => ({ id: p.id, nome: p.nome, area_m2: r2(window.PARCELAS.area(p)), perimetro_m: p.pts ? r2(perim(p.pts)) : 0,
    ...(p.erro ? { aviso: IDIOMA.t("o contorno não se encontra (linhas abertas?)") } : {}), vertices: (p.pts || []).map(abs) });

  const ACOES = {
    async gabinete_parcelas() {
      return { origem: IDIOMA.t("página aberta do Gabinete"), parcelas: window.PARCELAS.lista().map(resumo) };
    },
    async gabinete_criar_parcela(a) {
      if (!a._coords) throw erro(IDIOMA.t("Faltam as coordenadas dos pontos."));
      const nome = String(a.nome || "").trim();
      if (nome && window.PARCELAS.lista().some((q) => norm(q.nome) === norm(nome))) throw erro(IDIOMA.t("Já há uma parcela chamada {nome}.", { nome }));
      const pts = a._coords.map((q) => [q[0] - S.ox, q[1] - S.oy, +q[2] || 0])          // o servidor já leu os pontos
        .filter((q, i, l) => i === 0 || Math.hypot(q[0] - l[i - 1][0], q[1] - l[i - 1][1]) > 0.001);
      if (pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.001) pts.pop();
      if (pts.length < 3) throw erro(IDIOMA.t("São precisos pelo menos 3 pontos diferentes."));
      const e = window.CAD.estado(); e.camadas = e.camadas || [];
      if (!e.camadas.some((c) => c.nome === "PARCELAS")) e.camadas.push({ nome: "PARCELAS", cor: "#81c784", tipo: "continua", visivel: true });
      const linha = { id: "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 4), camada: "PARCELAS", pts, fechada: true };
      e.linhas.push(linha);
      window.CAD.repor(e);
      const p = window.PARCELAS.daLinha(linha);
      if (nome) { p.nome = nome; window.PARCELAS.atualizar(); }
      if (typeof mensagem === "function") mensagem(IDIOMA.t("IA: criou a parcela {nome} · Ctrl+Z desfaz.", { nome: p.nome }));
      return { criada: resumo(p) };
    },
  };
  window.IA_PAGINA.registar("gabinete", PID, ACOES);
  window.GABINETE_IA = ACOES;      // (para ensaios)
})();
