// manual.js — página do manual do utilizador (manual.html?cap=<id>&volta=<url>).
// Capítulos em manual/capitulos.json; texto em manual/<idioma>/<id>.md (sem tradução: o de pt-PT, com uma nota);
// imagens em manual/imagens/<idioma>/x, com recurso a manual/imagens/x.
(function () {
  "use strict";
  const t = window.IDIOMA ? IDIOMA.t : (f) => f.replace(/\|[^|]*$/, "");
  const idioma = (window.IDIOMA && IDIOMA.atual) || "pt-PT";
  const P = new URLSearchParams(location.search);
  const lista = document.getElementById("manual-capitulos");
  const texto = document.getElementById("manual-texto");
  // só se volta a páginas do próprio programa
  const volta = (() => { try { const u = new URL(P.get("volta") || "/app/inicio.html", location.href);
    return u.origin === location.origin ? u.pathname + u.search + u.hash : "/app/inicio.html"; } catch (e) { return "/app/inicio.html"; } })();
  document.getElementById("manual-voltar").addEventListener("click", () => { location.href = volta; });

  const ler = (url) => fetch(url, { cache: "no-cache" }).then((r) => (r.ok ? r.text() : null)).catch(() => null);

  async function mostrar(caps, id) {
    const cap = caps.find((c) => c.id === id) || caps[0];
    if (!cap) { texto.textContent = t("Ainda não há capítulos no manual."); return; }
    for (const a of lista.querySelectorAll("a")) {
      if (a.dataset.cap === cap.id) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    }
    document.title = "Vértice — " + t(cap.titulo);
    let md = idioma !== "pt-PT" ? await ler(`/app/manual/${idioma}/${cap.id}.md`) : null;
    const traduzido = idioma === "pt-PT" || md !== null;
    if (md === null) md = await ler(`/app/manual/pt-PT/${cap.id}.md`);
    if (md === null) { texto.textContent = t("Não foi possível abrir este capítulo."); return; }
    texto.innerHTML = (traduzido ? "" : `<p id="manual-nota-traducao">${t("Este capítulo ainda não está traduzido.")}</p>`)
      + MANUAL_MD.html(md);
    for (const img of texto.querySelectorAll("img")) {         // a imagem do idioma, senão a comum
      const nome = img.getAttribute("src");
      if (/^[\w.-]+$/.test(nome)) {
        img.src = `/app/manual/imagens/${idioma}/${nome}`;
        img.onerror = () => { img.onerror = null; img.src = `/app/manual/imagens/${nome}`; };
      }
    }
    if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  }

  fetch("/app/manual/capitulos.json", { cache: "no-cache" }).then((r) => r.json()).then((caps) => {
    for (const c of caps) {
      const li = document.createElement("li"), a = document.createElement("a");
      a.dataset.cap = c.id; a.textContent = t(c.titulo);
      const q = new URLSearchParams({ cap: c.id, volta }); a.href = "?" + q.toString();
      a.addEventListener("click", (e) => { e.preventDefault(); history.replaceState(null, "", a.href); mostrar(caps, c.id); });
      li.appendChild(a); lista.appendChild(li);
    }
    return mostrar(caps, P.get("cap"));
  }).catch(() => { texto.textContent = t("Não foi possível abrir o manual."); });
})();
