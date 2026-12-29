// topo_analise.js — Volumes entre superfícies e perfis (separador Superfície)
// Usa o estado do topo.html (S, paraEcra, desenhar, mensagem...). Coordenadas internas são
// locais (subtraída a origem S.ox, S.oy), como no resto do editor.

(function () {
  "use strict";

  const A = {
    ref: null,          // { tipo: "plano", z } | { tipo: "tin", nome, ix, arestas }
    ixAtual: null,      // índice espacial da superfície atual (refeito depois de cada edição)
    arestasAtual: null,
    poligono: null,     // [[x, y], ...] limite dos volumes
    desenho: null,      // { tipo: "poligono" | "perfil", pts: [[x, y]] } em construção
    cursor: null,
    vol: null,          // resultado dos volumes + mapa
    perfil: null,       // { id, nome, linha, serieAtual, serieRef, comprimento, esp, esq, dir, ligar, transv, vista }
    perfis: [],         // perfis da obra: { id, nome, tipo ("linha"|"alinhamento"), linha, pis, pk0, esp, esq, dir, ligar,
                        //                    visivel, cor, mostrarTransv } (ver topo_perfis.js)
    exAuto: 10,         // último exagero automático do longitudinal (para o DXF)
    marcador: null,     // posição no mapa do cursor no gráfico do perfil
  };
  const fmt = (v, c = 2) => v.toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });

  /* ================================================================ índice espacial de um TIN */
  function criarIndice(X, Y, Z, tri) {
    if (!tri.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const t of tri) for (const v of t) {
      if (X[v] < x0) x0 = X[v]; if (X[v] > x1) x1 = X[v]; if (Y[v] < y0) y0 = Y[v]; if (Y[v] > y1) y1 = Y[v];
    }
    const cel = Math.max(Math.sqrt(((x1 - x0) * (y1 - y0) || 1) / tri.length) * 1.5, 1e-3);
    const nx = Math.ceil((x1 - x0) / cel) + 1, ny = Math.ceil((y1 - y0) / cel) + 1;
    const conta = new Int32Array(nx * ny + 1);
    const caixa = t => {
      const a = t[0], b = t[1], c = t[2];
      return [Math.floor((Math.min(X[a], X[b], X[c]) - x0) / cel), Math.floor((Math.max(X[a], X[b], X[c]) - x0) / cel),
              Math.floor((Math.min(Y[a], Y[b], Y[c]) - y0) / cel), Math.floor((Math.max(Y[a], Y[b], Y[c]) - y0) / cel)];
    };
    for (const t of tri) { const [i0, i1, j0, j1] = caixa(t); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) conta[j * nx + i + 1]++; }
    for (let k = 1; k < conta.length; k++) conta[k] += conta[k - 1];
    const lista = new Int32Array(conta[conta.length - 1]), pos = conta.slice(0, -1);
    tri.forEach((t, n) => { const [i0, i1, j0, j1] = caixa(t); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) lista[pos[j * nx + i]++] = n; });
    return { X, Y, Z, tri, x0, y0, x1, y1, cel, nx, ny, ini: conta, lista, ultimo: -1 };
  }

  function dentroTri(ix, n, x, y) {
    const [a, b, c] = ix.tri[n], X = ix.X, Y = ix.Y;
    const d = (Y[b] - Y[c]) * (X[a] - X[c]) + (X[c] - X[b]) * (Y[a] - Y[c]);
    if (d === 0) return null;
    const l1 = ((Y[b] - Y[c]) * (x - X[c]) + (X[c] - X[b]) * (y - Y[c])) / d;
    const l2 = ((Y[c] - Y[a]) * (x - X[c]) + (X[a] - X[c]) * (y - Y[c])) / d;
    const l3 = 1 - l1 - l2, e = -1e-9;
    if (l1 < e || l2 < e || l3 < e) return null;
    return l1 * ix.Z[a] + l2 * ix.Z[b] + l3 * ix.Z[c];
  }

  function avaliar(ix, x, y) {
    if (!ix || x < ix.x0 || x > ix.x1 || y < ix.y0 || y > ix.y1) return NaN;
    if (ix.ultimo >= 0) { const z = dentroTri(ix, ix.ultimo, x, y); if (z !== null) return z; }
    const k = Math.floor((y - ix.y0) / ix.cel) * ix.nx + Math.floor((x - ix.x0) / ix.cel);
    for (let p = ix.ini[k]; p < ix.ini[k + 1]; p++) {
      const z = dentroTri(ix, ix.lista[p], x, y);
      if (z !== null) { ix.ultimo = ix.lista[p]; return z; }
    }
    return NaN;
  }

  function arestasDe(tri) {
    const vistas = new Set(), out = [];
    for (const t of tri) for (let k = 0; k < 3; k++) {
      const u = t[k], v = t[(k + 1) % 3], c = u < v ? u * 4294967296 + v : v * 4294967296 + u;
      if (!vistas.has(c)) { vistas.add(c); out.push(u, v); }
    }
    return Int32Array.from(out);
  }

  function indiceAtual() {
    if (!A.ixAtual && S.tri.length) {
      A.ixAtual = criarIndice(S.X, S.Y, S.Z, S.tri);
      A.arestasAtual = arestasDe(S.tri);
    }
    return A.ixAtual;
  }

  // Superfície "base" dos cálculos (a de cima nos volumes, a linha amarela nos perfis): a que está em edição,
  // ou outra do projeto escolhida na Análise (A.base = { id, nome, ix, arestas }).
  // sentido dos volumes: normal = superfície − comparação; invertido = comparação − superfície
  // (ex.: superfície = terreno natural, comparar com = levantamento posterior: o que subiu é aterro)
  const CHAVE_SENTIDO = "vol_inverter_" + (new URLSearchParams(location.search).get("projeto") || new URLSearchParams(location.search).get("nuvem") || "");
  A.inverter = localStorage.getItem(CHAVE_SENTIDO) === "1";
  // pontas dos volumes pelas transversais: como o Civil 3D (guardado por projeto, como o sentido)
  const CHAVE_PONTAS = CHAVE_SENTIDO.replace("vol_inverter_", "vol_pontas_civil_");
  A.pontasCivil = localStorage.getItem(CHAVE_PONTAS) === "1";
  // contra um projeto (estrada, rotunda, obra) o sentido é sempre projeto − terreno: onde o terreno está acima é corte
  // (escavação), onde está abaixo é aterro. O "Inverter o sentido" só vale entre superfícies.
  const sinal = () => (A.ref?.projeto || A.inverter ? -1 : 1);
  const textoSentido = () => sinal() < 0 ? IDIOMA.t("volumes = comparação − superfície (aterro onde a comparação está acima)") : IDIOMA.t("volumes = superfície − comparação (aterro onde a superfície está acima)");
  function baseTin() {
    if (A.base) return { ix: A.base.ix, arestas: A.base.arestas, nome: A.base.nome };
    return { ix: indiceAtual(), arestas: A.arestasAtual, nome: IDIOMA.t("superfície em edição") };
  }
  // Terreno das estradas (taludes, transversais, implantação): a superfície marcada como terreno no gestor
  function terrenoTin() {
    const t = window.SUPS?.terrenoTin?.();
    return t || { ix: indiceAtual(), arestas: A.arestasAtual };
  }

  window.aoMudarSuperficie = () => {
    A.ixAtual = null; A.arestasAtual = null;
    if (A.vol && !A.vol.desatualizado) { A.vol.desatualizado = true; mostrarVolumes(); }
    if (A.perfil) { clearTimeout(A.tPerfil); A.tPerfil = setTimeout(calcularPerfil, 250); }
  };

  /* ================================================================ superfície de referência */
  async function preencherReferencias() {
    const sel = $("#ref-sel");
    if (!sel || typeof CTX === "undefined" || !CTX) return;
    const atual = CTX.projeto ? "projeto:" + CTX.projeto : "nuvem:" + CTX.nuvem;
    let sups = [], kps = [];
    try { sups = await pedir("/api/topo/superficies"); } catch (e) {}
    try { kps = await pedir("/api/topo/keypoints" + QS); } catch (e) {}
    const grupo = (rotulo, itens) => itens.length ? `<optgroup label="${rotulo}">${itens.join("")}</optgroup>` : "";
    sel.innerHTML = `<option value="">${IDIOMA.t("Nenhuma")}</option><option value="plano">${IDIOMA.t("Plano horizontal (cota fixa)")}</option>` +
      grupo(IDIOMA.t("Superfícies de projeto (estradas com secção tipo e rotundas)"), [
        ...(window.LIGACOES?.opcaoObra() || []).map(o => `<option value="obra">${escapar(o.nome)}</option>`),
        ...(window.SECCAO?.opcoesReferencia() || []).map(o => `<option value="estrada:${escapar(o.id)}">${escapar(o.nome)}</option>`),
        ...(window.ROTUNDAS?.opcoesReferencia() || []).map(o => `<option value="rotunda:${escapar(o.id)}">${escapar(o.nome)}</option>`)]) +
      grupo(IDIOMA.t("Superfícies deste projeto"), (window.SUPS?.opcoes?.() || []).map(o => `<option value="psup:${escapar(o.id)}">${escapar(o.nome)}</option>`)) +
      grupo(IDIOMA.t("Keypoints deste trabalho"), kps.map(k => `<option value="kp:${escapar(k.arquivo)}">${escapar(k.nome.replace(/^.*_keypoints_/, !k.zona ? IDIOMA.t("Keypoints tolerância ") : k.classes === "todos" ? IDIOMA.t("Keypoints da zona “{zona}” (todos os pontos), tolerância ", { zona: k.zona.replace(/_/g, " ") }) : IDIOMA.t("Keypoints da zona “{zona}”, tolerância ", { zona: k.zona.replace(/_/g, " ") })))} (${escapar(k.origem)})</option>`)) +
      grupo(IDIOMA.t("Superfícies de outros trabalhos"), sups.filter(s => `${s.tipo}:${s.id}` !== atual)
        .map(s => `<option value="sup:${s.tipo}:${escapar(s.id)}">${s.tipo === "projeto" ? IDIOMA.t("Projeto") : IDIOMA.t("Nuvem")} ${escapar(s.nome)}</option>`));
  }

  async function escolherReferencia() {
    const v = $("#ref-sel").value;
    A.vol = null; mostrarVolumes();
    $("#ref-plano").hidden = v !== "plano";
    if (!v) { A.ref = null; $("#ref-info").textContent = IDIOMA.t("Sem referência."); aposReferencia(); return; }
    if (v === "plano") {
      if (!$("#ref-cota").value && S.Z.length) {
        let s = 0; for (const i of S.usados) s += S.Z[i];
        $("#ref-cota").value = (s / Math.max(S.usados.size, 1)).toFixed(2);
      }
      A.ref = { tipo: "plano", z: parseFloat($("#ref-cota").value) };
      $("#ref-info").textContent = IDIOMA.t("Plano horizontal à cota indicada (para pilhas, escavações ou plataformas).");
      aposReferencia(); return;
    }
    $("#ref-info").textContent = IDIOMA.t("A carregar a superfície de referência…");
    try {
      let pontos, tri, nome = $("#ref-sel").selectedOptions[0].textContent;
      if (v.startsWith("psup:")) {
        const d = await window.SUPS.dados(v.slice(5));
        if (!d?.triangulos?.length) throw new Error(IDIOMA.t("essa superfície ainda não tem triângulos"));
        pontos = d.pontos; tri = d.triangulos;
      } else if (v === "obra") {
        const d = window.LIGACOES.superficieObra();
        if (!d) throw new Error(IDIOMA.t("ainda não há estradas com secção tipo nem rotundas"));
        pontos = d.pontos; tri = d.triangulos;
      } else if (v.startsWith("rotunda:")) {
        const d = window.ROTUNDAS.superficie(v.slice(8));
        if (!d) throw new Error(IDIOMA.t("rotunda sem geometria válida"));
        pontos = d.pontos; tri = d.triangulos;
      } else if (v.startsWith("estrada:")) {
        const d = window.SECCAO.superficieProjeto(v.slice(8));
        if (!d) throw new Error(IDIOMA.t("abra a estrada e defina a secção tipo primeiro"));
        pontos = d.pontos; tri = d.triangulos;
      } else if (v.startsWith("kp:")) {
        const d = await pedir("/api/topo/tin?arquivo=" + encodeURIComponent(v.slice(3)));
        pontos = d.pontos; tri = d.triangulos;
      } else {
        const [, tipo, ...id] = v.split(":");
        const d = await pedir("/api/topo/superficie?" + new URLSearchParams({ [tipo]: id.join(":") }));
        if (!d.pontos || !d.triangulos?.length) throw new Error(IDIOMA.t("essa superfície ainda não tem triângulos"));
        pontos = d.pontos; tri = d.triangulos;
      }
      const X = pontos.map(p => p[1] - S.ox), Y = pontos.map(p => p[2] - S.oy), Z = pontos.map(p => p[3]);
      const ix = criarIndice(X, Y, Z, tri);
      const projeto = v === "obra" || v.startsWith("estrada:") || v.startsWith("rotunda:");
      A.ref = { tipo: "tin", nome, ix, arestas: arestasDe(tri), projeto };
      $("#ref-info").textContent = projeto
        ? IDIOMA.t("{nome}: superfície de projeto ({tri} triângulos). Os volumes dão a escavação e o aterro do terreno atual até ao projeto.", { nome, tri: milhar(tri.length) })
        : IDIOMA.t("{nome}: {p} pontos, {t} triângulos.", { nome, p: milhar(pontos.length), t: milhar(tri.length) }) + " " + (A.inverter ? IDIOMA.t("Volumes = esta menos a superfície.") : IDIOMA.t("Volumes = superfície atual menos esta."));
    } catch (e) {
      A.ref = null; $("#ref-sel").value = "";
      $("#ref-info").textContent = IDIOMA.t("Não foi possível carregar: ") + e.message;
    }
    aposReferencia();
  }
  function aposReferencia() { if (A.perfil) calcularPerfil(); desenhar(); }

  /* ================================================================ volumes */
  function intervalosLinha(poli, y) {
    const xs = [];
    for (let i = 0, n = poli.length; i < n; i++) {
      const [xa, ya] = poli[i], [xb, yb] = poli[(i + 1) % n];
      if ((ya <= y && yb > y) || (yb <= y && ya > y)) xs.push(xa + (y - ya) / (yb - ya) * (xb - xa));
    }
    return xs.sort((a, b) => a - b);
  }
  function areaPoligono(p) { let s = 0; for (let i = 0; i < p.length; i++) { const [a, b] = p[i], [c, d] = p[(i + 1) % p.length]; s += a * d - c * b; } return Math.abs(s) / 2; }

  async function calcularVolumes() {
    if (!A.ref) { mensagem(IDIOMA.t("Escolha primeiro a superfície de referência (ou um plano)."), true); return; }
    if (A.ref.tipo === "plano") { A.ref.z = parseFloat($("#ref-cota").value); if (!isFinite(A.ref.z)) { mensagem(IDIOMA.t("Indique a cota do plano."), true); return; } }
    const ia = baseTin().ix; if (!ia) { mensagem(IDIOMA.t("A superfície ainda não tem triângulos."), true); return; }
    let x0 = ia.x0, y0 = ia.y0, x1 = ia.x1, y1 = ia.y1;
    if (A.ref.tipo === "tin") { x0 = Math.max(x0, A.ref.ix.x0); y0 = Math.max(y0, A.ref.ix.y0); x1 = Math.min(x1, A.ref.ix.x1); y1 = Math.min(y1, A.ref.ix.y1); }
    if (A.poligono) {
      const xs = A.poligono.map(p => p[0]), ys = A.poligono.map(p => p[1]);
      x0 = Math.max(x0, minimo(xs)); x1 = Math.min(x1, maximo(xs)); y0 = Math.max(y0, minimo(ys)); y1 = Math.min(y1, maximo(ys));
    }
    if (!(x1 > x0 && y1 > y0)) { mensagem(IDIOMA.t("As duas superfícies (e o polígono) não se sobrepõem."), true); return; }
    let d = parseFloat($("#vol-malha").value);
    const auto = !(d > 0);
    if (auto) { d = Math.sqrt((x1 - x0) * (y1 - y0) / 1.5e6); d = Math.max(0.05, Math.ceil(d * 20) / 20); }
    while (((x1 - x0) / d) * ((y1 - y0) / d) > 4e6) d *= 1.25;
    const nx = Math.max(1, Math.ceil((x1 - x0) / d)), ny = Math.max(1, Math.ceil((y1 - y0) / d));
    // as células ajustam-se à área: um número certo delas em cada direção, sem contar de mais nem de menos nas bordas
    const dx = (x1 - x0) / nx, dy = (y1 - y0) / ny;
    const mapa = new Float32Array(nx * ny).fill(NaN);
    let corteV = 0, aterroV = 0, corteN = 0, aterroN = 0, n = 0, maxCorte = 0, maxAterro = 0;
    const ir = A.ref.tipo === "tin" ? A.ref.ix : null, zPlano = A.ref.z;
    $("#btn-volumes").disabled = true;
    mensagem(IDIOMA.t("A calcular os volumes…"));
    for (let j = 0; j < ny; j++) {
      if (j % 150 === 0) await new Promise(r => setTimeout(r, 0));
      const y = y0 + (j + 0.5) * dy;
      const xs = A.poligono ? intervalosLinha(A.poligono, y) : null;
      let k = 0;
      for (let i = 0; i < nx; i++) {
        const x = x0 + (i + 0.5) * dx;
        if (xs) { while (k < xs.length && xs[k] < x) k++; if (k % 2 === 0) continue; }
        const z1 = avaliar(ia, x, y); if (!(z1 === z1)) continue;
        const z2 = ir ? avaliar(ir, x, y) : zPlano; if (!(z2 === z2)) continue;
        const dz = (z1 - z2) * sinal(); mapa[j * nx + i] = dz; n++;
        if (dz < 0) { corteV -= dz; corteN++; if (-dz > maxCorte) maxCorte = -dz; }
        else if (dz > 0) { aterroV += dz; aterroN++; if (dz > maxAterro) maxAterro = dz; }
      }
    }
    $("#btn-volumes").disabled = false;
    const a = dx * dy;
    A.vol = { x0, y0, d, dx, dy, nx, ny, mapa, area: n * a, corte: corteV * a, aterro: aterroV * a, areaCorte: corteN * a, areaAterro: aterroN * a,
              maxCorte, maxAterro, auto, refNome: A.ref.tipo === "plano" ? IDIOMA.t("plano à cota {zPlano}", { zPlano: fmt(zPlano, 2) }) : A.ref.nome, img: null };
    if (!n) { A.vol = null; mostrarVolumes(); mensagem(IDIOMA.t("Não há área em comum entre as superfícies dentro do limite."), true); return; }
    criarImagemMapa(); mostrarVolumes(); desenhar();
    mensagem(IDIOMA.t("Volumes calculados numa malha de {d} m. Corte {corte} m³, aterro {aterro} m³.", { d: fmt(d, 2), corte: fmt(A.vol.corte), aterro: fmt(A.vol.aterro) }));
  }

  function criarImagemMapa() {
    const v = A.vol, c = document.createElement("canvas"); c.width = v.nx; c.height = v.ny;
    const g = c.getContext("2d"), img = g.createImageData(v.nx, v.ny);
    const esc = Math.max(v.maxCorte, v.maxAterro, 0.01);
    for (let j = 0; j < v.ny; j++) for (let i = 0; i < v.nx; i++) {
      const dz = v.mapa[j * v.nx + i]; if (!(dz === dz)) continue;
      const o = ((v.ny - 1 - j) * v.nx + i) * 4, t = Math.min(1, Math.abs(dz) / esc) ** 0.6;
      if (Math.abs(dz) < 0.005) { img.data[o] = img.data[o + 1] = img.data[o + 2] = 200; img.data[o + 3] = 40; continue; }
      if (dz < 0) { img.data[o] = 255; img.data[o + 1] = img.data[o + 2] = Math.round(200 * (1 - t)); }
      else { img.data[o] = img.data[o + 1] = Math.round(200 * (1 - t)); img.data[o + 2] = 255; }
      img.data[o + 3] = 150;
    }
    g.putImageData(img, 0, 0); v.img = c;
  }

  function mostrarVolumes() {
    const dl = $("#vol-res"); if (!dl) return;
    $("#mapa-opcao").hidden = !A.vol;
    if (!A.vol) { dl.innerHTML = ""; return; }
    const v = A.vol;
    if (A.ref?.projeto) {   // contra um projeto: o terreno acima do projeto é a escavar, abaixo é a aterrar
      dl.innerHTML = `
      <dt>${IDIOMA.t("Projeto")}</dt><dd>${escapar(v.refNome)}</dd>
      <dt>${IDIOMA.t("Área analisada")}</dt><dd>${fmt(v.area)} m²</dd>
      <dt style="color:#ff8a8a">${IDIOMA.t("Escavação")}</dt><dd style="color:#ff8a8a">${fmt(v.corte)} m³</dd>
      <dt>${IDIOMA.t("· área de escavação")}</dt><dd>${fmt(v.areaCorte)} m²</dd>
      <dt style="color:#7FB8FF">${IDIOMA.t("Aterro")}</dt><dd style="color:#7FB8FF">${fmt(v.aterro)} m³</dd>
      <dt>${IDIOMA.t("· área de aterro")}</dt><dd>${fmt(v.areaAterro)} m²</dd>
      <dt>${IDIOMA.t("Saldo (escavação − aterro)")}</dt><dd>${fmt(v.corte - v.aterro)} m³</dd>
      <dt>${IDIOMA.t("Diferença máxima")}</dt><dd>${IDIOMA.t("terreno {maxAterro} m acima · {maxCorte} m abaixo", { maxAterro: fmt(v.maxCorte), maxCorte: fmt(v.maxAterro) })}</dd>`;
      return;
    }
    dl.innerHTML = `
      <dt>${IDIOMA.t("Referência")}</dt><dd>${escapar(v.refNome)}</dd>
      <dt>${IDIOMA.t("Área analisada")}</dt><dd>${fmt(v.area)} m²</dd>
      <dt style="color:#ff8a8a">${IDIOMA.t("Corte")}</dt><dd style="color:#ff8a8a">${fmt(v.corte)} m³</dd>
      <dt>${IDIOMA.t("· área de corte")}</dt><dd>${fmt(v.areaCorte)} m²</dd>
      <dt style="color:#7FB8FF">${IDIOMA.t("Aterro")}</dt><dd style="color:#7FB8FF">${fmt(v.aterro)} m³</dd>
      <dt>${IDIOMA.t("· área de aterro")}</dt><dd>${fmt(v.areaAterro)} m²</dd>
      <dt>${IDIOMA.t("Saldo (aterro − corte)")}</dt><dd>${fmt(v.aterro - v.corte)} m³</dd>
      <dt>${IDIOMA.t("Diferença máxima")}</dt><dd>−${fmt(v.maxCorte)} / +${fmt(v.maxAterro)} m</dd>
      <dt>${IDIOMA.t("Malha")}</dt><dd>${fmt(v.d, 2)} m${v.auto ? IDIOMA.t(" (auto)") : ""}</dd>
      ${v.desatualizado ? `<dt style="grid-column:1/-1;color:#f2c200">${IDIOMA.t("A superfície mudou: calcule de novo.")}</dt>` : ""}`;
  }

  /* ================================================================ perfil */
  function perfilTin(ix, arestas, linha) {
    const out = [];
    let base = 0;
    for (let s = 0; s + 1 < linha.length; s++) {
      const [px, py] = linha[s], [qx, qy] = linha[s + 1], dx = qx - px, dy = qy - py, L = Math.hypot(dx, dy);
      if (L === 0) continue;
      const ts = [[0, avaliar(ix, px, py)], [1, avaliar(ix, qx, qy)]];
      const bx0 = Math.min(px, qx), bx1 = Math.max(px, qx), by0 = Math.min(py, qy), by1 = Math.max(py, qy);
      const X = ix.X, Y = ix.Y, Z = ix.Z;
      for (let k = 0; k < arestas.length; k += 2) {
        const u = arestas[k], v = arestas[k + 1];
        if (Math.max(X[u], X[v]) < bx0 || Math.min(X[u], X[v]) > bx1 || Math.max(Y[u], Y[v]) < by0 || Math.min(Y[u], Y[v]) > by1) continue;
        const ex = X[v] - X[u], ey = Y[v] - Y[u], den = dx * ey - dy * ex;
        if (den === 0) continue;
        const wx = X[u] - px, wy = Y[u] - py;
        const t = (wx * ey - wy * ex) / den, sa = (wx * dy - wy * dx) / den;
        if (t >= 0 && t <= 1 && sa >= 0 && sa <= 1) ts.push([t, Z[u] + sa * (Z[v] - Z[u])]);
      }
      ts.sort((a, b) => a[0] - b[0]);
      let anterior = null;
      for (const [t, z] of ts) {
        if (anterior !== null) {   // falha da superfície entre dois pontos: corta a linha
          const tm = (anterior + t) / 2;
          if (t - anterior > 1e-9 && !(avaliar(ix, px + dx * tm, py + dy * tm) === avaliar(ix, px + dx * tm, py + dy * tm))) out.push(null);
        }
        if (z === z) out.push([base + t * L, z]); else out.push(null);
        anterior = t;
      }
      base += L;
    }
    return out;
  }
  function comprimento(linha) { let s = 0; for (let i = 1; i < linha.length; i++) s += Math.hypot(linha[i][0] - linha[i - 1][0], linha[i][1] - linha[i - 1][1]); return s; }
  function pontoNaLinha(linha, dist) {
    let s = 0;
    for (let i = 1; i < linha.length; i++) {
      const L = Math.hypot(linha[i][0] - linha[i - 1][0], linha[i][1] - linha[i - 1][1]);
      if (s + L >= dist || i === linha.length - 1) {
        const f = L ? Math.min(1, Math.max(0, (dist - s) / L)) : 0;
        return [linha[i - 1][0] + f * (linha[i][0] - linha[i - 1][0]), linha[i - 1][1] + f * (linha[i][1] - linha[i - 1][1])];
      }
      s += L;
    }
    return linha[0];
  }

  /* -- transversais: perpendiculares ao eixo, de esp em esp (e no fim) */
  const pk = d => { const km = Math.floor(d / 1000); return `${km}+${(d - km * 1000).toFixed(2).padStart(6, "0")}`; };
  function direcaoEm(linha, dist) {
    let s = 0;
    for (let i = 1; i < linha.length; i++) {
      const dx = linha[i][0] - linha[i - 1][0], dy = linha[i][1] - linha[i - 1][1], L = Math.hypot(dx, dy);
      if (!L) continue;
      if (Math.abs(s + L - dist) < 1e-6 && i < linha.length - 1) {   // num vértice: bissetriz dos dois troços
        const ex = linha[i + 1][0] - linha[i][0], ey = linha[i + 1][1] - linha[i][1], E = Math.hypot(ex, ey) || 1;
        const bx = dx / L + ex / E, by = dy / L + ey / E, B = Math.hypot(bx, by);
        return B > 1e-9 ? [bx / B, by / B] : [dx / L, dy / L];
      }
      if (s + L >= dist - 1e-9 || i === linha.length - 1) return [dx / L, dy / L];
      s += L;
    }
    return [1, 0];
  }
  // opc.pk0: as transversais caem nos PK redondos; opc.pos(d) -> {xy, az}: posição exata (eixo de estrada)
  function geometriaTransversais(linha, esp, esq, dir, opc = {}) {
    const L = opc.comprimento ?? comprimento(linha), out = [], pk0 = opc.pk0 || 0;
    if (!(esp > 0) || !(esq + dir > 0) || L <= 0) return out;
    const ds = [0];
    for (let k = Math.ceil(pk0 / esp - 1e-9); k * esp - pk0 < L - 1e-6; k++) if (k * esp - pk0 > 1e-6) ds.push(k * esp - pk0);
    ds.push(L);
    if (ds.length > 1000) return null;   // demasiadas
    for (const d of ds) out.push(transversalEm(linha, d, esq, dir, opc));
    return out;
  }
  function transversalEm(linha, d, esq, dir, opc = {}) {
    let x, y, ux, uy;
    if (opc.pos) { const r = opc.pos(d); [x, y] = r.xy; ux = Math.cos(r.az); uy = Math.sin(r.az); }
    else { [x, y] = pontoNaLinha(linha, d); [ux, uy] = direcaoEm(linha, d); }
    const nx = -uy, ny = ux;   // normal à esquerda
    return { pk: d, esq, dir, linha: [[x + nx * esq, y + ny * esq], [x - nx * dir, y - ny * dir]] };
  }
  function serieReferencia(linha, L) {
    if (!A.ref) return null;
    if (A.ref.tipo === "plano") { const z = parseFloat($("#ref-cota").value); return [[0, z], [L, z]]; }
    return perfilTin(A.ref.ix, A.ref.arestas, linha);
  }
  function lerOpcoesTransversais(P) {
    P.ligar = $("#tr-ligar").checked;
    P.esp = Math.max(1, parseFloat($("#tr-esp").value) || 20);
    P.esq = Math.max(0, parseFloat($("#tr-esq").value) || 0);
    P.dir = Math.max(0, parseFloat($("#tr-dir").value) || 0);
  }
  function mostrarOpcoesTransversais(P) {
    $("#tr-ligar").checked = !!P.ligar; $("#tr-esp").value = P.esp ?? 20; $("#tr-esq").value = P.esq ?? 15; $("#tr-dir").value = P.dir ?? 15;
    $("#perfil-nome").value = P.nome || "";
  }
  // num perfil por alinhamento a linha é densa: as marcas são os pontos notáveis (início e fim de curvas e clotoides)
  function notaveisAlinhamento(P) {
    const g = P.pis?.length >= 2 ? window.ESTRADA_GEO.diretriz(P.pis, P.pk0 || 0) : null;
    return g && !g.erro ? g.notaveis.map(n => n.d).filter(d => d > 0 && d < (P.comprimento || g.comprimento)) : [];
  }
  function verticesDe(linha) { const out = []; let acc = 0; for (let i = 1; i < linha.length - 1; i++) { acc += Math.hypot(linha[i][0] - linha[i - 1][0], linha[i][1] - linha[i - 1][1]); out.push(acc); } return out; }

  // Áreas entre a superfície (base) e a referência numa transversal, exatas: as duas séries são linhas quebradas, por isso
  // soma-se troço a troço (e parte-se onde se cruzam). Aterro onde a superfície está acima da referência, corte onde
  // está abaixo (como nos volumes pela malha). Só contam os troços onde existem as duas.
  function areasTransversal(t) {
    if (!t.serieRef || !t.serieAtual?.length) return null;
    const trocos = (s) => { const o = []; for (let k = 1; k < s.length; k++) if (s[k - 1] && s[k] && s[k][0] > s[k - 1][0]) o.push([s[k - 1], s[k]]); return o; };
    const em = ([p, q], d) => p[1] + (q[1] - p[1]) * (d - p[0]) / (q[0] - p[0]);
    const a = trocos(t.serieAtual), r = trocos(t.serieRef), sg = sinal();
    let corte = 0, aterro = 0, util = 0;
    const soma = (v0, v1, h) => { const m = (v0 + v1) / 2 * h; if (m > 0) aterro += m; else corte -= m; };
    for (let i = 0, j = 0; i < a.length && j < r.length;) {
      const d0 = Math.max(a[i][0][0], r[j][0][0]), d1 = Math.min(a[i][1][0], r[j][1][0]), h = d1 - d0;
      if (h > 0) {
        const v0 = (em(a[i], d0) - em(r[j], d0)) * sg, v1 = (em(a[i], d1) - em(r[j], d1)) * sg;
        if (v0 * v1 < 0) { const f = v0 / (v0 - v1); soma(v0, 0, f * h); soma(0, v1, (1 - f) * h); } else soma(v0, v1, h);
        util += h;
      }
      if (a[i][1][0] <= r[j][1][0]) i++; else j++;
    }
    return util > 0 ? { corte, aterro } : null;
  }
  // há as duas superfícies nalgum ponto desta transversal? (por amostragem, rápido)
  function haSobreposicao(ia, l) {
    const [p, q] = l, n = 200;
    for (let k = 0; k <= n; k++) {
      const x = p[0] + (q[0] - p[0]) * k / n, y = p[1] + (q[1] - p[1]) * k / n, za = avaliar(ia, x, y);
      if (za === za && (A.ref.tipo === "plano" || !Number.isNaN(avaliar(A.ref.ix, x, y)))) return true;
    }
    return false;
  }
  // volumes entre superfícies pelas transversais (método das áreas médias, como numa estrada). Onde uma superfície acaba
  // entre duas transversais, procura-se o sítio (ao mm) e entra aí mais uma secção: o volume fecha na ponta da superfície.
  // Com A.pontasCivil (opção "Fechar as pontas como o Civil 3D"), as transversais sem superfície contam com área zero e
  // soma-se o meio intervalo até elas.
  // nova(d): a transversal na distância d do eixo, com as séries das duas superfícies só quando "completa"
  function volumesTransversais(P, ia, nova) {
    const T = P.transv || [], todas = [];
    T.forEach((t, k) => {
      const ant = T[k - 1];
      if (!A.pontasCivil && ant && !ant.areasRef !== !t.areasRef) {
        let com = t.areasRef ? t.pk : ant.pk, sem = t.areasRef ? ant.pk : t.pk;
        while (Math.abs(com - sem) > 0.0005) { const m = (com + sem) / 2; if (haSobreposicao(ia, nova(m).linha)) com = m; else sem = m; }
        const areas = Math.abs(com - (t.areasRef ? t.pk : ant.pk)) > 0.001 ? areasTransversal(nova(com, true)) || { corte: 0, aterro: 0 } : null;   // em bico: área zero
        if (areas) todas.push({ pk: com, a: areas });
      }
      // como o Civil 3D: a transversal sem superfície entra a zeros, se estiver ao lado de uma com áreas
      todas.push({ pk: t.pk, a: t.areasRef || (A.pontasCivil && (ant?.areasRef || T[k + 1]?.areasRef) ? { corte: 0, aterro: 0 } : null) });
    });
    const linhas = []; let vc = 0, va = 0, ant = null;
    for (const s of todas) {
      if (s.a) {
        if (ant?.a) { const L = s.pk - ant.pk; vc += (ant.a.corte + s.a.corte) / 2 * L; va += (ant.a.aterro + s.a.aterro) / 2 * L; }
        linhas.push({ pk: s.pk, corte: s.a.corte, aterro: s.a.aterro, vol_corte: vc, vol_aterro: va });
      }
      ant = s;
    }
    return linhas.length > 1 && linhas.some((l) => l.corte || l.aterro) ? linhas : null;
  }

  function calcularPerfil() {
    if (!A.perfil) return;
    const bt = A.perfil.estrada ? terrenoTin() : baseTin(), ia = bt.ix;
    const linha = A.perfil.linha, L = comprimento(linha);
    A.perfil.comprimento = L;
    A.perfil.serieAtual = ia ? perfilTin(ia, bt.arestas, linha) : [];
    // outras superfícies do projeto marcadas para os perfis (cada uma com a sua cor)
    const extras = window.SUPS?.paraPerfil?.(ia) || [];
    A.perfil.extras = extras.map(e => ({ nome: e.nome, cor: e.cor, serie: perfilTin(e.ix, e.arestas, linha) }));
    A.perfil.serieRef = serieReferencia(linha, L);
    // transversais
    const P = A.perfil;
    const E = P.estrada;
    P.serieRasante = E && !E.ras.erro ? window.ESTRADA_GEO.serieRasante(E.ras, L, 1) : null;
    const al = !E && P.tipo === "alinhamento" && P.pis?.length >= 2 ? window.ESTRADA_GEO.diretriz(P.pis, P.pk0 || 0) : null;
    let geo = P.ligar ? geometriaTransversais(linha, P.esp, P.esq, P.dir, E ? { pk0: E.pk0, comprimento: E.geo.comprimento,
      pos: d => window.ESTRADA_GEO.avaliarDiretriz(E.geo.els, d) }
      : al && !al.erro ? { pk0: P.pk0 || 0, comprimento: al.comprimento, pos: d => window.ESTRADA_GEO.avaliarDiretriz(al.els, d) }
      : { pk0: P.pk0 || 0 }) : [];
    if (geo === null) { mensagem(IDIOMA.t("Transversais demais (mais de 1000): aumente o espaçamento."), true); geo = []; }
    P.transv = geo.map(t => ({ ...t, serieAtual: ia ? perfilTin(ia, bt.arestas, t.linha) : [], serieRef: serieReferencia(t.linha, t.esq + t.dir),
      extras: extras.map(e => ({ nome: e.nome, cor: e.cor, serie: perfilTin(e.ix, e.arestas, t.linha) })) }));
    if (E && window.SECCAO) window.SECCAO.aplicar(P);   // secção tipo: projeto, áreas e volumes em cada transversal
    else if (A.ref) { for (const t of P.transv) t.areasRef = areasTransversal(t); P.volTransv = volumesTransversais(P, ia, (d, completa) => {
      const t = transversalEm(linha, d, P.esq, P.dir, al && !al.erro ? { pos: q => window.ESTRADA_GEO.avaliarDiretriz(al.els, q) } : {});
      return completa ? { ...t, serieAtual: perfilTin(ia, bt.arestas, t.linha), serieRef: serieReferencia(t.linha, t.esq + t.dir) } : t; }); }
    else P.volTransv = null;
    if (!(P.vista < P.transv.length)) P.vista = -1;
    $("#perfil-vista").innerHTML = `<option value="-1">${IDIOMA.t("Longitudinal")}</option>` +
      P.transv.map((t, i) => `<option value="${i}" ${i === P.vista ? "selected" : ""}>${IDIOMA.t("Transversal PK {n}", { n: pk(t.pk + pk0De(P)) })}</option>`).join("");
    $("#perfil-vista").value = String(P.vista);
    $("#painel-perfil").hidden = false;
    const zs = A.perfil.serieAtual.filter(Boolean).map(p => p[1]);
    $("#perfil-info").textContent = IDIOMA.t("Comprimento {L} m", { L: fmt(L) }) + (zs.length ? IDIOMA.t(" · cotas {zs} a {zs2}", { zs: fmt(minimo(zs), 3), zs2: fmt(maximo(zs), 3) }) : IDIOMA.t(" · fora da superfície")) +
      (P.transv.length ? IDIOMA.t(" · {n} transversais", { n: P.transv.length }) : "") +
      (A.ref ? IDIOMA.t(" · referência: {n}", { n: nomeReferencia() }) : "") +
      (P.volTransv ? IDIOMA.t(" · pelas transversais: corte {vol_corte} m³, aterro {vol_aterro} m³", { vol_corte: fmt(P.volTransv.at(-1).vol_corte), vol_aterro: fmt(P.volTransv.at(-1).vol_aterro) }) + (A.pontasCivil ? IDIOMA.t(" · pontas como no Civil 3D") : "") : "");
    desenharPerfil(); desenhar();
    autoguardarPerfil();
  }
  // os perfis ficam todos "vivos" na obra: cada alteração do que está aberto guarda-se sozinha
  const CAMPOS_PERFIL = ["id", "nome", "tipo", "linha", "pis", "pk0", "esp", "esq", "dir", "ligar", "visivel", "cor", "mostrarTransv", "mostrarPK", "mostrarPontos"];
  function autoguardarPerfil() {
    const P = A.perfil; if (!P || P.estrada || P._semGravar) return;
    if (!P.id) { P.id = "p" + Date.now().toString(36); P.nome = P.nome || IDIOMA.t("Perfil {n}", { n: A.perfis.length + 1 }); $("#perfil-nome").value = P.nome; }
    const dados = {}; for (const k of CAMPOS_PERFIL) if (P[k] !== undefined) dados[k] = structuredClone(P[k]);
    const i = A.perfis.findIndex(q => q.id === P.id);
    if (i >= 0) A.perfis[i] = { ...A.perfis[i], ...dados }; else A.perfis.push({ visivel: true, mostrarTransv: true, ...dados });
    agendarGravacao(); mostrarPerfisGuardados(); window.PERFIS?.atualizar();
  }

  const pk0De = P => P?.estrada?.pk0 || P?.pk0 || 0;
  const nomeReferencia = () => !A.ref ? "" : A.ref.tipo === "plano" ? IDIOMA.t("plano ") + fmt(parseFloat($("#ref-cota").value), 2) : A.ref.nome;
  // o que o gráfico mostra: o longitudinal ou uma transversal
  function vistaAtual() {
    const P = A.perfil; if (!P) return null;
    const t = P.vista >= 0 ? P.transv?.[P.vista] : null;
    if (t) return { serieAtual: t.serieAtual, serieRef: t.serieRef, comprimento: t.esq + t.dir, linha: t.linha, d0: -t.esq,
                    marcas: [t.esq], transversal: true, projeto: t.projeto || null, extras: t.extras || [] };
    return { serieAtual: P.serieAtual, serieRef: P.serieRef, serieRasante: P.serieRasante, comprimento: P.comprimento, linha: P.linha, extras: P.extras || [],
             d0: pk0De(P), transversal: false,
             // numa estrada, as marcas são os pontos notáveis (a linha é densa); num perfil, os vértices
             marcas: P.estrada ? P.estrada.geo.notaveis.map(n => n.d).filter(d => d > 0 && d < P.comprimento)
                   : P.tipo === "alinhamento" ? notaveisAlinhamento(P) : verticesDe(P.linha) };
  }
  function passoBonito(alvo) { const p = 10 ** Math.floor(Math.log10(alvo)), m = alvo / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; }
  // o maior exagero "redondo" que ainda deixa caber as cotas todas
  function exageroBonito(x) { const op = [1, 2, 5, 10, 20, 50, 100]; return op.filter(v => v <= x).pop() || 1; }

  let vistaPerfil = null;
  // zoom e deslocamento do gráfico, por vista (o longitudinal e cada transversal têm o seu)
  const chaveZoom = () => String(A.perfil?.vista ?? -1);
  const zoomAtual = () => (A.perfil?.zoom || {})[chaveZoom()] || null;
  function desenharPerfil(hover) {
    const g0 = $("#cv-perfil").getContext("2d");
    g0.save(); try { desenharPerfil0(hover); } finally { g0.restore(); }   // o recorte da área do gráfico não fica para a vez seguinte
  }
  function desenharPerfil0(hover) {
    const cvp = $("#cv-perfil"), P = vistaAtual(); if (!P || $("#painel-perfil").hidden) return;
    const r = cvp.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    if (cvp.width !== Math.round(r.width * dpr) || cvp.height !== Math.round(r.height * dpr)) { cvp.width = Math.round(r.width * dpr); cvp.height = Math.round(r.height * dpr); }
    const g = cvp.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const Wp = r.width, Hp = r.height, m = { e: 64, d: 16, t: 12, b: 30 };
    g.fillStyle = "#12161a"; g.fillRect(0, 0, Wp, Hp);
    const todos = [...P.serieAtual, ...(P.serieRef || []), ...(P.serieRasante || []), ...(P.extras || []).flatMap(e => e.serie)].filter(Boolean);
    if (!todos.length) { g.fillStyle = "#9aa3ab"; g.font = "13px Segoe UI, Arial"; g.fillText(IDIOMA.t("A linha não passa pela superfície."), m.e, Hp / 2); return; }
    let z0 = minimo(todos.map(p => p[1])), z1 = maximo(todos.map(p => p[1]));
    if (z1 - z0 < 0.5) { const c = (z0 + z1) / 2; z0 = c - 0.25; z1 = c + 0.25; }
    const pad = (z1 - z0) * 0.08; z0 -= pad; z1 += pad;
    const L = P.comprimento || 1, larg = Wp - m.e - m.d, alt = Hp - m.t - m.b;
    let ex = (alt / (z1 - z0)) / (larg / L);
    const escolha = $("#perfil-exag").value;
    ex = escolha === "auto" ? exageroBonito(ex) : parseFloat(escolha);
    if (!P.transversal && escolha === "auto") A.exAuto = ex;
    const sx0 = larg / L, sz0 = sx0 * ex;
    // centrar verticalmente a gama de cotas
    const zc = (z0 + z1) / 2, zTopo0 = zc + alt / sz0 / 2;
    // zoom (roda) e deslocamento (arrastar): ox = distância na margem esquerda, kx e kz = fatores
    const zv = zoomAtual() || { ox: 0, kx: 1, kz: 1, zt: zTopo0 };
    const sx = sx0 * zv.kx, sz = sz0 * zv.kz, zTopo = zv.zt, ox = zv.ox;
    const X = d => m.e + (d - ox) * sx, Yz = z => m.t + (zTopo - z) * sz;
    vistaPerfil = { X, Yz, sx, sz, m, larg, alt, L, zTopo, ex, ox, sx0, sz0, zTopo0 };
    // grelha
    g.strokeStyle = "rgba(255,255,255,.07)"; g.fillStyle = "#9aa3ab"; g.font = "11px Segoe UI, Arial"; g.lineWidth = 1;
    const dFim = ox + larg / sx, pd = passoBonito((dFim - ox) / 8), zMin = zTopo - alt / sz, pz = passoBonito((zTopo - zMin) / 5);
    g.textAlign = "center"; g.textBaseline = "top";
    for (let d = Math.ceil((P.d0 + ox) / pd - 1e-9) * pd - P.d0; d <= dFim + 1e-9; d += pd) { g.beginPath(); g.moveTo(X(d), m.t); g.lineTo(X(d), Hp - m.b); g.stroke(); g.fillText(fmt(d + P.d0 + 0, pd < 1 ? 1 : 0), X(d), Hp - m.b + 6); }
    g.textAlign = "right"; g.textBaseline = "middle";
    for (let z = Math.ceil(zMin / pz) * pz; z <= zTopo; z += pz) { g.beginPath(); g.moveTo(m.e, Yz(z)); g.lineTo(Wp - m.d, Yz(z)); g.stroke(); g.fillText(fmt(z, pz < 1 ? 2 : 1), m.e - 6, Yz(z)); }
    // daqui para baixo, só dentro da área do gráfico (com zoom, as linhas não invadem as margens)
    g.beginPath(); g.rect(m.e, m.t, larg, alt); g.clip();
    if (zoomAtual()) { g.fillStyle = "#f2c200"; g.font = "11px Segoe UI, Arial"; g.textAlign = "right"; g.textBaseline = "top";
      g.fillText(IDIOMA.t("zoom · ⟲ ou Home repõe"), Wp - m.d - 4, m.t + 4); }
    // vértices do eixo (longitudinal) ou o eixo (transversal)
    g.strokeStyle = P.transversal ? "rgba(255,107,107,.7)" : "rgba(127,184,255,.35)"; g.setLineDash(P.transversal ? [] : [3, 4]);
    for (const d of P.marcas) { g.beginPath(); g.moveTo(X(d), m.t); g.lineTo(X(d), Hp - m.b); g.stroke(); }
    g.setLineDash([]);
    const serie = (pts, cor, larg2, tracejado) => {
      g.strokeStyle = cor; g.lineWidth = larg2; g.setLineDash(tracejado ? [8, 5] : []); g.beginPath(); let novo = true;
      for (const p of pts) { if (!p) { novo = true; continue; } novo ? g.moveTo(X(p[0]), Yz(p[1])) : g.lineTo(X(p[0]), Yz(p[1])); novo = false; }
      g.stroke(); g.setLineDash([]);
    };
    if (P.serieRef) serie(P.serieRef, P.projeto ? "#FF6B6B" : "#7FB8FF", P.projeto ? 2.2 : 1.6, !P.projeto && A.ref?.tipo === "plano");
    if (P.projeto?.areas?.camadas?.length) {   // camadas do pavimento e leito (a tracejado)
      const cor = window.SECCAO_COR_MATERIAL || (() => "#8a6d3b");
      for (const c of P.projeto.areas.camadas) {
        g.fillStyle = cor(c.material); g.globalAlpha = 0.8; g.beginPath();
        c.pts.forEach(([o, z], i) => i ? g.lineTo(X(o - P.d0), Yz(z)) : g.moveTo(X(o - P.d0), Yz(z))); g.fill(); g.globalAlpha = 1;
      }
      g.strokeStyle = "rgba(230,232,234,.85)"; g.lineWidth = 1; g.setLineDash([5, 4]); g.beginPath();
      P.projeto.areas.leito.forEach(([o, z], i) => i ? g.lineTo(X(o - P.d0), Yz(z)) : g.moveTo(X(o - P.d0), Yz(z))); g.stroke(); g.setLineDash([]);
    }
    if (P.projeto) {   // estruturas da secção (muros, revestimentos, lancis) e os pontos com código
      g.strokeStyle = "rgba(230,232,234,.8)"; g.lineWidth = 1;
      for (const c of P.projeto.contornos) { g.beginPath(); c.pts.forEach(([o, z], i) => i ? g.lineTo(X(o - P.d0), Yz(z)) : g.moveTo(X(o - P.d0), Yz(z))); g.stroke(); }
      g.fillStyle = "#FF6B6B";
      for (const q of P.projeto.cadeia) { g.beginPath(); g.arc(X(q.o - P.d0), Yz(q.z), 2.5, 0, Math.PI * 2); g.fill(); }
    }
    for (const e of P.extras || []) serie(e.serie, e.cor, 1.6, false);
    serie(P.serieAtual, "#f2c200", 2, false);
    if (P.serieRasante) {
      serie(P.serieRasante, "#FF6B6B", 2.2, false);
      for (const v of A.perfil.estrada.ras.V || []) {   // PIV
        g.fillStyle = "#FF6B6B"; g.beginPath(); g.arc(X(v.d), Yz(v.z), 4, 0, Math.PI * 2); g.fill();
      }
    }
    g.fillStyle = "#9aa3ab"; g.textAlign = "left"; g.textBaseline = "top";
    const tit = P.transversal ? IDIOMA.t("Transversal PK {n} (distâncias ao eixo, negativas à esquerda) · ", { n: pk(A.perfil.transv[A.perfil.vista].pk + pk0De(A.perfil)) })
      : A.perfil.estrada ? IDIOMA.t("Distâncias em PK · duplo clique acrescenta um PIV · ") : "";
    const exReal = +(ex * zv.kz / zv.kx).toFixed(2);   // com zoom só numa direção, o exagero muda
    g.fillText(tit + (Math.abs(exReal - 1) > 1e-6 ? IDIOMA.t("Exagero vertical ×{locale}", { locale: exReal.toLocaleString(IDIOMA.locale) }) : IDIOMA.t("Escala real (sem exagero)")), m.e + 6, m.t + 4);
    if (hover != null) {
      const d = Math.max(0, Math.min(L, hover));
      g.strokeStyle = "#e6e8ea"; g.lineWidth = 1; g.beginPath(); g.moveTo(X(d), m.t); g.lineTo(X(d), Hp - m.b); g.stroke();
      const za = cotaEm(P.serieAtual, d), zr = P.serieRef ? cotaEm(P.serieRef, d) : NaN;
      const zR = P.serieRasante ? cotaEm(P.serieRasante, d) : NaN;
      const rotRef = P.projeto ? IDIOMA.t("projeto") : IDIOMA.t("referência");
      const txt = `${P.serieRasante ? IDIOMA.t("PK {pk}", { pk: pk(d + P.d0) }) : fmt(d + P.d0) + " m"} · ${IDIOMA.t("terreno {z}", { z: za === za ? fmt(za, 3) : "—" })}`
        + (zR === zR ? " · " + IDIOMA.t("rasante {zR}", { zR: fmt(zR, 3) }) + (za === za ? " · " + IDIOMA.t("cota vermelha {v}", { v: (zR - za >= 0 ? "+" : "") + fmt(zR - za, 3) }) : "") : "") + (P.serieRef ? ` · ${rotRef} ${zr === zr ? fmt(zr, 3) : "—"}` + (za === za && zr === zr ? ` · Δ ${za - zr >= 0 ? "+" : ""}${fmt(za - zr, 3)}` : "") : "")
        + (P.extras || []).map(e => { const z = cotaEm(e.serie, d); return z === z ? ` · ${e.nome} ${fmt(z, 3)}` : ""; }).join("");
      g.font = "12px Segoe UI, Arial"; const w = g.measureText(txt).width;
      const tx = Math.min(X(d) + 8, Wp - w - 14);
      g.fillStyle = "rgba(28,33,38,.95)"; g.fillRect(tx - 4, m.t + 20, w + 10, 20); g.fillStyle = "#e6e8ea"; g.fillText(txt, tx + 1, m.t + 24);
      if (za === za) { g.fillStyle = "#f2c200"; g.beginPath(); g.arc(X(d), Yz(za), 4, 0, Math.PI * 2); g.fill(); }
    }
  }
  function cotaEm(serie, d) {
    for (let i = 1; i < serie.length; i++) {
      const a = serie[i - 1], b = serie[i]; if (!a || !b) continue;
      if (d >= a[0] && d <= b[0]) return b[0] === a[0] ? a[1] : a[1] + (d - a[0]) / (b[0] - a[0]) * (b[1] - a[1]);
    }
    return NaN;
  }

  function exportarPerfilCSV() {
    const P = A.perfil; if (!P) return;
    const n = (v, c) => v === v ? v.toFixed(c).replace(".", ",") : "";
    const linhas = ["distancia;este;norte;cota" + (P.serieRef ? ";cota_referencia;diferenca" : "")];
    for (const p of P.serieAtual) {
      if (!p) continue;
      const [x, y] = pontoNaLinha(P.linha, p[0]), zr = P.serieRef ? cotaEm(P.serieRef, p[0]) : NaN;
      linhas.push([n(p[0], 3), n(x + S.ox, 3), n(y + S.oy, 3), n(p[1], 3)].concat(P.serieRef ? [n(zr, 3), n(p[1] - zr, 3)] : []).join(";"));
    }
    const base = (S.nome || "superficie") + "_" + nomeFicheiro(P.nome || "perfil");
    descarregar(linhas.join("\r\n") + "\r\n", "text/csv", base + ".csv");
    if (P.transv?.length) {
      const lt = ["pk;distancia_ao_eixo;este;norte;cota" + (P.transv[0].serieRef ? ";cota_referencia;diferenca" : "")];
      for (const t of P.transv) for (const q of t.serieAtual) {
        if (!q) continue;
        const [x, y] = pontoNaLinha(t.linha, q[0]), zr = t.serieRef ? cotaEm(t.serieRef, q[0]) : NaN;
        lt.push([pk(t.pk), n(q[0] - t.esq, 3), n(x + S.ox, 3), n(y + S.oy, 3), n(q[1], 3)].concat(t.serieRef ? [n(zr, 3), n(q[1] - zr, 3)] : []).join(";"));
      }
      setTimeout(() => descarregar(lt.join("\r\n") + "\r\n", "text/csv", base + "_transversais.csv"), 300);
    }
    mensagem(P.transv?.length ? IDIOMA.t("Perfil exportado em CSV, com as transversais num segundo ficheiro (separado por ponto e vírgula, abre no Excel).") : IDIOMA.t("Perfil exportado em CSV (separado por ponto e vírgula, abre no Excel)."));
  }

  const nomeFicheiro = t => String(t).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") || "perfil";
  async function exportarPerfilDXF() {
    const P = A.perfil; if (!P) return;
    const abs = q => [q[0] + S.ox, q[1] + S.oy], esc = $("#perfil-exag").value;
    const corpo = { ...CTX, perfil: {
      nome: P.nome || $("#perfil-nome").value.trim() || IDIOMA.t("Perfil"), comprimento: P.comprimento,
      serieAtual: P.serieAtual, serieRef: P.serieRef, nome_ref: nomeReferencia(), nome_base: baseTin().nome,
      extras: (P.extras || []).map(e => ({ nome: e.nome, serie: e.serie })),
      vertices: P.tipo === "alinhamento" ? notaveisAlinhamento(P) : verticesDe(P.linha), linha: P.linha.map(abs),
      exagero: esc === "auto" ? A.exAuto : parseFloat(esc), exagero_transversais: parseFloat($("#tr-exag").value),
      estacas: P.ligar ? P.esp : 20, pk0: pk0De(P),
      transversais: (P.transv || []).map(t => ({ pk: t.pk + pk0De(P), esq: t.esq, dir: t.dir, serieAtual: t.serieAtual, serieRef: t.serieRef, areasRef: t.areasRef || null, linha: t.linha.map(abs),
        extras: (t.extras || []).map(e => ({ nome: e.nome, serie: e.serie })),
        projeto: t.projeto ? { contornos: t.projeto.contornos.map(c => c.pts), pontos: t.projeto.cadeia.map(q => [q.o, q.z, q.codigo || ""]),
          camadas: t.projeto.areas.camadas, leito: t.projeto.areas.leito,
          areas: { corte: t.projeto.areas.corte, aterro: t.projeto.areas.aterro, materiais: t.projeto.areas.materiais } } : null })),
      estrada: P.estrada ? window.ESTRADAS.dadosDXF(abs) : null,
    } };
    if (P.estrada) corpo.perfil.vertices = [];
    mensagem(IDIOMA.t("A desenhar o perfil em DXF…"));
    try {
      const r = await pedir("/api/topo/perfil-dxf", corpo);
      mensagem((r.transversais ? IDIOMA.t("Guardados {a} e {b} (com {n} transversais).", { a: r.arquivos[0], b: r.arquivos.slice(1).join(IDIOMA.t(" e ")), n: r.transversais }) : IDIOMA.t("Guardados {a} e {b}.", { a: r.arquivos[0], b: r.arquivos.slice(1).join(" e ") })) + " " + IDIOMA.t("O segundo é o eixo em coordenadas reais, para juntar à planta. Use \"Abrir pasta\"."));
    } catch (e) { mensagem(IDIOMA.t("Não foi possível exportar o perfil: ") + e.message, "erro"); }
  }

  /* -- perfis guardados com a superfície */
  function guardarPerfil() {
    const P = A.perfil; if (!P) return;
    if (P.estrada) return window.ESTRADAS?.guardar();
    lerOpcoesTransversais(P);
    P.nome = $("#perfil-nome").value.trim() || P.nome || IDIOMA.t("Perfil {n}", { n: A.perfis.length + 1 });
    $("#perfil-nome").value = P.nome;
    const dados = { id: P.id || "p" + Date.now().toString(36), nome: P.nome, linha: P.linha.map(q => q.slice()),
                    esp: P.esp, esq: P.esq, dir: P.dir, ligar: P.ligar };
    P.id = dados.id;
    const i = A.perfis.findIndex(q => q.id === dados.id);
    if (i >= 0) A.perfis[i] = dados; else A.perfis.push(dados);
    mostrarPerfisGuardados(); agendarGravacao();
    mensagem(IDIOMA.t("Perfil “{nome}” guardado com a superfície.", { nome: dados.nome }));
  }
  function abrirPerfil(id) {
    const q = A.perfis.find(x => x.id === id); if (!q) return;
    A.perfil = { ...structuredClone(q), vista: -1 };
    mostrarOpcoesTransversais(A.perfil); calcularPerfil();
  }
  function mostrarPerfisGuardados() {
    const caixa = $("#lista-perfis"); if (!caixa) return;
    caixa.innerHTML = A.perfis.map(q => `<div class="item-perfil"><span>${escapar(q.nome)}<small>${fmt(comprimento(q.linha))} m${q.ligar ? IDIOMA.t(" · transversais de {esp} em {esp} m", { esp: q.esp }) : ""}</small></span>
      <button data-perfil-abrir="${escapar(q.id)}">${IDIOMA.t("Abrir")}</button><button data-perfil-apagar="${escapar(q.id)}" aria-label="${IDIOMA.t("Apagar {nome}", { nome: escapar(q.nome) })}">✕</button></div>`).join("");
    caixa.querySelectorAll("[data-perfil-abrir]").forEach(b => b.onclick = () => abrirPerfil(b.dataset.perfilAbrir));
    caixa.querySelectorAll("[data-perfil-apagar]").forEach(b => b.onclick = () => {
      const q = A.perfis.find(x => x.id === b.dataset.perfilApagar);
      if (!q) return;
      window.HISTORICO.apagar(IDIOMA.t("Perfil “{nome}” apagado.", { nome: q.nome }), () => {
        A.perfis = A.perfis.filter(x => x !== q);
        if (A.perfil?.id === q.id) A.perfil.id = null;
        mostrarPerfisGuardados(); agendarGravacao();
      });
    });
  }
  function descarregar(texto, tipo, nome) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([texto], { type: tipo })); a.download = nome; a.click(); URL.revokeObjectURL(a.href);
  }

  /* ================================================================ desenho no mapa */
  window.desenharAnalise = () => {
    if (A.vol && A.vol.img && $("#v-mapa").checked) {
      const v = A.vol, [sx0, sy0] = paraEcra(v.x0, v.y0 + v.ny * v.dy), [sx1, sy1] = paraEcra(v.x0 + v.nx * v.dx, v.y0);
      ctx.save(); ctx.imageSmoothingEnabled = false; ctx.drawImage(v.img, sx0, sy0, sx1 - sx0, sy1 - sy0); ctx.restore();
    }
    const traco = (pts, fechar, cor, larg, preencher) => {
      if (!pts || pts.length < 2) return;
      ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = paraEcra(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      if (fechar) ctx.closePath();
      if (preencher) { ctx.fillStyle = preencher; ctx.fill(); }
      ctx.strokeStyle = cor; ctx.lineWidth = larg; ctx.stroke();
    };
    if (A.poligono) traco(A.poligono, true, "#f2c200", 2, "rgba(242,194,0,.06)");
    if (window.desenharRotundas) window.desenharRotundas(traco);
    // PK de cada transversal, junto à ponta esquerda (opção "PK" do perfil)
    const rotularPK = (transv, pk0, cor) => {
      ctx.font = "11px Segoe UI, Arial"; ctx.textBaseline = "middle"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.85)";
      for (const t of transv) {
        const [a, b] = t.linha, [xa, ya] = paraEcra(...a), [xb, yb] = paraEcra(...b);
        const ang = Math.atan2(ya - yb, xa - xb), txt = pk(t.pk + pk0);
        ctx.save(); ctx.translate(xa, ya); let r = ang; if (Math.cos(r) < 0) { r += Math.PI; ctx.textAlign = "right"; } else ctx.textAlign = "left";
        ctx.rotate(r); const dx = ctx.textAlign === "left" ? 4 : -4;
        ctx.strokeText(txt, dx, 0); ctx.fillStyle = cor; ctx.fillText(txt, dx, 0); ctx.restore();
      }
    };
    // pontos da geometria: os vértices, ou os PIs num alinhamento (com R e A); maiores quando se podem arrastar
    const marcarPontos = (q, cor, pegas) => {
      const pis = q.tipo === "alinhamento" && q.pis?.length ? q.pis : null, pts = pis ? pis.map((p) => [p.x, p.y]) : q.linha;
      if (pis) traco(pts, false, cor + "66", 1);   // polígono dos PIs
      const m = pegas ? 5 : 3.5;
      pts.forEach((p, i) => {
        const [x, y] = paraEcra(p[0], p[1]);
        ctx.fillStyle = pegas ? "#f2c200" : "#12161a"; ctx.strokeStyle = cor; ctx.lineWidth = 1.5;
        ctx.fillRect(x - m, y - m, 2 * m, 2 * m); ctx.strokeRect(x - m, y - m, 2 * m, 2 * m);
        if (pis && (pis[i].R || pis[i].A)) {
          ctx.font = "11px Segoe UI, Arial"; ctx.textAlign = "left"; ctx.textBaseline = "bottom"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.85)";
          const t = `R${pis[i].R || 0}` + (pis[i].A ? ` A${pis[i].A}` : "");
          ctx.strokeText(t, x + m + 2, y - m); ctx.fillStyle = cor; ctx.fillText(t, x + m + 2, y - m);
        }
      });
    };
    // perfis guardados visíveis (o aberto desenha-se a seguir, por cima)
    for (const q of A.perfis) {
      if (q.visivel === false || q.id === A.perfil?.id || !q.linha?.length) continue;
      const cor = q.cor || "#7FB8FF";
      if (q.ligar && q.mostrarTransv !== false) {
        const tv = geometriaTransversais(q.linha, q.esp, q.esq, q.dir, { pk0: q.pk0 || 0 }) || [];
        for (const t of tv) traco(t.linha, false, cor + "88", 1);
        if (q.mostrarPK) rotularPK(tv, q.pk0 || 0, cor);
      }
      if (q.mostrarPontos) marcarPontos(q, cor, false);
      traco(q.linha, false, cor, 1.8);
      const [x, y] = paraEcra(...q.linha[0]);
      ctx.font = "12px Segoe UI, Arial"; ctx.textAlign = "right"; ctx.textBaseline = "bottom"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,22,26,.85)";
      ctx.strokeText(q.nome, x - 5, y - 4); ctx.fillStyle = cor; ctx.fillText(q.nome, x - 5, y - 4);
    }
    if (A.perfil) {
      const corP = A.perfil.cor || "#7FB8FF";
      if (A.perfil.mostrarTransv !== false || A.perfil.estrada)
        (A.perfil.transv || []).forEach((t, i) => traco(t.linha, false, i === A.perfil.vista ? "#FF6B6B" : (A.perfil.estrada ? "rgba(127,184,255,.55)" : corP + "8c"), i === A.perfil.vista ? 2.5 : 1));
      traco(A.perfil.linha, false, A.perfil.estrada ? "#FF6B6B" : corP, 2.5);
      if (!A.perfil.estrada) {
        if (A.perfil.mostrarPK && A.perfil.mostrarTransv !== false) rotularPK(A.perfil.transv || [], pk0De(A.perfil), corP);
        const mover = window.PERFIS?.mover?.();
        if (A.perfil.mostrarPontos || mover) marcarPontos(A.perfil, corP, mover);
      }
      if (A.perfil.estrada && window.desenharEstrada) window.desenharEstrada(traco);
      const [x, y] = paraEcra(...A.perfil.linha[0]);
      ctx.fillStyle = "#7FB8FF"; ctx.font = "12px Segoe UI, Arial"; ctx.textAlign = "right"; ctx.textBaseline = "bottom"; ctx.fillText("0", x - 5, y - 4);
    }
  };
  // por cima da imagem guardada: o que muda com o rato (linha em construção e marcador do perfil)
  window.desenharAnaliseSobre = () => {
    const traco = (pts, fechar, cor, larg) => {
      if (!pts || pts.length < 2) return;
      ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = paraEcra(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      if (fechar) ctx.closePath();
      ctx.strokeStyle = cor; ctx.lineWidth = larg; ctx.stroke();
    };
    if (A.marcador) { const [x, y] = paraEcra(...A.marcador); ctx.fillStyle = "#f2c200"; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill(); }
    if (A.desenho) {
      const pts = A.cursor ? [...A.desenho.pts, A.cursor] : A.desenho.pts;
      const cor = A.desenho.tipo === "perfil" ? "#7FB8FF" : "#f2c200";
      ctx.setLineDash([6, 4]); traco(pts, A.desenho.tipo === "poligono" && pts.length > 2, cor, 2); ctx.setLineDash([]);
      ctx.fillStyle = cor; for (const p of A.desenho.pts) { const [x, y] = paraEcra(p[0], p[1]); ctx.fillRect(x - 3, y - 3, 6, 6); }
    }
  };

  /* ================================================================ ferramentas */
  window.MENSAGENS_ANALISE = {
    poligono: IDIOMA.t("Clique os vértices do polígono dos volumes. Termine com duplo clique ou Enter; Backspace apaga o último vértice; Esc cancela."),
    perfil: IDIOMA.t("Clique os vértices da linha do perfil. Termine com duplo clique ou Enter; Backspace apaga o último vértice; Esc cancela."),
  };
  window.cliqueAnalise = (ferr, x, y) => {
    if (ferr !== "poligono" && ferr !== "perfil") return false;
    if (A.desenho?.tipo === "rotunda") { A.desenho = null; window.ROTUNDAS.colocar(x, y); return true; }
    if (!A.desenho || (A.desenho.tipo !== ferr && !(A.desenho.tipo === "estrada" && ferr === "perfil"))) A.desenho = { tipo: ferr, pts: [] };
    const u = A.desenho.pts[A.desenho.pts.length - 1];
    if (!u || Math.hypot(u[0] - x, u[1] - y) * S.cam.esc > 2) A.desenho.pts.push([x, y]);
    desenharLeve(); return true;
  };
  window.moverAnalise = (ferr, x, y) => { A.cursor = (ferr === "poligono" || ferr === "perfil") ? [x, y] : null; };
  window.teclaAnalise = (ferr, e) => {
    if (!A.desenho) return false;
    if (e.key === "Enter") { terminarDesenho(); return true; }
    if (e.key === "Backspace") { A.desenho.pts.pop(); desenharLeve(); return true; }
    if (e.key === "Escape") { A.desenho = null; desenhar(); mensagem(IDIOMA.t("Desenho cancelado.")); return true; }
    return false;
  };
  function terminarDesenho() {
    const d = A.desenho; if (!d) return;
    if (d.tipo === "poligono") {
      if (d.pts.length < 3) { mensagem(IDIOMA.t("O polígono precisa de pelo menos 3 vértices."), true); return; }
      A.poligono = d.pts; A.desenho = null; A.vol = null; mostrarVolumes(); mostrarPoligono(); agendarGravacao();
      mensagem(IDIOMA.t("Polígono com {poligono} m². Carregue em Calcular volumes.", { poligono: fmt(areaPoligono(A.poligono)) }));
      ferramenta("cad:selecionar");
    } else if (d.tipo === "estrada") {
      if (d.pts.length < 2) { mensagem(IDIOMA.t("O eixo precisa de pelo menos 2 vértices."), true); return; }
      A.desenho = null; window.ESTRADAS.criarDe(d.pts);
    } else {
      if (d.pts.length < 2) { mensagem(IDIOMA.t("A linha do perfil precisa de pelo menos 2 vértices."), true); return; }
      A.perfil = { id: null, nome: "", tipo: "linha", linha: d.pts, vista: -1, visivel: true, mostrarTransv: true }; lerOpcoesTransversais(A.perfil); $("#perfil-nome").value = "";
      A.desenho = null; calcularPerfil();
      mensagem(IDIOMA.t("Perfil desenhado. Passe o rato pelo gráfico para ver as cotas; desenhe outra linha para um novo perfil."));
    }
    desenhar();
  }
  cv.addEventListener("dblclick", e => { if (A.desenho) { e.preventDefault(); terminarDesenho(); } });

  function mostrarPoligono() {
    $("#btn-poligono-tirar").hidden = !A.poligono;
    $("#btn-poligono").textContent = A.poligono ? IDIOMA.t("Desenhar outro") : IDIOMA.t("Desenhar polígono");
    $("#pol-info").textContent = A.poligono ? IDIOMA.t("Polígono com {poligono} m²: os volumes contam só lá dentro.", { poligono: fmt(areaPoligono(A.poligono)) }) : IDIOMA.t("Sem polígono: conta toda a área em comum.");
  }

  /* ================================================================ guardar o polígono com a superfície */
  const dadosOriginais = window.dadosSuperficie;
  window.dadosSuperficie = () => ({ ...dadosOriginais(), poligono_volumes: A.poligono ? A.poligono.map(p => [p[0] + S.ox, p[1] + S.oy]) : null,
    // perfis em coordenadas reais; as transversais vão também (só a geometria), para o KML do projeto
    perfis: A.perfis.map(q => ({ ...q, linha: q.linha.map(p => [p[0] + S.ox, p[1] + S.oy]),
      ...(q.pis ? { pis: q.pis.map(p => ({ ...p, x: p.x + S.ox, y: p.y + S.oy })) } : {}),
      transversais: (q.ligar ? geometriaTransversais(q.linha, q.esp, q.esq, q.dir) || [] : [])
        .map(t => ({ pk: pk(t.pk), linha: t.linha.map(p => [p[0] + S.ox, p[1] + S.oy]) })) })) });
  const carregarOriginal = window.carregarSuperficie;
  window.carregarSuperficie = d => {
    carregarOriginal(d);
    A.poligono = Array.isArray(d.poligono_volumes) ? d.poligono_volumes.map(p => [p[0] - S.ox, p[1] - S.oy]) : null;
    A.perfis = (Array.isArray(d.perfis) ? d.perfis : []).map(q => ({ id: q.id, nome: q.nome, esp: q.esp, esq: q.esq, dir: q.dir, ligar: q.ligar,
      tipo: q.tipo || "linha", pk0: q.pk0 || 0, visivel: q.visivel !== false, cor: q.cor, mostrarTransv: q.mostrarTransv !== false,
      mostrarPK: !!q.mostrarPK, mostrarPontos: !!q.mostrarPontos,
      linha: q.linha.map(p => [p[0] - S.ox, p[1] - S.oy]), ...(q.pis ? { pis: q.pis.map(p => ({ ...p, x: p.x - S.ox, y: p.y - S.oy })) } : {}) }));
    mostrarPerfisGuardados();
    A.vol = null; A.perfil = null; $("#painel-perfil").hidden = true; mostrarVolumes(); mostrarPoligono();
  };

  /* ================================================================ ligações */
  $("#ref-sel").onchange = escolherReferencia;
  $("#ref-cota").oninput = () => { if (A.ref?.tipo === "plano") { A.ref.z = parseFloat($("#ref-cota").value); A.vol = null; mostrarVolumes(); if (A.perfil) calcularPerfil(); } };
  $("#btn-volumes").onclick = calcularVolumes;
  $("#btn-poligono").onclick = () => { ferramenta("poligono"); A.desenho = { tipo: "poligono", pts: [] }; };
  $("#btn-poligono-tirar").onclick = () => { A.poligono = null; A.vol = null; mostrarVolumes(); mostrarPoligono(); agendarGravacao(); desenhar(); };
  $("#v-mapa").onchange = desenhar;
  $("#perfil-fechar").onclick = () => { A.perfil = null; A.marcador = null; $("#painel-perfil").hidden = true; desenhar(); window.PERFIS?.atualizar(); };
  $("#perfil-csv").onclick = exportarPerfilCSV;
  $("#perfil-dxf").onclick = exportarPerfilDXF;
  $("#perfil-exag").onchange = () => desenharPerfil();
  $("#perfil-guardar").onclick = guardarPerfil;
  $("#perfil-nome").addEventListener("change", e => { if (A.perfil && !A.perfil.estrada && e.target.value.trim()) { A.perfil.nome = e.target.value.trim(); autoguardarPerfil(); } });
  $("#vol-pontas-civil").checked = A.pontasCivil;
  $("#vol-pontas-civil").onchange = (e) => {
    A.pontasCivil = e.target.checked;
    try { localStorage.setItem(CHAVE_PONTAS, A.pontasCivil ? "1" : "0"); } catch (x) { /* fica só nesta sessão */ }
    if (A.perfil) calcularPerfil();
  };
  for (const id of ["#tr-ligar", "#tr-esp", "#tr-esq", "#tr-dir"]) $(id).addEventListener("change", () => {
    if (!A.perfil) return; lerOpcoesTransversais(A.perfil); calcularPerfil();
  });
  const irVista = i => { const P = A.perfil; if (!P) return; P.vista = Math.max(-1, Math.min((P.transv?.length || 0) - 1, i));
    $("#perfil-vista").value = String(P.vista); desenharPerfil(); desenhar(); };
  $("#perfil-vista").onchange = e => irVista(parseInt(e.target.value, 10));
  $("#pv-ant").onclick = () => irVista((A.perfil?.vista ?? -1) - 1);
  $("#pv-seg").onclick = () => irVista((A.perfil?.vista ?? -1) + 1);
  const cvp = $("#cv-perfil");
  // zoom com a roda (Shift: só vertical; Ctrl: só horizontal), arrastar para mover, ⟲ ou Home para repor
  const guardarZoom = z => { if (!A.perfil) return; A.perfil.zoom = { ...(A.perfil.zoom || {}), [chaveZoom()]: z }; desenharPerfil(); };
  const reporZoom = () => { if (A.perfil?.zoom) { delete A.perfil.zoom[chaveZoom()]; desenharPerfil(); } };
  const zBase = () => zoomAtual() || { ox: 0, kx: 1, kz: 1, zt: vistaPerfil.zTopo0 };
  cvp.addEventListener("wheel", e => {
    if (!vistaPerfil || !A.perfil) return;
    e.preventDefault();
    const r = cvp.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, v = vistaPerfil;
    const d = (mx - v.m.e) / v.sx + v.ox, z = v.zTopo - (my - v.m.t) / v.sz, f = e.deltaY < 0 ? 1.25 : 0.8, b = zBase();
    const kx = e.shiftKey ? b.kx : Math.min(400, Math.max(0.25, b.kx * f)), kz = e.ctrlKey ? b.kz : Math.min(400, Math.max(0.25, b.kz * f));
    // o ponto debaixo do cursor fica no mesmo sítio
    guardarZoom({ kx, kz, ox: d - (mx - v.m.e) / (v.sx0 * kx), zt: z + (my - v.m.t) / (v.sz0 * kz) });
  }, { passive: false });
  let arrastoPerfil = null;
  cvp.addEventListener("mousedown", e => {
    if (e.button !== 0 || !vistaPerfil || !A.perfil) return;
    const b = zBase(); arrastoPerfil = { x: e.clientX, y: e.clientY, ...b, moveu: false };
  });
  window.addEventListener("mousemove", e => {
    if (!arrastoPerfil || !vistaPerfil) return;
    const dx = e.clientX - arrastoPerfil.x, dy = e.clientY - arrastoPerfil.y;
    if (!arrastoPerfil.moveu && Math.abs(dx) + Math.abs(dy) < 4) return;
    arrastoPerfil.moveu = true; cvp.style.cursor = "grabbing";
    const a = arrastoPerfil;
    guardarZoom({ kx: a.kx, kz: a.kz, ox: a.ox - dx / vistaPerfil.sx, zt: a.zt + dy / vistaPerfil.sz });
  });
  window.addEventListener("mouseup", () => { if (arrastoPerfil) { arrastoPerfil = null; cvp.style.cursor = ""; } });
  cvp.tabIndex = 0;   // para a tecla Home
  cvp.addEventListener("keydown", e => { if (e.key === "Home") { e.preventDefault(); reporZoom(); } });
  cvp.addEventListener("mouseenter", () => cvp.focus({ preventScroll: true }));
  $("#pv-zoom")?.addEventListener("click", reporZoom);
  cvp.addEventListener("mousemove", e => {
    if (!vistaPerfil || !A.perfil) return;
    const r = cvp.getBoundingClientRect(), d = (e.clientX - r.left - vistaPerfil.m.e) / vistaPerfil.sx + vistaPerfil.ox, V = vistaAtual();
    desenharPerfil(d);
    A.marcador = d >= 0 && d <= V.comprimento ? pontoNaLinha(V.linha, d) : null; desenharLeve();
  });
  cvp.addEventListener("mouseleave", () => { A.marcador = null; desenharPerfil(); desenharLeve(); });
  cvp.addEventListener("dblclick", e => {
    const V = vistaAtual(); if (!V || V.transversal || !A.perfil?.estrada || !vistaPerfil) return;
    const r = cvp.getBoundingClientRect(), d = (e.clientX - r.left - vistaPerfil.m.e) / vistaPerfil.sx + vistaPerfil.ox;
    const z = vistaPerfil.zTopo - (e.clientY - r.top - vistaPerfil.m.t) / vistaPerfil.sz;
    if (d >= 0 && d <= V.comprimento) window.ESTRADAS.adicionarPIV(d, z);
  });
  window.addEventListener("resize", () => desenharPerfil());

  // peças usadas pelo módulo das estradas (topo_estradas.js)
  window.ANALISE = { A, calcularPerfil, desenharPerfil, comprimento, pontoNaLinha, pk, cotaEm,
                     lerOpcoesTransversais, mostrarOpcoesTransversais, geometriaTransversais,
                     perfilTin, indiceAtual, preencherReferencias, avaliar, criarIndice, arestasDe, baseTin, terrenoTin,
                     abrirPerfil, nomeReferencia, lerOpcoesTransversais, fmt, autoguardarPerfil, mostrarOpcoesTransversais, textoSentido, sinal,
                     inverter: (v) => { A.inverter = !!v; try { localStorage.setItem(CHAVE_SENTIDO, v ? "1" : "0"); } catch (e) {}
                       A.vol = null; mostrarVolumes(); if (A.perfil) calcularPerfil(); },
                     escolherBase: async (id) => {   // superfície base dos cálculos (null = a que está em edição)
                       A.base = id ? await window.SUPS.tin(id) : null;
                       A.vol = null; mostrarVolumes(); if (A.perfil) calcularPerfil();
                     } };

  // a lista de referências precisa do trabalho aberto; tenta até o editor estar pronto
  (function esperar(n = 0) {
    if (typeof CTX !== "undefined" && CTX && S.pontos.length) { preencherReferencias(); mostrarPoligono(); }
    else if (n < 120) setTimeout(() => esperar(n + 1), 500);
  })();
})();
