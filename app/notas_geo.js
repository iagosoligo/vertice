// notas_geo.js — Notas devolutivas dos cartórios (separador SIGEF): partir o texto da nota nas exigências, apanhar o
// cabeçalho (cartório, protocolo, data), dizer de que tipo é cada exigência e sugerir um rascunho de resposta.
// Só texto: testável com node (const N = require("./app/notas_geo.js")); no browser, window.NOTAS_GEO.
// Os rótulos e os rascunhos estão em português do Brasil (vão para a página e para o ofício).
(function (raiz, fabrica) {
  if (typeof module === "object" && module.exports) module.exports = fabrica();
  else raiz.NOTAS_GEO = fabrica();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // nomes no idioma da interface (no node, sem tradução); os rascunhos de resposta vão para o cartório: ficam em pt-BR
  const IDIOMA = (typeof window !== "undefined" && window.IDIOMA) || { t: (f) => f };

  const TIPOS = {
    anuencia: IDIOMA.t("Anuência dos confrontantes"),
    area: IDIOMA.t("Área divergente"),
    confrontantes: IDIOMA.t("Confrontantes"),
    memorial_planta: IDIOMA.t("Memorial / planta"),
    certificacao: IDIOMA.t("Certificação (SIGEF)"),
    ccir_itr: "CCIR / ITR / CAR",
    art: "ART / TRT",
    qualificacao: IDIOMA.t("Qualificação das partes"),
    outros: IDIOMA.t("Outros"),
  };

  // ---------------------------------------------------------------- itens
  const ROMANOS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX"];
  // marca de item no começo da linha → {n, serie, resto}
  function marca(linha) {
    let m = linha.match(/^\s*(?:item|exig[êe]ncia)\s+(?:n[º°o.]*\s*)?(\d{1,2})\s*[:.\-–)]?\s+(.*)$/i);
    if (m) return { n: m[1], serie: "num", resto: m[2] };
    m = linha.match(/^\s*(\d{1,2})\s*(?:[).\-–]|[º°]\s*[).\-–]?)\s+(.*)$/);
    if (m) return { n: String(+m[1]), serie: "num", resto: m[2] };
    m = linha.match(/^\s*([a-z])\)\s+(.*)$/);
    if (m) return { n: m[1], serie: "letra", resto: m[2] };
    m = linha.match(/^\s*([IVX]{1,5})\s*[-–.)]\s+(.*)$/);
    if (m && ROMANOS.includes(m[1])) return { n: m[1], serie: "romano", resto: m[2] };
    return null;
  }
  const primeiro = { num: "1", letra: "a", romano: "I" };
  function seguinte(serie, n) {
    if (serie === "num") return String(+n + 1);
    if (serie === "letra") return String.fromCharCode(n.charCodeAt(0) + 1);
    return ROMANOS[ROMANOS.indexOf(n) + 1];
  }
  // linhas do fecho da nota (data por extenso, assinatura): acabam a última exigência
  const FECHO = /^\s*(?:[A-ZÀ-Ú][\wÀ-ú'\s-]{1,40},\s*\d{1,2}\s+de\s+[a-zç]+\s+de\s+\d{4}|atenciosamente|(?:o|a)\s+(?:oficial|oficiala|escrevente|registrador|registradora|substitut[oa])\b|prazo\b|observa[çc](?:[ãa]o|[õo]es)\s*:)/i;

  const juntar = (ls) => ls.reduce((s, l) => (s.endsWith("-") && /^[a-zà-ú]/.test(l) ? s.slice(0, -1) + l : s ? s + " " + l : l), "").replace(/\s+/g, " ").trim();

  function partirExigencias(texto) {
    const linhas = String(texto || "").replace(/\r/g, "").split("\n").map((l) => l.trim()).filter(Boolean)
      .filter((l) => !/^-{2,}\s*página\s+\d+\s*-{2,}$/i.test(l));
    const itens = [], cab = [];
    let atual = null, serie = null, fim = false;
    for (const l of linhas) {
      const m = marca(l);
      const valido = m && (serie ? m.serie === serie && m.n === seguinte(serie, atual.n) : m.n === primeiro[m.serie]);
      if (valido && !fim) {
        serie = m.serie;
        atual = { n: m.n, linhas: [m.resto] };
        itens.push(atual);
      } else if (atual && !fim) {
        if (FECHO.test(l)) fim = true; else atual.linhas.push(l);
      } else if (!atual) cab.push(l);
    }
    const tudo = linhas.join("\n");
    const cabTxt = (itens.length ? cab : linhas).join("\n");
    const cartorio = (cabTxt.match(/^.*(?:registro|registo)\s+de\s+im[óo]veis.*$/im) || cabTxt.match(/^.*(?:cart[óo]rio|of[íi]cio|serventia).*$/im) || [""])[0]
      .replace(/^[\s\-–•]+|[\s\-–•]+$/g, "");
    const protocolo = ((cabTxt.match(/protocolo\s*(?:n[º°o.]*)?\s*:?\s*(\d[\d./-]*\d|\d)/i) || tudo.match(/protocolo\s*(?:n[º°o.]*)?\s*:?\s*(\d[\d./-]*\d|\d)/i)) || [])[1] || "";
    const data = (cabTxt.match(/\b(\d{2}\/\d{2}\/\d{4})\b/) || tudo.match(/\b(\d{2}\/\d{2}\/\d{4})\b/) || [])[1] || "";
    let exigencias = itens.map((i) => ({ n: i.n, texto: juntar(i.linhas) }));
    if (!exigencias.length) {
      // sem itens: tudo o que não é cabeçalho nem fecho, numa exigência só
      const corpo = [];
      for (const l of linhas) { if (FECHO.test(l)) break; corpo.push(l); }
      const t = juntar(corpo.filter((l) => l !== cartorio && !/^nota\s+devolutiva$/i.test(l)));
      if (t) exigencias = [{ n: "1", texto: t }];
    }
    return { cabecalho: { cartorio, protocolo, data }, exigencias };
  }

  // ---------------------------------------------------------------- tipo (por palavras-chave; a ordem conta)
  const REGRAS = [
    ["anuencia", /anu[êe]ncia|assinatura[^.]{0,60}(confrontant|confinant)|(confrontant|confinant)[^.]{0,60}assin|declara[çc][ãa]o[^.]{0,40}(confrontant|confinant)/i],
    ["area", /(diverg[êe]ncia|diferen[çc]a|discrep[âa]ncia)[^.]{0,40}[áa]rea|[áa]rea[^.]{0,60}(diverg|diferen|exced|superior|inferior|n[ãa]o confere|n[ãa]o coincide)|retifica[çc][ãa]o de [áa]rea/i],
    ["art", /\b(?:ART|TRT|RRT)\b|anota[çc][ãa]o de responsabilidade t[ée]cnica|termo de responsabilidade t[ée]cnica/],
    ["ccir_itr", /\bCCIR\b|\bITR\b|\bCAR\b|\bNIRF\b|cadastro ambiental rural|certificado de cadastro de im[óo]vel rural/i],
    ["qualificacao", /\bCPF\b|\bCNPJ\b|estado civil|c[ôo]njuge|regime de bens|qualifica[çc][ãa]o|\bRG\b|documento de identidade/i],
    ["confrontantes", /confrontant|confinant|lindeir|confronta[çc](?:[ãa]o|[õo]es)/i],
    ["memorial_planta", /memorial|planta|coordenad|v[ée]rtices?\b|azimute|per[íi]metro/i],
    ["certificacao", /certifica[çc][ãa]o|\bSIGEF\b|\bINCRA\b|georreferenci/i],
  ];
  function tipoExigencia(texto) {
    const t = String(texto || "");
    for (const [tipo, rx] of REGRAS) if (rx.test(t)) return tipo;
    return "outros";
  }

  // ---------------------------------------------------------------- rascunhos de resposta (editáveis)
  function respostaSugerida(tipo, d = {}) {
    const v = (x) => (x == null || x === "" ? "…" : x);
    switch (tipo) {
      case "anuencia": return `Seguem anexas as declarações de anuência dos confrontantes${d.lista ? ` (${d.lista})` : ""}, com firma reconhecida.`;
      case "area": return `A área medida (${v(d.medida)}, calculada no Sistema Geodésico Local, conforme o memorial descritivo) difere da área registrada (${v(d.registrada)}) em ${v(d.diferenca)}. `
        + "A diferença decorre do levantamento georreferenciado com equipamento de precisão, sem alteração das divisas do imóvel.";
      case "confrontantes": return `Os confrontantes estão identificados no memorial descritivo anexo, com as respectivas matrículas${d.lista ? `: ${d.lista}` : ""}.`;
      case "memorial_planta": return "Seguem anexos o memorial descritivo e a planta, retificados conforme a exigência e em conformidade com a certificação do SIGEF.";
      case "certificacao": return `Segue anexa a certificação do imóvel no SIGEF/INCRA${d.codigo ? ` (${d.codigo})` : ""}.`;
      case "ccir_itr": return "Seguem anexos o CCIR do exercício atual e a certidão negativa de débitos do ITR.";
      case "art": return `Segue anexa a ART nº ${v(d.art)}, devidamente quitada.`;
      case "qualificacao": return `Segue a qualificação completa${d.proprietario ? ` de ${d.proprietario}` : " das partes"}: …`;
      default: return "";
    }
  }

  return { TIPOS, partirExigencias, tipoExigencia, respostaSugerida };
});
