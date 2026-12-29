/* voos.js — separador Voos (página voos.html; servidor: voos.py).
 *
 * Organiza planos de voo por blocos: importa os pedidos do cliente (KML...), desenha-se o eixo de cada
 * voo sobre o satélite, e o servidor mantém a pasta do projeto (pode ser na NAS) com as pastas dos
 * blocos e dos voos, os KML e os CSV.
 *
 * Mapa próprio em Web Mercator (o mesmo dos mosaicos): coordenadas "mundo" em [0, 1]; tudo o que é do
 * projeto está em WGS84 [lon, lat]. Limites (CAOP) e zonas UAS vêm do servidor.
 * Estado: E.projeto é a única fonte; cada alteração passa por mudar() (histórico para desfazer).
 */
"use strict";
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const id8 = () => Math.random().toString(16).slice(2, 10);
  const dois = (n) => String(Math.max(0, Math.round(Number(n) || 0))).padStart(2, "0");
  const metros = (m) => (m >= 10000 ? IDIOMA.num(m / 1000, 1) + " km" : m >= 1000 ? IDIOMA.num(m / 1000, 2) + " km" : Math.round(m) + " m");
  // textos das zonas UAS: vêm do servidor em português (ficam no ficheiro das zonas); traduzem-se aqui para mostrar
  // nomes dos países das fontes de zonas (voos_fontes_zonas.json fica em português)
  const PAIS_TXT = () => ({ PT: IDIOMA.t("Portugal"), BR: IDIOMA.t("Brasil"), CH: IDIOMA.t("Suíça (e Listenstaine)"), LU: IDIOMA.t("Luxemburgo"),
    ES: IDIOMA.t("Espanha"), FR: IDIOMA.t("França"), DE: IDIOMA.t("Alemanha"), IT: IDIOMA.t("Itália"), IE: IDIOMA.t("Irlanda"), NL: IDIOMA.t("Países Baixos") });
  const nomePais = (f) => PAIS_TXT()[f.pais] || f.nome;
  const RESTR_TXT = { PROHIBITED: IDIOMA.t("Proibido"), REQ_AUTHORISATION: IDIOMA.t("Requer autorização"),
                      CONDITIONAL: IDIOMA.t("Condicionado"), NO_RESTRICTION: IDIOMA.t("Sem restrição") };
  const restrTxt = (z) => RESTR_TXT[z.restricao] || z.restricao_txt || "";
  const RAZAO_TXT = {
    "Tráfego aéreo": IDIOMA.t("Tráfego aéreo"), "Área sensível": IDIOMA.t("Área sensível"), "Privacidade": IDIOMA.t("Privacidade"),
    "População": IDIOMA.t("População"), "Natureza": IDIOMA.t("Natureza"), "Ruído": IDIOMA.t("Ruído"),
    "Território estrangeiro": IDIOMA.t("Território estrangeiro"), "Emergência": IDIOMA.t("Emergência"), "Outra": IDIOMA.t("Outra"),
    "Espaço aéreo proibido": IDIOMA.t("Espaço aéreo proibido"), "Espaço aéreo restrito": IDIOMA.t("Espaço aéreo restrito"),
    "Espaço aéreo perigoso": IDIOMA.t("Espaço aéreo perigoso"), "Zona de controlo (CTR)": IDIOMA.t("Zona de controlo (CTR)"),
    "Zona de tráfego de aeródromo (ATZ)": IDIOMA.t("Zona de tráfego de aeródromo (ATZ)"),
    "Zona de restrição de voo do aeródromo (ICA 100-40/2026)": IDIOMA.t("Zona de restrição de voo do aeródromo (ICA 100-40/2026)"),
    "Zona de restrição de voo do heliponto (ICA 100-40/2026)": IDIOMA.t("Zona de restrição de voo do heliponto (ICA 100-40/2026)") };
  const razaoTxt = (z) => String(z.razao || "").split(", ").map((x) => RAZAO_TXT[x] || x).join(", ");
  const NOTA_TXT = [["Referência; a autorização é sempre no SARPAS (DECEA).", IDIOMA.t("Referência; a autorização é sempre no SARPAS (DECEA).")],
    ["Aeródromo sem pista publicada: anéis à volta do ponto, sem cones de aproximação.", IDIOMA.t("Aeródromo sem pista publicada: anéis à volta do ponto, sem cones de aproximação.")]];
  const notaTxt = (z) => NOTA_TXT.reduce((t, [a, b]) => t.replace(a, b), String(z.nota || ""));
  const dec = (s) => (IDIOMA.num(0.5, 1) === "0.5" ? String(s) : String(s).replace(".", ","));      // separador decimal do idioma

  const ESTADOS = [["por_planear", IDIOMA.t("Por planear"), "#6f7881"], ["planeado", IDIOMA.t("Planeado"), "#f2c200"],
                   ["autorizacao_pedida", IDIOMA.t("Autorização pedida"), "#4fc3f7"], ["autorizado", IDIOMA.t("Autorizado"), "#b388ff"],
                   ["voado", IDIOMA.t("Voado"), "#2ecc71"]];
  const COR_VOADO = "#2ecc71", COR_EXECUTADA = "#40e0ff";
  const corEstado = (e) => (ESTADOS.find((x) => x[0] === e) || ESTADOS[1])[2];
  const FONTES = {
    satelite: { url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`, max: 19, credito: "Imagens © Esri, Maxar, Earthstar Geographics" },
    mapa: { url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, max: 19, credito: IDIOMA.t("© colaboradores do OpenStreetMap") },
  };
  const guardado = (k, p) => { try { return localStorage.getItem("vertice:voos:" + k) ?? p; } catch { return p; } };
  const guardar = (k, v) => { try { localStorage.setItem("vertice:voos:" + k, v); } catch { /* sem armazenamento */ } };

  const E = {
    pasta: null, projeto: null, base: null,          // base: estado do servidor (caop, zonas, recentes)
    sel: null,                                        // { tipo: "bloco"|"voo"|"parte"|"pedido"|"zona", id }
    desenho: null,                                    // { blocoId, vooId|null, lado: "fim"|"inicio", pts: [[lon,lat]] }
    sujo: false, aGravar: false, conflito: false, hist: [], refazer: [],
    loc: new Map(),                                   // chave do eixo -> resposta de /localizar
    aPedirLoc: new Set(), fechados: new Set(), pedidosAbertos: new Set(), partesAbertas: new Set(), executadasAbertas: new Set(),
    fundo: guardado("fundo", "satelite"),
    camadas: { limites: guardado("limites", "1") === "1", zonas: guardado("zonas", "1") === "1", aneis: guardado("aneis", "0") === "1",
               encaixe: guardado("encaixe", "1") === "1", energia: guardado("energia", "1") === "1" },
    encaixe: null,                                    // ponto de encaixe debaixo do rato: { pt, tipo }
    vista: { x: 0.4772, y: 0.3795, z: 6.6 },          // centro (mundo) e zoom
    rato: null, vertice: null,                        // vértice debaixo do rato: { i, meio }
    modo: "preparacao",                               // sub-separador: "preparacao" | "plano" (voos_plano.js)
  };
  // ganchos do sub-separador Plano de voo (voos_plano.js): desenhar por cima, rato no mapa, avisos de mudança
  const ganchos = { porCima: null, rato: null, atualizar: [], modo: [] };

  /* ================================================================ pedidos ao servidor */
  async function pedir(url, corpo) {
    const r = await fetch(url, corpo === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    let d = {};
    try { d = await r.json(); } catch { /* resposta sem JSON */ }
    if (!r.ok) throw Object.assign(new Error(d.erro || `Erro ${r.status}`), { dados: d, codigo: r.status });
    return d;
  }
  function avisar(texto, tipo = "", ms = 6000) {
    const d = document.createElement("div");
    d.className = tipo; d.textContent = texto;
    $("#avisos").append(d);
    setTimeout(() => d.remove(), ms);
  }

  /* ================================================================ geometria */
  const lonX = (lon) => (lon + 180) / 360;
  const latY = (lat) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
  const xLon = (x) => x * 360 - 180;
  const yLat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
  const cv = $("#mapa");
  let ctx = cv.getContext("2d"), emFoto = false;                     // fotografar() troca-os por instantes (imagens do relatório)
  let W = 0, H = 0;
  const escalaPx = () => 256 * 2 ** E.vista.z;                       // píxeis por unidade de mundo
  const ecra = (lon, lat) => [(lonX(lon) - E.vista.x) * escalaPx() + W / 2, (latY(lat) - E.vista.y) * escalaPx() + H / 2];
  const mundo = (px, py) => [xLon((px - W / 2) / escalaPx() + E.vista.x), yLat((py - H / 2) / escalaPx() + E.vista.y)];
  const mPorPx = (lat) => (Math.cos((lat * Math.PI) / 180) * 40075016.686) / escalaPx();
  function dist(a, b) {                                              // metros (haversine)
    const R = 6371008.8, f1 = (a[1] * Math.PI) / 180, f2 = (b[1] * Math.PI) / 180;
    const h = Math.sin((f2 - f1) / 2) ** 2 + Math.cos(f1) * Math.cos(f2) * Math.sin(((b[0] - a[0]) * Math.PI) / 360) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  const comprimento = (l) => l.reduce((s, p, i) => (i ? s + dist(l[i - 1], p) : 0), 0);
  // voos em área: o anel (sem o ponto de fecho) está em v.linha, com v.tipo === "area"
  const eArea = (v) => v.tipo === "area";
  const temGeo = (v) => v.linha.length > (eArea(v) ? 2 : 1);
  const fechado = (l) => (l.length ? [...l, l[0]] : l);
  function areaM2(anel) {                                            // m², num plano local
    if (anel.length < 3) return 0;
    const kx = 111320 * Math.cos((anel[0][1] * Math.PI) / 180), ky = 110540, o = anel[0];
    let s = 0;
    anel.forEach((a, i) => {
      const b = anel[(i + 1) % anel.length];
      s += (a[0] - o[0]) * kx * (b[1] - o[1]) * ky - (b[0] - o[0]) * kx * (a[1] - o[1]) * ky;
    });
    return Math.abs(s) / 2;
  }
  const ha = (m2) => IDIOMA.num(m2 / 10000, 2) + " ha";
  const medidaVoo = (v) => (!temGeo(v) ? "" : eArea(v) ? ha(areaM2(v.linha)) : metros(comprimento(v.linha)));
  const centro = (l) => [l.reduce((s, p) => s + p[0], 0) / l.length, l.reduce((s, p) => s + p[1], 0) / l.length];
  function retangulo(a, b, c) {                                      // lado a–b e a largura até c (na perpendicular)
    const kx = 111320 * Math.cos((a[1] * Math.PI) / 180), ky = 110540;
    const bx = (b[0] - a[0]) * kx, by = (b[1] - a[1]) * ky, cx = (c[0] - a[0]) * kx, cy = (c[1] - a[1]) * ky;
    const L = Math.hypot(bx, by) || 1, nx = -by / L, ny = bx / L, d = cx * nx + cy * ny;
    const p = (x, y) => [+(a[0] + x / kx).toFixed(7), +(a[1] + y / ky).toFixed(7)];
    return [p(0, 0), p(bx, by), p(bx + nx * d, by + ny * d), p(nx * d, ny * d)];
  }
  function distPontoLinhaM(p, linha) {                               // metros, num plano local
    const k = Math.cos((p[1] * Math.PI) / 180) * 111320, q = (c) => [(c[0] - p[0]) * k, (c[1] - p[1]) * 110540];
    let m = Infinity;
    for (let i = 0; i < linha.length; i++) {
      const a = q(linha[i]);
      if (i === 0) { m = Math.min(m, Math.hypot(a[0], a[1])); continue; }
      const b = q(linha[i - 1]), dx = a[0] - b[0], dy = a[1] - b[1], L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, -(b[0] * dx + b[1] * dy) / L)) : 0;
      m = Math.min(m, Math.hypot(b[0] + t * dx, b[1] + t * dy));
    }
    return m;
  }
  function distEcraLinha(px, py, linha) {                            // píxeis; devolve { d, i } (i: segmento)
    let melhor = { d: Infinity, i: -1 }, ant = null;
    linha.forEach((c, i) => {
      const a = ecra(c[0], c[1]);
      if (ant) {
        const dx = a[0] - ant[0], dy = a[1] - ant[1], L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, ((px - ant[0]) * dx + (py - ant[1]) * dy) / L)) : 0;
        const d = Math.hypot(px - ant[0] - t * dx, py - ant[1] - t * dy);
        if (d < melhor.d) melhor = { d, i: i - 1 };
      } else if (linha.length === 1) melhor = { d: Math.hypot(px - a[0], py - a[1]), i: 0 };
      ant = a;
    });
    return melhor;
  }
  function dentro(p, anel) {
    let d = false;
    for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
      const a = anel[i], b = anel[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) d = !d;
    }
    return d;
  }

  /* ================================================================ projeto: acesso e alterações */
  const blocos = () => (E.projeto ? E.projeto.blocos : []);
  const blocoDe = (id) => blocos().find((b) => b.id === id);
  function vooDe(id) { for (const b of blocos()) { const v = b.voos.find((x) => x.id === id); if (v) return { bloco: b, voo: v }; } return null; }
  function pedidoDe(id) { for (const b of blocos()) { const p = b.pedidos.find((x) => x.id === id); if (p) return { bloco: b, pedido: p }; } return null; }
  function parteDe(id) {                                             // uma parte de um voo partido: { bloco, voo, parte }
    for (const b of blocos()) for (const v of b.voos) { const q = v.partes?.lista.find((x) => x.id === id); if (q) return { bloco: b, voo: v, parte: q }; }
    return null;
  }
  function blocoAtivo() {
    if (!E.sel) return blocos()[0] || null;
    if (E.sel.tipo === "bloco") return blocoDe(E.sel.id);
    if (E.sel.tipo === "voo") return vooDe(E.sel.id)?.bloco;
    if (E.sel.tipo === "parte") return parteDe(E.sel.id)?.bloco;
    if (E.sel.tipo === "pedido") return pedidoDe(E.sel.id)?.bloco;
    if (E.sel.tipo === "executada") return executadaDe(E.sel.id)?.bloco;
    return blocos()[0] || null;
  }
  const nomeBloco = (b) => `${dois(b.numero)} - ${b.nome || "Bloco"}`;
  function nomeVoo(b, v) {
    const pai = b.voos.includes(v) ? null : b.voos.find((x) => x.partes?.lista.includes(v));
    if (pai) {                                                       // parte: 01.03.01_TST - … - Parte 01
      const pre = `${dois(b.numero)}.${dois(pai.numero)}`;
      return `${pre}.${dois(v.numero)}${nomeVoo(b, pai).slice(pre.length)} - Parte ${dois(v.numero)}`;
    }
    let pre = `${dois(b.numero)}.${dois(v.numero)}`;
    if ((E.projeto.codigo || "").trim()) pre += `_${E.projeto.codigo.trim()}`;
    return [pre, v.distrito, v.concelho, v.descricao].map((t) => (t || "").trim()).filter(Boolean).join(" - ");
  }
  function mudar(fn) {
    E.hist.push(JSON.stringify(E.projeto));
    if (E.hist.length > 80) E.hist.shift();
    E.refazer = [];
    fn();
    sujar();
  }
  function sujar() { E.sujo = true; E.porGuardar = true; atualizarTudo(); }
  function desfazer(para, de) {
    if (!de.length || E.desenho) return;
    para.push(JSON.stringify(E.projeto));
    const novo = JSON.parse(de.pop());
    novo.revisao = E.projeto.revisao;                                // a revisão é do servidor, não se desfaz
    for (const b of novo.blocos) {                                   // as pastas já criadas também não
      const ab = blocoDe(b.id);
      if (ab) { b.pasta = ab.pasta; for (const v of b.voos) { const av = ab.voos.find((x) => x.id === v.id); if (av) { v.pasta = av.pasta; pastasPartes(av, v); } } }
    }
    E.projeto = novo;
    if (E.sel && E.sel.tipo !== "zona" && !({ bloco: blocoDe, voo: vooDe, parte: parteDe, pedido: pedidoDe, executada: executadaDe }[E.sel.tipo]?.(E.sel.id))) E.sel = null;
    sujar();
  }

  /* ================================================================ onde passa cada voo (servidor) */
  const paisAtual = () => E.projeto?.pais || "PT";
  // nomes dos limites: concelhos e distritos em Portugal; municípios e UF no Brasil
  const termos = () => (paisAtual() === "BR" ? { Conc: IDIOMA.t("Município"), dist: "UF" } : { Conc: IDIOMA.t("Concelho"), dist: IDIOMA.t("Distrito") });
  // altura do plano do voo (m acima do solo) e se, a essa altura, o voo entra na zona (passa o limite inferior):
  // true / false (passa por baixo) / null (não se sabe: sem plano, ou limite ao nível do mar)
  const alturaVoo = (v) => { const h = Number(v?.plano?.parametros?.altura); return v?.plano && Number.isFinite(h) && h > 0 ? h : null; };
  function vooNaZona(z, h) {
    if (h == null) return null;
    let inf = z.inferior_m;
    if (inf == null && z.inferior != null) inf = Number(z.inferior) * (z.uom === "FT" ? 0.3048 : 1);
    if (inf == null || !Number.isFinite(inf)) return null;
    if (inf <= 0) return true;
    if (!["AGL", "SFC", "GND"].includes(String(z.ref_inf || "AGL").toUpperCase())) return null;
    return h > inf;
  }
  const alturasZona = (z) => { const u = z.uom === "FT" ? "ft" : "m";
    return z.superior == null && z.inferior != null ? IDIOMA.t("acima de {inferior} {u} {ref}", { inferior: z.inferior, u, ref: z.ref_inf || "" }) : `${z.inferior ?? "?"}–${z.superior ?? "?"} ${u} ${z.ref_sup || ""}`; };                  // país das zonas UAS (e da CAOP, em Portugal)
  const chaveLoc = (v) => JSON.stringify([v.linha, E.projeto.meia_largura, v.tipo || "corredor", paisAtual()]);
  const locDe = (v) => (temGeo(v) ? E.loc.get(chaveLoc(v)) : null);
  async function pedirLoc(v) {
    if (!temGeo(v)) return;
    const chave = chaveLoc(v);
    if (E.loc.has(chave) || E.aPedirLoc.has(chave)) return;
    E.aPedirLoc.add(chave);
    try {
      E.loc.set(chave, await pedir("/api/voos/localizar", { linha: v.linha, meia_largura: E.projeto.meia_largura, tipo: v.tipo || "corredor", pais: paisAtual() }));
      if (E.loc.size > 400) E.loc.delete(E.loc.keys().next().value);
      preencherLocal(v);
      desenharLista(); desenharInfo(); pedirDesenho();
    } catch (e) { console.warn(e); } finally { E.aPedirLoc.delete(chave); }
  }
  let tLoc = 0;
  function pedirLocTodos(atraso = 350) {
    clearTimeout(tLoc);
    tLoc = setTimeout(async () => { for (const b of blocos()) for (const v of b.voos) await pedirLoc(v); }, atraso);
  }
  function preencherLocal(v) {                                       // distrito e concelho da CAOP, se estiverem vazios
    const loc = locDe(v);
    if (!loc || !loc.concelhos.length || v.distrito || v.concelho) return;
    const peso = (x) => x.metros || x.area_m2 || 0;
    const c = loc.concelhos.reduce((a, b) => (peso(b) > peso(a) ? b : a));
    v.distrito = c.distrito; v.concelho = c.concelho;
    E.sujo = true; E.porGuardar = true; desenharCampos(); estadoGravar();
  }
  const curto = (f) => String(f || "").replace(/^União das freguesias d[eoa]s? /i, "").replace(/ \(.*\)$/, "");
  function sugestaoDescricao(v) {
    const loc = locDe(v);
    if (!loc || !loc.inicio) return "";
    const a = curto(loc.inicio.freguesia || loc.inicio.concelho), b = curto(loc.fim.freguesia || loc.fim.concelho);
    return a === b ? a : `${a} a ${b}`;
  }
  function cobreVoo(v, p) {                                          // o pedido fica no corredor (ou dentro da área / da margem)?
    if (!temGeo(v)) return false;
    const lim = E.projeto.meia_largura + 5;
    if (eArea(v)) return p.coords.some((c) => dentro(c, v.linha) || distPontoLinhaM(c, fechado(v.linha)) <= lim);
    return p.coords.some((c) => distPontoLinhaM(c, v.linha) <= lim);
  }
  const pedidosCobertos = (b, v) => b.pedidos.filter((p) => cobreVoo(v, p));
  const coberto = (b, p) => b.voos.some((v) => cobreVoo(v, p));

  /* ================================================================ mapa: mosaicos, limites, zonas */
  const mosaicos = new Map();
  function mosaico(fonte, z, x, y) {
    const n = 2 ** z;
    if (y < 0 || y >= n) return null;
    x = ((x % n) + n) % n;
    const chave = `${fonte}/${z}/${x}/${y}`;
    let m = mosaicos.get(chave);
    if (!m) {
      m = new Image();
      m.onload = () => { m.pronto = true; pedirDesenho(); };
      m.onerror = () => { m.falhou = true; };
      m.src = FONTES[fonte].url(z, x, y);
      mosaicos.set(chave, m);
      if (mosaicos.size > 500) mosaicos.delete(mosaicos.keys().next().value);
    }
    return m;
  }
  function desenharFundo() {
    ctx.fillStyle = "#12161a"; ctx.fillRect(0, 0, W, H);
    const f = FONTES[E.fundo];
    $("#credito").textContent = f ? f.credito : "";
    if (!f) return;
    const z = Math.max(0, Math.min(f.max, Math.round(E.vista.z))), lado = 256 * 2 ** (E.vista.z - z), n = 2 ** z;
    const x0 = E.vista.x * n - W / 2 / lado, y0 = E.vista.y * n - H / 2 / lado;
    for (let ty = Math.floor(y0); ty <= Math.floor(y0 + H / lado); ty++) {
      for (let tx = Math.floor(x0); tx <= Math.floor(x0 + W / lado); tx++) {
        const px = (tx - x0) * lado, py = (ty - y0) * lado, m = mosaico(E.fundo, z, tx, ty);
        if (m && m.pronto) { ctx.drawImage(m, px, py, lado + 0.5, lado + 0.5); continue; }
        for (let s = 1; s <= 4 && z - s >= 0; s++) {                 // enquanto carrega: o mosaico de um nível acima, ampliado
          const pai = mosaicos.get(`${E.fundo}/${z - s}/${(((tx >> s) % 2 ** (z - s)) + 2 ** (z - s)) % 2 ** (z - s)}/${ty >> s}`);
          if (pai && pai.pronto) {
            const t = 256 / 2 ** s;
            ctx.drawImage(pai, (tx - ((tx >> s) << s)) * t, (ty - ((ty >> s) << s)) * t, t, t, px, py, lado + 0.5, lado + 0.5);
            break;
          }
        }
      }
    }
  }
  const caixaVista = () => { const [o, n] = mundo(0, 0), [e, s] = mundo(W, H); return [o, s, e, n]; };

  // limites (CAOP): por nível, o que já veio do servidor e a caixa coberta
  const caop = { distritos: { caixa: null, itens: new Map() }, municipios: { caixa: null, itens: new Map() }, freguesias: { caixa: null, itens: new Map() } };
  let tCaop = 0, caopPais = null;
  function niveisCaop(z = E.vista.z) {                               // o Brasil (IBGE) não tem freguesias
    return z < 8.6 ? ["distritos"] : z < 11.6 || paisAtual() !== "PT" ? ["distritos", "municipios"] : ["municipios", "freguesias"];
  }
  function limparCaop() { for (const c of Object.values(caop)) { c.itens.clear(); c.caixa = null; } caopPais = paisAtual(); }
  function pedirCaop() {
    if (!E.camadas.limites) return;
    if (caopPais !== paisAtual()) limparCaop();
    clearTimeout(tCaop);
    tCaop = setTimeout(async () => {
      const [o, s, e, n] = caixaVista();
      for (const nivel of niveisCaop()) {
        const c = caop[nivel];
        if (c.caixa && o >= c.caixa[0] && s >= c.caixa[1] && e <= c.caixa[2] && n <= c.caixa[3]) continue;
        const fx = (e - o) * 0.4, fy = (n - s) * 0.4, caixa = [o - fx, s - fy, e + fx, n + fy];
        try {
          const r = await pedir(`/api/voos/caop?pais=${paisAtual()}&nivel=${nivel}&bbox=${caixa.map((v) => v.toFixed(5)).join(",")}`);
          if (caopPais !== paisAtual()) return;
          if (r.demasiados) continue;
          for (const f of r.feicoes) if (!c.itens.has(f.codigo)) c.itens.set(f.codigo, f);
          c.caixa = caixa;
          if (c.itens.size > 2500) { c.itens.clear(); c.caixa = null; }
          pedirDesenho();
        } catch (err) { console.warn(err); }
      }
    }, 180);
  }
  function tracarAneis(aneis) {
    ctx.beginPath();
    for (const anel of aneis) {
      anel.forEach((c, i) => { const [x, y] = ecra(c[0], c[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    }
  }
  function rotulo(texto, x, y, tam = 12, cor = "#fff", peso = 600) {
    ctx.font = `${peso} ${tam}px "Segoe UI", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.75)"; ctx.lineJoin = "round";
    ctx.strokeText(texto, x, y); ctx.fillStyle = cor; ctx.fillText(texto, x, y);
  }
  function desenharLimites() {
    if (!E.camadas.limites) return;
    const estilos = { distritos: [3.2, "#ffffff", []], municipios: [2.4, "#ffffff", [10, 5]], freguesias: [1.8, "#ffffff", [5, 5]] };
    const niveis = niveisCaop();
    for (const nivel of [...niveis].reverse()) {
      const [esp, cor, traco] = estilos[nivel];
      ctx.lineJoin = "round";
      for (const f of caop[nivel].itens.values()) {
        tracarAneis(f.aneis);
        ctx.setLineDash([]); ctx.lineWidth = esp + 2; ctx.strokeStyle = "rgba(0,0,0,.55)"; ctx.stroke();
        ctx.setLineDash(traco); ctx.lineWidth = esp; ctx.strokeStyle = cor; ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    const fino = niveis[niveis.length - 1];
    for (const f of caop[fino].itens.values()) {
      const [x, y] = ecra(f.rot[0], f.rot[1]);
      if (x < -50 || y < -20 || x > W + 50 || y > H + 20) continue;
      rotulo(fino === "freguesias" ? curto(f.nome) : f.nome, x, y, fino === "freguesias" ? 11 : 13, fino === "freguesias" ? "#e8eef2" : "#fff", fino === "freguesias" ? 500 : 700);
    }
  }
  let zonasUAS = [];
  // zonas UAS: o servidor manda só as da parte à vista (com folga); pedem-se de novo ao sair dela ou ao mudar de país
  const zonasMem = { pais: null, caixa: null, frzOmitidas: false };
  let tZonas = 0;
  function pedirZonas() {
    clearTimeout(tZonas);
    tZonas = setTimeout(() => {
      const [o, s, e, n] = caixaVista(), c = zonasMem.caixa;
      const faltamFrz = zonasMem.frzOmitidas && e - o <= 2 && n - s <= 2;   // aproximou-se: já cabem as FRZ (servidor: até 4°)
      if (zonasMem.pais === paisAtual() && c && o >= c[0] && s >= c[1] && e <= c[2] && n <= c[3] && !faltamFrz) return;
      carregarZonas();
    }, 250);
  }
  async function carregarZonas() {
    const pais = paisAtual(), [o, s, e, n] = caixaVista(), fx = (e - o) * 0.5, fy = (n - s) * 0.5;
    const caixa = [Math.max(-180, o - fx), Math.max(-85, s - fy), Math.min(180, e + fx), Math.min(85, n + fy)];
    try {
      const r = await pedir(`/api/voos/zonas?pais=${pais}&caixa=${caixa.map((v) => v.toFixed(5)).join(",")}`);
      if (pais !== paisAtual()) return;
      zonasUAS = r.zonas; Object.assign(zonasMem, { pais, caixa, frzOmitidas: !!r.frz_omitidas });
      if (E.base) E.base.zonas = r;
      desenharDadosBase(); pedirDesenho();
    } catch (err) { console.warn(err); }
  }
  function desenharZonas() {
    if (!E.camadas.zonas) return;
    const [o, s, e, n] = caixaVista();
    for (const z of zonasUAS) {
      if (z.caixa[2] < o || z.caixa[0] > e || z.caixa[3] < s || z.caixa[1] > n) continue;
      const sel = E.sel && E.sel.tipo === "zona" && E.sel.id === z.id;
      tracarAneis(z.aneis);
      ctx.fillStyle = `#${z.cor}${sel ? "55" : "2b"}`; ctx.fill("evenodd");
      ctx.lineWidth = sel ? 3 : 1.4; ctx.strokeStyle = `#${z.cor}`; ctx.setLineDash([]); ctx.stroke();
    }
  }

  /* ================================================================ mapa: linhas elétricas (OSM, ficheiro do projeto) */
  let energia = null;                                 // linhas_eletricas_osm.json do projeto aberto (ou null)
  const COR_LINHA = { MAT: "#ff2a2a", AT: "#ff8c00", MT: "#00e5ff", BT: "#c9c9c9" }, LARG_LINHA = { MAT: 3, AT: 2.5, MT: 1.6, BT: 1 };
  const NOME_CLASSE = { MAT: IDIOMA.t("Muito alta tensão"), AT: IDIOMA.t("Alta tensão"), MT: IDIOMA.t("Média tensão"), BT: IDIOMA.t("Baixa tensão") };
  const tensao = (li) => (li.kv != null ? `${dec(li.kv)} kV` : IDIOMA.t("sem tensão no OSM"));
  const linhaDe = (id) => energia?.linhas.find((q) => String(q.id) === String(id));
  async function carregarEnergia() {
    energia = null;
    if (!E.pasta) return;
    try {
      const r = await pedir(`/api/voos/energia?pasta=${encodeURIComponent(E.pasta)}`);
      if (r.existe) {
        for (const li of r.linhas) li.caixa = li.coords.reduce((c, p) => [Math.min(c[0], p[0]), Math.min(c[1], p[1]), Math.max(c[2], p[0]), Math.max(c[3], p[1])], [180, 90, -180, -90]);
        energia = r;
      }
    } catch (err) { console.warn(err); }
    desenharDadosBase(); desenharInfo(); pedirDesenho();
  }
  function desenharEnergia() {
    if (!E.camadas.energia || !energia) return;
    const [o, s, e, n] = caixaVista(), z = E.vista.z;
    ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.setLineDash([]);
    for (const cl of ["BT", "MT", "AT", "MAT"]) {                       // as de mais tensão por cima
      for (const li of energia.linhas) {
        if (li.classe !== cl || li.caixa[2] < o || li.caixa[0] > e || li.caixa[3] < s || li.caixa[1] > n) continue;
        const sel = E.sel?.tipo === "linha" && String(E.sel.id) === String(li.id);
        tracarLinha(li.coords);
        if (sel) { ctx.lineWidth = LARG_LINHA[cl] + 5; ctx.strokeStyle = "rgba(255,255,255,.6)"; ctx.stroke(); }
        ctx.lineWidth = LARG_LINHA[cl]; ctx.strokeStyle = COR_LINHA[cl]; ctx.stroke();
      }
    }
    if (z < 13) return;
    for (const a of energia.apoios) {
      if (a.lon < o || a.lon > e || a.lat < s || a.lat > n || (a.tipo === "poste" && z < 15)) continue;
      const [x, y] = ecra(a.lon, a.lat);
      ctx.fillStyle = a.tipo === "torre" ? "#ff2a2a" : "#00e5ff"; ctx.strokeStyle = "#000"; ctx.lineWidth = 1;
      if (a.tipo === "torre") { ctx.fillRect(x - 3.5, y - 3.5, 7, 7); ctx.strokeRect(x - 3.5, y - 3.5, 7, 7); }
      else { ctx.beginPath(); ctx.arc(x, y, 2.5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); }
    }
  }

  /* ================================================================ mapa: projeto */
  function tracarLinha(linha) {
    ctx.beginPath();
    linha.forEach((c, i) => { const [x, y] = ecra(c[0], c[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  }
  function desenharProjeto() {
    if (!E.projeto) return;
    ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.setLineDash([]);
    const selVoo = E.sel && E.sel.tipo === "voo" ? E.sel.id : null, selPed = E.sel && E.sel.tipo === "pedido" ? E.sel.id : null;
    const ativo = blocoAtivo();
    // anéis de 500 m e 1 km à volta dos pedidos (sempre ao desenhar; ou com a caixa ligada; ou no pedido selecionado)
    for (const b of blocos()) for (const p of b.pedidos) {
      if (!(E.camadas.aneis || E.desenho || p.id === selPed)) continue;
      const c = p.coords[Math.floor(p.coords.length / 2)], [x, y] = ecra(c[0], c[1]), r = 1000 / mPorPx(c[1]);
      if (r < 12 || x < -r || y < -r || x > W + r || y > H + r) continue;
      for (const [raio, txt] of [[r / 2, "500 m"], [r, "1 km"]]) {
        ctx.beginPath(); ctx.arc(x, y, raio, 0, 2 * Math.PI);
        ctx.setLineDash([6, 5]); ctx.lineWidth = 1.2; ctx.strokeStyle = "rgba(255,255,255,.85)"; ctx.stroke();
        if (raio > 40) rotulo(txt, x, y - raio, 10, "#fff", 500);
      }
      ctx.setLineDash([]);
    }
    // corredor do voo selecionado (e do que se está a desenhar)
    const corredor = (linha) => {
      if (linha.length < 2) return;
      const larg = (2 * E.projeto.meia_largura) / mPorPx(linha[0][1]);
      if (larg < 3) return;
      tracarLinha(linha); ctx.lineWidth = larg; ctx.strokeStyle = "rgba(242,194,0,.22)"; ctx.stroke();
    };
    if (selVoo) { const v = vooDe(selVoo).voo; corredor(eArea(v) ? fechado(v.linha) : v.linha); }
    if (E.desenho && E.desenho.tipo === "corredor") corredor(E.desenho.pts);
    // pedidos do cliente
    for (const b of blocos()) for (const p of b.pedidos) {
      const sel = p.id === selPed, cor = coberto(b, p) ? "#58d17a" : "#ff3b3b";
      if (p.coords.length > 1) {
        tracarLinha(p.coords); ctx.lineWidth = sel ? 9 : 7; ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.stroke();
        ctx.lineWidth = sel ? 6 : 4; ctx.strokeStyle = cor; ctx.stroke();
      }
      const [x, y] = ecra(...p.coords[Math.floor(p.coords.length / 2)]);
      if (p.coords.length === 1 || E.vista.z < 13.5) {
        ctx.beginPath(); ctx.arc(x, y, sel ? 7 : 5, 0, 2 * Math.PI); ctx.fillStyle = cor; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = "#fff"; ctx.stroke();
      }
      if (E.vista.z >= 12.5 || sel) rotulo(p.nome, x, y - 14, 11, "#ffd9d9", 600);
    }
    // voos
    for (const b of blocos()) for (const v of b.voos) {
      if (!temGeo(v) || (E.desenho && E.desenho.vooId === v.id)) continue;
      const sel = v.id === selVoo, area = eArea(v);
      tracarLinha(area ? fechado(v.linha) : v.linha);
      const ev = estadoVoado(v);                                     // "sim", "parte" ou ""
      if (area) { ctx.fillStyle = ev === "sim" ? (sel ? "rgba(46,204,113,.32)" : "rgba(46,204,113,.2)") : sel ? "rgba(255,228,92,.22)" : "rgba(242,194,0,.12)"; ctx.fill(); }
      ctx.lineWidth = sel ? 7 : 5; ctx.strokeStyle = "rgba(0,0,0,.6)"; ctx.stroke();
      ctx.lineWidth = sel ? 4 : 2.6; ctx.strokeStyle = ev === "sim" ? (sel ? "#8dffb5" : COR_VOADO) : sel ? "#ffe45c" : b === ativo ? "#f2c200" : "#c9a600";
      if (E.sel?.tipo === "parte" && v.partes?.lista.some((q) => q.id === E.sel.id)) ctx.strokeStyle = "rgba(242,194,0,.45)";   // o pai fica ténue
      ctx.stroke();
      if (ev === "parte") for (const q of v.partes.lista) {           // as partes já voadas, a verde por cima do voo
        if (q.estado !== "voado" || !temGeo(q)) continue;
        tracarLinha(eArea(q) ? fechado(q.linha) : q.linha);
        if (eArea(q)) { ctx.fillStyle = "rgba(46,204,113,.2)"; ctx.fill(); }
        ctx.setLineDash([8, 5]); ctx.lineWidth = 2.6; ctx.strokeStyle = COR_VOADO; ctx.stroke(); ctx.setLineDash([]);
      }
      const meio = area ? centro(v.linha) : v.linha[Math.floor(v.linha.length / 2)], [x, y] = ecra(meio[0], meio[1]);
      if (x > -40 && y > -20 && x < W + 40 && y < H + 20 && (E.vista.z >= 10.5 || sel || emFoto))
        rotulo(`${dois(b.numero)}.${dois(v.numero)}`, x, y - 13, 12, ev === "sim" ? "#8dffb5" : "#ffe45c", 700);
    }
    // linhas executadas (o que já se voou, desenhado à mão)
    for (const b of blocos()) for (const ex of b.executadas || []) {
      const sel = E.sel?.tipo === "executada" && E.sel.id === ex.id;
      tracarLinha(ex.linha); ctx.lineWidth = sel ? 7 : 5; ctx.strokeStyle = "rgba(0,0,0,.65)"; ctx.stroke();
      ctx.lineWidth = sel ? 4 : 2.4; ctx.strokeStyle = sel ? "#bff6ff" : COR_EXECUTADA; ctx.stroke();
      if (E.vista.z >= 13 || sel) {
        const m = ex.linha[Math.floor(ex.linha.length / 2)], [x, y] = ecra(m[0], m[1]);
        rotulo(`✓ ${ex.nome || dataCurta(ex.data) || "executada"}`, x, y + 14, 11, COR_EXECUTADA, 700);
      }
    }
    // partes do voo selecionado (ou da parte selecionada), ou a pré-visualização do diálogo de partir
    const vp = partir?.partes ? null : E.sel?.tipo === "voo" ? vooDe(E.sel.id) : E.sel?.tipo === "parte" ? parteDe(E.sel.id) : null;
    const mostrar = partir?.partes ? partir.partes.map((q, i) => ({ ...q, numero: i + 1 })) : vp?.voo.partes?.lista || [];
    const pre = partir?.partes ? (() => { const r = vooDe(partir.vooId); return r ? `${dois(r.bloco.numero)}.${dois(r.voo.numero)}` : ""; })()
      : vp ? `${dois(vp.bloco.numero)}.${dois(vp.voo.numero)}` : "";
    mostrar.forEach((q, i) => {
      const sel = E.sel?.tipo === "parte" && E.sel.id === q.id, area = eArea(q), cor = q.estado === "voado" ? COR_VOADO : corParte(i);
      tracarLinha(area ? fechado(q.linha) : q.linha);
      if (area) { ctx.fillStyle = cor + (sel ? "44" : "22"); ctx.fill(); }
      ctx.setLineDash([]); ctx.lineWidth = sel ? 6 : 4.5; ctx.strokeStyle = "rgba(0,0,0,.55)"; ctx.stroke();
      ctx.setLineDash([9, 6]); ctx.lineWidth = sel ? 3.4 : 2.2; ctx.strokeStyle = cor; ctx.stroke(); ctx.setLineDash([]);
      const meio = area ? centro(q.linha) : q.linha[Math.floor(q.linha.length / 2)], [x, y] = ecra(meio[0], meio[1]);
      rotulo(`${pre}.${dois(q.numero)}`, x, y + 14, 11, cor, 700);
    });
    // vértices do voo selecionado (para editar)
    if (selVoo && !E.desenho) {
      const vs = vooDe(selVoo).voo, l = vs.linha, area = eArea(vs);
      (area ? fechado(l) : l).forEach((c, i, a) => {
        if (i && !emFoto) { const [mx, my] = ecra((c[0] + a[i - 1][0]) / 2, (c[1] + a[i - 1][1]) / 2), q = E.vertice && E.vertice.meio && E.vertice.i === i;
                 ctx.beginPath(); ctx.arc(mx, my, q ? 5 : 3.5, 0, 2 * Math.PI); ctx.fillStyle = q ? "#fff" : "rgba(255,255,255,.75)"; ctx.fill();
                 ctx.lineWidth = 1; ctx.strokeStyle = "#1c2126"; ctx.stroke(); }
      });
      l.forEach((c, i) => {
        const [x, y] = ecra(c[0], c[1]), q = E.vertice && !E.vertice.meio && E.vertice.i === i;
        ctx.beginPath(); ctx.arc(x, y, q ? 7.5 : 5.5, 0, 2 * Math.PI);
        ctx.fillStyle = area ? "#ffe45c" : i === 0 ? "#7fd18b" : i === l.length - 1 ? "#ff8a8a" : "#ffe45c"; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = "#1c2126"; ctx.stroke();
      });
    }
    // eixo (ou área) a ser desenhado; ou a reta de dividir
    if (E.desenho?.tipo === "dividir") desenharCorte();
    else if (E.desenho) {
      const d = E.desenho, pts = d.pts, r = E.rato ? mundo(E.rato[0], E.rato[1]) : null;
      let com = r ? [...pts, r] : pts;
      if (d.tipo === "retangulo" && pts.length === 2 && r) com = retangulo(pts[0], pts[1], r);
      const area = d.tipo !== "corredor" && d.tipo !== "executada" && com.length > 2;
      if (com.length > 1) {
        tracarLinha(area ? fechado(com) : com);
        if (area) { ctx.fillStyle = "rgba(255,228,92,.18)"; ctx.fill(); }
        ctx.lineWidth = 5; ctx.strokeStyle = "rgba(0,0,0,.6)"; ctx.stroke();
        ctx.lineWidth = 2.6; ctx.strokeStyle = d.tipo === "executada" ? COR_EXECUTADA : "#ffe45c"; ctx.setLineDash([]); ctx.stroke();
      }
      for (const c of pts) { const [x, y] = ecra(c[0], c[1]); ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 2 * Math.PI); ctx.fillStyle = "#ffe45c"; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = "#1c2126"; ctx.stroke(); }
      if (E.rato && d.tipo !== "corredor" && d.tipo !== "executada") { if (area) rotulo(ha(areaM2(com)), E.rato[0] + 14, E.rato[1] - 16, 13, "#fff", 700); }
      else if (E.rato && com.length > 1) {
        const total = comprimento(com), max = E.projeto.max_m;
        rotulo(metros(total) + (max && total > max ? "  " + IDIOMA.t("(acima do máximo)") : ""), E.rato[0] + 14, E.rato[1] - 16, 13, max && total > max ? "#ff8a8a" : "#fff", 700);
      }
    }
  }
  function desenharMarcaEncaixe() {                                  // quadrado num vértice, × num lado
    if (!E.encaixe || emFoto) return;
    const [x, y] = E.encaixe.pt;
    ctx.setLineDash([]); ctx.lineWidth = 2; ctx.strokeStyle = "#00e5ff";
    ctx.beginPath();
    if (E.encaixe.tipo === "vertice") ctx.rect(x - 6, y - 6, 12, 12);
    else { ctx.moveTo(x - 6, y - 6); ctx.lineTo(x + 6, y + 6); ctx.moveTo(x + 6, y - 6); ctx.lineTo(x - 6, y + 6); }
    ctx.stroke();
  }
  // dividir: a reta pelos dois cliques (prolongada até à borda) e os pedaços que saem, com as cores das partes
  function pedacosCorte(a, b) {
    const r = vooDe(E.desenho.alvo);
    if (!r || !a || !b || dist(a, b) < 0.05) return [];
    return eArea(r.voo) ? VOOS_GEO.cortarPoligono(r.voo.linha, a, b) : VOOS_GEO.cortarEixo(r.voo.linha, a, b);
  }
  function desenharCorte() {
    const d = E.desenho, a = d.pts[0], b = d.pts[1] || (E.rato ? mundo(E.rato[0], E.rato[1]) : null);
    const r = vooDe(d.alvo), pedacos = a && b ? pedacosCorte(a, b) : [];
    if (r && pedacos.length > 1) pedacos.forEach((l, i) => {
      const area = eArea(r.voo);
      tracarLinha(area ? fechado(l) : l);
      if (area) { ctx.fillStyle = corParte(i) + "40"; ctx.fill(); }
      ctx.setLineDash([]); ctx.lineWidth = area ? 2.5 : 5; ctx.strokeStyle = corParte(i); ctx.stroke();
    });
    if (a && b) {
      const s = VOOS_GEO.retaNaCaixa(ecra(a[0], a[1]), ecra(b[0], b[1]), 0, 0, W, H);
      if (s) {
        ctx.beginPath(); ctx.moveTo(s[0][0], s[0][1]); ctx.lineTo(s[1][0], s[1][1]);
        ctx.setLineDash([]); ctx.lineWidth = 4; ctx.strokeStyle = "rgba(0,0,0,.6)"; ctx.stroke();
        ctx.setLineDash([10, 6]); ctx.lineWidth = 2; ctx.strokeStyle = "#ff5c5c"; ctx.stroke(); ctx.setLineDash([]);
      }
      if (E.rato) rotulo(pedacos.length > 1 ? IDIOMA.t("{n} pedaços", { n: pedacos.length }) : IDIOMA.t("A reta não atravessa o voo"), E.rato[0] + 14, E.rato[1] - 16, 13, pedacos.length > 1 ? "#fff" : "#ff8a8a", 700);
    }
    for (const c of d.pts) { const [x, y] = ecra(c[0], c[1]); ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 2 * Math.PI); ctx.fillStyle = "#ff5c5c"; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = "#1c2126"; ctx.stroke(); }
  }
  let aDesenhar = false;
  function pedirDesenho() {
    if (aDesenhar) return;
    aDesenhar = true;
    requestAnimationFrame(() => {
      aDesenhar = false;
      const dpr = window.devicePixelRatio || 1, r = cv.getBoundingClientRect();
      W = r.width; H = r.height;
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      desenharFundo(); desenharZonas(); desenharEnergia(); desenharLimites(); desenharProjeto(); desenharMarcaEncaixe();
      if (E.modo === "plano" && ganchos.porCima) ganchos.porCima(ctx);
      // escala
      const mpp = mPorPx(yLat(E.vista.y)), alvo = mpp * 110, pot = 10 ** Math.floor(Math.log10(alvo));
      const bonito = [1, 2, 5, 10].map((k) => k * pot).filter((v) => v <= alvo).pop();
      $("#escala").style.width = `${bonito / mpp}px`; $("#escala-txt").textContent = metros(bonito);
      pedirCaop(); pedirZonas();
    });
  }
  function enquadrar(pontos) {
    if (!pontos.length) return;
    const xs = pontos.map((p) => lonX(p[0])), ys = pontos.map((p) => latY(p[1]));
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const z = Math.log2(Math.min((W * 0.8) / Math.max(x1 - x0, 1e-9), (H * 0.7) / Math.max(y1 - y0, 1e-9)) / 256);
    E.vista = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: Math.max(4, Math.min(18, z)) };
    pedirDesenho();
  }
  const pontosDe = (lista) => lista.flatMap((b) => [...b.voos.flatMap((v) => v.linha), ...b.pedidos.flatMap((p) => p.coords)]);
  function zoom(fator, px = W / 2, py = H / 2) {
    const antes = mundo(px, py);
    E.vista.z = Math.max(3, Math.min(20, E.vista.z + fator));
    const s = escalaPx();
    E.vista.x = lonX(antes[0]) - (px - W / 2) / s; E.vista.y = latY(antes[1]) - (py - H / 2) / s;
    pedirDesenho();
  }

  /* ================================================================ mapa: rato e teclado */
  // encaixe: vértices e lados dos voos e dos pedidos à vista (em píxeis); sem o vértice que se arrasta nem os lados dele
  function alvosEncaixe(sem) {
    const vertices = [], lados = [], m = 40, ve = (p) => p[0] > -m && p[1] > -m && p[0] < W + m && p[1] < H + m;
    const juntar = (linha, fechada, saltar = -1) => {
      const e = linha.map((c) => ecra(c[0], c[1])), n = e.length;
      e.forEach((p, i) => { if (i !== saltar && ve(p)) vertices.push(p); });
      for (let i = 1; i < n + (fechada && n > 2 ? 1 : 0); i++) {
        const a = e[i - 1], b = e[i % n];
        if (saltar >= 0 && (i - 1 === saltar || i % n === saltar)) continue;
        if (Math.max(a[0], b[0]) > -m && Math.min(a[0], b[0]) < W + m && Math.max(a[1], b[1]) > -m && Math.min(a[1], b[1]) < H + m) lados.push([a, b]);
      }
    };
    for (const b of blocos()) {
      for (const v of b.voos) if (temGeo(v)) juntar(v.linha, eArea(v), sem && sem.vooId === v.id ? sem.i : -1);
      for (const p of b.pedidos) juntar(p.coords, false);
    }
    if (E.desenho && E.desenho.tipo !== "dividir") juntar(E.desenho.pts, false);
    return { vertices, lados };
  }
  function pontoRato(px, py, e, sem) {                               // o ponto do rato, encaixado se for caso disso
    E.encaixe = E.camadas.encaixe && !e?.altKey ? VOOS_GEO.encaixar([px, py], alvosEncaixe(sem), 10) : null;
    return E.encaixe ? E.encaixe.pt : [px, py];
  }
  function procurarVertice(px, py) {                                 // no voo selecionado
    if (!E.sel || E.sel.tipo !== "voo" || E.desenho || E.modo === "plano") return null;
    const v = vooDe(E.sel.id).voo, l = v.linha, a = eArea(v) ? fechado(l) : l;
    for (let i = 0; i < l.length; i++) { const [x, y] = ecra(l[i][0], l[i][1]); if (Math.hypot(px - x, py - y) <= 9) return { i, meio: false }; }
    for (let i = 1; i < a.length; i++) { const [x, y] = ecra((a[i][0] + a[i - 1][0]) / 2, (a[i][1] + a[i - 1][1]) / 2); if (Math.hypot(px - x, py - y) <= 7) return { i, meio: true }; }
    return null;
  }
  function procurar(px, py) {                                        // o que está debaixo do rato
    let melhor = null;
    for (const b of blocos()) for (const v of b.voos) { const d = distEcraLinha(px, py, eArea(v) ? fechado(v.linha) : v.linha).d; if (d <= 7 && (!melhor || d < melhor.d)) melhor = { tipo: "voo", id: v.id, d }; }
    if (melhor) return melhor;
    for (const b of blocos()) for (const p of b.pedidos) {
      const [x, y] = ecra(...p.coords[Math.floor(p.coords.length / 2)]);
      const d = Math.min(distEcraLinha(px, py, p.coords).d, Math.hypot(px - x, py - y) - 3);
      if (d <= 8 && (!melhor || d < melhor.d)) melhor = { tipo: "pedido", id: p.id, d };
    }
    if (melhor) return melhor;
    for (const b of blocos()) for (const ex of b.executadas || []) { const d = distEcraLinha(px, py, ex.linha).d; if (d <= 6 && (!melhor || d < melhor.d)) melhor = { tipo: "executada", id: ex.id, d }; }
    if (melhor) return melhor;
    if (E.camadas.energia && energia) {
      const [o, s, e, n] = caixaVista();
      for (const li of energia.linhas) {
        if (li.caixa[2] < o || li.caixa[0] > e || li.caixa[3] < s || li.caixa[1] > n) continue;
        const d = distEcraLinha(px, py, li.coords).d;
        if (d <= 6 && (!melhor || d < melhor.d)) melhor = { tipo: "linha", id: li.id, d };
      }
      if (melhor) return melhor;
    }
    const aqui = mundo(px, py);                                      // dentro de uma área
    for (const b of blocos()) for (const v of b.voos) if (eArea(v) && temGeo(v) && dentro(aqui, v.linha)) return { tipo: "voo", id: v.id };
    if (E.camadas.zonas) {
      const p = mundo(px, py);
      const z = zonasUAS.filter((q) => p[0] >= q.caixa[0] && p[0] <= q.caixa[2] && p[1] >= q.caixa[1] && p[1] <= q.caixa[3] && dentro(p, q.aneis[0]))
        .sort((a, b) => (a.caixa[2] - a.caixa[0]) - (b.caixa[2] - b.caixa[0]))[0];
      if (z) return { tipo: "zona", id: z.id };
    }
    return null;
  }
  let arrasto = null;                                                // { x, y, moveu, vertice, antes }
  cv.addEventListener("mousedown", (e) => {
    if (e.button === 2) return;
    const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    if (E.modo === "plano" && ganchos.rato?.("down", px, py, e)) { arrasto = { gancho: true }; return; }
    arrasto = { x: px, y: py, moveu: false, vertice: e.button === 0 ? procurarVertice(px, py) : null, vx: E.vista.x, vy: E.vista.y };
    if (arrasto.vertice) {                                           // arrastar um vértice (ou criar um a meio do segmento)
      const { voo } = vooDe(E.sel.id);
      arrasto.antes = JSON.stringify(E.projeto);
      if (arrasto.vertice.meio) { voo.linha.splice(arrasto.vertice.i, 0, mundo(px, py).map((v) => +v.toFixed(7))); arrasto.vertice = { i: arrasto.vertice.i, meio: false }; arrasto.moveu = true; }
    }
  });
  window.addEventListener("mousemove", (e) => {
    const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    const noMapa = e.target === cv;
    E.rato = noMapa || arrasto ? [px, py] : null;
    if (!arrasto?.vertice) E.encaixe = null;
    if (E.desenho && noMapa && !arrasto) E.rato = pontoRato(px, py, e);
    if (arrasto?.gancho) { ganchos.rato("move", px, py, e); pedirDesenho(); return; }
    if (E.modo === "plano" && noMapa && !arrasto && ganchos.rato?.("hover", px, py, e)) { pedirDesenho(); return; }
    if (arrasto) {
      if (!arrasto.moveu && Math.hypot(px - arrasto.x, py - arrasto.y) > 4) arrasto.moveu = true;
      if (arrasto.moveu) {
        if (arrasto.vertice) {
          const [qx, qy] = pontoRato(px, py, e, { vooId: E.sel.id, i: arrasto.vertice.i });
          vooDe(E.sel.id).voo.linha[arrasto.vertice.i] = mundo(qx, qy).map((v) => +v.toFixed(7)); desenharInfo(true);
        }
        else { E.vista.x = arrasto.vx - (px - arrasto.x) / escalaPx(); E.vista.y = arrasto.vy - (py - arrasto.y) / escalaPx(); cv.classList.add("arrastar"); }
      }
    } else if (noMapa) {
      const v = procurarVertice(px, py);
      if (JSON.stringify(v) !== JSON.stringify(E.vertice)) E.vertice = v;
      cv.style.cursor = v ? "move" : E.desenho ? "" : procurar(px, py) ? "pointer" : "";
    }
    if (noMapa) { const [lon, lat] = mundo(px, py); $("#cursor-txt").textContent = `${lat.toFixed(6)}, ${lon.toFixed(6)}`; }
    if (arrasto || E.desenho || noMapa) pedirDesenho();
  });
  window.addEventListener("mouseup", (e) => {
    if (!arrasto) return;
    const a = arrasto; arrasto = null; cv.classList.remove("arrastar");
    const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    if (a.gancho) { ganchos.rato("up", px, py, e); pedirDesenho(); return; }
    if (a.vertice) {
      E.encaixe = null; pedirDesenho();
      if (a.moveu) { E.hist.push(a.antes); E.refazer = []; sujar(); pedirLocTodos(); }
      return;
    }
    if (a.moveu || e.button !== 0) return;
    if (E.desenho) { const [qx, qy] = pontoRato(px, py, e); cliqueDesenho(qx, qy); return; }
    const alvo = procurar(px, py);
    selecionar(alvo ? { tipo: alvo.tipo, id: alvo.id } : null);
  });
  cv.addEventListener("dblclick", (e) => { if (E.desenho && E.desenho.tipo !== "retangulo" && E.desenho.tipo !== "dividir") { e.preventDefault(); E.desenho.pts.pop(); terminarDesenho(); } });
  cv.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    if (E.desenho) { terminarDesenho(); return; }
    if (E.modo === "plano") { ganchos.rato?.("menu", px, py, e); pedirDesenho(); return; }
    const v = procurarVertice(px, py);
    if (v && !v.meio) apagarVertice(v.i);
  });
  cv.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = cv.getBoundingClientRect();
    zoom(-Math.sign(e.deltaY) * (e.ctrlKey ? 0.15 : 0.5), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  cv.addEventListener("mouseleave", () => { if (!arrasto) { E.rato = null; pedirDesenho(); } });
  function apagarVertice(i) {
    const { voo } = vooDe(E.sel.id);
    if (eArea(voo) && voo.linha.length <= 3) { avisar(IDIOMA.t("Uma área precisa de pelo menos três vértices.")); return; }
    if (voo.linha.length <= 2) { avisar(IDIOMA.t("Um eixo precisa de pelo menos dois vértices.")); return; }
    mudar(() => voo.linha.splice(i, 1));
    E.vertice = null; pedirLocTodos();
  }
  // apagar desfaz-se com Ctrl+Z: não pergunta, avisa com o botão Desfazer
  function apagado(texto) { const n = E.hist.length, h = E.hist[n - 1]; window.APAGADO(texto, () => { desfazer(E.refazer, E.hist); pedirLocTodos(); }, () => E.hist.length === n && E.hist[n - 1] === h && !E.desenho); }
  function apagarVoo(b, v) {
    const nome = nomeVoo(b, v);
    mudar(() => { b.voos = b.voos.filter((x) => x !== v); E.sel = null; E.vertice = null; }); selecionar(null);   // primeiro larga-o: o painel não pode desenhar um voo que já não existe
    apagado(IDIOMA.t("Voo “{v}” apagado. As pastas só mudam ao guardar; as que tiverem ficheiros seus ficam.", { v: nome }));
  }
  document.addEventListener("keydown", (e) => {
    const emCampo = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "") || document.querySelector("dialog[open]");
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); gravar(); return; }
    if (emCampo) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); desfazer(E.refazer, E.hist); pedirLocTodos(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); desfazer(E.hist, E.refazer); pedirLocTodos(); return; }
    if (E.desenho) {
      if (e.key === "Escape") { E.desenho = null; ferramenta(); }
      else if (e.key === "Enter") terminarDesenho();
      else if (e.key === "Backspace") { E.desenho.pts.pop(); pedirDesenho(); }
      return;
    }
    if (E.modo === "plano") { if (e.key === "Escape" && !ganchos.rato?.("esc", 0, 0, e)) selecionar(null); return; }
    if (e.key === "Escape") selecionar(null);
    else if (e.key.toLowerCase() === "d" && E.projeto) comecarDesenho();
    else if (e.key.toLowerCase() === "p" && E.projeto) comecarDesenho(null, "fim", "area");
    else if (e.key.toLowerCase() === "r" && E.projeto) comecarDesenho(null, "fim", "retangulo");
    else if (e.key.toLowerCase() === "x" && E.projeto) comecarDividir();
    else if (e.key === "Delete" && E.vertice && !E.vertice.meio) apagarVertice(E.vertice.i);
    else if (e.key === "Delete" && E.sel?.tipo === "voo") { const { bloco, voo } = vooDe(E.sel.id); apagarVoo(bloco, voo); }
    else if (e.key === "Delete" && E.projeto && !E.sel) avisar(IDIOMA.t("Escolha primeiro o voo a apagar."));
  });

  /* ================================================================ desenhar o eixo */
  function dica() {
    const d = $("#dica");
    if (!E.desenho) { d.hidden = true; return; }
    d.hidden = false;
    const n = E.desenho.pts.length, t = E.desenho.tipo;
    d.textContent = t === "dividir" ? `${[IDIOMA.t("Clique no 1.º ponto da reta que divide o voo."), IDIOMA.t("Clique no 2.º ponto (a reta prolonga-se para os dois lados).")][Math.min(n, 1)]} · ${IDIOMA.t("Esc cancela")}`
      : t === "retangulo" ? `${[IDIOMA.t("Clique no 1.º canto do retângulo."), IDIOMA.t("Clique no 2.º canto (fica um lado)."), IDIOMA.t("Clique para dar a largura.")][Math.min(n, 2)]} · ${IDIOMA.t("Esc cancela")}`
      : t === "area" ? (n < 3 ? IDIOMA.t("Clique para marcar os vértices da área (pelo menos três). Arraste para mover o mapa.")
        : IDIOMA.t("Enter, duplo clique, botão direito ou clique no 1.º vértice para fechar · Retrocesso tira o último · Esc cancela"))
      : t === "executada" ? (n < 2 ? IDIOMA.t("Linha executada: clique por cima do que já voou (basta atravessar os voos). Arraste para mover o mapa.")
        : IDIOMA.t("Enter, duplo clique ou botão direito para terminar · Retrocesso tira o último vértice · Esc cancela"))
      : n < 2 ? IDIOMA.t("Clique para marcar os vértices do eixo. Arraste para mover o mapa.")
      : IDIOMA.t("Enter, duplo clique ou botão direito para terminar · Retrocesso tira o último vértice · Esc cancela");
  }
  function cliqueDesenho(px, py) {
    const d = E.desenho;
    if (d.tipo === "dividir") {
      d.pts.push(mundo(px, py).map((v) => +v.toFixed(7)));
      if (d.pts.length === 2) dividirVoo(); else { dica(); pedirDesenho(); }
      return;
    }
    if (d.tipo === "area" && d.pts.length >= 3) {                    // clique no 1.º vértice fecha a área
      const [x, y] = ecra(d.pts[0][0], d.pts[0][1]);
      if (Math.hypot(px - x, py - y) <= 9) { terminarDesenho(); return; }
    }
    d.pts.push(mundo(px, py).map((v) => +v.toFixed(7)));
    if (d.tipo === "retangulo" && d.pts.length === 3) { terminarDesenho(); return; }
    dica(); pedirDesenho();
  }
  function ferramenta() {
    const t = E.desenho?.tipo;
    $("#f-mover").classList.toggle("ativo", !E.desenho);
    $("#f-desenhar").classList.toggle("ativo", t === "corredor");
    $("#f-poligono").classList.toggle("ativo", t === "area");
    $("#f-retangulo").classList.toggle("ativo", t === "retangulo");
    $("#f-dividir").classList.toggle("ativo", t === "dividir");
    if (!E.desenho) E.encaixe = null;
    cv.classList.toggle("desenhar", !!E.desenho);
    dica(); pedirDesenho();
  }
  function comecarDesenho(vooId = null, lado = "fim", tipo = "corredor") {
    if (!E.projeto) return;
    let b = vooId ? vooDe(vooId).bloco : blocoAtivo();
    if (!b) { avisar(IDIOMA.t("Crie primeiro um bloco (por exemplo \"Braga\").")); return; }
    let pts = [];
    if (vooId) { pts = vooDe(vooId).voo.linha.map((c) => [...c]); if (lado === "inicio") pts.reverse(); }
    E.desenho = { blocoId: b.id, vooId, lado, pts, tipo };
    ferramenta();
  }
  function comecarDividir() {
    const r = E.sel?.tipo === "voo" ? vooDe(E.sel.id) : null;
    if (!r) { avisar(E.sel?.tipo === "parte" ? IDIOMA.t("As partes não se dividem: divida o voo (e parta-o de novo).") : IDIOMA.t("Selecione primeiro o voo a dividir.")); return; }
    if (!temGeo(r.voo)) { avisar(IDIOMA.t("O voo ainda não tem geometria para dividir.")); return; }
    E.desenho = { tipo: "dividir", alvo: r.voo.id, blocoId: r.bloco.id, pts: [] };
    ferramenta();
  }
  // divide o voo pela reta: o voo fica com o maior pedaço (área) ou o 1.º troço (eixo); os outros passam a voos novos
  function dividirVoo() {
    const d = E.desenho, r = d && vooDe(d.alvo);
    if (!r) { E.desenho = null; ferramenta(); return; }
    const pedacos = pedacosCorte(d.pts[0], d.pts[1]);
    if (pedacos.length < 2) { d.pts.pop(); avisar(IDIOMA.t("A reta não divide o voo: tem de o atravessar.")); dica(); pedirDesenho(); return; }
    E.desenho = null;
    const { bloco: b, voo: v } = r;
    const base = (v.descricao || "").replace(/\s*\(\d+\)$/, "").trim();
    const usados = b.voos.map((x) => (x.descricao || "").trim()).filter((t) => t.replace(/\s*\(\d+\)$/, "").trim() === base)
      .map((t) => +(t.match(/\((\d+)\)$/)?.[1] || 1));
    let suf = Math.max(1, ...usados);
    mudar(() => {
      v.linha = pedacos[0];
      let numero = Math.max(0, ...b.voos.map((x) => x.numero));
      for (const linha of pedacos.slice(1)) {
        const novo = { id: id8(), numero: ++numero, tipo: v.tipo || "corredor", distrito: v.distrito, concelho: v.concelho,
                       descricao: `${base} (${++suf})`.trim(), estado: "planeado", notas: "", linha, pasta: "" };
        if (v.plano) novo.plano = { parametros: JSON.parse(JSON.stringify(v.plano.parametros || {})), descolagem: null, gcps: [], exportado_em: null };
        b.voos.push(novo);
      }
    });
    ferramenta(); atualizarTudo(); pedirLocTodos(50);
    avisar(eArea(v) ? IDIOMA.t("Voo dividido em {n}: ficou com o maior pedaço; os outros são voos novos no fim do bloco.", { n: pedacos.length })
      : IDIOMA.t("Voo dividido em {n}: ficou com o 1.º troço; os outros são voos novos no fim do bloco.", { n: pedacos.length }), "ok");
  }
  function terminarDesenho() {
    const d = E.desenho;
    if (!d) return;
    if (d.tipo === "dividir") { if (d.pts.length === 2) dividirVoo(); else { E.desenho = null; ferramenta(); } return; }
    if (d.tipo === "executada") { terminarExecutada(); return; }
    const area = d.tipo !== "corredor";
    if (d.pts.length < (area ? 3 : 2)) { avisar(area ? IDIOMA.t("A área precisa de pelo menos três vértices.") : IDIOMA.t("O eixo precisa de pelo menos dois vértices.")); return; }
    let pts = d.pts.filter((p, i) => !i || dist(p, d.pts[i - 1]) > 0.05);
    if (d.tipo === "retangulo") pts = retangulo(d.pts[0], d.pts[1], d.pts[2]);
    if (area && pts.length > 3 && dist(pts[0], pts[pts.length - 1]) <= 0.05) pts.pop();
    if (area && (pts.length < 3 || areaM2(pts) < 1)) {
      if (d.tipo === "retangulo") d.pts.pop();
      avisar(d.tipo === "retangulo" ? IDIOMA.t("O retângulo não tem largura: clique mais longe do 1.º lado.") : IDIOMA.t("A área é pequena demais ou tem os vértices alinhados."));
      dica(); pedirDesenho(); return;
    }
    if (d.lado === "inicio") pts.reverse();
    E.desenho = null;
    let id = d.vooId;
    mudar(() => {
      if (id) vooDe(id).voo.linha = pts;
      else {
        const b = blocoDe(d.blocoId);
        id = id8();
        b.voos.push({ id, numero: Math.max(0, ...b.voos.map((v) => v.numero)) + 1, tipo: area ? "area" : "corredor", distrito: "", concelho: "", descricao: "", estado: "planeado", notas: "", linha: pts, pasta: "" });
      }
    });
    E.sel = { tipo: "voo", id };
    ferramenta(); atualizarTudo(); pedirLocTodos(50);
  }

  /* ================================================================ voos já voados: estado e linhas executadas */
  // "sim" (voado, ou todas as partes voadas), "parte" (só algumas partes) ou ""
  function estadoVoado(v) {
    if (v.estado === "voado") return "sim";
    const l = v.partes?.lista || [], n = l.filter((q) => q.estado === "voado").length;
    return l.length && n === l.length ? "sim" : n ? "parte" : "";
  }
  const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`; };
  const dataCurta = (iso) => (iso ? iso.split("-").reverse().join("/") : "");
  function executadaDe(id) { for (const b of blocos()) { const ex = (b.executadas || []).find((x) => x.id === id); if (ex) return { bloco: b, ex }; } return null; }
  function comecarExecutada(blocoId) {
    const b = blocoDe(blocoId) || blocoAtivo();
    if (!b) { avisar(IDIOMA.t("Crie primeiro um bloco.")); return; }
    E.desenho = { blocoId: b.id, vooId: null, lado: "fim", pts: [], tipo: "executada" };
    ferramenta();
  }
  // voos (ou partes) do bloco, ainda por voar, que as linhas atravessam ou acompanham: [{ id, parte, rotulo, motivo }]
  function voosNasLinhas(b, linhas) {
    const alvos = [], info = new Map();
    for (const v of b.voos) {
      const base = `${dois(b.numero)}.${dois(v.numero)}`, desc = v.descricao || v.concelho || "";
      if (v.partes?.lista?.length) {
        for (const q of v.partes.lista) if (q.estado !== "voado" && temGeo(q)) {
          alvos.push({ id: q.id, geo: q.linha, area: eArea(q) });
          info.set(q.id, { parte: true, rotulo: `${base}.${dois(q.numero)}`, desc: `${desc ? desc + " · " : ""}parte ${q.numero}` });
        }
      } else if (v.estado !== "voado" && temGeo(v)) {
        alvos.push({ id: v.id, geo: v.linha, area: eArea(v) });
        info.set(v.id, { parte: false, rotulo: base, desc });
      }
    }
    return VOOS_GEO.voosExecutados(alvos, linhas, E.projeto.meia_largura || 50).map((r) => ({ ...r, ...info.get(r.id) }));
  }
  let voados = null;                                                 // { blocoId, lista } do diálogo
  function abrirVoados(b, linhas, origem) {
    const lista = voosNasLinhas(b, linhas);
    if (!lista.length) { avisar(IDIOMA.t("A linha não atravessa nenhum voo por voar deste bloco."), "", 5000); return; }
    voados = { blocoId: b.id, lista };
    const motivo = (r) => (r.motivo === "acompanha" ? IDIOMA.t("acompanha {p} %", { p: Math.round(r.fracao * 100) }) : r.motivo === "dentro" ? IDIOMA.t("dentro da área") : IDIOMA.t("atravessa"));
    $("#voados-origem").textContent = IDIOMA.t("{origem}: {n} voo(s) por voar. Desmarque os que ainda não foram voados.", { origem, n: lista.length });
    $("#voados-lista").innerHTML = lista.map((r, i) => `<label><input type="checkbox" data-voado="${i}" checked><span><b>${r.rotulo}</b> ${esc(r.desc)}</span><span class="tenue">${motivo(r)}</span></label>`).join("");
    $("#dlg-voados").showModal();
  }
  $("#voados-cancelar").onclick = () => $("#dlg-voados").close();
  $("#voados-marcar").onclick = () => {
    const b = voados && blocoDe(voados.blocoId);
    const ids = new Set(b ? [...document.querySelectorAll("#voados-lista input:checked")].map((c) => voados.lista[+c.dataset.voado].id) : []);
    $("#dlg-voados").close();
    if (!ids.size) return;
    mudar(() => {
      for (const v of b.voos) {
        if (ids.has(v.id)) v.estado = "voado";
        const l = v.partes?.lista || [];
        for (const q of l) if (ids.has(q.id)) q.estado = "voado";
        if (l.length && l.every((q) => q.estado === "voado")) v.estado = "voado";   // todas as partes voadas: o voo também
      }
    });
    atualizarTudo();
    avisar(IDIOMA.t("{n} voo(s) marcado(s) como voado(s).", { n: ids.size }), "ok");
  };
  function terminarExecutada() {
    const d = E.desenho, b = blocoDe(d.blocoId);
    const pts = d.pts.filter((p, i) => !i || dist(p, d.pts[i - 1]) > 0.05);
    if (pts.length < 2) { avisar(IDIOMA.t("A linha precisa de pelo menos dois vértices.")); return; }
    E.desenho = null;
    const id = id8();
    mudar(() => { (b.executadas ||= []).push({ id, nome: "", data: hojeISO(), linha: pts }); });
    E.sel = { tipo: "executada", id }; E.executadasAbertas.add(b.id); E.fechados.delete(b.id);
    ferramenta(); atualizarTudo();
    abrirVoados(b, [pts], IDIOMA.t("Linha executada"));
  }

  /* ================================================================ painel esquerdo */
  function desenharEsquerda() {
    const el = $("#lado-esq");
    if (!E.projeto) {
      const rec = (E.base?.recentes || []).map((r) => `<div class="recente" data-abrir="${esc(r.pasta)}"><div class="txt"><b>${esc(r.nome)}</b><span title="${esc(r.pasta)}">${esc(r.pasta)}</span></div><button class="fantasma mini" data-esquecer="${esc(r.pasta)}" title="${IDIOMA.t("Tirar da lista (não apaga nada)")}">✕</button></div>`).join("");
      el.innerHTML = `<section><h2>${IDIOMA.t("Planos de voo")}</h2>
        <p class="suave">${IDIOMA.t("Importe os pedidos do cliente, desenhe o eixo de cada voo sobre o satélite e o Vértice arruma tudo em pastas (bloco → voo), com os KML para o FlightHub 2 e a lista de autorizações por concelho.")}</p>
        <div class="botoes"><button class="principal" id="btn-novo">${IDIOMA.t("Novo projeto…")}</button><button id="btn-abrir">${IDIOMA.t("Abrir pasta de projeto…")}</button></div></section>
        <section><h2>${IDIOMA.t("Recentes")}</h2>${rec || '<div class="vazio">' + IDIOMA.t("Ainda não há projetos abertos neste computador.") + '</div>'}</section>
        <section><h2>${IDIOMA.t("Dados de base")}</h2><div id="dados-base"></div></section>`;
      desenharDadosBase();
      return;
    }
    const p = E.projeto;
    el.innerHTML = `<section>
        <h2>${IDIOMA.t("Projeto")}<span class="folga"></span><button class="fantasma mini" id="btn-fechar" title="${IDIOMA.t("Fechar o projeto")}">${IDIOMA.t("Fechar")}</button></h2>
        <label class="campo">${IDIOMA.t("Nome")}<input type="text" data-proj="nome" value="${esc(p.nome)}"></label>
        <div class="linha-campos">
          <label class="campo" title="${IDIOMA.t("Entra no nome de cada voo: 01.01_CÓDIGO - ...")}">${IDIOMA.t("Código do cliente")}<input type="text" data-proj="codigo" value="${esc(p.codigo)}" maxlength="20"></label>
          <label class="campo" title="${IDIOMA.t("Meia largura do corredor: usada para ver os concelhos e as zonas UAS em que o voo toca")}">${IDIOMA.t("Corredor: m por lado")}<input type="number" data-proj="meia_largura" value="${p.meia_largura}" min="0" max="2000" step="5"></label>
        </div>
        <div class="linha-campos">
          <label class="campo" title="${IDIOMA.t("Avisa quando o eixo de um voo passa deste comprimento (0 = sem aviso)")}">${IDIOMA.t("Comprimento máximo de um voo (m)")}<input type="number" data-proj="max_m" value="${p.max_m}" min="0" step="100"></label>
          <label class="campo" title="${IDIOMA.t("País das zonas geográficas UAS e dos limites (CAOP em Portugal, municípios do IBGE no Brasil). Só em Portugal: as autorizações por concelho.")}">${IDIOMA.t("País")}<select data-proj="pais">${(E.base?.paises || [{ pais: "PT", nome: IDIOMA.t("Portugal") }]).map((f) => `<option value="${esc(f.pais)}"${f.pais === paisAtual() ? " selected" : ""}>${esc(nomePais(f))}</option>`).join("")}</select></label>
        </div>
        ${camposPlanoProjeto(p)}
        <div class="caminho" title="${IDIOMA.t("Pasta do projeto")}">${esc(E.pasta)}</div>
        <div class="botoes"><button class="mini" data-pasta="">${IDIOMA.t("Abrir a pasta")}</button></div>
      </section>
      <section><h2>${IDIOMA.t("Blocos e voos")}<span class="folga"></span><button class="mini" id="btn-bloco">${IDIOMA.t("+ Bloco")}</button></h2><div id="arvore"></div></section>
      <section><h2>${IDIOMA.t("Dados de base")}</h2><div id="dados-base"></div></section>`;
    desenharLista(); desenharDadosBase();
  }
  function desenharLista() {
    const el = $("#arvore");
    if (!el) return;
    if (!blocos().length) { el.innerHTML = '<div class="vazio">' + IDIOMA.t("Crie um bloco para começar (por exemplo \"Braga\"): fica com a pasta \"01 - Braga\".") + '</div>'; return; }
    el.innerHTML = blocos().map((b) => {
      const aberto = !E.fechados.has(b.id), selB = E.sel?.tipo === "bloco" && E.sel.id === b.id;
      const porPlanear = b.pedidos.filter((p) => !coberto(b, p)).length;
      const voos = b.voos.map((v) => {
        const loc = locDe(v), c = !eArea(v) && v.linha.length > 1 ? comprimento(v.linha) : 0, av = [];
        if (!temGeo(v)) av.push(eArea(v) ? IDIOMA.t("Área por desenhar") : IDIOMA.t("Sem eixo desenhado"));
        if (E.projeto.max_m && c > E.projeto.max_m) av.push(IDIOMA.t("Mais comprido do que o máximo ({max_m})", { max_m: metros(E.projeto.max_m) }));
        if (loc && loc.concelhos.length > 1) av.push(paisAtual() === "BR" ? IDIOMA.t("Passa por {n} municípios: {lista}", { n: loc.concelhos.length, lista: loc.concelhos.map((x) => x.concelho).join(", ") })
          : IDIOMA.t("Passa por {n} concelhos: {lista}", { n: loc.concelhos.length, lista: loc.concelhos.map((x) => x.concelho).join(", ") }));
        if (loc && loc.concelhos_corredor.length) av.push(eArea(v) ? IDIOMA.t("A margem toca também em: {lista}", { lista: loc.concelhos_corredor.map((x) => x.concelho).join(", ") })
          : IDIOMA.t("O corredor toca também em: {lista}", { lista: loc.concelhos_corredor.map((x) => x.concelho).join(", ") }));
        const zr = loc ? loc.zonas.filter((z) => z.restricao !== "NO_RESTRICTION") : [];
        if (zr.length) av.push(IDIOMA.t("Zonas UAS: {lista}", { lista: zr.map((z) => `${z.nome} (${restrTxt(z)})`).join("; ") }));
        return `<div class="voo${E.sel?.tipo === "voo" && E.sel.id === v.id ? " sel" : ""}" data-voo="${v.id}" title="${esc(nomeVoo(b, v))}">
          <span class="ponto-estado" style="background:${corEstado(v.estado)}"></span><span class="num">${dois(b.numero)}.${dois(v.numero)}</span>
          <span class="desc">${esc([v.concelho, v.descricao].filter(Boolean).join(" · ") || IDIOMA.t("(sem descrição)"))}</span>
          ${av.length ? `<span class="aviso-i" title="${esc(av.join("\n"))}">⚠</span>` : ""}<span class="comp">${medidaVoo(v)}</span></div>${listaPartes(b, v)}`;
      }).join("");
      const pedAberto = E.pedidosAbertos.has(b.id);
      const peds = b.pedidos.length ? `<div class="subtitulo" data-ver-pedidos="${b.id}">${pedAberto ? "▾" : "▸"} ${IDIOMA.t("Pedidos do cliente ({n})", { n: b.pedidos.length })}${porPlanear ? ` · <span style="color:#ff8a8a">${IDIOMA.t("{porPlanear} por planear", { porPlanear })}</span>` : ' · <span style="color:var(--ok)">' + IDIOMA.t("todos cobertos") + '</span>'}</div>`
        + (pedAberto ? b.pedidos.map((p) => `<div class="pedido${coberto(b, p) ? " coberto" : ""}${E.sel?.tipo === "pedido" && E.sel.id === p.id ? " sel" : ""}" data-pedido="${p.id}"><span class="marca-p"></span><span class="desc">${esc(p.nome)}</span></div>`).join("") : "") : "";
      const exs = b.executadas || [], exAberto = E.executadasAbertas.has(b.id);
      const execs = exs.length ? `<div class="subtitulo" data-ver-executadas="${b.id}">${exAberto ? "▾" : "▸"} ${IDIOMA.t("Linhas executadas ({n})", { n: exs.length })}</div>`
        + (exAberto ? exs.map((x) => `<div class="pedido executada${E.sel?.tipo === "executada" && E.sel.id === x.id ? " sel" : ""}" data-executada="${x.id}"><span class="marca-x"></span><span class="desc">${esc(x.nome || IDIOMA.t("Linha executada"))}</span><span class="tenue">${dataCurta(x.data)}</span></div>`).join("") : "") : "";
      const nVoados = b.voos.filter((v) => estadoVoado(v) === "sim").length;
      const contagem = b.voos.length ? ` · <span style="color:${nVoados === b.voos.length ? COR_VOADO : "inherit"}" title="${IDIOMA.t("Voos já voados (ou com todas as partes voadas)")}">${IDIOMA.t("{v}/{n} voados", { v: nVoados, n: b.voos.length })}</span>` : "";
      return `<div class="bloco${selB ? " sel" : ""}"><div class="cab" data-bloco="${b.id}"><span class="seta" data-dobrar="${b.id}">${aberto ? "▾" : "▸"}</span>
          <span class="nome" title="${esc(nomeBloco(b))}">${esc(nomeBloco(b))}</span><span class="tenue">${b.voos.length === 1 ? IDIOMA.t("1 voo") : IDIOMA.t("{n} voos", { n: b.voos.length })}${contagem}</span></div>
        ${aberto ? `<div class="corpo">${voos || '<div class="vazio">' + IDIOMA.t("Sem voos. Importe os pedidos e desenhe o eixo.") + '</div>'}${peds}${execs}
          <div class="botoes"><button class="mini" data-importar="${b.id}" title="${IDIOMA.t("KML, KMZ, SHP, GeoJSON ou GeoPackage do cliente")}">${IDIOMA.t("Importar pedidos…")}</button><button class="mini" data-novo-voo="${b.id}">${IDIOMA.t("✎ Novo voo")}</button><button class="mini" data-nova-executada="${b.id}" title="${IDIOMA.t("Desenhe por cima do que já voou: os voos que a linha atravessa passam a Voado (com confirmação)")}">${IDIOMA.t("✓ Linha executada")}</button></div></div>` : ""}</div>`;
    }).join("");
  }
  function listaPartes(b, v) {                                       // a dobra das partes debaixo do voo
    if (!v.partes) return "";
    const ab = E.partesAbertas.has(v.id), l = v.partes.lista, des = partesDesatualizadas(v);
    return `<div class="voo-partes"><div class="subtitulo" data-ver-partes="${v.id}">${ab ? "▾" : "▸"} ${IDIOMA.t("Partes ({n})", { n: l.length })}${des ? ' · <span style="color:#ffb347">' + IDIOMA.t("desatualizadas") + '</span>' : ""}</div>`
      + (ab ? l.map((q, i) => `<div class="voo parte${E.sel?.tipo === "parte" && E.sel.id === q.id ? " sel" : ""}" data-parte="${q.id}" title="${esc(nomeVoo(b, q))}">
          <span class="ponto-estado" style="background:${corEstado(q.estado)}"></span><span class="marca-parte" style="background:${corParte(i)}"></span>
          <span class="num">${dois(b.numero)}.${dois(v.numero)}.${dois(q.numero)}</span><span class="desc">${IDIOMA.t("Parte {numero}", { numero: dois(q.numero) })}</span>
          <span class="comp">${minutosTxt(q.minutos)}</span></div>`).join("") : "") + "</div>";
  }
  function desenharDadosBase() {
    const el = $("#dados-base");
    if (!el || !E.base) return;
    const c = E.base.caop, z = E.base.zonas || {}, f = z.fonte || { entidade: "ANAC", url: "x" }, pais = paisAtual(), pt = pais === "PT", br = pais === "BR";
    const qt = z.aCarregar ? IDIOMA.t("a carregar…") : z.existe ? (z.aerodromos
      ? IDIOMA.t("{n} geometrias e {a} aeródromos e helipontos (FRZ), descarregadas em {data}", { n: z.n, a: z.aerodromos, data: esc(z.data) })
      : IDIOMA.t("{n} geometrias, descarregadas em {data}", { n: z.n, data: esc(z.data) })) : IDIOMA.t("em falta");
    const limites = !c || c.aCarregar ? IDIOMA.t("a carregar…") : c.existe ? esc(c.edicao) : `<span style="color:var(--erro)">${c.pode_descarregar ? IDIOMA.t("em falta") : IDIOMA.t("em falta (vêm com o instalador do Vértice)")}</span>`;
    el.innerHTML = `${pt || br ? `<div class="suave">${br ? IDIOMA.t("Limites (IBGE): {limites}", { limites }) : IDIOMA.t("Limites: {limites}", { limites })}</div>` : ""}
      ${br ? `<div class="botoes"><button class="mini" id="limites-descarregar" title="${IDIOMA.t("Malha municipal do IBGE (qualidade máxima, cerca de 60 MB): municípios e UF")}">${c?.existe ? IDIOMA.t("Atualizar os municípios") : IDIOMA.t("Descarregar do IBGE")}</button></div>` : ""}
      <div class="suave" title="${esc(z.versao || "")}">${IDIOMA.t("Zonas UAS ({n}): {qt}", { n: esc(f.entidade || pais), qt })}</div>
      <div class="botoes"><button class="mini" id="zonas-atualizar" ${f.url ? "" : "disabled"} title="${esc(f.url ? IDIOMA.t("Descarrega a versão atual de {url}", { url: f.url }) : f.licenca || IDIOMA.t("Sem endereço: importe o ficheiro"))}">${pt ? IDIOMA.t("Atualizar da ANAC") : IDIOMA.t("Atualizar da fonte")}</button><button class="mini" id="zonas-importar" title="${IDIOMA.t("Usar um ficheiro JSON ED-269 ou ED-318 que já tenha")}">${IDIOMA.t("Importar ficheiro…")}</button></div>
      <div class="legenda"><i style="background:#FF0000"></i><span>${IDIOMA.t("Proibido")}</span><i style="background:#FF9900"></i><span>${IDIOMA.t("Requer autorização")}</span><i style="background:#FFD800"></i><span>${IDIOMA.t("Condicionado")}</span><i style="background:#33CC66"></i><span>${IDIOMA.t("Sem restrição")}</span></div>
      ${br ? `<div class="legenda"><i style="background:#C00000"></i><span>${IDIOMA.t("FRZ 0 ft")}</span><i style="background:#FF2020"></i><span>${IDIOMA.t("100 ft")}</span><i style="background:#FFA500"></i><span>${IDIOMA.t("200 ft")}</span><i style="background:#FFE600"></i><span>${IDIOMA.t("300 ft")}</span></div>` : ""}
      ${zonasMem.frzOmitidas ? '<p class="tenue">' + IDIOMA.t("Aproxime o mapa para ver as FRZ dos aeródromos e helipontos.") + '</p>' : ""}
      <p class="tenue">${pt ? IDIOMA.t("As cores são as que a ANAC publica.") : br ? IDIOMA.t("Espaços aéreos do DECEA (GeoAISWEB) e FRZ calculadas pela ICA 100-40/2026 (operação padrão / aerolevantamento): referência; a autorização é sempre no SARPAS.") : IDIOMA.t("As cores são as que a fonte publica.")} ${IDIOMA.t("Confirme sempre as zonas e os NOTAM na fonte oficial antes de voar.")}</p>`
      + (E.projeto ? `<div class="suave" style="margin-top:8px">${energia ? IDIOMA.t("Linhas elétricas (OSM): {l} linhas, {a} apoios, descarregadas em {data}", { l: energia.linhas.length, a: energia.apoios.length, data: esc(energia.data.replace("T", " ").slice(0, 16)) }) : IDIOMA.t("Linhas elétricas (OSM): não descarregadas")}</div>
      <div class="botoes"><button class="mini" id="energia-descarregar" title="${IDIOMA.t("Linhas, torres e postes do OpenStreetMap da zona dos voos do projeto (1 km de margem); ficam na pasta do projeto e servem sem internet")}">${energia ? IDIOMA.t("Atualizar") : IDIOMA.t("Descarregar do OSM")}</button></div>
      <div class="legenda"><i style="background:${COR_LINHA.MAT}"></i><span>${IDIOMA.t("≥150 kV")}</span><i style="background:${COR_LINHA.AT}"></i><span>${IDIOMA.t("Alta")}</span><i style="background:${COR_LINHA.MT}"></i><span>${IDIOMA.t("Média")}</span><i style="background:${COR_LINHA.BT}"></i><span>${IDIOMA.t("Baixa")}</span></div>` : "");
  }
  $("#lado-esq").addEventListener("click", async (e) => {
    const t = e.target.closest("[data-esquecer],[data-abrir],[data-dobrar],[data-bloco],[data-voo],[data-parte],[data-ver-partes],[data-pedido],[data-ver-pedidos],[data-executada],[data-ver-executadas],[data-nova-executada],[data-importar],[data-novo-voo],[data-pasta],button");
    if (!t) return;
    if (t.dataset.esquecer !== undefined) { e.stopPropagation(); E.base.recentes = (await pedir("/api/voos/esquecer", { pasta: t.dataset.esquecer })).recentes; desenharEsquerda(); return; }
    if (t.dataset.abrir !== undefined) return abrir(t.dataset.abrir);
    if (t.dataset.dobrar !== undefined) { E.fechados.has(t.dataset.dobrar) ? E.fechados.delete(t.dataset.dobrar) : E.fechados.add(t.dataset.dobrar); desenharLista(); return; }
    if (t.dataset.verPedidos !== undefined) { E.pedidosAbertos.has(t.dataset.verPedidos) ? E.pedidosAbertos.delete(t.dataset.verPedidos) : E.pedidosAbertos.add(t.dataset.verPedidos); desenharLista(); return; }
    if (t.dataset.verExecutadas !== undefined) { E.executadasAbertas.has(t.dataset.verExecutadas) ? E.executadasAbertas.delete(t.dataset.verExecutadas) : E.executadasAbertas.add(t.dataset.verExecutadas); desenharLista(); return; }
    if (t.dataset.executada !== undefined) { selecionar({ tipo: "executada", id: t.dataset.executada }); if (e.detail > 1) enquadrar(executadaDe(t.dataset.executada).ex.linha); return; }
    if (t.dataset.novaExecutada !== undefined) { selecionar({ tipo: "bloco", id: t.dataset.novaExecutada }); comecarExecutada(t.dataset.novaExecutada); return; }
    if (t.dataset.verPartes !== undefined) { E.partesAbertas.has(t.dataset.verPartes) ? E.partesAbertas.delete(t.dataset.verPartes) : E.partesAbertas.add(t.dataset.verPartes); desenharLista(); return; }
    if (t.dataset.parte !== undefined) { selecionar({ tipo: "parte", id: t.dataset.parte }); if (e.detail > 1) enquadrar(parteDe(t.dataset.parte).parte.linha); return; }
    if (t.dataset.importar !== undefined) return importar(t.dataset.importar);
    if (t.dataset.novoVoo !== undefined) { selecionar({ tipo: "bloco", id: t.dataset.novoVoo }); comecarDesenho(); return; }
    if (t.dataset.pasta !== undefined) return abrirPasta(t.dataset.pasta);
    if (t.dataset.voo !== undefined) { selecionar({ tipo: "voo", id: t.dataset.voo }); const l = vooDe(t.dataset.voo).voo.linha; if (l.length > 1 && e.detail > 1) enquadrar(l); return; }
    if (t.dataset.pedido !== undefined) { selecionar({ tipo: "pedido", id: t.dataset.pedido }); if (e.detail > 1) { enquadrar(pedidoDe(t.dataset.pedido).pedido.coords); E.vista.z = Math.min(E.vista.z, 16); } return; }
    if (t.dataset.bloco !== undefined) { selecionar({ tipo: "bloco", id: t.dataset.bloco }); if (e.detail > 1) enquadrar(pontosDe([blocoDe(t.dataset.bloco)])); return; }
    if (t.id === "btn-novo") { $("#novo-nome").value = ""; $("#novo-codigo").value = ""; $("#dlg-novo").showModal(); }
    else if (t.id === "btn-abrir") { const r = await pedir("/api/escolher-pasta", { titulo: IDIOMA.t("Pasta do projeto de voos") }); if (r.pasta) abrir(r.pasta); else if (r.erro) avisar(r.erro, "erro"); }
    else if (t.id === "btn-fechar") fechar();
    else if (t.id === "def-importar-planos") {
      const pid = E.projeto?.ligacao?.projeto || $("#def-planos-de")?.value;
      if (pid) importarPlanos(pid); else avisar(IDIOMA.t("Não há projetos do Vértice para importar."));
    }
    else if (t.id === "btn-bloco") {
      const nome = (await window.PEDIR.um(IDIOMA.t("Nome do bloco (por exemplo: Braga)"), "") || "").trim();
      if (!nome) return;
      const id = id8();
      mudar(() => E.projeto.blocos.push({ id, numero: Math.max(0, ...blocos().map((b) => b.numero)) + 1, nome, pasta: "", pedidos: [], voos: [] }));
      selecionar({ tipo: "bloco", id });
    } else if (t.id === "limites-descarregar") {
      t.disabled = true; t.textContent = IDIOMA.t("A descarregar…");
      try {
        const r = await pedir("/api/voos/limites/atualizar", { pais: paisAtual() });
        E.base.caop = r.limites; limparCaop(); E.loc.clear(); if (E.projeto) pedirLocTodos(50); pedirCaop();
        avisar(IDIOMA.t("Municípios do IBGE: {n}.", { n: r.n }), "ok");
      } catch (err) { avisar(err.message, "erro", 9000); }
      desenharDadosBase();
    } else if (t.id === "energia-descarregar") {
      t.disabled = true; t.textContent = IDIOMA.t("A descarregar…");
      try {
        const r = await pedir("/api/voos/energia/descarregar", { pasta: E.pasta });
        await carregarEnergia();
        avisar(IDIOMA.t("Linhas elétricas do OSM: {n_linhas} linhas e {n_apoios} apoios.", { n_linhas: r.n_linhas, n_apoios: r.n_apoios }), "ok");
      } catch (err) { avisar(err.message, "erro", 9000); }
      desenharDadosBase();
    } else if (t.id === "zonas-atualizar" || t.id === "zonas-importar") {
      t.disabled = true;
      try {
        const r = await pedir(t.id === "zonas-atualizar" ? "/api/voos/zonas/atualizar" : "/api/voos/zonas/importar", { pais: paisAtual() });
        if (!r.cancelado) { zonasMem.caixa = null; await carregarZonas(); E.loc.clear(); if (E.projeto) pedirLocTodos(50); avisar(IDIOMA.t("Zonas UAS atualizadas: {n} geometrias.", { n: r.n }), "ok"); }
      } catch (err) { avisar(err.message, "erro", 9000); }
      t.disabled = false;
    }
  });
  $("#lado-esq").addEventListener("change", (e) => {
    if (e.target.id === "def-ligacao") {
      const pid = e.target.value;
      mudar(() => { E.projeto.ligacao = pid ? { projeto: pid } : null; });
      desenharEsquerda(); return;
    }
    if (e.target.id === "def-sistema" || e.target.id === "def-epsg") {
      const s = $("#def-sistema").value, n = parseInt($("#def-epsg")?.value, 10);
      sistemaOutro = s === "outro";
      mudar(() => { E.projeto.sistema = s === "auto" ? null : s === "outro" ? (n >= 1024 ? n : null) : Number(s); });
      if (e.target.id === "def-sistema") desenharEsquerda();
      return;
    }
    const k = e.target.dataset.proj;
    if (!k) return;
    const v = e.target.type === "number" ? Math.max(0, Number(e.target.value) || 0) : e.target.value.trim();
    mudar(() => { E.projeto[k] = k === "codigo" ? v.replace(/[<>:"/\\|?*]/g, "") : v; });
    if (k === "meia_largura") pedirLocTodos(50);
    if (k === "pais") {
      zonasUAS = []; zonasMem.caixa = null;
      if (E.base) E.base.zonas = { fonte: (E.base.paises || []).find((f) => f.pais === paisAtual()), aCarregar: true };
      if (E.base) E.base.caop = { aCarregar: true };
      carregarZonas(); carregarEstadoLimites(); limparCaop(); pedirCaop(); pedirLocTodos(50); desenharEsquerda(); }
  });

  // Plano de voo: projeto do Vértice ligado (sistema e relevo dele) e sistema de coordenadas dos planos
  let projetosVertice = null, planoAberto = false, sistemaOutro = false;
  $("#lado-esq").addEventListener("toggle", (e) => { if (e.target.id === "def-plano") planoAberto = e.target.open; }, true);
  function camposPlanoProjeto(p) {
    if (projetosVertice === null) {
      projetosVertice = [];
      pedir("/api/projetos").then((r) => {
        projetosVertice = (Array.isArray(r) ? r : r.projetos || []).map((q) => ({ id: q.id, nome: q.nome || q.id }));
        if (E.projeto && $("#def-ligacao")) desenharEsquerda();
      }).catch(() => { /* sem lista: fica só "Nenhum" */ });
    }
    const pid = p.ligacao?.projeto || "";
    const lista = projetosVertice.some((q) => q.id === pid) || !pid ? projetosVertice : [...projetosVertice, { id: pid, nome: IDIOMA.t("{projeto} (não encontrado)", { projeto: pid }) }];
    const s = p.sistema;
    const escolha = s == null ? (sistemaOutro ? "outro" : "auto") : s === 3763 ? "3763" : "outro";
    return `<details class="dobra" id="def-plano"${pid || s != null || planoAberto ? " open" : ""}><summary>${IDIOMA.t("Plano de voo: sistema e relevo")}</summary>
        <label class="campo" title="${IDIOMA.t("Com um projeto ligado, os planos usam o sistema de coordenadas e as superfícies (relevo) dele")}">${IDIOMA.t("Projeto do Vértice ligado")}
          <select id="def-ligacao"><option value="">${IDIOMA.t("Nenhum (plano autónomo)")}</option>${lista.map((q) => `<option value="${esc(q.id)}"${q.id === pid ? " selected" : ""}>${esc(q.nome)}</option>`).join("")}</select></label>
        <label class="campo" title="${IDIOMA.t("Sistema em que se calculam os planos e se exportam o DXF e os pontos de apoio")}">${IDIOMA.t("Sistema de coordenadas")}
          <select id="def-sistema"${pid ? " disabled" : ""}>
            ${pid ? '<option>' + IDIOMA.t("Do projeto ligado") + '</option>' : `<option value="auto"${escolha === "auto" ? " selected" : ""}>${IDIOMA.t("Automático (PT-TM06 em Portugal, UTM fora)")}</option>
            <option value="3763"${escolha === "3763" ? " selected" : ""}>${IDIOMA.t("PT-TM06 / ETRS89 (EPSG 3763)")}</option>
            <option value="outro"${escolha === "outro" ? " selected" : ""}>${IDIOMA.t("Outro EPSG…")}</option>`}</select></label>
        ${!pid && escolha === "outro" ? `<label class="campo">${IDIOMA.t("EPSG")}<input type="number" id="def-epsg" value="${s ?? ""}" min="1024" step="1" placeholder="${IDIOMA.t("ex.: 32629")}"></label>` : ""}
        ${pid ? "" : `<label class="campo">${IDIOMA.t("Planos da Fotogrametria do projeto")}<select id="def-planos-de">${projetosVertice.map((q) => `<option value="${esc(q.id)}">${esc(q.nome)}</option>`).join("")}</select></label>`}
        <div class="botoes"><button class="mini" id="def-importar-planos" title="${pid ? IDIOMA.t("Um voo por cada plano do Fotogrametria › Planear do projeto ligado, com o plano (parâmetros, descolagem e pontos de apoio), num bloco &quot;Importados da Fotogrametria&quot;. Os planos de lá ficam como estão.")
          : IDIOMA.t("Um voo por cada plano do Fotogrametria › Planear, com o plano (parâmetros, descolagem e pontos de apoio), num bloco &quot;Importados da Fotogrametria&quot;. Os planos de lá ficam como estão.")}">${IDIOMA.t("Importar os planos da Fotogrametria…")}</button></div>
      </details>`;
  }

  /* ================================================================ painel direito (detalhes) */
  function selecionar(sel) {
    E.sel = sel; E.vertice = null;
    desenharLista(); desenharDireita(); pedirDesenho();
    for (const f of ganchos.atualizar) f();
    if (sel?.tipo === "voo") pedirLoc(vooDe(sel.id).voo);
  }
  function desenharDireita() {
    const el = $("#lado-dir"), s = E.sel;
    if (E.modo === "plano") { el.hidden = true; pedirDesenho(); return; }
    if (!s || !E.projeto && s.tipo !== "zona") { el.hidden = true; pedirDesenho(); return; }
    el.hidden = false;
    if (s.tipo === "zona") {
      const z = zonasUAS.find((q) => q.id === s.id);
      if (!z) { el.hidden = true; return; }
      const ref = (r) => ({ AGL: IDIOMA.t("acima do solo"), AMSL: IDIOMA.t("acima do nível do mar"), WGS84: "WGS84" }[r] || r || "");
      const u = z.uom === "FT" ? "ft" : "m";
      el.innerHTML = `<section><h2>${IDIOMA.t("Zona UAS")}<span class="folga"></span><button class="fantasma mini" data-fechar>✕</button></h2>
        <p class="nome-completo">${esc(z.nome)}</p>
        <span class="chip"><i style="width:9px;height:9px;border-radius:2px;background:#${z.cor}"></i>${esc(restrTxt(z))}</span> <span class="chip">${esc(z.codigo)}</span>
        <ul class="lista-info">
          <li>${IDIOMA.t("Alturas")}<span class="fim">${z.superior == null && z.inferior != null ? IDIOMA.t("acima de {inferior} {u} {ref}", { inferior: z.inferior, u, ref: esc(ref(z.ref_inf)) }) : IDIOMA.t("{inferior} a {superior} {u} {ref}", { inferior: z.inferior ?? "?", superior: z.superior ?? "?", u, ref: esc(ref(z.ref_sup)) })}</span></li>
          ${z.razao ? `<li>${IDIOMA.t("Motivo")}<span class="fim">${esc(razaoTxt(z))}</span></li>` : ""}
          <li>${IDIOMA.t("Validade")}<span class="fim">${z.permanente ? IDIOMA.t("Permanente") : IDIOMA.t("{inicio} a {fim}", { inicio: esc(z.inicio), fim: esc(z.fim) })}</span></li>
          ${z.autoridade ? `<li>${IDIOMA.t("Entidade")}<span class="fim" style="white-space:normal;text-align:right">${esc(z.autoridade)}</span></li>` : ""}
          ${z.contacto ? `<li>${IDIOMA.t("Contacto")}<span class="fim">${esc(z.contacto)}</span></li>` : ""}
        </ul>
        ${z.mensagem ? `<p class="suave" style="margin-top:8px">${esc(z.mensagem)}</p>` : ""}
        ${z.nota ? `<p class="tenue" style="margin-top:8px">${esc(notaTxt(z))}</p>` : ""}</section>`;
    } else if (s.tipo === "linha") {
      const li = linhaDe(s.id);
      if (!li) { el.hidden = true; return; }
      el.innerHTML = `<section><h2>${IDIOMA.t("Linha elétrica")}<span class="folga"></span><button class="fantasma mini" data-fechar>✕</button></h2>
        <p class="nome-completo">${esc(li.nome || NOME_CLASSE[li.classe])}</p>
        <span class="chip"><i style="width:9px;height:9px;border-radius:2px;background:${COR_LINHA[li.classe]}"></i>${NOME_CLASSE[li.classe]}</span>
        <ul class="lista-info">
          <li>${IDIOMA.t("Tensão")}<span class="fim">${esc(tensao(li))}</span></li>
          ${li.operador ? `<li>${IDIOMA.t("Operador")}<span class="fim">${esc(li.operador)}</span></li>` : ""}
          ${li.ref ? `<li>${IDIOMA.t("Referência")}<span class="fim">${esc(li.ref)}</span></li>` : ""}
          <li>${IDIOMA.t("N.º no OSM")}<span class="fim">${esc(li.id)}</span></li>
        </ul>
        <p class="tenue" style="margin-top:8px">${IDIOMA.t("Fonte: {fonte}, descarregada em {data}. Pode faltar alguma linha e o OSM não dá a altura dos cabos: confirmar no local.", { fonte: esc(energia.fonte), data: esc(energia.data) })}</p></section>`;
    } else if (s.tipo === "bloco") {
      const b = blocoDe(s.id);
      el.innerHTML = `<section><h2>${IDIOMA.t("Bloco")}<span class="folga"></span><button class="fantasma mini" data-fechar>✕</button></h2>
        <p class="nome-completo">${esc(nomeBloco(b))}</p>
        <div class="linha-campos" style="grid-template-columns:80px 1fr">
          <label class="campo">${IDIOMA.t("N.º")}<input type="number" data-bloco-campo="numero" value="${b.numero}" min="0" max="99"></label>
          <label class="campo">${IDIOMA.t("Nome")}<input type="text" data-bloco-campo="nome" value="${esc(b.nome)}"></label>
        </div>
        <p class="suave" style="margin-top:8px">${(() => {
          const v = { n: b.voos.length, total: metros(b.voos.reduce((t, v) => t + (eArea(v) ? 0 : comprimento(v.linha)), 0)),
                      areas: ha(b.voos.reduce((t, v) => t + (eArea(v) ? areaM2(v.linha) : 0), 0)), p: b.pedidos.length };
          return b.voos.some((v) => eArea(v) && temGeo(v))
            ? IDIOMA.t("{n} voo(s), {total} no total e {areas} em áreas · {p} pedido(s) do cliente.", v)
            : IDIOMA.t("{n} voo(s), {total} no total · {p} pedido(s) do cliente.", v); })()}</p>
        <div class="botoes">
          <button class="mini" data-acao="importar">${IDIOMA.t("Importar pedidos…")}</button><button class="mini" data-acao="novo-voo">${IDIOMA.t("✎ Novo voo")}</button>
          <button class="mini" data-acao="nova-executada" title="${IDIOMA.t("Desenhe por cima do que já voou: os voos que a linha atravessa passam a Voado (com confirmação)")}">${IDIOMA.t("✓ Linha executada")}</button>
          <button class="mini" data-acao="pasta-bloco" ${b.pasta ? "" : "disabled title=\"" + IDIOMA.t("Guarde primeiro") + "\""}>${IDIOMA.t("Abrir a pasta")}</button>
          <button class="mini" data-acao="formas-ficheiro" title="${IDIOMA.t("Um voo por linha ou polígono de um KML, KMZ, SHP, GeoJSON, GeoPackage ou DXF (as fechadas dão voos em área)")}">${IDIOMA.t("Voos de um ficheiro…")}</button>
          <button class="mini" data-acao="formas-cad" ${E.projeto.ligacao?.projeto ? "title=\"" + IDIOMA.t("Um voo por linha do CAD (as fechadas dão voos em área)") + "\"" : "disabled title=\"" + IDIOMA.t("Ligue primeiro um projeto do Vértice (definições do projeto)") + "\""}>${IDIOMA.t("Voos do CAD do projeto ligado…")}</button>
          <button class="mini principal" data-acao="relatorio" ${b.voos.some(temGeo) ? "" : "disabled"} title="${IDIOMA.t("Relatório do planeamento deste bloco (HTML e PDF, na pasta do bloco): mapa geral, quadro dos voos, concelhos, zonas UAS e uma folha por voo")}">${IDIOMA.t("Relatório…")}</button>
        </div>
        <div class="botoes">
          <button class="mini perigo" data-acao="apagar-pedidos" ${b.pedidos.length ? "" : "disabled"}>${IDIOMA.t("Tirar os pedidos")}</button>
          <button class="mini perigo" data-acao="apagar-bloco">${IDIOMA.t("Apagar o bloco")}</button>
        </div></section>`;
    } else if (s.tipo === "parte") {
      const { bloco: b, voo: v, parte: q } = parteDe(s.id), area = eArea(q);
      el.innerHTML = `<section><h2>${IDIOMA.t("Parte de um voo")}<span class="folga"></span><button class="fantasma mini" data-fechar>✕</button></h2>
        <p class="nome-completo">${esc(nomeVoo(b, q))}</p>
        <div class="botoes" style="margin-top:0"><button class="mini fantasma" data-acao="copiar-nome">${IDIOMA.t("Copiar o nome")}</button></div>
        <ul class="lista-info">
          <li>${IDIOMA.t("Voo original")}<span class="fim"><a href="#" data-acao="ver-pai">${dois(b.numero)}.${dois(v.numero)}</a> ${IDIOMA.t("· parte {numero} de {n}", { numero: q.numero, n: v.partes.lista.length })}</span></li>
          <li>${area ? IDIOMA.t("Área") : IDIOMA.t("Comprimento do eixo")}<span class="fim">${medidaVoo(q)}</span></li>
          <li>${IDIOMA.t("Tempo (sem a ida e volta)")}<span class="fim"><b>${minutosTxt(q.minutos)}</b></span></li>
          <li>${IDIOMA.t("Linhas de voo")}<span class="fim">${q.linhas_n}</span></li>
        </ul>
        ${partesDesatualizadas(v) ? '<div class="alerta">' + IDIOMA.t("As partes foram feitas com outra geometria ou outros parâmetros: estão desatualizadas. Parta o voo de novo.") + '</div>' : ""}
        <label class="campo">${IDIOMA.t("Estado")}<select data-parte-campo="estado">${ESTADOS.map(([k, t]) => `<option value="${k}"${k === q.estado ? " selected" : ""}>${t}</option>`).join("")}</select></label>
        <div class="botoes">
          <button class="mini" data-acao="enquadrar">${IDIOMA.t("Ver")}</button>
          <button class="mini" data-acao="pasta-parte" ${q.pasta && v.pasta && b.pasta ? "" : "disabled title=\"" + IDIOMA.t("Guarde primeiro") + "\""}>${IDIOMA.t("Abrir a pasta")}</button>
          <button class="mini principal" data-acao="plano-parte">${IDIOMA.t("Plano de voo da parte")}</button>
        </div>
        <p class="tenue">${IDIOMA.t("A geometria das partes não se edita: para a mudar, parta o voo de novo.")}</p></section>`;
    } else if (s.tipo === "executada") {
      const { bloco: b, ex } = executadaDe(s.id), por = voosNasLinhas(b, [ex.linha]);
      el.innerHTML = `<section><h2>${IDIOMA.t("Linha executada")}<span class="folga"></span><button class="fantasma mini" data-fechar>✕</button></h2>
        <span class="chip">${metros(comprimento(ex.linha))}</span> <span class="chip">${esc(nomeBloco(b))}</span>
        <div class="linha-campos" style="grid-template-columns:1fr 140px;margin-top:8px">
          <label class="campo">${IDIOMA.t("Nome")}<input type="text" data-executada-campo="nome" value="${esc(ex.nome)}" placeholder="${IDIOMA.t("por exemplo: manhã, equipa 2")}"></label>
          <label class="campo">${IDIOMA.t("Data")}<input type="date" data-executada-campo="data" value="${esc(ex.data)}"></label>
        </div>
        <p class="suave" style="margin-top:8px">${por.length ? IDIOMA.t("Atravessa {n} voo(s) ainda por voar: {lista}.", { n: por.length, lista: por.map((r) => r.rotulo).join(", ") }) : IDIOMA.t("Os voos que atravessa já estão todos como Voado.")}</p>
        <div class="botoes">
          <button class="mini principal" data-acao="marcar-voados" ${por.length ? "" : "disabled"}>${IDIOMA.t("Marcar como voados…")}</button>
          <button class="mini" data-acao="enquadrar">${IDIOMA.t("Ver")}</button>
          <button class="mini perigo" data-acao="apagar-executada">${IDIOMA.t("Apagar a linha")}</button>
        </div>
        <p class="tenue">${IDIOMA.t("Apagar a linha não muda o estado dos voos: para voltar atrás, mude o Estado do voo (ou Ctrl+Z).")}</p></section>`;
    } else if (s.tipo === "pedido") {
      const { bloco, pedido } = pedidoDe(s.id), c = pedido.coords;
      const cobre = bloco.voos.filter((v) => pedidosCobertos(bloco, v).includes(pedido));
      el.innerHTML = `<section><h2>${IDIOMA.t("Pedido do cliente")}<span class="folga"></span><button class="fantasma mini" data-fechar>✕</button></h2>
        <p class="nome-completo">${esc(pedido.nome)}</p>
        <span class="chip">${c.length === 1 ? IDIOMA.t("Ponto") : IDIOMA.t("Linha de {m}", { m: metros(comprimento(c)) })}</span> <span class="chip">${esc(nomeBloco(bloco))}</span>
        <p class="suave" style="margin-top:8px">${pedido.origem ? IDIOMA.t("Do ficheiro {nome}.", { nome: esc(pedido.origem) }) + " " : ""}${cobre.length ? IDIOMA.t("Coberto por: {lista}.", { lista: cobre.map((v) => esc(`${dois(bloco.numero)}.${dois(v.numero)}`)).join(", ") }) : '<span style="color:#ff8a8a">' + IDIOMA.t("Ainda sem voo que o cubra.") + '</span>'}</p>
        <ul class="lista-info">${c.map((p, i) => `<li>${c.length > 1 ? IDIOMA.t("Vértice {n}", { n: i + 1 }) : IDIOMA.t("Posição")}<span class="fim">${p[1].toFixed(6)}, ${p[0].toFixed(6)}</span></li>`).join("")}</ul>
        <label class="campo">${IDIOMA.t("Bloco")}<select data-pedido-bloco>${blocos().map((b) => `<option value="${b.id}"${b === bloco ? " selected" : ""}>${esc(nomeBloco(b))}</option>`).join("")}</select></label>
        <div class="botoes"><button class="mini" data-acao="novo-voo">${IDIOMA.t("✎ Desenhar o voo")}</button><button class="mini perigo" data-acao="apagar-pedido">${IDIOMA.t("Tirar este pedido")}</button></div></section>`;
    } else {
      el.innerHTML = `<section><h2>${IDIOMA.t("Voo")}<span class="folga"></span><button class="fantasma mini" data-fechar>✕</button></h2><div id="det-campos"></div></section>
        <section id="det-info"></section>`;
      desenharCampos(); desenharInfo();
    }
    pedirDesenho();
  }
  function desenharCampos() {
    const el = $("#det-campos");
    if (!el || E.sel?.tipo !== "voo") return;
    const { bloco: b, voo: v } = vooDe(E.sel.id), sug = sugestaoDescricao(v);
    el.innerHTML = `<p class="nome-completo" id="det-nome">${esc(nomeVoo(b, v))}</p>
      <div class="botoes" style="margin-top:0"><button class="mini fantasma" data-acao="copiar-nome">${IDIOMA.t("Copiar o nome")}</button></div>
      <div class="linha-campos" style="grid-template-columns:1fr 80px">
        <label class="campo">${IDIOMA.t("Bloco")}<select data-voo-bloco>${blocos().map((x) => `<option value="${x.id}"${x === b ? " selected" : ""}>${esc(nomeBloco(x))}</option>`).join("")}</select></label>
        <label class="campo">N.º<input type="number" data-voo-campo="numero" value="${v.numero}" min="0" max="99"></label>
      </div>
      <div class="linha-campos">
        <label class="campo">${termos().dist}<input type="text" data-voo-campo="distrito" value="${esc(v.distrito)}"></label>
        <label class="campo">${termos().Conc}<input type="text" data-voo-campo="concelho" value="${esc(v.concelho)}"></label>
      </div>
      <label class="campo">${IDIOMA.t("Freguesia ou indicação da zona")}<input type="text" data-voo-campo="descricao" value="${esc(v.descricao)}" placeholder="${esc(sug || "Aveleda a Ferreiros")}"></label>
      ${sug && sug !== v.descricao ? `<div class="botoes" style="margin-top:4px"><button class="mini fantasma" data-acao="usar-sugestao" title="${IDIOMA.t("Das freguesias onde o eixo começa e acaba (CAOP)")}">${IDIOMA.t("Usar \"{sug}\"", { sug: esc(sug) })}</button></div>` : ""}
      <label class="campo">${IDIOMA.t("Estado")}<select data-voo-campo="estado">${ESTADOS.map(([k, t]) => `<option value="${k}"${k === v.estado ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      <label class="campo">${IDIOMA.t("Notas")}<textarea data-voo-campo="notas">${esc(v.notas)}</textarea></label>`;
  }
  let formatoCoords = guardado("coords", "decimal"), coordsAbertas = guardado("coords-abertas", "0") === "1";
  function desenharInfo(soTabela = false) {
    const el = $("#det-info");
    if (!el || E.sel?.tipo !== "voo") return;
    const { bloco: b, voo: v } = vooDe(E.sel.id), loc = locDe(v), area = eArea(v), c = !area && v.linha.length > 1 ? comprimento(v.linha) : 0;
    if (soTabela && el.dataset.voo === v.id) { const q = $("#det-comp"); if (q) q.textContent = medidaVoo(v); return; }
    el.dataset.voo = v.id;
    if (area && !temGeo(v)) {
      el.innerHTML = `<p class="suave">${IDIOMA.t("Esta área ainda não tem vértices suficientes.")}</p><div class="botoes"><button class="mini perigo" data-acao="apagar-voo">${IDIOMA.t("Apagar o voo")}</button></div>`;
      return;
    }
    if (v.linha.length < 2) {
      el.innerHTML = `<p class="suave">${IDIOMA.t("Este voo ainda não tem eixo.")}</p><div class="botoes"><button class="mini principal" data-acao="prolongar-fim">${IDIOMA.t("✎ Desenhar o eixo")}</button><button class="mini perigo" data-acao="apagar-voo">${IDIOMA.t("Apagar o voo")}</button></div>`;
      return;
    }
    const alertas = [];
    if (E.projeto.max_m && c > E.projeto.max_m) alertas.push('<div class="alerta">' + IDIOMA.t("O eixo tem {c}: passa do máximo definido para um voo ({max_m}).", { c: metros(c), max_m: metros(E.projeto.max_m) }) + "</div>");
    if (loc && loc.concelhos.length > 1) alertas.push('<div class="alerta">' + (paisAtual() === "PT"
      ? IDIOMA.t("Passa por {n} concelhos: é preciso uma autorização por concelho.", { n: loc.concelhos.length })
      : paisAtual() === "BR" ? IDIOMA.t("Passa por {n} municípios.", { n: loc.concelhos.length }) : IDIOMA.t("Passa por {n} concelhos.", { n: loc.concelhos.length })) + "</div>");
    if (loc && loc.concelhos_corredor.length) {
      const q = { m: E.projeto.meia_largura, lista: loc.concelhos_corredor.map((x) => esc(x.concelho)).join(", ") };
      alertas.push('<div class="alerta">' + (area ? IDIOMA.t("A área não entra, mas a margem de {m} m à volta toca em: {lista}.", q)
        : IDIOMA.t("O eixo não entra, mas o corredor de {m} m por lado toca em: {lista}.", q)) + "</div>");
    }
    if (loc && !loc.concelhos.length && paisAtual() === "PT") alertas.push('<div class="alerta">' + IDIOMA.t("Fora dos limites da CAOP do Continente.") + '</div>');
    if (loc && !loc.concelhos.length && paisAtual() === "BR" && E.base?.caop?.existe) alertas.push('<div class="alerta">' + IDIOMA.t("Fora dos municípios do IBGE.") + '</div>');
    const h = alturaVoo(v);
    const zr = loc ? loc.zonas.filter((z) => z.restricao === "PROHIBITED" && vooNaZona(z, h) !== false) : [];
    if (zr.length) {
      const q = { n: zr.length, h: Math.round(h) };
      alertas.push('<div class="alerta erro">' + (area
        ? (h != null ? IDIOMA.t("A área (com a margem) entra em {n} zona(s) UAS proibida(s) a {h} m de altura.", q) : IDIOMA.t("A área (com a margem) entra em {n} zona(s) UAS proibida(s).", q))
        : (h != null ? IDIOMA.t("O corredor entra em {n} zona(s) UAS proibida(s) a {h} m de altura.", q) : IDIOMA.t("O corredor entra em {n} zona(s) UAS proibida(s).", q))) + "</div>");
    }
    const acima = loc ? loc.zonas.filter((z) => z.restricao !== "PROHIBITED" && (z.inferior_m || 0) > 0 && vooNaZona(z, h)) : [];
    if (acima.length) alertas.push('<div class="alerta">' + IDIOMA.t("A {h} m de altura (plano do voo) passa o limite de {n} zona(s): {lista}.", { h: Math.round(h), n: acima.length, lista: acima.slice(0, 3).map((z) => esc(z.nome)).join("; ") + (acima.length > 3 ? " …" : "") }) + "</div>");
    const perto = energia ? VOOS_GEO.linhasPerto(v.linha, area, energia.linhas, 100).map((q) => ({ ...q, li: linhaDe(q.id) })) : [];
    const noCorr = perto.filter((q) => q.cruza || q.d <= E.projeto.meia_largura);
    const fortes = noCorr.filter((q) => q.li.classe === "MAT" || q.li.classe === "AT");
    if (fortes.length) {
      const q = { n: fortes.length, lista: fortes.slice(0, 3).map((q) => `${esc(tensao(q.li))} ${q.cruza ? IDIOMA.t("cruza") : IDIOMA.t("a {d} m", { d: Math.round(q.d) })}`).join("; ") };
      alertas.push('<div class="alerta erro">' + (area ? IDIOMA.t("{n} linha(s) de alta tensão na área: {lista}. Confirme a altura dos cabos antes de voar.", q)
        : IDIOMA.t("{n} linha(s) de alta tensão no corredor: {lista}. Confirme a altura dos cabos antes de voar.", q)) + "</div>");
    }
    if (noCorr.length > fortes.length) {
      const q = { n: noCorr.length - fortes.length };
      alertas.push('<div class="alerta">' + (area ? IDIOMA.t("{n} linha(s) de média/baixa tensão na área (cuidado na descolagem, na subida e na aterragem).", q)
        : IDIOMA.t("{n} linha(s) de média/baixa tensão no corredor (cuidado na descolagem, na subida e na aterragem).", q)) + "</div>");
    }
    const dsc = energia && v.plano?.descolagem ? VOOS_GEO.distPontoLinhas(v.plano.descolagem, energia.linhas) : null;
    if (dsc && dsc.d < 50) alertas.push('<div class="alerta">' + IDIOMA.t("A descolagem do plano está a {d} m de uma linha elétrica ({id}).", { d: Math.round(dsc.d), id: esc(tensao(linhaDe(dsc.id))) }) + "</div>");
    const secEnergia = energia ? `<h2 style="margin-top:12px">${IDIOMA.t("Linhas elétricas (OSM)")}</h2>
      ${perto.length ? `<ul class="lista-info">${perto.map((q) => `<li style="cursor:pointer" data-linha="${esc(q.id)}"><i class="cor" style="background:${COR_LINHA[q.li.classe]}"></i><span>${NOME_CLASSE[q.li.classe]} · ${esc(tensao(q.li))}${q.li.nome ? `<br><span class="tenue">${esc(q.li.nome)}</span>` : ""}</span><span class="fim">${q.cruza ? IDIOMA.t("cruza") : q.d === 0 ? IDIOMA.t("dentro") : `${Math.round(q.d)} m`}</span></li>`).join("")}</ul>` : `<p class="suave">${area ? IDIOMA.t("Nenhuma linha a menos de 100 m da área.") : IDIOMA.t("Nenhuma linha a menos de 100 m do eixo.")}</p>`}
      <p class="tenue">${IDIOMA.t("Pode faltar alguma linha no OSM: confirmar no local.")}</p>` : "";
    const cob = pedidosCobertos(b, v), u = (z) => (z.uom === "FT" ? "ft" : "m");
    const filas = (loc?.tabela || []).map((f) => `<tr><td>${f.n}</td>${formatoCoords === "decimal" ? `<td>${f.lat.toFixed(7)}</td><td>${f.lon.toFixed(7)}</td>` : formatoCoords === "gms" ? `<td>${esc(f.lat_gms)}</td><td>${esc(f.lon_gms)}</td>` : `<td>${Number(f.m).toFixed(2)}</td><td>${Number(f.p).toFixed(2)}</td>`}<td>${Math.round(f.dist)}</td></tr>`).join("");
    const sis = loc?.sistema || "PT-TM06", [cm, cp] = sis === "PT-TM06" ? ["M", "P"] : ["E", "N"];
    const cab = formatoCoords === "tm06" ? `<th>${cm}</th><th>${cp}</th>` : "<th>" + IDIOMA.t("Latitude") + "</th><th>" + IDIOMA.t("Longitude") + "</th>";
    el.innerHTML = `<ul class="lista-info" style="margin-top:0">
        ${area ? `<li>${IDIOMA.t("Área")}<span class="fim"><b id="det-comp">${medidaVoo(v)}</b> ${IDIOMA.t("· {n} vértices", { n: v.linha.length })}</span></li><li>${IDIOMA.t("Perímetro")}<span class="fim">${metros(comprimento(fechado(v.linha)))}</span></li>`
               : `<li>${IDIOMA.t("Comprimento do eixo")}<span class="fim"><b id="det-comp">${metros(c)}</b> ${IDIOMA.t("· {n} vértices", { n: v.linha.length })}</span></li>`}
        <li>${IDIOMA.t("Pedidos cobertos")}<span class="fim">${cob.length ? esc(cob.map((p) => p.nome).join(", ")) : IDIOMA.t("nenhum")}</span></li>
      </ul>${alertas.join("")}
      <h2 style="margin-top:12px">${paisAtual() === "BR" ? IDIOMA.t("Municípios") : IDIOMA.t("Concelhos e freguesias")}</h2>
      ${loc ? `<ul class="lista-info">${loc.concelhos.map((x) => `<li><span><b>${esc(x.concelho)}</b> <span class="suave">(${esc(x.distrito)})</span><br><span class="tenue">${x.freguesias.map((f) => esc(curto(f))).join(" · ")}</span></span><span class="fim">${area ? ha(x.area_m2 || 0) : metros(x.metros)}</span></li>`).join("") || '<li class="suave">—</li>'}</ul>` : '<p class="suave">' + IDIOMA.t("A localizar…") + '</p>'}
      <h2 style="margin-top:12px">${area ? IDIOMA.t("Zonas UAS na área") : IDIOMA.t("Zonas UAS no corredor")}</h2>
      ${loc ? (loc.zonas.length ? `<ul class="lista-info">${loc.zonas.map((z) => `<li style="cursor:pointer" data-zona="${esc(z.id)}"><i class="cor" style="background:#${z.cor}"></i><span>${esc(z.nome)}<br><span class="tenue">${esc(restrTxt(z))} · ${esc(alturasZona(z))}${h != null ? ` · ${{ true: IDIOMA.t("o voo entra"), false: IDIOMA.t("o voo passa por baixo"), null: "" }[String(vooNaZona(z, h))]}` : ""}</span></span></li>`).join("")}</ul>` : '<p class="suave">' + IDIOMA.t("Nenhuma zona geográfica UAS toca no corredor.") + '</p>') : '<p class="suave">' + IDIOMA.t("A localizar…") + '</p>'}
      ${secEnergia}
      <details class="dobra" id="det-coords"${coordsAbertas ? " open" : ""}><summary>${IDIOMA.t("Coordenadas dos vértices ({n})", { n: v.linha.length })}</summary>
        <div class="botoes" style="margin-top:4px">
          <select id="coords-formato" title="${IDIOMA.t("Formato das coordenadas")}"><option value="decimal">${IDIOMA.t("WGS84, graus decimais")}</option><option value="gms">${IDIOMA.t("WGS84, graus min seg")}</option><option value="tm06">${sis === "PT-TM06" ? "PT-TM06/ETRS89" : esc(sis)}</option></select>
          <button class="mini" data-acao="copiar-coords" title="${IDIOMA.t("Copia a tabela (colar no Excel, no Word ou num formulário)")}">${IDIOMA.t("Copiar")}</button>
        </div>
        <div class="rolo"><table class="coords"><thead><tr><th>#</th>${cab}<th>${IDIOMA.t("Dist. (m)")}</th></tr></thead><tbody>${filas || '<tr><td colspan="4">' + IDIOMA.t("A calcular…") + '</td></tr>'}</tbody></table></div>
        <p class="tenue">${IDIOMA.t("Vértice 1 = ponta verde. Ao guardar, a mesma tabela fica num CSV na pasta do voo.")}</p>
      </details>
      <div class="botoes">
        ${area ? "" : `<button class="mini" data-acao="prolongar-inicio" title="${IDIOMA.t("Continuar a desenhar a partir da ponta verde")}">${IDIOMA.t("+ no início")}</button>
        <button class="mini" data-acao="prolongar-fim" title="${IDIOMA.t("Continuar a desenhar a partir da ponta vermelha")}">${IDIOMA.t("+ no fim")}</button>
        <button class="mini" data-acao="inverter" title="${IDIOMA.t("Trocar o sentido do eixo")}">${IDIOMA.t("⇄ Inverter")}</button>`}
        <button class="mini" data-acao="enquadrar">${IDIOMA.t("Ver")}</button>
      </div>
      ${detalhesPartes(b, v)}
      <div class="botoes">
        <button class="mini" data-acao="pasta-voo" ${v.pasta && b.pasta ? "" : "disabled title=\"" + IDIOMA.t("Guarde primeiro") + "\""}>${IDIOMA.t("Abrir a pasta")}</button>
        <button class="mini perigo" data-acao="apagar-voo">${IDIOMA.t("Apagar o voo")}</button>
      </div>
      <p class="tenue">${IDIOMA.t("Arraste os vértices para ajustar; arraste um ponto branco a meio de um troço para criar um vértice; botão direito (ou Delete) num vértice tira-o.")}</p>`;
    $("#coords-formato").value = formatoCoords;
  }
  function detalhesPartes(b, v) {                                    // partes de um voo partido (ou o botão para o partir)
    if (!v.partes) return `<div class="botoes"><button class="mini" data-acao="partir" title="${IDIOMA.t("Partir em voos mais pequenos: por minutos por voo ou por número de partes (cada parte fica numa subpasta, com o seu plano de voo)")}">${IDIOMA.t("✂ Partir…")}</button></div>`;
    const l = v.partes.lista, pre = `${dois(b.numero)}.${dois(v.numero)}`;
    return `<h2 style="margin-top:12px">${IDIOMA.t("Partes ({n})", { n: l.length })}</h2>
      ${partesDesatualizadas(v) ? '<div class="alerta">' + IDIOMA.t("As partes foram feitas com outra geometria ou outros parâmetros: estão desatualizadas.") + '</div>' : ""}
      <ul class="lista-info">${l.map((q, i) => `<li style="cursor:pointer" data-parte="${q.id}"><span><i class="marca-parte" style="display:inline-block;vertical-align:middle;background:${corParte(i)}"></i> ${IDIOMA.t("{pre}.{numero} · Parte {numero}", { pre, numero: dois(q.numero) })}</span>
        <span class="fim">${minutosTxt(q.minutos)} · ${q.linhas_n === 1 ? IDIOMA.t("1 linha") : IDIOMA.t("{n} linhas", { n: q.linhas_n })}</span></li>`).join("")}</ul>
      <p class="tenue">${v.partes.modo === "numero" ? IDIOMA.t("Partido em {n} partes de tempo parecido", { n: l.length }) : IDIOMA.t("Partido em voos até {min} min", { min: dec(v.partes.valor) })}. ${IDIOMA.t("Os minutos não contam a ida e volta desde a descolagem.")}</p>
      <div class="botoes"><button class="mini" data-acao="partir">${IDIOMA.t("✂ Partir de novo…")}</button><button class="mini perigo" data-acao="desfazer-partes">${IDIOMA.t("Desfazer as partes")}</button></div>`;
  }
  function textoCoords(v) {
    const loc = locDe(v), t = loc?.tabela || [];
    const sis = loc?.sistema || "PT-TM06", [cm, cp] = sis === "PT-TM06" ? ["M", "P"] : ["E", "N"];
    const cab = formatoCoords === "tm06" ? ["Vértice", `${cm} (${sis})`, `${cp} (${sis})`, "Distância (m)"] : ["Vértice", "Latitude", "Longitude", "Distância (m)"];
    const filas = t.map((f) => (formatoCoords === "decimal" ? [f.n, f.lat.toFixed(7), f.lon.toFixed(7)] : formatoCoords === "gms" ? [f.n, f.lat_gms, f.lon_gms] : [f.n, Number(f.m).toFixed(2), Number(f.p).toFixed(2)]).concat(Math.round(f.dist)));
    return [cab, ...filas].map((f) => f.join("\t")).join("\n");
  }
  async function copiar(texto, msg) {
    try { await navigator.clipboard.writeText(texto); }
    catch { const a = Object.assign(document.createElement("textarea"), { value: texto }); document.body.append(a); a.select(); document.execCommand("copy"); a.remove(); }
    avisar(msg, "ok", 2500);
  }
  $("#lado-dir").addEventListener("toggle", (e) => { if (e.target.id === "det-coords") { coordsAbertas = e.target.open; guardar("coords-abertas", coordsAbertas ? "1" : "0"); } }, true);
  $("#lado-dir").addEventListener("click", (e) => {
    if (e.target.closest("[data-fechar]")) return selecionar(null);
    const lp = e.target.closest("li[data-parte]");
    if (lp) return selecionar({ tipo: "parte", id: lp.dataset.parte });
    const zona = e.target.closest("[data-zona]");
    if (zona) { const z = zonasUAS.find((q) => q.id === zona.dataset.zona); if (z) { selecionar({ tipo: "zona", id: z.id }); enquadrar(z.aneis[0]); } return; }
    const lin = e.target.closest("[data-linha]");
    if (lin) { const li = linhaDe(lin.dataset.linha); if (li) { selecionar({ tipo: "linha", id: li.id }); enquadrar(li.coords); } return; }
    const acao = e.target.closest("[data-acao]")?.dataset.acao, s = E.sel;
    if (!acao || !s) return;
    if (s.tipo === "bloco") {
      const b = blocoDe(s.id);
      if (acao === "importar") importar(b.id);
      else if (acao === "novo-voo") comecarDesenho();
      else if (acao === "nova-executada") comecarExecutada(b.id);
      else if (acao === "pasta-bloco") abrirPasta(b.pasta);
      else if (acao === "relatorio") relatorio(b.id);
      else if (acao === "formas-ficheiro") formasVoos(b.id, "ficheiro");
      else if (acao === "formas-cad") formasVoos(b.id, "cad");
      else if (acao === "apagar-pedidos") { const n = b.pedidos.length; mudar(() => { b.pedidos = []; }); apagado(n === 1 ? IDIOMA.t("1 pedido tirado do bloco; os ficheiros importados ficam na pasta.") : IDIOMA.t("{n} pedidos tirados do bloco; os ficheiros importados ficam na pasta.", { n })); }
      else if (acao === "apagar-bloco") { const nome = nomeBloco(b); mudar(() => { E.projeto.blocos = blocos().filter((x) => x !== b); E.sel = null; }); selecionar(null); apagado(IDIOMA.t("Bloco “{b}” apagado, com {n} voo(s). As pastas só mudam ao guardar; as que tiverem ficheiros seus ficam.", { b: nome, n: b.voos.length })); }
      return;
    }
    if (s.tipo === "executada") {
      const { bloco: b, ex } = executadaDe(s.id);
      if (acao === "marcar-voados") abrirVoados(b, [ex.linha], ex.nome || IDIOMA.t("Linha executada"));
      else if (acao === "enquadrar") enquadrar(ex.linha);
      else if (acao === "apagar-executada") { mudar(() => { b.executadas = b.executadas.filter((x) => x !== ex); E.sel = null; }); selecionar(null); }
      return;
    }
    if (s.tipo === "pedido") {
      const { bloco, pedido } = pedidoDe(s.id);
      if (acao === "novo-voo") { selecionar({ tipo: "bloco", id: bloco.id }); comecarDesenho(); }
      else if (acao === "apagar-pedido") { mudar(() => { bloco.pedidos = bloco.pedidos.filter((p) => p !== pedido); E.sel = null; }); selecionar(null); }
      return;
    }
    if (s.tipo === "parte") {
      const { bloco: b, voo: v, parte: q } = parteDe(s.id);
      e.preventDefault();
      if (acao === "copiar-nome") copiar(nomeVoo(b, q), IDIOMA.t("Nome copiado."));
      else if (acao === "enquadrar") enquadrar(q.linha);
      else if (acao === "pasta-parte") abrirPasta(`${b.pasta}/${v.pasta}/${q.pasta}`);
      else if (acao === "ver-pai") selecionar({ tipo: "voo", id: v.id });
      else if (acao === "plano-parte") mudarModo("plano");
      return;
    }
    if (s.tipo !== "voo") return;
    const { bloco: b, voo: v } = vooDe(s.id);
    if (acao === "copiar-nome") copiar(nomeVoo(b, v), IDIOMA.t("Nome copiado."));
    else if (acao === "usar-sugestao") { mudar(() => { v.descricao = sugestaoDescricao(v); }); }
    else if (acao === "copiar-coords") copiar(textoCoords(v), IDIOMA.t("Coordenadas copiadas."));
    else if (acao === "prolongar-fim") comecarDesenho(v.id, "fim");
    else if (acao === "prolongar-inicio") comecarDesenho(v.id, "inicio");
    else if (acao === "inverter") { mudar(() => v.linha.reverse()); pedirLocTodos(50); }
    else if (acao === "enquadrar") enquadrar(v.linha);
    else if (acao === "pasta-voo") abrirPasta(`${b.pasta}/${v.pasta}`);
    else if (acao === "partir") abrirPartir(v);
    else if (acao === "desfazer-partes") { mudar(() => { delete v.partes; }); apagado(IDIOMA.t("Partes de “{v}” desfeitas. As pastas só mudam ao guardar; as que tiverem ficheiros seus ficam.", { v: nomeVoo(b, v) })); }
    else if (acao === "apagar-voo") apagarVoo(b, v);
  });
  $("#lado-dir").addEventListener("change", (e) => {
    const t = e.target, s = E.sel;
    if (t.id === "coords-formato") { formatoCoords = t.value; guardar("coords", formatoCoords); desenharInfo(); return; }
    if (!s) return;
    if (t.dataset.blocoCampo && s.tipo === "bloco") {
      const b = blocoDe(s.id), k = t.dataset.blocoCampo;
      mudar(() => { b[k] = k === "numero" ? Math.max(0, Math.round(Number(t.value) || 0)) : t.value.trim(); });
    } else if (t.dataset.vooCampo && s.tipo === "voo") {
      const { voo } = vooDe(s.id), k = t.dataset.vooCampo;
      mudar(() => { voo[k] = k === "numero" ? Math.max(0, Math.round(Number(t.value) || 0)) : k === "notas" ? t.value : t.value.trim(); });
    } else if (t.dataset.parteCampo && s.tipo === "parte") {
      const { parte: q } = parteDe(s.id), k = t.dataset.parteCampo;
      mudar(() => { q[k] = t.value; });
    } else if (t.dataset.vooBloco !== undefined && s.tipo === "voo") {
      const { bloco, voo } = vooDe(s.id), para = blocoDe(t.value);
      if (para && para !== bloco) mudar(() => { bloco.voos = bloco.voos.filter((x) => x !== voo); voo.numero = Math.max(0, ...para.voos.map((x) => x.numero)) + 1; voo.pasta = ""; para.voos.push(voo); });
    } else if (t.dataset.executadaCampo && s.tipo === "executada") {
      const { ex } = executadaDe(s.id), k = t.dataset.executadaCampo;
      mudar(() => { ex[k] = t.value.trim(); });
    } else if (t.dataset.pedidoBloco !== undefined && s.tipo === "pedido") {
      const { bloco, pedido } = pedidoDe(s.id), para = blocoDe(t.value);
      if (para && para !== bloco) mudar(() => { bloco.pedidos = bloco.pedidos.filter((x) => x !== pedido); para.pedidos.push(pedido); });
    }
  });

  /* ================================================================ projeto: abrir, criar, importar, gravar */
  function estadoGravar(texto, classe) {
    const el = $("#estado-gravar");
    el.className = classe || (E.sujo ? "sujo" : "");
    el.textContent = texto ?? (!E.projeto ? "" : E.conflito ? IDIOMA.t("Projeto alterado noutro lado: reabra-o") : E.sujo ? IDIOMA.t("Alterações por guardar") : IDIOMA.t("Tudo guardado"));
    $("#btn-gravar").disabled = !E.projeto || E.aGravar || E.conflito;
    $("#btn-desfazer").disabled = !E.hist.length; $("#btn-refazer").disabled = !E.refazer.length;
    $("#f-desenhar").disabled = !E.projeto;
    $("#modo-voos").hidden = !E.projeto;
    if (!E.projeto && E.modo !== "preparacao") mudarModo("preparacao");
    $("#contexto").innerHTML = E.projeto ? `<strong>${esc(E.projeto.nome)}</strong>` : "";
  }
  function atualizarTudo() { desenharLista(); desenharDireita(); estadoGravar(); pedirDesenho(); for (const f of ganchos.atualizar) f(); }
  // sub-separadores Preparação | Plano de voo: o mapa é o mesmo; muda o painel da esquerda
  function mudarModo(m) {
    if (m === E.modo || (m === "plano" && !E.projeto)) return;
    if (E.desenho) { E.desenho = null; ferramenta(); }
    E.modo = m;
    for (const b of document.querySelectorAll("#modo-voos [data-modo]")) b.setAttribute("aria-pressed", String(b.dataset.modo === m));
    $("#lado-esq").hidden = m === "plano";
    $("#plano-voos").hidden = m !== "plano";
    for (const id of ["#f-desenhar", "#f-poligono", "#f-retangulo", "#f-dividir", "#l-encaixe"]) $(id).hidden = m === "plano";
    E.vertice = null;
    desenharDireita(); pedirDesenho();
    for (const f of ganchos.modo) f(m);
  }
  document.querySelectorAll("#modo-voos [data-modo]").forEach((b) => { b.onclick = () => mudarModo(b.dataset.modo); });
  async function abrir(pasta, enquadra = true) {
    try {
      const r = await pedir(`/api/voos/projeto?pasta=${encodeURIComponent(pasta)}`);
      Object.assign(E, { pasta: r.pasta, projeto: r.projeto, sel: null, desenho: null, sujo: false, conflito: false, hist: [], refazer: [] });
      E.loc.clear(); guardar("ultimo", r.pasta);
      history.replaceState(null, "", `?pasta=${encodeURIComponent(r.pasta)}`);
      desenharEsquerda(); desenharDireita(); estadoGravar(); ferramenta();
      if (enquadra) { const pts = pontosDe(blocos()); if (pts.length) enquadrar(pts); }
      pedirLocTodos(50); carregarEnergia();
      if (E.base && (E.base.caop?.pais || "PT") !== paisAtual()) carregarEstadoLimites();   // limites do país do projeto
      if (importarPendente) { const pid = importarPendente; importarPendente = ""; importarPlanos(pid); }
    } catch (e) { avisar(e.message, "erro", 9000); }
  }
  function fechar() {
    if (E.sujo && !confirm(IDIOMA.t("Há alterações por guardar. Fechar mesmo assim?"))) return;
    Object.assign(E, { pasta: null, projeto: null, sel: null, desenho: null, sujo: false, conflito: false, hist: [], refazer: [] });
    energia = null;
    history.replaceState(null, "", location.pathname);
    carregarBase().then(() => { desenharEsquerda(); desenharDireita(); estadoGravar(); ferramenta(); });
  }
  async function importar(blocoId) {
    try {
      const r = await pedir("/api/voos/importar", { pasta: E.pasta });
      if (r.cancelado) return;
      const b = blocoDe(blocoId);
      mudar(() => {
        for (const f of r.feicoes) b.pedidos.push({ id: id8(), nome: f.nome, origem: r.ficheiro, tipo: f.tipo, coords: f.coords });
        if (!E.projeto.codigo && r.sugestao_codigo) E.projeto.codigo = r.sugestao_codigo;
      });
      E.pedidosAbertos.add(b.id);
      desenharEsquerda(); enquadrar(r.feicoes.flatMap((f) => f.coords));
      avisar(IDIOMA.t("{n} pedido(s) importado(s) de {ficheiro}.", { n: r.feicoes.length, ficheiro: r.ficheiro }), "ok");
    } catch (e) { avisar(e.message, "erro", 9000); }
  }
  /* voos a partir de formas: linhas e polígonos de um ficheiro ou do CAD do projeto ligado (servidor: voos.formas_voos) */
  let formas = null;                                                 // { blocoId, lista }
  async function formasVoos(blocoId, fonte) {
    try {
      const r = await pedir("/api/voos/formas", { fonte, projeto: E.projeto });
      if (r.cancelado) return;
      formas = { blocoId, lista: r.formas };
      $("#formas-origem").textContent = IDIOMA.t("{n} forma(s) de {ficheiro}: as fechadas dão voos em área, as abertas dão corredores.", { n: r.formas.length, ficheiro: r.ficheiro });
      $("#formas-lista").innerHTML = r.formas.map((f, i) => `<label><input type="checkbox" data-forma="${i}" checked><span>${esc(f.nome)}</span>
        <span class="tenue">${f.tipo === "area" ? IDIOMA.t("Área") : IDIOMA.t("Corredor")}</span><span class="tenue">${f.tipo === "area" ? ha(areaM2(f.linha)) : metros(comprimento(f.linha))}</span></label>`).join("");
      $("#dlg-formas").showModal();
    } catch (e) { avisar(e.message, "erro", 9000); }
  }
  $("#formas-todas").onclick = () => { for (const c of document.querySelectorAll("#formas-lista input")) c.checked = true; };
  $("#formas-cancelar").onclick = () => $("#dlg-formas").close();
  $("#formas-criar").onclick = () => {
    const b = formas && blocoDe(formas.blocoId);
    const escolhidas = b ? [...document.querySelectorAll("#formas-lista input:checked")].map((c) => formas.lista[+c.dataset.forma]) : [];
    $("#dlg-formas").close();
    if (!escolhidas.length) return;
    mudar(() => {
      let n = Math.max(0, ...b.voos.map((v) => v.numero));
      for (const f of escolhidas) b.voos.push({ id: id8(), numero: ++n, tipo: f.tipo, distrito: "", concelho: "", descricao: f.nome, estado: "planeado", notas: "", linha: f.linha.map((c) => [...c]), pasta: "" });
    });
    E.fechados.delete(b.id);
    atualizarTudo(); pedirLocTodos(50); enquadrar(escolhidas.flatMap((f) => f.linha));
    avisar(IDIOMA.t("{n} voo(s) criado(s) em {b}.", { n: escolhidas.length, b: nomeBloco(b) }), "ok");
  };
  /* planos do Fotogrametria › Planear (servidor: voos.planos_fotogrametria_voos; os originais não mudam) */
  const BLOCO_IMPORTADOS = "Importados da Fotogrametria";
  let importarPendente = new URLSearchParams(location.search).get("importar_planos") || "";
  async function importarPlanos(pid) {
    if (!E.projeto) return;
    try {
      const r = await pedir("/api/voos/planos-fotogrametria?projeto=" + encodeURIComponent(pid));
      if (!r.voos.length) { avisar(IDIOMA.t("O projeto {pid} não tem planos no Fotogrametria › Planear.", { pid })); return; }
      let b = blocos().find((x) => x.nome === BLOCO_IMPORTADOS);
      const jaHavia = !!b;
      mudar(() => {
        if (!b) { b = { id: id8(), numero: Math.max(0, ...blocos().map((x) => x.numero)) + 1, nome: BLOCO_IMPORTADOS, pasta: "", pedidos: [], voos: [] }; E.projeto.blocos.push(b); }
        let n = Math.max(0, ...b.voos.map((v) => v.numero));
        for (const v of r.voos) b.voos.push({ id: id8(), numero: ++n, tipo: v.tipo, distrito: "", concelho: "", descricao: v.nome, estado: "planeado", notas: "", linha: v.linha, pasta: "", plano: v.plano });
        if (!E.projeto.ligacao?.projeto) E.projeto.ligacao = { projeto: pid };
      });
      E.fechados.delete(b.id);
      selecionar({ tipo: "bloco", id: b.id }); desenharEsquerda(); pedirLocTodos(50);
      enquadrar(r.voos.flatMap((v) => v.linha));
      avisar(jaHavia ? IDIOMA.t("{n} plano(s) de {projeto} acrescentado(s) ao bloco \"{bloco}\", que já existia (veja se não ficaram repetidos).", { n: r.voos.length, projeto: pid, bloco: BLOCO_IMPORTADOS })
        : IDIOMA.t("{n} plano(s) de {projeto} importado(s) para o bloco \"{bloco}\". Guarde para criar as pastas.", { n: r.voos.length, projeto: pid, bloco: BLOCO_IMPORTADOS }), jaHavia ? "" : "ok", 9000);
    } catch (e) { avisar(e.message, "erro", 9000); }
  }
  async function abrirPasta(sub) {
    try { await pedir("/api/voos/abrir-pasta", { pasta: E.pasta, sub }); } catch (e) { avisar(e.message, "erro"); }
  }
  async function gravar(soDados = false) {
    if (!E.projeto || E.aGravar || E.conflito || E.desenho) return;
    E.aGravar = true; estadoGravar(soDados ? IDIOMA.t("A guardar…") : IDIOMA.t("A guardar e a atualizar as pastas…"));
    const enviado = JSON.stringify(E.projeto);
    try {
      const r = await pedir("/api/voos/gravar", { pasta: E.pasta, projeto: E.projeto, so_dados: soDados });
      E.projeto.revisao = r.projeto.revisao;                         // do servidor só vêm a revisão e as pastas criadas
      for (const nb of r.projeto.blocos) {
        const b = blocoDe(nb.id);
        if (!b) continue;
        b.pasta = nb.pasta;
        for (const nv of nb.voos) { const v = b.voos.find((x) => x.id === nv.id); if (v) { v.pasta = nv.pasta; pastasPartes(nv, v); } }
      }
      const igual = JSON.parse(enviado); igual.revisao = E.projeto.revisao;
      E.porGuardar = false;
      const semPastas = (p) => JSON.stringify({ ...p, blocos: p.blocos.map((b) => ({ ...b, pasta: "", voos: b.voos.map((v) => ({ ...v, pasta: "",
        partes: v.partes && { ...v.partes, lista: v.partes.lista.map((q) => ({ ...q, pasta: "" })) } })) })) });
      if (!soDados) E.sujo = semPastas(E.projeto) !== semPastas(igual);
      for (const a of r.avisos || []) avisar(a, "", 10000);
      if (!soDados) avisar(IDIOMA.t("Projeto guardado; pastas, KML e CSV atualizados."), "ok", 3000);
    } catch (e) {
      if (e.dados?.conflito) E.conflito = true;
      avisar(e.message, "erro", 12000);
    }
    E.aGravar = false; desenharDireita(); estadoGravar();
  }
  setInterval(() => { if (E.sujo && E.porGuardar && !arrasto) gravar(true); }, 60000);   // guarda só os dados (sem mexer nas pastas) de minuto a minuto
  window.addEventListener("beforeunload", (e) => { if (E.sujo) { e.preventDefault(); e.returnValue = ""; } });

  /* ================================================================ arranque */
  async function carregarBase() { try { E.base = await pedir("/api/voos/estado"); } catch (e) { avisar(e.message, "erro"); } }
  async function carregarEstadoLimites() {                           // limites do país do projeto (CAOP ou IBGE)
    const pais = paisAtual();
    try { const r = await pedir(`/api/voos/estado?pais=${pais}`); if (E.base && pais === paisAtual()) { E.base.caop = r.caop; desenharDadosBase(); } } catch (e) { console.warn(e); }
  }
  $("#btn-gravar").onclick = () => gravar();
  $("#btn-desfazer").onclick = () => { desfazer(E.refazer, E.hist); pedirLocTodos(); };
  $("#btn-refazer").onclick = () => { desfazer(E.hist, E.refazer); pedirLocTodos(); };
  $("#f-mover").onclick = () => { E.desenho = null; ferramenta(); };
  const botaoDesenho = (tipo) => () => (E.desenho?.tipo === tipo ? (E.desenho = null, ferramenta()) : (E.desenho = null, comecarDesenho(null, "fim", tipo)));
  $("#f-desenhar").onclick = botaoDesenho("corredor");
  $("#f-poligono").onclick = botaoDesenho("area");
  $("#f-retangulo").onclick = botaoDesenho("retangulo");
  $("#f-dividir").onclick = () => (E.desenho?.tipo === "dividir" ? (E.desenho = null, ferramenta()) : (E.desenho = null, comecarDividir()));
  $("#zoom-mais").onclick = () => zoom(1); $("#zoom-menos").onclick = () => zoom(-1);
  $("#ver-tudo").onclick = () => { const b = E.sel?.tipo === "bloco" ? [blocoDe(E.sel.id)] : blocos(); const pts = pontosDe(b); pts.length ? enquadrar(pts) : (E.vista = { x: 0.4772, y: 0.3795, z: 6.6 }, pedirDesenho()); };
  $("#fundo").value = E.fundo;
  $("#fundo").onchange = (e) => { E.fundo = e.target.value; guardar("fundo", E.fundo); pedirDesenho(); };
  for (const k of ["limites", "zonas", "energia", "aneis", "encaixe"]) {
    $(`#c-${k}`).checked = E.camadas[k];
    $(`#c-${k}`).onchange = (e) => { E.camadas[k] = e.target.checked; guardar(k, e.target.checked ? "1" : "0"); pedirDesenho(); };
  }
  let pastaMae = guardado("pasta-mae", "");
  const mostrarPastaMae = () => { $("#novo-pasta").textContent = pastaMae || "(nenhuma pasta escolhida)"; };
  mostrarPastaMae();
  $("#novo-escolher").onclick = async () => { const r = await pedir("/api/escolher-pasta", { titulo: IDIOMA.t("Pasta onde criar o projeto de voos"), inicial: pastaMae }); if (r.pasta) { pastaMae = r.pasta; guardar("pasta-mae", pastaMae); mostrarPastaMae(); } };
  $("#novo-cancelar").onclick = () => $("#dlg-novo").close();
  $("#novo-criar").onclick = async () => {
    try {
      const r = await pedir("/api/voos/criar", { pasta_mae: pastaMae, nome: $("#novo-nome").value, codigo: $("#novo-codigo").value });
      $("#dlg-novo").close(); await abrir(r.pasta, false);
    } catch (e) { avisar(e.message, "erro", 9000); }
  };
  new ResizeObserver(pedirDesenho).observe($("#mapa-caixa"));
  /* ================================================================ relatório do bloco (servidor: voos_relatorio.py) */
  function mosaicoFoto(fonte, z, x, y) {                             // à parte dos do ecrã: com CORS, para a imagem se poder exportar
    return new Promise((feito) => {
      const n = 2 ** z;
      if (y < 0 || y >= n) return feito(null);
      const m = new Image(), t = setTimeout(() => feito(null), 12000);
      m.crossOrigin = "anonymous";
      m.onload = () => { clearTimeout(t); feito(m); };
      m.onerror = () => { clearTimeout(t); feito(null); };
      m.src = FONTES[fonte].url(z, ((x % n) + n) % n, y);
    });
  }
  // Imagem (JPEG, data URL) do mapa enquadrado nos pontos dados, só com o bloco indicado. Usa o desenho do ecrã
  // (zonas, limites, pedidos, voos) numa tela à parte; o que está no ecrã não muda.
  async function fotografar(pontos, sel, bloco, comFundo = true, larg = 900, alt = 560, dens = 2) {
    const xs = pontos.map((p) => lonX(p[0])), ys = pontos.map((p) => latY(p[1]));
    const xa = Math.min(...xs), xb = Math.max(...xs), ya = Math.min(...ys), yb = Math.max(...ys);
    const z = Math.max(5, Math.min(17.3, Math.log2(Math.min((larg * 0.82) / Math.max(xb - xa, 1e-9), (alt * 0.72) / Math.max(yb - ya, 1e-9)) / 256)));
    const vista = { x: (xa + xb) / 2, y: (ya + yb) / 2, z }, px = 256 * 2 ** z;
    const caixa = [xLon(vista.x - larg / 2 / px), yLat(vista.y + alt / 2 / px), xLon(vista.x + larg / 2 / px), yLat(vista.y - alt / 2 / px)];
    // mosaicos do fundo
    const fonte = FONTES[E.fundo] ? E.fundo : "satelite", f = FONTES[fonte];
    const tz = Math.max(0, Math.min(f.max, Math.ceil(z))), lado = 256 * 2 ** (z - tz), n = 2 ** tz;
    const x0 = vista.x * n - larg / 2 / lado, y0 = vista.y * n - alt / 2 / lado, pecas = [];
    if (comFundo) for (let ty = Math.floor(y0); ty <= Math.floor(y0 + alt / lado); ty++)
      for (let tx = Math.floor(x0); tx <= Math.floor(x0 + larg / lado); tx++)
        pecas.push(mosaicoFoto(fonte, tz, tx, ty).then((m) => ({ m, x: (tx - x0) * lado, y: (ty - y0) * lado })));
    // limites da CAOP desta vista (ficam na mesma memória dos do ecrã)
    if (caopPais !== paisAtual()) limparCaop();
    const niveis = niveisCaop(z);
    for (const nivel of niveis) {
      try {
        const r = await pedir(`/api/voos/caop?pais=${paisAtual()}&nivel=${nivel}&bbox=${caixa.map((v) => v.toFixed(5)).join(",")}`);
        if (!r.demasiados) for (const q of r.feicoes) if (!caop[nivel].itens.has(q.codigo)) caop[nivel].itens.set(q.codigo, q);
      } catch (e) { console.warn(e); }
    }
    // zonas UAS desta vista (o ecrã só tem as da parte à vista)
    let zonasFoto = zonasUAS;
    try { zonasFoto = (await pedir(`/api/voos/zonas?pais=${paisAtual()}&caixa=${caixa.map((v) => v.toFixed(5)).join(",")}`)).zonas; } catch (e) { console.warn(e); }
    const fundo = await Promise.all(pecas);
    // a partir daqui é tudo de seguida (sem esperas): troca-se o estado, desenha-se e repõe-se
    const tela = document.createElement("canvas");
    tela.width = larg * dens; tela.height = alt * dens;
    const antes = { ctx, W, H, vista: E.vista, sel: E.sel, vertice: E.vertice, rato: E.rato, camadas: E.camadas, projeto: E.projeto, zonas: zonasUAS };
    try {
      ctx = tela.getContext("2d"); ctx.setTransform(dens, 0, 0, dens, 0, 0);
      W = larg; H = alt; emFoto = true; zonasUAS = zonasFoto;
      Object.assign(E, { vista, sel, vertice: null, rato: null, camadas: { limites: true, zonas: true, aneis: false }, projeto: { ...antes.projeto, blocos: [bloco] } });
      ctx.fillStyle = "#12161a"; ctx.fillRect(0, 0, W, H);
      for (const p of fundo) if (p.m) ctx.drawImage(p.m, p.x, p.y, lado + 0.5, lado + 0.5);
      desenharZonas(); desenharLimites(); desenharProjeto();
      // escala, norte e crédito do fundo
      const mpp = mPorPx(yLat(vista.y)), alvo = mpp * 130, pot = 10 ** Math.floor(Math.log10(alvo));
      const bonito = [1, 2, 5, 10].map((k) => k * pot).filter((v) => v <= alvo).pop(), cb = bonito / mpp;
      ctx.setLineDash([]); ctx.lineCap = "butt";
      for (const [esp, cor] of [[6, "rgba(0,0,0,.75)"], [3, "#fff"]]) {
        ctx.beginPath(); ctx.moveTo(16, H - 22); ctx.lineTo(16, H - 15); ctx.lineTo(16 + cb, H - 15); ctx.lineTo(16 + cb, H - 22);
        ctx.lineWidth = esp; ctx.strokeStyle = cor; ctx.stroke();
      }
      rotulo(metros(bonito), 16 + cb / 2, H - 28, 12, "#fff", 700);
      ctx.beginPath(); ctx.moveTo(W - 26, 16); ctx.lineTo(W - 17, 42); ctx.lineTo(W - 26, 36); ctx.lineTo(W - 35, 42); ctx.closePath();
      ctx.lineWidth = 2.5; ctx.strokeStyle = "rgba(0,0,0,.75)"; ctx.stroke(); ctx.fillStyle = "#fff"; ctx.fill();
      rotulo("N", W - 26, 54, 12, "#fff", 700);
      if (comFundo) { ctx.font = '500 9px "Segoe UI", sans-serif'; rotulo(f.credito, W - 8 - ctx.measureText(f.credito).width / 2, H - 10, 9, "#fff", 500); }
    } finally {
      ctx = antes.ctx; W = antes.W; H = antes.H; emFoto = false; zonasUAS = antes.zonas;
      Object.assign(E, { vista: antes.vista, sel: antes.sel, vertice: antes.vertice, rato: antes.rato, camadas: antes.camadas, projeto: antes.projeto });
    }
    try { return tela.toDataURL("image/jpeg", 0.86); }
    catch (e) { if (!comFundo) throw e; return fotografar(pontos, sel, bloco, false, larg, alt, dens); }   // fundo sem licença para exportar: vai sem ele
  }
  let aRelatar = false;
  async function relatorio(blocoId, op = {}) {
    if (aRelatar || E.desenho || !blocoDe(blocoId)) return null;
    aRelatar = true;
    try {
      if (E.sujo || !blocoDe(blocoId).pasta) await gravar();        // o relatório faz-se do que está gravado
      const b = blocoDe(blocoId);
      if (E.sujo || !b.pasta) { avisar(IDIOMA.t("O projeto não ficou guardado; o relatório não foi feito."), "erro"); return null; }
      avisar(IDIOMA.t("A fazer o relatório do bloco (mapas e PDF)…"), "", 6000);
      const imagens = { geral: await fotografar(pontosDe([b]), { tipo: "bloco", id: b.id }, b), voos: {} };
      for (const v of b.voos) if (temGeo(v)) imagens.voos[v.id] = await fotografar(v.linha, { tipo: "voo", id: v.id }, b);
      const r = await pedir("/api/voos/relatorio", { pasta: E.pasta, bloco: b.id, imagens, pdf: op.pdf !== false, abrir: op.abrir !== false });
      avisar(IDIOMA.t("Relatório feito: {n}", { n: r.pdf || r.html }), "ok", 8000);
      if (r.aviso) avisar(r.aviso, "", 12000);
      return r;
    } catch (e) {
      avisar(IDIOMA.t("Não foi possível fazer o relatório: ") + e.message, "erro", 12000);
      return null;
    } finally { aRelatar = false; pedirDesenho(); }
  }

  /* partir um voo em partes (etapa 3; servidor: voos.partir_voos e voo_plano.partir_com) */
  const CORES_PARTES = ["#4fc3f7", "#ff8a65", "#aed581", "#ba68c8", "#4db6ac", "#f06292", "#9575cd", "#ffd54f"];
  const corParte = (i) => CORES_PARTES[i % CORES_PARTES.length];
  const minutosTxt = (m) => `${dec(Math.round((Number(m) || 0) * 10) / 10)} min`;
  let partir = null;                                                 // { vooId, modo, valor, partes } enquanto o diálogo está aberto
  let padroesPlano = null;                                           // parâmetros por omissão do plano (para a assinatura)
  async function carregarPadroesPlano() {
    if (padroesPlano) return;
    try { padroesPlano = (await pedir("/api/voos/plano/opcoes")).padroes || {}; if (E.projeto) atualizarTudo(); } catch (e) { console.warn(e); }
  }
  const larguraPlano = () => Math.max(40, Math.min(200, Math.round(2 * (E.projeto?.meia_largura || 20))));   // como no voos_plano.js
  function assinaturaPartes(v) {                                     // geometria, tipo e parâmetros do plano que mudam as partes
    const par = { ...(padroesPlano || {}), largura: larguraPlano(), ...(v.plano?.parametros || {}) };
    const chaves = Object.keys(par).filter((k) => (k in (padroesPlano || {}) || k === "largura") && !["exportar_para", "pitch", "gcp_espaco"].includes(k)
      && !(k === "largura" && eArea(v))).sort();
    return JSON.stringify([v.linha.map((p) => [+Number(p[0]).toFixed(7), +Number(p[1]).toFixed(7)]), v.tipo || "corredor", chaves.map((k) => [k, par[k] ?? null])]);
  }
  const partesDesatualizadas = (v) => !!(v.partes && padroesPlano && v.partes.assinatura !== assinaturaPartes(v));
  function pastasPartes(de, para) {                                  // as subpastas das partes vêm do servidor e não se desfazem
    for (const q of para.partes?.lista || []) { const a = de.partes?.lista?.find((x) => x.id === q.id); if (a) q.pasta = a.pasta; }
  }
  function vooAtual() {                                              // { bloco, voo } ou, numa parte, { bloco, voo: parte, pai }
    if (E.sel?.tipo === "voo") return vooDe(E.sel.id);
    if (E.sel?.tipo === "parte") { const r = parteDe(E.sel.id); return r && { bloco: r.bloco, voo: r.parte, pai: r.voo }; }
    return null;
  }
  const comPlano = (v) => v.plano || { parametros: { largura: larguraPlano() }, descolagem: null, gcps: [], exportado_em: null };
  function abrirPartir(v) {
    const r = vooDe(v.id);
    partir = { vooId: v.id, partes: null };
    $("#partir-voo").textContent = nomeVoo(r.bloco, v);
    const modo = v.partes?.modo || "minutos";
    $(`#partir-modo-${modo}`).checked = true;
    $("#partir-valor").value = v.partes?.valor || (modo === "numero" ? 3 : 15);
    rotuloPartir(); limparPartir();
    $("#dlg-partir").showModal();
  }
  function rotuloPartir() { $("#partir-rotulo").textContent = $("#partir-modo-numero").checked ? IDIOMA.t("Número de partes") : IDIOMA.t("Minutos por voo (máximo)"); }
  function limparPartir() {
    if (partir) partir.partes = null;
    $("#partir-lista").innerHTML = ""; $("#partir-avisos").innerHTML = ""; $("#partir-criar").disabled = true;
    pedirDesenho();
  }
  $("#dlg-partir").addEventListener("change", (e) => { if (e.target.name === "partir-modo") rotuloPartir(); limparPartir(); });
  $("#partir-valor").addEventListener("input", limparPartir);
  $("#partir-cancelar").onclick = () => $("#dlg-partir").close();
  $("#dlg-partir").addEventListener("close", () => { partir = null; pedirDesenho(); });
  $("#partir-calcular").onclick = async () => {
    const r = partir && vooDe(partir.vooId);
    if (!r) return;
    const modo = $("#partir-modo-numero").checked ? "numero" : "minutos", valor = Number(String($("#partir-valor").value).replace(",", "."));
    if (!(valor > 0)) { $("#partir-avisos").innerHTML = '<div class="alerta">' + IDIOMA.t("Escreva um valor maior do que zero.") + '</div>'; return; }
    const proj = JSON.parse(JSON.stringify(E.projeto));              // sem plano ainda: a largura inicial do Plano de voo
    for (const b of proj.blocos) for (const v of b.voos) if (v.id === partir.vooId) v.plano = comPlano(v);
    const bt = $("#partir-calcular"); bt.disabled = true; bt.textContent = IDIOMA.t("A calcular…");
    try {
      const q = await pedir("/api/voos/partir", { projeto: proj, voo: partir.vooId, modo, valor });
      if (!partir) return;
      Object.assign(partir, { modo, valor, partes: q.ok ? q.partes : null });
      const pre = `${dois(r.bloco.numero)}.${dois(r.voo.numero)}`;
      $("#partir-lista").innerHTML = q.ok ? q.partes.map((p, i) => `<div data-prev="${i}"><i class="marca-parte" style="background:${corParte(i)}"></i>
        <span>${IDIOMA.t("{pre}.{n} · Parte {n}", { pre, n: dois(i + 1) })}</span><span>${minutosTxt(p.minutos)}</span><span class="tenue">${p.linhas_n === 1 ? IDIOMA.t("1 linha") : IDIOMA.t("{n} linhas", { n: p.linhas_n })}</span></div>`).join("") : "";
      $("#partir-avisos").innerHTML = (q.avisos || []).map((a) => `<div class="alerta">${esc(a)}</div>`).join("");
      $("#partir-criar").disabled = !q.ok;
      if (q.ok) enquadrar(q.partes.flatMap((p) => p.linha));
    } catch (e) { $("#partir-avisos").innerHTML = `<div class="alerta erro">${esc(e.message)}</div>`; }
    finally { bt.disabled = false; bt.textContent = IDIOMA.t("Calcular"); pedirDesenho(); }
  };
  $("#partir-criar").onclick = async () => {
    const r = partir && vooDe(partir.vooId), novas = partir?.partes;
    if (!r || !novas) return;
    const v = r.voo, antigas = v.partes?.lista || [];
    if (antigas.length && !confirm(IDIOMA.t("O voo já tem {n} partes. Substituí-las pelas {n2} novas?", { n: antigas.length, n2: novas.length }))) return;
    const { modo, valor } = partir;
    await carregarPadroesPlano();
    $("#dlg-partir").close();
    mudar(() => {
      v.plano = comPlano(v);
      const par = JSON.parse(JSON.stringify(v.plano.parametros || {}));
      v.partes = { modo, valor, assinatura: assinaturaPartes(v), lista: novas.map((p, i) => {
        const velha = antigas.find((x) => x.numero === i + 1);           // o mesmo número fica com o id e a subpasta
        return { id: velha?.id || id8(), numero: i + 1, tipo: p.tipo, linha: p.linha.map((c) => [...c]), minutos: p.minutos, linhas_n: p.linhas_n,
                 estado: "planeado", plano: { parametros: { ...par }, descolagem: null, gcps: [], exportado_em: null }, pasta: velha?.pasta || "" };
      }) };
    });
    E.partesAbertas.add(v.id);
    atualizarTudo();
    avisar(IDIOMA.t("{n} partes criadas. Ao guardar, cada uma fica numa subpasta do voo.", { n: novas.length }), "ok");
  };

  // API para o sub-separador Plano de voo (voos_plano.js) e para os ensaios
  window.VOOS = { E, abrir, gravar, enquadrar, selecionar, comecarDesenho, terminarDesenho, comecarExecutada, ecra, mundo, relatorio, fotografar,
    projeto: () => E.projeto, pasta: () => E.pasta, voo: vooAtual, parteDe,
    nomeVoo, mudar, pedirDesenho, mPorPx, avisar, pedir, dist, modo: () => E.modo, mudarModo, sujo: () => E.sujo,
    desenharPorCima: (f) => { ganchos.porCima = f; }, ratoMapa: (f) => { ganchos.rato = f; },
    aoAtualizar: (f) => ganchos.atualizar.push(f), aoMudarModo: (f) => ganchos.modo.push(f) };

  (async () => {
    await carregarBase();
    desenharEsquerda(); estadoGravar(); pedirDesenho();
    carregarPadroesPlano();
    carregarZonas();
    const pasta = new URLSearchParams(location.search).get("pasta");
    if (pasta) abrir(pasta);
    else if (importarPendente) avisar(IDIOMA.t("Abra ou crie um projeto de voos; depois os planos de {importarPendente} são importados.", { importarPendente }), "", 15000);
  })();
})();
