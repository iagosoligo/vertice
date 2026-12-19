// sigef_cartorios.js — SIGEF: botão 🔍 ao lado de cada campo "CNS do cartório" (imóvel e confrontantes) que pesquisa o
// cartório no Justiça Aberta do CNJ (pelo servidor: sigef_cartorios.py) e preenche o CNS no formato 04.729-0.
// Não mexe no sigef.js: um observador põe o botão nos campos quando aparecem.
(function () {
  "use strict";
  const CAMPOS = '[data-im="cns"], #dc-cns, #dk-cns';
  const UFS = "AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO".split(" ");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const lembrar = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } return null; };

  // UF e município a partir do imóvel ("Jacutinga-MG; Ouro Fino-MG")
  function palpite() {
    const im = window.SIGEF_PAGINA?.estado?.().imovel || {};
    const m = String(im.municipios || "").split(";")[0].trim().match(/^(.*?)[\s\-/]+([A-Za-z]{2})$/);
    return { uf: m ? m[2].toUpperCase() : (lembrar("sigef_cns_uf") || ""), busca: m ? m[1].trim() : String(im.municipios || "").split(";")[0].trim() };
  }

  function dialogo(entrada) {
    const P = window.SIGEF_PAGINA; if (!P) return;
    const g = palpite();
    const d = document.createElement("dialog");
    d.style.width = "min(680px, 96vw)";
    d.innerHTML = `<h2>${IDIOMA.t("Pesquisar o CNS do cartório")}</h2>
      <p class="suave" style="margin:0 0 6px">${IDIOMA.t("Lista de serventias do Justiça Aberta (CNJ). Na primeira pesquisa de uma UF a lista é baixada e guardada neste computador (em MG leva perto de 1 minuto).")}</p>
      <div class="linha-campos tres">
        <label class="campo">UF<select id="cn-uf"><option value="">—</option>${UFS.map((u) => `<option ${u === g.uf ? "selected" : ""}>${u}</option>`).join("")}</select></label>
        <label class="campo" style="grid-column:span 2">${IDIOMA.t("Município, nome do cartório ou CNS")}<input type="text" id="cn-busca" value="${esc(g.busca)}"></label>
      </div>
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        <label class="check" style="margin:0"><input type="checkbox" id="cn-ri" checked> ${IDIOMA.t("Só Registro de Imóveis")}</label>
        <span class="folga" style="flex:1"></span>
        <button id="cn-pesquisar" class="principal">${IDIOMA.t("Pesquisar")}</button>
      </div>
      <div id="cn-res" style="max-height:320px;overflow:auto;margin-top:8px"></div>
      <p class="tenue">${IDIOMA.t("Fonte: Justiça Aberta (CNJ). A consulta usa a API pública da página de serventias, que o CNJ pode mudar; se falhar, escreva o CNS à mão.")} <a href="#" id="cn-renovar">${IDIOMA.t("Baixar de novo a lista desta UF")}</a></p>
      <div class="botoes" style="justify-content:flex-end"><button id="cn-fechar">${IDIOMA.t("Fechar")}</button></div>`;
    document.body.appendChild(d);
    const q = (s) => d.querySelector(s);
    const fechar = () => { d.close(); d.remove(); };
    q("#cn-fechar").onclick = fechar;
    d.addEventListener("cancel", (e) => { e.preventDefault(); fechar(); });
    let ocupado = false;
    async function pesquisar(renovar) {
      if (ocupado) return;
      const uf = q("#cn-uf").value, busca = q("#cn-busca").value.trim();
      const soCns = /^\d{2}\.?\d{3}-?\d$/.test(busca);
      if (!uf && !soCns) { q("#cn-res").innerHTML = `<div class="alerta">${IDIOMA.t("Escolha a UF.")}</div>`; return; }
      if (uf) lembrar("sigef_cns_uf", uf);
      ocupado = true; q("#cn-pesquisar").disabled = true;
      q("#cn-res").innerHTML = `<p class="tenue">${uf ? IDIOMA.t("Pesquisando em {uf}… (na primeira vez de cada UF pode levar até 1 minuto)", { uf }) : IDIOMA.t("Pesquisando… (na primeira vez de cada UF pode levar até 1 minuto)")}</p>`;
      try {
        const r = await P.pedir("/api/sigef/cartorios", { uf: soCns && !uf ? "" : uf, busca, so_ri: q("#cn-ri").checked, renovar: !!renovar });
        if (!r.cartorios.length) { q("#cn-res").innerHTML = `<div class="alerta">${q("#cn-ri").checked ? IDIOMA.t("Nenhum cartório encontrado (com Registro de Imóveis; desmarque para ver todos).") : IDIOMA.t("Nenhum cartório encontrado.")}</div>`; return; }
        q("#cn-res").innerHTML = `${r.baixou ? `<div class="alerta ok">${esc(IDIOMA.t("Lista de {uf} baixada do CNJ e guardada neste computador.", { uf }))}</div>` : ""}
          <table class="vert" style="width:100%;white-space:normal;table-layout:auto"><tr><th>CNS</th><th>${IDIOMA.t("Cartório")}</th><th>${IDIOMA.t("Município")}</th><th></th></tr>
          ${r.cartorios.map((c, i) => `<tr${c.ativo ? "" : ' style="opacity:.55"'}><td style="white-space:nowrap"><b>${esc(c.cns)}</b></td>
            <td style="white-space:normal">${esc(c.nome)}<br><span class="tenue">${esc(c.natureza)}${c.responsavel ? ` · ${esc(c.responsavel)}` : ""}${c.ativo ? "" : " · " + IDIOMA.t("inativo")}</span></td>
            <td style="white-space:nowrap">${esc(c.cidade)}-${esc(c.uf)}</td><td><button class="mini principal" data-i="${i}">${IDIOMA.t("Usar")}</button></td></tr>`).join("")}</table>
          ${r.total > r.cartorios.length ? `<p class="tenue">${IDIOMA.t("Mostrando {n} de {total}: escreva mais do nome.", { n: r.cartorios.length, total: r.total })}</p>` : ""}`;
        q("#cn-res").querySelectorAll("[data-i]").forEach((b) => b.onclick = () => {
          entrada.value = r.cartorios[+b.dataset.i].cns;
          entrada.dispatchEvent(new Event("input", { bubbles: true }));
          entrada.dispatchEvent(new Event("change", { bubbles: true }));
          fechar();
        });
      } catch (e) {
        q("#cn-res").innerHTML = `<div class="alerta">${esc(e.message)}</div>`;
      } finally { ocupado = false; q("#cn-pesquisar").disabled = false; }
    }
    q("#cn-pesquisar").onclick = () => pesquisar(false);
    q("#cn-busca").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); pesquisar(false); } });
    q("#cn-renovar").onclick = (e) => { e.preventDefault(); pesquisar(true); };
    d.showModal();
    q("#cn-busca").focus();
  }

  // um botão 🔍 ao lado de cada campo de CNS que aparecer
  function ligar() {
    document.querySelectorAll(CAMPOS).forEach((i) => {
      if (i.dataset.cnsLigado) return;
      i.dataset.cnsLigado = "1";
      const b = document.createElement("button");
      b.type = "button"; b.className = "mini"; b.textContent = "🔍"; b.title = IDIOMA.t("Pesquisar o CNS do cartório (Justiça Aberta, CNJ)");
      b.style.cssText = "margin-left:4px;padding:2px 6px;flex:none";
      const caixa = document.createElement("span");
      caixa.style.cssText = "display:flex;align-items:center;gap:0";
      i.replaceWith(caixa); caixa.append(i, b);
      i.style.flex = "1"; i.style.minWidth = "0";
      b.onclick = (e) => { e.preventDefault(); dialogo(i); };
    });
  }
  let pendente = false;
  new MutationObserver(() => { if (pendente) return; pendente = true; setTimeout(() => { pendente = false; ligar(); }, 30); })
    .observe(document.body, { childList: true, subtree: true });
  ligar();
})();
