// camadas.js — Mostra os keypoints já gerados por cima das nuvens (v0.3)
// Num projeto, lista os keypoints de todas as nuvens do projeto.
// Fica em C:\nuvem\app\ e é incluído no visualizador.html depois do picker.js.

(function () {
  "use strict";

  const PARAMS = new URLSearchParams(location.search);
  const NUVEM = PARAMS.get("nuvem");
  const PROJETO = PARAMS.get("projeto");
  let variasNuvens = false;
  const COR = [1.0, 0.23, 0.19]; // vermelho, para contrastar com o terreno e com o amarelo do painel
  const ELEVAR = 0.05; // sobe 5 cm só na visualização, para os keypoints não se esconderem na nuvem
  const carregadas = {}; // arquivo -> nuvem do Potree (ou promessa a carregar)
  let lista = [];
  let tamanho = 5;

  function esperar() {
    // Espera também pelo bloco de camadas, para ficar logo abaixo dele
    if (window.viewer && window.Potree && document.getElementById("pj-bloco")) {
      iniciar();
    } else {
      setTimeout(esperar, 250);
    }
  }
  esperar();

  async function iniciar() {
    let nuvens = [];
    try {
      if (PROJETO) {
        const p = await (await fetch("/api/projetos/" + encodeURIComponent(PROJETO))).json();
        nuvens = p.nuvens || [];
      } else if (NUVEM) {
        nuvens = [NUVEM];
      }
      variasNuvens = nuvens.length > 1;
      const respostas = await Promise.all(nuvens.map((n) =>
        fetch("/api/superficies?nuvem=" + encodeURIComponent(n)).then((r) => r.json())
          .then((l) => l.map((s) => ({ ...s, nuvem: n })))));
      lista = respostas.flat();
      if (PROJETO) {
        // Keypoints combinados do projeto aparecem primeiro
        const r = await fetch("/api/superficies?projeto=" + encodeURIComponent(PROJETO));
        const doProjeto = (await r.json()).map((s) => ({ ...s, nuvem: "Projeto" }));
        lista = [...doProjeto, ...lista];
        if (doProjeto.length) variasNuvens = true;
      }
    } catch (e) {
      return; // sem o servidor.py não há camadas
    }
    criarBloco();
  }

  // Lista de novo (zona_keypoints.js chama-a quando acaba): refaz o bloco, mantendo as nuvens já carregadas
  window.CAMADAS_KP = {
    async recarregar() {
      const antigo = document.getElementById("cm-bloco");
      const aberta = antigo && antigo.querySelector("#cm-sel") ? antigo.querySelector("#cm-sel").value : "";
      const arquivo = aberta !== "" ? (lista[Number(aberta)] || {}).arquivo : null;
      const ancora = document.createElement("span");
      if (antigo) antigo.replaceWith(ancora);
      await iniciar();
      const novo = document.getElementById("cm-bloco");
      if (novo && ancora.isConnected) ancora.replaceWith(novo); else ancora.remove();
      const i = lista.findIndex((s) => s.arquivo === arquivo);
      if (i >= 0 && document.getElementById("cm-sel")) document.getElementById("cm-sel").value = String(i);
    },
  };

  // ---------- Interface ----------
  function criarBloco() {
    const css = `
      #cm-bloco { border-top: 1px solid #3a434b; border-bottom: 1px solid #3a434b;
        padding: 8px 0 10px; margin-bottom: 4px; }
      #cm-bloco .cm-titulo { display: flex; align-items: center; gap: 6px;
        color: #aab2ba; margin: 0 0 4px; }
      #cm-bloco .cm-cor { width: 10px; height: 10px; border-radius: 50%; background: rgb(255, 59, 48); }
      #cm-bloco .cm-linha { display: flex; align-items: center; gap: 8px; margin-top: 6px; color: #aab2ba; }
      #cm-bloco .cm-linha input { flex: 1; accent-color: #f2c200; }
      #cm-info, #cm-bloco .cm-vazio { color: #8b949c; font-size: 12px; margin: 6px 0 0; }
    `;
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);

    const bloco = document.createElement("div");
    bloco.id = "cm-bloco";
    if (!lista.length) {
      bloco.innerHTML = `
        <p class="cm-titulo">${IDIOMA.t("Keypoints")}</p>
        <p class="cm-vazio">${variasNuvens ? IDIOMA.t("Ainda não há keypoints destas nuvens. Gere-os na página inicial.") : IDIOMA.t("Ainda não há keypoints desta nuvem. Gere-os na página inicial.")}</p>`;
    } else {
      bloco.innerHTML = `
        <label class="cm-titulo" for="cm-sel"><span class="cm-cor"></span>${IDIOMA.t("Keypoints")}</label>
        <select id="cm-sel">
          <option value="">${IDIOMA.t("Não mostrar")}</option>
          ${lista.map((s, i) => `<option value="${i}">${rotulo(s)}</option>`).join("")}
        </select>
        <div class="cm-linha">
          <label for="cm-tam">${IDIOMA.t("Tamanho")}</label>
          <input id="cm-tam" type="range" min="2" max="12" step="1" value="${tamanho}">
        </div>
        <button id="cm-exportar" type="button" style="margin-top:6px" title="${IDIOMA.t("Os pontos destes keypoints em P,E,N,Z,D, E,N,Z..., com o separador à escolha")}">${IDIOMA.t("Exportar CSV/TXT…")}</button>
        <p id="cm-info"></p>`;
    }

    document.getElementById("pj-bloco").after(bloco);

    if (!lista.length) return;
    document.getElementById("cm-sel").addEventListener("change", (e) => {
      const i = e.target.value;
      mostrar(i === "" ? null : lista[Number(i)]);
    });
    document.getElementById("cm-exportar").addEventListener("click", () => {
      const i = document.getElementById("cm-sel").value;
      window.EXPORTAR_KP?.abrir(lista.map((s) => ({
        rotulo: rotulo(s), url: s.url.replace(/\.copc\.laz$/i, ".txt"),
        nome: s.arquivo.replace(/\.copc\.laz$/i, ""),
      })), i === "" ? 0 : Number(i));
    });
    document.getElementById("cm-tam").addEventListener("input", (e) => {
      tamanho = Number(e.target.value);
      Object.values(carregadas).forEach((pc) => {
        if (pc && pc.material) pc.material.size = tamanho;
      });
    });
  }

  function rotulo(s) {
    const tol = s.tolerancia != null ? decimal(s.tolerancia * 100, 1) + " cm" : s.arquivo;
    const zona = s.zona ? `zona “${s.zona.nome.replace(/_/g, " ")}”${s.classes === "todos" ? " (todos)" : ""}, ` : "";
    const texto = zona + (s.keypoints != null ? `${tol}, ${milhar(s.keypoints)} pontos` : tol);
    return variasNuvens ? `${s.nuvem.replace(/\.copc\.laz$/i, "")}: ${texto}` : texto;
  }

  function info(s) {
    const partes = [];
    if (s.pontos_solo) partes.push(IDIOMA.t("{n}% do solo", { n: decimal((100 * s.keypoints) / s.pontos_solo, 1) }));
    if (s.erro_max != null) partes.push(IDIOMA.t("erro máximo {n} cm", { n: decimal(s.erro_max * 100, 1) }));
    if (s.celula) partes.push(IDIOMA.t("mediana {celula} m", { celula: decimal(s.celula, 2) }));
    (s.comparacoes || []).forEach((c) =>
      partes.push(IDIOMA.t("{nuvem} {d} cm face às anteriores", { nuvem: c.nuvem, d: (c.diferenca >= 0 ? "+" : "") + decimal(c.diferenca * 100, 1) })));
    return partes.join(", ");
  }

  // ---------- Camadas ----------
  async function mostrar(escolhida) {
    Object.entries(carregadas).forEach(([arquivo, pc]) => {
      if (pc && pc.visible !== undefined) pc.visible = !!escolhida && arquivo === escolhida.arquivo;
    });
    const caixa = document.getElementById("cm-info");
    if (!escolhida) {
      caixa.textContent = "";
      return;
    }
    caixa.textContent = info(escolhida);
    if (!carregadas[escolhida.arquivo]) {
      caixa.textContent = IDIOMA.t("A carregar...");
      try {
        carregadas[escolhida.arquivo] = await carregar(escolhida);
        caixa.textContent = info(escolhida);
      } catch (e) {
        console.error(e);
        caixa.textContent = IDIOMA.t("Não foi possível carregar estes keypoints.");
      }
    }
  }

  function carregar(s) {
    return new Promise((resolver, rejeitar) => {
      try {
        Potree.loadPointCloud(s.url, "Keypoints " + rotulo(s), (e) => {
          const pc = e.pointcloud;
          pc.ignorarPick = true;
          pc.position.z += ELEVAR;
          pc.updateMatrixWorld(true);
          const m = pc.material;
          m.activeAttributeName = "color";
          if (m.color && m.color.setRGB) m.color.setRGB(COR[0], COR[1], COR[2]);
          m.pointSizeType = Potree.PointSizeType.FIXED;
          m.size = tamanho;
          viewer.scene.addPointCloud(pc);
          resolver(pc);
        });
      } catch (e) {
        rejeitar(e);
      }
    });
  }

  // ---------- Utilidades ----------
  function milhar(n) {
    return Number(n).toLocaleString("pt-PT");
  }

  function decimal(x, casas) {
    return Number(x).toLocaleString("pt-PT", { minimumFractionDigits: casas, maximumFractionDigits: casas });
  }
})();
