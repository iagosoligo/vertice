// topo_relatorio.js — Relatório da análise (separador Análise → "Relatório (HTML / PDF)")
//   - cabeçalho: projeto, superfície e referência, data
//   - planta tal como está no ecrã (com o mapa de corte e aterro, se estiver ligado)
//   - volumes pela malha (se calculados)
//   - cada perfil (o aberto e todos os guardados): longitudinal, volumes pelas transversais (áreas médias)
//     e as transversais desenhadas em pequeno (corte a vermelho, aterro a azul)
// Os perfis recalculam-se com a superfície e a referência escolhidas na Análise; no fim volta o perfil que estava aberto.
(function () {
  "use strict";
  const AN = window.ANALISE, A = AN.A;
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const n2 = (v) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const n3 = (v) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const quadro = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  function planta() {
    const cv = document.getElementById("cv"), area = cv.parentElement, r0 = cv.getBoundingClientRect();
    const out = document.createElement("canvas"); out.width = cv.width; out.height = cv.height;
    const g = out.getContext("2d"); g.fillStyle = "#12161a"; g.fillRect(0, 0, out.width, out.height);
    for (const c of area.querySelectorAll("canvas")) { const r = c.getBoundingClientRect(); if (!r.width || c.closest("#painel-perfil")) continue;   // só o mapa
      try { g.drawImage(c, (r.left - r0.left) * out.width / r0.width, (r.top - r0.top) * out.height / r0.height, r.width * out.width / r0.width, r.height * out.height / r0.height); } catch (e) {} }
    return out.toDataURL("image/png");
  }
  const cota = (serie, d) => {
    for (let i = 1; i < (serie || []).length; i++) { const a = serie[i - 1], b = serie[i]; if (!a || !b) continue;
      if (d >= a[0] && d <= b[0]) return b[0] === a[0] ? a[1] : a[1] + (d - a[0]) / (b[0] - a[0]) * (b[1] - a[1]); }
    return NaN;
  };
  // transversal em pequeno (SVG): superfície a escuro, referência a azul, corte e aterro preenchidos
  function svgTransversal(t, pk0) {
    const W = t.esq + t.dir, L = 260, H = 150, ml = 6, mr = 6, mt = 22, mb = 24;
    const zs = [...(t.serieAtual || []), ...(t.serieRef || [])].filter(Boolean).map((p) => p[1]).filter((z) => z === z);
    if (!zs.length || !(W > 0)) return "";
    let z0 = Math.min(...zs), z1 = Math.max(...zs); const pad = Math.max(0.1, (z1 - z0) * 0.15); z0 -= pad; z1 += pad;
    const X = (d) => ml + (d / W) * (L - ml - mr), Y = (z) => mt + (1 - (z - z0) / (z1 - z0)) * (H - mt - mb);
    const m = 140, partes = [];
    for (let k = 0; k < m; k++) {
      const d0 = (k / m) * W, d1 = ((k + 1) / m) * W;
      const a0 = cota(t.serieAtual, d0), a1 = cota(t.serieAtual, d1), r0 = cota(t.serieRef, d0), r1 = cota(t.serieRef, d1);
      if ([a0, a1, r0, r1].some((v) => v !== v)) continue;
      const dif = (a0 - r0 + a1 - r1) / 2 * (A.inverter ? -1 : 1); if (Math.abs(dif) < 1e-4) continue;   // mesmo sentido dos volumes
      partes.push(`<polygon points="${X(d0)},${Y(a0)} ${X(d1)},${Y(a1)} ${X(d1)},${Y(r1)} ${X(d0)},${Y(r0)}" fill="${dif > 0 ? "rgba(21,101,192,.32)" : "rgba(198,40,40,.32)"}"/>`);
    }
    const linha = (s, cor, tr) => (s || []).reduce((acc, p) => { if (!p) { acc.push([]); return acc; } acc[acc.length - 1].push(`${X(p[0])},${Y(p[1])}`); return acc; }, [[]])
      .filter((q) => q.length > 1).map((q) => `<polyline points="${q.join(" ")}" fill="none" stroke="${cor}" stroke-width="1.4" ${tr ? 'stroke-dasharray="4 3"' : ""}/>`).join("");
    const a = t.areasRef;
    return `<figure><svg viewBox="0 0 ${L} ${H}" width="${L}" height="${H}" role="img" aria-label="${IDIOMA.t("Transversal PK {n}", { n: esc(AN.pk(t.pk + pk0)) })}">
      <rect x="0" y="0" width="${L}" height="${H}" fill="#fff"/>
      <line x1="${X(t.esq)}" y1="${mt - 4}" x2="${X(t.esq)}" y2="${H - mb + 2}" stroke="#999" stroke-dasharray="2 3"/>
      ${partes.join("")}${linha(t.serieRef, "#1565c0", true)}${linha(t.serieAtual, "#222", false)}
      <text x="${ml}" y="14" font-size="11" font-weight="600">${IDIOMA.t("PK {n}", { n: esc(AN.pk(t.pk + pk0)) })}</text>
      <text x="${L - mr}" y="14" font-size="9" text-anchor="end" fill="#777">${n2(z0 + pad)} a ${n2(z1 - pad)}</text>
      ${a ? `<text x="${ml}" y="${H - 7}" font-size="10"><tspan fill="#c62828">${IDIOMA.t("corte {corte} m²", { corte: n2(a.corte) })}</tspan>  <tspan fill="#1565c0">${IDIOMA.t("aterro {aterro} m²", { aterro: n2(a.aterro) })}</tspan></text>`
          : `<text x="${ml}" y="${H - 7}" font-size="10" fill="#999">${IDIOMA.t("fora de uma das superfícies")}</text>`}
    </svg></figure>`;
  }

  async function gerar() {
    const projeto = document.getElementById("contexto")?.textContent || "";
    const base = document.querySelector("#base-sel option:checked")?.textContent || "", ref = A.ref ? AN.nomeReferencia() : "";
    const imgPlanta = planta();
    const malha = [...document.querySelectorAll("#vol-res dt")].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent || ""]);
    // o perfil aberto (se não estiver guardado) e todos os guardados; as estradas têm o seu próprio relatório (DXF)
    const aberto = A.perfil && !A.perfil.estrada ? { ...A.perfil } : null;
    if (aberto) AN.lerOpcoesTransversais(aberto);
    const lista = [...(aberto && !A.perfis.some((q) => q.id === aberto.id) ? [{ ...aberto, nome: aberto.nome || IDIOMA.t("Perfil aberto (não guardado)"), _aberto: true }] : []), ...A.perfis];
    if (!lista.length && !malha.length) { mensagem(IDIOMA.t("Calcule os volumes ou desenhe um perfil antes de fazer o relatório."), true); return; }
    mensagem(IDIOMA.t("A preparar o relatório…"));
    const perfis = [];
    for (const q of lista) {
      A.perfil = { ...structuredClone(q), vista: -1, _semGravar: true };   // não regrava enquanto percorre
      AN.calcularPerfil(); A.perfil.vista = -1; AN.desenharPerfil(); await quadro();
      const P = A.perfil;
      perfis.push({ nome: q.nome, pk0: q.pk0 || 0, info: document.getElementById("perfil-info")?.textContent || "", img: document.getElementById("cv-perfil").toDataURL("image/png"),
                    vol: P.volTransv, transv: (P.transv || []).map((t) => ({ pk: t.pk, esq: t.esq, dir: t.dir, serieAtual: t.serieAtual, serieRef: t.serieRef, areasRef: t.areasRef })) });
    }
    // volta ao que estava
    if (aberto) { A.perfil = { ...aberto, vista: aberto.vista ?? -1 }; delete A.perfil._semGravar; AN.mostrarOpcoesTransversais(A.perfil); AN.calcularPerfil(); }
    else { A.perfil = null; document.getElementById("painel-perfil").hidden = true; desenhar(); }

    const resumo = perfis.filter((p) => p.vol).map((p) => { const u = p.vol.at(-1);
      return `<tr><td>${esc(p.nome)}</td><td>${p.vol.length}</td><td class="c">${n2(u.vol_corte)}</td><td class="a">${n2(u.vol_aterro)}</td><td>${n2(u.vol_aterro - u.vol_corte)}</td></tr>`; }).join("");
    const secPerfis = perfis.map((p, i) => `
      <section class="perfil">
        <h2>${i + 1}. ${esc(p.nome)}</h2>
        <p class="sub">${esc(p.info)}</p>
        <img src="${p.img}" alt="${IDIOMA.t("Perfil longitudinal {nome}", { nome: esc(p.nome) })}">
        ${p.vol ? `<h3>${IDIOMA.t("Volumes pelas transversais (método das áreas médias)")}</h3>
          <table class="vol"><thead><tr><th>${IDIOMA.t("PK")}</th><th>${IDIOMA.t("Área de corte (m²)")}</th><th>${IDIOMA.t("Área de aterro (m²)")}</th><th>${IDIOMA.t("Corte acumulado (m³)")}</th><th>${IDIOMA.t("Aterro acumulado (m³)")}</th></tr></thead><tbody>
          ${p.vol.map((v) => `<tr><td>${esc(AN.pk(v.pk + p.pk0))}</td><td>${n3(v.corte)}</td><td>${n3(v.aterro)}</td><td class="c">${n2(v.vol_corte)}</td><td class="a">${n2(v.vol_aterro)}</td></tr>`).join("")}
          </tbody></table>`
          : `<p class="sub">${p.transv.length ? IDIOMA.t("Sem referência: escolha “Comparar com” na Análise para ter as áreas e os volumes.") : IDIOMA.t("Sem transversais: ligue “Transversais a cada” no painel do perfil e guarde-o.")}</p>`}
        ${p.transv.length ? `<h3>${IDIOMA.t("Transversais")}</h3><div class="grelha">${p.transv.map((t) => svgTransversal(t, p.pk0)).join("")}</div>` : ""}
      </section>`).join("");
    const html = `<!doctype html><html lang="${IDIOMA.atual}"><head><meta charset="utf-8"><title>${IDIOMA.t("Relatório · {projeto}", { projeto: esc(projeto) })}</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;margin:28px;color:#1c2126}h1{font-size:22px;margin:0 0 4px}
h2{font-size:16px;margin:26px 0 6px;border-bottom:2px solid #f2c200;padding-bottom:3px}h3{font-size:13px;margin:14px 0 6px;color:#444}
p.sub{color:#555;margin:0 0 6px;font-size:13px}img{max-width:100%;border:1px solid #ccc;border-radius:4px}
table{border-collapse:collapse;font-size:12px}th,td{border-bottom:1px solid #ddd;padding:4px 10px;text-align:right}th{background:#f4f4f4}
td:first-child,th:first-child{text-align:left}.c{color:#c62828}.a{color:#1565c0}
.grelha{display:grid;grid-template-columns:repeat(auto-fill,minmax(262px,1fr));gap:8px}figure{margin:0;border:1px solid #ddd;border-radius:4px;overflow:hidden}
.legenda span{display:inline-block;width:12px;height:10px;margin:0 4px 0 12px;vertical-align:middle}
@media print{body{margin:10mm}section.perfil{break-before:page}figure{break-inside:avoid}h2,h3{break-after:avoid}}</style></head><body>
<h1>${IDIOMA.t("Relatório de volumes e perfis")}</h1>
<p class="sub">${esc(projeto)} · ${new Date().toLocaleString(IDIOMA.locale)}</p>
<p class="sub">${IDIOMA.t("Superfície:")} <b>${esc(base)}</b>${ref ? " · " + IDIOMA.t("comparada com: <b>{ref}</b>", { ref: esc(ref) }) + ` · ${esc(AN.textoSentido())}` : ""}</p>
<p class="sub legenda">${IDIOMA.t("Nas transversais:")} <span style="background:#222;height:2px"></span>${IDIOMA.t("superfície")} <span style="border-top:2px dashed #1565c0;height:0"></span>${IDIOMA.t("referência")}
  <span style="background:rgba(198,40,40,.32)"></span>${IDIOMA.t("corte")} <span style="background:rgba(21,101,192,.32)"></span>${IDIOMA.t("aterro")}</p>
${malha.length ? `<h2>${IDIOMA.t("Volumes pela malha")}</h2><table>${malha.map(([k, v]) => `<tr><td class="${/^Corte/.test(k) ? "c" : /^Aterro/.test(k) ? "a" : ""}">${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table>` : ""}
${resumo ? `<h2>${IDIOMA.t("Volumes pelas transversais")}</h2><table><thead><tr><th>${IDIOMA.t("Perfil")}</th><th>${IDIOMA.t("Transversais")}</th><th>${IDIOMA.t("Corte (m³)")}</th><th>${IDIOMA.t("Aterro (m³)")}</th><th>${IDIOMA.t("Saldo (m³)")}</th></tr></thead><tbody>${resumo}</tbody></table>` : ""}
<h2>${IDIOMA.t("Planta")}</h2><img src="${imgPlanta}" alt="Planta">
${secPerfis}
<p class="sub" style="margin-top:24px">${IDIOMA.t("Vértice · para PDF: Ctrl+P → Guardar como PDF")}</p></body></html>`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    a.download = `relatorio_${(projeto.replace(/^Projeto\s*/, "") || "obra").replace(/[^\w\-]+/g, "_")}.html`; a.click(); URL.revokeObjectURL(a.href);
    mensagem(perfis.length === 1 ? IDIOMA.t("Relatório gravado com 1 perfil. Abra-o no browser e use Ctrl+P → Guardar como PDF.") : IDIOMA.t("Relatório gravado com {n} perfis. Abra-o no browser e use Ctrl+P → Guardar como PDF.", { n: perfis.length }));
  }
  document.getElementById("btn-relatorio")?.addEventListener("click", () => gerar().catch((e) => mensagem(IDIOMA.t("Não foi possível fazer o relatório: ") + e.message, "erro")));
})();
