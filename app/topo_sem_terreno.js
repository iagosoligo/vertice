// topo_sem_terreno.js — Obra sem terreno.
// Um projeto pode ficar sem superfície (ou com a superfície marcada como terreno ainda vazia). As obras continuam a
// funcionar em planta e em perfil (eixo, rasante, secção, rotundas, ligações, drenagem), mas o que depende do terreno
// fica de fora: taludes, transversais com o terreno, cotas da drenagem pelo terreno e implantação dos taludes.
// Este módulo só avisa: uma faixa no topo do painel Obra e os botões que sem terreno não dão nada ficam desligados.
// Não mexe nas obras nem nos cálculos. Expõe window.temTerrenoObra().
(() => {
  // botões que precisam mesmo do terreno → dica quando estão desligados
  const PRECISAM = {
    "#pe-ras-terreno": IDIOMA.t("Precisa de um terreno: crie uma superfície ou marque uma como terreno (separador Superfícies)."),
    "#ro-ajustar": IDIOMA.t("Precisa de um terreno: crie uma superfície ou marque uma como terreno (separador Superfícies)."),
  };
  const MARCA = "semTerreno";   // data-sem-terreno: fomos nós que desligámos (para voltar a ligar só esses)

  function temTerrenoObra() {
    const t = window.SUPS?.estadoTerreno?.();
    if (!t) return S.tri.length > 0;                       // nuvem avulsa: a superfície é a que está aberta
    if (t.emEdicao) return S.tri.length > 0;
    return !!t.triangulos;
  }

  function aplicar() {
    const painel = document.querySelector('#lateral [role=tabpanel][data-aba="obra"]');
    if (!painel) return;
    const sem = !temTerrenoObra();
    let faixa = painel.querySelector("#obra-sem-terreno");
    if (sem && !faixa) {
      faixa = document.createElement("p");
      faixa.id = "obra-sem-terreno"; faixa.className = "nota";
      faixa.style.cssText = "margin:0 0 8px;padding:6px 8px;border-left:3px solid var(--destaque);background:var(--fundo-2)";
      faixa.textContent = IDIOMA.t("Sem terreno: taludes, transversais com o terreno, volumes da estrada e cotas da drenagem pelo terreno ficam de fora. Crie uma superfície ou marque uma como terreno (separador Superfícies).");
      const titulo = painel.querySelector(".titulo-painel");
      titulo ? titulo.after(faixa) : painel.prepend(faixa);
    } else if (!sem && faixa) faixa.remove();
    for (const [sel, dica] of Object.entries(PRECISAM)) {
      const b = document.querySelector(sel); if (!b) continue;
      if (sem && !b.disabled) { b.dataset[MARCA] = b.title || " "; b.disabled = true; b.title = dica; }
      else if (!sem && b.dataset[MARCA] !== undefined) { b.disabled = false; b.title = b.dataset[MARCA].trim(); delete b.dataset[MARCA]; }
    }
  }

  let pendente = false;
  const agendar = () => { if (pendente) return; pendente = true; setTimeout(() => { pendente = false; aplicar(); }, 50); };

  function iniciar() {
    const lateral = document.querySelector("#lateral") || document.body;
    // os painéis das obras redesenham-se muitas vezes: volta a ver depois de cada mudança
    new MutationObserver(agendar).observe(lateral, { childList: true, subtree: true });
    setInterval(agendar, 2000);   // o terreno pode chegar depois (outra superfície a carregar)
    agendar();
  }

  window.temTerrenoObra = temTerrenoObra;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar); else iniciar();
})();
