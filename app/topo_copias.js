// topo_copias.js — Cópias de segurança do projeto (clique no "Guardado às…" da barra de cima da Superfície).
// As cópias são automáticas, no servidor (copias.py); aqui vê-se a lista, faz-se uma cópia agora e repõe-se uma.
(function () {
  "use strict";
  if (typeof CTX === "undefined" || !CTX?.projeto) return;
  const estado = document.getElementById("gravado"); if (!estado) return;
  const api = (c) => `/api/projetos/${encodeURIComponent(CTX.projeto)}/${c}`;
  estado.style.cursor = "pointer"; estado.title = IDIOMA.t("Cópias de segurança do projeto (clique para ver, fazer ou repor)");
  estado.setAttribute("role", "button"); estado.tabIndex = 0;
  // antes da primeira gravação da sessão o estado está vazio: mostra-se a entrada para as cópias
  if (!estado.textContent.trim()) estado.textContent = IDIOMA.t("Cópias de segurança");

  const css = document.createElement("style");
  css.textContent = `
  #copias-dlg { border: 1px solid #343d46; border-radius: 12px; background: #1c2126; color: #e6e8ea; padding: 0; width: min(560px, 94vw); font: 13px "Segoe UI", Arial, sans-serif; }
  #copias-dlg::backdrop { background: rgba(10, 12, 14, .6); }
  #copias-dlg header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px 6px; border: 0; background: none; height: auto; }
  #copias-dlg h2 { margin: 0; font-size: 17px; } #copias-dlg .sub { margin: 0 20px 10px; color: #9aa3ab; font-size: 12px; line-height: 1.5; }
  #copias-dlg .lista { max-height: 50vh; overflow: auto; margin: 0 20px; border-top: 1px solid #2b333b; }
  #copias-dlg .cp { display: grid; grid-template-columns: 1fr auto auto; gap: 10px; align-items: center; padding: 7px 2px; border-bottom: 1px solid #2b333b; }
  #copias-dlg .cp small { color: #9aa3ab; } #copias-dlg .cp .m { font-size: 11px; padding: 1px 6px; border-radius: 4px; background: #242a30; color: #9aa3ab; }
  #copias-dlg .cp .m.manual { color: #f2c200; }
  #copias-dlg button { background: #242a30; color: #e6e8ea; border: 1px solid #343d46; border-radius: 6px; padding: 4px 12px; cursor: pointer; font: inherit; }
  #copias-dlg button.principal { background: #f2c200; color: #1c2126; border-color: #f2c200; font-weight: 600; }
  #copias-dlg footer { display: flex; justify-content: space-between; gap: 8px; padding: 12px 20px 16px; }`;
  document.head.appendChild(css);
  const dlg = document.createElement("dialog"); dlg.id = "copias-dlg"; document.body.appendChild(dlg);
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });

  const quando = (iso) => { const d = new Date(iso); return isNaN(d) ? iso : d.toLocaleString(IDIOMA.locale, { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
  const tamanho = (b) => (b == null ? "" : b > 1048576 ? IDIOMA.t("{n} MB", { n: (b / 1048576).toLocaleString(IDIOMA.locale, { maximumFractionDigits: 1 }) }) : IDIOMA.t("{n} kB", { n: Math.max(1, Math.round(b / 1024)) }));
  async function abrir() {
    let r; try { r = await pedir(api("copias")); } catch (e) { mensagem(IDIOMA.t("Não foi possível ler as cópias: ") + e.message, true); return; }
    dlg.innerHTML = `
      <header><h2>${IDIOMA.t("Cópias de segurança")}</h2><button id="cp-x" aria-label="${IDIOMA.t("Fechar")}">✕</button></header>
      <p class="sub">${IDIOMA.t("O Vértice guarda sozinho uma cópia do projeto (pontos, grupos, superfícies, desenho e obra; as nuvens não) antes de guardar, no máximo de {min} em {min} minutos. Ficam as {recentes} mais recentes e uma por dia nos últimos {dias} dias. Repor uma cópia faz primeiro uma cópia do estado atual, por isso também se pode desfazer.", { min: r.intervalo_min, recentes: r.recentes, dias: r.dias })}</p>
      <div class="lista">${r.copias.length ? r.copias.map((c) => `<div class="cp">
          <span>${quando(c.data)}<br><small>${IDIOMA.t("{n} ficheiros", { n: c.ficheiros ?? "?" })} · ${tamanho(c.bytes)}</small></span>
          <span class="m ${c.motivo === "automática" ? "" : "manual"}">${escapar(c.motivo)}</span>
          <button data-repor="${escapar(c.nome)}">${IDIOMA.t("Repor")}</button></div>`).join("")
        : `<p class="sub" style="margin:10px 0">${IDIOMA.t("Ainda não há cópias deste projeto: a primeira faz-se na próxima gravação (ou carregue em \"Fazer uma cópia agora\").")}</p>`}</div>
      <footer><button class="principal" id="cp-fazer">${IDIOMA.t("Fazer uma cópia agora")}</button><button id="cp-fechar">${IDIOMA.t("Fechar")}</button></footer>`;
    dlg.querySelector("#cp-x").onclick = dlg.querySelector("#cp-fechar").onclick = () => dlg.close();
    dlg.querySelector("#cp-fazer").onclick = async () => {
      try { if (temporizador) { clearTimeout(temporizador); temporizador = null; await gravarAgora(); } } catch (e) {}   // primeiro o que está por gravar
      try { await pedir(api("copias/fazer"), {}); mensagem(IDIOMA.t("Cópia de segurança feita.")); abrir(); } catch (e) { mensagem(IDIOMA.t("Não foi possível fazer a cópia: ") + e.message, true); }
    };
    dlg.querySelectorAll("[data-repor]").forEach((b) => b.onclick = async () => {
      const c = r.copias.find((x) => x.nome === b.dataset.repor);
      if (!confirm(IDIOMA.t("Repor o projeto como estava em {data}?\n\nAntes disso faz-se uma cópia do estado atual (pode voltar a ele pela mesma lista). A página volta a abrir.", { data: quando(c.data) }))) return;
      // a página não pode voltar a gravar o estado atual por cima do que se vai repor
      try { clearTimeout(temporizador); temporizador = null; } catch (e) {}
      window.agendarGravacao = () => {};
      try { const x = await pedir(api("copias/repor"), { nome: c.nome }); mensagem(IDIOMA.t("Cópia reposta ({repostos} ficheiros). A abrir de novo…", { repostos: x.repostos })); setTimeout(() => location.reload(), 400); }
      catch (e) { mensagem(IDIOMA.t("Não foi possível repor: ") + e.message, true); }
    });
    if (!dlg.open) dlg.showModal();
  }
  estado.addEventListener("click", abrir);
  estado.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrir(); } });
  window.COPIAS = { abrir };
})();
