// sigef_ia.js — SIGEF: as ações que uma IA pode pedir (ligação às IAs: ia.py, ia_pagina.js, vertice_mcp.py).
// Usam as mesmas funções dos botões (window.SIGEF_PAGINA): cada mudança fica no Desfazer, aparece no aviso com
// "IA:" e não é salva (o utilizador salva). Atribuir códigos e apagar parcelas pedem confirmação aqui na página.
(function () {
  "use strict";
  const PID = new URLSearchParams(location.search).get("projeto");
  if (!PID || !window.IA_PAGINA) return;
  const G = window.SIGEF_GEO;
  const P = () => window.SIGEF_PAGINA;
  const erro = (m) => new Error(m);
  const sig = () => P().estado();
  const norm = (t) => String(t ?? "").trim().toUpperCase();
  const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
  const CAMPOS_IMOVEL = ["natureza_servico", "tipo_pessoa", "nome", "cpf", "denominacao", "situacao", "natureza_area", "codigo_incra",
    "cns", "matricula", "comarca", "descricao_projeto", "local", "art", "municipios", "outros", "tipo", "metodo"];

  function parcela(ref) {
    const ps = sig().parcelas, r = norm(ref);
    const p = ps.find((q) => q.id === ref) || ps.find((q) => norm(q.nome) === r);
    if (!p) throw erro(`Não há a parcela "${ref}". Parcelas: ${ps.map((q) => q.nome).join(", ") || "(nenhuma)"}.`);
    return p;
  }
  // vértice de uma parcela pelo código, pelo nome do ponto ou pela ordem (1, 2, …)
  function verticeDe(p, ref) {
    const V = sig().vertices, r = norm(ref);
    let id = p.vertices.find((i) => norm(V[i]?.codigo) === r) || p.vertices.find((i) => norm(V[i]?.ponto) === r);
    if (!id && /^\d+$/.test(r) && +r >= 1 && +r <= p.vertices.length) id = p.vertices[+r - 1];
    if (!id) throw erro(`A parcela ${p.nome} não tem o vértice "${ref}" (use o código, o nome do ponto ou a ordem 1 a ${p.vertices.length}).`);
    return id;
  }
  function verticeGlobal(ref) {
    const V = sig().vertices, r = norm(ref);
    const v = Object.values(V).find((w) => norm(w.codigo) === r) || Object.values(V).find((w) => norm(w.ponto) === r);
    if (!v) throw erro(`Não há o vértice "${ref}" no imóvel (use o código ou o nome do ponto).`);
    return v.id;
  }
  const nomeV = (v, i) => v?.codigo || (v?.ponto != null ? String(v.ponto) : `vértice ${i + 1}`);

  function resumoParcela(p) {
    const V = sig().vertices, c = P().calculo(p), confs = new Map((sig().confrontantes || []).map((x) => [x.id, x]));
    return {
      id: p.id, nome: p.nome,
      area_sgl_m2: c ? r2(c.area) : null, area_ha: c ? Math.round(c.area) / 10000 : null, perimetro_m: c ? r2(c.perimetro) : null,
      ...(c ? {} : { aviso: "área do SGL ainda por calcular (falta a conversão para geodésicas): peça outra vez daqui a pouco" }),
      vertices: p.vertices.map((id, i) => { const v = V[id] || {}; return { ordem: i + 1, codigo: v.codigo || null, ponto: v.ponto ?? null, tipo: v.tipo, metodo: v.metodo || null, e: v.e, n: v.n, h: v.h }; }),
      lados: p.vertices.map((id, i) => { const l = (p.lados || {})[id] || {}, b = p.vertices[(i + 1) % p.vertices.length];
        return { de: nomeV(V[id], i), para: nomeV(V[b], (i + 1) % p.vertices.length), limite: l.limite || null, confrontante: confs.get(l.conf)?.descritivo || null }; }),
      pendencias: P().pendenciasParcela(p).map((x) => x.txt),
    };
  }
  function avisoIA(t) { P().aviso("IA: " + t + " · Ctrl+Z desfaz.", "ok"); }
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

  const ACOES = {
    async sigef_imovel() {
      const s = sig();
      return { origem: "página aberta (inclui o que ainda não foi salvo)", imovel: s.imovel || {},
               parcelas: s.parcelas.map(resumoParcela),
               confrontantes: (s.confrontantes || []).map(({ id, descritivo, cns, matricula }) => ({ id, descritivo, cns, matricula })) };
    },

    async sigef_criar_parcela(a) {
      if (!a._coords) throw erro("Faltam as coordenadas dos pontos.");
      const nome = String(a.nome || "").trim();
      if (nome && sig().parcelas.some((q) => norm(q.nome) === norm(nome))) throw erro(`Já há uma parcela chamada ${nome}.`);
      const pts = a._coords.map((q) => [q[0], q[1]]);             // o servidor já leu os pontos (ligam-se a eles até 2 cm)
      const r = P().receberParcelas([{ nome: nome || undefined, pts }]);
      if (!r.n) throw erro("A parcela não ficou criada: são precisos pelo menos 3 pontos diferentes.");
      const p = sig().parcelas[sig().parcelas.length - 1];
      for (let i = 0; i < 20 && !P().calculo(p); i++) await esperar(150);      // as geodésicas chegam do servidor
      avisoIA(`criou a parcela ${p.nome} (${p.vertices.length} vértices)`);
      return { criada: resumoParcela(p), vertices_ja_existentes: r.ligados, vertices_virtuais: r.virtuais };
    },

    async sigef_preencher_imovel(a) {
      const errados = Object.keys(a.campos).filter((k) => !CAMPOS_IMOVEL.includes(k));
      if (errados.length) throw erro(`Campos desconhecidos: ${errados.join(", ")}. Campos: ${CAMPOS_IMOVEL.join(", ")}.`);
      if (a.campos.tipo && !["P", "M", "V"].includes(a.campos.tipo)) throw erro("O tipo é P, M ou V.");
      if (a.campos.metodo && !G.METODOS[a.campos.metodo]) throw erro(`Método desconhecido: ${a.campos.metodo}. Métodos: ${Object.keys(G.METODOS).join(", ")}.`);
      P().instantaneo();
      const s = sig(); s.imovel = { ...s.imovel };
      for (const [k, v] of Object.entries(a.campos)) s.imovel[k] = String(v).trim();
      P().mudou();
      avisoIA(`preencheu ${Object.keys(a.campos).join(", ")} do imóvel`);
      return { imovel: s.imovel };
    },

    async sigef_confrontante(a) {
      const p = parcela(a.parcela), n = p.vertices.length;
      const i0 = p.vertices.indexOf(verticeDe(p, a.de));
      const i1 = a.ate != null && a.ate !== "" ? p.vertices.indexOf(verticeDe(p, a.ate)) : (i0 + 1) % n;
      if (i1 === i0) throw erro("'de' e 'ate' são o mesmo vértice: diga o vértice onde o confrontante acaba.");
      const ids = []; for (let i = i0; i !== i1; i = (i + 1) % n) ids.push(p.vertices[i]);
      const lim = a.limite ? norm(a.limite) : "";
      if (lim && !G.LIMITES[lim]) throw erro(`Tipo de limite desconhecido: ${a.limite}. Tipos: ${Object.entries(G.LIMITES).map(([k, v]) => `${k} (${v})`).join(", ")}.`);
      const desc = String(a.descritivo).trim(), cns = String(a.cns || "").trim(), mat = String(a.matricula || "").trim();
      P().instantaneo();
      const s = sig(); s.confrontantes = s.confrontantes || [];
      let c = s.confrontantes.find((x) => x.descritivo === desc && (x.matricula || "") === mat && (x.cns || "") === cns);
      if (!c) { c = { id: P().novoId("c"), descritivo: desc, cns, matricula: mat, cpf: String(a.cpf || "").trim() }; s.confrontantes.push(c); }
      else if (a.cpf) c.cpf = String(a.cpf).trim();
      p.lados = { ...(p.lados || {}) };
      for (const id of ids) p.lados[id] = { ...(p.lados[id] || {}), conf: c.id, ...(lim ? { limite: lim } : {}) };
      P().limparConfrontantes(); P().mudou();
      avisoIA(`pôs ${desc} em ${ids.length} lado(s) da ${p.nome}`);
      return { parcela: p.nome, lados: ids.length, confrontante: desc, limite: lim || null };
    },

    async sigef_vertices(a) {
      if (!a.vertices?.length && !a.parcela) throw erro("Diga os vértices ou a parcela.");
      if (a.metodo && !G.METODOS[a.metodo]) throw erro(`Método desconhecido: ${a.metodo}. Métodos: ${Object.entries(G.METODOS).map(([k, v]) => `${k} (${v[0]})`).join(", ")}.`);
      const ids = a.parcela ? parcela(a.parcela).vertices.slice() : a.vertices.map(verticeGlobal);
      const s = { ...(a.sigma_lat != null ? { lat: +a.sigma_lat } : {}), ...(a.sigma_lon != null ? { lon: +a.sigma_lon } : {}), ...(a.sigma_h != null ? { h: +a.sigma_h } : {}) };
      if (!a.tipo && !a.metodo && !Object.keys(s).length) throw erro("Nada para mudar: diga o tipo, o método ou os sigmas.");
      P().instantaneo();
      let comCodigo = 0;
      for (const id of ids) {
        const v = sig().vertices[id];
        if (a.tipo) { if (v.codigo) comCodigo++; else v.tipo = a.tipo; }
        if (a.metodo) v.metodo = a.metodo;
        if (Object.keys(s).length) v.sig = { ...(v.sig || {}), ...s };
      }
      P().mudou();
      avisoIA(`mudou ${ids.length} vértice(s)`);
      return { vertices: ids.length, ...(comCodigo ? { aviso: `${comCodigo} vértice(s) já têm código: o tipo não mudou neles.` } : {}) };
    },

    async sigef_atribuir_codigos(a) {
      const ids = a.parcela ? parcela(a.parcela).vertices.slice() : [...new Set(sig().parcelas.flatMap((p) => p.vertices))];
      const sem = ids.filter((id) => !sig().vertices[id]?.codigo);
      if (!sem.length) return { atribuidos: 0, aviso: "Todos os vértices já têm código." };
      await P().atribuirCodigos(ids);            // pede confirmação ao utilizador e salva o imóvel
      const dados = sem.map((id) => sig().vertices[id]).filter((v) => v?.codigo);
      if (!dados.length) throw erro("O utilizador não confirmou (ou falta o código do credenciado): nenhum código atribuído.");
      return { atribuidos: dados.map((v) => ({ ponto: v.ponto ?? null, codigo: v.codigo })), salvo: true };
    },

    async sigef_apagar_parcela(a) {
      const p = parcela(a.parcela);
      if (!confirm(`A IA pede para apagar a parcela "${p.nome}". Apagar? (pode desfazer com Ctrl+Z)`)) throw erro("O utilizador não deixou apagar a parcela.");
      P().instantaneo();
      const s = sig(); s.parcelas = s.parcelas.filter((q) => q.id !== p.id);
      P().limparOrfaos(); P().limparConfrontantes(); P().selecionar(null); P().mudou();
      avisoIA(`apagou a parcela ${p.nome}`);
      return { apagada: p.nome };
    },
  };
  window.IA_PAGINA.registar("sigef", PID, ACOES);
  window.SIGEF_IA = ACOES;      // (para ensaios)
})();
