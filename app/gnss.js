// gnss.js — Separador GNSS (gnss.html): sessões RINEX do projeto, cabeçalho, estações RBMC/ReNEP mais próximas
// no mapa (gnss_mapa.js) e descargas das estações, efemérides e ANTEX para a janela da sessão (gnss.py).
// Fases 1 e 2a do desenho docs/superpowers/specs/2026-12-09-gnss-design.md (2a: processar a base, antes × depois, relatório; 2b: PPP).
// Verificação (gnss_verificar.py: antena parada?, períodos parados, falhas; gráfico), opções de processamento por sessão
// (gnss_opcoes.py; "Automático" por omissão), convergência do PPP e comparação com o IBGE-PPP escrito à mão.
// Fase 3: sessões de rover (papel "rover" + base_id) calculadas contra a base (gnss_rover.py); a base escolhe que
// coordenada dá aos rovers (auto, triangulação, PPP, IBGE-PPP) e mostra a tabela dos pontos.
// Fase 4: levantamentos RTK (CSV da coletora) transladados pela base corrigida (gnss_rtk.py) e os pontos finais com as
// saídas: CSV/TXT, pontos do projeto, SIGEF (gnss_saidas.py). E.atual pode ser "rtk:<id>" ou "saidas".
// Gráfico satélites × tempo (gnss_satelites.py): sinal por cor, saltos de ciclo; arrastar numa linha corta esse
// satélite nesse período, clicar no nome tira-o todo, clicar num corte desfaz (opcoes.cortes; aplicam-se ao processar).
// Expõe window.GNSS (estado, recarregar, selecionar).
(function () {
  "use strict";
  const PROJETO = new URLSearchParams(location.search).get("projeto");
  const E = { sessoes: [], rtk: [], pontos: [], finais: new Set(), ensaios: {}, mapas: {}, ferramentas: {}, atual: null, ocupado: false, opcoesAbertas: false };
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let mapa = null;

  async function pedir(url, corpo) {
    const r = await fetch(url, corpo === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.erro || `Erro ${r.status}`); e.dados = d; throw e; }
    return d;
  }

  function aviso(texto, tipo = "") {
    const d = document.createElement("div");
    d.className = tipo;
    d.textContent = texto;
    $("avisos").appendChild(d);
    setTimeout(() => d.remove(), tipo === "erro" ? 9000 : 4000);
  }

  function gms(graus, casas = 5) {
    const sinal = graus < 0 ? "-" : "";
    const tot = Math.round(Math.abs(graus) * 3600 * 10 ** casas) / 10 ** casas;
    const g = Math.floor(tot / 3600), m = Math.floor((tot - g * 3600) / 60), s = tot - g * 3600 - m * 60;
    return `${sinal}${g}°${String(m).padStart(2, "0")}'${IDIOMA.num(s, casas).padStart(3 + casas, "0")}"`;
  }
  const num = (v, c = 3) => (v == null ? "—" : IDIOMA.num(Number(v), c));
  const hora = (iso) => (iso ? iso.replace("T", " ") : "—");
  function duracao(c) {
    if (!c.inicio || !c.fim) return "—";
    const min = Math.round((new Date(c.fim + "Z") - new Date(c.inicio + "Z")) / 60000), h = Math.floor(min / 60), m = min % 60;
    return h ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
  }
  const sessaoPorId = (id) => E.sessoes.find((s) => s.id === id) || null;
  const sessao = () => E.sessoes.find((s) => s.id === E.atual) || null;
  const roversDe = (b) => E.sessoes.filter((s) => s.papel === "rover" && s.base_id === b.id)
    .sort((a, b2) => String(a.cabecalho?.inicio || "").localeCompare(String(b2.cabecalho?.inicio || "")));

  /* ---------------------------------------------------------------- preparação deste computador (gnss_preparar.py) */
  function faixaPreparar() {
    const f = E.ferramentas || {}, faixa = $("faixa-preparar"), p = E.preparacao;
    const nomes = { rnx2rtkp: "RTKLIB", crx2rnx: "crx2rnx", antex: IDIOMA.t("antenas (ANTEX, cerca de 60 MB)"), rbmc: IDIOMA.t("estações da RBMC"), vemos: IDIOMA.t("velocidades (VEMOS)"), geoide: IDIOMA.t("modelos de geoide") };
    const falta = Object.keys(nomes).filter((k) => !f[k]);
    faixa.hidden = !falta.length;
    if (!falta.length) { faixa.innerHTML = ""; return; }
    if (!p) { preparar(); return; }
    const lista = falta.map((k) => nomes[k]).join(", ");
    faixa.innerHTML = p.curso
      ? esc(IDIOMA.t("A descarregar o que falta para o GNSS: {lista}. É só na primeira vez e pode demorar alguns minutos.", { lista }))
      : `${esc(IDIOMA.t("Não foi possível descarregar: {lista}. Confirme a ligação à internet.", { lista }))}
        ${Object.values(p.erros || {}).length ? `<div class="tenue">${esc(Object.values(p.erros).join(" · "))}</div>` : ""}
        <div class="botoes"><button id="btn-preparar">${IDIOMA.t("Tentar de novo")}</button></div>`;
    $("btn-preparar")?.addEventListener("click", preparar);
  }

  // só o que falta, sem perguntar: a página usa-se na mesma enquanto descarrega
  async function preparar() {
    E.preparacao = { curso: true };
    faixaPreparar();
    try {
      const r = await pedir("/api/gnss/preparar", {});
      E.preparacao = { erros: r.erros };
    } catch (e) { E.preparacao = { erros: { geral: e.message } }; }
    await carregar(true);
    faixaPreparar();
  }

  /* ---------------------------------------------------------------- lista da esquerda */
  function desenharLista() {
    faixaPreparar();
    const item = (s) => {
      const c = s.cabecalho || {}, rv = s.papel === "rover";
      const estado = rv ? (s.rover ? (s.rover.solucao === "dgps" ? " · ✗" : s.rover.q === 1 ? " · ✓" : " · ~") : s.rover_erro ? " · ✗" : "") : "";
      return `<div class="sessao${s.id === E.atual ? " atual" : ""}${rv ? " rover" : ""}" data-id="${esc(s.id)}">
        <b>${rv ? "↳ " : ""}${esc(s.nome)}</b><span class="tenue">${rv ? IDIOMA.t("rover") + " · " : ""}${esc(rv ? hms(c.inicio) : (c.inicio || "").slice(0, 10))} · ${esc(duracao(c))}${c.avisos?.length ? " · ⚠" : ""}${estado}${E.finais.has(s.id) ? " · " + IDIOMA.t("órbitas finais disponíveis") : ""}</span></div>`;
    };
    const bases = E.sessoes.filter((s) => s.papel !== "rover");
    const soltos = E.sessoes.filter((s) => s.papel === "rover" && !bases.some((b) => b.id === s.base_id));
    $("lista-sessoes").innerHTML = E.sessoes.length
      ? bases.map((b) => item(b) + roversDe(b).map(item).join("")).join("") + soltos.map(item).join("")
      : `<p class="suave">${IDIOMA.t("Ainda não há sessões. Importe o RINEX da base.")}</p>`;
    $("lista-rtk").innerHTML = E.rtk.map((r) => {
      const n = r.grupos.reduce((a, g) => a + g.pontos.length, 0), sem = r.grupos.some((g) => !g.delta);
      return `<div class="sessao${E.atual === "rtk:" + r.id ? " atual" : ""}" data-id="rtk:${esc(r.id)}"><b>${esc(r.nome)}</b>
        <span class="tenue">${IDIOMA.t("{n} pontos RTK", { n })}${sem ? " · ⚠" : ""}</span></div>`;
    }).join("");
    $("btn-saidas").classList.toggle("principal", E.atual === "saidas");
    $("btn-todas").hidden = bases.length < 2;
    $("btn-rede").hidden = bases.length < 2;
    $("btn-rede").classList.toggle("principal", E.atual === "rede");
  }

  /* ---------------------------------------------------------------- painel da direita */
  function desenharPainel() {
    const dsat = $("sat-doca-el"); if (dsat) dsat.hidden = true;     // a doca dos satélites volta a abrir-se em ligarSatelites
    const s = sessao(), el = $("painel");
    if (String(E.atual).startsWith("rtk:")) { painelRtk(el); return; }
    if (E.atual === "saidas") { painelSaidas(el); return; }
    if (E.atual === "rede") { painelRede(el); return; }
    if (!s && !E.sessoes.length) {
      el.innerHTML = `<section><h2>${IDIOMA.t("Por onde começar")}</h2><ol style="margin:0;padding-left:20px;line-height:1.6">
        <li>${IDIOMA.t("Importe o RINEX da base (e dos pontos do rover, se os houver), à esquerda.")}</li>
        <li>${IDIOMA.t("Escolha a sessão e as estações de referência, e processe a base.")}</li>
        <li>${IDIOMA.t("Importe os pontos RTK da coletora, para os levar para a base corrigida.")}</li>
        <li>${IDIOMA.t("Em Pontos finais, envie tudo para o projeto.")}</li></ol></section>`; return;
    }
    if (!s) { el.innerHTML = `<section><p class="suave">${IDIOMA.t("Escolha ou importe uma sessão.")}</p></section>`; return; }
    const c = s.cabecalho || {}, marcadas = new Set((s.estacoes || []).map((e) => `${e.rede}:${e.codigo}`));
    const desc = s.descargas || [];
    el.innerHTML = `
      <section>
        <h2>${IDIOMA.t("Sessão")} <span class="folga"></span><button id="btn-apagar" class="fantasma" title="${IDIOMA.t("Apagar a sessão (e a cópia do RINEX no projeto)")}">${IDIOMA.t("Apagar")}</button></h2>
        <label class="campo">${IDIOMA.t("Nome")}<input id="s-nome" value="${esc(s.nome)}"></label>
        ${blocoPapel(s)}
        ${(c.avisos || []).map((a) => `<div class="alerta">⚠ ${esc(a)}</div>`).join("")}
        <table class="dados">
          <tr><th>${IDIOMA.t("Ficheiro")}</th><td>${esc(s.ficheiro.replace(/^brutos\//, ""))}</td></tr>
          <tr><th>${IDIOMA.t("Marcador")}</th><td>${esc(c.marcador || "—")}</td></tr>
          <tr><th>${IDIOMA.t("Recetor")}</th><td>${esc(c.recetor || "—")}</td></tr>
          <tr><th>${IDIOMA.t("Antena")}</th><td>${esc(c.antena || "—")}</td></tr>
          <tr><th>${IDIOMA.t("Altura da antena (m)")}</th><td><input id="s-altura" type="number" step="0.001" value="${s.altura_antena ?? ""}"></td></tr>
          <tr><th>${IDIOMA.t("Início (GPS)")}</th><td>${esc(hora(c.inicio))}</td></tr>
          <tr><th>${IDIOMA.t("Fim (GPS)")}</th><td>${esc(hora(c.fim))}</td></tr>
          <tr><th>${IDIOMA.t("Duração")}</th><td>${esc(duracao(c))}</td></tr>
          <tr><th>${IDIOMA.t("Intervalo")}</th><td>${c.intervalo ? esc(c.intervalo) + " s" : "—"}${c.n_epocas != null ? " · " + IDIOMA.t("{n} épocas", { n: c.n_epocas }) : ""}</td></tr>
          <tr><th>${IDIOMA.t("Sistemas")}</th><td>${esc((c.sistemas || []).join(" ") || "—")}</td></tr>
          <tr><th>${IDIOMA.t("RINEX")}</th><td>${esc(c.versao ?? "—")}</td></tr>
          <tr><th>${IDIOMA.t("Latitude")}</th><td>${c.lat != null ? esc(gms(c.lat)) : "—"}</td></tr>
          <tr><th>${IDIOMA.t("Longitude")}</th><td>${c.lon != null ? esc(gms(c.lon)) : "—"}</td></tr>
          <tr><th>${IDIOMA.t("Alt. elipsoidal")}</th><td>${c.h != null ? num(c.h) + " m" : "—"}</td></tr>
        </table>
        <p class="tenue">${IDIOMA.t("Posição aproximada do cabeçalho do RINEX (não processada).")}</p>
      </section>
      ${blocoVerificacao(s)}
      ${blocoSatelites(s)}
      ${s.papel === "rover" ? blocoOpcoes(s) + blocoRover(s) : `${blocoFixa(s)}<section>
        <h2>${IDIOMA.t("Estações de referência")}</h2>
        ${(s.proximas || []).length ? `<table class="dados estacoes">${s.proximas.map((e) => `
          <tr><td><input type="checkbox" data-est="${esc(e.rede)}:${esc(e.codigo)}" ${marcadas.has(`${e.rede}:${e.codigo}`) ? "checked" : ""}></td>
          <td><b>${esc(e.codigo)}</b> <span class="rede ${esc(e.rede)}">${esc(e.rede)}</span><br><span class="tenue">${esc(e.cidade || e.nome || "")}${e.uf ? "/" + esc(e.uf) : ""}</span></td>
          <td class="num">${IDIOMA.t("{dist_km} km", { dist_km: num(e.dist_km, 1) })}</td></tr>`).join("")}</table>`
          : `<p class="suave">${c.lat == null ? IDIOMA.t("Sem posição aproximada no RINEX: não há sugestões.") : IDIOMA.t("Nenhuma estação RBMC/ReNEP a menos de 500 km.")}</p>`}
        <div class="botoes"><button id="btn-descarregar" class="principal" ${E.ocupado ? "disabled" : ""}>${E.ocupado === "descarregar" ? IDIOMA.t("A descarregar…") : IDIOMA.t("Descarregar")}</button></div>
        <p class="tenue">${IDIOMA.t("Descarrega as estações marcadas para a janela da sessão (com 10 min de folga), as efemérides transmitidas do IGS e o ANTEX.")}</p>
      </section>
      ${desc.length ? `<section><h2>${IDIOMA.t("Descargas")}</h2><table class="dados">${desc.map((d) => `
        <tr><td>${d.estado === "ok" ? "✓" : "✗"}</td><td>${esc(d.nome)}<br><span class="tenue">${esc(d.tipo === "estacao" ? `${d.rede} ${d.codigo}` : d.tipo)}${d.erro ? " — " + esc(d.erro) : ""}</span></td></tr>`).join("")}</table></section>` : ""}
      ${blocoOpcoes(s)}
      ${blocoBase(s, desc)}
      ${blocoComparacao(s)}
      ${blocoRovers(s)}`}`;
    $("s-nome").addEventListener("change", (ev) => alterar({ nome: ev.target.value }));
    $("s-altura").addEventListener("change", (ev) => alterar({ altura_antena: ev.target.value }));
    $("btn-apagar").addEventListener("click", apagar);
    ligarFixa();
    $("btn-descarregar")?.addEventListener("click", descarregar);
    $("btn-processar")?.addEventListener("click", processar);
    $("btn-relatorio")?.addEventListener("click", relatorio);
    $("btn-ppp")?.addEventListener("click", calcularPpp);
    $("btn-ensaiar-cortes")?.addEventListener("click", ensaiarCortes);
    $("btn-aplicar-cortes")?.addEventListener("click", aplicarCortes);
    $("btn-finais")?.addEventListener("click", calcularComFinais);
    for (const b of document.querySelectorAll("[data-tirar]")) b.addEventListener("click", () => tirarEstacao(b.dataset.tirar));
    for (const b of document.querySelectorAll("[data-partes]")) b.addEventListener("click", () => calcularPartes(b.dataset.partes));
    $("btn-ibge-ppp")?.addEventListener("click", () => pedir("/api/gnss/ibge_ppp", { projeto: PROJETO, id: E.atual }).catch((e) => aviso(e.message, "erro")));
    ["antes-e", "antes-n", "antes-h"].forEach((id) => $(id)?.addEventListener("change", gravarAntes));
    ligarVerificacao(el); ligarSatelites(el, s); ligarOpcoes(el); ligarComparacao(el); ligarPapel(el); ligarRovers(el);
    el.querySelectorAll("input[data-est]").forEach((cb) => cb.addEventListener("change", () => {
      const est = [...el.querySelectorAll("input[data-est]:checked")].map((x) => { const [rede, codigo] = x.dataset.est.split(":"); return { rede, codigo }; });
      alterar({ estacoes: est });
    }));
  }

  // Os vetores do último ajuste: entre bases (amarelo; vermelho tracejado = fora do ajuste) e às estações oficiais (finos).
  function desenharMapaRede(enquadrar) {
    const u = E.rede?.ultima, onde = (id) => { const x = u?.bases.find((b) => b.id === id) || sessaoPorId(id)?.base; return x?.lon != null ? [x.lon, x.lat] : null; };
    const longos = (u?.longos || []).filter((l) => l.lon != null && onde(l.id));
    const est = new Map(longos.map((l) => [`${l.rede}:${l.estacao}`, { rede: l.rede, codigo: l.estacao, lat: l.lat, lon: l.lon }]));
    const ligacoes = [
      ...longos.map((l) => ({ de: [l.lon, l.lat], para: onde(l.id), cor: l.w > 3 ? "#ff9d4d" : "#cfe8ff" })),
      ...(u?.vetores || []).filter((v) => onde(v.a) && onde(v.b)).map((v) => ({ de: onde(v.a), para: onde(v.b), cor: v.usado ? "#ffd84d" : "#ff6b6b", larga: true, tracejada: !v.usado })),
    ];
    mapa.definir({ sessoes: E.sessoes, estacoes: [...est.values()], atual: null, marcadas: new Set(est.keys()), ligacoes });
    if (enquadrar) mapa.enquadrar((E.rede?.bases || []).map(onde).filter(Boolean));
  }

  function desenharMapa(enquadrar) {
    if (!mapa) return;
    if (E.atual === "rede") { desenharMapaRede(enquadrar); return; }
    const s = sessao();
    const estacoes = s?.proximas || [];
    mapa.definir({ ligacoes: [], sessoes: E.sessoes, estacoes, atual: E.atual, marcadas: new Set((s?.estacoes || []).map((e) => `${e.rede}:${e.codigo}`)) });
    if (enquadrar) {
      const c = s?.cabecalho || {};
      const pts = c.lat != null ? [[c.lon, c.lat], ...estacoes.slice(0, 3).map((e) => [e.lon, e.lat])]
        : E.sessoes.filter((x) => x.cabecalho?.lat != null).map((x) => [x.cabecalho.lon, x.cabecalho.lat]);
      mapa.enquadrar(pts);
    }
  }

  function desenharTudo(enquadrar) { desenharLista(); desenharPainel(); desenharMapa(enquadrar); }

  /* ---------------------------------------------------------------- ações */
  async function carregar(manterAtual = true) {
    const d = await pedir(`/api/gnss/estado?projeto=${encodeURIComponent(PROJETO)}`);
    E.sessoes = d.sessoes; E.ferramentas = d.ferramentas; E.rtk = d.rtk || []; E.pontos = d.pontos || []; E.altitudes = d.altitudes || {}; E.rede = d.rede; E.sistemas = d.sistemas || {};
    const existe = E.sessoes.some((s) => s.id === E.atual) || E.atual === "saidas" || E.atual === "rede" || E.rtk.some((r) => "rtk:" + r.id === E.atual);
    if (!manterAtual || !existe) E.atual = E.sessoes[0]?.id || null;
    desenharTudo(true);
  }

  function selecionar(id) { E.atual = id; desenharTudo(true); }

  /* ---------------------------------------------------------------- gráficos (SVG simples) */
  const hms = (iso) => (iso ? iso.slice(11, 19) : "—");
  const minutos = (seg) => IDIOMA.t("{n} min", { n: Math.round(seg / 60) });

  // séries [[x, y1, y2…]]: linhas com a mesma escala vertical (limitada a ±limite), faixas [[x0, x1, cor]] por trás
  function grafico(series, cores, { limite, faixas = [], rotuloX = "", rotuloY = "" } = {}) {
    const L = 340, A = 130, m = { e: 38, d: 6, c: 8, b: 20 };
    const xs = series.map((p) => p[0]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs) || 1;
    let ymax = 0;
    for (const p of series) for (let k = 1; k < p.length; k++) ymax = Math.max(ymax, Math.abs(p[k]));
    ymax = Math.min(Math.max(ymax, 1e-3), limite || Infinity);
    const X = (x) => m.e + (x - x0) / ((x1 - x0) || 1) * (L - m.e - m.d);
    const Y = (y) => m.c + (1 - (Math.max(-ymax, Math.min(ymax, y)) + ymax) / (2 * ymax)) * (A - m.c - m.b);
    const linhas = cores.map((cor, k) => `<polyline fill="none" stroke="${cor}" stroke-width="1.2" points="${series.map((p) => `${X(p[0]).toFixed(1)},${Y(p[k + 1]).toFixed(1)}`).join(" ")}"/>`).join("");
    const fx = faixas.map(([a, b, cor]) => `<rect x="${X(a).toFixed(1)}" y="${m.c}" width="${Math.max(1, X(b) - X(a)).toFixed(1)}" height="${A - m.c - m.b}" fill="${cor}"/>`).join("");
    const eixo = (y) => `<text x="${m.e - 4}" y="${Y(y) + 3}" text-anchor="end">${esc(IDIOMA.num(y, ymax < 1 ? 2 : 1))}</text>`;
    return `<svg class="grafico" viewBox="0 0 ${L} ${A}" width="100%">${fx}
      <line x1="${m.e}" x2="${L - m.d}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--linha)"/>
      ${linhas}${eixo(ymax)}${eixo(0)}${eixo(-ymax)}
      <text x="${m.e}" y="${A - 5}">${esc(rotuloX)}</text><text x="${L - m.d}" y="${A - 5}" text-anchor="end">${esc(rotuloY)}</text></svg>`;
  }

  /* ---------------------------------------------------------------- verificação (gnss_verificar.py) */
  function blocoVerificacao(s) {
    const v = s.verificacao, o = s.opcoes || {};
    const botao = `<button id="btn-verificar" ${E.ocupado ? "disabled" : ""} title="${IDIOMA.t("Posição simples (só GPS) ao longo da sessão: vê se a antena esteve parada, as falhas e os satélites; descarrega as efemérides se faltarem")}">${E.ocupado === "verificar" ? IDIOMA.t("A verificar…") : (v ? IDIOMA.t("Verificar de novo") : IDIOMA.t("Verificar"))}</button>`;
    if (!v) return `<section><h2>${IDIOMA.t("Verificação")} <span class="folga"></span>${botao}</h2>
      <p class="tenue">${IDIOMA.t("Antes de processar: a antena esteve parada? Há falhas nos dados? Faz-se também sozinha ao processar.")}</p></section>`;
    const t0 = new Date(v.t0 + "Z").getTime() / 1000;
    const seg = (iso) => new Date(iso + "Z").getTime() / 1000 - t0;
    const faixas = (v.periodos || []).map((p) => [seg(p.inicio), seg(p.fim), p.principal ? "rgba(76,208,125,.18)" : "rgba(76,208,125,.08)"]);
    if (o.inicio || o.fim) faixas.push([o.inicio ? seg(o.inicio) : 0, o.fim ? seg(o.fim) : v.serie.at(-1)[0], "rgba(95,180,255,.22)"]);
    const serie = v.serie.map((p) => [p[0] / 60, Math.hypot(p[1], p[2]), p[3]]);
    const fx = faixas.map(([a, b, c]) => [a / 60, b / 60, c]);
    const mostrarPeriodos = v.movimento || (v.periodos || []).length > 1;
    return `<section><h2>${IDIOMA.t("Verificação")} <span class="folga"></span>${botao}</h2>
      ${v.movimento ? "" : `<div class="bom">✓ ${IDIOMA.t("A antena esteve parada (dispersão típica da posição simples: {d} m).", { d: num(v.dispersao_h_m, 1) })}</div>`}
      ${(v.avisos || []).map((a) => `<div class="alerta">⚠ ${esc(a)}</div>`).join("")}
      ${grafico(serie, ["#5fb4ff", "#ffb347"], { limite: 50, faixas: fx, rotuloX: IDIOMA.t("minutos desde o início"), rotuloY: IDIOMA.t("azul: afastamento em planta · laranja: altura (m)") })}
      <p class="tenue">${IDIOMA.t("Posição simples (metros de ruído) em relação à mediana; verde: períodos parados; azul claro: janela escolhida.")}</p>
      ${mostrarPeriodos ? `<table class="dados"><tr><th>${IDIOMA.t("Período parado")}</th><th class="num">${IDIOMA.t("Duração")}</th><th class="num">${IDIOMA.t("Distância")}</th><th></th></tr>
        ${(v.periodos || []).map((p) => `<tr><td>${esc(hms(p.inicio))}–${esc(hms(p.fim))}${p.principal ? ` <span class="tenue">${IDIOMA.t("(o mais longo)")}</span>` : ""}</td>
          <td class="num">${esc(minutos(p.duracao_s))}</td><td class="num">${num(p.dist_m, 0)} m</td>
          <td><button class="mini" data-periodo="${esc(p.inicio)}|${esc(p.fim)}" title="${IDIOMA.t("Calcular só com este período")}">${IDIOMA.t("Usar")}</button></td></tr>`).join("")}</table>` : ""}
      <table class="dados">
        <tr><th>${IDIOMA.t("Satélites GPS")}</th><td>${IDIOMA.t("mínimo {min} · médio {med}", { min: v.ns_min, med: num(v.ns_medio, 1) })}</td></tr>
        <tr><th>${IDIOMA.t("Falhas nos dados")}</th><td>${(v.lacunas || []).length ? v.lacunas.map((l) => `${esc(hms(l.inicio))}–${esc(hms(l.fim))}`).join(", ") : IDIOMA.t("nenhuma")}</td></tr>
      </table></section>`;
  }

  function ligarVerificacao(el) {
    $("btn-verificar")?.addEventListener("click", verificar);
    el.querySelectorAll("[data-periodo]").forEach((b) => b.addEventListener("click", () => {
      const [inicio, fim] = b.dataset.periodo.split("|");
      E.opcoesAbertas = true;
      mudarOpcoes({ inicio, fim });
    }));
  }

  async function verificar() {
    E.ocupado = "verificar"; desenharPainel();
    try {
      const r = await pedir("/api/gnss/verificar", { projeto: PROJETO, id: E.atual });
      substituir(r.sessao);
      aviso(r.sessao.verificacao?.movimento ? IDIOMA.t("A antena mexeu-se durante a sessão: veja a Verificação.") : IDIOMA.t("Sessão verificada."), r.sessao.verificacao?.movimento ? "erro" : "ok");
    } catch (e) { aviso(e.message, "erro"); }
    E.ocupado = false; desenharPainel();
  }

  /* ---------------------------------------------------------------- satélites × tempo, com cortes */
  const SAT = { L: 340, rot: 30, linha: 8, topo: 4, base: 16 };
  const corSnr = (v) => (v === 0 ? "#6b7480" : v < 30 ? "#ff6b6b" : v < 40 ? "#ffb347" : "#4cd07d");
  const isoSem = (ms) => new Date(ms).toISOString().slice(0, 19);

  function blocoSatelites(s) {
    const m = E.mapas[s.id];
    const doca = m && !m.erro ? `<button id="sat-doca" class="mini fantasma" title="${IDIOMA.t(E.satDoca ? "Voltar a pôr o gráfico aqui" : "Abrir o gráfico em baixo, maior")}">${E.satDoca ? "▣" : "⤢"}</button>` : "";
    const cab = `<h2>${IDIOMA.t("Satélites × tempo")} <span class="folga"></span>${m?.erro ? `<button id="btn-sat">${IDIOMA.t("Tentar de novo")}</button>` : ""}${doca}</h2>`;
    if (!m) return `<section>${cab}<p class="tenue">${IDIOMA.t("A ler os satélites do RINEX…")}</p></section>`;
    if (m.erro) return `<section>${cab}<div class="alerta">⚠ ${esc(m.erro)}</div></section>`;
    if (E.satDoca) return `<section>${cab}<p class="tenue">${IDIOMA.t("O gráfico está aberto em baixo, por cima do mapa.")}</p></section>`;
    return `<section>${cab}${graficoSat(s, SAT)}</section>`;
  }

  function graficoSat(s, g) {
    const m = E.mapas[s.id], cortes = opcoesDe(s).cortes || [];
    const sats = Object.keys(m.sats), n = m.colunas, larg = g.L - g.rot - 2;
    const X = (c) => g.rot + (c / n) * larg, A = g.topo + sats.length * g.linha + g.base;
    const t0 = new Date(m.t0 + "Z").getTime(), col = (iso) => (new Date(iso + "Z").getTime() - t0) / 1000 / m.passo_s;
    const partes = [];
    sats.forEach((sat, i) => {
      const y = g.topo + i * g.linha, d = m.sats[sat];
      let k = 0;
      while (k < n) {                                    // troços seguidos da mesma cor num só retângulo
        const v = d.snr[k];
        if (v == null) { k++; continue; }
        const cor = corSnr(v); let f = k + 1;
        while (f < n && d.snr[f] != null && corSnr(d.snr[f]) === cor) f++;
        partes.push(`<rect x="${X(k).toFixed(1)}" y="${y + 1}" width="${Math.max(0.6, X(f) - X(k)).toFixed(1)}" height="${g.linha - 2}" fill="${cor}" opacity=".85"/>`);
        k = f;
      }
      d.saltos.forEach((c) => partes.push(`<line x1="${X(c + 0.5).toFixed(1)}" x2="${X(c + 0.5).toFixed(1)}" y1="${y}" y2="${y + g.linha}" stroke="#fff" stroke-width=".8"/>`));
      const todo = cortes.some((c) => c.sat === sat && !c.inicio && !c.fim);
      partes.push(`<text x="${g.rot - 3}" y="${y + g.linha - 1.5}" text-anchor="end" data-sat="${sat}" style="cursor:pointer;${todo ? "text-decoration:line-through;fill:#ff6b6b" : ""}">${sat}</text>`);
    });
    cortes.forEach((c, i) => {
      const r = sats.indexOf(c.sat); if (r < 0) return;
      const a = c.inicio ? Math.max(0, col(c.inicio)) : 0, b = c.fim ? Math.min(n, col(c.fim)) : n;
      partes.push(`<rect data-corte="${i}" x="${X(a).toFixed(1)}" y="${g.topo + r * g.linha}" width="${Math.max(1.5, X(b) - X(a)).toFixed(1)}" height="${g.linha}" fill="rgba(10,12,15,.78)" stroke="#ff6b6b" stroke-width=".8" style="cursor:pointer"><title>${IDIOMA.t("Corte: clique para desfazer")}</title></rect>`);
    });
    const o = opcoesDe(s);
    [o.inicio, o.fim].forEach((iso) => { if (iso) { const x = X(Math.min(n, Math.max(0, col(iso)))); partes.push(`<line x1="${x}" x2="${x}" y1="${g.topo}" y2="${A - g.base}" stroke="#5fb4ff" stroke-width="1.2"/>`); } });
    const marcas = [0, 0.25, 0.5, 0.75, 1].map((f) => `<text x="${X(f * n)}" y="${A - 4}" text-anchor="${f === 0 ? "start" : f === 1 ? "end" : "middle"}">${esc(hms(isoSem(t0 + f * n * m.passo_s * 1000)))}</text>`).join("");
    return `<svg id="sat-grafico" class="grafico" viewBox="0 0 ${g.L} ${A}" width="${g.px ? g.L + "px" : "100%"}" style="user-select:none;touch-action:none">${partes.join("")}${marcas}<rect id="sat-sel" x="0" y="0" width="0" height="0" fill="rgba(255,107,107,.35)"/></svg>
      <p class="tenue">${IDIOMA.t("Sinal: verde ≥ 40, laranja 30–40, vermelho < 30 dB-Hz; traços brancos: saltos de ciclo; azul: janela de cálculo. Arraste numa linha para cortar esse satélite nesse período; clique no nome para o tirar todo; clique num corte para o desfazer.")}</p>
      ${cortes.length ? `<div class="botoes" style="align-items:center"><span class="suave">${cortes.length === 1 ? IDIOMA.t("1 corte (aplica-se ao processar de novo)") : IDIOMA.t("{n} cortes (aplicam-se ao processar de novo)", { n: cortes.length })}</span>
        <button id="sat-limpar" class="mini fantasma">${IDIOMA.t("Tirar os cortes")}</button></div>` : ""}`;
  }

  async function carregarSatelites(id) {
    try { E.mapas[id] = (await pedir("/api/gnss/satelites", { projeto: PROJETO, id })).mapa; }
    catch (e) { E.mapas[id] = { erro: e.message }; }
    if (E.atual === id) desenharPainel();
  }

  function ligarSatelites(el, s) {
    if (!E.mapas[s.id]) { E.mapas[s.id] = null; carregarSatelites(s.id); }
    $("btn-sat")?.addEventListener("click", () => { delete E.mapas[s.id]; desenharPainel(); });
    $("sat-doca")?.addEventListener("click", () => { E.satDoca = !E.satDoca; desenharPainel(); });
    const m = E.mapas[s.id];
    if (E.satDoca && m && !m.erro) return desenharDocaSat(s);
    docaSat().hidden = true;
    ligarGraficoSat(s, SAT);
  }

  // A doca do gráfico: por cima do fundo do mapa, como a dos perfis no Gabinete; a geometria segue a largura.
  function docaSat() {
    let d = $("sat-doca-el");
    if (d) return d;
    d = document.createElement("div"); d.id = "sat-doca-el"; d.hidden = true;
    d.style.cssText = "position:absolute;left:0;right:0;bottom:0;height:45%;min-height:160px;z-index:6;display:flex;flex-direction:column;background:#1c2126;border-top:1px solid #343d46;box-shadow:0 -6px 18px rgba(0,0,0,.35)";
    $("mapa").appendChild(d);
    let alt = null;
    d.addEventListener("pointerdown", (ev) => {
      if (!ev.target.classList.contains("doca-puxa")) return;
      alt = { y: ev.clientY, h: d.offsetHeight }; ev.target.setPointerCapture(ev.pointerId);
    });
    d.addEventListener("pointermove", (ev) => { if (alt) d.style.height = Math.max(160, Math.min($("mapa").offsetHeight - 20, alt.h + alt.y - ev.clientY)) + "px"; });
    d.addEventListener("pointerup", () => { alt = null; });
    let espera = null;
    new ResizeObserver(() => { clearTimeout(espera); espera = setTimeout(() => { const s = sessao(); if (E.satDoca && !d.hidden && s) desenharDocaSat(s); }, 120); }).observe(d);
    return d;
  }

  function desenharDocaSat(s) {
    const d = docaSat(), m = E.mapas[s.id];
    d.hidden = false;
    const larg = Math.max(400, d.clientWidth - 28), n = Object.keys(m.sats).length;
    const linha = Math.max(8, Math.min(18, Math.floor((d.clientHeight - 110) / Math.max(1, n))));
    const g = { L: larg, rot: 40, linha, topo: 4, base: 18, px: true };
    d.innerHTML = `<div class="doca-puxa" style="height:6px;cursor:ns-resize;flex:none" title="${IDIOMA.t("Arraste para mudar a altura")}"></div>
      <div style="display:flex;align-items:center;gap:10px;padding:2px 12px 6px;border-bottom:1px solid #2b333b"><strong>${IDIOMA.t("Satélites × tempo")} · ${esc(s.nome || s.id)}</strong><span style="flex:1"></span><button id="sat-doca-fechar">${IDIOMA.t("Fechar")}</button></div>
      <div style="flex:1;min-height:0;overflow:auto;padding:6px 12px">${graficoSat(s, g)}</div>`;
    $("sat-doca-fechar").addEventListener("click", () => { E.satDoca = false; desenharPainel(); });
    ligarGraficoSat(s, g);
  }

  function ligarGraficoSat(s, g) {
    const m = E.mapas[s.id], svg = $("sat-grafico");
    if (!m || m.erro || !svg) return;
    const sats = Object.keys(m.sats), n = m.colunas, larg = g.L - g.rot - 2;
    const cortes = () => [...(opcoesDe(sessao()).cortes || [])];
    const gravar = (lista) => mudarOpcoes({ cortes: lista });
    $("sat-limpar")?.addEventListener("click", () => gravar([]));
    const ponto = (ev) => { const r = svg.getBoundingClientRect(), k = g.L / r.width; return [(ev.clientX - r.left) * k, (ev.clientY - r.top) * k]; };
    const coluna = (x) => Math.max(0, Math.min(n, ((x - g.rot) / larg) * n));
    const tempo = (c) => isoSem(new Date(m.t0 + "Z").getTime() + c * m.passo_s * 1000);
    let arr = null;
    svg.addEventListener("pointerdown", (ev) => {
      const t = ev.target;
      if (t.dataset.sat) {                           // o nome: tira (ou repõe) o satélite todo
        const l = cortes(), i = l.findIndex((c) => c.sat === t.dataset.sat && !c.inicio && !c.fim);
        if (i >= 0) l.splice(i, 1); else l.push({ sat: t.dataset.sat, inicio: null, fim: null });
        return gravar(l);
      }
      if (t.dataset.corte != null) { const l = cortes(); l.splice(Number(t.dataset.corte), 1); return gravar(l); }
      const [x, y] = ponto(ev), r = Math.floor((y - g.topo) / g.linha);
      if (x < g.rot || r < 0 || r >= sats.length) return;
      arr = { r, x0: x, x1: x }; svg.setPointerCapture(ev.pointerId);
    });
    svg.addEventListener("pointermove", (ev) => {
      if (!arr) return;
      arr.x1 = Math.max(g.rot, Math.min(g.L - 2, ponto(ev)[0]));
      const sel = $("sat-sel"), a = Math.min(arr.x0, arr.x1);
      Object.entries({ x: a, y: g.topo + arr.r * g.linha, width: Math.abs(arr.x1 - arr.x0), height: g.linha }).forEach(([k, v]) => sel.setAttribute(k, v));
    });
    svg.addEventListener("pointerup", () => {
      if (!arr) return;
      const a = coluna(Math.min(arr.x0, arr.x1)), b = coluna(Math.max(arr.x0, arr.x1)), r = arr.r;
      arr = null;
      if (b - a < 0.5) { $("sat-sel").setAttribute("width", 0); return; }
      gravar([...cortes(), { sat: sats[r], inicio: a <= 0 ? null : tempo(a), fim: b >= n ? null : tempo(b) }]);
    });
  }

  /* ---------------------------------------------------------------- opções de processamento (gnss_opcoes.py) */
  const PADRAO = { sistemas: "auto", elmask: "auto", intervalo: "auto", inicio: null, fim: null, ionosfera: "auto", troposfera: "auto",
    ambiguidades: "auto", ratio: 3, altura_ref: "arp", raio: null, borda: null, pco: null, ignorar_movimento: false, cortes: [], velocidades: "auto", vizinhas: true };
  const opcoesDe = (s) => ({ ...PADRAO, ...(s.opcoes || {}) });
  const ehAuto = (o) => Object.keys(PADRAO).every((k) => JSON.stringify(o[k] ?? null) === JSON.stringify(PADRAO[k] ?? null));

  function blocoOpcoes(s) {
    const o = opcoesDe(s), auto = ehAuto(o), sis = o.sistemas === "auto" ? [] : o.sistemas;
    const sel = (id, valor, ops) => `<select id="${id}">${ops.map(([v, r]) => `<option value="${esc(v)}" ${String(valor) === String(v) ? "selected" : ""}>${esc(r)}</option>`).join("")}</select>`;
    const n = (v) => (v == null || v === "auto" ? "" : v);
    const iso = (v) => (v ? v.slice(0, 19) : "");
    return `<section><details id="opcoes-det" ${E.opcoesAbertas ? "open" : ""}>
      <summary><b>${IDIOMA.t("Opções de processamento")}</b> · ${auto ? IDIOMA.t("Automático") : `<span style="color:#5fb4ff">${IDIOMA.t("Personalizadas")}</span>`}</summary>
      <p class="tenue">${IDIOMA.t("Automático: só GPS; vetores com menos de 10 km com a ionosfera do broadcast, os outros com a ionosfera e a troposfera estimadas; fixar ambiguidades; 30 s de intervalo em sessões de 1 h ou mais.")}</p>
      <div class="opcoes">
        <div class="campo">${IDIOMA.t("Constelações")}<div><label><input type="checkbox" id="op-sis-auto" ${o.sistemas === "auto" ? "checked" : ""}> ${IDIOMA.t("Automático (só GPS)")}</label></div>
          <div>${[["G", "GPS"], ["R", "GLONASS"], ["E", "Galileo"], ["C", "BeiDou"]].map(([k, r]) => `<label class="sis"><input type="checkbox" data-sis="${k}" ${sis.includes(k) ? "checked" : ""} ${o.sistemas === "auto" ? "disabled" : ""}> ${r}</label>`).join("")}</div></div>
        <div class="campo">${IDIOMA.t("Janela (GPS)")} ${o.inicio || o.fim ? `<button class="mini" id="op-janela-toda">${IDIOMA.t("Sessão inteira")}</button>` : `<span class="tenue">${IDIOMA.t("(vazia = a sessão inteira)")}</span>`}
          <div class="duas"><input id="op-inicio" type="datetime-local" step="1" value="${esc(iso(o.inicio))}"><input id="op-fim" type="datetime-local" step="1" value="${esc(iso(o.fim))}"></div></div>
        <div class="duas">
          <label class="campo">${IDIOMA.t("Máscara de elevação (°)")}<input id="op-elmask" type="number" min="0" max="60" step="1" value="${esc(n(o.elmask))}" placeholder="${IDIOMA.t("auto (15 / PPP 10)")}"></label>
          <label class="campo">${IDIOMA.t("Intervalo de cálculo")}${sel("op-intervalo", o.intervalo, [["auto", IDIOMA.t("Automático")], ...[1, 2, 5, 10, 15, 30, 60].map((x) => [x, `${x} s`])])}</label></div>
        <label class="campo">${IDIOMA.t("Ionosfera")}${sel("op-ionosfera", o.ionosfera, [["auto", IDIOMA.t("Automático (pelo comprimento)")], ["brdc", IDIOMA.t("Klobuchar (transmitida)")], ["est-stec", IDIOMA.t("estimada (STEC)")], ["dual-freq", IDIOMA.t("livre da ionosfera (L1/L2)")]])}</label>
        <label class="campo">${IDIOMA.t("Troposfera")}${sel("op-troposfera", o.troposfera, [["auto", IDIOMA.t("Automático (pelo comprimento)")], ["saas", IDIOMA.t("Saastamoinen")], ["est-ztd", IDIOMA.t("atraso zenital estimado")]])}</label>
        <label class="campo">${IDIOMA.t("Velocidades até 2000,4 (Brasil)")}${sel("op-velocidades", o.velocidades, [["auto", IDIOMA.t("Automático (VEMOS2022)")], ["VEMOS2022", "VEMOS2022"], ["VEMOS2009", IDIOMA.t("VEMOS2009 (modelo anterior do SIRGAS)")]])}</label>
        <label title="${IDIOMA.t("O modelo de velocidades deixa um desvio de alguns centímetros em planta; calcula-se o PPP das RBMC vizinhas no mesmo dia e desconta-se a diferença para a coordenada oficial")}"><input type="checkbox" id="op-vizinhas" ${o.vizinhas !== false ? "checked" : ""}> ${IDIOMA.t("PPP: corrigir pelas RBMC vizinhas (Brasil)")}</label>
        <div class="duas">
          <label class="campo">${IDIOMA.t("Ambiguidades")}${sel("op-ambiguidades", o.ambiguidades, [["auto", IDIOMA.t("Automático (fix-and-hold)")], ["fix-and-hold", "fix-and-hold"], ["continuous", IDIOMA.t("contínuo")], ["instantaneous", IDIOMA.t("instantâneo")], ["off", IDIOMA.t("flutuante (não fixar)")]])}</label>
          <label class="campo">${IDIOMA.t("Limiar do ratio")}<input id="op-ratio" type="number" min="1" max="100" step="0.1" value="${esc(o.ratio ?? 3)}"></label></div>
        <label class="campo">${IDIOMA.t("Altura medida")}${sel("op-altura-ref", o.altura_ref, [["arp", IDIOMA.t("vertical ao ARP")], ["centro", IDIOMA.t("vertical ao centro de fase")], ["inclinada", IDIOMA.t("inclinada (até à borda)")]])}</label>
        ${o.altura_ref === "inclinada" ? `<div class="duas"><label class="campo">${IDIOMA.t("raio (m)")}<input id="op-raio" type="number" step="0.0001" value="${esc(n(o.raio))}"></label>
          <label class="campo">${IDIOMA.t("borda acima do ARP (m)")}<input id="op-borda" type="number" step="0.0001" value="${esc(n(o.borda))}"></label></div>` : ""}
        <label class="campo">${IDIOMA.t("Centro de fase acima do ARP (m)")}<input id="op-pco" type="number" step="0.0001" value="${esc(n(o.pco))}" placeholder="${IDIOMA.t("só se a antena não estiver no ANTEX")}"></label>
        ${s.verificacao?.movimento ? `<label><input type="checkbox" id="op-ignorar" ${o.ignorar_movimento ? "checked" : ""}> ${IDIOMA.t("Calcular mesmo assim")}</label> <span class="tenue">${IDIOMA.t("(a antena mexeu-se)")}</span>` : ""}
      </div>
      <div class="botoes">${auto ? "" : `<button id="op-repor" class="fantasma">${IDIOMA.t("Repor o automático")}</button>`}</div>
    </details></section>`;
  }

  function ligarOpcoes(el) {
    const det = $("opcoes-det");
    if (!det) return;
    det.addEventListener("toggle", () => { E.opcoesAbertas = det.open; });
    const valor = (id) => $(id).value.trim();
    $("op-sis-auto").addEventListener("change", (ev) => mudarOpcoes({ sistemas: ev.target.checked ? "auto" : ["G"] }));
    el.querySelectorAll("[data-sis]").forEach((cb) => cb.addEventListener("change", () => {
      const lista = [...el.querySelectorAll("[data-sis]:checked")].map((x) => x.dataset.sis);
      if (!lista.length) { cb.checked = true; aviso(IDIOMA.t("Escolha pelo menos uma constelação."), "erro"); return; }
      mudarOpcoes({ sistemas: lista });
    }));
    $("op-inicio").addEventListener("change", () => mudarOpcoes({ inicio: valor("op-inicio") || null }));
    $("op-fim").addEventListener("change", () => mudarOpcoes({ fim: valor("op-fim") || null }));
    $("op-janela-toda")?.addEventListener("click", () => mudarOpcoes({ inicio: null, fim: null }));
    $("op-elmask").addEventListener("change", () => mudarOpcoes({ elmask: valor("op-elmask") || "auto" }));
    $("op-intervalo").addEventListener("change", () => mudarOpcoes({ intervalo: valor("op-intervalo") }));
    ["ionosfera", "troposfera", "ambiguidades"].forEach((k) => $(`op-${k}`).addEventListener("change", () => mudarOpcoes({ [k]: valor(`op-${k}`) })));
    $("op-velocidades").addEventListener("change", (ev) => mudarOpcoes({ velocidades: ev.target.value }));
    $("op-vizinhas").addEventListener("change", (ev) => mudarOpcoes({ vizinhas: ev.target.checked }));
    $("op-ratio").addEventListener("change", () => mudarOpcoes({ ratio: valor("op-ratio") || 3 }));
    $("op-altura-ref").addEventListener("change", () => mudarOpcoes({ altura_ref: valor("op-altura-ref") }));
    $("op-raio")?.addEventListener("change", () => mudarOpcoes({ raio: valor("op-raio") || null }));
    $("op-borda")?.addEventListener("change", () => mudarOpcoes({ borda: valor("op-borda") || null }));
    $("op-pco").addEventListener("change", () => mudarOpcoes({ pco: valor("op-pco") || null }));
    $("op-ignorar")?.addEventListener("change", (ev) => mudarOpcoes({ ignorar_movimento: ev.target.checked }));
    $("op-repor")?.addEventListener("click", () => mudarOpcoes(null));
  }

  async function mudarOpcoes(campos) {
    try {
      const r = await pedir("/api/gnss/sessao", { projeto: PROJETO, id: E.atual, opcoes: campos });
      substituir(r.sessao);
    } catch (e) { aviso(e.message, "erro"); }
    desenharPainel();
  }

  // resumo das opções com que um resultado foi calculado, e se as da sessão mudaram desde então
  function resumoOpcoes(x, s) {
    const j = x.janela, o = x.opcoes || {};
    const partes = [];
    if (j) partes.push(IDIOMA.t("janela {ini}–{fim} ({min})", { ini: hms(j.inicio), fim: hms(j.fim), min: minutos(j.duracao_s) }));
    if (o.intervalo) partes.push(IDIOMA.t("intervalo {s} s", { s: num(o.intervalo, 0) }));
    if (o.elmask != null) partes.push(IDIOMA.t("máscara {g}°", { g: num(o.elmask, 0) }));
    if (o.cortes?.length) partes.push(o.cortes.length === 1 ? IDIOMA.t("1 corte de satélite") : IDIOMA.t("{n} cortes de satélites", { n: o.cortes.length }));
    if (x.altura_explicacao) partes.push(IDIOMA.t("altura: {explicacao}, {h} m", { explicacao: x.altura_explicacao, h: num(x.altura_vertical) }));
    const mudou = x.opcoes_sessao && JSON.stringify(opcoesDe({ opcoes: x.opcoes_sessao })) !== JSON.stringify(opcoesDe(s));
    return `<p class="tenue">${esc(partes.join(" · "))}</p>${mudou ? `<div class="alerta">⚠ ${IDIOMA.t("As opções mudaram depois deste cálculo: volte a calcular para as aplicar.")}</div>` : ""}`;
  }

  /* ---------------------------------------------------------------- coordenada conhecida da base (gnss_rover.fixa) */
  function blocoFixa(s) {
    const f = s.fixa, d = s.fixa_dif, v = E.fixaRascunho?.id === s.id ? E.fixaRascunho : { e: f?.e, n: f?.n, z: f?.z, cota: f?.cota || "h", nota: f?.nota };
    const contra = { triangulacao: IDIOMA.t("triangulação"), ppp: IDIOMA.t("PPP do Vértice"), cabecalho: IDIOMA.t("posição aproximada do RINEX") };
    // a posição do cabeçalho tem metros de erro: só denuncia enganos grandes
    const longe = d && (d.contra === "cabecalho" ? d.planta > 100 || Math.abs(d.h) > 100 : d.planta > 0.1 || Math.abs(d.h) > 0.2);
    return `<section id="bloco-fixa"><h2>${IDIOMA.t("Coordenada conhecida")}</h2>
      ${f ? `<div class="bom">${IDIOMA.t("Base fixa em E {e} · N {n} · h {h} m (EPSG {epsg}).", { e: num(f.e), n: num(f.n), h: num(f.h), epsg: f.epsg })}</div>`
        : `<p class="tenue">${IDIOMA.t("Já tem a coordenada deste marco? Escreva-a: a base fica fixa nela e os rovers e os RTK calculam-se a partir daí, sem triangulação nem PPP.")}</p>`}
      ${E.sistemas?.[s.id]?.[0] ? `<p class="tenue">${IDIOMA.t("Sistema: {ref} · EPSG {epsg}", { ref: esc(E.sistemas[s.id][1] || ""), epsg: esc(E.sistemas[s.id][0]) })}</p>` : ""}
      <table class="dados">
        <tr><th>E (m)</th><td><input id="fixa-e" type="number" step="0.001" value="${esc(v.e ?? "")}"></td></tr>
        <tr><th>N (m)</th><td><input id="fixa-n" type="number" step="0.001" value="${esc(v.n ?? "")}"></td></tr>
        <tr><th><select id="fixa-cota"><option value="h">${IDIOMA.t("h elipsoidal (m)")}</option><option value="H" ${v.cota === "H" ? "selected" : ""}>${IDIOMA.t("altitude do geoide (m)")}</option></select></th>
          <td><input id="fixa-z" type="number" step="0.001" value="${esc(v.z ?? "")}"></td></tr>
        <tr><th>${IDIOMA.t("Origem")}</th><td><input id="fixa-nota" type="text" value="${esc(v.nota ?? "")}" placeholder="${IDIOMA.t("monografia, relatório…")}"></td></tr>
      </table>
      ${f?.geoide ? `<p class="tenue">${IDIOMA.t("Altitude {H} m + ondulação {n} m ({modelo})", { H: num(f.z), n: num(f.geoide.n), modelo: esc(f.geoide.modelo) })}</p>` : ""}
      ${d ? `<div class="${longe ? "alerta" : "tenue"}" id="fixa-dif">${longe ? "⚠ " : ""}${IDIOMA.t("Diferença para a {fonte}: E {e} · N {n} · h {h} m.", { fonte: contra[d.contra], e: num(d.e), n: num(d.n), h: num(d.h) })}${longe ? " " + IDIOMA.t("Confira a coordenada, o sistema e o tipo de altura.") : ""}</div>` : ""}
      <div class="botoes"><button id="btn-fixar" ${E.ocupado ? "disabled" : ""}>${f ? IDIOMA.t("Atualizar") : IDIOMA.t("Fixar a base")}</button>
        ${f ? `<button id="btn-soltar" class="fantasma" ${E.ocupado ? "disabled" : ""}>${IDIOMA.t("Deixar de fixar")}</button>${s.base || s.ppp ? "" : `<button id="btn-relatorio">${IDIOMA.t("Relatório…")}</button>`}` : ""}</div>
    </section>`;
  }

  function ligarFixa() {
    if (!$("btn-fixar")) return;
    const ler = () => ({ id: E.atual, e: $("fixa-e").value.trim(), n: $("fixa-n").value.trim(), z: $("fixa-z").value.trim(), cota: $("fixa-cota").value, nota: $("fixa-nota").value });
    // o que se está a escrever não se perde se o painel se redesenhar
    ["fixa-e", "fixa-n", "fixa-z", "fixa-cota", "fixa-nota"].forEach((id) => $(id).addEventListener("input", () => { E.fixaRascunho = ler(); }));
    $("btn-fixar").addEventListener("click", async () => {
      const v = ler();
      if ([v.e, v.n, v.z].some((x) => x === "" || !isFinite(Number(x)))) { aviso(IDIOMA.t("Escreva E, N e a altura."), "erro"); return; }
      try {
        await pedir("/api/gnss/sessao", { projeto: PROJETO, id: E.atual, fixa: { e: Number(v.e), n: Number(v.n), z: Number(v.z), cota: v.cota, nota: v.nota } });
        E.fixaRascunho = null;
        await carregar(true);
      } catch (e) { aviso(e.message, "erro"); }
    });
    $("btn-soltar")?.addEventListener("click", () => { E.fixaRascunho = null; alterar({ fixa: null }, true); });
  }

  /* ---------------------------------------------------------------- comparação (triangulação, PPP, IBGE-PPP) */
  function blocoComparacao(s) {
    const b = s.base, q = s.ppp, ib = s.ibge || {};
    if (!b && !q) return "";
    const ref = q || b, epsg = ref.epsg;
    const linha = (nome, x) => {
      if (!x) return "";
      const d = x === ref ? null : { e: x.e - ref.e, n: x.n - ref.n, h: x.h - ref.h };
      return `<tr><th>${nome}</th><td>${num(x.e)}<br>${num(x.n)}<br>${num(x.h)}</td>
        <td class="num">${d ? `${num(Math.hypot(d.e, d.n))}<br>${num(d.h)}` : "—"}</td></tr>`;
    };
    const temIbge = ["e", "n", "h"].every((k) => typeof ib[k] === "number");
    return `<section><h2>${IDIOMA.t("Comparação")}</h2>
      <table class="dados"><tr><th></th><th>${IDIOMA.t("E / N / h (m)")}</th><th class="num">${q ? IDIOMA.t("Δ para o PPP: planta / h") : IDIOMA.t("Δ: planta / h")}</th></tr>
        ${linha(IDIOMA.t("PPP"), q)}${linha(IDIOMA.t("Triangulação"), b && (!q || b.epsg === q.epsg) ? b : null)}${temIbge ? linha(IDIOMA.t("IBGE-PPP"), ib) : ""}</table>
      <p class="tenue">${IDIOMA.t("IBGE-PPP (escreva o resultado do relatório do IBGE, em EPSG {epsg}, para comparar):", { epsg })}</p>
      <div class="botoes" style="margin-top:2px"><input id="ibge-e" type="number" step="0.001" placeholder="E" value="${esc(ib.e ?? "")}" style="width:105px">
        <input id="ibge-n" type="number" step="0.001" placeholder="N" value="${esc(ib.n ?? "")}" style="width:110px">
        <input id="ibge-h" type="number" step="0.001" placeholder="h" value="${esc(ib.h ?? "")}" style="width:80px"></div>
    </section>`;
  }

  function ligarComparacao() {
    const ids = ["ibge-e", "ibge-n", "ibge-h"];
    if (!$(ids[0])) return;
    ids.forEach((id) => $(id).addEventListener("change", async () => {
      const v = ids.map((x) => $(x).value.trim());
      if (v.some((x) => x !== "" && !isFinite(Number(x)))) return;
      if (v.some((x) => x === "") && !v.every((x) => x === "")) return;   // espera pelos três
      await alterar({ ibge: v.every((x) => x === "") ? null : { e: Number(v[0]), n: Number(v[1]), h: Number(v[2]) } });
      desenharPainel();
    }));
  }

  /* ---------------------------------------------------------------- base (fase 2a: gnss_base.py) */
  const mm = (v) => (v == null ? "—" : num(v * 1000, 1));

  function blocoBase(s, desc) {
    const pode = desc.length && desc.every((d) => d.estado === "ok") && !E.ocupado;
    const b = s.base, q = s.ppp, a = s.antes || {}, c = s.cabecalho || {};
    const podePpp = !!(c.inicio && c.fim && c.lat != null) && !E.ocupado;
    const brasil = q ? q.regiao === "Brasil" : (c.lat != null && c.lat >= -34 && c.lat <= 6 && c.lon >= -75 && c.lon <= -28);
    const val = (k) => (a[k] ?? "");
    return `<section>
      <h2>${IDIOMA.t("Base")}</h2>
      <p class="tenue">${b ? IDIOMA.t("Posição usada no campo (EPSG {epsg}); vazia = a do cabeçalho do RINEX.", { epsg: b.epsg }) : IDIOMA.t("Posição usada no campo (no sistema de saída da base); vazia = a do cabeçalho do RINEX.")}</p>
      <table class="dados">
        <tr><th>E (m)</th><td><input id="antes-e" type="number" step="0.001" value="${val("e")}"></td></tr>
        <tr><th>N (m)</th><td><input id="antes-n" type="number" step="0.001" value="${val("n")}"></td></tr>
        <tr><th>${IDIOMA.t("h elipsoidal (m)")}</th><td><input id="antes-h" type="number" step="0.001" value="${val("h")}"></td></tr>
      </table>
      <div class="botoes"><button id="btn-processar" class="principal" ${pode ? "" : "disabled"}
        title="${desc.length ? IDIOMA.t("Vetores do RTKLIB contra as estações marcadas, épocas e ajuste MMQ") : IDIOMA.t("Descarregue primeiro as estações e as efemérides")}">${E.ocupado === "processar" ? IDIOMA.t("A processar…") : IDIOMA.t("Processar a base")}</button>
        <button id="btn-ppp" ${podePpp ? "" : "disabled"} title="${IDIOMA.t("PPP estático do RTKLIB com as órbitas e relógios do IGS (descarrega-os); só GPS, sem fixar ambiguidades: precisa de 4 h ou mais")}">${E.ocupado === "ppp" ? IDIOMA.t("A calcular o PPP…") : IDIOMA.t("PPP")}</button>
        ${brasil ? `<button id="btn-ibge-ppp" class="fantasma" title="${IDIOMA.t("Abre a página do IBGE-PPP e mostra o RINEX no Explorador (o envio é seu)")}">${IDIOMA.t("IBGE-PPP…")}</button>` : ""}
        ${b || q ? `<button id="btn-relatorio" title="${IDIOMA.t("Relatório HTML do processamento (abre-se no navegador; imprime-se em PDF)")}">${IDIOMA.t("Relatório…")}</button>` : ""}</div>
      ${b ? resultadoBase(b, s) : `<p class="tenue">${IDIOMA.t("Calcula a base contra as estações marcadas (RBMC: SIRGAS2000 2000,4 com o VEMOS; ReNEP: ETRS89, ou ITRF93/PTRA08 nas ilhas).")}</p>`}
      ${q ? resultadoPpp(q, b, s) : ""}
    </section>`;
  }

  // a altitude pelo geoide (geoide.py), nas tabelas dos resultados
  function linhasAltitude(x) {
    const a = x.altitude;
    if (!a) return "";
    return `<tr><th>${IDIOMA.t("Altitude ({datum})", { datum: esc(a.datum) })}</th><td><b>${num(a.H)} m</b>${a.sigma != null ? ` · σ ${mm(a.sigma)} mm` : ""}<br>
      <span class="tenue">${IDIOMA.t("ondulação {n} m · {modelo}", { n: num(a.n), modelo: esc(a.modelo) })}</span></td></tr>`;
  }

  function resultadoPpp(q, b, sessaoAtual) {
    const s = q.sigma_enu || [], d = q.delta, cmp = b && q.comparacao;
    const rapido = (q.produtos || []).some((x) => x.qualidade !== "final");
    return `
      <h3 style="margin:12px 0 4px">${IDIOMA.t("PPP")}</h3>
      ${resumoOpcoes(q, sessaoAtual)}
      ${(q.avisos || []).map((x) => `<div class="alerta">⚠ ${esc(x)}</div>`).join("")}
      ${rapido && E.finais.has(sessaoAtual.id) ? `<div class="alerta">${IDIOMA.t("Já saíram as órbitas finais do IGS para esta sessão; este PPP usou as rápidas.")}
        <div class="botoes"><button id="btn-finais" ${E.ocupado ? "disabled" : ""}>${IDIOMA.t("Calcular com as finais")}</button></div></div>` : ""}
      ${(q.convergencia || []).length > 2 ? `${grafico(q.convergencia.map((p) => [p[0], Math.hypot(p[1], p[2]), p[3]]), ["#5fb4ff", "#ffb347"], { limite: 0.5, rotuloX: IDIOMA.t("horas"), rotuloY: IDIOMA.t("diferença para o final (m)") })}
        <p class="tenue">${q.convergencia_h != null ? IDIOMA.t("Convergência: abaixo de 10 cm em planta a partir de {h} h (azul: planta; laranja: altura).", { h: num(q.convergencia_h, 2) }) : ""}</p>` : ""}
      <table class="dados">
        <tr><th>${IDIOMA.t("Referencial")}</th><td>${IDIOMA.t("{referencial} · época {epoca}", { referencial: esc(q.referencial), epoca: num(q.epoca, 3) })}</td></tr>
        <tr><th>${IDIOMA.t("Sessão · produtos")}</th><td>${rapido ? IDIOMA.t("{h} h · IGS rápido · {ns} satélites GPS", { h: num(q.duracao_h, 1), ns: esc(q.ns) }) : IDIOMA.t("{h} h · IGS final · {ns} satélites GPS", { h: num(q.duracao_h, 1), ns: esc(q.ns) })}</td></tr>
        <tr><th>${IDIOMA.t("Latitude")}</th><td>${esc(gms(q.lat))}</td></tr>
        <tr><th>${IDIOMA.t("Longitude")}</th><td>${esc(gms(q.lon))}</td></tr>
        <tr><th>${IDIOMA.t("h elipsoidal")}</th><td>${num(q.h)} m</td></tr>
        ${linhasAltitude(q)}
        <tr><th>${IDIOMA.t("E / N (EPSG {epsg})", { epsg: q.epsg })}</th><td>${num(q.e)} / ${num(q.n)}</td></tr>
        <tr><th>σ E / N / h</th><td>${IDIOMA.t("{s} / {s2} / {s3} mm", { s: mm(s[0]), s2: mm(s[1]), s3: mm(s[2]) })} <span class="tenue">${q.correcao?.sigma_e != null ? IDIOMA.t("(planta: com a incerteza da correção; altura: do RTKLIB, otimista)") : IDIOMA.t("(do RTKLIB, otimistas)")}</span></td></tr>
        ${d ? `<tr><th>Δ E / N / h</th><td>${num(d.e)} / ${num(d.n)} / ${num(d.h)} m</td></tr>
        <tr><th>${IDIOMA.t("Δ horizontal")}</th><td><b>${num(d.horizontal)} m</b></td></tr>` : ""}
        ${cmp ? `<tr><th>${IDIOMA.t("Triangulação − PPP")}</th><td>${num(cmp.e)} / ${num(cmp.n)} / ${num(cmp.h)} m · <b>${num(cmp.horizontal)} m</b> ${IDIOMA.t("em planta")}</td></tr>` : ""}
      </table>
      ${blocoVizinhas(q)}
      ${blocoPartes(q, "ppp")}`;
  }

  // correção do PPP pelas estações vizinhas (gnss_vizinhas.py)
  function blocoVizinhas(q) {
    const c = q.correcao, cm = (v) => (v == null ? "—" : num(v * 100, 1));
    if (!c) return q.regiao === "Brasil" ? `<p class="tenue">${IDIOMA.t("Sem a correção pelas estações vizinhas: em planta pode haver um desvio de alguns centímetros.")}</p>` : "";
    return `${c.e != null ? `<p>${IDIOMA.t("Correção pelas estações vizinhas já aplicada: E {e} cm · N {n} cm.", { e: cm(c.e), n: cm(c.n) })}</p>` : ""}
      <table class="dados" id="tabela-vizinhas"><tr><th>${IDIOMA.t("Estação")}</th><th class="num">${IDIOMA.t("Oficial − PPP E/N/h (cm)")}</th></tr>
        ${c.estacoes.map((v) => `<tr><td><b>${esc(v.codigo)}</b> <span class="tenue">${IDIOMA.t("{dist_km} km", { dist_km: num(v.dist_km, 1) })}</span></td>
          <td class="num"${v.erro ? ` style="color:#ff6b6b"` : ""}>${v.erro ? esc(v.erro) : `${cm(v.e)} / ${cm(v.n)} / ${cm(v.h)}`}</td></tr>`).join("")}</table>`;
  }

  // controlo por partes (gnss_partes.py): a sessão calculada em 2 ou 3 pedaços, contra a solução inteira
  function blocoPartes(r, metodo) {
    const c = r.partes, cm = (v) => (v == null ? "—" : num(v * 100, 1));
    const ocupado = E.ocupado === "partes-" + metodo;
    const botao = `<div class="botoes"><button data-partes="${metodo}" ${E.ocupado || !r.janela ? "disabled" : ""} title="${IDIOMA.t("Calcula a mesma sessão em 2 ou 3 pedaços, com as mesmas opções, e compara-os com o resultado")}">${ocupado ? IDIOMA.t("A calcular as partes…") : c ? IDIOMA.t("Repetir o controlo por partes") : IDIOMA.t("Controlo por partes")}</button></div>`;
    if (!c) return botao;
    return `${botao}
      <table class="dados" data-tabela-partes="${metodo}">
        <tr><th>${IDIOMA.t("Parte (tempo GPS)")}</th><th class="num">${IDIOMA.t("Diferença E/N/h (cm)")}</th><th>${metodo === "base" ? IDIOMA.t("Fixos") : IDIOMA.t("Convergiu")}</th></tr>
        ${c.partes.map((p) => `<tr><td>${esc(p.inicio.slice(11, 16))}–${esc(p.fim.slice(11, 16))}</td>
          ${p.erro ? `<td colspan="2" style="color:#ff6b6b">${esc(p.erro)}</td>` : `<td class="num">${cm(p.e)} / ${cm(p.n)} / ${cm(p.h)}</td>
          <td>${metodo === "base" ? `${p.fixos}/${p.vetores}` : p.convergencia_h != null ? IDIOMA.t("{h} h", { h: num(p.convergencia_h, 1) }) : IDIOMA.t("não")}</td>`}</tr>`).join("")}
      </table>
      ${c.planta != null ? `<p>${IDIOMA.t("Entre partes: até {p} cm em planta e {h} cm em altura.", { p: cm(c.planta), h: cm(c.altura) })}</p>` : ""}
      <p class="tenue">${IDIOMA.t("Mostra quanto o resultado depende da hora. Não apanha o que é igual em todas as partes, como uma altura de antena errada.")}</p>`;
  }

  async function calcularPartes(metodo) {
    E.ocupado = "partes-" + metodo; desenharPainel();
    try {
      const r = await pedir("/api/gnss/partes", { projeto: PROJETO, id: E.atual, metodo });
      substituir(r.sessao);
      aviso(IDIOMA.t("Controlo por partes calculado."), "ok");
    } catch (e) { aviso(e.message, "erro"); }
    E.ocupado = false; desenharPainel();
  }

  function resultadoBase(b, sessaoAtual) {
    const aj = b.ajuste || {}, puxa = new Set((aj.residuos || []).filter((r) => r.puxa).map((r) => r.codigo));
    const res = Object.fromEntries((aj.residuos || []).map((r) => [r.codigo, r.enu]));
    const s = b.sigma_enu || [], d = b.delta;
    const modelo = (ov) => (!ov ? "" : ov.ionoopt === "brdc" ? IDIOMA.t("curto: Klobuchar") : ov.ionoopt === "est-stec" ? IDIOMA.t("longo: ionosfera estimada") : ov.ionoopt === "dual-freq" ? IDIOMA.t("livre da ionosfera") : ov.ionoopt);
    const cm = (v) => (v == null ? "—" : num(v * 100, 1));
    return `
      ${resumoOpcoes(b, sessaoAtual)}
      ${(b.avisos || []).map((x) => `<div class="alerta">⚠ ${esc(x)}</div>`).join("")}
      <table class="dados">
        <tr><th>${IDIOMA.t("Estação")}</th><th>${IDIOMA.t("Solução")}</th><th>${IDIOMA.t("Ratio")}</th><th class="num">${IDIOMA.t("σ E/N/h (mm)")}</th><th class="num">${IDIOMA.t("Resíduo E/N/h (cm)")}</th></tr>
        ${(b.vetores || []).map((v) => `<tr${puxa.has(v.codigo) ? ` style="color:#ff6b6b"` : ""}><td><b>${esc(v.codigo)}</b> <span class="tenue">${IDIOMA.t("{dist_km} km", { dist_km: num(v.dist_km, 1) })}</span></td>
          <td>${v.ok ? (v.q === 1 ? "fixa" : `<span style="color:#ffb347">${IDIOMA.t("flutuante")}</span>`) : `<span style="color:#ff6b6b" title="${esc(v.erro)}">${IDIOMA.t("sem solução")}</span>`}</td>
          <td>${v.ok ? num(v.ratio, 1) : "—"}</td><td class="num">${v.sigma_enu ? v.sigma_enu.map(mm).join(" / ") : "—"}</td>
          <td class="num">${res[v.codigo] ? res[v.codigo].map(cm).join(" / ") : "—"}</td></tr>
          ${v.opcoes ? `<tr><td colspan="5" class="tenue" style="border-bottom:0;padding-top:0">${esc(modelo(v.opcoes))}</td></tr>` : ""}`).join("")}
      </table>
      <table class="dados">
        <tr><th>${IDIOMA.t("Referencial")}</th><td>${IDIOMA.t("{referencial} · época {epoca}", { referencial: esc(b.referencial), epoca: num(b.epoca, 3) })}</td></tr>
        <tr><th>${IDIOMA.t("Ajuste")}</th><td>${aj.redundancia ? `σ₀ ${num(aj.sigma0, 2)} · χ² ${aj.chi2?.passa ? IDIOMA.t("passa") : aj.chi2 && aj.chi2.valor < aj.chi2.inf ? IDIOMA.t("abaixo (vetores mais coerentes do que as precisões a priori)") : "<b>" + IDIOMA.t("não passa") + "</b>"} · ${IDIOMA.t("{n} vetores", { n: aj.n })}` : IDIOMA.t("σ₀ — · sem redundância (uma estação)")}</td></tr>
        <tr><th>${IDIOMA.t("Latitude")}</th><td>${esc(gms(b.lat))}</td></tr>
        <tr><th>${IDIOMA.t("Longitude")}</th><td>${esc(gms(b.lon))}</td></tr>
        <tr><th>${IDIOMA.t("h elipsoidal")}</th><td>${num(b.h)} m</td></tr>
        ${linhasAltitude(b)}
        <tr><th>${IDIOMA.t("E / N (EPSG {epsg})", { epsg: b.epsg })}</th><td>${num(b.e)} / ${num(b.n)}</td></tr>
        <tr><th>σ E / N / h</th><td>${IDIOMA.t("{s} / {s2} / {s3} mm", { s: mm(s[0]), s2: mm(s[1]), s3: mm(s[2]) })}</td></tr>
        ${d ? `<tr><th>Δ E / N / h</th><td>${num(d.e)} / ${num(d.n)} / ${num(d.h)} m</td></tr>
        <tr><th>${IDIOMA.t("Δ horizontal")}</th><td><b>${num(d.horizontal)} m</b> <span class="tenue">${b.antes?.origem === "utilizador" ? IDIOMA.t("(antes: posição do campo)") : IDIOMA.t("(antes: cabeçalho)")}</span></td></tr>` : ""}
      </table>
      ${(b.vetores || []).filter((v) => v.ok).length > 2 && !aj.nota ? [...puxa].map((k) => `<div class="botoes"><button data-tirar="${esc(k)}" ${E.ocupado ? "disabled" : ""} title="${IDIOMA.t("Desmarca a estação, volta a processar e diz quanto mudou")}">${IDIOMA.t("Tirar {codigo} e processar de novo", { codigo: esc(k) })}</button></div>`).join("") : ""}
      ${blocoSugestoes(b, sessaoAtual)}
      ${blocoPartes(b, "base")}`;
  }

  /* cortes sugeridos pelos resíduos (gnss_sugestoes.py): ensaiam-se antes de se aplicarem */
  function blocoSugestoes(b, s) {
    if (!(b.sugestoes || []).length) return "";
    const cm = (v) => (v == null ? "—" : num(v * 100, 1));
    const raz = { fase: IDIOMA.t("resíduo da fase alto"), saltos: IDIOMA.t("saltos de ciclo") };
    const x = E.ensaios[s.id]?.processada === b.processada ? E.ensaios[s.id] : null, r = x?.ensaio;
    const lado = (e) => `${IDIOMA.t("{a} de {b} fixos", { a: e.fixos, b: e.vetores })} · ${cm(e.discordancia)} cm`;
    return `<div id="sugestoes-cortes"><h3 style="margin:12px 0 4px">${IDIOMA.t("Satélites suspeitos")}</h3>
      <p class="tenue">${IDIOMA.t("Os vetores não concordam bem e estes satélites têm maus dados. Cortar nem sempre melhora: experimente e compare.")}</p>
      <table class="dados">${b.sugestoes.map((c) => `<tr><td><b>${esc(c.sat)}</b></td>
        <td>${c.inicio ? esc(hms(c.inicio)) : IDIOMA.t("início")} – ${c.fim ? esc(hms(c.fim)) : IDIOMA.t("fim")}</td><td>${c.razoes.map((k) => esc(raz[k] || k)).join(", ")}</td></tr>`).join("")}</table>
      ${r ? `<table class="dados"><tr><th></th><th>${IDIOMA.t("Vetores · maior discordância")}</th></tr>
          <tr><th>${IDIOMA.t("Como está")}</th><td>${lado(r.antes)}</td></tr><tr><th>${IDIOMA.t("Com os cortes")}</th><td>${lado(r.depois)}</td></tr>
          ${r.delta ? `<tr><th>${IDIOMA.t("A base muda E/N/h")}</th><td>${cm(r.delta.e)} / ${cm(r.delta.n)} / ${cm(r.delta.h)} cm</td></tr>` : ""}</table>
        <p>${r.melhor ? "✓ " + IDIOMA.t("Os vetores concordam bem melhor: recomenda-se aplicar.") : "✗ " + IDIOMA.t("Não melhorou: recomenda-se deixar como está.")}</p>` : ""}
      <div class="botoes">${r ? `<button id="btn-aplicar-cortes" class="${r.melhor ? "principal" : "fantasma"}" ${E.ocupado ? "disabled" : ""}>${r.melhor ? IDIOMA.t("Aplicar os cortes") : IDIOMA.t("Aplicar mesmo assim")}</button>`
        : `<button id="btn-ensaiar-cortes" ${E.ocupado ? "disabled" : ""}>${E.ocupado === "ensaio" ? IDIOMA.t("A experimentar…") : IDIOMA.t("Experimentar sem eles")}</button>`}</div></div>`;
  }

  async function ensaiarCortes() {
    const s = sessao();
    E.ocupado = "ensaio"; desenharPainel();
    try { E.ensaios[s.id] = { ...(await pedir("/api/gnss/ensaiar_cortes", { projeto: PROJETO, id: s.id })), processada: s.base.processada }; }
    catch (e) { aviso(e.message, "erro"); }
    E.ocupado = false; desenharPainel();
  }

  async function aplicarCortes() {
    await mudarOpcoes({ cortes: E.ensaios[E.atual].cortes });
    await processar();
  }

  /* ---------------------------------------------------------------- rovers (fase 3: gnss_rover.py) */
  function blocoPapel(s) {
    const bases = E.sessoes.filter((x) => x.id !== s.id && x.papel !== "rover");
    const rv = s.papel === "rover";
    return `<div class="duas">
      <label class="campo">${IDIOMA.t("Papel|papel da sessão base ou rover")}<select id="s-papel"><option value="base" ${rv ? "" : "selected"}>${IDIOMA.t("Base")}</option>
        <option value="rover" ${rv ? "selected" : ""} ${bases.length ? "" : "disabled"}>${IDIOMA.t("Rover (ponto contra a base)")}</option></select></label>
      ${rv ? `<label class="campo">${IDIOMA.t("Base")}<select id="s-base">${bases.map((b) => `<option value="${esc(b.id)}" ${b.id === s.base_id ? "selected" : ""}>${esc(b.nome)}</option>`).join("")}
        ${bases.some((b) => b.id === s.base_id) ? "" : `<option value="" selected>${IDIOMA.t("(escolha)")}</option>`}</select></label>` : ""}</div>`;
  }

  function ligarPapel() {
    $("s-papel")?.addEventListener("change", (ev) => alterar({ papel: ev.target.value }, true));
    $("s-base")?.addEventListener("change", (ev) => ev.target.value && alterar({ base_id: ev.target.value }, true));
  }

  const NOMES_FONTE = () => ({ triangulacao: IDIOMA.t("triangulação"), ppp: IDIOMA.t("PPP do Vértice"), ibge: IDIOMA.t("IBGE-PPP"), rede: IDIOMA.t("rede de bases"), fixa: IDIOMA.t("coordenada conhecida") });
  const solucao = (r) => (!r ? "—" : r.solucao === "dgps" ? `<span style="color:#ff6b6b">${IDIOMA.t("DGPS (código)")}</span>`
    : r.q === 1 ? IDIOMA.t("fixa") : `<span style="color:#ffb347">${IDIOMA.t("flutuante")}</span>`);

  function blocoRover(s) {
    const r = s.rover, p = s.ponto, base = E.sessoes.find((b) => b.id === s.base_id);
    const cb = base?.coord_base_rovers;
    const sg = p?.sigma_enu || [], sv = p?.sigma_vetor_enu || [];
    const cm = (v) => (v == null ? "—" : num(v * 100, 1));
    return `<section><h2>${IDIOMA.t("Ponto (rover)")}</h2>
      <p class="tenue">${base ? (cb ? IDIOMA.t("Base {nome}: coordenada pelo {fonte} (escolhe-se na sessão da base).", { nome: base.nome, fonte: NOMES_FONTE()[cb.fonte] || cb.fonte })
        : IDIOMA.t("A base {nome} ainda não tem coordenada: processe-a ou escreva a coordenada conhecida.", { nome: base.nome })) : IDIOMA.t("Escolha a sessão da base deste rover.")}</p>
      <div class="botoes"><button id="btn-rover" class="principal" ${base && cb && !E.ocupado ? "" : "disabled"} title="${IDIOMA.t("Vetor do RTKLIB da base (fixa) para este ponto, com a confirmação pelo código diferencial")}">${E.ocupado === "rover" ? IDIOMA.t("A processar…") : IDIOMA.t("Processar o rover")}</button>
        ${base && (base.base || base.ppp || base.fixa) ? `<button id="btn-relatorio" title="${IDIOMA.t("Relatório da base com os pontos do rover")}">${IDIOMA.t("Relatório…")}</button>` : ""}</div>
      ${s.rover_erro && !r ? `<div class="alerta">⚠ ${esc(s.rover_erro)}</div>` : ""}
      ${r ? `${resumoOpcoes(r, s)}
        ${(r.avisos || []).map((x) => `<div class="alerta">⚠ ${esc(x)}</div>`).join("")}
        <table class="dados">
          <tr><th>${IDIOMA.t("Solução")}</th><td>${solucao(r)}${r.solucao !== "dgps" ? ` · ratio ${num(r.ratio, 1)}` : ""} · ${IDIOMA.t("{ns} satélites", { ns: esc(r.ns) })}</td></tr>
          <tr><th>${IDIOMA.t("Vetor")}</th><td>${IDIOMA.t("{d} m", { d: num(r.comprimento_m, 3) })} · ${esc(minutos(r.janela?.duracao_s || 0))}</td></tr>
          ${r.dif_dgps ? `<tr><th>${IDIOMA.t("Fase − código (DGPS)")}</th><td>${IDIOMA.t("{h} m em planta · {v} m em altura", { h: num(r.dif_dgps.h, 2), v: num(r.dif_dgps.v, 2) })}</td></tr>` : ""}
          ${r.snr?.rover ? `<tr><th>${IDIOMA.t("Sinal L1 (rover / base)")}</th><td>${num(r.snr.rover, 0)} / ${num(r.snr.base, 0)} dB-Hz</td></tr>` : ""}
          ${p ? `<tr><th>${IDIOMA.t("Latitude")}</th><td>${esc(gms(p.lat))}</td></tr>
          <tr><th>${IDIOMA.t("Longitude")}</th><td>${esc(gms(p.lon))}</td></tr>
          <tr><th>${IDIOMA.t("h elipsoidal")}</th><td>${num(p.h)} m</td></tr>
          ${linhasAltitude(p)}
          <tr><th>${IDIOMA.t("E / N (EPSG {epsg})", { epsg: p.epsg })}</th><td><b>${num(p.e)} / ${num(p.n)}</b></td></tr>
          <tr><th>σ E / N / h</th><td>${IDIOMA.t("{s} / {s2} / {s3} cm", { s: cm(sg[0]), s2: cm(sg[1]), s3: cm(sg[2]) })} <span class="tenue">${p.sigma_base_enu ? IDIOMA.t("(vetor {a} / {b} / {c} cm + base)", { a: cm(sv[0]), b: cm(sv[1]), c: cm(sv[2]) }) : IDIOMA.t("(só o vetor)")}</span></td></tr>` : ""}
        </table>` : `<p class="tenue">${IDIOMA.t("Calcula o ponto com um vetor da base (fixa) para o rover, na janela em que os dois gravaram.")}</p>`}
    </section>`;
  }

  function blocoRovers(s) {
    const lista = roversDe(s);
    if (!lista.length) return "";
    const cb = s.coord_base_rovers, esc2 = s.coord_rovers || "auto", nomes = NOMES_FONTE();
    const ops = [["auto", IDIOMA.t("Automático (conhecida, senão IBGE-PPP, triangulação ou PPP)")], ...(s.fixa ? [["fixa", nomes.fixa]] : []), ["triangulacao", nomes.triangulacao], ["ppp", nomes.ppp], ["ibge", nomes.ibge], ...(s.rede ? [["rede", nomes.rede]] : [])];
    return `<section><h2>${IDIOMA.t("Pontos (rovers)")} <span class="folga"></span><button id="btn-rovers" class="principal" ${cb && !E.ocupado ? "" : "disabled"}>${E.ocupado === "rovers" ? IDIOMA.t("A processar…") : IDIOMA.t("Processar todos")}</button></h2>
      <label class="campo">${IDIOMA.t("Coordenada da base para os rovers")}<select id="s-coord-rovers">${ops.map(([v, r]) => `<option value="${v}" ${v === esc2 ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></label>
      <p class="tenue">${cb ? IDIOMA.t("Em uso: {fonte} · E {e} · N {n} · h {h} m. Mudar a escolha muda logo os pontos (não é preciso processar de novo).", { fonte: nomes[cb.fonte] || cb.fonte, e: num(cb.e), n: num(cb.n), h: num(cb.h) }) : IDIOMA.t("A base ainda não tem essa coordenada.")}</p>
      ${esc2 === "rede" && cb?.fonte !== "rede" ? `<div class="alerta">⚠ ${IDIOMA.t("A base ou uma coordenada conhecida mudou depois da rede: usa-se a triangulação até ajustar a rede outra vez.")}</div>` : ""}
      <table class="dados"><tr><th>${IDIOMA.t("Ponto")}</th><th>${IDIOMA.t("Solução")}</th><th class="num">E / N / h (m)</th><th class="num">${IDIOMA.t("σ planta / h (cm)")}</th></tr>
        ${cb ? `<tr><td><b>${esc(s.nome)}</b> <span class="tenue">${IDIOMA.t("base")}</span></td><td>${esc(nomes[cb.fonte] || cb.fonte)}</td><td class="num">${num(cb.e)}<br>${num(cb.n)}<br>${num(cb.h)}</td>
          <td class="num">${cb.sigma_enu ? `${num(Math.hypot(cb.sigma_enu[0], cb.sigma_enu[1]) * 100, 1)} / ${num(cb.sigma_enu[2] * 100, 1)}` : "—"}</td></tr>` : ""}
        ${lista.map((x) => { const p = x.ponto, sg = p?.sigma_enu; return `<tr><td><a href="#" data-ir="${esc(x.id)}">${esc(x.nome)}</a></td>
          <td>${x.rover ? solucao(x.rover) : x.rover_erro ? `<span style="color:#ff6b6b" title="${esc(x.rover_erro)}">${IDIOMA.t("erro")}</span>` : `<span class="tenue">${IDIOMA.t("por processar")}</span>`}</td>
          <td class="num">${p ? `${num(p.e)}<br>${num(p.n)}<br>${num(p.h)}` : "—"}</td>
          <td class="num">${sg ? `${num(Math.hypot(sg[0], sg[1]) * 100, 1)} / ${num(sg[2] * 100, 1)}` : "—"}</td></tr>`; }).join("")}
      </table></section>`;
  }

  function ligarRovers(el) {
    $("btn-rover")?.addEventListener("click", () => calcularRovers({ id: E.atual }, "rover"));
    $("btn-rovers")?.addEventListener("click", () => calcularRovers({ base_id: E.atual }, "rovers"));
    $("s-coord-rovers")?.addEventListener("change", (ev) => alterar({ coord_rovers: ev.target.value }, true));
    el.querySelectorAll("[data-ir]").forEach((a) => a.addEventListener("click", (ev) => { ev.preventDefault(); selecionar(a.dataset.ir); }));
  }

  async function calcularRovers(alvo, tipo) {
    E.ocupado = tipo; desenharPainel();
    try {
      const r = await pedir("/api/gnss/rover", { projeto: PROJETO, ...alvo });
      (r.sessoes || [r.sessao]).forEach(substituir);
      const n = (r.sessoes || [r.sessao]).length, falhas = (r.erros || []).length;
      aviso(falhas ? IDIOMA.t("{falhas} de {n} rovers não se calcularam (ver cada um).", { falhas, n }) : (n === 1 ? IDIOMA.t("Rover processado.") : IDIOMA.t("{n} rovers processados.", { n })), falhas ? "erro" : "ok");
    } catch (e) { if (e.dados?.sessao) substituir(e.dados.sessao); aviso(e.message, "erro"); }
    E.ocupado = false; desenharLista(); desenharPainel();
  }

  async function tirarEstacao(codigo) {
    const s = sessao(), a = s.base;
    await alterar({ estacoes: (s.estacoes || []).filter((e) => e.codigo !== codigo) });
    await processar();
    const b = E.sessoes.find((x) => x.id === s.id)?.base;
    if (!b || b.processada === a.processada && b.vetores.length === a.vetores.length || b.epsg !== a.epsg) return;
    const cm = (v) => num(v * 100, 1);
    aviso(IDIOMA.t("Sem {codigo} a base mudou {e} / {n} / {h} cm (E/N/h).", { codigo, e: cm(b.e - a.e), n: cm(b.n - a.n), h: cm(b.h - a.h) }), "ok");
  }

  // todas as bases com estações marcadas, uma a uma: descarrega o que falta e processa a triangulação
  /* ---------------------------------------------------------------- rede de bases (gnss_rede.py) */
  function painelRede(el) {
    const rd = E.rede || { bases: [], pares: [], ultima: null }, u = rd.ultima, nome = (id) => sessaoPorId(id)?.nome || "?";
    const c1 = (v) => num(v * 100, 1), enu = (v) => (v ? `${c1(v[0])}<br>${c1(v[1])}<br>${c1(v[2])}` : "—");
    const reoc = rd.reocupacoes || [], chave = (r) => `${r.a}|${r.b}`;
    const comPar = new Set([...rd.pares, ...reoc].flatMap((p) => [p.a, p.b]));
    if (!E.redeMesmos) E.redeMesmos = new Set((u?.reocupacoes || []).map(chave));
    if (!E.redeIds) E.redeIds = new Set(u ? u.bases.map((b) => b.id) : comPar);
    const sel = [...E.redeIds].filter((id) => comPar.has(id));
    const ibge = u ? u.bases.filter((b) => sessaoPorId(b.id)?.coord_base_rovers?.fonte === "ibge").map((b) => b.nome) : [];
    const fracas = (u?.bases || []).filter((b) => b.fraca).map((b) => b.nome);
    const mau = u?.chi2 && u.chi2.valor > u.chi2.sup;
    el.innerHTML = `<section><h2>${IDIOMA.t("Rede de bases")}</h2>
      <p class="tenue">${IDIOMA.t("Liga as bases que gravaram ao mesmo tempo com vetores curtos e ajusta tudo junto, com as estações oficiais fixas. As bases ficam coerentes entre si; a posição absoluta melhora pouco.")}</p>
      ${rd.bases.length < 2 ? `<div class="alerta">⚠ ${IDIOMA.t("São precisas duas bases, com triangulação ou com coordenada conhecida.")}</div>`
        : !rd.pares.length && !reoc.length ? `<div class="alerta">⚠ ${IDIOMA.t("Nenhum par destas bases gravou ao mesmo tempo durante 20 min a menos de 50 km.")}</div>`
        : `${rd.bases.map((id) => `<label class="linha" style="display:block"><input type="checkbox" data-rede="${esc(id)}" ${E.redeIds.has(id) && comPar.has(id) ? "checked" : ""} ${comPar.has(id) ? "" : "disabled"}> ${esc(nome(id))}${comPar.has(id) ? "" : ` <span class="tenue">${IDIOMA.t("(sem ligação às outras)")}</span>`}${(rd.fixas || []).includes(id) ? ` <span class="tenue">${IDIOMA.t("· fixa")}</span>` : ""}</label>`).join("")}
        ${reoc.length ? `<p class="tenue">${IDIOMA.t("São o mesmo ponto, ocupado em dias diferentes? Marque só se for o mesmo marco: a rede junta as ocupações num só ponto.")}</p>
        ${reoc.map((r) => `<label class="linha" style="display:block"><input type="checkbox" data-mesmo="${esc(chave(r))}" ${E.redeMesmos.has(chave(r)) ? "checked" : ""}> ${esc(nome(r.a))} = ${esc(nome(r.b))} <span class="tenue">${IDIOMA.t("(a {d} cm)", { d: num(r.dist_m * 100, 1) })}</span></label>`).join("")}` : ""}
        ${!rd.pares.length ? "" : `<table class="dados"><tr><th>${IDIOMA.t("Par")}</th><th class="num">${IDIOMA.t("Distância")}</th><th class="num">${IDIOMA.t("Tempo comum")}</th></tr>
          ${rd.pares.map((p) => `<tr><td>${esc(nome(p.a))} – ${esc(nome(p.b))}</td><td class="num">${num(p.dist_km, 1)} km</td><td class="num">${esc(minutos(p.comum_s))}</td></tr>`).join("")}</table>`}
        <div class="botoes"><button id="btn-rede-ajustar" class="principal" ${E.ocupado || sel.length < 2 ? "disabled" : ""}>${E.ocupado === "rede" ? IDIOMA.t("A ajustar…") : IDIOMA.t("Ajustar a rede")}</button></div>`}
      ${rd.aceite ? `<div class="bom">${IDIOMA.t("As coordenadas da rede estão aceites.")}</div><div class="botoes"><button id="btn-rede-anular" ${E.ocupado ? "disabled" : ""}>${IDIOMA.t("Voltar às coordenadas de antes")}</button></div>` : ""}</section>
      ${u ? `<section><h2>${IDIOMA.t("Resultado")} <span class="tenue">· ${esc(hora(u.processada))}</span></h2>
        ${u.caduca ? `<div class="alerta">⚠ ${IDIOMA.t("As bases mudaram desde o ajuste: ajuste a rede outra vez.")}</div>` : ""}
        ${mau ? `<div class="alerta" id="rede-mau">⚠ ${IDIOMA.t("Os vetores não batem entre si dentro da precisão esperada: pode estar errada uma das triangulações ou um dos vetores entre bases, e a rede espalha esse erro. Reveja-os antes de aceitar; com só duas bases, os resíduos não dizem qual está mal.")}</div>` : ""}
        ${!fracas.length ? "" : `<div class="alerta" id="rede-fracas">⚠ ${fracas.length === u.bases.length ? IDIOMA.t("Nenhuma destas triangulações passa no seu próprio teste: a rede não corrige isso. Reveja-as antes de aceitar.")
          : IDIOMA.t("A triangulação destas bases não passa no seu próprio teste, por isso pesa menos na rede: {lista}", { lista: esc(fracas.join(", ")) })}</div>`}
        ${u.fora.length ? `<div class="alerta">⚠ ${IDIOMA.t("Ficaram de fora, sem vetor fixo: {lista}", { lista: esc(u.fora.join(", ")) })}</div>` : ""}
        ${ibge.length ? `<div class="alerta">⚠ ${IDIOMA.t("Estas bases usam agora o IBGE-PPP, que não entra na rede; ao aceitar passam a usar a rede: {lista}", { lista: esc(ibge.join(", ")) })}</div>` : ""}
        <table class="dados" id="rede-bases"><tr><th>${IDIOMA.t("Base")}</th><th class="num">E / N / h (m)</th><th class="num">${IDIOMA.t("rede − triangulação (cm)")}</th><th class="num">σ (cm)</th></tr>
          ${u.bases.map((b) => `<tr><td>${esc(b.nome)}</td><td class="num">${num(b.e)}<br>${num(b.n)}<br>${num(b.h)}</td><td class="num">${b.delta ? ["e", "n", "h"].map((k) => c1(b.delta[k])).join("<br>") : "—"}</td><td class="num">${b.fixa ? IDIOMA.t("fixa") : b.sigma_enu.map(c1).join("<br>")}</td></tr>`).join("")}</table>
        ${u.reocupacoes?.length ? `<table class="dados"><tr><th>${IDIOMA.t("Mesmo ponto em dias diferentes")}</th><th class="num" style="white-space:normal">${IDIOMA.t("diferença antes E / N / h (cm)")}</th></tr>
          ${u.reocupacoes.map((r) => `<tr><td>${esc(r.nomes.join(" – "))}</td><td class="num">${enu(r.dif)}</td></tr>`).join("")}</table>` : ""}
        ${!u.vetores.length ? "" : `<table class="dados"><tr><th>${IDIOMA.t("Vetor entre bases")}</th><th class="num" style="white-space:normal">${IDIOMA.t("desencontro antes E / N / h (cm)")}</th><th class="num" style="white-space:normal">${IDIOMA.t("resíduo E / N / h (cm)")}</th></tr>
          ${u.vetores.map((v) => `<tr><td>${esc(v.nomes.join(" – "))}${v.usado ? "" : `<br><span class="tenue">⚠ ${esc(v.erro || "")}</span>`}</td><td class="num">${enu(v.desencontro)}</td><td class="num">${enu(v.residuo)}</td></tr>`).join("")}</table>`}
        <table class="dados"><tr><th>${IDIOMA.t("Vetor à estação oficial")}</th><th class="num">${IDIOMA.t("resíduo E / N / h (cm)")}</th></tr>
          ${u.longos.map((l) => `<tr><td>${l.w > 3 ? "⚠ " : ""}${esc(l.estacao)} → ${esc(l.nome)}</td><td class="num">${enu(l.residuo)}</td></tr>`).join("")}</table>
        ${u.bases.some((b) => b.fixa) ? `<p class="tenue">${IDIOMA.t("As bases com coordenada conhecida ficam fixas; no seu grupo, as estações oficiais só servem de conferência.")}</p>` : ""}
        <p class="tenue">${u.gl ? `σ₀ ${num(u.sigma0, 2)} · ${IDIOMA.t("{n} graus de liberdade", { n: u.gl })}` : IDIOMA.t("Sem medições a mais para conferir: compare com a triangulação de cada base.")}</p>
        <div class="botoes"><button id="btn-rede-aceitar" class="principal" ${E.ocupado || u.caduca ? "disabled" : ""} title="${IDIOMA.t("As bases e os seus rovers passam a usar a coordenada da rede; a triangulação fica guardada")}">${mau || (fracas.length && fracas.length === u.bases.length) ? IDIOMA.t("Aceitar mesmo assim") : IDIOMA.t("Aceitar as coordenadas da rede")}</button><button id="btn-rede-relatorio">${IDIOMA.t("Relatório…")}</button></div></section>` : ""}`;
    el.querySelectorAll("[data-rede]").forEach((x) => x.addEventListener("change", () => { E.redeIds[x.checked ? "add" : "delete"](x.dataset.rede); desenharPainel(); }));
    el.querySelectorAll("[data-mesmo]").forEach((x) => x.addEventListener("change", () => E.redeMesmos[x.checked ? "add" : "delete"](x.dataset.mesmo)));
    $("btn-rede-ajustar")?.addEventListener("click", () => pedirRede("ajustar", { ids: sel, mesmos: [...E.redeMesmos].map((k) => k.split("|")) }));
    $("btn-rede-relatorio")?.addEventListener("click", () => pedir("/api/gnss/rede", { projeto: PROJETO, acao: "relatorio" }).then(() => aviso(IDIOMA.t("Relatório aberto."), "ok")).catch((e) => aviso(e.message, "erro")));
    $("btn-rede-aceitar")?.addEventListener("click", () => pedirRede("aceitar"));
    $("btn-rede-anular")?.addEventListener("click", () => pedirRede("anular"));
  }

  async function abrirRede() {
    E.atual = "rede"; E.redeIds = null; E.redeMesmos = null;
    try { E.rede = (await pedir(`/api/gnss/estado?projeto=${encodeURIComponent(PROJETO)}`)).rede; } catch (e) { aviso(e.message, "erro"); }
    desenharTudo(true);
  }

  async function pedirRede(acao, mais = {}) {
    E.ocupado = "rede"; desenharPainel();
    try {
      const r = await pedir("/api/gnss/rede", { projeto: PROJETO, acao, ...mais });
      E.rede = r.rede; E.sessoes = r.sessoes; lerRtk(r);
      if (acao !== "ajustar") aviso(acao === "aceitar" ? IDIOMA.t("As coordenadas da rede estão aceites.") : IDIOMA.t("Coordenadas de antes repostas."), "ok");
    } catch (e) { aviso(e.message, "erro"); }
    E.ocupado = false; desenharTudo(false);
  }

  async function processarTodas() {
    const antes = E.atual, bases = E.sessoes.filter((s) => s.papel !== "rover" && (s.estacoes || []).length), erros = [];
    if (!bases.length) { aviso(IDIOMA.t("Nenhuma base tem estações marcadas."), "erro"); return; }
    E.ocupado = "todas";
    const botao = $("btn-todas");
    botao.disabled = true;
    for (const [i, s] of bases.entries()) {
      botao.textContent = IDIOMA.t("A processar {i} de {n}…", { i: i + 1, n: bases.length });
      desenharPainel();
      try {
        const chaves = (s.estacoes || []).every((e) => (s.descargas || []).some((d) => d.codigo === e.codigo && d.estado === "ok"));
        if (!chaves || !(s.descargas || []).every((d) => d.estado === "ok")) {
          const r = await pedir("/api/gnss/descarregar", { projeto: PROJETO, id: s.id });
          substituir(r.sessao);
        }
        substituir((await pedir("/api/gnss/processar", { projeto: PROJETO, id: s.id })).sessao);
      } catch (e) { if (e.dados?.sessao) substituir(e.dados.sessao); erros.push(`${s.nome}: ${e.message}`); }
    }
    E.ocupado = false; E.atual = antes;
    botao.disabled = false; botao.textContent = IDIOMA.t("Processar todas as bases");
    await carregar(true);
    aviso(IDIOMA.t("Bases processadas: {ok} de {n}.", { ok: bases.length - erros.length, n: bases.length }), erros.length ? "erro" : "ok");
    erros.forEach((x) => aviso(x, "erro"));
  }

  async function processar() {
    E.ocupado = "processar"; desenharPainel();
    try {
      const r = await pedir("/api/gnss/processar", { projeto: PROJETO, id: E.atual });
      substituir(r.sessao);
      if (roversDe(r.sessao).length) await carregar(true);
      aviso(IDIOMA.t("Base processada."), "ok");
    } catch (e) { if (e.dados?.sessao) substituir(e.dados.sessao); aviso(e.message, "erro"); }
    E.ocupado = false; desenharPainel();
  }

  // já saíram as órbitas finais para algum PPP feito com as rápidas? (em segundo plano, ao abrir a página)
  async function procurarFinais() {
    if (!E.sessoes.some((s) => (s.ppp?.produtos || []).some((x) => x.qualidade !== "final"))) return;
    try { E.finais = new Set((await pedir("/api/gnss/finais", { projeto: PROJETO })).ids); } catch { return; }
    if (E.finais.size && !E.ocupado) { desenharLista(); if (E.finais.has(E.atual)) desenharPainel(); }
  }

  async function calcularComFinais() {
    const id = E.atual, a = sessao().ppp;
    await calcularPpp();
    const q = E.sessoes.find((s) => s.id === id)?.ppp;
    if (!q || q === a || (q.produtos || []).some((x) => x.qualidade !== "final") || q.epsg !== a.epsg) return;
    E.finais.delete(id); desenharLista(); desenharPainel();
    const cm = (v) => num(v * 100, 1);
    aviso(IDIOMA.t("Com as órbitas finais o PPP mudou {e} / {n} / {h} cm (E/N/h).", { e: cm(q.e - a.e), n: cm(q.n - a.n), h: cm(q.h - a.h) }), "ok");
  }

  async function calcularPpp() {
    E.ocupado = "ppp"; desenharPainel();
    try {
      const r = await pedir("/api/gnss/ppp", { projeto: PROJETO, id: E.atual });
      substituir(r.sessao);
      if (roversDe(r.sessao).length) await carregar(true);
      aviso(IDIOMA.t("PPP calculado."), "ok");
    } catch (e) { if (e.dados?.sessao) substituir(e.dados.sessao); aviso(e.message, "erro"); }
    E.ocupado = false; desenharPainel();
  }

  async function relatorio() {
    try { await pedir("/api/gnss/relatorio", { projeto: PROJETO, id: E.atual }); aviso(IDIOMA.t("Relatório aberto."), "ok"); }
    catch (e) { aviso(e.message, "erro"); }
  }

  function gravarAntes() {
    const v = ["antes-e", "antes-n", "antes-h"].map((id) => $(id).value.trim());
    if (v.every((x) => x === "")) return alterar({ antes: null });
    if (v.some((x) => x === "" || !isFinite(Number(x)))) return;   // espera pelos três
    alterar({ antes: { e: Number(v[0]), n: Number(v[1]), h: Number(v[2]) } });
  }

  function substituir(s) {
    const i = E.sessoes.findIndex((x) => x.id === s.id);
    if (i >= 0) E.sessoes[i] = s; else E.sessoes.push(s);
  }

  // tudo = recarregar todas as sessões (os pontos dos rovers dependem da base) e redesenhar o painel
  async function alterar(campos, tudo = false) {
    try {
      const r = await pedir("/api/gnss/sessao", { projeto: PROJETO, id: E.atual, ...campos });
      substituir(r.sessao);
      if (tudo || "ibge" in campos) { await carregar(true); return; }
      desenharLista(); desenharMapa(false);
      if ("estacoes" in campos) desenharPainel();
    } catch (e) { aviso(e.message, "erro"); if (tudo) desenharPainel(); }
  }

  async function importar() {
    try {
      const r = await pedir("/api/gnss/importar", { projeto: PROJETO });
      if (r.cancelado) return;
      const novas = r.sessoes || [r.sessao];
      novas.forEach(substituir);
      E.atual = (novas.find((x) => x.papel !== "rover") || novas[0]).id;
      desenharTudo(true);
      const rovers = novas.filter((x) => x.papel === "rover").length;
      aviso(novas.length === 1 ? IDIOMA.t("Importado: {nome}", { nome: novas[0].nome }) : IDIOMA.t("Importados {n} ficheiros ({r} como rover).", { n: novas.length, r: rovers }), "ok");
      (r.erros || []).forEach((x) => aviso(x, "erro"));
    } catch (e) { aviso(e.message, "erro"); }
  }

  async function descarregar() {
    E.ocupado = "descarregar"; desenharPainel();
    try {
      const r = await pedir("/api/gnss/descarregar", { projeto: PROJETO, id: E.atual });
      substituir(r.sessao);
      const falhas = r.descargas.filter((d) => d.estado !== "ok").length;
      aviso(falhas ? IDIOMA.t("{falhas} de {n} ficheiros não se descarregaram (ver a lista).", { falhas, n: r.descargas.length }) : IDIOMA.t("Descarregados {n} ficheiros.", { n: r.descargas.length }), falhas ? "erro" : "ok");
    } catch (e) { aviso(e.message, "erro"); }
    E.ocupado = false; desenharPainel();
  }

  async function apagar() {
    const s = sessao();
    if (!s || !confirm(IDIOMA.t("Apagar a sessão \"{nome}\"? A cópia do RINEX no projeto também é apagada (o ficheiro original não).", { nome: s.nome }))) return;
    try {
      await pedir("/api/gnss/apagar", { projeto: PROJETO, id: s.id });
      E.sessoes = E.sessoes.filter((x) => x.id !== s.id);
      E.atual = E.sessoes[0]?.id || null;
      desenharTudo(true);
    } catch (e) { aviso(e.message, "erro"); }
  }

  /* ---------------------------------------------------------------- fase 4: RTK e saídas */
  const NOMES_SOL = () => ({ fixo: IDIOMA.t("fixa"), flutuante: IDIOMA.t("flutuante"), dgps: "DGPS", autonomo: IDIOMA.t("autónoma") });
  const cm = (v) => (v == null ? "—" : num(v * 100, 1));
  const lista10 = (l) => (l.length > 10 ? IDIOMA.t("{lista} e mais {n}", { lista: l.slice(0, 10).join(", "), n: l.length - 10 }) : l.join(", "));
  const lerRtk = (r) => { E.rtk = r.rtk || E.rtk; E.pontos = r.pontos || E.pontos; E.altitudes = r.altitudes || E.altitudes; };

  function painelRtk(el) {
    const lev = E.rtk.find((r) => "rtk:" + r.id === E.atual);
    if (!lev) { el.innerHTML = ""; return; }
    const bases = E.sessoes.filter((s) => s.papel !== "rover"), sol = NOMES_SOL();
    el.innerHTML = `<section><h2>${IDIOMA.t("Levantamento RTK")} <span class="folga"></span>
        <button id="btn-rtk-relatorio">${IDIOMA.t("Relatório")}</button><button id="btn-rtk-apagar" class="fantasma">${IDIOMA.t("Apagar")}</button></h2>
      <table class="dados"><tr><th>${IDIOMA.t("Ficheiro")}</th><td>${esc(lev.nome)}</td></tr><tr><th>${IDIOMA.t("Importado")}</th><td>${esc(hora(lev.importado))}</td></tr></table>
      <p class="tenue">${IDIOMA.t("Cada grupo de pontos foi medido a partir de uma base. Δ = base corrigida − base usada no RTK; liga-se sozinho à base processada a menos de 50 m.")}</p></section>
      ${lev.grupos.map((g, i) => { const br = g.base_rtk, ben = g.base_rtk_en || {}, d = g.delta; return `<section>
        <h2>${IDIOMA.t("Grupo {n}", { n: i + 1 })} <span class="tenue">· ${IDIOMA.t("{n} pontos", { n: g.pontos.length })}</span></h2>
        <table class="dados"><tr><th>${IDIOMA.t("Base do RTK")}</th><td>${br ? `${br.id != null ? esc(br.id) + " · " : ""}E ${num(ben.e)} · N ${num(ben.n)} · h ${num(br.h)}` : IDIOMA.t("o ficheiro não traz a base")}</td></tr></table>
        ${br && !br.manual ? "" : `<div class="duas" style="grid-template-columns:1fr 1fr 1fr">${["e", "n", "h"].map((k) => `<label class="campo">${k.toUpperCase()}<input data-brtk="${i}" data-k="${k}" type="number" step="0.001" value="${br?.[k] ?? ""}"></label>`).join("")}</div>`}
        <label class="campo">${IDIOMA.t("Base corrigida")}<select data-grupo="${i}"><option value="">${IDIOMA.t("— sem translação —")}</option>
          ${bases.map((b) => `<option value="${esc(b.id)}" ${b.id === g.base_id ? "selected" : ""}>${esc(b.nome)}${b.coord_base_rovers ? "" : " " + IDIOMA.t("(sem coordenada)")}</option>`).join("")}</select></label>
        ${d ? `<div class="bom">Δ: E ${num(d.e)} · N ${num(d.n)} · h ${num(d.h)} m · ${IDIOMA.t("horizontal {v} m", { v: num(Math.hypot(d.e, d.n)) })}</div>` : `<div class="alerta">⚠ ${IDIOMA.t("Sem translação: os pontos ficam como vieram.")}</div>`}
        ${(g.avisos || []).map((a) => `<div class="alerta">⚠ ${esc(a)}</div>`).join("")}
        <table class="dados"><tr><th>${IDIOMA.t("Ponto")}</th><th>${IDIOMA.t("Solução")}</th><th class="num">E / N / h (m)</th><th class="num">${IDIOMA.t("σ planta / h (cm)")}</th></tr>
          ${g.pontos.map((p) => `<tr><td>${esc(p.nome)}${p.codigo ? `<br><span class="tenue">${esc(p.codigo)}</span>` : ""}</td>
            <td>${p.solucao ? esc(sol[p.solucao] || p.solucao) : "—"}${p.avisos.length ? " ⚠" : ""}</td>
            <td class="num">${num(p.depois.e)}<br>${num(p.depois.n)}<br>${num(p.depois.h)}</td>
            <td class="num">${p.sigma ? `${cm(p.sigma[0])} / ${cm(p.sigma[2])}` : "—"}</td></tr>`).join("")}</table></section>`; }).join("")}`;
    el.querySelectorAll("select[data-grupo]").forEach((x) => x.addEventListener("change", () => alterarRtk({ grupo: Number(x.dataset.grupo), base_id: x.value || null })));
    el.querySelectorAll("input[data-brtk]").forEach((x) => x.addEventListener("change", () => {
      const i = x.dataset.brtk, v = Object.fromEntries([...el.querySelectorAll(`input[data-brtk="${i}"]`)].map((y) => [y.dataset.k, y.value.trim()]));
      if (Object.values(v).every((y) => y === "")) return alterarRtk({ grupo: Number(i), base_rtk: null });
      if (Object.values(v).some((y) => y === "" || !isFinite(Number(y)))) return;
      alterarRtk({ grupo: Number(i), base_rtk: { e: Number(v.e), n: Number(v.n), h: Number(v.h) } });
    }));
    $("btn-rtk-relatorio").addEventListener("click", () => pedir("/api/gnss/rtk/relatorio", { projeto: PROJETO, id: lev.id }).then(() => aviso(IDIOMA.t("Relatório aberto."), "ok")).catch((e) => aviso(e.message, "erro")));
    $("btn-rtk-apagar").addEventListener("click", async () => {
      if (!confirm(IDIOMA.t("Apagar o levantamento RTK \"{nome}\"? (o ficheiro original não)", { nome: lev.nome }))) return;
      try { lerRtk(await pedir("/api/gnss/rtk/apagar", { projeto: PROJETO, id: lev.id })); E.atual = "saidas"; desenharTudo(false); } catch (e) { aviso(e.message, "erro"); }
    });
  }

  async function alterarRtk(campos) {
    try { lerRtk(await pedir("/api/gnss/rtk/alterar", { projeto: PROJETO, id: E.atual.slice(4), ...campos })); desenharLista(); desenharPainel(); }
    catch (e) { aviso(e.message, "erro"); desenharPainel(); }
  }

  async function importarRtk() {
    try {
      const r = await pedir("/api/gnss/rtk/importar", { projeto: PROJETO });
      if (r.cancelado) return;
      lerRtk(r);
      E.atual = "rtk:" + r.importados.at(-1);
      desenharTudo(false);
      aviso(r.importados.length === 1 ? IDIOMA.t("Levantamento RTK importado.") : IDIOMA.t("{n} levantamentos RTK importados.", { n: r.importados.length }), "ok");
      (r.avisos || []).forEach((x) => aviso(x, "erro"));
    } catch (e) { aviso(e.message, "erro"); }
  }

  function painelSaidas(el) {
    const P = E.pontos, sol = NOMES_SOL(), A = E.altitudes || {};
    const op = (v, atual, texto) => `<option value="${v}" ${v === atual ? "selected" : ""}>${texto}</option>`;
    const orig = { base: IDIOMA.t("base"), rover: IDIOMA.t("rover"), rtk: "RTK" };
    el.innerHTML = `<section><h2>${IDIOMA.t("Pontos finais")}</h2>
      <p class="tenue">${IDIOMA.t("Bases (coordenada escolhida para os rovers), rovers e pontos RTK transladados. Método do SIGEF: PG1 estático, PG8 DGPS, PG6 RTK, PG9 PPP.")}</p>
      <div class="duas">
        <label class="campo">${IDIOMA.t("Z do TXT e dos pontos")}<select id="sai-cota">${op("h", A.cota, IDIOMA.t("Altura elipsoidal (h)"))}${op("H", A.cota, IDIOMA.t("Altitude (geoide)"))}</select></label>
        <label class="campo">${IDIOMA.t("Geoide no Brasil")}<select id="sai-geoide">${op("auto", A.modelo, IDIOMA.t("Automático (hgeoHNOR2025)"))}${op("hgeoHNOR2020", A.modelo, "hgeoHNOR2020")}</select></label>
      </div>
      <p class="tenue">${IDIOMA.t("O CSV leva sempre as duas. O SIGEF pede a altura elipsoidal: não envie altitudes para os pontos que vão para lá.")}</p>
      <div class="botoes"><button id="sai-csv" ${P.length ? "" : "disabled"}>${IDIOMA.t("Exportar CSV")}</button><button id="sai-txt" ${P.length ? "" : "disabled"}>${IDIOMA.t("Exportar TXT")}</button>
        <button id="sai-pontos" class="principal" ${P.length ? "" : "disabled"} title="${IDIOMA.t("Entram como uma importação \"GNSS\": um novo envio substitui o anterior")}">${IDIOMA.t("Enviar para os pontos do projeto")}</button>
        <button id="sai-sigef" ${P.length ? "" : "disabled"} title="${IDIOMA.t("Os σ e o método de cada ponto vão para o SIGEF: os vértices criados nesses pontos ficam com eles")}">${IDIOMA.t("Enviar para o SIGEF")}</button></div>
      ${P.length ? `<table class="dados" style="margin-top:8px"><tr><th>${IDIOMA.t("Ponto")}</th><th>${IDIOMA.t("Método")}</th><th class="num">E / N / h (m)</th><th class="num">${IDIOMA.t("σ planta / h (cm)")}</th></tr>
        ${P.map((p) => `<tr><td>${esc(p.nome)}<br><span class="tenue">${esc(orig[p.origem] || p.origem)}${p.solucao ? " · " + esc(sol[p.solucao] || NOMES_FONTE()[p.solucao] || p.solucao) : ""}</span></td>
          <td>${esc(p.metodo)}${p.avisos.length ? ` <span title="${esc(p.avisos.join(" · "))}">⚠</span>` : ""}</td>
          <td class="num">${num(p.e)}<br>${num(p.n)}<br>${num(p.h)}${p.altitude ? `<br><b title="${IDIOMA.t("Altitude ({datum})", { datum: esc(p.altitude.datum) })} · ${esc(p.altitude.modelo)}">${num(p.altitude.H)}</b>` : ""}</td>
          <td class="num">${p.sigma ? `${cm(Math.hypot(p.sigma[0], p.sigma[1]))} / ${cm(p.sigma[2])}` : "—"}</td></tr>`).join("")}</table>`
        : `<p class="suave">${IDIOMA.t("Ainda não há pontos GNSS: processe uma base, os rovers ou importe RTK.")}</p>`}</section>`;
    const saida = async (acao) => {
      try {
        const r = await pedir("/api/gnss/saidas", { projeto: PROJETO, acao, abrir: true });
        if (acao === "csv" || acao === "txt") aviso(IDIOMA.t("Exportado: {ficheiro}", { ficheiro: r.ficheiro }), "ok");
        else if (acao === "pontos") {
          aviso(IDIOMA.t("{n} pontos enviados para o projeto.", { n: r.enviados }), "ok");
          if (r.repetidos.length) aviso(IDIOMA.t("Ficaram de fora (o nome já existe no projeto): {lista}", { lista: lista10(r.repetidos) }), "erro");
        } else {
          aviso(IDIOMA.t("{n} pontos com σ e método enviados para o SIGEF (recarregue o separador SIGEF se estiver aberto).", { n: r.enviados }), "ok");
          if (r.sem_sigma.length) aviso(IDIOMA.t("Sem σ (não foram): {lista}", { lista: lista10(r.sem_sigma) }), "erro");
        }
      } catch (e) { aviso(e.message, "erro"); }
    };
    const mudar = async (campos) => {
      try {
        const r = await pedir("/api/gnss/altitudes", { projeto: PROJETO, ...campos });
        E.sessoes = r.sessoes; lerRtk(r);
      } catch (e) { aviso(e.message, "erro"); }
      desenharPainel();
    };
    $("sai-cota").addEventListener("change", (ev) => mudar({ cota: ev.target.value }));
    $("sai-geoide").addEventListener("change", (ev) => mudar({ modelo: ev.target.value }));
    ["csv", "txt", "pontos", "sigef"].forEach((a) => $("sai-" + a).addEventListener("click", () => saida(a)));
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (!PROJETO) { $("painel").innerHTML = `<section><p class="suave">${IDIOMA.t("Abra um projeto primeiro (separador Início).")}</p></section>`; return; }
    mapa = window.GNSS_MAPA.criar($("mapa"), {
      aoClicarEstacao(e) {
        const s = sessao();
        if (!s) return;
        const chave = `${e.rede}:${e.codigo}`, atuais = s.estacoes || [];
        const novas = atuais.some((x) => `${x.rede}:${x.codigo}` === chave) ? atuais.filter((x) => `${x.rede}:${x.codigo}` !== chave) : [...atuais, { rede: e.rede, codigo: e.codigo }];
        alterar({ estacoes: novas }).then(desenharPainel);
      },
    });
    $("btn-importar").addEventListener("click", importar);
    $("btn-todas").addEventListener("click", processarTodas);
    $("btn-rede").addEventListener("click", abrirRede);
    $("lista-sessoes").addEventListener("click", (ev) => { const d = ev.target.closest(".sessao"); if (d) selecionar(d.dataset.id); });
    $("lista-rtk").addEventListener("click", (ev) => { const d = ev.target.closest(".sessao"); if (d) selecionar(d.dataset.id); });
    $("btn-rtk").addEventListener("click", importarRtk);
    $("btn-saidas").addEventListener("click", () => { E.atual = "saidas"; carregar(true).catch((e) => aviso(e.message, "erro")); });
    carregar(false).then(procurarFinais).catch((e) => aviso(e.message, "erro"));
  });

  window.GNSS = { estado: () => E, recarregar: carregar, selecionar };
})();
