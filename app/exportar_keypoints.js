// exportar_keypoints.js — Exporta os keypoints já gerados para CSV/TXT (P, E, N, Z, descrição...)
// O keypoints.py grava sempre <nome>_keypoints_<tol>.txt (E,N,Z, vírgulas, sem cabeçalho); aqui lê-se esse
// ficheiro (servido em /saidas/...) e escreve-se no formato escolhido, sem passar pelo servidor.
// Usado em dois sítios:
//   - Visualizador → Camadas → Keypoints: botão "Exportar CSV/TXT…" (camadas.js chama EXPORTAR_KP.abrir)
//   - Gabinete → Superfícies: botão "Exportar keypoints (CSV/TXT)…" posto aqui ao lado do "Exportar LandXML…"
(function () {
  const FORMATOS = {
    ENZ: ["E", "N", "Z"], NEZ: ["N", "E", "Z"], PENZ: ["P", "E", "N", "Z"],
    PENZD: ["P", "E", "N", "Z", "D"], PNEZD: ["P", "N", "E", "Z", "D"],
  };
  const SEPARADORES = { virgula: ",", ponto_virgula: ";", espaco: " ", tab: "\t" };
  const NOMES_COLUNAS = { P: "Ponto", E: "E", N: "N", Z: "Z", D: "Descricao" };
  const memoria = { formato: "PENZD", sep: "virgula", ext: "csv", inicio: 1, desc: "KP", cabecalho: false };

  function milhar(n) { return Number(n).toLocaleString(IDIOMA.locale); }
  function esc(t) { return String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

  // Texto final a partir das linhas "E,N,Z" do .txt (função pura: testável com node)
  function converterKeypoints(texto, o) {
    const cols = FORMATOS[o.formato] || FORMATOS.ENZ;
    const sep = SEPARADORES[o.sep] ?? ",";
    const desc = String(o.desc ?? "");
    // entre aspas só se a descrição tiver o separador, aspas ou (com espaço/tabulação) espaços
    const descTxt = desc.includes(sep) || desc.includes('"') || (/\s/.test(sep) && /\s/.test(desc))
      ? `"${desc.replace(/"/g, '""')}"` : desc;
    let num = Math.max(0, Math.floor(Number(o.inicio) || 0));
    const saida = [];
    if (o.cabecalho) saida.push(cols.map((c) => NOMES_COLUNAS[c]).join(sep));
    for (const linha of texto.split(/\r?\n/)) {
      if (!linha.trim()) continue;
      const v = linha.split(/[,;\s]+/).filter(Boolean);
      if (v.length < 3) continue;
      const valor = { E: v[0], N: v[1], Z: v[2] };
      saida.push(cols.map((c) => (c === "P" ? num : c === "D" ? descTxt : valor[c])).join(sep));
      num++;
    }
    return { texto: saida.join("\r\n") + "\r\n", pontos: num - Math.max(0, Math.floor(Number(o.inicio) || 0)) };
  }

  // ---------- Janela ----------
  let estilo = false;
  function porEstilo() {
    if (estilo) return; estilo = true;
    const s = document.createElement("style");
    s.textContent = `
      #ekp-fundo { position: fixed; inset: 0; background: rgba(0,0,0,.45); z-index: 100000; display: flex;
        align-items: center; justify-content: center; font: 13px system-ui, sans-serif; }
      #ekp-caixa { background: #22282e; color: #dde3e8; border: 1px solid #3a434b; border-radius: 8px;
        padding: 14px 16px; width: min(420px, calc(100vw - 32px)); box-shadow: 0 8px 30px rgba(0,0,0,.4); }
      #ekp-caixa h3 { margin: 0 0 10px; font-size: 15px; }
      #ekp-caixa label { display: block; margin: 8px 0 0; color: #aab2ba; }
      #ekp-caixa select, #ekp-caixa input[type=text], #ekp-caixa input[type=number] { width: 100%; box-sizing: border-box;
        margin-top: 3px; background: #15191d; color: #dde3e8; border: 1px solid #3a434b; border-radius: 4px; padding: 4px 6px; }
      #ekp-caixa .ekp-duas { display: flex; gap: 10px; } #ekp-caixa .ekp-duas > label { flex: 1; }
      #ekp-caixa .ekp-marca { display: flex; gap: 6px; align-items: center; }
      #ekp-amostra { margin: 10px 0 0; background: #15191d; border: 1px solid #3a434b; border-radius: 4px;
        padding: 6px; font: 12px ui-monospace, Consolas, monospace; white-space: pre; overflow: auto; max-height: 90px; color: #b9c2ca; }
      #ekp-nota { color: #8b949c; font-size: 12px; margin: 6px 0 0; min-height: 1em; }
      #ekp-nota.erro { color: #ff7b72; }
      #ekp-caixa .ekp-botoes { display: flex; gap: 8px; justify-content: flex-end; margin-top: 12px; }
      #ekp-caixa button { background: #333b43; color: #dde3e8; border: 1px solid #4a545d; border-radius: 4px; padding: 5px 12px; cursor: pointer; }
      #ekp-caixa button.principal { background: #f2c200; color: #1b1f23; border-color: #f2c200; font-weight: 600; }
      #ekp-caixa button:disabled { opacity: .5; cursor: default; }`;
    document.head.appendChild(s);
  }

  const cache = {};
  async function lerTxt(url) {
    if (cache[url] != null) return cache[url];
    const r = await fetch(url);
    if (!r.ok) throw new Error(IDIOMA.t("não encontrei o ficheiro .txt destes keypoints (gere-os de novo)"));
    return (cache[url] = await r.text());
  }

  // lista: [{ rotulo, url (do .txt), nome (para o ficheiro) }]; escolhida: índice
  function abrir(lista, escolhida = 0) {
    if (!lista || !lista.length) return;
    porEstilo();
    document.getElementById("ekp-fundo")?.remove();
    const fundo = document.createElement("div");
    fundo.id = "ekp-fundo";
    const m = memoria;
    fundo.innerHTML = `<div id="ekp-caixa" role="dialog" aria-label="${IDIOMA.t("Exportar keypoints")}">
      <h3>${IDIOMA.t("Exportar keypoints")}</h3>
      <label>${IDIOMA.t("Keypoints")}<select id="ekp-sel">${lista.map((k, i) => `<option value="${i}" ${i === escolhida ? "selected" : ""}>${esc(k.rotulo)}</option>`).join("")}</select></label>
      <div class="ekp-duas">
        <label>${IDIOMA.t("Colunas")}<select id="ekp-fmt">${Object.keys(FORMATOS).map((f) => `<option ${f === m.formato ? "selected" : ""}>${f}</option>`).join("")}</select></label>
        <label>${IDIOMA.t("Separador")}<select id="ekp-sep">
          <option value="virgula">${IDIOMA.t("Vírgula ( , )")}</option><option value="ponto_virgula">${IDIOMA.t("Ponto e vírgula ( ; )")}</option>
          <option value="espaco">${IDIOMA.t("Espaço")}</option><option value="tab">${IDIOMA.t("Tabulação")}</option></select></label>
      </div>
      <div class="ekp-duas">
        <label>${IDIOMA.t("Primeiro número")}<input id="ekp-ini" type="number" min="0" step="1" value="${m.inicio}"></label>
        <label>${IDIOMA.t("Descrição")}<input id="ekp-desc" type="text" value="${esc(m.desc)}"></label>
        <label>${IDIOMA.t("Ficheiro")}<select id="ekp-ext"><option value="csv">.csv</option><option value="txt">.txt</option></select></label>
      </div>
      <label class="ekp-marca"><input id="ekp-cab" type="checkbox" ${m.cabecalho ? "checked" : ""}> ${IDIOMA.t("Primeira linha com os nomes das colunas")}</label>
      <div id="ekp-amostra">…</div>
      <p id="ekp-nota"></p>
      <div class="ekp-botoes"><button id="ekp-cancelar">${IDIOMA.t("Cancelar")}</button><button class="principal" id="ekp-ir">${IDIOMA.t("Exportar")}</button></div>
    </div>`;
    document.body.appendChild(fundo);
    const $ = (id) => fundo.querySelector("#" + id);
    $("ekp-sep").value = m.sep; $("ekp-ext").value = m.ext;
    const nota = (t, erro) => { $("ekp-nota").textContent = t; $("ekp-nota").classList.toggle("erro", !!erro); };
    const opcoes = () => ({
      formato: $("ekp-fmt").value, sep: $("ekp-sep").value, ext: $("ekp-ext").value,
      inicio: Number($("ekp-ini").value) || 0, desc: $("ekp-desc").value, cabecalho: $("ekp-cab").checked,
    });
    const usaP = () => /P/.test($("ekp-fmt").value), usaD = () => /D/.test($("ekp-fmt").value);
    let pedido = 0;
    async function amostra() {
      $("ekp-ini").disabled = !usaP(); $("ekp-desc").disabled = !usaD();
      const k = lista[Number($("ekp-sel").value)], n = ++pedido;
      $("ekp-ir").disabled = true;
      try {
        const txt = await lerTxt(k.url);
        if (n !== pedido) return;
        const o = opcoes();
        const linhas = txt.split(/\r?\n/, 4).join("\n");
        const r = converterKeypoints(linhas, o);
        const total = txt.split(/\n/).filter((l) => l.trim()).length;
        $("ekp-amostra").textContent = r.texto.replace(/\t/g, "→").trimEnd() + "\n…";
        nota(IDIOMA.t("{total} pontos, em coordenadas absolutas (as dos keypoints).", { total: milhar(total) }));
        $("ekp-ir").disabled = false;
      } catch (e) { if (n === pedido) { $("ekp-amostra").textContent = ""; nota(IDIOMA.t("Não foi possível ler: ") + e.message, true); } }
    }
    fundo.querySelectorAll("select, input").forEach((el) => el.addEventListener(el.type === "text" || el.type === "number" ? "input" : "change", () => {
      if (el.id === "ekp-sep") $("ekp-ext").value = ["virgula", "ponto_virgula"].includes(el.value) ? "csv" : "txt";
      amostra();
    }));
    const fechar = () => { fundo.remove(); document.removeEventListener("keydown", tecla, true); };
    const tecla = (e) => { if (e.key === "Escape") { e.stopPropagation(); fechar(); } };
    document.addEventListener("keydown", tecla, true);
    $("ekp-cancelar").onclick = fechar;
    fundo.addEventListener("mousedown", (e) => { if (e.target === fundo) fechar(); });
    $("ekp-ir").onclick = async () => {
      const k = lista[Number($("ekp-sel").value)], o = opcoes();
      try {
        const r = converterKeypoints(await lerTxt(k.url), o);
        Object.assign(memoria, o);
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([r.texto], { type: o.ext === "csv" ? "text/csv" : "text/plain" }));
        a.download = `${k.nome}_${o.formato}.${o.ext}`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        nota(IDIOMA.t("{pontos} pontos exportados ({formato}) para {download}.", { pontos: milhar(r.pontos), formato: o.formato, download: a.download }));
        $("ekp-cancelar").textContent = IDIOMA.t("Fechar");
      } catch (e) { nota(IDIOMA.t("Não foi possível exportar: ") + e.message, true); }
    };
    amostra();
  }

  if (typeof window !== "undefined") window.EXPORTAR_KP = { abrir, converterKeypoints };
  if (typeof module !== "undefined") module.exports = { converterKeypoints };

  // ---------- Gabinete: botão no painel das Superfícies ----------
  if (typeof document === "undefined") return;
  function rotuloGabinete(k) {
    const zona = k.zona ? k.zona.replace(/_/g, " ") : "";
    const base = k.nome.replace(/^.*_keypoints_/, !k.zona ? IDIOMA.t("Keypoints tolerância ") : k.classes === "todos" ? IDIOMA.t("Keypoints da zona “{zona}” (todos os pontos), tolerância ", { zona }) : IDIOMA.t("Keypoints da zona “{zona}”, tolerância ", { zona }));
    return (k.origem && k.origem !== "Projeto" ? k.origem + ": " : "") + base + (k.pontos ? ` (${milhar(k.pontos)} pontos)` : "");
  }
  async function abrirGabinete() {
    let kps = [];
    try {
      const r = await fetch("/api/topo/keypoints" + (typeof QS !== "undefined" ? QS : location.search));
      kps = r.ok ? await r.json() : [];
    } catch (e) { kps = []; }
    if (!kps.length) { (window.mensagem || alert)(IDIOMA.t("Este projeto ainda não tem keypoints. Gere-os no Processamento ou com \"Superfície de uma zona da nuvem…\".")); return; }
    abrir(kps.map((k) => ({
      rotulo: rotuloGabinete(k), nome: k.nome,
      url: "/saidas/" + k.arquivo.split("/").map(encodeURIComponent).join("/").replace(/\.xml$/i, ".txt"),
    })), 0);
  }
  function porBotaoGabinete() {
    const painel = document.getElementById("sups-painel");
    if (!painel) return false;
    const ligarBotao = () => {
      const lx = document.getElementById("lx-exportar");
      if (!lx || document.getElementById("ekp-gabinete")) return;
      const b = document.createElement("button");
      b.id = "ekp-gabinete"; b.textContent = IDIOMA.t("Exportar keypoints (CSV/TXT)…");
      b.title = IDIOMA.t("Os pontos dos keypoints já gerados, em P,E,N,Z,D ou E,N,Z, com o separador à escolha");
      b.onclick = abrirGabinete;
      lx.after(b);
    };
    new MutationObserver(ligarBotao).observe(painel, { childList: true, subtree: true });
    ligarBotao();
    return true;
  }
  document.addEventListener("DOMContentLoaded", () => { if (!porBotaoGabinete()) setTimeout(porBotaoGabinete, 500); });
})();
