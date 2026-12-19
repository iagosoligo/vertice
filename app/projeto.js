// projeto.js — Carrega as nuvens (uma ou um projeto) e controla cada camada (v0.3)
// Fica em C:\nuvem\app\ e é incluído no visualizador.html depois do picker.js.

(function () {
  "use strict";

  const PARAMS = new URLSearchParams(location.search);
  const PROJETO = PARAMS.get("projeto");
  const NUVEM = PARAMS.get("nuvem");

  // Cores para o modo "cor única", uma por camada, pela ordem
  const PALETA = ["#9aa3ab", "#4fc3f7", "#ff8a3d", "#b388ff", "#4cd964", "#ff5c8a", "#ffd166", "#2ec4b6"];
  const MODOS = [
    { valor: "rgba", nome: IDIOMA.t("RGB") },
    { valor: "classification", nome: IDIOMA.t("Classificação") },
    { valor: "intensity", nome: IDIOMA.t("Intensidade") },
    { valor: "elevation", nome: IDIOMA.t("Cota") },
    { valor: "color", nome: IDIOMA.t("Cor única") },
  ];
  const FILTROS = {
    tudo: { nome: IDIOMA.t("Todas as classes") },
    sem_ruido: { nome: IDIOMA.t("Sem ruído"), oculta: [7, 18] },
    solo: { nome: IDIOMA.t("Só solo"), mostra: [2] },
    nao_solo: { nome: IDIOMA.t("Só não solo"), oculta: [2, 7, 18] },
  };

  let projeto = null; // { nome, nuvens, camadas }
  const camadas = []; // { arquivo, pc, cfg }
  let filtroClasses = "tudo";
  let temporizadorGravar = null;

  function esperar() {
    if (window.viewer && window.viewer.scene && window.Potree && document.getElementById("pk-painel")) {
      iniciar();
    } else {
      setTimeout(esperar, 200);
    }
  }
  esperar();

  async function iniciar() {
    if (PROJETO) {
      try {
        const r = await fetch("/api/projetos/" + encodeURIComponent(PROJETO));
        if (!r.ok) throw new Error("projeto não encontrado");
        projeto = await r.json();
      } catch (e) {
        alert(IDIOMA.t("Não foi possível abrir este projeto. Volte à página inicial."));
        return;
      }
    } else if (NUVEM) {
      projeto = { nome: NUVEM.replace(/\.copc\.laz$/i, ""), nuvens: [NUVEM], camadas: {} };
    } else {
      return;
    }
    document.title = projeto.nome;
    filtroClasses = (projeto.camadas && projeto.camadas._filtro) || "tudo";

    const nuvens = projeto.nuvens.filter((n) => !(projeto.faltam || []).includes(n));
    nuvens.forEach((arquivo, i) => {
      const guardada = (projeto.camadas || {})[arquivo] || {};
      camadas.push({
        arquivo,
        pc: null,
        cfg: {
          visivel: guardada.visivel !== false,
          modo: guardada.modo || "rgba",
          tamanho: guardada.tamanho || 1,
          cor: guardada.cor || PALETA[i % PALETA.length],
        },
      });
    });

    criarBloco();
    await Promise.all(camadas.map(carregar));
    aplicarFiltro();
    const visiveis = camadas.filter((c) => c.pc && c.pc.visible);
    if (visiveis.length) viewer.fitToScreen(0.5);
    if ((projeto.faltam || []).length) {
      aviso(IDIOMA.t("Nuvens em falta na pasta dados: {lista}", { lista: projeto.faltam.map(limpo).join(", ") }));
    }
  }

  // ---------- Carregamento ----------
  function carregar(c) {
    return new Promise((resolver) => {
      atualizarLinha(c, "A carregar...");
      try {
        Potree.loadPointCloud("../dados/" + c.arquivo, c.arquivo, (e) => {
          c.pc = e.pointcloud;
          c.pc.name = c.arquivo;
          viewer.scene.addPointCloud(c.pc);
          aplicar(c);
          atualizarLinha(c, "");
          resolver();
        });
      } catch (e) {
        console.error(e);
        atualizarLinha(c, IDIOMA.t("Falhou ao carregar."));
        resolver();
      }
    });
  }

  function aplicar(c) {
    if (!c.pc) return;
    const m = c.pc.material;
    c.pc.visible = c.cfg.visivel;
    m.pointSizeType = Potree.PointSizeType.ADAPTIVE;
    m.size = c.cfg.tamanho;
    m.activeAttributeName = c.cfg.modo;
    if (c.cfg.modo === "color" && m.color && m.color.set) m.color.set(c.cfg.cor);
    if (c.cfg.modo === "elevation" && c.pc.boundingBox) {
      try {
        const caixa = c.pc.boundingBox.clone().applyMatrix4(c.pc.matrixWorld);
        m.elevationRange = [caixa.min.z, caixa.max.z];
      } catch (e) {
        console.warn(e);
      }
    }
  }

  // Planta: câmara ortográfica a olhar a pique. Volte a clicar em Planta para endireitar
  // a vista se a tiver rodado; Perspetiva volta ao normal.
  function vista(planta) {
    const modos = Potree.CameraMode || {};
    if (typeof viewer.setCameraMode === "function") {
      viewer.setCameraMode(planta ? modos.ORTHOGRAPHIC : modos.PERSPECTIVE);
    }
    if (planta && typeof viewer.setTopView === "function") viewer.setTopView();
    document.getElementById("pj-planta").classList.toggle("pj-vista-ativa", planta);
    document.getElementById("pj-perspetiva").classList.toggle("pj-vista-ativa", !planta);
  }

  function aplicarFiltro() {
    if (typeof viewer.setClassificationVisibility !== "function") return;
    const f = FILTROS[filtroClasses] || FILTROS.tudo;
    // Só mexe nas classes que o Potree já conhece (têm cor definida);
    // criar classes novas sem cor faz o desenho falhar.
    Object.keys(viewer.classifications || {}).forEach((chave) => {
      const classe = Number(chave); // a chave "DEFAULT" (classes sem nome) dá NaN
      let visivel = true;
      if (f.mostra) visivel = f.mostra.includes(classe);
      if (f.oculta) visivel = !f.oculta.includes(classe);
      viewer.setClassificationVisibility(chave, visivel);
    });
  }

  // ---------- Interface ----------
  function criarBloco() {
    const css = `
      #pj-bloco { border-top: 1px solid #3a434b; padding: 8px 0 10px; margin-bottom: 4px; }
      #pj-bloco .pj-titulo { display: flex; justify-content: space-between; align-items: baseline;
        margin: 0 0 6px; }
      #pj-bloco .pj-titulo strong { font-size: 14px; font-weight: 600; color: #e6e8ea; }
      #pj-bloco .pj-titulo span { color: #8b949c; font-size: 12px; }
      .pj-camada { padding: 6px 0; border-bottom: 1px solid #2a3138; }
      .pj-camada.desligada .pj-nome { color: #6c757d; }
      .pj-linha1 { display: grid; grid-template-columns: 18px 1fr auto; gap: 6px; align-items: center; }
      .pj-linha1 input { margin: 0; accent-color: #f2c200; }
      .pj-nome { word-break: break-all; cursor: pointer; }
      .pj-ir { background: none; border: 1px solid #3a434b; color: #aab2ba; border-radius: 4px;
        padding: 1px 6px; cursor: pointer; font-size: 12px; }
      .pj-ir:hover { color: #f2c200; border-color: #f2c200; }
      .pj-linha2 { display: grid; grid-template-columns: 1fr 70px 24px; gap: 6px; align-items: center;
        margin: 5px 0 0 24px; }
      .pj-linha2 select { padding: 3px 4px !important; font-size: 12px !important; }
      .pj-linha2 input[type=range] { width: 100%; accent-color: #f2c200; }
      .pj-linha2 input[type=color] { width: 24px; height: 22px; padding: 0; border: 1px solid #3a434b;
        background: none; cursor: pointer; }
      .pj-linha2 input[type=color]:disabled { opacity: 0.25; cursor: default; }
      .pj-estado { margin: 3px 0 0 24px; color: #f2c200; font-size: 12px; }
      .pj-estado:empty { display: none; }
      #pj-filtro-linha { display: flex; align-items: center; gap: 8px; margin-top: 8px; color: #aab2ba; }
      #pj-filtro-linha select { flex: 1; }
      #pj-aviso { color: #ff8a8a; font-size: 12px; margin-top: 6px; }
      #pj-vista { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 8px; }
      #pj-vista button { padding: 5px 8px; border-radius: 4px; border: 1px solid #3a434b; background: #2a3138;
        color: #e6e8ea; cursor: pointer; font: inherit; }
      #pj-vista button.pj-vista-ativa { border-color: #f2c200; color: #f2c200; }
      #pj-aviso:empty { display: none; }
    `;
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);

    const bloco = document.createElement("div");
    bloco.id = "pj-bloco";
    const n = camadas.length;
    bloco.innerHTML = `
      <p class="pj-titulo"><strong>${escapar(projeto.nome)}</strong>
        <span>${n} ${n === 1 ? "camada" : "camadas"}</span></p>
      <div id="pj-lista"></div>
      <div id="pj-filtro-linha">
        <label for="pj-filtro">${IDIOMA.t("Classes")}</label>
        <select id="pj-filtro">
          ${Object.entries(FILTROS).map(([k, f]) =>
            `<option value="${k}" ${k === filtroClasses ? "selected" : ""}>${f.nome}</option>`).join("")}
        </select>
      </div>
      <div id="pj-vista">
        <button id="pj-perspetiva" class="pj-vista-ativa" title="${IDIOMA.t("Vista normal, em perspetiva")}">${IDIOMA.t("Perspetiva")}</button>
        <button id="pj-planta" title="${IDIOMA.t("Vista de cima, sem perspetiva: distâncias iguais em todo o ecrã")}">${IDIOMA.t("Planta")}</button>
      </div>
      <p id="pj-aviso"></p>`;

    const painel = document.getElementById("pk-painel");
    painel.insertBefore(bloco, painel.querySelector(".pk-cabecalho"));

    const lista = document.getElementById("pj-lista");
    camadas.forEach((c, i) => lista.appendChild(criarLinha(c, i)));

    document.getElementById("pj-perspetiva").addEventListener("click", () => vista(false));
    document.getElementById("pj-planta").addEventListener("click", () => vista(true));
    document.getElementById("pj-filtro").addEventListener("change", (e) => {
      filtroClasses = e.target.value;
      aplicarFiltro();
      gravarDepois();
    });
  }

  function criarLinha(c, i) {
    const div = document.createElement("div");
    div.className = "pj-camada" + (c.cfg.visivel ? "" : " desligada");
    div.id = "pj-camada-" + i;
    div.innerHTML = `
      <div class="pj-linha1">
        <input type="checkbox" ${c.cfg.visivel ? "checked" : ""} aria-label="${IDIOMA.t("Mostrar {arquivo}", { arquivo: escapar(limpo(c.arquivo)) })}">
        <span class="pj-nome" title="${IDIOMA.t("Clique para ligar só esta camada")}">${escapar(limpo(c.arquivo))}</span>
        <button class="pj-ir" title="${IDIOMA.t("Enquadrar esta camada")}">${IDIOMA.t("Ir")}</button>
      </div>
      <div class="pj-linha2">
        <select aria-label="${IDIOMA.t("Modo de cor")}">
          ${MODOS.map((m) => `<option value="${m.valor}" ${m.valor === c.cfg.modo ? "selected" : ""}>${m.nome}</option>`).join("")}
        </select>
        <input type="range" min="0.2" max="4" step="0.1" value="${c.cfg.tamanho}" aria-label="${IDIOMA.t("Tamanho dos pontos")}">
        <input type="color" value="${c.cfg.cor}" ${c.cfg.modo === "color" ? "" : "disabled"} aria-label="${IDIOMA.t("Cor da camada")}">
      </div>
      <p class="pj-estado"></p>`;

    const [check] = div.getElementsByTagName("input");
    const select = div.querySelector("select");
    const tamanho = div.querySelector("input[type=range]");
    const cor = div.querySelector("input[type=color]");

    check.addEventListener("change", () => alterar(c, div, { visivel: check.checked }));
    select.addEventListener("change", () => {
      cor.disabled = select.value !== "color";
      alterar(c, div, { modo: select.value });
    });
    tamanho.addEventListener("input", () => alterar(c, div, { tamanho: Number(tamanho.value) }));
    cor.addEventListener("input", () => alterar(c, div, { cor: cor.value }));
    div.querySelector(".pj-ir").addEventListener("click", () => {
      if (!c.pc) return;
      if (typeof viewer.zoomTo === "function") viewer.zoomTo(c.pc, 1, 500);
      else viewer.fitToScreen(0.5);
    });
    // Clicar no nome liga só esta camada (ou volta a ligar todas, se já era a única)
    div.querySelector(".pj-nome").addEventListener("click", () => soEsta(c));
    return div;
  }

  function alterar(c, div, mudanca) {
    Object.assign(c.cfg, mudanca);
    div.classList.toggle("desligada", !c.cfg.visivel);
    aplicar(c);
    gravarDepois();
  }

  function soEsta(alvo) {
    const jaSozinha = camadas.every((c) => c.cfg.visivel === (c === alvo));
    camadas.forEach((c, i) => {
      const div = document.getElementById("pj-camada-" + i);
      c.cfg.visivel = jaSozinha ? true : c === alvo;
      div.querySelector("input[type=checkbox]").checked = c.cfg.visivel;
      div.classList.toggle("desligada", !c.cfg.visivel);
      aplicar(c);
    });
    gravarDepois();
  }

  function atualizarLinha(c, texto) {
    const i = camadas.indexOf(c);
    const div = document.getElementById("pj-camada-" + i);
    if (div) div.querySelector(".pj-estado").textContent = texto;
  }

  function aviso(texto) {
    const p = document.getElementById("pj-aviso");
    if (p) p.textContent = texto;
  }

  // ---------- Guardar as configurações no projeto ----------
  function gravarDepois() {
    if (!PROJETO) return; // nuvem avulsa: não há projeto onde guardar
    clearTimeout(temporizadorGravar);
    temporizadorGravar = setTimeout(async () => {
      const dados = { _filtro: filtroClasses };
      camadas.forEach((c) => (dados[c.arquivo] = { ...c.cfg }));
      try {
        await fetch("/api/projetos/" + encodeURIComponent(PROJETO), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ camadas: dados }),
        });
      } catch (e) {
        console.warn("Projeto: não foi possível guardar as camadas.", e);
      }
    }, 800);
  }

  // ---------- Utilidades ----------
  function limpo(arquivo) {
    return arquivo.replace(/\.copc\.laz$/i, "");
  }

  function escapar(t) {
    return String(t).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
})();
