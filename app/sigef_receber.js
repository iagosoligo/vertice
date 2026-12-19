// sigef_receber.js — SIGEF: receber parcelas do Gabinete ("Enviar para o SIGEF" no CAD ou nas Parcelas).
// O Gabinete deixa as parcelas em localStorage ("vertice_para_sigef_<projeto>": [{nome, pts: [[e, n]]}]) e abre esta
// página com ?receber=1; aqui entram como parcelas do imóvel (sigef.js → receberParcelas: vértices ligados aos que
// já existem e aos pontos do levantamento até 2 cm, senão virtuais; sentido horário). Ctrl+Z desfaz.
(function () {
  "use strict";
  const url = new URLSearchParams(location.search);
  const pid = url.get("projeto");
  if (!url.has("receber") || !pid) return;
  const CHAVE = "vertice_para_sigef_" + pid;

  function receber(tentativas = 0) {
    const P = window.SIGEF_PAGINA;
    // espera que a página tenha o imóvel e os pontos carregados
    if (!P?.receberParcelas || !document.getElementById("lista-parcelas") || !P.todosPontos) {
      if (tentativas < 100) setTimeout(() => receber(tentativas + 1), 200);
      return;
    }
    url.delete("receber");
    history.replaceState(null, "", location.pathname + "?" + url);
    let lista = [];
    try { lista = JSON.parse(localStorage.getItem(CHAVE) || "[]"); localStorage.removeItem(CHAVE); } catch (e) { lista = []; }
    if (!lista.length) { P.aviso(IDIOMA.t("Não chegou nenhuma parcela do Gabinete.")); return; }
    const r = P.receberParcelas(lista);
    if (!r.n) { P.aviso(IDIOMA.t("As parcelas do Gabinete não tinham 3 vértices ou mais."), "erro"); return; }
    P.aviso(IDIOMA.t("{n} parcela(s) do Gabinete: {ligados} vértice(s) já existentes", { n: r.n, ligados: r.ligados })
      + (r.virtuais ? IDIOMA.t(", {n} virtual(is) (sem ponto do levantamento a menos de 2 cm)", { n: r.virtuais }) : "") + ". "
      + IDIOMA.t("Confira os tipos, os métodos, os confrontantes e salve. Ctrl+Z desfaz."), r.virtuais ? "" : "ok");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => receber()); else receber();
})();
