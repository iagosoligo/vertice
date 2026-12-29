// topo_orto_cad.js — Gabinete: a ortofoto preparada para o Civil 3D e o ZWCAD (Referências → a ortofoto do projeto → Para o CAD…).
// Só a interface: quem lê e grava é o orto_cad.py (/api/ortocad/*). O original nunca é alterado.
(function () {
  "use strict";
  if (typeof CTX === "undefined" || typeof mostrarOrtoInfo !== "function") return;
  const t = IDIOMA.t, el = (id) => document.getElementById(id);
  let info = null, aCorrer = false, feito = null, comResumo = false;   // comResumo: a nota mostra o resumo, não um resultado

  const botao = document.createElement("button");
  botao.id = "btn-orto-cad"; botao.hidden = true; botao.textContent = t("Para o CAD…");
  botao.title = t("Preparar a ortofoto para o Civil 3D e o ZWCAD, que não abrem ficheiros BigTIFF");
  el("btn-orto-tirar").after(botao);
  const painel = document.createElement("div");
  painel.id = "orto-cad"; painel.hidden = true; painel.style.marginTop = "10px";
  painel.innerHTML = `
    <label for="oc-modo">${t("Formato")}</label>
    <select id="oc-modo" style="width:100%">
      <option value="blocos">${t("Blocos JPEG com um DXF que os monta")}</option>
      <option value="ficheiro">${t("Um só GeoTIFF comprimido (.tfw)")}</option>
    </select>
    <label for="oc-res">${t("Resolução")}</label>
    <select id="oc-res" style="width:100%"></select>
    <label for="oc-zona">${t("Zona")}</label>
    <select id="oc-zona" style="width:100%">
      <option value="tudo">${t("A ortofoto toda")}</option>
      <option value="vista">${t("Só o que está à vista")}</option>
    </select>
    <p class="nota" id="oc-nota"></p>
    <div class="grupo-botoes"><button id="oc-gerar" class="primario">${t("Gerar")}</button><button id="oc-cancelar" hidden>${t("Cancelar")}</button><button id="oc-pasta" hidden>${t("Abrir a pasta")}</button></div>`;
  el("orto-cartao").append(painel);

  const vista = () => {
    const c = [[0, 0], [W(), 0], [0, H()], [W(), H()]].map(([x, y]) => paraMundo(x, y));
    const xs = c.map((q) => q[0] + S.ox), ys = c.map((q) => q[1] + S.oy);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  function nota(texto, r = false) { el("oc-nota").textContent = texto; comResumo = r; }
  function resumo() {
    if (!info || aCorrer) return;
    const px = parseFloat(el("oc-res").value) || info.pixel, f = px / info.pixel;
    let w = info.largura, h = info.altura;
    if (el("oc-zona").value === "vista") {
      const v = vista(), e = ORTO.info.extensao;
      w = Math.max(0, Math.min(v[2], e[2]) - Math.max(v[0], e[0])) / info.pixel; h = Math.max(0, Math.min(v[3], e[3]) - Math.max(v[1], e[1])) / info.pixel;
      if (!w || !h) return nota(t("A ortofoto não aparece na zona à vista."), true);
    }
    w = Math.max(1, Math.round(w / f)); h = Math.max(1, Math.round(h / f));
    const n = Math.ceil(w / info.bloco) * Math.ceil(h / info.bloco), d = { w: IDIOMA.num(w, 0), h: IDIOMA.num(h, 0), n };
    const partes = [el("oc-modo").value === "ficheiro" ? t("Fica com {w} × {h} píxeis, num ficheiro sempre abaixo dos 4 GB.", d)
      : n === 1 ? t("Fica com {w} × {h} píxeis, numa só imagem.", d) : t("Fica com {w} × {h} píxeis, em {n} blocos no máximo.", d)];
    if (info.so_na_nuvem) partes.push(t("Atenção: a ortofoto está só na nuvem; ao gerar, são descarregados {gb} GB para este computador.", { gb: IDIOMA.num(info.gb, 1) }));
    nota(partes.join(" "), true);
  }
  function botoes() {
    el("oc-gerar").disabled = aCorrer; el("oc-cancelar").hidden = !aCorrer; el("oc-pasta").hidden = aCorrer || !feito;
    ["oc-modo", "oc-res", "oc-zona"].forEach((i) => { el(i).disabled = aCorrer; });
  }
  async function abrir() {
    if (!painel.hidden) { painel.hidden = true; return; }
    try { info = await pedir("/api/ortocad/info", { ...CTX }); } catch (e) { mensagem(e.message, "erro"); return; }
    const cm = (m) => IDIOMA.num(m * 100, 1);
    el("oc-res").innerHTML = `<option value="0">${t("A original ({d} cm)", { d: cm(info.pixel) })}</option>`
      + [0.03, 0.05, 0.10, 0.20, 0.50].filter((v) => v > info.pixel * 1.05).map((v) => `<option value="${v}">${t("Mais leve: {d} cm", { d: cm(v) })}</option>`).join("");
    painel.hidden = false; botoes();
    if (!aCorrer) resumo();
    painel.scrollIntoView({ block: "nearest" });
  }
  async function gerar() {
    if (aCorrer) return;
    const p = { ...CTX, modo: el("oc-modo").value, pixel: parseFloat(el("oc-res").value) || 0 };
    if (el("oc-zona").value === "vista") p.caixa = vista();
    try {
      info = await pedir("/api/ortocad/info", { ...CTX });
      if (info.so_na_nuvem) {
        if (!confirm(t("A ortofoto está só na nuvem. Para a preparar, é preciso descarregar {gb} GB para este computador. Continuar?", { gb: IDIOMA.num(info.gb, 1) }))) return;
        p.descarregar = true;
      }
      await pedir("/api/ortocad/gerar", p);
    } catch (e) { nota(e.message); return; }
    feito = null;
    acompanhar();
  }
  async function acompanhar() {
    aCorrer = true; botoes();
    let r = {}, falhas = 0;
    for (;;) {
      try { r = await pedir("/api/ortocad/estado", { ...CTX }); falhas = 0; } catch (e) { if (++falhas > 5) { r = { estado: "erro", erro: e.message }; break; } }
      if (r.estado !== "a_gerar") break;
      nota(t("A preparar a ortofoto… {n}%", { n: r.progresso || 0 }));
      await new Promise((ok) => setTimeout(ok, 500));
    }
    aCorrer = false;
    if (r.estado === "feito") {
      feito = r;
      const d = { abrir: r.abrir, n: r.imagens, mb: IDIOMA.num(r.mb, 0) };
      nota(r.modo === "ficheiro" ? t("Pronto: {abrir}, com {mb} MB. No CAD, insira-o com as coordenadas do .tfw.", d)
        : r.imagens === 1 ? t("Pronto: 1 imagem, {mb} MB. No CAD, abra {abrir}.", d) : t("Pronto: {n} imagens, {mb} MB. No CAD, abra {abrir}.", d));
    } else nota(r.estado === "cancelado" ? t("Cancelado. Não ficou nada guardado.") : r.erro || t("Não foi possível preparar a ortofoto."));
    botoes();
  }

  botao.onclick = abrir;
  el("oc-gerar").onclick = gerar;
  el("oc-cancelar").onclick = () => pedir("/api/ortocad/cancelar", { ...CTX }).catch(() => {});
  el("oc-pasta").onclick = () => feito && pedir("/api/ortocad/pasta", { ...CTX, nome: feito.nome }).catch((e) => nota(e.message));
  ["oc-modo", "oc-res", "oc-zona"].forEach((i) => { el(i).onchange = resumo; });
  // a vista pode ter mudado desde que se escolheu a zona
  painel.addEventListener("pointerenter", () => { if (comResumo) resumo(); });

  // o botão acompanha a ortofoto: só aparece quando há uma
  let atual = ORTO.info?.caminho || null;
  const antes = window.mostrarOrtoInfo;
  window.mostrarOrtoInfo = function (i) {
    const r = antes.apply(this, arguments), novo = ORTO.info?.caminho || null;
    botao.hidden = !novo;
    if (novo !== atual) { atual = novo; if (!aCorrer) { painel.hidden = true; feito = null; } }
    return r;
  };
  botao.hidden = !ORTO.info;
  window.ORTO_CAD = { abrir, gerar, estado: () => ({ aCorrer, feito, info }) };
})();
