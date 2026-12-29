// topo_propriedades.js — Gabinete: coluna da direita com "Propriedades" em cima e "Camadas" em baixo (como no CAD);
// passo 3 da disposição tipo CAD. O painel de cada separador (pontos, opções das ferramentas, editores da obra) fica
// no meio, entre as duas, até ao passo 4.
//   Propriedades do que está escolhido: linha/polilinha (camada, comprimento, área e perímetro se fechada, cotas),
//   texto (texto, camada, altura, rotação), bloco (camada, posição, rotação, escala), vários objetos (camada de todos,
//   totais), parcela (nome, área, perímetro, anotação, cor); sem nada escolhido, a camada atual e o que há no desenho.
//   Camadas: atual, mostrar, cor, nome e quantos objetos; "+ Camada" e o resto (nome, tipo, quebra) no painel do CAD.
// Muda o desenho por window.CAD.mudarPropriedades (grava e entra no desfazer); as parcelas por window.PARCELAS.
(function () {
  "use strict";
  const lateral = document.getElementById("lateral"), pl = lateral?.querySelector(".painel-lateral");
  if (!lateral || !pl || !window.CAD || document.getElementById("coluna-direita")) return;
  const CHAVE = "vertice:direita-fechados";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v, c = 2) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: c, maximumFractionDigits: c });
  const lerNum = (t) => { const s = String(t ?? "").trim(); return s ? parseFloat(s.includes(",") ? s.replace(/\s|\./g, "").replace(",", ".") : s) : NaN; };
  let fechados = new Set();
  try { fechados = new Set(JSON.parse(localStorage.getItem(CHAVE) || "[]")); } catch (e) { /* nada */ }

  /* ---------------------------------------------------------------- a coluna: Propriedades · painel · Camadas */
  const col = document.createElement("div");
  col.id = "coluna-direita";
  lateral.insertBefore(col, pl);
  // as Camadas só abrem sozinhas no Desenho; nos outros separadores ficam só com o título, até se abrirem (fica lembrado)
  const chaveDe = (id) => (id === "cd-cam" && window.NAVEGACAO && window.NAVEGACAO.atual().g !== "desenho" ? "cd-cam:aberta-fora" : id);
  const aberta = (id) => { const k = chaveDe(id); return k === id ? !fechados.has(k) : fechados.has(k); };
  function porAberta(s, ab) {
    const c = s.querySelector(".cd-corpo"); if (c.hidden === !ab) return false;
    c.hidden = !ab; s.querySelector(".cd-seta").textContent = ab ? "▾" : "▸"; s.querySelector(".cd-cab").setAttribute("aria-expanded", String(ab)); return true;
  }
  const secao = (id, nome) => {
    const s = document.createElement("section"); s.className = "cd-sec"; s.id = id;
    s.innerHTML = `<button type="button" class="cd-cab" aria-expanded="${!fechados.has(id)}"><span class="cd-seta">${fechados.has(id) ? "▸" : "▾"}</span>${nome}<span class="cd-info"></span></button><div class="cd-corpo"${fechados.has(id) ? " hidden" : ""}></div>`;
    s.querySelector(".cd-cab").onclick = () => {
      const k = chaveDe(id); fechados.has(k) ? fechados.delete(k) : fechados.add(k);
      try { localStorage.setItem(CHAVE, JSON.stringify([...fechados])); } catch (e) { /* nada */ }
      porAberta(s, aberta(id)); atualizar(true);
    };
    return s;
  };
  const sProp = secao("cd-prop", IDIOMA.t("Propriedades")), sCam = secao("cd-cam", IDIOMA.t("Camadas"));
  col.append(sProp, pl, sCam);
  const corpoP = sProp.querySelector(".cd-corpo"), corpoC = sCam.querySelector(".cd-corpo");

  /* ---------------------------------------------------------------- medidas */
  const d2 = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const comp = (l) => { let s = 0; for (let i = 1; i < l.pts.length; i++) s += d2(l.pts[i - 1], l.pts[i]); return s + (l.fechada && l.pts.length > 2 ? d2(l.pts.at(-1), l.pts[0]) : 0); };
  const area = (pts) => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
  const m = (v) => `${num(v)} m`, m2 = (v) => `${num(v)} m²`;
  const E = (x) => (x + S.ox).toFixed(3), Nn = (y) => (y + S.oy).toFixed(3);

  let vtsAbertos = false; // a tabela dos vértices fica aberta ou fechada entre escolhas
  /* ---------------------------------------------------------------- o que está escolhido */
  function escolhido() {
    const e = window.CAD.estado(), ids = window.CAD.selecionados();
    const objs = ids.map((id) => {
      const l = e.linhas.find((x) => x.id === id); if (l) return { tipo: "linha", o: l };
      const t = (e.textos || []).find((x) => x.id === id); if (t) return { tipo: "texto", o: t };
      const i = (e.insercoes || []).find((x) => x.id === id); if (i) return { tipo: "bloco", o: i };
      return null;
    }).filter(Boolean);
    const cts = window.COTAS?.selecionadas?.() || [];
    const mt = window.SETA?.conta?.();   // escolhidas coisas de mais de um tipo
    if (mt && [mt.desenho, mt.cotas, mt.pontos].filter(Boolean).length > 1) return { misto: mt, e };
    if (cts.length && !objs.length) return { cotas: cts, e };
    const np = window.SELPONTOS?.n?.() || 0;   // vários pontos selecionados (topo_pontos_selecao.js)
    if (np > 1 && !objs.length) return { pontos: np, e };
    if (objs.length) return { cad: objs, e };
    const p = window.PARCELAS?.selecionada?.();
    if (p) return { parcela: p, e };
    const pt = window.PONTOS?.escolhido?.();
    if (pt) return { ponto: pt, e };
    const ob = obraAberta();
    if (ob) return { obra: ob, e };
    return { e };
  }
  // o objeto da obra aberto no editor do separador atual (estrada, rotunda ou ligação)
  const OBRA_MOD = { estradas: ["ESTRADAS", IDIOMA.t("Estrada")], rotundas: ["ROTUNDAS", IDIOMA.t("Rotunda")], ligacoes: ["LIGACOES", IDIOMA.t("Ligação")] };
  function obraAberta() {
    const nav = window.NAVEGACAO?.atual?.(); if (nav?.g !== "obra") return null;
    if (nav.s === "drenagem") { const d = window.DRENAGEM?.aberto?.(); return d ? { mod: "DRENAGEM", nome: d.tipo === "valeta" ? IDIOMA.t("Valeta") : IDIOMA.t("Coletor"), o: d, a: d } : null; }
    if (nav.s === "ajustes") { const j = window.AJUSTES?.aberto?.(); return j ? { mod: "AJUSTES", nome: j.tipo === "ponto" ? IDIOMA.t("Ajuste de ponto") : IDIOMA.t("Ajuste de perfil"), o: j, a: j } : null; }
    if (!OBRA_MOD[nav.s]) return null;
    const [mod, nome] = OBRA_MOD[nav.s], M = window[mod], a = M?.atual?.(); if (!a) return null;
    const o = (M.lista?.() || []).find((x) => x.id === a.id) || a;
    return { M, mod, nome, o, a };
  }
  // aproximar a vista a um conjunto de pontos locais [[x, y], ...]
  function aproximarPts(P) {
    if (!P?.length) return;
    const xs = P.map((q) => q[0]), ys = P.map((q) => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    S.cam.cx = (x0 + x1) / 2; S.cam.cy = (y0 + y1) / 2;
    S.cam.esc = Math.min(0.6 * Math.min(W() / Math.max(x1 - x0, 1), H() / Math.max(y1 - y0, 1)), 8);
    desenhar();
  }
  const NOME_COTA = { distancia: IDIOMA.t("distância"), area: IDIOMA.t("área"), angulo: IDIOMA.t("ângulo"), rumo: "rumo", coord: "coordenadas", inclinacao: IDIOMA.t("inclinação") };
  const selCamada = (e, atual, attrs) => `<select ${attrs}>${atual === null ? `<option value="" selected>${IDIOMA.t("(várias)")}</option>` : ""}${e.camadas.map((c) => `<option ${c.nome === atual ? "selected" : ""}>${esc(c.nome)}</option>`).join("")}</select>`;
  const lin = (rot, val) => `<span class="cd-r">${rot}</span><span class="cd-v">${val}</span>`;

  function htmlProp(s) {
    const e = s.e;
    if (s.cad?.length === 1) {
      const { tipo, o } = s.cad[0];
      if (tipo === "linha") {
        const zs = o.pts.map((q) => q[2] ?? 0), fech = o.fechada && o.pts.length > 2;
        return `<div class="cd-tit">${fech ? IDIOMA.t("Polilinha fechada") : o.pts.length === 2 ? IDIOMA.t("Linha") : IDIOMA.t("Polilinha")}${o.hatch ? IDIOMA.t(" · com hatch") : ""}</div><div class="cd-g">
          ${lin(IDIOMA.t("Camada"), selCamada(e, o.camada, 'data-p="camada"'))}
          ${lin(IDIOMA.t("Vértices"), o.pts.length)}${lin(fech ? IDIOMA.t("Perímetro") : IDIOMA.t("Comprimento"), m(comp(o)))}
          ${fech ? lin(IDIOMA.t("Área"), m2(area(o.pts))) : ""}
          ${lin(IDIOMA.t("Cotas"), `${num(Math.min(...zs), 3)} a ${num(Math.max(...zs), 3)}`)}
          ${fech ? lin(IDIOMA.t("Limite"), `<label class="cd-chk"><input type="checkbox" data-limite ${o.limite ? "checked" : ""}> ${IDIOMA.t("da superfície")}</label>`) : ""}</div>
          <div class="cd-acoes"><button type="button" data-ac="fechar">${o.fechada ? IDIOMA.t("Abrir") : IDIOMA.t("Fechar")}</button><button type="button" data-ac="inverter" title="${IDIOMA.t("Inverter o sentido")}">${IDIOMA.t("Inverter")}</button>
            <button type="button" data-ac="explodir" title="${IDIOMA.t("Cada troço passa a ser uma linha")}">${IDIOMA.t("Explodir")}</button><button type="button" data-ac="bloco" title="${IDIOMA.t("Fazer um bloco com esta linha")}">${IDIOMA.t("Bloco")}</button>
            ${fech && window.SELPONTOS && window.PONTOS?.lista?.().length ? `<button type="button" data-ptsd title="${IDIOMA.t("Selecionar os pontos do projeto dentro desta área (depois: Inverter e Apagar para ficar só com eles)")}">${IDIOMA.t("Pontos dentro")}</button>` : ""}<button type="button" class="perigo" data-ac="apagar">${IDIOMA.t("Apagar")}</button></div>
          <details class="cd-vts" ${vtsAbertos ? "open" : ""}><summary>${IDIOMA.t("Vértices (E, N, Z)")}</summary><table><thead><tr><th>#</th><th>E</th><th>N</th><th>Z</th><th></th></tr></thead><tbody>
            ${o.pts.slice(0, 400).map((q, i) => `<tr><td>${i + 1}</td>${[0, 1, 2].map((k) => `<td><input data-vx="${i}:${k}" value="${k === 0 ? E(q[0]) : k === 1 ? Nn(q[1]) : (+(q[2] ?? 0)).toFixed(3)}"></td>`).join("")}<td><button type="button" class="x" data-vdel="${i}" title="${IDIOMA.t("Apagar o vértice")}">✕</button></td></tr>`).join("")}
            </tbody></table>${o.pts.length > 400 ? `<p class="cd-nota">${IDIOMA.t("Só os primeiros 400 vértices.")}</p>` : ""}</details>`;
      }
      if (tipo === "texto") return `<div class="cd-tit">${IDIOMA.t("Texto")}</div><div class="cd-g">
          ${lin(IDIOMA.t("Texto"), `<textarea data-p="texto" rows="2">${esc(o.texto)}</textarea>`)}
          ${lin(IDIOMA.t("Camada"), selCamada(e, o.camada, 'data-p="camada"'))}
          ${lin(IDIOMA.t("Altura (mm)"), `<input data-p="altura_mm" value="${esc(o.altura_mm ?? "")}" placeholder="${IDIOMA.t("da configuração")}">`)}
          ${lin(IDIOMA.t("Rotação (°)"), `<input data-p="rot" value="${+o.rot || 0}">`)}
          ${lin(IDIOMA.t("Alinhar"), `<select data-p="alinhar"><option value="esquerda" ${o.alinhar !== "centro" ? "selected" : ""}>${IDIOMA.t("à esquerda")}</option><option value="centro" ${o.alinhar === "centro" ? "selected" : ""}>${IDIOMA.t("ao centro")}</option></select>`)}
          ${lin(IDIOMA.t("Posição"), `${E(o.pos[0])}<br>${Nn(o.pos[1])}`)}</div>
          <div class="cd-acoes"><button type="button" class="perigo" data-ac="apagar">${IDIOMA.t("Apagar")}</button></div>`;
      return `<div class="cd-tit">${IDIOMA.t("Bloco {bloco}", { bloco: esc(o.bloco) })}</div><div class="cd-g">
          ${lin(IDIOMA.t("Camada"), selCamada(e, o.camada || e.atual, 'data-p="camada"'))}
          ${lin("E", `<input data-p="pos0" value="${E(o.pos[0])}">`)}${lin("N", `<input data-p="pos1" value="${Nn(o.pos[1])}">`)}
          ${lin("Z", `<input data-p="pos2" value="${(+(o.pos[2] ?? 0)).toFixed(3)}">`)}
          ${lin(IDIOMA.t("Rotação (°)"), `<input data-p="rot" value="${+o.rot || 0}">`)}${lin(IDIOMA.t("Escala"), `<input data-p="escala" value="${+o.escala || 1}">`)}</div>
          <div class="cd-acoes"><button type="button" data-ac="explodir" title="${IDIOMA.t("As linhas do bloco ficam soltas")}">${IDIOMA.t("Explodir")}</button><button type="button" class="perigo" data-ac="apagar">${IDIOMA.t("Apagar")}</button></div>`;
    }
    if (s.cad?.length > 1) {
      const n = (t) => s.cad.filter((x) => x.tipo === t).length, cams = new Set(s.cad.map((x) => x.o.camada || e.atual));
      const linhas = s.cad.filter((x) => x.tipo === "linha").map((x) => x.o), fech = linhas.filter((l) => l.fechada && l.pts.length > 2);
      const partes = [[n("linha"), "linha", "linhas"], [n("texto"), "texto", "textos"], [n("bloco"), "bloco", "blocos"]].filter((x) => x[0]).map(([k, a, b]) => `${k} ${k === 1 ? a : b}`);
      return `<div class="cd-tit">${IDIOMA.t("{cad} objetos", { cad: s.cad.length })}</div><div class="cd-g">
          ${lin(IDIOMA.t("Tipos"), partes.join(", "))}
          ${lin(IDIOMA.t("Camada"), selCamada(e, cams.size === 1 ? [...cams][0] : null, 'data-p="camada"'))}
          ${linhas.length ? lin(IDIOMA.t("Comprimento"), m(linhas.reduce((t, l) => t + comp(l), 0))) : ""}
          ${fech.length ? lin(IDIOMA.t("Área (fechadas)"), m2(fech.reduce((t, l) => t + area(l.pts), 0))) : ""}</div>
          <div class="cd-acoes">${linhas.length ? `<button type="button" data-ac="bloco">${IDIOMA.t("Criar bloco")}</button>` : ""}<button type="button" data-ac="explodir">${IDIOMA.t("Explodir")}</button>${fech.length && window.SELPONTOS && window.PONTOS?.lista?.().length ? `<button type="button" data-ptsd title="${IDIOMA.t("Selecionar os pontos do projeto dentro destas áreas (depois: Inverter e Apagar para ficar só com eles)")}">${IDIOMA.t("Pontos dentro")}</button>` : ""}<button type="button" class="perigo" data-ac="apagar">${IDIOMA.t("Apagar")}</button></div>
          <p class="cd-nota">${IDIOMA.t("Shift + clique junta ou tira; Esc limpa.")}</p>`;
    }
    if (s.parcela) {
      const p = s.parcela, P = window.PARCELAS;
      return `<div class="cd-tit">${IDIOMA.t("Parcela")}</div><div class="cd-g">
          ${lin(IDIOMA.t("Nome"), `<input data-pc="nome" value="${esc(p.nome)}">`)}
          ${lin(IDIOMA.t("Área"), esc(P.txtArea(P.area(p))))}${lin(IDIOMA.t("Perímetro"), p.pts?.length > 2 ? m(comp({ pts: p.pts, fechada: true })) : "—")}
          ${lin(IDIOMA.t("Tipo"), p.linha ? IDIOMA.t("ligada a uma polilinha") : IDIOMA.t("viva (segue as linhas)"))}
          ${lin(IDIOMA.t("Anotação"), `<textarea data-pc="anotacao" rows="2">${esc(p.anotacao || "")}</textarea>`)}
          ${lin(IDIOMA.t("Cor"), `<input type="color" data-pc="cor" value="${esc(p.cor)}">`)}</div>`;
    }
    if (s.cotas) {
      const C = window.COTAS, um = s.cotas.length === 1 ? s.cotas[0] : null, cor = (c) => c.cor || C.opcoes().cor || "#e6e8ea";
      const vis = s.cotas.every((c) => c.visivel !== false);
      return `<div class="cd-tit">${um ? IDIOMA.t("Cota de {tipo}", { tipo: NOME_COTA[um.tipo] || um.tipo }) : IDIOMA.t("{n} cotas", { n: s.cotas.length })}</div><div class="cd-g">
          ${um ? lin(IDIOMA.t("Valor"), esc(C.texto({ ...um, texto: undefined })).replace(/\n/g, "<br>")) : ""}
          ${um ? lin(IDIOMA.t("Texto próprio"), `<textarea data-ct="texto" rows="2" placeholder="${IDIOMA.t("(o valor medido)")}">${esc(um.texto || "")}</textarea>`) : ""}
          ${lin(IDIOMA.t("Cor"), `<input type="color" data-ct="cor" value="${esc(cor(s.cotas[0]))}">`)}
          ${lin(IDIOMA.t("Mostrar"), `<label class="cd-chk"><input type="checkbox" data-ct="visivel" ${vis ? "checked" : ""}> ${IDIOMA.t("visível")}</label>`)}
          ${um?.tipo === "area" && um.seed ? lin(IDIOMA.t("Tipo"), IDIOMA.t("viva (segue as linhas do CAD)")) : ""}</div>
          <div class="cd-acoes"><button type="button" data-cta="ir">${IDIOMA.t("Aproximar")}</button><button type="button" class="perigo" data-cta="apagar">${IDIOMA.t("Apagar")}</button></div>`;
    }
    if (s.misto) {
      return `<div class="cd-tit">${IDIOMA.t("Escolhidas coisas diferentes")}</div><p class="cd-nota">${esc(window.SETA.descrever(s.misto))}</p>
          <div class="cd-acoes">${s.misto.desenho ? `<button type="button" data-mis="desenho">${IDIOMA.t("Só o desenho")}</button>` : ""}${s.misto.cotas ? `<button type="button" data-mis="cotas">${IDIOMA.t("Só as cotas")}</button>` : ""}
          ${s.misto.pontos ? `<button type="button" data-mis="pontos">${IDIOMA.t("Só os pontos")}</button>` : ""}<button type="button" data-mis="limpar">${IDIOMA.t("Limpar")}</button>
          <button type="button" class="perigo" data-mis="apagar">${IDIOMA.t("Apagar tudo isto")}</button></div>`;
    }
    if (s.pontos) {
      const L = window.SELPONTOS.selecionados(), zs = L.map((p) => +p.z).filter(Number.isFinite);
      const xs = L.map((p) => +p.e), ys = L.map((p) => +p.n);
      return `<div class="cd-tit">${IDIOMA.t("{locale} pontos selecionados", { locale: s.pontos.toLocaleString(IDIOMA.locale) })}</div><div class="cd-g">
          ${zs.length ? lin(IDIOMA.t("Cotas"), `${num(Math.min(...zs), 3)} a ${num(Math.max(...zs), 3)}`) : ""}
          ${xs.length ? lin(IDIOMA.t("Extensão"), `${num(Math.max(...xs) - Math.min(...xs), 1)} × ${num(Math.max(...ys) - Math.min(...ys), 1)} m`) : ""}</div>
          <div class="cd-acoes"><button type="button" data-psa="ir">${IDIOMA.t("Aproximar")}</button><button type="button" data-psa="inverter" title="${IDIOMA.t("Ficam selecionados os outros pontos à vista")}">${IDIOMA.t("Inverter")}</button>
          <button type="button" data-psa="limpar" title="${IDIOMA.t("Tirar a seleção (Esc)")}">${IDIOMA.t("Limpar")}</button><button type="button" class="perigo" data-psa="apagar" title="${IDIOMA.t("Apagar do projeto (pede confirmação; Repor volta a pô-los)")}">${IDIOMA.t("Apagar")}</button></div>
          <p class="cd-nota">${IDIOMA.t("Para ficar só com o que está dentro de uma área: selecione-a, Inverter e Apagar.")}</p>`;
    }
    if (s.ponto) {
      const p = s.ponto;
      return `<div class="cd-tit">${IDIOMA.t("Ponto {num}", { num: esc(p.num) })}</div><div class="cd-g">
          ${lin("E", (+p.e).toFixed(3))}${lin("N", (+p.n).toFixed(3))}${lin("Z", Number.isFinite(+p.z) ? (+p.z).toFixed(3) : "—")}
          ${lin(IDIOMA.t("Descrição"), `<input data-pt="desc" value="${esc(p.desc || "")}">`)}
          ${lin(IDIOMA.t("Origem"), `<input data-pt="origem" value="${esc(p.origem || "")}">`)}</div>
          <div class="cd-acoes"><button type="button" data-pta="ir">${IDIOMA.t("Aproximar")}</button><button type="button" data-pta="lista">${IDIOMA.t("Lista dos pontos")}</button><button type="button" data-pta="largar" title="${IDIOMA.t("Deixar de escolher o ponto (Esc)")}">${IDIOMA.t("Largar")}</button></div>`;
    }
    if (s.obra?.mod === "DRENAGEM") {
      const d = s.obra.o, r = window.DRENAGEM.calcular(d.id) || {}, T = r.trocos || [], C = r.caixas || [], is = T.map((t) => t.i).filter(Number.isFinite);
      const erros = (r.verif || []).filter((v) => v.nivel === "erro").length, avisos = (r.verif || []).length - erros;
      const fz = (v) => (Number.isFinite(v) ? num(v, 2) : "—");
      return `<div class="cd-tit">${s.obra.nome}</div><div class="cd-g">
          ${lin(IDIOMA.t("Nome"), `<input data-dr="nome" value="${esc(d.nome || "")}">`)}
          ${lin(IDIOMA.t("Mostrar"), `<label class="cd-chk"><input type="checkbox" data-dr="visivel" ${d.visivel !== false ? "checked" : ""}> ${IDIOMA.t("visível")}</label>`)}
          ${lin(IDIOMA.t("Cor"), `<input type="color" data-dr="cor" value="${esc(d.cor || (d.tipo === "valeta" ? "#ffb74d" : "#4fc3f7"))}">`)}
          ${lin(d.tipo === "valeta" ? IDIOMA.t("Pontos") : IDIOMA.t("Caixas"), (d.caixas || []).length)}
          ${lin(IDIOMA.t("Comprimento"), m(r.comprimento || T.reduce((t, q) => t + (q.L || 0), 0)))}
          ${is.length ? lin(IDIOMA.t("Inclinação"), `${num(Math.min(...is), 2)} a ${num(Math.max(...is), 2)} %`) : ""}
          ${C.length ? lin(IDIOMA.t("Soleira"), `${fz(C[0].soleira)} → ${fz(C.at(-1).soleira)}`) : ""}
          ${lin(IDIOMA.t("Entrega"), d.entrega ? (d.entrega.ponto !== undefined ? IDIOMA.t("caixa {ponto} do levantamento", { ponto: esc(d.entrega.ponto) }) : IDIOMA.t("noutra caixa")) : IDIOMA.t("ponta livre"))}
          ${(r.verif || []).length ? lin(IDIOMA.t("Verificação"), `${erros ? `<b style="color:#ff8a8a">${erros} ${erros === 1 ? "erro" : "erros"}</b> ` : ""}${avisos ? `${avisos} ${avisos === 1 ? "aviso" : "avisos"}` : ""}`) : ""}</div>
          <div class="cd-acoes"><button type="button" data-dra="ir">${IDIOMA.t("Aproximar")}</button><button type="button" class="perigo" data-dra="apagar">${IDIOMA.t("Apagar")}</button></div>
          <p class="cd-nota">${IDIOMA.t("Caixas, troços, entrega e perfil: no painel do separador, por baixo.")}</p>`;
    }
    if (s.obra?.mod === "AJUSTES") {
      const j = s.obra.o, A = window.AJUSTES, dzs = (j.pts || []).map((q) => q.dz);
      const pk0 = +((window.ESTRADAS?.lista?.() || []).find((e) => e.id === j.alvo?.estrada)?.pk0) || 0;
      const pkTxt = (d) => { const v = Math.max(0, d); return `${Math.floor(v / 1000)}+${(v % 1000).toFixed(2).padStart(6, "0")}`; };
      return `<div class="cd-tit">${s.obra.nome}</div><div class="cd-g">
          ${lin(IDIOMA.t("Onde"), esc(A.nome(j)))}
          ${lin(IDIOMA.t("Ativo"), `<label class="cd-chk"><input type="checkbox" data-aj="ativo" ${j.ativo !== false ? "checked" : ""}> ${IDIOMA.t("entra no cálculo")}</label>`)}
          ${j.tipo === "ponto" ? lin("Δz (m)", `<input data-aj="dz" value="${(+j.dz || 0).toFixed(3)}">`) + lin(IDIOMA.t("Raio (m)"), `<input data-aj="raio" value="${+j.raio || 10}">`)
            : lin(IDIOMA.t("Pontos"), dzs.length) + (dzs.length ? lin(IDIOMA.t("Troço"), IDIOMA.t("PK {n} a {n2}", { n: pkTxt(j.pts[0].d + pk0), n2: pkTxt(j.pts.at(-1).d + pk0) })) + lin("Δz", `${num(Math.min(...dzs), 3)} a ${num(Math.max(...dzs), 3)} m`) : "")}</div>
          <div class="cd-acoes"><button type="button" class="perigo" data-aja="apagar">${IDIOMA.t("Apagar")}</button></div>
          ${j.tipo === "ponto" ? "" : `<p class="cd-nota">${IDIOMA.t("Os pontos de controlo editam-se no gráfico e na tabela do painel, por baixo.")}</p>`}`;
    }
    if (s.obra) {
      const { nome, o, a, mod } = s.obra, geo = mod === "ESTRADAS" ? window.ESTRADAS.geo?.() : null;
      return `<div class="cd-tit">${nome}</div><div class="cd-g">
          ${lin(IDIOMA.t("Nome"), `<input data-ob="nome" value="${esc(o.nome || "")}">`)}
          ${lin(IDIOMA.t("Mostrar"), `<label class="cd-chk"><input type="checkbox" data-ob="visivel" ${o.visivel !== false ? "checked" : ""}> ${IDIOMA.t("visível")}</label>`)}
          ${geo && !geo.erro && Number.isFinite(geo.comprimento) ? lin(IDIOMA.t("Comprimento"), m(geo.comprimento)) : ""}
          ${mod === "ESTRADAS" ? lin(IDIOMA.t("PK inicial"), num(+a.pk0 || 0, 3)) + lin(IDIOMA.t("PI / PIV"), `${(a.pis || []).length} / ${(a.pivs || []).length}`) : ""}</div>
          <div class="cd-acoes"><button type="button" data-oba="duplicar">${IDIOMA.t("Duplicar")}</button><button type="button" class="perigo" data-oba="apagar">${IDIOMA.t("Apagar")}</button></div>
          <p class="cd-nota">${IDIOMA.t("O resto edita-se no painel do separador, por baixo.")}</p>`;
    }
    // nada escolhido: o mínimo, para o painel do separador ter lugar (no Desenho, a camada em que se desenha)
    return `<div class="cd-tit cd-nada" title="${IDIOMA.t("Escolha um objeto no desenho (CAD), uma cota, um ponto (com Selecionar ou ◎ na lista), uma parcela ou abra um objeto da obra para ver e mudar as propriedades.")}">${IDIOMA.t("Nada escolhido")}</div>
        ${window.NAVEGACAO?.atual?.().s === "cad" ? `<div class="cd-g">${lin(IDIOMA.t("Camada atual"), selCamada(e, e.atual, 'data-atual="1"'))}</div>` : ""}`;
  }

  function ligarProp(s) {
    const mudar = (fn) => window.CAD.mudarPropriedades(fn);
    corpoP.querySelectorAll("[data-p]").forEach((el) => el.addEventListener("change", () => {
      const k = el.dataset.p, v = el.value, ids = new Set(window.CAD.selecionados());
      mudar((cad) => {
        const todos = [...cad.linhas, ...(cad.textos || []), ...(cad.insercoes || [])].filter((o) => ids.has(o.id));
        for (const o of todos) {
          if (k === "camada") { if (v) o.camada = v; }
          else if (k === "texto") o.texto = v;
          else if (k === "altura_mm") { const x = lerNum(v); if (x > 0) o.altura_mm = x; else delete o.altura_mm; }
          else if (k === "rot") { const x = lerNum(v); if (Number.isFinite(x)) o.rot = x; }
          else if (k === "escala") { const x = lerNum(v); if (x > 0) o.escala = x; }
          else if (k === "alinhar") o.alinhar = v;
          else if (k.startsWith("pos")) { const i = +k.slice(3), x = lerNum(v); if (Number.isFinite(x)) o.pos[i] = i === 0 ? x - S.ox : i === 1 ? x - S.oy : x; }
        }
      });
    }));
    corpoP.querySelector("[data-atual]")?.addEventListener("change", (ev) => mudar((cad) => { cad.atual = ev.target.value; }));
    corpoP.querySelectorAll("[data-pc]").forEach((el) => el.addEventListener("change", () => {
      const p = s.parcela; if (!p) return;
      const k = el.dataset.pc; p[k] = k === "nome" ? (el.value.trim() || p.nome) : el.value;
      window.PARCELAS.atualizar();
    }));
    const acao = (...a) => window.CAD.acaoSelecao?.(...a), id = s.cad?.length === 1 ? s.cad[0].o.id : null;
    corpoP.querySelectorAll("[data-ac]").forEach((b) => b.addEventListener("click", () => acao(b.dataset.ac, id)));
    corpoP.querySelector("[data-limite]")?.addEventListener("change", (ev) => acao("limite", id, ev.target.checked));
    corpoP.querySelectorAll("[data-vx]").forEach((x) => x.addEventListener("change", () => { const [i, k] = x.dataset.vx.split(":"); acao("vertice", id, +i, +k, x.value); }));
    corpoP.querySelectorAll("[data-vdel]").forEach((b) => b.addEventListener("click", () => acao("apagarVertice", id, +b.dataset.vdel)));
    corpoP.querySelector(".cd-vts")?.addEventListener("toggle", (ev) => { vtsAbertos = ev.target.open; });
    // cotas
    corpoP.querySelectorAll("[data-ct]").forEach((el) => el.addEventListener("change", () => {
      const k = el.dataset.ct;
      window.COTAS.mudar((c) => {
        if (k === "texto") { const t = el.value.trim(); if (t) c.texto = t; else delete c.texto; }
        else if (k === "cor") c.cor = el.value;
        else if (k === "visivel") c.visivel = el.checked;
      });
    }));
    corpoP.querySelectorAll("[data-cta]").forEach((b) => b.addEventListener("click", () => {
      if (b.dataset.cta === "apagar") window.COTAS.apagarSelecionadas();
      else aproximarPts((s.cotas || []).flatMap((c) => c.pts));
    }));
    // ponto (a descrição e a origem gravam-se na base dos pontos do projeto)
    corpoP.querySelectorAll("[data-pt]").forEach((el) => el.addEventListener("change", async () => {
      const p = s.ponto; if (!p || typeof CTX === "undefined") return;
      const corpo = { num: p.num, desc: p.desc || "", origem: p.origem || "", [el.dataset.pt]: el.value.trim() };
      try {
        const r = await fetch(`/api/projetos/${encodeURIComponent(CTX.projeto)}/pontos/editar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || IDIOMA.t("Erro {status}", { status: r.status }));
        mensagem(IDIOMA.t("Ponto {num} alterado.", { num: p.num })); await window.PONTOS.recarregar(); atualizar(true);
      } catch (err) { mensagem(err.message, true); }
    }));
    corpoP.querySelector("[data-ptsd]")?.addEventListener("click", () => window.SELPONTOS?.dentroDasLinhas?.());
    corpoP.querySelectorAll("[data-mis]").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.mis; if (k === "limpar") window.SETA.limpar(); else if (k === "apagar") window.SETA.apagar(); else window.SETA.largar([k]);
      atualizar(true);
    }));
    corpoP.querySelectorAll("[data-psa]").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.psa, SP = window.SELPONTOS; if (!SP) return;
      if (k === "ir") SP.aproximar(); else if (k === "inverter") SP.inverter(); else if (k === "limpar") SP.limpar(); else SP.apagar();
    }));
    corpoP.querySelectorAll("[data-pta]").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.pta, p = s.ponto; if (!p) return;
      if (k === "ir") { aproximarPts([[p.e - S.ox, p.n - S.oy]]); S.cam.esc = Math.max(S.cam.esc, 2); desenhar(); }
      else if (k === "lista") window.NAVEGACAO?.irSub("dados", "pontos");
      else { window.SELPONTOS?.limpar?.(); window.PONTOS.escolher(null); atualizar(true); }
    }));
    // obra
    corpoP.querySelectorAll("[data-ob]").forEach((el) => el.addEventListener("change", () => {
      const ob = s.obra; if (!ob) return;
      if (el.dataset.ob === "nome") { const v = el.value.trim(); if (v) ob.M.alterar(ob.o.id, { nome: v }); }
      else ob.M.alterar(ob.o.id, { visivel: el.checked });
    }));
    // drenagem e ajustes
    corpoP.querySelectorAll("[data-dr]").forEach((el) => el.addEventListener("change", () => window.DRENAGEM.mudarAberto((d) => {
      const k = el.dataset.dr;
      if (k === "nome") d.nome = el.value.trim() || d.nome; else if (k === "visivel") d.visivel = el.checked; else d.cor = el.value;
    })));
    corpoP.querySelectorAll("[data-dra]").forEach((b) => b.addEventListener("click", () => {
      const d = s.obra?.o; if (!d) return;
      if (b.dataset.dra === "ir") aproximarPts((d.caixas || []).map((c) => [c.x, c.y]));
      else { window.HISTORICO.apagar(IDIOMA.t("Apagado: {lista}.", { lista: d.nome }), () => window.DRENAGEM.apagarAberto()); atualizar(true); }
    }));
    corpoP.querySelectorAll("[data-aj]").forEach((el) => el.addEventListener("change", () => {
      const k = el.dataset.aj, v = lerNum(el.value);
      if (k !== "ativo" && !Number.isFinite(v)) return;
      if (k === "raio" && !(v > 0.5)) return;
      window.AJUSTES.mudarAberto((j) => { if (k === "ativo") j.ativo = el.checked; else j[k] = v; });
    }));
    corpoP.querySelector("[data-aja]")?.addEventListener("click", () => {
      window.HISTORICO.apagar(IDIOMA.t("Ajuste apagado: a linha volta à original."), () => window.AJUSTES.apagarAberto()); atualizar(true);
    });
    corpoP.querySelectorAll("[data-oba]").forEach((b) => b.addEventListener("click", () => {
      const ob = s.obra; if (!ob) return;
      if (b.dataset.oba === "duplicar") { const id = ob.M.duplicar(ob.o.id); if (id) mensagem(IDIOMA.t("{nome} duplicada: “{nome2}” (cópia).", { nome: ob.nome, nome2: ob.o.nome })); }
      else window.HISTORICO.apagar(IDIOMA.t("Apagado: {lista}.", { lista: ob.o.nome }), () => ob.M.apagar(ob.o.id));
      atualizar(true);
    }));
  }

  /* ---------------------------------------------------------------- camadas */
  function htmlCam(e) {
    const cont = new Map();
    for (const o of [...e.linhas, ...(e.textos || []), ...(e.insercoes || [])]) { const c = o.camada || e.atual; cont.set(c, (cont.get(c) || 0) + 1); }
    return `<div class="cd-cams">${e.camadas.map((c, i) => `<div class="cd-cam${c.nome === e.atual ? " atual" : ""}${c.visivel === false ? " oculta" : ""}">
        <input type="radio" name="cd-atual" data-ca="${i}" ${c.nome === e.atual ? "checked" : ""} title="${IDIOMA.t("Camada atual (desenhar nesta)")}">
        <button type="button" class="cd-olho" data-cv="${i}" aria-pressed="${c.visivel !== false}" title="${c.visivel !== false ? IDIOMA.t("Esconder") : IDIOMA.t("Mostrar")}">${c.visivel !== false ? "◉" : "○"}</button>
        <input type="color" data-cc="${i}" value="${esc(c.cor || "#e6e8ea")}" title="${IDIOMA.t("Cor")}">
        <span class="cd-nome" title="${esc(c.nome)}${c.tipo === "tracejada" ? " (tracejada)" : ""}">${esc(c.nome)}${c.tipo === "tracejada" ? " ┄" : ""}${c.quebra ? " <small title=\"" + IDIOMA.t("Linhas de quebra") + "\">Q</small>" : ""}</span>
        <span class="cd-n">${cont.get(c.nome) || ""}</span></div>`).join("")}</div>
      <div class="cd-bts"><button type="button" data-cmais>${IDIOMA.t("+ Camada")}</button><button type="button" data-cgerir title="${IDIOMA.t("Nome, tipo de linha, quebra, tirar: no painel do CAD")}">${IDIOMA.t("Gerir…")}</button></div>`;
  }
  function ligarCam() {
    const mudar = (fn) => window.CAD.mudarPropriedades(fn);
    corpoC.querySelectorAll("[data-ca]").forEach((x) => x.onchange = () => mudar((cad) => { cad.atual = cad.camadas[+x.dataset.ca].nome; }));
    corpoC.querySelectorAll("[data-cv]").forEach((x) => x.onclick = () => mudar((cad) => { const c = cad.camadas[+x.dataset.cv]; c.visivel = c.visivel === false; }));
    corpoC.querySelectorAll("[data-cc]").forEach((x) => x.onchange = () => mudar((cad) => { cad.camadas[+x.dataset.cc].cor = x.value; }));
    const irCad = () => window.NAVEGACAO?.irSub("desenho", "cad");
    corpoC.querySelector("[data-cgerir]").onclick = irCad;
    corpoC.querySelector("[data-cmais]").onclick = () => { irCad(); setTimeout(() => { const b = document.getElementById("cad-mais"); b?.click(); document.getElementById("cad-nc-nome")?.scrollIntoView({ block: "center" }); }, 50); };
  }

  /* ---------------------------------------------------------------- atualizar (escolha ou desenho mudaram) */
  let versao = 0, ultimo = "";
  function atualizar(forcar) {
    if (lateral.hidden) return;
    const s = escolhido(), e = s.e;
    const chave = JSON.stringify([versao, window.NAVEGACAO?.atual?.().s, s.misto || null, window.CAD.selecionados(), s.parcela?.id || null, e.camadas.length, (s.cotas || []).map((c) => c.id),
      s.ponto ? [s.ponto.num, s.ponto.desc, s.ponto.origem] : null, s.pontos ? window.SELPONTOS.versao() : null, s.obra ? [s.obra.mod, s.obra.o.id, s.obra.o.nome, s.obra.o.visivel, (s.obra.a.pis || []).length, s.obra.o.ativo, s.obra.o.dz, s.obra.o.raio, (s.obra.o.caixas || s.obra.o.pts || []).length] : null]);
    if (porAberta(sCam, aberta("cd-cam"))) forcar = true;
    if (!forcar && chave === ultimo) return;
    // a escrever num campo das propriedades: não apagar o que está a ser escrito
    if (!forcar && col.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    ultimo = chave;
    sProp.querySelector(".cd-info").textContent = s.cad ? ` · ${s.cad.length}` : s.cotas ? " · " + (s.cotas.length === 1 ? IDIOMA.t("1 cota") : IDIOMA.t("{n} cotas", { n: s.cotas.length })) : s.parcela ? " · " + IDIOMA.t("parcela") : s.ponto ? " · " + IDIOMA.t("ponto") : s.pontos ? " · " + IDIOMA.t("pontos") : s.obra ? ` · ${s.obra.nome.toLowerCase()}` : "";
    sCam.querySelector(".cd-info").textContent = ` · ${e.camadas.length}`;
    if (!corpoP.hidden) { corpoP.innerHTML = htmlProp(s); ligarProp(s); }
    if (!corpoC.hidden) { corpoC.innerHTML = htmlCam(e); ligarCam(); }
  }
  const mudouDesenho = () => { versao++; };
  window.CAD.aoMudar(mudouDesenho);
  const agAntes = window.agendarGravacao;
  if (typeof agAntes === "function") window.agendarGravacao = function () { versao++; return agAntes.apply(this, arguments); };
  const carAntes = window.carregarSuperficie;
  if (typeof carAntes === "function") window.carregarSuperficie = function () { const r = carAntes.apply(this, arguments); versao++; return r; };
  // a escolha muda dentro dos módulos (clique no desenho): vê-se a cada instante, barato
  setInterval(() => atualizar(false), 250);
  new MutationObserver(() => atualizar(true)).observe(lateral, { attributes: true, attributeFilter: ["hidden", "data-recolhido"] });

  /* ---------------------------------------------------------------- estilo */
  const css = document.createElement("style");
  css.textContent = `
  #coluna-direita { display: flex; flex-direction: column; min-height: 0; overflow: hidden; background: var(--fundo); }
  aside#lateral[data-recolhido] #coluna-direita { display: none; }
  #coluna-direita > .painel-lateral { flex: 1 1 auto; min-height: 80px; }
  #coluna-direita .cd-sec { flex: none; display: flex; flex-direction: column; min-height: 0; border-bottom: 1px solid var(--linha); font-size: 12px; }
  #coluna-direita #cd-cam { border-bottom: 0; border-top: 1px solid var(--linha); }
  #coluna-direita #cd-prop .cd-corpo { max-height: 42vh; }
  #coluna-direita #cd-cam .cd-corpo { max-height: 28vh; }
  #coluna-direita .cd-cab { display: flex; align-items: center; gap: 4px; width: 100%; height: 26px; padding: 0 8px; border: 0; border-radius: 0; background: var(--campo);
    color: var(--suave); font: 600 11px var(--letra, "Segoe UI"), sans-serif; text-transform: uppercase; letter-spacing: .06em; justify-content: flex-start; }
  #coluna-direita .cd-cab:hover { color: var(--texto); }
  #coluna-direita .cd-seta { width: 12px; font-size: 12px; }
  #coluna-direita .cd-info { text-transform: none; letter-spacing: 0; font-weight: 400; }
  #coluna-direita .cd-corpo { overflow: auto; padding: 6px 10px 8px; }
  #coluna-direita .cd-tit { font-weight: 600; color: var(--destaque); margin: 0 0 6px; }
  #coluna-direita .cd-tit.cd-nada { color: var(--suave); font-weight: 400; }
  #coluna-direita .cd-g { display: grid; grid-template-columns: 86px minmax(0, 1fr); gap: 4px 8px; align-items: center; }
  #coluna-direita .cd-r { color: var(--suave); }
  #coluna-direita .cd-v { min-width: 0; overflow-wrap: anywhere; }
  #coluna-direita .cd-v input:not([type=color]), #coluna-direita .cd-v select, #coluna-direita .cd-v textarea { width: 100%; height: 24px; padding: 1px 5px; font-size: 12px; margin: 0; }
  #coluna-direita .cd-v textarea { height: auto; font: inherit; }
  #coluna-direita .cd-v input[type=color] { width: 36px; height: 22px; padding: 0; }
  #coluna-direita .cd-mais { margin-top: 8px; font-size: 12px; padding: 2px 8px; }
  #coluna-direita .cd-chk { display: flex; gap: 5px; align-items: center; margin: 0; font-size: 12px; }
  #coluna-direita .cd-v .cd-chk input[type=checkbox] { flex: none; width: 14px; height: 14px; margin: 0; padding: 0; }
  #coluna-direita .cd-acoes { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 8px; }
  #coluna-direita .cd-acoes button { font-size: 11.5px; padding: 1px 7px; height: 23px; }
  #coluna-direita .cd-vts { margin-top: 8px; } #coluna-direita .cd-vts summary { cursor: pointer; color: var(--suave); }
  #coluna-direita .cd-vts table { width: 100%; border-collapse: collapse; font-size: 11px; margin-top: 4px; table-layout: fixed; }
  #coluna-direita .cd-vts th { color: var(--suave); font-weight: 400; text-align: left; } #coluna-direita .cd-vts th:first-child { width: 22px; } #coluna-direita .cd-vts th:last-child { width: 18px; }
  #coluna-direita .cd-vts th:nth-child(4) { width: 52px; }
  #coluna-direita .cd-corpo input:not([type]), #coluna-direita .cd-corpo input[type=text], #coluna-direita .cd-corpo input[type=number] { font: inherit; color: var(--texto); background: var(--campo); border: 1px solid var(--linha); border-radius: var(--raio); }
  #coluna-direita .cd-vts input { width: 100%; height: 20px; padding: 0 3px; font-size: 11px; margin: 0; }
  #coluna-direita .cd-vts .x { padding: 0; width: 16px; height: 18px; font-size: 10px; }
  #coluna-direita .cd-nota { color: var(--suave); margin: 8px 0 0; font-size: 11.5px; }
  #coluna-direita .cd-cams { display: grid; gap: 1px; }
  #coluna-direita .cd-cam { display: grid; grid-template-columns: 16px 18px 22px minmax(0, 1fr) auto; gap: 4px; align-items: center; padding: 1px 2px; border-radius: 4px; }
  #coluna-direita .cd-cam:hover { background: var(--elevado); }
  #coluna-direita .cd-cam.atual .cd-nome { font-weight: 600; color: var(--texto); }
  #coluna-direita .cd-cam.oculta .cd-nome { opacity: .5; }
  #coluna-direita .cd-cam input[type=radio] { margin: 0; }
  #coluna-direita .cd-cam input[type=color] { width: 20px; height: 16px; padding: 0; border: 1px solid #3a434b; }
  #coluna-direita .cd-olho { width: 18px; height: 18px; padding: 0; border: 0; background: none; color: var(--suave); font-size: 11px; }
  #coluna-direita .cd-nome { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #coluna-direita .cd-n { color: var(--suave); font-size: 11px; }
  #coluna-direita .cd-bts { display: flex; gap: 4px; margin-top: 6px; } #coluna-direita .cd-bts button { font-size: 12px; padding: 1px 8px; height: 24px; }`;
  document.head.appendChild(css);
  window.PROPRIEDADES = { atualizar: () => atualizar(true) };
  setTimeout(() => atualizar(true), 0);
})();
