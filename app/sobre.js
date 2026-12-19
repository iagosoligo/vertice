// sobre.js — Janela "Sobre" do Vértice: botão ⓘ ao lado do nome, em todas as páginas. Abre sozinha só na primeira
// vez que se usa o programa (fica marcado no config.json do servidor: o armazenamento da janela não dura entre arranques).
(function () {
  "use strict";
  const t = window.IDIOMA ? IDIOMA.t   // idioma.js (a página carrega-o no <head>); sem ele, a origem
    : (f, v) => Object.entries(v || {}).reduce((s, [k, x]) => s.split("{" + k + "}").join(x), f.replace(/\|[^|]*$/, ""));
  // contactos mostrados na janela (vazios ficam escondidos)
  const CONTACTO = { email: "", site: "", youtube: "" };
  const marca = document.querySelector("header .marca");
  if (!marca || document.getElementById("sobre-vertice")) return;
  const css = document.createElement("style");
  css.textContent = `
  .sobre-btn { background: none; border: 0; color: #9aa3ab; font-size: 15px; line-height: 1; cursor: pointer; padding: 2px 6px; margin-left: -4px; }
  .sobre-btn:hover { color: #f2c200; }
  #sobre-vertice { border: 1px solid #343d46; border-radius: 14px; background: #1c2126; color: #e6e8ea; padding: 0; width: min(520px, 92vw); font: 14px "Segoe UI", Arial, sans-serif; }
  #sobre-vertice::backdrop { background: rgba(10, 12, 14, .65); }
  #sobre-vertice .topo { display: flex; gap: 18px; align-items: center; padding: 26px 28px 18px; border-bottom: 1px solid #2b333b; }
  #sobre-vertice .topo img { width: 84px; height: 84px; flex: none; }
  #sobre-vertice h1 { margin: 0; font-size: 30px; font-weight: 600; letter-spacing: .5px; }
  #sobre-vertice h1 b { color: #f2c200; font-weight: 600; }
  #sobre-vertice .lema { margin: 4px 0 0; color: #f2c200; font-style: italic; }
  #sobre-vertice .ver { margin: 6px 0 0; color: #9aa3ab; font-size: 12px; }
  #sobre-vertice .corpo { padding: 16px 28px 8px; line-height: 1.55; }
  #sobre-vertice .corpo p { margin: 0 0 10px; }
  #sobre-vertice .creditos { margin: 6px 0 12px; padding: 12px 14px; border-left: 3px solid #f2c200; background: #242a30; border-radius: 0 8px 8px 0; }
  #sobre-vertice .creditos p { margin: 0 0 4px; } #sobre-vertice .creditos .nota { color: #9aa3ab; font-size: 12px; margin: 6px 0 0; }
  #sobre-vertice .livres { color: #9aa3ab; font-size: 12px; }
  #sobre-vertice .rodape { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 10px 28px 20px; }
  #sobre-vertice .rodape label { color: #9aa3ab; font-size: 13px; display: flex; gap: 6px; align-items: center; }
  #sobre-vertice .rodape button { background: #f2c200; color: #1c2126; border: 0; border-radius: 6px; padding: 7px 18px; font: 600 14px "Segoe UI", Arial, sans-serif; cursor: pointer; }
  #sobre-vertice .contacto { display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 0 0 12px; font-size: 13px; }
  #sobre-vertice .contacto a { color: #f2c200; text-decoration: none; } #sobre-vertice .contacto a:hover { text-decoration: underline; }`;
  document.head.appendChild(css);

  const btn = document.createElement("button");
  btn.className = "sobre-btn"; btn.type = "button"; btn.title = t("Sobre o Vértice (versão e contactos)"); btn.setAttribute("aria-label", t("Sobre o Vértice")); btn.textContent = "ⓘ";
  marca.after(btn);

  function contactos() {
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const url = (s) => (/^https?:\/\//i.test(s) ? s : "https://" + s);
    const itens = [CONTACTO.email && `<a href="mailto:${esc(CONTACTO.email)}">✉ ${esc(CONTACTO.email)}</a>`,
                   CONTACTO.site && `<a href="${esc(url(CONTACTO.site))}" target="_blank" rel="noopener">🌐 ${esc(CONTACTO.site.replace(/^https?:\/\//i, ""))}</a>`,
                   CONTACTO.youtube && `<a href="${esc(url(CONTACTO.youtube))}" target="_blank" rel="noopener">▶ YouTube</a>`].filter(Boolean);
    return itens.length ? `<p class="contacto">${itens.join("")}</p>` : "";
  }

  const dlg = document.createElement("dialog");
  dlg.id = "sobre-vertice";
  dlg.innerHTML = `
    <div class="topo"><img src="/app/vertice.svg" alt="">
      <div><h1>V<b>é</b>rtice</h1><p class="lema">${t("o ponto onde tudo começa")}</p><p class="ver" id="sobre-versao"></p></div></div>
    <div class="corpo">
      <p>${t("Levantamento topográfico do campo ao desenho: nuvens de pontos de drone e LiDAR, pontos de campo, superfícies, perfis e volumes, desenho CAD e cotas, parcelas, estradas, rotundas e ligações, relatórios e exportação para DXF, LandXML, KML e CSV.")}</p>
      <div class="creditos">
        <p>${t("Criado por <b>Iago</b>, engenheiro geoespacial, em Viana do Castelo.")}</p>
        <p>${t("Desenvolvido em conjunto com o <b>Claude</b>, da Anthropic: linha a linha, conversa a conversa.")}</p>
        <p class="nota">${t("Começou por ser um simples picker de nuvens de pontos.")}</p>
      </div>
      ${contactos()}
      <p class="livres">${t("Assenta em software livre: Potree e three.js (visualização 3D), PDAL e GDAL (nuvens e coordenadas), ezdxf (DXF), Delaunator (triangulação) e pywebview (janela).")}</p>
      <p class="livres">${t("O Vértice é software livre: © 2026 Iago, licença <b>GNU AGPL-3.0</b>. Pode usá-lo, alterá-lo e partilhá-lo; quem o distribuir (ou o puser num servidor) alterado tem de manter o código aberto e este aviso. Sem garantia. Texto completo no ficheiro LICENSE, na pasta do programa.")}</p>
    </div>
    <div class="rodape"><label>🌐 <select id="sobre-idioma" title="${t("Idioma")}"></select></label><button type="button" id="sobre-fechar">${t("Fechar")}</button></div>`;
  document.body.appendChild(dlg);
  if (window.IDIOMA?.seletor) IDIOMA.seletor(dlg.querySelector("#sobre-idioma")); else dlg.querySelector("#sobre-idioma").parentElement.remove();
  dlg.querySelector("#sobre-fechar").onclick = () => dlg.close();
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });   // clique fora fecha

  let info = null;
  const lerInfo = async () => { if (!info) { try { info = await (await fetch("/api/info")).json(); } catch (e) { info = {}; } } return info; };
  async function abrir() {
    const i = await lerInfo();
    if (i.versao) dlg.querySelector("#sobre-versao").textContent = t("Versão {versao}", { versao: i.versao });
    if (!dlg.open) dlg.showModal();
  }
  btn.onclick = () => abrir();
  // primeira vez que se usa o programa: abre sozinha e fica marcado no servidor (não volta a abrir)
  lerInfo().then((i) => {
    if (i.sobre_visto !== false) return;                               // já vista (ou servidor antigo, sem o campo)
    fetch("/api/sobre/visto", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
    setTimeout(abrir, 600);
  });
  window.SOBRE = { abrir };
})();
