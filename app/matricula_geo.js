// matricula_geo.js — Restituir a descrição de uma matrícula (SIGEF). Sem página: testa-se com node.
//   - lerNumero(): números do Brasil e de Portugal ("7.502.645,000", "10,2956", "12.5");
//   - lerAngulo(): 150°56'43", 150 56 43, 150-56-43, 150,9453° → graus decimais;
//   - lerRumo(): 45°30' NE, N 45°30' E, S45°30'W/O, "NE 45°30'" → azimute;
//   - lerArea(): "05,69,79ha" (ha, ares, centiares), "5,6979 ha", "951,93 metros quadrados", "m²" → m²;
//   - lerTexto(): tabelas coladas (P01-P02 150°56'43" 10,2956m, várias por linha), memoriais em texto corrido
//     ("… distância de 10,44 m e azimute plano de 106°41'57" chega-se ao ponto 17, deste confrontando … com X …";
//     "… segue com azimute de … e distância de … até o vértice …") e linhas soltas (ângulo + distância);
//     apanha também a coordenada do vértice inicial, a área e os confrontantes (de cada lado ou por troços P01-P34);
//   - azimutes(): de cada lado, conforme o modo (azimute, rumo, ângulo horário ou interno a partir do azimute inicial);
//   - percorrer(): coordenadas, fecho (erro linear, 1:N), perímetro e área; distribuirBowditch() reparte o erro.
// Ângulos em graus; azimutes a partir do norte (da quadrícula), no sentido horário.
(function (raiz, fabrica) {
  const G = fabrica();
  if (typeof module === "object" && module.exports) module.exports = G;
  else raiz.MATRICULA_GEO = G;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // mensagens no idioma da interface (no node, sem tradução)
  const IDIOMA = (typeof window !== "undefined" && window.IDIOMA) ||
    { t: (f, v) => (v ? f.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : f) };
  const RAD = Math.PI / 180;
  const norm360 = (a) => ((a % 360) + 360) % 360;

  // "7.502.645,000" → 7502645; "10,2956" → 10.2956; "12.5" → 12.5; "1.234" (milhar) → 1234
  function lerNumero(t) {
    let s = String(t ?? "").trim().replace(/\s+/g, "").replace(/m$/i, "");
    if (!s) return NaN;
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
    else if (/^\d{1,3}(\.\d{3}){2,}$/.test(s)) s = s.replace(/\./g, "");
    const v = Number(s);
    return Number.isFinite(v) ? v : NaN;
  }

  // ângulo em graus, minutos e segundos (ou decimal)
  const RX_ANG = /(\d{1,3})\s*[°º˚o]\s*(\d{1,2})\s*['’´′]\s*(\d{1,2}(?:[.,]\d+)?)\s*(?:["”″]|'')?/;
  function lerAngulo(t) {
    const s = String(t ?? "").trim();
    let m = s.match(RX_ANG);
    if (m) return +m[1] + +m[2] / 60 + lerNumero(m[3]) / 3600;
    m = s.match(/^(\d{1,3})\s*[°º˚o]\s*(\d{1,2}(?:[.,]\d+)?)\s*['’´′]?$/);                  // 45°30'
    if (m) return +m[1] + lerNumero(m[2]) / 60;
    m = s.match(/^(\d{1,3})[\s-]+(\d{1,2})[\s-]+(\d{1,2}(?:[.,]\d+)?)$/);                   // 150 56 43 / 150-56-43
    if (m) return +m[1] + +m[2] / 60 + lerNumero(m[3]) / 3600;
    m = s.match(/^(\d{1,3}(?:[.,]\d+)?)\s*[°º˚]?$/);                                         // decimal
    if (m) return lerNumero(m[1]);
    return NaN;
  }

  // rumo (quadrante) → azimute. Aceita NE, SE, SW/SO, NW/NO antes ou depois do ângulo, e "N 45°30' E".
  function lerRumo(t) {
    const s = String(t ?? "").toUpperCase().replace(/\s+/g, " ").trim();
    let q = null, ang = NaN;
    let m = s.match(/^([NS])\s*(.+?)\s*([EWOL])$/);                     // N 45°30' E
    if (m) { q = m[1] + (m[3] === "E" || m[3] === "L" ? "E" : "W"); ang = lerAngulo(m[2]); }
    else {
      m = s.match(/^(.+?)\s*(NE|SE|SW|SO|NW|NO|NL|SL)$/) || s.match(/^(NE|SE|SW|SO|NW|NO|NL|SL)\s*(.+)$/);
      if (m) {
        const [a, b] = /^[NS]/.test(m[1]) && m[1].length === 2 ? [m[2], m[1]] : [m[1], m[2]];
        q = b.replace("O", "W").replace("L", "E"); ang = lerAngulo(a);
      }
    }
    if (!q || !Number.isFinite(ang) || ang > 90) return NaN;
    return { NE: ang, SE: 180 - ang, SW: 180 + ang, NW: norm360(360 - ang) }[q];
  }

  // área → m². "05,69,79ha" = 5 ha 69 a 79 ca; "5,6979 ha"; "951,93 metros quadrados"; "12.345,67 m²"
  function lerArea(t) {
    const s = String(t ?? "");
    let m = s.match(/(\d{1,4}),(\d{2}),(\d{2})\s*(?:ha|hectares?)/i);
    if (m) return +m[1] * 10000 + +m[2] * 100 + +m[3];
    m = s.match(/([\d.,]+)\s*(?:ha\b|hectares?)/i);
    if (m && Number.isFinite(lerNumero(m[1]))) return Math.round(lerNumero(m[1]) * 1e6) / 100;
    m = s.match(/([\d.,]+)\s*alqueires?\s+(paulistas?|mineiros?|goianos?|baianos?|do\s+norte)/i);
    if (m && Number.isFinite(lerNumero(m[1]))) {
      const k = m[2].toLowerCase(), m2 = k.startsWith("paulista") ? 24200 : k.startsWith("baiano") ? 96800 : k.includes("norte") ? 27225 : 48400;
      return Math.round(lerNumero(m[1]) * m2 * 100) / 100;
    }
    m = s.match(/([\d.,]+)\s*(?:m²|m2|metros?\s+quadrados)/i);
    if (m && Number.isFinite(lerNumero(m[1]))) return lerNumero(m[1]);
    return NaN;
  }

  const ANG = String.raw`\d{1,3}\s*[°º˚]\s*\d{1,2}\s*['’´′]\s*\d{1,2}(?:[.,]\d+)?\s*(?:["”″]|'')?`;
  const RUMO = String.raw`(?:[NS]\s*${ANG}\s*[EWOL]|${ANG}\s*(?:NE|SE|SW|SO|NW|NO)|(?:NE|SE|SW|SO|NW|NO)\s*${ANG})`;
  const DIST = String.raw`\d{1,3}(?:\.\d{3})*(?:,\d+)?|\d+(?:\.\d+)?`;
  const ID = String.raw`[A-Za-z]{0,6}[-_]?\d+[A-Za-z0-9]*`;

  // coordenada do vértice inicial: "X: 363.483,000 … Y: 7.502.645,000", "E 363483,00 m e N 7502645,00 m", "N=… E=…"
  function lerInicio(s) {
    const n = String.raw`(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d{5,8}(?:[.,]\d+)?)`;
    const achar = (rx) => { const m = s.match(rx); return m ? lerNumero(m[1]) : NaN; };
    let e = achar(new RegExp(String.raw`(?:\bX|\bE|Este|Leste)\s*[:=]?\s*${n}`, "i"));
    let nn = achar(new RegExp(String.raw`(?:\bY|\bN|Norte)\s*[:=]?\s*${n}`, "i"));
    if (!Number.isFinite(e)) e = achar(new RegExp(String.raw`posi[çc][ãa]o\s*X\s*[:=]?\s*${n}`, "i"));
    if (!Number.isFinite(nn)) nn = achar(new RegExp(String.raw`posi[çc][ãa]o\s*Y\s*[:=]?\s*${n}`, "i"));
    if (Number.isFinite(e) && Number.isFinite(nn) && e > nn) [e, nn] = [nn, e];       // no Brasil (UTM) o N é sempre maior
    return Number.isFinite(e) && Number.isFinite(nn) ? [e, nn] : null;
  }

  function limparConf(t) {
    return String(t || "").replace(/\s+/g, " ").replace(/^(?:a|o|as|os)\s+/i, "")
      .replace(/[,;.\s]+(?:e\s+)?(?:segue|seguindo|com\s+(?:o\s+)?(?:azimute|rumo|dist[âa]ncia)).*$/i, "").replace(/[,;.\s]+$/, "").trim();
  }

  // ---------------------------------------------------------------- ler o texto colado
  function lerTexto(texto) {
    const s = String(texto || "").replace(/\r/g, "").replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
    const avisos = [], lados = [];
    const plano = s.replace(/\s+/g, " ");
    // 1) tabela: "P01-P02 150°56'43" 10,2956m" (várias por linha)
    // ("?" no lugar do ângulo ou da distância: ilegível no OCR, fica a linha para se completar à mão)
    const rxTab = new RegExp(String.raw`(${ID})\s*[-–—]\s*(${ID})\s+(${RUMO}|${ANG}|\?)\s+(?:(${DIST})\s*m?\b|\?)`, "g");
    for (const m of plano.matchAll(rxTab)) {
      const rumo = /[NS].*[EWOL]|NE|SE|SW|SO|NW|NO/i.test(m[3].replace(/[\d°º˚'’´′".,\s?]/g, "")) ;
      lados.push({ de: m[1], para: m[2], valor: m[3] === "?" ? "" : m[3].trim(), tipo: rumo ? "rumo" : "azimute", dist: m[4] ? lerNumero(m[4]) : NaN, distTxt: m[4] || "" });
    }
    if (lados.length) {
      // a tabela pode vir em colunas (P01-P02 … P30-P31 … P59-P60 na mesma linha): ordena pelo encadeamento
      const porDe = new Map(lados.map((l) => [l.de.toUpperCase(), l]));
      const ini = lados.find((l) => !lados.some((o) => o.para.toUpperCase() === l.de.toUpperCase())) || lados[0];
      const ord = [], visto = new Set();
      for (let l = ini; l && !visto.has(l); l = porDe.get(l.para.toUpperCase())) { visto.add(l); ord.push(l); }
      if (ord.length === lados.length) lados.splice(0, lados.length, ...ord);
      else avisos.push(IDIOMA.t("Os lados da tabela não encadeiam todos (falta algum ou há nomes repetidos): ficam pela ordem do texto."));
    } else {
      // 2) memorial em texto corrido: corta nos destinos ("chega-se ao ponto 17", "até o vértice ABC-M-0001")
      const rxDest = new RegExp(String.raw`(?:chega-se\s+ao|at[ée]\s+(?:o|ao|a)|ao)\s+(?:ponto|v[ée]rtice|marco)\s+(${ID}|[A-Z0-9]{3,5}-[MPV]-\d{1,5})`, "gi");
      let ant = 0, de = null;
      const mIni = plano.match(new RegExp(String.raw`(?:inicia-se|in[íi]cio)[^.]*?(?:ponto|v[ée]rtice|marco)\s+(${ID}|[A-Z0-9]{3,5}-[MPV]-\d{1,5})`, "i"));
      if (mIni) de = mIni[1];
      else { const m0 = plano.match(new RegExp(String.raw`^\W*(?:ponto|v[ée]rtice|marco)\s+(${ID})`, "i")); if (m0) de = m0[1]; }      // texto cortado a meio
      for (const m of plano.matchAll(rxDest)) {
        const pedaco = plano.slice(ant, m.index);
        ant = m.index + m[0].length;
        const r = pedaco.match(new RegExp(String.raw`rumo\s+(?:de\s+)?(${RUMO})`, "i"));
        const a = pedaco.match(new RegExp(String.raw`azimute\s*(?:plano)?\s*(?:de\s+)?(${ANG})`, "i"));
        const d = pedaco.match(new RegExp(String.raw`dist[âa]ncia\s+(?:de\s+)?(${DIST})\s*m`, "i"));
        if ((!r && !a) || !d) { de = m[1]; continue; }
        const c = pedaco.match(/confrontando(?:\s+neste\s+trecho)?\s+com\s*(.+)/i);
        lados.push({ de: de || "1", para: m[1], valor: (r ? r[1] : a[1]).trim(), tipo: r ? "rumo" : "azimute", dist: lerNumero(d[1]), distTxt: d[1], conf: c ? limparConf(c[1]) : "" });
        de = m[1];
      }
      // 3) linhas soltas: "150°56'43"  10,2956"
      if (!lados.length) {
        let k = 1;
        for (const linha of s.split("\n")) {
          const m = linha.match(new RegExp(String.raw`(${RUMO}|${ANG})\s+(${DIST})`));
          if (!m) continue;
          const rumo = /(NE|SE|SW|SO|NW|NO)|^[NS]/i.test(m[1].trim());
          lados.push({ de: String(k), para: String(k + 1), valor: m[1].trim(), tipo: rumo ? "rumo" : "azimute", dist: lerNumero(m[2]), distTxt: m[2] });
          k++;
        }
      }
    }
    // confrontantes por troços ("P01-P34 Matrícula 1058 (…)"), numa tabela à parte
    const trocos = [];
    for (const linha of s.split("\n")) {
      const m = linha.match(new RegExp(String.raw`^\s*(${ID})\s*[-–—]\s*(${ID})\s+([A-Za-zÀ-ÿ].{3,})$`));
      if (m && !new RegExp(ANG).test(m[3])) trocos.push({ de: m[1], ate: m[2], conf: m[3].trim() });
    }
    if (trocos.length && lados.length) {
      const idx = (id) => lados.findIndex((l) => l.de.toUpperCase() === id.toUpperCase());
      for (const t of trocos) {
        let i = idx(t.de);
        if (i < 0) continue;
        for (let k = 0; k < lados.length; k++, i = (i + 1) % lados.length) {
          if (!lados[i].conf) lados[i].conf = t.conf;
          if (lados[i].para.toUpperCase() === t.ate.toUpperCase()) break;
        }
      }
    }
    const area = lerArea(plano);
    return { lados, inicio: lerInicio(plano), area: Number.isFinite(area) ? area : null, avisos };
  }

  // ---------------------------------------------------------------- azimutes e percurso
  // modo: "azimute" | "rumo" | "horario" (ângulo horário da ré para a vante) | "interno" (sentido escolhido pelo fecho)
  // lados: [{valor, dist}] (valor em texto ou número). azInicial: azimute do 1.º lado (só para os ângulos).
  function azimutes(lados, modo, azInicial) {
    const val = (l) => (typeof l.valor === "number" ? l.valor : modo === "rumo" || l.tipo === "rumo" ? lerRumo(l.valor) : lerAngulo(l.valor));
    if (modo === "azimute" || modo === "rumo") return lados.map((l) => (l.tipo === "rumo" || modo === "rumo" ? lerRumo(l.valor) : val(l)));
    const ang = lados.map(val), az = [norm360(+azInicial)];
    const horario = (sinal) => { const r = [az[0]]; for (let i = 1; i < lados.length; i++) r.push(norm360(r[i - 1] + 180 + sinal(ang[i]))); return r; };
    if (modo === "horario") return horario((a) => a);
    // interno: percurso anti-horário → interno = ângulo horário; horário → 360 − interno
    const a1 = horario((a) => a), a2 = horario((a) => 360 - a);
    const fecho = (azs) => { let e = 0, n = 0; azs.forEach((a, i) => { e += lados[i].dist * Math.sin(a * RAD); n += lados[i].dist * Math.cos(a * RAD); }); return Math.hypot(e, n); };
    return fecho(a1) <= fecho(a2) ? a1 : a2;
  }

  function areaAssinada(p) {
    let s = 0;
    for (let i = 0, n = p.length; i < n; i++) { const a = p[i], b = p[(i + 1) % n]; s += a[0] * b[1] - b[0] * a[1]; }
    return s / 2;
  }

  // inicio [E, N]; lados [{dist}]; azs em graus → {pts (sem repetir o primeiro), fim, fecho: {de, dn, erro, perimetro, precisao}, area}
  function percorrer(inicio, lados, azs, fator = 1) {
    const pts = [[inicio[0], inicio[1]]];
    let perimetro = 0;
    lados.forEach((l, i) => {
      const d = l.dist * fator, a = azs[i] * RAD, q = pts[pts.length - 1];
      pts.push([q[0] + d * Math.sin(a), q[1] + d * Math.cos(a)]);
      perimetro += d;
    });
    const fim = pts.pop();
    const de = fim[0] - inicio[0], dn = fim[1] - inicio[1], erro = Math.hypot(de, dn);
    return { pts, fim, fecho: { de, dn, erro, perimetro, precisao: erro > 1e-9 ? perimetro / erro : Infinity }, area: Math.abs(areaAssinada(pts)) };
  }

  // reparte o erro de fecho proporcionalmente às distâncias (regra da bússola / Bowditch)
  function distribuirBowditch(r) {
    const { pts, fecho } = r, n = pts.length;
    const d = pts.map((q, i) => Math.hypot(pts[(i + 1) % n][0] - q[0], pts[(i + 1) % n][1] - q[1]));
    const total = d.reduce((s, x) => s + x, 0) || 1;
    let acc = 0;
    const novos = pts.map((q, i) => { const f = acc / total; acc += d[i]; return [q[0] - fecho.de * f, q[1] - fecho.dn * f]; });
    return { pts: novos, area: Math.abs(areaAssinada(novos)) };
  }

  // a direção do erro de fecho diz que lado é o suspeito: paralelo → distância; perpendicular → ângulo
  function suspeitos(lados, azs, fecho, max = 3) {
    if (!(fecho.erro > 0.01)) return [];
    const ae = Math.atan2(fecho.de, fecho.dn) / RAD;
    return lados.map((l, i) => {
      const dif = Math.abs(((ae - azs[i]) % 180 + 180) % 180);          // 0 = paralelo, 90 = perpendicular
      const par = Math.min(dif, 180 - dif);
      return { i, paralelo: par, dist: l.dist };
    }).filter((x) => x.paralelo < 2).sort((a, b) => a.paralelo - b.paralelo).slice(0, max)
      .map((x) => ({ i: x.i, tipo: "distância", nota: IDIOMA.t("o erro ({d} m) é paralelo a este lado: confira a distância", { d: fecho.erro.toFixed(3) }) }));
  }

  // ---------------------------------------------------------------- lote urbano descrito por medidas (sem ângulos)
  // "mede 18,52 metros em seguimento de curva, de frente para a Avenida Brasil; 53,26 metros do lado direito …,
  // confrontando com o lote 23; 52,95 metros do lado esquerdo …; 18,43 metros no fundo confrontando com o lote 27"
  // → 4 lados pela ordem do contorno (frente, lado direito, fundo, lado esquerdo), para o modo "lados" com a área.
  function lerLote(texto) {
    const t = String(texto || "").replace(/\s+/g, " ");
    const N = String.raw`(\d{1,3}(?:\.\d{3})*,\d{1,3}|\d+(?:\.\d+)?)\s*m(?:etros?|ts?\.?)?\b`;
    const conf = (r) => {
      const m = String(r || "").match(/confrontando\s+com\s+(?:o|a|os|as)?\s*([^;]+)/i); if (!m) return "";
      const c = m[1].split(/(?:^|\s)\d[\d.,]*\s*m(?:etros?)?\b|\.\s+[A-ZÀ-Ú]/)[0];        // até à medida seguinte ou ao fim da frase
      return limparConf(c).replace(/^[\s.,:]+|[\s.,:]+$/g, "");
    };
    const achar = (rx) => t.match(new RegExp(rx, "i"));
    const f = achar(String.raw`${N}([^;]{0,60}?)(?:de\s+)?frente(?:\s+(?:para|com)\s+(?:a|o)?\s*([^;,.]+))?([^;]*)`);
    const d = achar(String.raw`${N}[^;\d]{0,20}?lado\s+direito([^;]*)`);
    const e = achar(String.raw`${N}[^;\d]{0,20}?lado\s+esquerdo([^;]*)`);
    const u = achar(String.raw`${N}[^;\d]{0,20}?(?:nos|no|pelos|pelo|aos|ao|de|dos)?\s*fundos?\b([^;]*)`);
    if (!f || !d || !e || !u) return null;
    const curva = (m) => /curva/i.test(m[0]);
    const lados = [
      { de: "V1", para: "V2", dist: lerNumero(f[1]), distTxt: f[1], conf: f[3] ? f[3].trim() : conf(f[4]) || "Frente", curva: curva(f) },
      { de: "V2", para: "V3", dist: lerNumero(d[1]), distTxt: d[1], conf: conf(d[2]) || "Lado direito", curva: curva(d) },
      { de: "V3", para: "V4", dist: lerNumero(u[1]), distTxt: u[1], conf: conf(u[2]) || "Fundo", curva: curva(u) },
      { de: "V4", para: "V1", dist: lerNumero(e[1]), distTxt: e[1], conf: conf(e[2]) || "Lado esquerdo", curva: curva(e) },
    ];
    return { lados, area: lerArea(t) };
  }

  // ---------------------------------------------------------------- texto lido por OCR (fase 3)
  // O OCR do Windows lê bem as letras mas mal os símbolos das tabelas de azimutes: o "°" sai "0", "CF", "<"…, a vírgula
  // da distância perde-se, "5" sai "S", "10" sai "IO". limparOcr refaz as linhas da tabela (uma por lado, "P01-P02
  // 150°56'43" 10,2956m", "?" no que não se lê), completa a sequência P01…Pn com as linhas que faltem e devolve as
  // dúvidas (ângulos com duas leituras: 35° ou 350°) para resolverDuvidas escolher pelo fecho. O resto passa igual.
  const DIG = { O: "0", o: "0", Q: "0", D: "0", I: "1", i: "1", l: "1", L: "1", "|": "1", "!": "1", S: "5", s: "5", Z: "2", z: "2", B: "8", G: "6" };
  const dig = (t) => String(t).replace(/[OoQDIilL|!SsZzBG]/g, (c) => DIG[c]);
  const CID = "[0-9OoIilLSsZB|]";
  function anguloOcr(bruto) {
    if (!/\d/.test(String(bruto))) return null;                       // só letras ("oooo•oo"): ilegível
    const t = String(bruto).replace(/\s+/g, "").replace(/[Oo]/g, "0");
    const pos = [...t].map((c, i) => (/\d/.test(c) ? i : -1)).filter((i) => i >= 0);
    if (pos.length < 5) return null;
    const ds = pos.map((i) => t[i]), n = ds.length;
    const ss = ds.slice(n - 2).join(""), mm = ds.slice(n - 4, n - 2).join(""), restoPos = pos.slice(0, n - 4);
    if (+ss >= 60 || +mm >= 60) return null;
    const glifo = restoPos.length && pos[n - 4] - restoPos[restoPos.length - 1] > 1;   // o "°" foi lido como não-algarismo
    let resto = restoPos.map((i) => t[i]).join("");
    const fmt = (g) => `${+g}°${mm}'${ss}"`;
    let alternativas = null, duvida = false;
    if (glifo && resto.length <= 2 && pos[n - 4] - restoPos[restoPos.length - 1] > 2) alternativas = [fmt(resto), fmt(resto + "0")];
    if (!glifo) {
      if (resto.length >= 4) resto = resto.slice(0, -1);
      else if (resto.length >= 2 && resto.endsWith("0")) {
        if (+resto > 360) resto = resto.slice(0, -1);
        else { alternativas = [fmt(resto.slice(0, -1)), fmt(resto)]; resto = resto.slice(0, -1); }
      } else if (resto.length <= 1) duvida = true;
    }
    if (!resto || +resto > 360) return null;
    if (alternativas && alternativas[0] === alternativas[1]) alternativas = null;
    return { valor: fmt(resto), alternativas, duvida };
  }
  function distanciaOcr(bruto, casas) {
    let t = dig(String(bruto).replace(/\s+/g, "").replace(/[:;]/g, ","));
    if (!/^\d+(?:[.,]\d+)*$/.test(t)) return null;
    if (!/[.,]/.test(t)) { if (!casas || t.length <= casas) return null; t = t.slice(0, -casas) + "," + t.slice(-casas); }
    return t.replace(/\.(?=\d+$)/, ",");
  }
  function limparOcr(texto) {
    const linhas = String(texto || "").replace(/\r/g, "").split("\n");
    const rxPar = new RegExp(String.raw`\b[Pp]\s?(${CID}{1,3})\s*[-–.,:]\s*[Pp]\s?(${CID}{1,3})\b|\b[Pp](\d{2})0(\d{2})\b`, "g");
    const rxDist = new RegExp(String.raw`(${CID}+(?:\s?[.,:;]\s?${CID}+)?(?:\s${CID}{1,2})?)\s?(?:m|rn)\W*$`);
    const segs = [], fora = [];
    // casas decimais das distâncias bem lidas (para repor a vírgula nas outras)
    const cont = {};
    for (const m of String(texto).matchAll(/\d+[.,](\d{2,4})\s?m\b/g)) cont[m[1].length] = (cont[m[1].length] || 0) + 1;
    const casas = +(Object.entries(cont).sort((a, b) => b[1] - a[1])[0] || [0])[0];
    for (const linha of linhas) {
      const ms = [...linha.matchAll(rxPar)].filter((m) => m[3] == null || +m[4] === +m[3] + 1);
      const doLinha = [];
      ms.forEach((m, k) => {
        let fim = k + 1 < ms.length ? ms[k + 1].index : linha.length;
        let c = linha.slice(m.index + m[0].length, fim);
        const outro = c.search(/\b[Pp][,.]?\s?[0-9OIl]/);                // um par ilegível corta o pedaço
        if (outro >= 0) c = c.slice(0, outro);
        // texto (confrontantes…), não é linha da tabela: uma palavra com letras que não são algarismos mal lidos
        if ((c.match(/[A-Za-zÀ-ú]{4,}/g) || []).some((w) => /[^OoQDIilLSsZzBGmrn]/.test(w))) return;
        const de = "P" + dig(m[1] ?? m[3]), para = "P" + dig(m[2] ?? m[4]);
        let ang = null, dist = null, resto = c.trim();
        const rumo = resto.match(new RegExp(RUMO));
        if (rumo) { ang = { valor: rumo[0] }; resto = resto.slice(rumo.index + rumo[0].length); }
        const d = resto.match(rxDist);
        if (d) { dist = distanciaOcr(d[1], casas); if (!rumo) resto = resto.slice(0, d.index); }
        if (!rumo && resto.trim()) ang = anguloOcr(resto);
        doLinha.push({ de, para, ang, dist });
      });
      if (doLinha.length) segs.push(...doLinha);
      else fora.push(linha.replace(new RegExp(String.raw`\b[Pp](${CID}{1,3})\s*[-–]\s*[Pp](${CID}{1,3})\b`, "g"), (_, a, b) => `P${dig(a)}-P${dig(b)}`)
        .replace(/(^|\s)(?=[0-9OoSIl.,]*\d)([0-9OoSIl]+(?:[.,][0-9OoSIl]+)+)(?=\s?(?:ha|m²|m2)\b)/g, (_, a, b) => a + dig(b)));
    }
    // a sequência P1…Pn: as linhas que faltam entram vazias (para se completarem à mão)
    const num = (id) => +id.slice(1), larg = Math.max(...segs.map((x) => x.de.length - 1), 2);
    if (segs.length >= 3) {
      const tem = new Map(segs.map((x) => [num(x.de), x])), n = Math.max(...segs.map((x) => num(x.de)));
      if (n <= 999 && tem.size >= 0.5 * n)
        for (let k = 1; k <= n; k++) if (!tem.has(k)) segs.push({ de: "P" + String(k).padStart(larg, "0"), para: "P" + String(k < n ? k + 1 : 1).padStart(larg, "0"), ang: null, dist: null, falta: true });
    }
    const duvidas = [];
    const tab = segs.map((x) => {
      if (x.ang?.alternativas) duvidas.push({ de: x.de, alternativas: x.ang.alternativas });
      else if (x.ang?.duvida || x.falta) duvidas.push({ de: x.de, alternativas: null });
      return `${x.de}-${x.para} ${x.ang?.valor || "?"} ${x.dist ? x.dist + "m" : "?"}`;
    });
    const ilegiveis = segs.filter((x) => !x.ang || !x.dist).length;
    return { texto: (tab.length ? tab.join("\n") + "\n" : "") + fora.join("\n"), duvidas, lados: segs.length, ilegiveis };
  }
  // junta as leituras de várias resoluções (a 1.ª é a principal): por lado, o ângulo e a distância mais votados; onde
  // as leituras discordam, fica a dúvida com as alternativas (mais votadas primeiro) para resolverDuvidas
  function votarOcr(leituras) {
    const [pri, ...outras] = leituras.map((l) => ({ ...l, mapa: new Map(l.lados.map((x) => [x.de.toUpperCase(), x])) }));
    const duvidas = [], lados = [];
    for (const l0 of pri.lados) {
      const k = l0.de.toUpperCase(), l = { ...l0 }, todas = [pri, ...outras].map((x) => x.mapa.get(k)).filter(Boolean);
      for (const campo of ["valor", "dist"]) {
        const votos = new Map();
        todas.forEach((x, n) => {
          const v = campo === "valor" ? (Number.isFinite(lerAngulo(x.valor)) ? x.valor : null) : (x.dist > 0 ? x.dist : null);
          if (v == null) return;
          const chave = campo === "valor" ? lerAngulo(v).toFixed(6) : String(v);
          const e = votos.get(chave) || { v, n: 0, pri: n === 0, txt: campo === "dist" ? x.distTxt : null };
          e.n++; votos.set(chave, e);
        });
        for (const a of (pri.duvidas || []).filter((d) => d.de.toUpperCase() === k && d.alternativas && campo === "valor"))
          for (const v of a.alternativas) { const c = lerAngulo(v).toFixed(6); if (!votos.has(c)) votos.set(c, { v, n: 0.5, pri: false }); }
        const ord = [...votos.values()].sort((a, b) => b.n - a.n || b.pri - a.pri);
        if (!ord.length) continue;
        if (campo === "valor") l.valor = ord[0].v; else { l.dist = ord[0].v; l.distTxt = ord[0].txt || String(ord[0].v).replace(".", ","); }
        if (ord.length > 1) duvidas.push({ de: l0.de, campo, alternativas: ord.slice(0, 3).map((e) => e.v) });
      }
      lados.push(l);
    }
    return { lados, duvidas };
  }
  // escolhe, entre as leituras possíveis dos lados duvidosos ({de, campo: "valor"|"dist", alternativas}), a combinação
  // que melhor fecha o polígono (todas as combinações até 20000; acima disso, uma de cada vez, em voltas)
  function resolverDuvidas(lados, duvidas) {
    const base = lados.map((l) => ({ ...l }));
    const amb = duvidas.filter((d) => d.alternativas?.length > 1)
      .map((d) => ({ ...d, campo: d.campo || "valor", i: base.findIndex((l) => l.de.toUpperCase() === d.de.toUpperCase()) })).filter((d) => d.i >= 0);
    const fecho = () => {
      const azs = azimutes(base, "azimute");
      if (base.some((l, i) => !Number.isFinite(azs[i]) || !(l.dist > 0))) return NaN;
      return percorrer([0, 0], base, azs, 1).fecho.erro;
    };
    const pôr = (d, k) => { const v = d.alternativas[k]; if (d.campo === "dist") { base[d.i].dist = v; base[d.i].distTxt = String(v).replace(".", ","); } else base[d.i].valor = v; };
    amb.forEach((d) => pôr(d, 0));
    if (!amb.length || !Number.isFinite(fecho())) return { lados: base, mudados: [], erro: NaN };
    let esc = amb.map(() => 0), emin = fecho();
    const total = amb.reduce((p, d) => p * d.alternativas.length, 1);
    if (total <= 20000) {
      for (let c = 0; c < total; c++) {
        let r = c; const e = amb.map((d) => { const k = r % d.alternativas.length; r = Math.floor(r / d.alternativas.length); return k; });
        e.forEach((k, n) => pôr(amb[n], k));
        const f = fecho(); if (f < emin) { emin = f; esc = e; }
      }
    } else {
      for (let volta = 0; volta < 4; volta++) amb.forEach((d, n) => {
        for (let k = 0; k < d.alternativas.length; k++) { pôr(d, k); const f = fecho(); if (f < emin) { emin = f; esc[n] = k; } }
        pôr(d, esc[n]);
      });
    }
    esc.forEach((k, n) => pôr(amb[n], k));
    return { lados: base, mudados: [...new Set(amb.filter((d, n) => esc[n] > 0).map((d) => d.i))], erro: emin };
  }

  // ---------------------------------------------------------------- encaixe no levantamento (Helmert 2D)
  // pares [{de: [x, y], para: [E, N]}]; escala livre ou fixa em 1. Com 1 par só translada.
  function helmert(pares, comEscala = false) {
    const n = pares.length;
    if (!n) return null;
    const m = (k, j) => pares.reduce((s, p) => s + p[k][j], 0) / n;
    const cx = m("de", 0), cy = m("de", 1), ex = m("para", 0), ey = m("para", 1);
    let a = 1, b = 0;
    if (n >= 2) {
      let sxx = 0, sab = 0, sba = 0;
      for (const p of pares) {
        const x = p.de[0] - cx, y = p.de[1] - cy, X = p.para[0] - ex, Y = p.para[1] - ey;
        sxx += x * x + y * y; sab += x * X + y * Y; sba += x * Y - y * X;
      }
      if (sxx > 1e-12) {
        a = sab / sxx; b = sba / sxx;
        if (!comEscala) { const k = Math.hypot(a, b) || 1; a /= k; b /= k; }
      }
    }
    const tx = ex - (a * cx - b * cy), ty = ey - (b * cx + a * cy);
    const T = { a, b, tx, ty, escala: Math.hypot(a, b), rotacao: norm360(-Math.atan2(b, a) / RAD) };
    T.aplicar = (q) => [a * q[0] - b * q[1] + tx, b * q[0] + a * q[1] + ty];
    T.residuos = pares.map((p) => { const q = T.aplicar(p.de); return Math.hypot(q[0] - p.para[0], q[1] - p.para[1]); });
    T.rms = Math.sqrt(T.residuos.reduce((s, r) => s + r * r, 0) / n);
    return T;
  }

  // ---------------------------------------------------------------- lote de 4 lados só com as distâncias e a área
  // d = [frente, lado 2, fundo, lado 4] pela ordem do contorno; area em m²; raios (opcionais) dos lados em curva:
  // o lado é o arco (desenvolvimento) e o raio > 0 abaulado para fora (soma a área do segmento), < 0 para dentro.
  // Devolve as soluções (anti-horário, frente de [0,0] para [corda, 0]), cada uma {pts, cordas, angulos}.
  function corda(L, R) { if (!R) return L; const phi = L / Math.abs(R); return phi >= 2 * Math.PI ? NaN : 2 * Math.abs(R) * Math.sin(phi / 2); }
  function segmento(L, R) { if (!R) return 0; const phi = L / Math.abs(R); return Math.sign(R) * R * R / 2 * (phi - Math.sin(phi)); }
  function loteLadosArea(d, area, raios = []) {
    const c = d.map((L, i) => corda(L, raios[i]));
    if (c.length !== 4 || c.some((x) => !(x > 0))) return { erro: IDIOMA.t("São precisos 4 lados com distância (e o arco menor que a circunferência).") };
    const extra = d.reduce((s, L, i) => s + segmento(L, raios[i]), 0), alvo = area - extra;
    const [a, b, cc, dd] = c;
    const forma = (t) => {
      const D = [dd * Math.cos(t), dd * Math.sin(t)], B = [a, 0], bd = Math.hypot(B[0] - D[0], B[1] - D[1]);
      if (bd > b + cc || bd < Math.abs(b - cc) || bd < 1e-9) return null;
      // C: do lado de fora da diagonal B–D (oposto a A), a b de B e cc de D
      const x = (b * b - cc * cc + bd * bd) / (2 * bd), h = Math.sqrt(Math.max(0, b * b - x * x));
      const ux = (D[0] - B[0]) / bd, uy = (D[1] - B[1]) / bd;
      const C = [B[0] + ux * x + uy * h, B[1] + uy * x - ux * h];
      const C2 = [B[0] + ux * x - uy * h, B[1] + uy * x + ux * h];
      const pts = [[0, 0], B, areaAssinada([B, C, D]) > areaAssinada([B, C2, D]) ? C : C2, D];
      return pts;
    };
    const f = (t) => { const p = forma(t); return p ? areaAssinada(p) - alvo : NaN; };
    const sol = [], N = 3600;
    let t0 = 1e-6, f0 = f(t0);
    for (let k = 1; k <= N; k++) {
      const t1 = Math.PI * k / N, f1 = f(t1);
      if (Number.isFinite(f0) && Number.isFinite(f1) && f0 * f1 <= 0) {
        let lo = t0, hi = t1, flo = f0;
        for (let it = 0; it < 60; it++) { const mid = (lo + hi) / 2, fm = f(mid); if (!Number.isFinite(fm)) break; if (flo * fm <= 0) hi = mid; else { lo = mid; flo = fm; } }
        const pts = forma((lo + hi) / 2);
        if (pts && !sol.some((s) => Math.hypot(s.pts[3][0] - pts[3][0], s.pts[3][1] - pts[3][1]) < 1e-4)) sol.push({ pts, cordas: c });
      }
      t0 = t1; f0 = f1;
    }
    if (!sol.length) {               // a área pedida pode ser a máxima (quadrilátero inscritível, ex.: um retângulo): procura o máximo
      let tb = NaN, fb = -Infinity;
      for (let k = 0; k <= N; k++) { const t = Math.PI * (k + 0.5) / (N + 1), v = f(t); if (v > fb) { fb = v; tb = t; } }
      let lo = tb - Math.PI / N, hi = tb + Math.PI / N;
      for (let it = 0; it < 80; it++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if ((f(m1) || -Infinity) < (f(m2) || -Infinity)) lo = m1; else hi = m2; }
      const t = (lo + hi) / 2, v = f(t);
      if (Number.isFinite(v) && v > -Math.max(0.005, 1e-6 * area)) sol.push({ pts: forma(t), cordas: c });
    }
    if (!sol.length) {
      const max = Math.max(...Array.from({ length: 360 }, (_, k) => f(Math.PI * (k + 0.5) / 360)).filter(Number.isFinite)) + alvo;
      return { erro: IDIOMA.t("Com estes lados a área não chega a {a} m² (máximo {m} m²): confira as medidas.", { a: area.toFixed(2), m: max.toFixed(2) }) };
    }
    for (const s of sol) {
      s.angulos = s.pts.map((q, i) => { const p = s.pts[(i + 3) % 4], r = s.pts[(i + 1) % 4];
        const a1 = Math.atan2(p[1] - q[1], p[0] - q[0]), a2 = Math.atan2(r[1] - q[1], r[0] - q[0]); return norm360((a1 - a2) / RAD); });
      s.convexo = s.angulos.every((x) => x < 180);
    }
    sol.sort((x, y) => (y.convexo - x.convexo));
    return { solucoes: sol };
  }

  // pontos de um arco entre p e q (corda), para o desenho; raio > 0 abaulado para fora de um anel anti-horário
  function arco(p, q, R, n = 16) {
    if (!R) return [];
    const cd = Math.hypot(q[0] - p[0], q[1] - p[1]), r = Math.abs(R);
    if (cd < 1e-9 || cd > 2 * r) return [];
    const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], ux = (q[0] - p[0]) / cd, uy = (q[1] - p[1]) / cd;
    const sag = r - Math.sqrt(r * r - cd * cd / 4), s = R > 0 ? 1 : -1;
    // a direita da corda (uy, −ux) é o lado de fora de um anel anti-horário; o centro fica do lado oposto à flecha
    const cen = [m[0] - s * uy * (r - sag), m[1] + s * ux * (r - sag)];
    let a0 = Math.atan2(p[1] - cen[1], p[0] - cen[0]), a1 = Math.atan2(q[1] - cen[1], q[0] - cen[0]);
    let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    const out = [];
    for (let k = 1; k < n; k++) { const a = a0 + da * k / n; out.push([cen[0] + r * Math.cos(a), cen[1] + r * Math.sin(a)]); }
    return out;
  }

  return { lerNumero, lerAngulo, lerRumo, lerArea, lerInicio, lerTexto, azimutes, percorrer, distribuirBowditch, suspeitos, areaAssinada, norm360,
           helmert, loteLadosArea, corda, segmento, arco, limparOcr, resolverDuvidas, votarOcr, anguloOcr, distanciaOcr, lerLote };
});
