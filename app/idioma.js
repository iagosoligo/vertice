// idioma.js — Idiomas da interface no browser (o mesmo que o idioma.py; casos comuns em testes/dados_idioma/casos.json).
//
// Tradução "pela frase": t(«Gravar a obra») procura a frase no dicionário do idioma escolhido e, sem tradução, devolve
// a própria frase (a origem é o português de Portugal; no SIGEF, o do Brasil).
//   - contexto opcional depois do último "|": t(«Cota|ferramenta») mostra "Cota" na origem;
//   - marcadores com nome: t(«Faltam {n} pontos», { n: 3 }) — nunca juntar pedaços traduzidos à parte;
//   - as chaves normalizam-se (espaços e quebras de linha seguidos → um espaço, sem espaços nas pontas).
// Números para pessoas lerem: num(v, casas), pk(d) (estacas de 20 m em pt-BR), data(d). Os ficheiros de troca
// (CSV, LandXML, KML, JSON) não passam por aqui: levam sempre ponto decimal.
//
// Cada página carrega no <head>, por esta ordem: /api/idioma.js (o servidor põe window.IDIOMA_ATUAL e
// window.IDIOMA_DIC) e este ficheiro, que expõe window.IDIOMA e o atalho window.t. Nos módulos que já têm uma variável
// local "t", usa-se IDIOMA.t(...). Em node: require("./idioma.js").criar(idioma, dicionario), sem DOM.
(function (raiz) {
  "use strict";
  const IDIOMAS = ["pt-PT", "pt-BR", "en", "es"];
  const ORIGEM = "pt-PT";
  const NOMES = { "pt-PT": "Português (Portugal)", "pt-BR": "Português (Brasil)", "en": "English", "es": "Español" };
  const VIRGULA = new Set(["pt-PT", "pt-BR", "es"]);
  const LOCALES = { "pt-PT": "pt-PT", "pt-BR": "pt-BR", "en": "en-GB", "es": "es-ES" };   // para o Intl

  const normalizar = (frase) => String(frase).replace(/\s+/g, " ").trim();
  const origem = (chave) => { const i = chave.lastIndexOf("|"); return i >= 0 ? chave.slice(0, i) : chave; };
  const fixo = (v, casas) => { const s = Number(v).toFixed(casas); return Number(s) === 0 ? s.replace(/^-/, "") : s; };

  function criar(idioma, dicionario) {
    const atual = IDIOMAS.includes(idioma) ? idioma : ORIGEM;
    const dic = {};
    if (atual !== ORIGEM) {
      for (const [k, v] of Object.entries(dicionario || {})) if (typeof v === "string" && v.trim()) dic[normalizar(k)] = v;
    }
    function t(frase, valores) {
      const chave = normalizar(frase);
      let texto = dic[chave] || origem(String(frase));        // sem tradução: a frase como veio (com as quebras de linha)
      // numa só passagem: um valor com "{n}" (p. ex. o nome de um projeto) fica tal como está
      if (valores) texto = texto.replace(/\{(\w+)\}/g, (m, nome) => (Object.prototype.hasOwnProperty.call(valores, nome) ? String(valores[nome]) : m));
      return texto;
    }
    const num = (v, casas = 2) => { const s = fixo(v, casas); return VIRGULA.has(atual) ? s.replace(".", ",") : s; };
    function pk(d) {
      d = Number(d);
      if (atual === "pt-BR") {                                   // estacas de 20 m
        let n = Math.floor(d / 20 + 1e-9), resto = Number(fixo(d - 20 * n, 2));
        if (resto >= 20) { n += 1; resto = 0; }
        return `Est. ${n} + ${fixo(resto, 2).replace(".", ",")}`;
      }
      const km = Math.floor(d / 1000);
      const s = `${km}+${fixo(d - km * 1000, 2).padStart(6, "0")}`;
      return atual === "es" ? s.replace(".", ",") : s;
    }
    const dois = (n) => String(n).padStart(2, "0");
    const data = (d) => atual === "en"
      ? `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`
      : `${dois(d.getDate())}/${dois(d.getMonth() + 1)}/${d.getFullYear()}`;
    const dataHora = (d) => `${data(d)}${atual === "en" ? " " : ", "}${dois(d.getHours())}:${dois(d.getMinutes())}`;
    return { atual, idiomas: IDIOMAS.slice(), nome: (id) => NOMES[id] || id, locale: LOCALES[atual], dicionario: dic, t, num, pk, data, dataHora, normalizar };
  }

  if (typeof module === "object" && module.exports) { module.exports = { criar, IDIOMAS, ORIGEM, NOMES, normalizar }; return; }

  const I = criar(raiz.IDIOMA_ATUAL || ORIGEM, raiz.IDIOMA_DIC || {});
  // mudar de idioma: grava no servidor e recarrega a página (tudo volta a ser escrito no idioma novo)
  I.mudar = async (idioma) => {
    const r = await fetch("/api/idioma", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idioma }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || r.status);
    location.reload();
  };
  // preenche um <select> com os idiomas (cada um no seu próprio nome, sem tradução) e muda ao escolher
  I.seletor = (sel) => {
    sel.setAttribute("translate", "no");
    sel.innerHTML = "";
    for (const id of I.idiomas) sel.add(new Option(I.nome(id), id, false, id === I.atual));
    sel.onchange = () => I.mudar(sel.value).catch((e) => alert(IDIOMA.t("Não foi possível mudar o idioma: {erro}", { erro: e.message })));
    return sel;
  };
  raiz.IDIOMA = I;
  raiz.t = I.t;
  if (I.atual === ORIGEM || typeof document === "undefined") return;

  // ---- HTML estático: traduz-se enquanto a página é lida (só o que vem do HTML; o que os scripts escrevem já
  // passou por t()). Salta script/style/textarea/code e tudo dentro de [translate=no].
  document.documentElement.lang = I.atual;
  const SALTAR = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE", "PRE"]);
  const ATRIBUTOS = ["title", "placeholder", "aria-label"];
  const fora = (el) => !el || SALTAR.has(el.nodeName) || !!el.closest?.("[translate=no]");
  function traduzirTexto(no) {
    const bruto = no.nodeValue, chave = normalizar(bruto);
    if (!chave || !I.dicionario[chave]) return;
    const ini = bruto.match(/^\s*/)[0], fim = bruto.match(/\s*$/)[0];
    no.nodeValue = ini + I.dicionario[chave] + fim;
  }
  function traduzirElemento(el) {
    if (fora(el)) return;
    for (const a of ATRIBUTOS) {
      const v = el.getAttribute(a);
      if (v && I.dicionario[normalizar(v)]) el.setAttribute(a, I.dicionario[normalizar(v)]);
    }
    if (el.nodeName === "INPUT" && /^(button|submit)$/i.test(el.type) && I.dicionario[normalizar(el.value)]) {
      el.value = I.dicionario[normalizar(el.value)];
    }
  }
  function traduzirArvore(no) {
    if (no.nodeType === 3) { if (!fora(no.parentElement)) traduzirTexto(no); return; }
    if (no.nodeType !== 1 || fora(no)) return;
    traduzirElemento(no);
    for (const filho of no.childNodes) traduzirArvore(filho);
  }
  // Os nós traduzem-se à medida que o leitor os põe na página (antes de correr o script seguinte, que já os vê
  // traduzidos); o texto de um nó pode chegar aos bocados, por isso confere-se outra vez no DOMContentLoaded.
  // Um texto já traduzido não volta a mudar (salvo se a tradução for, por acaso, outra frase de origem).
  const lidos = new Set();
  const obs = new MutationObserver((mudancas) => {
    for (const m of mudancas) for (const n of m.addedNodes) { lidos.add(n); traduzirArvore(n); }
  });
  obs.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", () => {
    obs.disconnect();
    for (const n of lidos) if (n.isConnected) traduzirArvore(n);
    lidos.clear();
  });
})(typeof window !== "undefined" ? window : globalThis);
