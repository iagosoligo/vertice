// sigef_matricula.js — SIGEF: Restituir matrícula (botão "Matrícula" na barra do mapa).
// Cola-se a descrição da matrícula (tabela de azimutes/rumos e distâncias, ou memorial em texto corrido) e o Vértice
// preenche a tabela dos lados (matricula_geo.js → lerTexto); também se escreve à mão. Com a coordenada do 1.º vértice
// (lida do texto, escrita, ou clicada num ponto/vértice do mapa) calcula o polígono, o fecho (erro linear, 1:N), a área
// plana e a do SGL (a do memorial), e compara com a área registrada; desenha-o por cima do mapa.
// "Criar parcela" passa-o a parcela do imóvel (vértices ligados aos que existem e aos pontos até 2 cm, confrontantes
// de cada lado), com desfazer. Também exporta CSV e DXF. O trabalho fica guardado neste computador, por projeto.
// Textos em português do Brasil.
(function () {
  "use strict";
  const PID = new URLSearchParams(location.search).get("projeto");
  const M = window.MATRICULA_GEO, G = window.SIGEF_GEO;
  if (!PID || !M || !G) return;
  const P = () => window.SIGEF_PAGINA;
  const CHAVE = "vertice_matricula_" + PID;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LOCALE = ["en", "es"].includes(IDIOMA.atual) ? IDIOMA.locale : "pt-BR";   // números como no idioma
  const num = (v, c = 2) => (Number.isFinite(v) ? Number(v).toLocaleString(LOCALE, { minimumFractionDigits: c, maximumFractionDigits: c }) : "—");
  // valores que vão para os campos e voltam a ser lidos (M.lerNumero): sempre como hoje, em pt-BR
  const numCampo = (v, c = 2) => Number(v).toLocaleString("pt-BR", { minimumFractionDigits: c, maximumFractionDigits: c });
  const UNIDADES = { m: [IDIOMA.t("metros"), 1], braca: [IDIOMA.t("braças (2,2 m)"), 2.2], vara: [IDIOMA.t("varas (1,1 m)"), 1.1] };
  const MODOS = { azimute: IDIOMA.t("Azimute"), rumo: IDIOMA.t("Rumo (quadrante)"), horario: IDIOMA.t("Ângulo horário (da ré para a vante)"), interno: IDIOMA.t("Ângulo interno"),
                  lados: IDIOMA.t("Só distâncias e área (lote de 4 lados)") };
  // sistemas da matrícula (o servidor converte para o do projeto: sigef.py → transformar_matricula)
  const SISTEMAS = { "": IDIOMA.t("O do projeto") };
  for (let f = 18; f <= 25; f++) SISTEMAS[31960 + f] = `SIRGAS 2000 / UTM ${f}S`;
  for (let f = 18; f <= 25; f++) SISTEMAS[29170 + f] = `SAD69 / UTM ${f}S`;
  for (let f = 21; f <= 25; f++) SISTEMAS[22500 + f] = `Córrego Alegre / UTM ${f}S`;

  let est = novo(), caixa = null, aberta = false, res = null, sgl = null, pedidoSgl = 0, aClicar = false, encaixar = null, pedidoConv = 0, figs = [], aLer = false;
  const convCache = new Map();
  function novo() { return { numero: "", texto: "", modo: "azimute", azIni: "", unidade: "m", inicio: ["", ""], areaReg: "", bowditch: false, lados: [],
                             epsg: "", corr: "", solucao: 0, pares: [], comEscala: false, duvidas: [], dataMag: "", notaMag: "" }; }
  try { const g = JSON.parse(localStorage.getItem(CHAVE) || "null"); if (g) est = { ...novo(), ...g }; } catch (e) { /* nada */ }
  const guardar = () => { try { localStorage.setItem(CHAVE, JSON.stringify(est)); } catch (e) { /* cheio */ } };

  /* ---------------------------------------------------------------- cálculo */
  const areaRegistrada = () => M.lerArea(/[a-z²]/i.test(est.areaReg) ? est.areaReg : est.areaReg + " m²");
  function calcular() {
    res = null;
    const ini = est.inicio.map(M.lerNumero), fator = UNIDADES[est.unidade][1];
    const lados = est.lados.map((l) => ({ ...l, dist: M.lerNumero(l.dist) }));
    const temIni = Number.isFinite(ini[0]) && Number.isFinite(ini[1]), base = temIni ? ini : [0, 0];
    let r;
    if (est.modo === "lados") {
      if (lados.length !== 4) return { erro: IDIOMA.t("Neste modo são 4 lados, pela ordem do contorno: frente, lado, fundo, lado.") };
      if (lados.some((l) => !(l.dist > 0))) return { erro: IDIOMA.t("Falta a distância de algum lado.") };
      const area = areaRegistrada();
      if (!Number.isFinite(area)) return { erro: IDIOMA.t("Neste modo a área registrada é precisa (é ela que fixa os ângulos).") };
      const raios = lados.map((l) => M.lerNumero(l.raio) * fator || 0);
      const lt = M.loteLadosArea(lados.map((l) => l.dist * fator), area, raios);
      if (lt.erro) return { erro: lt.erro };
      const so = lt.solucoes[Math.min(est.solucao, lt.solucoes.length - 1)];
      const az = Number.isFinite(M.lerAngulo(est.azIni)) ? M.lerAngulo(est.azIni) : 90, t = (90 - az) * Math.PI / 180;
      const pts = so.pts.map((q) => [base[0] + q[0] * Math.cos(t) - q[1] * Math.sin(t), base[1] + q[0] * Math.sin(t) + q[1] * Math.cos(t)]);
      r = { pts, fim: pts[0], area, fecho: { de: 0, dn: 0, erro: 0, perimetro: lados.reduce((s0, l) => s0 + l.dist * fator, 0), precisao: Infinity },
            raios, solucoes: lt.solucoes.length, angulos: so.angulos, convexo: so.convexo, suspeitos: [],
            extraArea: lados.reduce((s0, l, k) => s0 + M.segmento(l.dist * fator, raios[k]), 0) };
    } else {
      if (lados.length < 3) return { erro: IDIOMA.t("São precisos pelo menos 3 lados.") };
      const corr = M.lerNumero(est.corr) || 0;
      const azs = M.azimutes(lados, est.modo, M.lerAngulo(est.azIni)).map((a) => M.norm360(a + corr));
      const mal = lados.map((l, i) => (!Number.isFinite(azs[i]) ? (est.modo === "rumo" ? IDIOMA.t("lado {n}: rumo ilegível", { n: i + 1 }) : IDIOMA.t("lado {n}: ângulo ilegível", { n: i + 1 })) : !(l.dist > 0) ? IDIOMA.t("lado {n}: distância ilegível", { n: i + 1 }) : null)).filter(Boolean);
      if ((est.modo === "horario" || est.modo === "interno") && !Number.isFinite(M.lerAngulo(est.azIni))) mal.unshift(IDIOMA.t("falta o azimute do 1.º lado"));
      if (mal.length) return { erro: mal.slice(0, 4).join("; ") + (mal.length > 4 ? "…" : "") };
      r = M.percorrer(base, lados, azs, fator);
      r.azs = azs;
      r.suspeitos = M.suspeitos(lados, azs, r.fecho);
      if (est.bowditch && r.fecho.erro > 0) { const b = M.distribuirBowditch(r); r.pts = b.pts; r.area = b.area; r.fim = r.pts[0]; }
    }
    r.semInicio = !temIni && !est.pares.length;
    res = r;
    converter();
    return r;
  }
  // do sistema da matrícula para o do projeto (no servidor), depois o encaixe nos pares escolhidos
  async function converter() {
    const r = res, todos = [...r.pts, r.fim];
    if (!est.epsg) { r.ptsProj = todos; return posicionar(); }
    const chave = est.epsg + JSON.stringify(todos);
    if (convCache.has(chave)) { r.ptsProj = convCache.get(chave); return posicionar(); }
    r.ptsProj = null;
    const meu = ++pedidoConv;
    try {
      const x = await P().pedir("/api/sigef/matricula/transformar", { projeto: PID, epsg: +est.epsg, pts: todos });
      convCache.set(chave, x.pts);
      if (meu !== pedidoConv || res !== r) return;
      r.ptsProj = x.pts; posicionar(); resultados(); P().desenhar();
    } catch (e) { r.erroConv = e.message; resultados(); }
  }
  function posicionar() {
    const r = res, n = r.pts.length;
    const pares = est.pares.filter((p) => p.i < n).map((p) => ({ de: r.ptsProj[p.i], para: p.alvo }));
    r.T = pares.length ? M.helmert(pares, est.comEscala && pares.length >= 2) : null;
    const todos = r.T ? r.ptsProj.map(r.T.aplicar) : r.ptsProj;
    r.ptsFinal = todos.slice(0, n); r.fimFinal = todos[n];
    r.areaFinal = Math.abs(M.areaAssinada(r.ptsFinal));
    pedirSgl();
  }
  // área no SGL (a do memorial do SIGEF): geodésicas pelo servidor e a conta do sigef_geo.js
  async function pedirSgl() {
    sgl = null;
    if (!res || res.semInicio || !res.ptsFinal) return;
    const meu = ++pedidoSgl, pts = res.ptsFinal;
    try {
      const r = await P().pedir("/api/sigef/geodesicas", { projeto: PID, pts });
      if (meu !== pedidoSgl) return;
      const zs = P().todosPontos().map((q) => q.z).filter(Number.isFinite), h = zs.length ? zs.reduce((s0, z) => s0 + z, 0) / zs.length : 0;
      sgl = G.calcularParcela(r.geo.map((g) => [g[0], g[1], h])).area + (res.extraArea || 0);
      resultados();
    } catch (e) { /* sem servidor: fica só a plana */ }
  }

  /* ---------------------------------------------------------------- janela */
  function abrir() {
    if (aberta) return fechar();
    aberta = true;
    window.SIGEF_DIVISAO?.sair?.();
    caixa = document.createElement("div");
    caixa.id = "mat-caixa";
    caixa.style.cssText = "position:absolute;left:12px;top:56px;z-index:6;width:min(580px,92%);max-height:calc(100% - 80px);overflow:auto;padding:10px 12px;"
      + "border:1px solid var(--linha);border-radius:8px;background:var(--superficie, #20252a);box-shadow:0 6px 24px rgba(0,0,0,.4);font-size:var(--t-s, 13px)";
    document.getElementById("mapa-caixa").appendChild(caixa);
    document.getElementById("f-matricula")?.classList.add("ativo");
    montar();
  }
  function fechar() {
    aberta = false; aClicar = false; encaixar = null; caixa?.remove(); caixa = null;
    document.getElementById("f-matricula")?.classList.remove("ativo");
    P().desenhar();
  }

  function montar() {
    const sel = (id, ops, v) => `<select id="${id}">${Object.entries(ops).map(([k, t]) => `<option value="${k}" ${String(k) === String(v) ? "selected" : ""}>${esc(Array.isArray(t) ? t[0] : t)}</option>`).join("")}</select>`;
    const lote = est.modo === "lados", angulos = est.modo === "horario" || est.modo === "interno";
    const colDir = lote ? IDIOMA.t("Raio (curva)") : est.modo === "rumo" ? IDIOMA.t("Rumo") : angulos ? IDIOMA.t("Ângulo") : IDIOMA.t("Azimute");
    caixa.innerHTML = `
      <h2 style="margin:0 0 6px;display:flex;align-items:center;gap:6px">${IDIOMA.t("Restituir matrícula")}<span style="flex:1"></span>
        <button class="mini fantasma" id="mat-limpar" title="${IDIOMA.t("Começar outra matrícula")}">${IDIOMA.t("Limpar")}</button><button class="mini" id="mat-fechar" title="${IDIOMA.t("Fechar (Esc)")}">✕</button></h2>
      <div class="linha-campos"><label class="campo">${IDIOMA.t("Matrícula nº")}<input type="text" id="mat-num" value="${esc(est.numero)}" placeholder="6.387"></label>
        <label class="campo">${IDIOMA.t("Área registrada")}<input type="text" id="mat-area" value="${esc(est.areaReg)}" placeholder="${esc(IDIOMA.t("5,6979 ha · 951,93 m² · 2 alqueires mineiros"))}"></label></div>
      <details ${est.lados.length ? "" : "open"}><summary>${IDIOMA.t("Colar a descrição da matrícula")}</summary>
        <textarea id="mat-texto" rows="6" style="width:100%;margin-top:4px" placeholder="${IDIOMA.t("Cole a tabela (P01-P02 150°56'43&quot; 10,2956m …) ou o memorial (… azimute de … e distância de … até o vértice …). A coordenada do 1.º vértice, a área e os confrontantes também são lidos.")}">${esc(est.texto)}</textarea>
        <div class="botoes"><button class="mini principal" id="mat-ler">${IDIOMA.t("Ler o texto")}</button>
          <button class="mini" id="mat-pdf" ${aLer ? "disabled" : ""} title="${IDIOMA.t("Ler a certidão digitalizada (PDF ou imagem) com o reconhecimento de texto do Windows")}">${aLer ? IDIOMA.t("A ler…") : IDIOMA.t("Ler PDF ou imagem…")}</button>
          <input type="file" id="mat-arq" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.bmp" hidden></div></details>
      <div class="linha-campos" style="margin-top:6px"><label class="campo">${IDIOMA.t("Direções")}${sel("mat-modo", MODOS, est.modo)}</label>
        <label class="campo">${IDIOMA.t("Distâncias em")}${sel("mat-un", UNIDADES, est.unidade)}</label></div>
      ${angulos || lote ? `<label class="campo">${lote ? IDIOMA.t("Azimute da frente (1.º lado; depois acerta-se pelo encaixe)") : IDIOMA.t("Azimute do 1.º lado")}<input type="text" id="mat-azini" value="${esc(est.azIni)}" placeholder="${lote ? "90°" : "150°56'43&quot;"}"></label>` : ""}
      <div class="linha-campos" style="align-items:end"><label class="campo">${IDIOMA.t("E do 1.º vértice")}<input type="text" id="mat-e" value="${esc(est.inicio[0])}"></label>
        <label class="campo">${IDIOMA.t("N do 1.º vértice")}<input type="text" id="mat-n" value="${esc(est.inicio[1])}"></label>
        <button class="mini ${aClicar ? "ativo" : ""}" id="mat-clicar" title="${IDIOMA.t("Clicar num ponto do levantamento ou num vértice do mapa para pôr ali o 1.º vértice")}">${IDIOMA.t("Clicar no mapa")}</button></div>
      <details ${est.epsg || est.corr ? "open" : ""}><summary>${IDIOMA.t("Sistema e correção das direções")}</summary>
        <div class="linha-campos"><label class="campo" title="${IDIOMA.t("Coordenadas e azimutes da matrícula neste sistema; o desenho converte-se para o do projeto (SAD69 e Córrego Alegre com os parâmetros do PROJ, sem a grade do IBGE: erro de 1 a 2 m)")}">${IDIOMA.t("Sistema da matrícula")}${sel("mat-epsg", SISTEMAS, est.epsg)}</label>
          <label class="campo" title="${IDIOMA.t("Somada a todas as direções. Rumos magnéticos: a declinação magnética na data da medição (oeste negativa) menos a convergência meridiana no local")}">${IDIOMA.t("Correção das direções (°)")}<input type="text" id="mat-corr" value="${esc(est.corr)}" placeholder="${IDIOMA.t("ex.: -21,5")}"></label></div>
        <div class="linha-campos" style="align-items:end"><label class="campo" title="${IDIOMA.t("Data do levantamento magnético (dia/mês/ano, mês/ano ou só o ano)")}">${IDIOMA.t("Data da medição (rumos magnéticos)")}<input type="text" id="mat-data" value="${esc(est.dataMag)}" placeholder="${esc(IDIOMA.t("15/03/1978 ou 1978"))}"></label>
          <button class="mini" id="mat-decl" title="${IDIOMA.t("Declinação magnética pelo modelo IGRF-14 (1900–2030) no 1.º vértice, menos a convergência meridiana do sistema do projeto")}">${IDIOMA.t("Calcular a correção")}</button></div>
        ${est.notaMag ? `<p class="tenue" style="margin:2px 0">${esc(est.notaMag)}</p>` : ""}</details>
      <div id="mat-res" style="margin:8px 0"></div>
      ${est.duvidas?.length && est.modo !== "lados" ? `<div class="botoes" style="align-items:center;margin-bottom:4px"><span style="color:#ffb74d">${IDIOMA.t("{n} leitura(s) do OCR com dúvida (a amarelo)", { n: est.duvidas.length })}</span><span style="flex:1"></span>
        <button class="mini" id="mat-resolver" title="${IDIOMA.t("Entre as leituras possíveis de cada lado duvidoso, escolhe a combinação que melhor fecha o polígono (precisa de todos os lados legíveis)")}">${IDIOMA.t("Escolher pelo fecho")}</button></div>` : ""}
      <div id="mat-original" style="display:none;margin-bottom:4px;border:1px solid var(--linha);border-radius:6px;background:#fff;overflow:hidden" title="${IDIOMA.t("O original, para conferir a linha")}"><canvas style="display:block;width:100%"></canvas></div>
      <div style="max-height:280px;overflow:auto;border:1px solid var(--linha);border-radius:6px">
        <table class="vert" id="mat-tab" style="width:100%"><thead><tr><th>#</th><th>${IDIOMA.t("De")}</th><th>${IDIOMA.t("Para")}</th><th>${colDir}</th><th>${IDIOMA.t("Distância")}</th><th>${IDIOMA.t("Confrontante")}</th><th></th></tr></thead>
        <tbody>${est.lados.map((l, i) => `<tr data-i="${i}" ${linhaOcr(l)}><td class="tenue">${i + 1}</td>
          <td><input data-k="de" value="${esc(l.de)}" style="width:52px"></td><td><input data-k="para" value="${esc(l.para)}" style="width:52px"></td>
          <td><input data-k="${lote ? "raio" : "valor"}" value="${esc(lote ? l.raio || "" : l.valor)}" style="width:96px;${!lote && !legivelDir(l.valor) ? "outline:1px solid var(--erro,#ff7043)" : ""}" ${lote ? `placeholder="${IDIOMA.t("reto")}" title="${IDIOMA.t("Raio do arco (o lado é o desenvolvimento): positivo abaulado para fora, negativo para dentro")}"` : ""}></td>
          <td><input data-k="dist" value="${esc(l.dist)}" style="width:72px;${!(M.lerNumero(l.dist) > 0) ? "outline:1px solid var(--erro,#ff7043)" : ""}"></td>
          <td><input data-k="conf" value="${esc(l.conf || "")}" style="width:100%"></td><td><button class="mini fantasma" data-tirar="${i}" title="${IDIOMA.t("Tirar o lado")}">✕</button></td></tr>`).join("")}</tbody></table></div>
      <div class="botoes" style="margin-top:6px"><button class="mini" id="mat-mais">${IDIOMA.t("＋ Lado")}</button><span style="flex:1"></span>
        ${lote ? "" : `<label title="${IDIOMA.t("Reparte o erro de fecho pelos vértices, proporcionalmente às distâncias (regra da bússola)")}"><input type="checkbox" id="mat-bow" ${est.bowditch ? "checked" : ""}> ${IDIOMA.t("Distribuir o erro")}</label>`}</div>
      <section style="margin-top:8px;border-top:1px solid var(--linha);padding-top:6px">
        <div class="botoes" style="align-items:center"><b>${IDIOMA.t("Encaixar no levantamento")}</b><span style="flex:1"></span>
          <label title="${IDIOMA.t("Com 2 ou mais pares: deixa a escala livre (senão só roda e desloca)")}"><input type="checkbox" id="mat-escala" ${est.comEscala ? "checked" : ""}> ${IDIOMA.t("com escala")}</label>
          <button class="mini ${encaixar ? "ativo" : ""}" id="mat-pares" title="${IDIOMA.t("Clique num vértice da matrícula (desenho tracejado) e depois no ponto ou vértice do levantamento que lhe corresponde; repita para outros pares; Esc termina")}">${encaixar ? IDIOMA.t("A escolher… (Esc)") : IDIOMA.t("Escolher pares")}</button>
          ${est.pares.length ? `<button class="mini fantasma" id="mat-sem-pares">${IDIOMA.t("Tirar os pares")}</button>` : ""}</div>
        <div id="mat-pares-lista"></div></section>
      <div class="botoes" style="margin-top:8px"><button class="mini" id="mat-ver">${IDIOMA.t("Ver no mapa")}</button><button class="mini" id="mat-csv">CSV</button><button class="mini" id="mat-dxf">DXF</button>
        <span style="flex:1"></span><button class="mini principal" id="mat-criar" title="${IDIOMA.t("Passa o polígono a parcela do imóvel (com os confrontantes de cada lado). Ctrl+Z desfaz")}">${IDIOMA.t("Criar parcela")}</button></div>`;
    ligar();
    calcular(); resultados(); P().desenhar();
  }

  // linhas lidas por OCR: as que têm dúvida a amarelo (com as leituras possíveis na dica)
  const legivelDir = (v) => Number.isFinite(est.modo === "rumo" ? M.lerRumo(v) : M.lerAngulo(v));
  function linhaOcr(l) {
    const d = (est.duvidas || []).filter((x) => x.de.toUpperCase() === String(l.de).toUpperCase());
    if (!d.length) return "";
    const t = d.map((x) => x.campo === "raio" ? IDIOMA.t("lado em curva: escreva o raio")
      : ((v) => (x.campo === "dist" ? IDIOMA.t("distância: {leitura}", { leitura: v }) : IDIOMA.t("ângulo: {leitura}", { leitura: v })))(x.alternativas ? x.alternativas.map(String).join(" " + IDIOMA.t("ou") + " ") : IDIOMA.t("leitura duvidosa"))).join("; ");
    return `style="box-shadow:inset 3px 0 0 #ffb74d;background:rgba(255,183,77,.08)" title="OCR — ${esc(t)}"`;
  }
  // mostra o recorte do original (a linha da tabela) por cima da tabela
  function mostrarOriginal(de) {
    const el = caixa?.querySelector("#mat-original"); if (!el) return;
    const f = figs.find((x) => x.caixas[String(de).toUpperCase()]);
    if (!f) { el.style.display = "none"; return; }
    const [x, y, w, h] = f.caixas[String(de).toUpperCase()], cv = el.querySelector("canvas");
    const desenhar = () => {
      cv.width = w; cv.height = h;
      cv.getContext("2d").drawImage(f.img, x, y, w, h, 0, 0, w, h);
      cv.style.maxHeight = "64px"; cv.style.width = "auto"; cv.style.maxWidth = "100%";
      el.style.display = "";
    };
    if (!f.img) { f.img = new Image(); f.img.onload = desenhar; f.img.src = `data:${f.tipo};base64,${f.png}`; } else if (f.img.complete) desenhar(); else f.img.onload = desenhar;
  }
  // lote descrito só por medidas (frente, lados, fundo) → modo "lados"; devolve o aviso, ou null se não é um lote
  function usarLote(texto) {
    const lt = M.lerLote(texto);
    if (!lt) return null;
    est.modo = "lados"; est.pares = []; est.solucao = 0;
    est.lados = lt.lados.map((l) => ({ de: l.de, para: l.para, valor: "", raio: "", dist: l.distTxt, conf: l.conf }));
    est.duvidas = lt.lados.filter((l) => l.curva).map((l) => ({ de: l.de, campo: "raio", alternativas: null }));
    if (Number.isFinite(lt.area)) est.areaReg = numCampo(lt.area) + " m²";
    const curvas = lt.lados.filter((l) => l.curva).map((l) => l.conf || l.de);
    return (Number.isFinite(lt.area) ? IDIOMA.t("Lote descrito por medidas: frente, lado direito, fundo e lado esquerdo e a área; os ângulos saem da área.")
      : IDIOMA.t("Lote descrito por medidas: frente, lado direito, fundo e lado esquerdo; os ângulos saem da área.")) + " "
      + (curvas.length ? IDIOMA.t("Em curva: {lista} — escreva o raio (coluna \"Raio\"), se o souber.", { lista: curvas.join(", ") }) + " " : "")
      + IDIOMA.t("Ponha o 1.º vértice (canto esquerdo da frente, de quem olha da rua) e acerte a orientação pelo encaixe.");
  }
  // correção dos rumos magnéticos: declinação (IGRF-14) na data e no 1.º vértice menos a convergência meridiana
  let modeloIgrf = null;
  async function calcularDeclinacao() {
    const ano = window.IGRF?.anoDecimal(est.dataMag);
    if (!Number.isFinite(ano)) { P().aviso(IDIOMA.t("Escreva a data da medição (15/03/1978, 03/1978 ou 1978)."), "erro"); return; }
    const ini = est.inicio.map(M.lerNumero), q0 = res?.ptsFinal && !res.semInicio ? res.ptsFinal[0] : ini;
    if (!q0 || !Number.isFinite(q0[0]) || !Number.isFinite(q0[1])) { P().aviso(IDIOMA.t("Falta a posição do 1.º vértice (escreva-a ou clique no mapa)."), "erro"); return; }
    try {
      if (!modeloIgrf) { const r = await fetch("/app/igrf14coeffs.txt"); if (!r.ok) throw new Error(IDIOMA.t("Não encontrei os coeficientes do IGRF.")); modeloIgrf = window.IGRF.ler(await r.text()); }
      const g = (await P().pedir("/api/sigef/geodesicas", { projeto: PID, pts: [q0, [q0[0], q0[1] + 100]] })).geo;
      const zs = P().todosPontos().map((p) => p.z).filter(Number.isFinite), h = zs.length ? zs.reduce((a, z) => a + z, 0) / zs.length : 0;
      const D = window.IGRF.campo(modeloIgrf, g[0][0], g[0][1], h / 1000, ano).D;
      // convergência: o norte da quadrícula visto do norte geográfico (positivo para leste)
      const conv = Math.atan2((g[1][1] - g[0][1]) * Math.cos(g[0][0] * Math.PI / 180), g[1][0] - g[0][0]) * 180 / Math.PI;
      const c = D - conv;
      est.corr = numCampo(c, 4);
      est.notaMag = (D < 0 ? IDIOMA.t("Declinação {d}° (oeste; IGRF-14, {ano}) − convergência {conv}° = {c}°.", { d: num(D, 4), ano: ano.toFixed(2), conv: num(conv, 4), c: num(c, 4) })
        : IDIOMA.t("Declinação {d}° (leste; IGRF-14, {ano}) − convergência {conv}° = {c}°.", { d: num(D, 4), ano: ano.toFixed(2), conv: num(conv, 4), c: num(c, 4) })) + " "
        + IDIOMA.t("O modelo não tem as anomalias locais (rochas, linhas elétricas): confira o fecho e, se houver, encaixe nos pontos do levantamento.");
      guardar(); montar();
    } catch (e) { P().aviso(e.message || String(e), "erro"); }
  }
  async function lerFicheiro(arq) {
    if (!arq) return;
    if (arq.size > 60 * 1024 * 1024) { P().aviso(IDIOMA.t("O ficheiro passa de 60 MB."), "erro"); return; }
    aLer = true; montar();
    P().aviso(IDIOMA.t("A ler {nome} com o reconhecimento de texto do Windows… (pode levar meio minuto)", { nome: arq.name }));
    try {
      const b64 = await new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = mal; r.readAsDataURL(arq); });
      const r = await P().pedir("/api/sigef/matricula/ocr", { projeto: PID, nome: arq.name, dados: b64 });
      aLer = false;
      aplicarOcr(r);
    } catch (e) { aLer = false; montar(); P().aviso(e.message || String(e), "erro"); }
  }
  function aplicarOcr(r) {
    const pri = M.limparOcr(r.texto), lido = M.lerTexto(pri.texto);
    est.texto = pri.texto;
    figs = r.figuras || [];
    if (!lido.lados.length) {
      const lote = usarLote(pri.texto);
      guardar(); montar();
      if (lote) { P().aviso(IDIOMA.t("OCR de {n} página(s).", { n: r.paginas }) + " " + lote, "ok"); return; }
      P().aviso(IDIOMA.t("Li {n} página(s), mas não encontrei a tabela dos lados nem as medidas do lote: veja o texto lido e complete à mão.", { n: r.paginas }), "erro"); return;
    }
    const leituras = [{ lados: lido.lados, duvidas: pri.duvidas }, ...(r.variantes || []).map((t) => { const c = M.limparOcr(t); return { lados: M.lerTexto(c.texto).lados, duvidas: c.duvidas }; })];
    const v = M.votarOcr(leituras);
    const duv = [...v.duvidas, ...pri.duvidas.filter((d) => !d.alternativas && !v.duvidas.some((x) => x.de === d.de))];
    const res2 = M.resolverDuvidas(v.lados, duv);
    est.lados = res2.lados.map((l) => ({ de: l.de, para: l.para, valor: l.valor || "", dist: l.dist > 0 ? (l.distTxt || String(l.dist).replace(".", ",")) : "", conf: l.conf || "" }));
    est.duvidas = duv.map((d) => ({ ...d, alternativas: d.alternativas?.map(String) || null }));
    est.modo = "azimute"; est.pares = [];
    if (lido.inicio) est.inicio = lido.inicio.map((x) => String(x).replace(".", ","));
    if (lido.area) est.areaReg = numCampo(lido.area) + " m²";
    guardar(); montar();
    const ileg = est.lados.filter((l) => !legivelDir(l.valor) || !(M.lerNumero(l.dist) > 0)).length;
    P().aviso((r.variantes?.length ? IDIOMA.t("OCR: {n} lados de {p} página(s), {l} leituras.", { n: est.lados.length, p: r.paginas, l: r.variantes.length + 1 })
        : IDIOMA.t("OCR: {n} lados de {p} página(s).", { n: est.lados.length, p: r.paginas })) + " "
      + (ileg ? IDIOMA.t("{n} com ângulo ou distância ilegível (a vermelho).", { n: ileg }) + " " : "") + (est.duvidas.length ? IDIOMA.t("{n} com dúvida (a amarelo).", { n: est.duvidas.length }) + " " : "")
      + IDIOMA.t("O OCR troca algarismos: confira cada linha com o original (aparece por cima da tabela ao clicar na linha)."), ileg ? "erro" : "ok");
    ver();
  }

  function resultados() {
    const el = caixa?.querySelector("#mat-res");
    if (!el) return;
    const r = res;
    if (!r) { const e = calcular(); el.innerHTML = `<p class="tenue">${esc(e?.erro || IDIOMA.t("Cole a descrição ou escreva os lados."))}</p>`; listaPares(); return; }
    const reg = areaRegistrada(), f = r.fecho, bom = f.precisao >= 5000;
    const dif = (a) => { const d = a - reg; return `${d >= 0 ? "+" : ""}${num(d)} m² (${num(100 * d / reg, 2)} %)`; };
    const plana = r.areaFinal != null ? r.areaFinal + (r.extraArea || 0) : null;
    el.innerHTML = `<div style="display:grid;grid-template-columns:auto 1fr;gap:2px 10px">
      <span class="tenue">${IDIOMA.t("Lados")}</span><span>${r.pts.length} · ${IDIOMA.t("perímetro {d} m", { d: num(f.perimetro) })}</span>
      ${est.modo === "lados" ? `<span class="tenue">${IDIOMA.t("Ângulos")}</span><span>${r.angulos.map((a) => num(a, 2) + "°").join(" · ")}${r.convexo ? "" : " " + IDIOMA.t("(não convexo)")}
        ${r.solucoes > 1 ? ` <button class="mini" id="mat-outra" title="${IDIOMA.t("Com 4 lados e a área há duas formas possíveis")}">${IDIOMA.t("Outra solução ({i}/{n})", { i: (est.solucao % r.solucoes) + 1, n: r.solucoes })}</button>` : ""}</span>`
        : `<span class="tenue">${IDIOMA.t("Fecho")}</span><span style="color:${bom ? "var(--ok, #81c784)" : "var(--erro, #ff7043)"}">${num(f.erro, 3)} m (ΔE ${num(f.de, 3)}; ΔN ${num(f.dn, 3)}) · ${Number.isFinite(f.precisao) ? "1:" + num(Math.min(f.precisao, 1e7), 0) : IDIOMA.t("exato")}</span>`}
      <span class="tenue">${IDIOMA.t("Área")}</span><span>${r.erroConv ? `<span style="color:var(--erro,#ff7043)">${esc(r.erroConv)}</span>` : plana == null ? IDIOMA.t("a converter o sistema…")
        : `${sgl != null ? IDIOMA.t("{m2} m² ({ha} ha) no SGL", { m2: num(sgl), ha: num(sgl / 10000, 4) }) + " · " : ""}${IDIOMA.t("{m2} m² plana", { m2: num(plana) })}${est.bowditch && f.erro > 0 ? " " + IDIOMA.t("(com o erro distribuído)") : ""}`}</span>
      ${Number.isFinite(reg) && plana != null && est.modo !== "lados" ? `<span class="tenue">${IDIOMA.t("Registrada")}</span><span>${num(reg)} m² (${num(reg / 10000, 4)} ha) · ${sgl != null ? IDIOMA.t("diferença {a} no SGL, {b} na plana", { a: dif(sgl), b: dif(plana) }) : IDIOMA.t("diferença {b} na plana", { b: dif(plana) })}</span>` : ""}
      ${r.T ? `<span class="tenue">${IDIOMA.t("Encaixe")}</span><span>${IDIOMA.t("{n} par(es) · rotação {r}°", { n: est.pares.length, r: num(r.T.rotacao > 180 ? r.T.rotacao - 360 : r.T.rotacao, 4) })}${est.comEscala && est.pares.length >= 2 ? " · " + IDIOMA.t("escala {e} ppm", { e: num((r.T.escala - 1) * 1e6, 0) }) : ""}${est.pares.length >= 2 ? " · " + IDIOMA.t("resíduo médio {d} m", { d: num(r.T.rms, 3) }) : ""}</span>` : ""}
      </div>${r.semInicio ? `<p class="tenue" style="margin:4px 0 0">${IDIOMA.t("Sem a coordenada do 1.º vértice: o desenho fica na origem. Escreva-a, clique no mapa ou encaixe pelos pares.")}</p>` : ""}
      ${r.suspeitos.length ? `<p style="margin:4px 0 0;color:var(--erro,#ff7043)">${IDIOMA.t("Confira a distância do(s) lado(s) {lista}: o erro de fecho é paralelo a ele(s).", { lista: r.suspeitos.map((x) => `${x.i + 1} (${esc(est.lados[x.i].de)}–${esc(est.lados[x.i].para)})`).join(", ") })}</p>` : ""}`;
    const o = el.querySelector("#mat-outra"); if (o) o.onclick = () => { est.solucao = (est.solucao + 1) % r.solucoes; guardar(); calcular(); resultados(); P().desenhar(); };
    listaPares();
  }
  function listaPares() {
    const el = caixa?.querySelector("#mat-pares-lista"); if (!el) return;
    el.innerHTML = est.pares.length ? `<table class="vert" style="width:100%;margin-top:4px">${est.pares.map((p, k) => `<tr><td>${esc(est.lados[p.i]?.de || IDIOMA.t("vértice {n}", { n: p.i + 1 }))}</td><td>→ ${esc(p.nome)}</td>
      <td style="text-align:right">${res?.T && est.pares.length >= 2 ? num(res.T.residuos[k], 3) + " m" : ""}</td><td><button class="mini fantasma" data-tirar-par="${k}">✕</button></td></tr>`).join("")}</table>`
      : `<p class="tenue" style="margin:2px 0">${IDIOMA.t("Sem pares: a matrícula fica onde as coordenadas a põem. Com 1 par só desloca; com 2 ou mais também roda (e, se quiser, escala).")}</p>`;
    el.querySelectorAll("[data-tirar-par]").forEach((b) => b.onclick = () => { est.pares.splice(+b.dataset.tirarPar, 1); guardar(); calcular(); resultados(); P().desenhar(); });
  }

  function ligar() {
    const q = (sl) => caixa.querySelector(sl);
    const muda = () => { guardar(); calcular(); resultados(); P().desenhar(); };
    q("#mat-fechar").onclick = fechar;
    q("#mat-limpar").onclick = () => { if (est.lados.length && !confirm(IDIOMA.t("Começar outra matrícula? A tabela atual sai."))) return; est = novo(); figs = []; guardar(); montar(); };
    q("#mat-num").oninput = (e) => { est.numero = e.target.value.trim(); guardar(); };
    q("#mat-area").oninput = (e) => { est.areaReg = e.target.value; est.modo === "lados" ? muda() : (guardar(), resultados()); };
    q("#mat-texto").oninput = (e) => { est.texto = e.target.value; guardar(); };
    q("#mat-pdf").onclick = () => q("#mat-arq").click();
    q("#mat-arq").onchange = (e) => lerFicheiro(e.target.files[0]);
    const rs = q("#mat-resolver"); if (rs) rs.onclick = () => {
      const ls = est.lados.map((l) => ({ ...l, dist: M.lerNumero(l.dist) }));
      const ds = est.duvidas.map((d) => ({ ...d, alternativas: d.alternativas?.map((a) => (d.campo === "dist" ? M.lerNumero(a) : a)) || null }));
      const r = M.resolverDuvidas(ls, ds);
      if (!Number.isFinite(r.erro)) { P().aviso(IDIOMA.t("Para escolher pelo fecho, todos os lados têm de ter ângulo e distância legíveis."), "erro"); return; }
      est.lados = est.lados.map((l, i) => ({ ...l, valor: r.lados[i].valor, dist: String(r.lados[i].dist).replace(".", ",") }));
      guardar(); montar(); P().aviso(IDIOMA.t("Escolhidas as leituras com o menor erro de fecho ({d} m); {n} lado(s) mudaram.", { d: num(r.erro, 3), n: r.mudados.length }), "ok");
    };
    q("#mat-tab").addEventListener("focusin", (e) => { const tr = e.target.closest("tr[data-i]"); if (tr) mostrarOriginal(est.lados[+tr.dataset.i]?.de); });
    q("#mat-ler").onclick = () => {
      const r = M.lerTexto(q("#mat-texto").value);
      if (!r.lados.length) {
        const lote = usarLote(q("#mat-texto").value);
        if (lote) { figs = []; guardar(); montar(); P().aviso(lote, "ok"); return; }
        P().aviso(IDIOMA.t("Não encontrei lados (ângulo ou rumo e distância) nem as medidas de um lote neste texto."), "erro"); return;
      }
      const rumos = r.lados.filter((l) => l.tipo === "rumo").length;
      est.lados = r.lados.map((l) => ({ de: l.de, para: l.para, valor: l.valor, dist: l.distTxt || String(l.dist).replace(".", ","), conf: l.conf || "" }));
      est.modo = rumos > r.lados.length / 2 ? "rumo" : "azimute";
      est.pares = []; est.duvidas = []; figs = [];
      if (r.inicio) est.inicio = r.inicio.map((v) => String(v).replace(".", ","));
      if (r.area) est.areaReg = numCampo(r.area) + " m²";
      guardar(); montar();
      const lidos = r.inicio && r.area ? IDIOMA.t("{n} lado(s) lidos, com a coordenada do 1.º vértice e a área registrada.", { n: r.lados.length })
        : r.inicio ? IDIOMA.t("{n} lado(s) lidos, com a coordenada do 1.º vértice.", { n: r.lados.length })
        : r.area ? IDIOMA.t("{n} lado(s) lidos e a área registrada.", { n: r.lados.length }) : IDIOMA.t("{n} lado(s) lidos.", { n: r.lados.length });
      P().aviso(`${lidos} ${IDIOMA.t("Confira a tabela.")}${r.avisos.length ? " " + r.avisos.join(" ") : ""}`, "ok");
      ver();
    };
    q("#mat-modo").onchange = (e) => {
      est.modo = e.target.value;
      if (est.modo === "lados" && !est.lados.length) est.lados = ["Frente", "Lado direito", "Fundo", "Lado esquerdo"].map((c, i) => ({ de: "V" + (i + 1), para: "V" + ((i + 1) % 4 + 1), valor: "", dist: "", conf: c }));
      guardar(); montar();
    };
    q("#mat-un").onchange = (e) => { est.unidade = e.target.value; muda(); };
    const az = q("#mat-azini"); if (az) az.oninput = (e) => { est.azIni = e.target.value; muda(); };
    q("#mat-e").oninput = (e) => { est.inicio[0] = e.target.value; muda(); };
    q("#mat-n").oninput = (e) => { est.inicio[1] = e.target.value; muda(); };
    q("#mat-epsg").onchange = (e) => { est.epsg = e.target.value; muda(); };
    q("#mat-corr").oninput = (e) => { est.corr = e.target.value; est.notaMag = ""; muda(); };
    q("#mat-data").oninput = (e) => { est.dataMag = e.target.value; guardar(); };
    q("#mat-decl").onclick = calcularDeclinacao;
    q("#mat-clicar").onclick = () => { aClicar = !aClicar; encaixar = null; q("#mat-clicar").classList.toggle("ativo", aClicar); if (aClicar) P().aviso(IDIOMA.t("Clique no ponto ou vértice onde fica o 1.º vértice da matrícula.")); };
    const bw = q("#mat-bow"); if (bw) bw.onchange = (e) => { est.bowditch = e.target.checked; muda(); };
    q("#mat-escala").onchange = (e) => { est.comEscala = e.target.checked; muda(); };
    q("#mat-pares").onclick = () => {
      encaixar = encaixar ? null : { i: null }; aClicar = false; montar();
      if (encaixar) P().aviso(IDIOMA.t("Clique num vértice da matrícula (tracejado) e depois no ponto ou vértice do levantamento que lhe corresponde. Esc termina."));
    };
    const sp = q("#mat-sem-pares"); if (sp) sp.onclick = () => { est.pares = []; guardar(); montar(); };
    q("#mat-tab").addEventListener("input", (e) => {
      const tr = e.target.closest("tr[data-i]"); if (!tr || !e.target.dataset.k) return;
      const l = est.lados[+tr.dataset.i], k = e.target.dataset.k;
      l[k] = e.target.value;
      if ((k === "valor" || k === "dist" || k === "raio") && est.duvidas?.length) {      // corrigido à mão: sai a dúvida desse campo
        est.duvidas = est.duvidas.filter((d) => !(d.de.toUpperCase() === String(l.de).toUpperCase() && (d.campo || "valor") === k));
        if (!est.duvidas.some((d) => d.de.toUpperCase() === String(l.de).toUpperCase())) { tr.removeAttribute("style"); tr.removeAttribute("title"); }
      }
      e.target.style.outline = (k === "valor" ? legivelDir(e.target.value) : k === "dist" ? M.lerNumero(e.target.value) > 0 : true) ? "" : "1px solid var(--erro,#ff7043)";
      muda();
    });
    caixa.querySelectorAll("[data-tirar]").forEach((b) => b.onclick = () => { est.lados.splice(+b.dataset.tirar, 1); est.pares = []; guardar(); montar(); });
    q("#mat-mais").onclick = () => {
      const u = est.lados[est.lados.length - 1], prox = (id) => String(id || "").replace(/(\d+)(?!.*\d)/, (d) => String(+d + 1).padStart(d.length, "0"));
      est.lados.push({ de: u?.para || "P01", para: u ? prox(u.para) : "P02", valor: "", dist: "", conf: u?.conf || "" }); guardar(); montar();
    };
    q("#mat-ver").onclick = ver;
    q("#mat-csv").onclick = csv;
    q("#mat-dxf").onclick = dxf;
    q("#mat-criar").onclick = criarParcela;
  }

  function ver() {
    if (!res?.ptsFinal) return;
    if (!res.semInicio) P().origem(res.ptsFinal[0][0], res.ptsFinal[0][1]);
    P().enquadrar(res.ptsFinal);
  }

  // o que está debaixo do rato: vértice do imóvel ou ponto do levantamento (até 12 px), senão o sítio clicado
  function alvoEm(sx, sy) {
    const pr = P();
    let alvo = { xy: pr.terreno(sx, sy), nome: IDIOMA.t("sítio clicado") }, dm = 12;
    for (const v of Object.values(pr.estado().vertices)) { const [a, c] = pr.ecra(v.e, v.n), d = Math.hypot(a - sx, c - sy); if (d < dm) { dm = d; alvo = { xy: [v.e, v.n], nome: v.codigo || (v.ponto != null ? IDIOMA.t("ponto {n}", { n: v.ponto }) : IDIOMA.t("vértice")) }; } }
    for (const o of pr.pontos()) { const [a, c] = pr.ecra(o.x, o.y), d = Math.hypot(a - sx, c - sy); if (d < dm) { dm = d; alvo = { xy: [o.x, o.y], nome: IDIOMA.t("ponto {n}", { n: o.num }) }; } }
    return alvo;
  }
  function cliqueMapa(sx, sy) {
    const pr = P();
    if (aClicar) {
      est.inicio = alvoEm(sx, sy).xy.map((v) => v.toFixed(3).replace(".", ","));
      aClicar = false; guardar(); montar(); return;
    }
    if (!encaixar || !res?.ptsFinal) return;
    if (encaixar.i == null) {
      let m = -1, dm = 14;
      res.ptsFinal.forEach((q, i) => { const [a, c] = pr.ecra(q[0], q[1]), d = Math.hypot(a - sx, c - sy); if (d < dm) { dm = d; m = i; } });
      if (m < 0) { pr.aviso(IDIOMA.t("Clique num vértice do desenho tracejado da matrícula.")); return; }
      encaixar.i = m; pr.aviso(IDIOMA.t("{v}: agora clique no ponto ou vértice do levantamento que lhe corresponde.", { v: est.lados[m]?.de || IDIOMA.t("Vértice") })); pr.desenhar(); return;
    }
    const a = alvoEm(sx, sy);
    est.pares = est.pares.filter((p) => p.i !== encaixar.i);
    est.pares.push({ i: encaixar.i, alvo: a.xy, nome: a.nome });
    encaixar = { i: null }; guardar(); calcular(); resultados(); pr.desenhar();
    pr.aviso(IDIOMA.t("Par {n} escolhido. Clique noutro vértice da matrícula, ou Esc para terminar.", { n: est.pares.length }));
  }

  /* ---------------------------------------------------------------- saídas */
  const nomeArq = () => `matricula_${(est.numero || "sem_numero").replace(/[^\w]+/g, "_")}`;
  function baixar(texto, nome, tipo) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([texto], { type: tipo })); a.download = nome; a.click(); URL.revokeObjectURL(a.href);
  }
  function csv() {
    if (!res?.ptsFinal) return;
    const n = (v) => v.toFixed(3).replace(".", ",");
    baixar("﻿vertice;E;N;confrontante\r\n" + res.ptsFinal.map((q, i) => [est.lados[i].de, n(q[0]), n(q[1]), (est.lados[i].conf || "").replace(/;/g, ",")].join(";")).join("\r\n") + "\r\n",
      nomeArq() + ".csv", "text/csv");
  }
  function contorno() {          // com os arcos (modo lote) para o desenho e o DXF
    const pts = res.ptsFinal, out = [];
    pts.forEach((q, i) => { out.push(q); if (res.raios?.[i]) out.push(...M.arco(q, pts[(i + 1) % pts.length], res.raios[i] * (res.T?.escala || 1) * (M.areaAssinada(pts) > 0 ? 1 : -1))); });
    return out;
  }
  function dxf() {
    if (!res?.ptsFinal) return;
    const L = [], p = (...x) => L.push(...x.map(String));
    p(0, "SECTION", 2, "ENTITIES");
    p(0, "POLYLINE", 8, "MATRICULA", 66, 1, 70, 1);
    for (const q of contorno()) p(0, "VERTEX", 8, "MATRICULA", 10, q[0].toFixed(4), 20, q[1].toFixed(4), 30, 0);
    p(0, "SEQEND", 8, "MATRICULA");
    res.ptsFinal.forEach((q, i) => p(0, "TEXT", 8, "MATRICULA_VERTICES", 10, (q[0] + 0.5).toFixed(3), 20, (q[1] + 0.5).toFixed(3), 30, 0, 40, 1.5, 1, est.lados[i].de));
    p(0, "ENDSEC", 0, "EOF");
    baixar(L.join("\r\n") + "\r\n", nomeArq() + ".dxf", "application/dxf");
  }

  function criarParcela() {
    if (!res?.ptsFinal) return;
    if (res.semInicio) { P().aviso(IDIOMA.t("Falta a coordenada do 1.º vértice (escreva-a, clique no mapa ou encaixe pelos pares)."), "erro"); return; }
    if (res.fecho.precisao < 1000 && !est.bowditch && !confirm(IDIOMA.t("O fecho é {d} m (1:{p}). O último lado não chega ao 1.º vértice: a parcela fecha à força. Criar mesmo assim?", { d: num(res.fecho.erro, 3), p: num(res.fecho.precisao, 0) }))) return;
    const pr = P(), nome = est.numero ? IDIOMA.t("Matrícula {n}", { n: est.numero }) : IDIOMA.t("Matrícula");
    const r = pr.receberParcelas([{ nome, pts: res.ptsFinal }]);
    if (!r.n) { pr.aviso(IDIOMA.t("A parcela não ficou criada (são precisos 3 vértices diferentes)."), "erro"); return; }
    const sig = pr.estado(), p = sig.parcelas[sig.parcelas.length - 1];
    p.matricula = est.numero || "";
    // confrontantes: o lado i vai do vértice perto de pts[i] ao de pts[i+1]; na parcela, a chave é o vértice de partida
    const perto = (q) => p.vertices.find((id) => Math.hypot(sig.vertices[id].e - q[0], sig.vertices[id].n - q[1]) <= 0.02);
    sig.confrontantes = sig.confrontantes || [];
    p.lados = { ...(p.lados || {}) };
    const n = res.ptsFinal.length;
    let postos = 0;
    est.lados.forEach((l, i) => {
      const desc = String(l.conf || "").trim(); if (!desc || (est.modo === "lados" && /^(frente|fundo|lado (direito|esquerdo))$/i.test(desc))) return;
      const a = perto(res.ptsFinal[i]), b = perto(res.ptsFinal[(i + 1) % n]); if (!a || !b) return;
      const ka = p.vertices.indexOf(a), kb = p.vertices.indexOf(b), m = p.vertices.length;
      const chave = (ka + 1) % m === kb ? a : (kb + 1) % m === ka ? b : null; if (!chave) return;
      let c = sig.confrontantes.find((x) => x.descritivo === desc);
      if (!c) { c = { id: pr.novoId("c"), descritivo: desc, cns: "", matricula: (desc.match(/mat(?:r[íi]cula|\.)\s*(?:n[º°o.]*\s*)?([\d.]+)/i) || [])[1] || "", cpf: "" }; sig.confrontantes.push(c); }
      p.lados[chave] = { ...(p.lados[chave] || {}), conf: c.id }; postos++;
    });
    pr.mudou();
    pr.aviso((r.virtuais ? IDIOMA.t("{nome} criada: {n} vértices ({l} já existentes, {v} virtuais), {c} lado(s) com confrontante.", { nome, n: p.vertices.length, l: r.ligados, v: r.virtuais, c: postos })
        : IDIOMA.t("{nome} criada: {n} vértices ({l} já existentes), {c} lado(s) com confrontante.", { nome, n: p.vertices.length, l: r.ligados, c: postos })) + " "
      + (res.raios?.some(Boolean) ? IDIOMA.t("Os lados em curva ficaram como retas (corda): acrescente vértices no arco se precisar.") + " " : "")
      + IDIOMA.t("Confira os tipos de limite e os métodos, e salve. Ctrl+Z desfaz."), "ok");
    fechar();
  }

  /* ---------------------------------------------------------------- desenho por cima do mapa */
  function desenhar(ctx) {
    if (!aberta || !res?.ptsFinal) return;
    const pr = P(), pts = res.ptsFinal, e = (q) => pr.ecra(q[0], q[1]);
    ctx.save();
    const anel = contorno();
    ctx.beginPath(); anel.forEach((q, i) => { const [x, y] = e(q); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    const aberto = est.modo !== "lados" && !est.bowditch && res.fecho.erro > 0.001;
    if (aberto) { const [x, y] = e(res.fimFinal); ctx.lineTo(x, y); } else ctx.closePath();
    ctx.setLineDash([8, 5]); ctx.lineWidth = 2.2; ctx.strokeStyle = "#e040fb"; ctx.stroke(); ctx.setLineDash([]);
    ctx.globalAlpha = 0.08; ctx.fillStyle = "#e040fb"; ctx.fill(); ctx.globalAlpha = 1;
    if (aberto) {           // o erro de fecho, a vermelho
      const [x1, y1] = e(res.fimFinal), [x0, y0] = e(pts[0]);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x0, y0); ctx.lineWidth = 3; ctx.strokeStyle = "#ff1744"; ctx.stroke();
    }
    const mostrarNomes = pr.escala() * 8 > 1 || pts.length < 40;
    ctx.font = "11px Segoe UI, Arial"; ctx.textBaseline = "bottom";
    pts.forEach((q, i) => {
      const [x, y] = e(q), sel = encaixar?.i === i;
      ctx.beginPath(); ctx.arc(x, y, sel ? 8 : i ? 3 : 6, 0, 2 * Math.PI); ctx.fillStyle = sel ? "#4fc3f7" : i ? "#e040fb" : "#ffd54f"; ctx.fill();
      if (mostrarNomes) { ctx.fillStyle = "#f3c5ff"; ctx.fillText(est.lados[i]?.de || "", x + 5, y - 3); }
    });
    for (const p of est.pares) {             // os pares do encaixe: do vértice da matrícula ao alvo
      if (!pts[p.i]) continue;
      const [x0, y0] = e(pts[p.i]), [x1, y1] = e(p.alvo);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineWidth = 2; ctx.strokeStyle = "#4fc3f7"; ctx.stroke();
      ctx.beginPath(); ctx.arc(x1, y1, 6, 0, 2 * Math.PI); ctx.lineWidth = 2; ctx.stroke();
    }
    for (const x of res.suspeitos) {                          // os lados suspeitos, mais grossos
      const [x0, y0] = e(pts[x.i]), [x1, y1] = e(pts[(x.i + 1) % pts.length]);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineWidth = 5; ctx.strokeStyle = "rgba(255,112,67,.8)"; ctx.stroke();
    }
    ctx.restore();
  }

  /* ---------------------------------------------------------------- ligar à página */
  function iniciar(t = 0) {
    const pr = P(), cv = document.getElementById("mapa"), ref = document.getElementById("f-unir") || document.getElementById("f-conf");
    if (!pr || !cv || !ref) { if (t < 50) setTimeout(() => iniciar(t + 1), 100); return; }
    if (document.getElementById("f-matricula")) return;
    const b = document.createElement("button");
    b.id = "f-matricula"; b.textContent = IDIOMA.t("Matrícula");
    b.title = IDIOMA.t("Restituir matrícula: colar a descrição (azimutes ou rumos e distâncias, ou o memorial), ver o fecho e a área e passar a parcela");
    b.onclick = abrir;
    ref.after(b);
    cv.addEventListener("mousedown", (e) => {
      if (!aberta || !(aClicar || encaixar) || e.button !== 0) return;
      e.stopImmediatePropagation(); e.preventDefault();
      const r = cv.getBoundingClientRect();
      cliqueMapa(e.clientX - r.left, e.clientY - r.top);
    }, true);
    window.addEventListener("keydown", (e) => {
      if (!aberta || e.key !== "Escape" || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (encaixar || aClicar) { encaixar = null; aClicar = false; montar(); } else fechar();
    }, true);
    window.SIGEF_MATRICULA = { desenhar, abrir, fechar, estado: () => est, resultado: () => res, areaSgl: () => sgl, cliqueMapa, aplicarOcr, figuras: () => figs };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => iniciar()); else iniciar();
})();
