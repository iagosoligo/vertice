// sistemas_coord.js — os sistemas de coordenadas que se escolhem para um projeto (Portugal e Brasil).
// O sistema só diz em que sistema estão as coordenadas dos pontos (não as converte); serve o KML, o SIGEF,
// a imagem de satélite do Gabinete e os planos de voo. Sem sistema indicado, o programa usa PT-TM06 (3763).
// Expõe window.SISTEMAS_COORD: { grupos, nome(epsg), opcoes(atual, semIndicado) }.
(function () {
  "use strict";
  const utm = (base, de, ate, datum, hemi) => {
    const l = [];
    for (let z = de; z <= ate; z++) l.push([base + z, `${datum} / UTM ${z}${hemi}`]);
    return l;
  };
  const GRUPOS = [
    ["Portugal", [[3763, "PT-TM06/ETRS89 (continente)"], [27493, "Datum 73 / Hayford-Gauss IPCC"],
      [20790, "Datum Lisboa / Hayford-Gauss IGeoE (militares)"], [20791, "Datum Lisboa / Hayford-Gauss IPCC"],
      [25829, "ETRS89 / UTM 29N"], [5016, "PTRA08 / UTM 28N (Madeira)"], [5015, "PTRA08 / UTM 26N (Açores Oc. e Central)"],
      [5014, "PTRA08 / UTM 25N (Açores Ocidental)"], [32629, "WGS84 / UTM 29N"]]],
    ["Brasil · SIRGAS 2000", [...utm(31960, 18, 25, "SIRGAS 2000", "S"), ...utm(31954, 18, 22, "SIRGAS 2000", "N"),
      [5880, "SIRGAS 2000 / Policônica do Brasil"]]],
    ["Brasil · SAD 69 (antigo)", utm(29170, 18, 25, "SAD 69", "S")],
    ["WGS84 (UTM sul)", utm(32700, 18, 25, "WGS84", "S")],
  ];
  const TODOS = new Map(GRUPOS.flatMap(([, l]) => l));
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // <option>s de um <select>: atual = EPSG gravado (ou null); semIndicado = acrescenta "— não indicado —" no topo
  function opcoes(atual, semIndicado) {
    const conhecido = atual && TODOS.has(+atual);
    return (semIndicado ? `<option value="" ${atual ? "" : "selected"}>${IDIOMA.t("— Não indicado (usa PT-TM06) —")}</option>` : "") +
      GRUPOS.map(([g, l]) => `<optgroup label="${esc(g)}">${l.map(([c, n]) =>
        `<option value="${c}" ${+atual === c ? "selected" : ""}>${esc(n)} · EPSG ${c}</option>`).join("")}</optgroup>`).join("") +
      `<option value="outro" ${atual && !conhecido ? "selected" : ""}>${IDIOMA.t("Outro EPSG…")}${atual && !conhecido ? ` (${+atual})` : ""}</option>`;
  }

  window.SISTEMAS_COORD = { grupos: GRUPOS, nome: (c) => TODOS.get(+c) || `EPSG ${c}`, opcoes };
})();
