// topo_norma.js — Verificação da norma de traçado (painel da estrada): planta (raios, clotoides) e perfil (inclinações,
// concordâncias verticais). Os limites dependem da velocidade base e são editáveis por estrada (estrada.norma).
//   - A mínimo: Quadro VIII da Norma de Traçado JAE P3/94;
//   - comodidade ótica R/3 <= A <= R e perceção (pelo menos 2 s na clotoide: A >= raiz(R·V/1,8));
//   - raios mínimos e inclinação máxima: valores de referência, A CONFIRMAR na norma aplicável ao projeto;
//   - raios verticais mínimos: em branco (não se verificam) até serem preenchidos.
(function () {
  "use strict";
  // velocidade base: [raio mínimo absoluto, raio mínimo normal, A mínimo (Quadro VIII), inclinação máxima %]
  const REF = { 40: [55, 110, 35, 8], 50: [85, 180, 50, 7], 60: [130, 250, 70, 7], 70: [180, 350, 90, 6], 80: [240, 450, 120, 6],
                90: [320, 550, 150, 5], 100: [420, 700, 180, 5], 120: [700, 1000, 270, 4], 140: [1100, 1500, 410, 3] };
  const fmt = (v, c = 0) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
  const pkTxt = (d) => { const v = Math.max(0, d); return `${Math.floor(v / 1000)}+${(v % 1000).toFixed(2).padStart(6, "0")}`; };

  function limites(e) {
    const n = e.norma || {}, vb = REF[n.vb] ? n.vb : 80, t = REF[vb];
    const v = (k, d) => (n[k] === undefined || n[k] === null || n[k] === "" ? d : +n[k]);
    return { vb, Rabs: v("Rabs", t[0]), Rnorm: v("Rnorm", t[1]), Amin: v("Amin", t[2]), imax: v("imax", t[3]), imin: v("imin", 0.5),
             Rvconv: v("Rvconv", null), Rvconc: v("Rvconc", null) };
  }
  function verificar(e, geo) {
    const L = limites(e), r = [], pk0 = +e.pk0 || 0;
    const add = (nivel, onde, texto) => r.push({ nivel, onde, texto });
    // ---- planta
    for (const c of geo?.curvas || []) {
      const onde = `PI${c.pi} (R ${fmt(c.R)})`;
      if (c.R < L.Rabs - 1e-6) add("erro", onde, IDIOMA.t("raio abaixo do mínimo absoluto ({Rabs} m para {vb} km/h)", { Rabs: fmt(L.Rabs), vb: L.vb }));
      else if (c.R < L.Rnorm - 1e-6) add("aviso", onde, IDIOMA.t("raio abaixo do mínimo normal ({Rnorm} m): admissível, mas pouco cómodo", { Rnorm: fmt(L.Rnorm) }));
      else add("ok", onde, IDIOMA.t("raio cumpre"));
      for (const [A, lado] of [[c.A, IDIOMA.t("entrada")], [c.A2 ?? c.A, IDIOMA.t("saída")]]) {
        if (!(A > 0)) { if (c.R < L.Rnorm) add("aviso", onde, IDIOMA.t("sem clotoide de {lado} num raio pequeno", { lado })); continue; }
        const perc = Math.sqrt((c.R * L.vb) / 1.8);
        if (A < L.Amin) add("erro", onde, IDIOMA.t("A {lado} = {A} abaixo do mínimo ({Amin}, Quadro VIII)", { lado, A: fmt(A), Amin: fmt(L.Amin) }));
        else if (A < c.R / 3 || A > c.R) add("aviso", onde, IDIOMA.t("A {lado} = {A} fora de R/3 ≤ A ≤ R ({n} a {R}: comodidade ótica)", { lado, A: fmt(A), n: fmt(c.R / 3), R: fmt(c.R) }));
        else if (A < perc) add("aviso", onde, IDIOMA.t("A {lado} = {A}: clotoide curta (menos de 2 s a {vb} km/h; aconselhado A ≥ {perc})", { lado, A: fmt(A), vb: L.vb, perc: fmt(perc) }));
        else add("ok", onde, `A ${lado} = ${fmt(A)} cumpre`);
      }
    }
    // ---- perfil (trainéis entre PIVs e concordâncias)
    const V = [...(e.pivs || [])].sort((a, b) => a.d - b.d), is = [];
    for (let k = 1; k < V.length; k++) {
      const dd = V[k].d - V[k - 1].d; if (dd <= 1e-6) continue;
      const i = ((V[k].z - V[k - 1].z) / dd) * 100; is.push({ i, k });
      const onde = IDIOMA.t("trainel PK {n} a {n2}", { n: pkTxt(V[k - 1].d + pk0), n2: pkTxt(V[k].d + pk0) });
      if (Math.abs(i) > L.imax + 1e-6) add("erro", onde, IDIOMA.t("inclinação {i} % acima do máximo ({imax} %)", { i: fmt(i, 2), imax: fmt(L.imax, 1) }));
      else if (Math.abs(i) < L.imin - 1e-6) add("aviso", onde, IDIOMA.t("inclinação {i} % abaixo do mínimo para a drenagem ({imin} %)", { i: fmt(i, 2), imin: fmt(L.imin, 1) }));
      else add("ok", onde, IDIOMA.t("inclinação {i} % cumpre", { i: fmt(i, 2) }));
    }
    for (let k = 1; k < V.length - 1; k++) {
      const a = is.find((x) => x.k === k), b = is.find((x) => x.k === k + 1); if (!a || !b) continue;
      const convexa = b.i < a.i, lim = convexa ? L.Rvconv : L.Rvconc, R = +V[k].R || 0;
      const onde = `PIV${k} (PK ${pkTxt(V[k].d + pk0)}, ${convexa ? "convexa" : IDIOMA.t("côncava")})`;
      if (Math.abs(b.i - a.i) < 1e-6) continue;
      if (!R) { add("aviso", onde, IDIOMA.t("sem concordância vertical (raio em falta)")); continue; }
      if (lim) { if (R < lim) add("erro", onde, IDIOMA.t("raio vertical {R} m abaixo do mínimo ({lim} m)", { R: fmt(R), lim: fmt(lim) })); else add("ok", onde, IDIOMA.t("raio vertical {R} m cumpre", { R: fmt(R) })); }
    }
    return { L, r };
  }

  const CORES = { ok: "#81c784", aviso: "#f2c200", erro: "#ff8a8a" }, ICON = { ok: "✓", aviso: "!", erro: "✕" };
  let mostrarOk = false, aberto = false;
  function painel(caixa, e, geo) {
    if (!caixa || !e) return;
    const { L, r } = verificar(e, geo), n = { ok: 0, aviso: 0, erro: 0 }; r.forEach((x) => n[x.nivel]++);
    const campo = (k, rot, ref, passo = 1, unid = "") => `<label style="margin:0">${rot}<input data-norma="${k}" type="number" step="${passo}" value="${e.norma?.[k] ?? ""}" placeholder="${ref ?? "—"}" style="width:100%">${unid}</label>`;
    const t = REF[L.vb];
    caixa.innerHTML = `<details ${aberto ? "open" : ""} id="norma-det" style="margin-top:10px"><summary style="cursor:pointer;font-weight:600">${IDIOMA.t("Verificação da norma de traçado")}
        <span style="font-weight:400;margin-left:6px"><span style="color:${CORES.erro}">${n.erro} ✕</span> · <span style="color:${CORES.aviso}">${n.aviso} !</span> · <span style="color:${CORES.ok}">${n.ok} ✓</span></span></summary>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:4px 8px;margin:8px 0;font-size:12px">
        <label style="margin:0">${IDIOMA.t("Velocidade base")}<select data-norma="vb">${Object.keys(REF).map((v) => `<option value="${v}" ${+v === L.vb ? "selected" : ""}>${IDIOMA.t("{v} km/h", { v })}</option>`).join("")}</select></label>
        ${campo(IDIOMA.t("Rabs"), IDIOMA.t("R mín. absoluto (m)"), t[0])}${campo(IDIOMA.t("Rnorm"), IDIOMA.t("R mín. normal (m)"), t[1])}${campo(IDIOMA.t("Amin"), IDIOMA.t("A mínimo"), t[2])}
        ${campo("imax", IDIOMA.t("i máx. (%)"), t[3], 0.1)}${campo("imin", IDIOMA.t("i mín. (%)"), 0.5, 0.1)}${campo(IDIOMA.t("Rvconv"), IDIOMA.t("R vert. convexo mín. (m)"), null)}${campo(IDIOMA.t("Rvconc"), IDIOMA.t("R vert. côncavo mín. (m)"), null)}</div>
      <p class="pe-nota" style="margin:0 0 6px">${IDIOMA.t("O A mínimo segue o Quadro VIII da Norma de Traçado (JAE P3/94). Os raios mínimos e a inclinação máxima são <b>valores de referência a confirmar</b> na norma aplicável ao projeto (escreva por cima para os acertar); os raios verticais só se verificam quando preenchidos.")}</p>
      <label style="margin:0 0 4px;display:flex;gap:6px;align-items:center;font-size:12px"><input type="checkbox" id="norma-ok" ${mostrarOk ? "checked" : ""}> ${IDIOMA.t("Mostrar também o que cumpre")}</label>
      <div style="font-size:12px;display:grid;gap:2px">${r.filter((x) => mostrarOk || x.nivel !== "ok").map((x) => `<div style="display:grid;grid-template-columns:16px minmax(0,auto) 1fr;gap:6px">
        <b style="color:${CORES[x.nivel]}">${ICON[x.nivel]}</b><span style="color:var(--suave);white-space:nowrap">${x.onde}</span><span>${x.texto}</span></div>`).join("") || `<span style="color:${CORES.ok}">${IDIOMA.t("Tudo cumpre os limites indicados.")}</span>`}</div>
    </details>`;
    caixa.querySelector("#norma-det").ontoggle = (ev) => { aberto = ev.target.open; };
    caixa.querySelector("#norma-ok").onchange = (ev) => { mostrarOk = ev.target.checked; painel(caixa, e, geo); };
    caixa.querySelectorAll("[data-norma]").forEach((x) => x.onchange = () => {
      e.norma = { ...(e.norma || {}) }; const k = x.dataset.norma, v = x.value === "" ? undefined : +x.value;
      if (k === "vb") { e.norma = { vb: +x.value, imin: e.norma.imin, Rvconv: e.norma.Rvconv, Rvconc: e.norma.Rvconc }; }   // mudar a velocidade volta aos valores de referência dessa velocidade
      else if (v === undefined) delete e.norma[k]; else e.norma[k] = v;
      aberto = true; window.ESTRADAS?.recalcular();
    });
  }
  window.NORMA = { painel, verificar, limites, REF };
})();
