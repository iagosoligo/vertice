// manual_md.js — Markdown simples → HTML, para o manual do utilizador (sem bibliotecas).
// Aceita: títulos # a ###, parágrafos, listas - e 1., **negrito**, *itálico*, `código`, blocos ```, imagens,
// ligações e tabelas | a | b |. Todo o texto é escapado: o Markdown nunca mete HTML seu na página.
(function (raiz, fabrica) {
  const M = fabrica();
  if (typeof module === "object" && module.exports) module.exports = M;
  else raiz.MANUAL_MD = M;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  // ligações só para endereços seguros (relativos, #âncora, http/https)
  const url = (u) => (/^(https?:|#|[\w./-])/i.test(u) && !/^\s*javascript:/i.test(u) ? esc(u) : "#");
  const ancora = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

  function linha(s) {
    const partes = [];                                 // código em linha fica de fora das outras regras
    let t = s.replace(/`([^`]+)`/g, (_, c) => { partes.push("<code>" + esc(c) + "</code>"); return "\u0000" + (partes.length - 1) + "\u0000"; });
    t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, u) => { partes.push(`<img src="${url(u)}" alt="${esc(alt)}">`); return "\u0000" + (partes.length - 1) + "\u0000"; });
    t = t.replace(/\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g, (_, txt, u) => { partes.push(`<a href="${url(u)}">${linha(txt)}</a>`); return "\u0000" + (partes.length - 1) + "\u0000"; });
    t = esc(t)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*(.+?)\*/g, "<em>$1</em>");
    return t.replace(/\u0000(\d+)\u0000/g, (_, i) => partes[+i]);
  }

  const celulas = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

  function html(texto) {
    const L = String(texto || "").replace(/\r\n?/g, "\n").split("\n");
    const saida = [];
    let i = 0;
    while (i < L.length) {
      const l = L[i];
      if (!l.trim()) { i++; continue; }
      if (/^```/.test(l)) {                            // bloco de código
        const corpo = []; i++;
        while (i < L.length && !/^```/.test(L[i])) corpo.push(L[i++]);
        i++;
        saida.push("<pre><code>" + esc(corpo.join("\n")) + "</code></pre>");
        continue;
      }
      const tit = /^(#{1,3})\s+(.*)$/.exec(l);
      if (tit) { const n = tit[1].length; saida.push(`<h${n} id="${ancora(tit[2])}">${linha(tit[2])}</h${n}>`); i++; continue; }
      if (/^\s*\|/.test(l) && i + 1 < L.length && /^\s*\|?\s*:?-{3,}/.test(L[i + 1])) {   // tabela
        const cab = celulas(l).map((c) => "<th>" + linha(c) + "</th>").join("");
        i += 2;
        const linhas = [];
        while (i < L.length && /^\s*\|/.test(L[i])) linhas.push("<tr>" + celulas(L[i++]).map((c) => "<td>" + linha(c) + "</td>").join("") + "</tr>");
        saida.push(`<table><thead><tr>${cab}</tr></thead><tbody>${linhas.join("")}</tbody></table>`);
        continue;
      }
      const lista = /^\s*(-|\d+\.)\s+/.exec(l);
      if (lista) {
        const ordenada = lista[1] !== "-", marca = ordenada ? /^\s*\d+\.\s+/ : /^\s*-\s+/;
        const itens = [];
        while (i < L.length && marca.test(L[i])) {
          let item = L[i++].replace(marca, "");
          while (i < L.length && /^\s{2,}\S/.test(L[i]) && !/^\s*(-|\d+\.)\s+/.test(L[i])) item += " " + L[i++].trim();
          itens.push("<li>" + linha(item) + "</li>");
        }
        saida.push((ordenada ? "<ol>" : "<ul>") + itens.join("") + (ordenada ? "</ol>" : "</ul>"));
        continue;
      }
      const par = [];
      while (i < L.length && L[i].trim() && !/^(#{1,3}\s|```|\s*(-|\d+\.)\s+|\s*\|)/.test(L[i])) par.push(L[i++].trim());
      saida.push("<p>" + linha(par.join(" ")) + "</p>");
    }
    return saida.join("\n");
  }

  return { html, ancora };
});
