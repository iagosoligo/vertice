// topo_implantacao.js — Pontos de implantação (para o GNSS / estação total no campo), de três fontes:
//   estrada:  eixo de X em X m (reta e curva com espaçamentos próprios), pontos notáveis do traçado, PIV e
//             concordâncias da rasante, e as linhas da secção tipo (bordos, valetas, crista, pé de talude...)
//   rotunda:  centro, bordos (exterior, interior do anel, galgável, eixo), concordâncias dos ramos, fim dos ramos, ilhéus
//   ligação:  tangências das concordâncias, pontos ao longo dos arcos e centros dos arcos
// Exporta CSV (PENZD / PNEZD) e DXF (pontos 3D com número e cota, uma camada por código).

(function () {
  "use strict";
  const G = window.ESTRADA_GEO, AN = window.ANALISE, RG = window.ROTUNDA_GEO, LG = window.LIGACAO_GEO;
  const fmt = (v, c = 2) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
  const num = (t) => parseFloat(String(t).replace(",", "."));

  let opcoes = { reta: 20, curva: 10, eixo: true, notaveis: true, rasante: true, codigos: null, de: null, ate: null,
                 prefixo: "", inicio: 1, formato: "PENZD" };
  let opR = { passo: 5, centro: true, ext: true, int: true, galg: true, eixo: false, conc: true, ramos: true, ilheus: true };
  let opL = { passo: 2, tang: true, arcos: true, centros: false };
  let fonte = "estrada";
  let pontos = [], visivel = false;

  const css = document.createElement("style");
  css.textContent = `
  #modal-impl { position: fixed; inset: 0; z-index: 50; background: rgba(0,0,0,.45); display: flex; align-items: center; justify-content: center; }
  #modal-impl[hidden] { display: none !important; }
  #modal-impl .caixa { width: min(900px, 96vw); max-height: 92vh; overflow-y: auto; background: var(--painel, #1c2126); border: 1px solid var(--linha);
    border-radius: 10px; padding: 14px 16px; font-size: 13px; }
  #modal-impl h3 { margin: 0 0 10px; font-size: 15px; display: flex; align-items: center; }
  #modal-impl h4 { margin: 12px 0 6px; color: var(--destaque); font-size: 13px; }
  #modal-impl .grelha { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px 10px; }
  #modal-impl label.campo { display: flex; flex-direction: column; color: var(--suave); font-size: 12px; gap: 2px; }
  #modal-impl input, #modal-impl select { font: inherit; color: var(--texto); background: #12161a; border: 1px solid var(--linha); border-radius: 3px; padding: 3px 5px; }
  #modal-impl .fichas { display: flex; flex-wrap: wrap; gap: 4px 12px; }
  #modal-impl .fichas label { display: flex; gap: 5px; align-items: center; }
  #modal-impl table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
  #modal-impl th { color: var(--suave); font-weight: 500; text-align: left; padding: 2px 4px; border-bottom: 1px solid var(--linha); }
  #modal-impl td { padding: 1px 4px; white-space: nowrap; }
  #modal-impl td.n { text-align: right; }
  #modal-impl .previa { max-height: 260px; overflow: auto; border: 1px solid var(--linha); border-radius: 4px; margin-top: 6px; }
  #modal-impl .acoes { display: flex; gap: 8px; margin-top: 12px; align-items: center; }
  #modal-impl .nota { color: var(--suave); font-size: 12px; }`;
  document.head.appendChild(css);
  const modal = document.createElement("div");
  modal.id = "modal-impl"; modal.hidden = true; modal.setAttribute("role", "dialog"); modal.setAttribute("aria-modal", "true");
  modal.innerHTML = `<div class="caixa"><h3 id="impl-titulo">${IDIOMA.t("Pontos de implantação")}</h3><div id="impl-corpo"></div></div>`;
  document.body.appendChild(modal);
  modal.addEventListener("keydown", (e) => { if (e.key === "Escape") fechar(); });

  /* ---------------------------------------------------------------- cálculo */
  // estacas: regulares nos PK redondos (espaçamento de reta ou de curva conforme o elemento), pontos notáveis e da rasante
  function estacas(est, geo, ras) {
    const pk0 = est.pk0 || 0, L = geo.comprimento, mapa = new Map();
    const juntar = (d, rotulo) => {
      if (d < -1e-6 || d > L + 1e-6) return;
      d = Math.min(L, Math.max(0, d));
      const k = Math.round(d * 1000);
      if (!mapa.has(k)) mapa.set(k, { d, rotulos: [] });
      if (rotulo) mapa.get(k).rotulos.push(rotulo);
    };
    const emCurva = (d) => G.avaliarDiretriz(geo.els, d).el.tipo !== "reta";
    const passo = Math.min(opcoes.reta, opcoes.curva);
    for (let k = Math.ceil(pk0 / passo - 1e-9); k * passo - pk0 <= L + 1e-6; k++) {
      const d = k * passo - pk0, pk = k * passo;
      const esp = emCurva(d) ? opcoes.curva : opcoes.reta;
      if (Math.abs(pk / esp - Math.round(pk / esp)) < 1e-6) juntar(d, null);
    }
    juntar(0, "INICIO"); juntar(L, "FIM");
    if (opcoes.notaveis) for (const n of geo.notaveis) if (n.nome !== "Início" && n.nome !== "Fim") juntar(n.d, n.nome);
    if (opcoes.rasante && !ras.erro) {
      ras.V.forEach((v, k) => { if (k > 0 && k < ras.V.length - 1) juntar(v.d, "PIV" + k); });
      for (const c of ras.concord) if (c.L > 0) { juntar(c.d0, "ICV" + c.k); juntar(c.d1, "FCV" + c.k); }
    }
    const de = opcoes.de != null ? opcoes.de - pk0 : -Infinity, ate = opcoes.ate != null ? opcoes.ate - pk0 : Infinity;
    return [...mapa.values()].filter((e) => e.d >= de - 1e-6 && e.d <= ate + 1e-6).sort((a, b) => a.d - b.d);
  }

  function calcular() {
    const est = window.ESTRADAS?.atual?.(); if (!est) return [];
    const geo = G.diretriz(est.pis, est.pk0), ras = G.rasante(est.pivs, geo.comprimento);
    if (geo.erro) return [];
    const est_ = estacas(est, geo, ras);
    const secs = window.SECCAO.seccoesNos(est, est_.map((e) => e.d));
    const pk0 = est.pk0 || 0, out = [];
    let n = Math.max(0, Math.floor(opcoes.inicio || 1));
    secs.forEach((s, i) => {
      const e = est_[i], pk = AN.pk(e.d + pk0);
      if (s.excluido) return;
      // eixo (com os rótulos dos pontos notáveis e da rasante, se os houver)
      const eixo = s.pontos.find((q) => q.codigo === "EIXO");
      if (eixo && (opcoes.eixo || e.rotulos.length)) {
        // a descrição começa pelo código (TS, PIV2/ICV2...) e a camada no DXF usa o primeiro, sem número
        out.push({ n: n++, x: eixo.xy[0], y: eixo.xy[1], z: eixo.z, d: e.d, o: 0,
                   codigo: e.rotulos.length ? e.rotulos[0].replace(/\d+$/, "") : "EIXO",
                   desc: `${e.rotulos.length ? e.rotulos.join("/") : "EIXO"} ${pk}` });
      }
      // linhas da secção, da esquerda para a direita
      for (const q of s.pontos) {
        if (!q.codigo || q.codigo === "EIXO" || !(opcoes.codigos?.has(q.codigo))) continue;
        out.push({ n: n++, x: q.xy[0], y: q.xy[1], z: q.z, codigo: q.codigo, desc: `${q.codigo} ${pk} ${q.o < 0 ? "E" : "D"}${Math.abs(q.o).toFixed(2)}`, d: e.d, o: q.o });
      }
    });
    return out;
  }
  // pontos sem repetir (ex.: a tangência de uma concordância é também a ponta do arco do anel)
  function juntador() {
    const out = [], vistos = new Set();
    let n = Math.max(0, Math.floor(opcoes.inicio || 1));
    const add = (xy, z, codigo, desc) => {
      const k = `${Math.round(xy[0] * 1000)}:${Math.round(xy[1] * 1000)}`;
      if (vistos.has(k) || !isFinite(z)) return;
      vistos.add(k); out.push({ n: n++, x: xy[0], y: xy[1], z, codigo, desc, o: codigo.includes("CENTRO") || codigo.includes("EIXO") ? 0 : 1 });
    };
    return { out, add };
  }
  function calcularRotunda() {
    const r = window.ROTUNDAS?.atual?.(); if (!r) return [];
    const g = RG.geometria(r); if (g.erro) return [];
    const { out, add } = juntador(), passo = opR.passo;
    const abs = (p) => [p[0] + r.centro[0], p[1] + r.centro[1]], z = (p) => RG.cota(r, g, p[0], p[1]);
    const ponto = (p, cod, desc) => add(abs(p), z(p), cod, `${cod} ${desc}`.trim());
    const circulo = (R, cod) => { const n = Math.max(8, Math.ceil((2 * Math.PI * R) / passo));
      for (let k = 0; k < n; k++) { const t = (2 * Math.PI * k) / n; ponto([R * Math.cos(t), R * Math.sin(t)], cod, `R${fmt(R, 2)}`); } };
    if (opR.centro) add(abs([0, 0]), +(r.plano?.z0 || 0), "ROT_CENTRO", `ROT_CENTRO ${r.nome}`);
    // as concordâncias primeiro: as tangências com o anel ficam com esse nome (e não como ponta do arco do bordo)
    if (opR.conc) for (const q of g.ramos) for (const [lado, cod, nome] of [["ent", "ROT_CONC_ENT", "entrada"], ["sai", "ROT_CONC_SAI", "saída"]]) {
      const c = q[lado]; if (!c) continue;
      const pts = RG.arcoPontos(c.F, c.R, c.T1, c.T2, passo);
      pts.forEach((p, j) => ponto(p, cod, `ramo ${q.i + 1} ${nome}${j === 0 ? " TANG_RAMO" : j === pts.length - 1 ? " TANG_ANEL" : ""} R${c.R}`));
    }
    if (opR.ext) {
      if (!g.ramos.length) circulo(g.Re, "ROT_BORDO_EXT");
      for (const a of g.arcos) {
        if (a.a1 - a.a0 < 1e-6) continue;
        const m = Math.max(1, Math.ceil(((a.a1 - a.a0) * g.Re) / passo));
        for (let j = 0; j <= m; j++) { const t = a.a0 + ((a.a1 - a.a0) * j) / m; ponto([g.Re * Math.cos(t), g.Re * Math.sin(t)], "ROT_BORDO_EXT", ""); }
      }
    }
    if (opR.ramos) for (const q of g.ramos) { ponto(q.fimE, "ROT_RAMO_FIM", `ramo ${q.i + 1} entrada`); ponto(q.fimS, "ROT_RAMO_FIM", `ramo ${q.i + 1} saída`); }
    if (opR.int) circulo(g.Ri, "ROT_BORDO_INT");
    if (opR.galg) circulo(g.Rg, "ROT_GALGAVEL");
    if (opR.eixo) circulo((g.Re + g.Ri) / 2, "ROT_EIXO");
    if (opR.ilheus) for (const q of g.ramos) if (q.ilheu) q.ilheu.forEach((p) => ponto(p, "ROT_ILHEU", `ramo ${q.i + 1}`));
    return out;
  }
  function calcularLigacao() {
    const a = window.LIGACOES?.analiseAtual?.(); if (!a || a.erro) return [];
    const { out, add } = juntador(), passo = opL.passo;
    a.bracos.forEach((b, i) => {
      const nA = b.pol.indexOf(b.f[1].T2), nB = b.pol.indexOf(b.f[-1].T2), ult = b.pol.length - 1;
      for (const k of [1, -1]) {
        const f = b.f[k], lado = k > 0 ? "esq" : "dir";
        // cotas: na tangência com a principal vem da principal; na da secundária, da secundária; no meio, interpolada
        const z1 = k > 0 ? b.z[0] : b.z[ult], z2 = k > 0 ? b.z[nA] : b.z[nB];
        const ref = IDIOMA.t("braço {n} {lado} R{R}", { n: i + 1, lado, R: f.R });
        if (opL.centros) add(f.C, (z1 + z2) / 2, "LIG_CENTRO", `LIG_CENTRO ${ref}`);
        const pts = opL.arcos ? LG.arco(f.C, f.R, f.T1, f.T2, passo) : [f.T1, f.T2];
        pts.forEach((p, j) => {
          const t = j / (pts.length - 1), ponta1 = j === 0, ponta2 = j === pts.length - 1;
          if (!opL.tang && (ponta1 || ponta2)) return;
          const cod = ponta1 ? "LIG_TANG_PRINC" : ponta2 ? "LIG_TANG_SEC" : "LIG_CONC";
          add(p, z1 + (z2 - z1) * t, cod, `${cod} ${ref}`);
        });
      }
    });
    return out;
  }

  // códigos que a secção tipo da estrada produz (amostra de algumas estacas)
  function codigosDaEstrada(est) {
    const geo = G.diretriz(est.pis, est.pk0); if (geo.erro) return [];
    const ds = Array.from({ length: 21 }, (_, k) => (geo.comprimento * k) / 20);
    const vistos = new Set();
    for (const s of window.SECCAO.seccoesNos(est, ds)) for (const q of s.pontos || []) if (q.codigo && q.codigo !== "EIXO") vistos.add(q.codigo);
    return [...vistos];
  }

  /* ---------------------------------------------------------------- janela */
  function abrirEstrada() {
    const est = window.ESTRADAS?.atual?.(); if (!est) return;
    const codigos = codigosDaEstrada(est);
    // primeira vez (ou outra estrada com outros códigos): todos marcados
    if (!opcoes.codigos || !codigos.some((c) => opcoes.codigos.has(c))) opcoes.codigos = new Set(codigos);
    const geo = G.diretriz(est.pis, est.pk0), pk0 = est.pk0 || 0;
    $("#impl-titulo").innerHTML = `${IDIOMA.t("Pontos de implantação · {nome}", { nome: escapar(est.nome) })}<span style="margin-left:auto"></span><button id="impl-fechar" aria-label="${IDIOMA.t("Fechar")}">✕</button>`;
    $("#impl-corpo").innerHTML = `
      <h4>${IDIOMA.t("Estacas")}</h4>
      <div class="grelha">
        <label class="campo">${IDIOMA.t("Espaçamento em reta (m)")}<input id="impl-reta" value="${opcoes.reta}"></label>
        <label class="campo">${IDIOMA.t("Espaçamento em curva (m)")}<input id="impl-curva" value="${opcoes.curva}"></label>
        <label class="campo">${IDIOMA.t("Do PK")}<input id="impl-de" value="${opcoes.de ?? pk0}"></label>
        <label class="campo">${IDIOMA.t("Ao PK")}<input id="impl-ate" value="${opcoes.ate ?? +(pk0 + geo.comprimento).toFixed(2)}"></label>
      </div>
      <div class="fichas" style="margin-top:8px">
        <label><input type="checkbox" id="impl-eixo" ${opcoes.eixo ? "checked" : ""}> ${IDIOMA.t("Eixo")}</label>
        <label><input type="checkbox" id="impl-not" ${opcoes.notaveis ? "checked" : ""}> ${IDIOMA.t("Pontos notáveis do traçado (TS, SC, CS, ST, TC, CT)")}</label>
        <label><input type="checkbox" id="impl-ras" ${opcoes.rasante ? "checked" : ""}> ${IDIOMA.t("Rasante (PIV, início e fim das concordâncias)")}</label>
      </div>
      <h4>${IDIOMA.t("Linhas da secção tipo")}</h4>
      <div class="fichas">${codigos.length ? codigos.map((c) => `<label><input type="checkbox" data-cod="${escapar(c)}" ${opcoes.codigos.has(c) ? "checked" : ""}> ${escapar(c)}</label>`).join("")
        : `<span class="nota">${IDIOMA.t("Esta estrada ainda não tem secção tipo: só há pontos do eixo.")}</span>`}</div>
      <p class="nota">${IDIOMA.t("Cotas de projeto (pavimento, valetas...); a crista e o pé de talude ficam onde o talude encontra o terreno. Nos troços dentro de rotundas e ligações não há pontos da estrada.")}</p>
      ${htmlComum()}`;
    const ler = () => {
      const r = num($("#impl-reta").value), c = num($("#impl-curva").value);
      opcoes.reta = r > 0 ? r : 20; opcoes.curva = c > 0 ? c : 10;
      const de = num($("#impl-de").value), ate = num($("#impl-ate").value);
      opcoes.de = isFinite(de) ? de : null; opcoes.ate = isFinite(ate) ? ate : null;
      opcoes.eixo = $("#impl-eixo").checked; opcoes.notaveis = $("#impl-not").checked; opcoes.rasante = $("#impl-ras").checked;
      lerComum();
      opcoes.codigos = new Set([...modal.querySelectorAll("[data-cod]:checked")].map((x) => x.dataset.cod));
      atualizar();
    };
    ligarComum(ler);
    $("#impl-reta").focus();
  }
  function htmlComum() {
    return `<h4>${IDIOMA.t("Numeração e formato")}</h4>
      <div class="grelha">
        <label class="campo">${IDIOMA.t("Prefixo")}<input id="impl-pref" value="${escapar(opcoes.prefixo)}" placeholder="${IDIOMA.t("ex.: E1-")}"></label>
        <label class="campo">${IDIOMA.t("Primeiro número")}<input id="impl-ini" value="${opcoes.inicio}"></label>
        <label class="campo">${IDIOMA.t("Formato do CSV")}<select id="impl-fmt"><option ${opcoes.formato === "PENZD" ? "selected" : ""}>${"PENZD"}</option><option ${opcoes.formato === "PNEZD" ? "selected" : ""}>${"PNEZD"}</option></select></label>
      </div>
      <h4 id="impl-conta">${IDIOMA.t("Pontos")}</h4>
      <div class="previa"><table><thead><tr><th>P</th><th class="n">E</th><th class="n">N</th><th class="n">Z</th><th>${IDIOMA.t("Descrição")}</th></tr></thead><tbody id="impl-tab"></tbody></table></div>
      <div class="acoes"><button class="principal" id="impl-csv">${IDIOMA.t("Descarregar CSV")}</button><button id="impl-dxf">${IDIOMA.t("Exportar DXF")}</button>
        <label class="nota" style="margin-left:auto;display:flex;gap:5px;align-items:center"><input type="checkbox" id="impl-mapa" checked> ${IDIOMA.t("Mostrar no mapa")}</label></div>`;
  }
  function lerComum() {
    opcoes.prefixo = $("#impl-pref").value.trim(); opcoes.inicio = Math.max(0, parseInt($("#impl-ini").value, 10) || 1);
    opcoes.formato = $("#impl-fmt").value;
  }
  function ligarComum(ler) {
    modal.querySelectorAll("#impl-corpo input, #impl-corpo select").forEach((x) => { if (x.id !== "impl-mapa") x.onchange = ler; });
    $("#impl-mapa").onchange = (e) => { visivel = e.target.checked; desenhar(); };
    $("#impl-fechar").onclick = fechar;
    $("#impl-csv").onclick = csv;
    $("#impl-dxf").onclick = dxf;
    modal.hidden = false; visivel = true;
    atualizar();
  }
  function titulo(t) { $("#impl-titulo").innerHTML = `${IDIOMA.t("Pontos de implantação · {nome}", { nome: escapar(t) })}<span style="margin-left:auto"></span><button id="impl-fechar" aria-label="${IDIOMA.t("Fechar")}">✕</button>`; }
  function abrirRotunda() {
    const r = window.ROTUNDAS?.atual?.(); if (!r) return;
    titulo(r.nome);
    const caixa = (k, rot) => `<label><input type="checkbox" data-r="${k}" ${opR[k] ? "checked" : ""}> ${rot}</label>`;
    $("#impl-corpo").innerHTML = `
      <h4>${IDIOMA.t("Pontos")}</h4>
      <div class="grelha"><label class="campo">${IDIOMA.t("Espaçamento nos bordos e arcos (m)")}<input id="impl-passo" value="${opR.passo}"></label></div>
      <div class="fichas" style="margin-top:8px">
        ${caixa("centro", IDIOMA.t("Centro"))}${caixa("ext", IDIOMA.t("Bordo exterior (entre ramos)"))}${caixa("conc", IDIOMA.t("Concordâncias dos ramos (com as tangências)"))}
        ${caixa("ramos", IDIOMA.t("Fim dos ramos"))}${caixa("int", IDIOMA.t("Bordo interior do anel"))}${caixa("galg", IDIOMA.t("Limite da galgável / ilha"))}
        ${caixa("eixo", IDIOMA.t("Eixo do anel"))}${caixa("ilheus", IDIOMA.t("Ilhéus"))}
      </div>
      <p class="nota">${IDIOMA.t("Cotas do pavimento (plano da rotunda com a inclinação transversal); o centro fica à cota do plano. Nas concordâncias, TANG_RAMO é a tangência com o bordo do ramo e TANG_ANEL com o bordo do anel.")}</p>
      ${htmlComum()}`;
    ligarComum(() => {
      const v = num($("#impl-passo").value); opR.passo = v > 0 ? v : 5;
      modal.querySelectorAll("[data-r]").forEach((x) => { opR[x.dataset.r] = x.checked; });
      lerComum(); atualizar();
    });
  }
  function abrirLigacao() {
    const l = window.LIGACOES?.atual?.(); if (!l) return;
    titulo(l.nome);
    const caixa = (k, rot) => `<label><input type="checkbox" data-l="${k}" ${opL[k] ? "checked" : ""}> ${rot}</label>`;
    $("#impl-corpo").innerHTML = `
      <h4>${IDIOMA.t("Pontos")}</h4>
      <div class="grelha"><label class="campo">${IDIOMA.t("Espaçamento ao longo dos arcos (m)")}<input id="impl-passo" value="${opL.passo}"></label></div>
      <div class="fichas" style="margin-top:8px">
        ${caixa("tang", IDIOMA.t("Tangências (no bordo da principal e da secundária)"))}${caixa("arcos", IDIOMA.t("Pontos ao longo dos arcos"))}${caixa("centros", IDIOMA.t("Centros dos arcos"))}
      </div>
      <p class="nota">${IDIOMA.t("LIG_TANG_PRINC fica no bordo da estrada principal, LIG_TANG_SEC no bordo da secundária. As cotas vêm das duas estradas e, ao longo do arco, passam de uma para a outra. Os centros (com o raio na descrição) ajudam a implantar com fita.")}</p>
      ${htmlComum()}`;
    ligarComum(() => {
      const v = num($("#impl-passo").value); opL.passo = v > 0 ? v : 2;
      modal.querySelectorAll("[data-l]").forEach((x) => { opL[x.dataset.l] = x.checked; });
      lerComum(); atualizar();
    });
  }
  function abrir(qual = "estrada") {
    fonte = qual;
    if (qual === "rotunda") abrirRotunda(); else if (qual === "ligacao") abrirLigacao(); else abrirEstrada();
  }
  function fechar() { modal.hidden = true; }
  const nome = (p) => `${opcoes.prefixo}${p.n}`;
  function atualizar() {
    pontos = fonte === "rotunda" ? calcularRotunda() : fonte === "ligacao" ? calcularLigacao() : calcular();
    $("#impl-conta").textContent = IDIOMA.t("{n} pontos", { n: pontos.length });
    const mostra = pontos.slice(0, 300);
    $("#impl-tab").innerHTML = mostra.map((p) => `<tr><td>${escapar(nome(p))}</td><td class="n">${(p.x + S.ox).toFixed(3)}</td><td class="n">${(p.y + S.oy).toFixed(3)}</td>
      <td class="n">${p.z.toFixed(3)}</td><td>${escapar(p.desc)}</td></tr>`).join("") +
      (pontos.length > mostra.length ? `<tr><td colspan="5" class="nota">${IDIOMA.t("… e mais {n} (vão todos no ficheiro).", { n: pontos.length - mostra.length })}</td></tr>` : "");
    desenhar();
  }

  /* ---------------------------------------------------------------- exportar */
  const nomeFonte = () => (fonte === "rotunda" ? window.ROTUNDAS.atual() : fonte === "ligacao" ? window.LIGACOES.atual() : window.ESTRADAS.atual())?.nome || fonte;
  function csv() {
    if (!pontos.length) return;
    const linhas = pontos.map((p) => {
      const e = (p.x + S.ox).toFixed(3), n = (p.y + S.oy).toFixed(3);
      return [nome(p), ...(opcoes.formato === "PNEZD" ? [n, e] : [e, n]), p.z.toFixed(3), p.desc.replace(/,/g, " ")].join(",");
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([linhas.join("\r\n") + "\r\n"], { type: "text/csv" }));
    a.download = `${S.nome || "obra"}_${nomeFonte()}_implantacao_${opcoes.formato}.csv`.replace(/[^\w\-. ]+/g, "_");
    a.click(); URL.revokeObjectURL(a.href);
    mensagem(IDIOMA.t("{pontos} pontos de implantação exportados em {formato} (separados por vírgula, cotas de projeto).", { pontos: pontos.length, formato: opcoes.formato }));
  }
  async function dxf() {
    if (!pontos.length) return;
    const entidades = pontos.map((p) => ({ tipo: "ponto", camada: "IMPL_" + p.codigo, p: [p.x + S.ox, p.y + S.oy, p.z], rotulo: nome(p) }));
    try {
      const r = await pedir("/api/topo/geometria-dxf", { ...CTX, nome: `${nomeFonte()}_implantacao`, entidades });
      mensagem(IDIOMA.t("Guardado {arquivo}: {pontos} pontos 3D com número e cota, uma camada por código. Use \"Abrir pasta\".", { arquivo: r.arquivo, pontos: pontos.length }));
    } catch (e) { mensagem(IDIOMA.t("Não foi possível exportar: ") + e.message, "erro"); }
  }

  /* ---------------------------------------------------------------- no mapa */
  const desenharAnterior = window.desenharRotundas;
  window.desenharRotundas = (traco) => {
    if (desenharAnterior) desenharAnterior(traco);
    if (!visivel || !pontos.length) return;
    ctx.save(); ctx.lineWidth = 1.2; ctx.font = "11px Segoe UI, Arial"; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
    for (const p of pontos) {
      const [x, y] = paraEcra(p.x, p.y);
      ctx.strokeStyle = p.o === 0 ? "#f2c200" : "#7FB8FF";
      ctx.beginPath(); ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4); ctx.moveTo(x - 4, y + 4); ctx.lineTo(x + 4, y - 4); ctx.stroke();
      if (S.cam.esc > 2.5) { ctx.fillStyle = "#e6e8ea"; ctx.fillText(nome(p), x + 5, y - 3); }
    }
    ctx.restore();
  };
  $("#perfil-fechar").addEventListener("click", () => { visivel = false; pontos = []; });

  window.IMPLANTACAO = { abrir };
})();
