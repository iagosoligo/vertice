/* visualizador_paineis.js: arruma o painel do visualizador em separadores
 *
 * O picker.js cria o painel (#pk-painel) e as ferramentas (projeto, keypoints,
 * correções, perfil, afinar, caixa, corte horizontal) vão pondo lá os seus blocos,
 * cada uma quando fica pronta. Este script não mexe nesses módulos: só leva cada
 * bloco para o separador certo (Pontos, Lista, Camadas, Cortes, Solo), seja qual
 * for a ordem em que aparecem. Os ids não mudam, por isso o resto do código continua
 * a encontrar tudo.
 */
(() => {
  const PARAMS = new URLSearchParams(location.search);
  const PROJETO = PARAMS.get("projeto"), NUVEM = PARAMS.get("nuvem");
  const NOME_PAGINA = document.body.dataset.pagina === "registo" ? "Registo" : "Visualizador";   // registo.html usa este script
  const NOME_VISTO = IDIOMA.t(NOME_PAGINA);                                                         // o nome no ecrã, no idioma

  // ---------- barra de cima ----------
  const qs = PROJETO ? "?projeto=" + encodeURIComponent(PROJETO) : NUVEM ? "?nuvem=" + encodeURIComponent(NUVEM) : "";
  if (PROJETO) {
    fetch("/api/projetos").then((r) => r.json()).then((lista) => {
      const p = (lista || []).find((x) => x.id === PROJETO);
      if (p) document.getElementById("vz-contexto").innerHTML =
        `${NOME_VISTO} <strong>${p.nome.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])}</strong>`;
    }).catch(() => {});
  } else if (NUVEM) {
    document.getElementById("vz-contexto").innerHTML = `${NOME_VISTO} <strong>${NUVEM.replace(/\.copc\.laz$/i, "").replace(/[<>&]/g, "")}</strong>`;
  }
  // os separadores (Projeto, Superfície…) vêm do barra.js, já com o projeto ou a nuvem

  // ---------- para onde vai cada peça ----------
  // [separador, secção dentro do separador]; a ordem desta lista é a ordem no ecrã
  // sem lugar aqui, um bloco fica solto por baixo de todos os separadores
  const NO_REGISTO = NOME_PAGINA === "Registo";   // não tem os separadores Pontos e Grupos: vão para as Camadas
  const ROTAS = [
    ["pk-desc-rot", "pontos", "desc"], ["pk-desc", "pontos", "desc"], ["pk-codigos", "pontos", "desc"], ["pk-cota-caixa", "pontos", "desc"],
    ["pk-num-rot", "pontos", "mais"], ["pk-num", "pontos", "mais"], ["pk-origens-caixa", "pontos", "mais"],
    ["pk-rot-linha", "pontos", "mais"], ["pk-acoes", "pontos", "mais"],
    ["pk-aviso", "pontos", "ajuda"], ["pk-ajuda", "pontos", "ajuda"],

    ["vz-exportar", "lista", "exp"],
    ["vz-vis", NO_REGISTO ? "camadas" : "lista", NO_REGISTO ? "grupos" : "lista"], ["pk-busca", "lista", "lista"],
    ["pk-contagem", "lista", "lista"], ["pk-selecao", "lista", "lista"], ["pk-acoes-sel", "lista", "lista"],
    ["pk-lista", "lista", "lista"], ["pk-arquivo", "lista", "lista"], ["pk-limpar", "lista", "lista"],

    ["pj-bloco", "camadas", null], ["cm-bloco", "camadas", null], ["zk-bloco", "camadas", null], ["pk-grupos-caixa", "camadas", "grupos"],
    ["gr-bloco", NO_REGISTO ? "camadas" : "grupos", NO_REGISTO ? "grupos" : null],

    ["ct-bloco", "cortes", null], ["pl-bloco", "cortes", null], ["hz-bloco", "cortes", null], ["cx-bloco", "cortes", null],

    ["af-bloco", "solo", null], ["cr-bloco", "solo", null],

    ["rg-bloco", "registo", null], ["tj-bloco", "trajetoria", null],
  ];
  const ORDEM = Object.fromEntries(ROTAS.map((r, i) => [r[0], i]));
  const ROTA = Object.fromEntries(ROTAS.map((r) => [r[0], r]));

  function chave(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.id && ROTA[el.id]) return el.id;
    if (el.classList.contains("pk-acoes")) return "pk-acoes";
    if (el.classList.contains("pk-selecao")) return "pk-selecao";
    if (el.tagName === "LABEL") {
      if (el.htmlFor === "pk-desc") return "pk-desc-rot";
      if (el.htmlFor === "pk-num") return "pk-num-rot";
      if (el.querySelector("#pk-rot")) return "pk-rot-linha";
    }
    return null;
  }

  function preparar(painel) {
    if (painel.dataset.arrumado) return;
    painel.dataset.arrumado = "1";

    // separadores e as secções de cada um
    const molde = document.getElementById("vz-paineis").content.cloneNode(true);
    molde.querySelectorAll(".titulo-painel").forEach((h) => { h.textContent = IDIOMA.t(h.textContent.trim()); });   // o tradutor do HTML não vê dentro de <template>
    painel.prepend(molde);
    const sec = (aba, nome) => {
      const d = document.createElement("div");
      d.className = "vz-seccao"; d.dataset.seccao = nome;
      painel.querySelector(`[role=tabpanel][data-aba="${aba}"]`).appendChild(d);
      return d;
    };
    sec("pontos", "desc"); sec("pontos", "mais"); sec("pontos", "ajuda");
    sec("lista", "exp"); sec("lista", "lista");
    // os grupos ficam no fim das camadas, numa secção própria
    const grupos = sec("camadas", "grupos");
    // o Registo tem separador próprio (registo.html): no visualizador fica só o caminho para lá
    if (NOME_PAGINA === "Visualizador" && PROJETO) {
      const ir = sec("camadas", "registo");
      ir.innerHTML = `<a id="vz-abrir-registo" href="/app/registo.html?projeto=${encodeURIComponent(PROJETO)}">${IDIOMA.t("Abrir no Registo")}</a>
        <span class="suave"> ${IDIOMA.t("— registo, georreferenciação e correção da trajetória SLAM")}</span>`;
    }

    // ligar/desligar o pick: sempre à vista, na barra de cima
    const modo = document.getElementById("pk-modo");
    if (modo) document.getElementById("vz-pick-sitio").appendChild(modo);

    // Exportar CSV junto do formato, no separador Lista
    const exp = document.createElement("div");
    exp.id = "vz-exportar"; exp.className = "vz-exportar";
    const fmtRot = painel.querySelector('label[for="pk-formato"]'), fmt = document.getElementById("pk-formato");
    const caixaFmt = document.createElement("div");
    if (fmtRot) caixaFmt.appendChild(fmtRot);
    if (fmt) caixaFmt.appendChild(fmt);
    exp.appendChild(caixaFmt);
    const bExp = document.getElementById("pk-exportar");
    if (bExp) exp.appendChild(bExp);
    painel.appendChild(exp);

    // o que já existe vai já para o sítio; o que vier depois, vai ao chegar
    [...painel.children].forEach(levar);
    new MutationObserver((muds) => {
      for (const m of muds) for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        levar(n);
        n.querySelectorAll?.("[id$='-bloco']").forEach(levar);
      }
    }).observe(painel, { childList: true, subtree: true });

    proximoNaBarra();
    // só agora há separadores para ligar
    const s = document.createElement("script");
    s.src = "/app/subabas.js";
    document.body.appendChild(s);
  }

  function levar(el) {
    const k = chave(el);
    if (!k) return;
    const [, aba, seccao] = ROTA[k];
    const painel = document.getElementById("pk-painel");
    const alvo = seccao
      ? painel.querySelector(`[role=tabpanel][data-aba="${aba}"] [data-seccao="${seccao}"]`)
      : painel.querySelector(`[role=tabpanel][data-aba="${aba}"]`);
    if (!alvo) return;
    if (k === "cr-bloco" && !el.dataset.vzAberto) { el.dataset.vzAberto = "1"; el.open = true; }   // há espaço: abre já
    // pôr na posição certa entre os irmãos já arrumados
    const depois = [...alvo.children].find((c) => {
      const kc = chave(c);
      return kc && ORDEM[kc] > ORDEM[k];
    }) || (seccao ? null : alvo.querySelector(":scope > .vz-seccao"));
    if (el.parentElement === alvo && (depois ? el.nextElementSibling === depois : !el.nextElementSibling)) return;
    alvo.insertBefore(el, depois);
  }

  // "Próximo: 50001 · TN" na barra, para se ver o que vai ser pickado em qualquer separador
  function proximoNaBarra() {
    const num = document.getElementById("pk-num"), desc = document.getElementById("pk-desc");
    const alvo = document.getElementById("vz-proximo");
    if (!num || !desc) return;
    const mostrar = () => {
      const d = desc.value.trim();
      alvo.innerHTML = num.value ? IDIOMA.t("Próximo <strong>{n}</strong>", { n: num.value }) + `${d ? " · <strong>" + d.replace(/[<>&]/g, "") + "</strong>" : ""}` : "";
    };
    ["input", "change"].forEach((ev) => { num.addEventListener(ev, mostrar); desc.addEventListener(ev, mostrar); });
    // o picker muda estes campos por código (atalhos, depois de pickar): ver de vez em quando
    setInterval(mostrar, 500);
    mostrar();
  }

  const ja = document.getElementById("pk-painel");
  if (ja) preparar(ja);
  else new MutationObserver((m, obs) => {
    const p = document.getElementById("pk-painel");
    if (p) { obs.disconnect(); preparar(p); }
  }).observe(document.body, { childList: true });
})();
