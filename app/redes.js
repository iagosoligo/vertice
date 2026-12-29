// redes.js — Separador Redes (redes.html): redes de estação total do projeto (redes.py). Pontos conhecidos (fixos,
// ponderados, livres; dos pontos do projeto ou da base GNSS), caderneta das estações e leituras (à mão, colar da folha
// de cálculo, CSV ou caderneta do Civil 3D), ajustar por MMQ (redes_ajuste.py), resultado com as suspeitas, congelar,
// exportar, enviar para os pontos e relatório. Esquema da rede no canvas da direita. Expõe window.REDES (estado).
(function () {
  "use strict";
  const PROJETO = new URLSearchParams(location.search).get("projeto");
  const E = { redes: [], epsg: null, fontes: { projeto: [], gnss: [] }, atual: null, ocupado: false };
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const UNIDADES = { grados: "grados", graus: "graus decimais", gms: "graus (ddd.mmss)" };
  const ESTADOS = { fixo: IDIOMA.t("Fixo"), ponderado: IDIOMA.t("Ponderado"), livre: IDIOMA.t("Livre") };
  const TIPOS = { direcao: IDIOMA.t("direção"), distancia: IDIOMA.t("distância"), desnivel: IDIOMA.t("desnível"), coordenada: IDIOMA.t("coordenada") };
  const INSTR = [["sigma_hz", "σ Hz (″)"], ["sigma_z", IDIOMA.t("σ zenital (″)")], ["sigma_d_mm", "σ D (mm)"], ["sigma_d_ppm", "σ D (ppm)"],
                 ["centragem_mm", IDIOMA.t("Centragem (mm)")], ["alturas_mm", IDIOMA.t("Alturas (mm)")]];
  const INSTR_OMISSAO = { sigma_hz: 1, sigma_z: 1, sigma_d_mm: 1, sigma_d_ppm: 1.5, centragem_mm: 1, alturas_mm: 1 };

  async function pedir(url, corpo) {
    const r = await fetch(url, corpo === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || `Erro ${r.status}`);
    return d;
  }
  function aviso(texto, tipo = "") {
    const d = document.createElement("div");
    d.className = tipo;
    d.textContent = texto;
    $("avisos").appendChild(d);
    setTimeout(() => d.remove(), tipo === "erro" ? 9000 : 4500);
  }
  const num = (v, c = 3) => (v == null || v === "" || !isFinite(v) ? "—" : IDIOMA.num(Number(v), c));
  const mm = (v) => (v == null ? "—" : num(v * 1000, 1));
  const lerNum = (t) => { const s = String(t ?? "").trim().replace(",", "."); return s === "" || !isFinite(Number(s)) ? null : Number(s); };
  const valor = (v) => (v == null ? "" : String(v));
  const rede = () => E.redes.find((r) => r.id === E.atual) || null;

  /* ---------------------------------------------------------------- desfazer e refazer (uma fila por rede)
     Guarda-se o que se escreve (nome, instrumento, pontos, estações), não o ajuste. Escrever seguido na mesma caixa é uma só
     ação. Congelar e descongelar passam pelo servidor e recomeçam a fila. */
  const CONTEUDO = ["nome", "unidade", "fator", "k", "instrumento", "pontos", "estacoes"];
  const filas = new Map();
  const foto = (r) => JSON.stringify(Object.fromEntries(CONTEUDO.map((k) => [k, r[k]])));
  function fila(r) { if (!filas.has(r.id)) filas.set(r.id, { antes: [], depois: [], base: foto(r), caixa: null }); return filas.get(r.id); }
  function registar(caixa = null) {
    const r = rede(); if (!r) return;
    const f = fila(r), j = foto(r);
    if (j === f.base) return;
    if (!(caixa && caixa === f.caixa && f.antes.length)) { f.antes.push(f.base); if (f.antes.length > 100) f.antes.shift(); }
    f.base = j; f.caixa = caixa; f.depois = []; botoesHist();
  }
  function rebasear(r, limpar) { if (!r) return; const f = fila(r); f.base = foto(r); f.caixa = null; if (limpar) { f.antes = []; f.depois = []; } botoesHist(); }
  function andar(sentido) {
    const r = rede(); if (!r || E.ocupado || E.mono) return;
    const f = fila(r), de = sentido < 0 ? f.antes : f.depois, para = sentido < 0 ? f.depois : f.antes;
    if (!de.length) return;
    para.push(f.base); f.base = de.pop(); f.caixa = null;
    const v = JSON.parse(f.base); for (const k of CONTEUDO) if (k in v) r[k] = v[k]; else delete r[k];
    desenharLista(); desenharPainel(); clearTimeout(espera); window.ESTADO_GUARDAR?.("por"); espera = setTimeout(gravar, 600);
  }
  function botoesHist() {
    const r = E.mono ? null : rede(), f = r && fila(r);
    $("btn-desfazer").disabled = !f?.antes.length; $("btn-refazer").disabled = !f?.depois.length;
  }
  $("btn-desfazer").onclick = () => andar(-1); $("btn-refazer").onclick = () => andar(1);
  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (!(e.ctrlKey || e.metaKey) || e.altKey || (k !== "z" && k !== "y") || E.mono || document.querySelector("dialog[open]")) return;
    e.preventDefault(); andar(k === "y" || e.shiftKey ? 1 : -1);
  });
  // o aviso com o botão Desfazer, depois de tirar alguma coisa (que já ficou registada)
  function apagado(texto) { const r = rede(), f = fila(r), n = f.antes.length, t = f.base; window.APAGADO(texto, () => andar(-1), () => rede() === r && f.antes.length === n && f.base === t); }

  /* ---------------------------------------------------------------- gravar (com espera) */
  let espera = null;
  function agendarGravar(caixa) {
    registar(typeof caixa === "string" ? caixa : null);
    clearTimeout(espera); window.ESTADO_GUARDAR?.("por");
    espera = setTimeout(gravar, 600);
  }
  async function gravar() {
    clearTimeout(espera);
    espera = null;
    const r = rede();
    if (!r) return;
    try {
      const d = await pedir("/api/redes/rede", { projeto: PROJETO, rede: r });
      r.nome = d.rede.nome; window.ESTADO_GUARDAR?.("feito");
      desenharLista();
    } catch (e) { window.ESTADO_GUARDAR?.("erro"); aviso(e.message, "erro"); }
  }

  window.guardarPagina = () => (espera ? gravar() : null);   // Ctrl+S (barra.js)

  /* ---------------------------------------------------------------- lista */
  function desenharLista() {
    const l = $("lista-redes");
    if (!E.redes.length) { l.innerHTML = `<p class="tenue" style="padding:8px">${IDIOMA.t("Ainda não há redes neste projeto.")}</p>`; return; }
    l.innerHTML = E.redes.map((r) => {
      const aj = r.ajuste;
      const s0 = aj?.planimetria?.sigma0;
      const est = (r.estacoes || []).length, lei = (r.estacoes || []).reduce((s, e) => s + (e.leituras || []).length, 0);
      return `<div class="item ${r.id === E.atual && !E.mono ? "atual" : ""}" data-id="${esc(r.id)}"><b>${esc(r.nome)}</b>
        <span class="tenue">${IDIOMA.t("{est} estações · {lei} leituras", { est, lei })}${aj ? ` · σ₀ ${num(s0, 2)}` : " · " + IDIOMA.t("por ajustar")}</span></div>`;
    }).join("");
    l.querySelectorAll(".item").forEach((d) => d.addEventListener("click", async () => {
      if (espera) await gravar();
      E.atual = d.dataset.id;
      E.mono = null;
      desenharLista();
      desenharPainel();
    }));
  }

  /* ---------------------------------------------------------------- painel */
  function secaoRede(r) {
    const instr = Object.assign({}, INSTR_OMISSAO, r.instrumento || {});
    return `<section><h2>${esc(r.nome)}<span class="folga"></span><button id="btn-apagar" title="${IDIOMA.t("Apagar esta rede")}">${IDIOMA.t("Apagar")}</button></h2>
      <div class="grelha">
        <label>${IDIOMA.t("Nome")}<input data-campo="nome" value="${esc(r.nome)}"></label>
        <label>${IDIOMA.t("Ângulos")}<select data-campo="unidade">${Object.entries(UNIDADES).map(([k, v]) => `<option value="${k}" ${r.unidade === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
        <label title="${IDIOMA.t("auto: escala da projeção × redução ao nível médio dos pontos conhecidos; ou um número (1 = sem redução, como no Civil 3D)")}">${IDIOMA.t("Fator de escala")}<input data-campo="fator" value="${esc(valor(r.fator ?? "auto"))}"></label>
        <label title="${IDIOMA.t("Coeficiente de refração (0,13 por omissão)")}">${IDIOMA.t("Refração k")}<input data-campo="k" value="${esc(valor(r.k ?? 0.13))}"></label>
        ${INSTR.map(([k, n]) => `<label>${n}<input data-instr="${k}" value="${esc(valor(instr[k]))}"></label>`).join("")}
      </div></section>`;
  }

  function secaoPontos(r) {
    const linhas = (r.pontos || []).map((p, i) => {
      const c = p.congelado ? "disabled" : "";
      return `<tr data-i="${i}">
        <td><input data-p="nome" value="${esc(p.nome)}" ${c}></td>
        ${["e", "n", "h"].map((k) => `<td><input data-p="${k}" value="${esc(valor(p[k]))}" ${c}></td>`).join("")}
        ${["se", "sn", "sh"].map((k) => `<td><input data-p="${k}" value="${esc(valor(p[k]))}" ${c} title="${IDIOMA.t("σ em metros (para os ponderados)")}"></td>`).join("")}
        <td><select data-estado="${esc(p.nome)}" ${c}>${Object.entries(ESTADOS).map(([k, v]) => `<option value="${k}" ${p.estado === k ? "selected" : ""}>${v}</option>`).join("")}</select></td>
        <td>${p.congelado ? `<span class="congelado" title="${esc(p.origem)}">${IDIOMA.t("congelado")}</span> <button data-descongelar="${esc(p.nome)}" title="${IDIOMA.t("Volta a ponderado e pode mexer-se")}">${IDIOMA.t("Descongelar")}</button>`
              : `<button data-tirar="${i}" title="${IDIOMA.t("Tirar este ponto")}">×</button>`}</td></tr>`;
    }).join("");
    const opcoes = (lista, tipo) => lista.map((p, i) => `<option value="${tipo}:${i}">${esc(p.nome)}${p.metodo ? ` (${esc(p.metodo)})` : ""}</option>`).join("");
    return `<section><h2>${IDIOMA.t("Pontos conhecidos")}</h2>
      <table class="t"><tr><th>${IDIOMA.t("Ponto")}</th><th>E</th><th>N</th><th>${IDIOMA.t("Cota")}</th><th>σE</th><th>σN</th><th>${IDIOMA.t("σcota")}</th><th>${IDIOMA.t("Estado")}</th><th></th></tr>${linhas}</table>
      <div class="botoes"><button id="btn-mais-ponto">${IDIOMA.t("+ Ponto")}</button>
        <select id="sel-fonte"><option value="">${IDIOMA.t("Acrescentar de…")}</option>
          ${E.fontes.projeto.length ? `<optgroup label="${IDIOMA.t("Pontos do projeto")}">${opcoes(E.fontes.projeto, "projeto")}</optgroup>` : ""}
          ${E.fontes.gnss.length ? `<optgroup label="${IDIOMA.t("Base GNSS")}">${opcoes(E.fontes.gnss, "gnss")}</optgroup>` : ""}
        </select></div>
      <p class="tenue">${IDIOMA.t("Fixo: não se mexe. Ponderado: entra com o seu σ e o ajuste pode corrigi-lo. Livre: só coordenadas aproximadas.")}</p></section>`;
  }

  function secaoEstacoes(r) {
    const blocos = (r.estacoes || []).map((e, i) => {
      const linhas = (e.leituras || []).map((l, j) => `<tr data-j="${j}" class="${l.ligada === false ? "desligada" : ""}">
        <td><input data-l="ponto" value="${esc(l.ponto)}"></td>
        ${["hz", "z", "d"].map((k) => `<td><input data-l="${k}" value="${esc(valor(l[k]))}"></td>`).join("")}
        <td><select data-l="tipo_d"><option value="inclinada" ${l.tipo_d !== "horizontal" ? "selected" : ""}>${IDIOMA.t("inclinada")}</option><option value="horizontal" ${l.tipo_d === "horizontal" ? "selected" : ""}>${IDIOMA.t("horizontal")}</option></select></td>
        <td><input data-l="hp" value="${esc(valor(l.hp))}"></td>
        <td><input type="checkbox" data-l="ligada" ${l.ligada === false ? "" : "checked"} title="${IDIOMA.t("Desligada: fica fora do ajuste, com o resíduo à vista")}"></td>
        <td><button data-tirar-l="${j}" title="${IDIOMA.t("Tirar esta leitura")}">×</button></td></tr>`).join("");
      return `<div class="estacao" data-e="${i}"><div class="cab"><b>${IDIOMA.t("Estação")}</b>
          <label>${IDIOMA.t("ponto")} <input data-est="ponto" value="${esc(e.ponto)}"></label>
          <label>${IDIOMA.t("hi")} <input data-est="hi" value="${esc(valor(e.hi))}" style="width:70px"></label>
          <span class="tenue">${IDIOMA.t("{n} leituras", { n: (e.leituras || []).length })}</span><span style="flex:1"></span>
          <button data-tirar-e="${i}" title="${IDIOMA.t("Tirar esta estação")}">×</button></div>
        <table class="t" data-leituras="${esc(e.id)}"><tr><th>${IDIOMA.t("Ponto visado")}</th><th>${IDIOMA.t("Hz")}</th><th>${IDIOMA.t("Zenital")}</th><th>${IDIOMA.t("Distância")}</th><th>${IDIOMA.t("Tipo")}</th><th>${IDIOMA.t("hp")}</th><th>${IDIOMA.t("Lig.")}</th><th></th></tr>${linhas}
          <tr data-nova="1"><td><input data-l="ponto" placeholder="${IDIOMA.t("+ ponto (ou colar da folha)")}"></td><td colspan="7"></td></tr></table></div>`;
    }).join("");
    return `<section><h2>${IDIOMA.t("Estações e leituras")}<span class="folga"></span><button id="btn-csv" title="${IDIOMA.t("Observações exportadas pela estação total (CSV/TXT)")}">${IDIOMA.t("Importar CSV…")}</button><button id="btn-mais-est">${IDIOMA.t("+ Estação")}</button></h2>
      <p class="tenue">${IDIOMA.t("Ângulos em {unidade}. Estação livre: o ponto estacionado é novo. Ré e vante: estacione num ponto conhecido. Leituras CE/CD e séries repetidas fazem-se em média. Para colar da folha de cálculo: ponto, Hz, zenital, distância, hp (separados por tabulação).", { unidade: UNIDADES[r.unidade || "grados"] })}</p>
      <div id="csv-previa"></div>${blocos}</section>`;
  }

  function secaoResultado(r) {
    const aj = r.ajuste;
    const botoes = `<div class="botoes"><button id="btn-ajustar" class="principal">${IDIOMA.t("Ajustar")}</button>
      <button id="btn-congelar" ${aj ? "" : "disabled"} title="${IDIOMA.t("Os pontos ajustados passam a fixos para os ajustes seguintes")}">${IDIOMA.t("Congelar")}</button>
      <button data-exportar="csv" ${aj ? "" : "disabled"}>${IDIOMA.t("Exportar CSV")}</button><button data-exportar="txt" ${aj ? "" : "disabled"}>${IDIOMA.t("Exportar TXT")}</button>
      <button id="btn-enviar" ${aj ? "" : "disabled"}>${IDIOMA.t("Enviar para os pontos")}</button><button id="btn-relatorio" ${aj ? "" : "disabled"}>${IDIOMA.t("Relatório…")}</button>
      <button id="btn-fixos" ${aj ? "" : "disabled"} title="${IDIOMA.t("Volta a ajustar com cada ponto fixo ou ponderado solto, um de cada vez: um controlo mau mexe-se muito e o σ₀ baixa")}">${IDIOMA.t("Testar fixos")}</button>
      <button id="btn-comparar" ${aj ? "" : "disabled"} title="${IDIOMA.t("Compara os pontos ajustados com um TXT/CSV de coordenadas (entregues, outro ajuste, verificação GNSS)")}">${IDIOMA.t("Comparar…")}</button></div>`;
    if (!aj) return `<section><h2>${IDIOMA.t("Ajuste")}</h2>${botoes}<p class="suave">${IDIOMA.t("Ainda não ajustada.")}</p></section>`;
    const parte = (nome, p) => {
      if (!p) return `<tr><th>${nome}</th><td colspan="3" class="suave">${IDIOMA.t("não ajustada")}</td></tr>`;
      const c = p.chi2;
      return `<tr><th>${nome}</th><td>σ₀ ${num(p.sigma0, 2)}</td><td>${IDIOMA.t("{gl} g.l.", { gl: p.gl })}</td><td>${!c ? IDIOMA.t("sem redundância") : c.passa ? `<span class="bom">${IDIOMA.t("χ² passa")}</span>` : `<span class="mal">${IDIOMA.t("χ² não passa")}</span>`}</td></tr>`;
    };
    const susp = (aj.suspeitas || []).map((s) => `<li><span class="mal">${esc(s.estacao)} → ${esc(s.ponto)}</span> (${esc(TIPOS[s.tipo] || s.tipo)}${s.w != null ? `, w ${num(s.w, 1)}` : ", " + IDIOMA.t("não fecha")})${s.dica ? ` <b>${esc(s.dica)}</b>` : ""}
      <button data-desligar="${esc(s.estacao)}|${esc(s.ponto)}">${IDIOMA.t("Desligar|leitura")}</button></li>`).join("");
    const alt = Object.fromEntries(((aj.altimetria || {}).pontos || []).map((p) => [p.nome, p]));
    const pts = (aj.planimetria.pontos || []).map((p) => `<tr><td>${esc(p.nome)}</td><td>${ESTADOS[p.estado] || p.estado}</td>
      <td class="n">${num(p.e)}</td><td class="n">${num(p.n)}</td><td class="n">${mm(p.se)}</td><td class="n">${mm(p.sn)}</td>
      <td class="n">${num(alt[p.nome]?.h)}</td><td class="n">${mm(alt[p.nome]?.sh)}</td><td class="tenue">${p.verificado ? "" : IDIOMA.t("sem verificação")}</td></tr>`).join("");
    return `<section><h2>${IDIOMA.t("Ajuste")} <span class="tenue">${esc((aj.data || "").replace("T", " "))}</span></h2>${botoes}
      <table class="t" style="margin-top:8px">${parte(IDIOMA.t("Planimetria"), aj.planimetria)}${parte(IDIOMA.t("Altimetria"), aj.altimetria)}</table>
      <div class="tenue">${IDIOMA.t("Fator de escala {total} · k {k}", { total: num(aj.opcoes.fator.total, 8), k: num(aj.opcoes.k, 2) })}</div>
      ${(aj.avisos || []).map((a) => `<div class="alerta">${esc(a)}</div>`).join("")}
      ${susp ? `<h3>${IDIOMA.t("Leituras suspeitas")}</h3><ul style="margin:0;padding-left:18px">${susp}</ul>` : ""}
      ${secaoFixos(r)}${secaoComparar(r)}
      <h3>${IDIOMA.t("Pontos ajustados")}</h3><table class="t"><tr><th>${IDIOMA.t("Ponto")}</th><th>${IDIOMA.t("Estado")}</th><th>E</th><th>N</th><th>${IDIOMA.t("σE mm")}</th><th>${IDIOMA.t("σN mm")}</th><th>${IDIOMA.t("Cota")}</th><th>${IDIOMA.t("σh mm")}</th><th></th></tr>${pts}</table></section>`;
  }

  // teste dos fixos (não fica gravado; perde-se ao voltar a ajustar)
  function secaoFixos(r) {
    const f = E.fixos;
    if (!f || f.id !== r.id) return "";
    const linhas = f.pontos.map((x) => x.erro
      ? `<tr><td>${esc(x.nome)}</td><td>${ESTADOS[x.estado] || x.estado}</td><td colspan="6" class="suave">${esc(x.erro)}</td></tr>`
      : `<tr${x.nao_encaixa ? ' class="mal"' : ""}><td>${esc(x.nome)}</td><td>${ESTADOS[x.estado] || x.estado}</td>
        <td class="n">${mm(x.de)}</td><td class="n">${mm(x.dn)}</td><td class="n">${mm(x.dh)}</td><td class="n">${num(Math.max(x.w, x.wh), 1)}</td>
        <td class="n">${num(x.sigma0, 2)}</td><td>${x.nao_encaixa ? IDIOMA.t("não encaixa") : ""}</td></tr>`).join("");
    return `<h3>${IDIOMA.t("Teste dos fixos")} <span class="tenue">${IDIOMA.t("σ₀ com todos: {sigma0}", { sigma0: num(f.sigma0, 2) })}</span></h3>
      <p class="tenue">${IDIOMA.t("Cada ponto solto, um de cada vez: Δ = ajustado − dado (mm); w = Δ / σ, com o σ das coordenadas dadas (por omissão 2 cm / 3 cm). Não encaixa: w &gt; 3, por eliminação sucessiva.")}</p>
      ${(f.avisos || []).map((a) => `<div class="alerta">${esc(a)}</div>`).join("")}
      <table class="t" id="tabela-fixos"><tr><th>${IDIOMA.t("Ponto")}</th><th>${IDIOMA.t("Estado")}</th><th>ΔE</th><th>ΔN</th><th>Δh</th><th>w</th><th>${IDIOMA.t("σ₀ sem ele")}</th><th></th></tr>${linhas}</table>`;
  }

  // comparação com um ficheiro de coordenadas (não fica gravada; perde-se ao voltar a ajustar)
  function secaoComparar(r) {
    const c = E.comparar;
    if (!c || c.id !== r.id) return "";
    const s = c.resumo;
    const linhas = c.pontos.map((x) => `<tr${x.estado === "fixo" ? ' class="tenue"' : ""}><td>${esc(x.nome)}</td><td>${ESTADOS[x.estado] || x.estado || ""}</td>
      <td>${esc(x.outro)}${x.como === "perto" ? ' <span class="tenue">' + IDIOMA.t("(pelo mais perto)") + '</span>' : ""}</td>
      <td class="n">${mm(x.de)}</td><td class="n">${mm(x.dn)}</td><td class="n">${mm(x.dp)}</td><td class="n">${mm(x.dh)}</td></tr>`).join("");
    const nome = c.ficheiro.split(/[\\/]/).pop();
    return `<h3>${IDIOMA.t("Comparação com {nome}", { nome: esc(nome) })}</h3>
      <p class="tenue">${IDIOMA.t("Δ = Vértice − ficheiro (mm). Pelo nome, ou pelo ponto mais perto a menos de 0,5 m. Resumo sem os fixos.")}</p>
      ${(c.avisos || []).map((a) => `<div class="alerta">${esc(a)}</div>`).join("")}
      <div id="comparar-resumo">${IDIOMA.t("{n} ponto(s): planimetria máx. {max} mm, média {media} mm", { n: s.n, max: mm(s.max_plan), media: mm(s.media_plan) })}${s.n_h ? "; " + IDIOMA.t("cota máx. {max} mm, média {media} mm", { max: mm(s.max_h), media: mm(s.media_h) }) : ""}${c.sem_par.length ? " · " + IDIOMA.t("sem par: {lista}", { lista: esc(c.sem_par.join(", ")) }) : ""}${c.ficheiro_sem_par ? " · " + IDIOMA.t("{n} do ficheiro sem par", { n: c.ficheiro_sem_par }) : ""}</div>
      <table class="t" id="tabela-comparar"><tr><th>${IDIOMA.t("Ponto")}</th><th>${IDIOMA.t("Estado")}</th><th>${IDIOMA.t("No ficheiro")}</th><th>ΔE</th><th>ΔN</th><th>${IDIOMA.t("ΔEN")}</th><th>Δh</th></tr>${linhas}</table>`;
  }

  function desenharPainel() {
    if (E.mono) { desenharMono(); return; }
    const r = rede();
    const p = $("painel");
    $("btn-nova").classList.toggle("principal", !E.redes.length); botoesHist();   // só um botão amarelo: o próximo passo
    if (!r) { p.innerHTML = `<section><p class="suave">${IDIOMA.t("Escolha uma rede à esquerda ou crie uma nova.")}</p></section>`; desenharEsquema(); return; }
    p.innerHTML = secaoRede(r) + secaoResultado(r) + secaoPontos(r) + secaoEstacoes(r);
    desenharEsquema();
  }

  /* ---------------------------------------------------------------- eventos do painel (delegados) */
  function emNumero(campo, v) { return ["hz", "z", "d", "hp", "hi", "e", "n", "h", "se", "sn", "sh"].includes(campo) ? lerNum(v) : v; }

  $("painel").addEventListener("input", (ev) => {
    const t = ev.target, r = rede();
    if (!r) return;
    if (t.dataset.campo) {
      const k = t.dataset.campo;
      r[k] = k === "fator" ? (t.value.trim() === "" || t.value.trim() === "auto" ? "auto" : (lerNum(t.value) ?? t.value)) : k === "k" ? lerNum(t.value) : t.value;
    } else if (t.dataset.instr) {
      r.instrumento = r.instrumento || {};
      r.instrumento[t.dataset.instr] = lerNum(t.value);
    } else if (t.dataset.p) {
      const p = r.pontos[+t.closest("tr").dataset.i];
      p[t.dataset.p] = emNumero(t.dataset.p, t.value);
    } else if (t.dataset.est) {
      const e = r.estacoes[+t.closest(".estacao").dataset.e];
      e[t.dataset.est] = emNumero(t.dataset.est, t.value);
    } else if (t.dataset.l && t.type !== "checkbox") {
      const tr = t.closest("tr"), e = r.estacoes[+t.closest(".estacao").dataset.e];
      if (tr.dataset.nova) return;                   // a linha nova só conta ao sair dela (change)
      e.leituras[+tr.dataset.j][t.dataset.l] = emNumero(t.dataset.l, t.value);
    } else return;
    agendarGravar(JSON.stringify({ ...t.dataset }) + (t.closest("tr")?.dataset.i ?? t.closest("tr")?.dataset.j ?? "") + "|" + (t.closest(".estacao")?.dataset.e ?? ""));
  });

  $("painel").addEventListener("change", (ev) => {
    const t = ev.target, r = rede();
    if (!r) return;
    if (t.dataset.estado !== undefined) {
      r.pontos[+t.closest("tr").dataset.i].estado = t.value;
    } else if (t.dataset.campo === "unidade") {
      r.unidade = t.value;
    } else if (t.dataset.l === "ligada") {
      r.estacoes[+t.closest(".estacao").dataset.e].leituras[+t.closest("tr").dataset.j].ligada = t.checked;
      t.closest("tr").classList.toggle("desligada", !t.checked);
    } else if (t.dataset.l === "tipo_d") {
      r.estacoes[+t.closest(".estacao").dataset.e].leituras[+t.closest("tr").dataset.j].tipo_d = t.value;
    } else if (t.dataset.l === "ponto" && t.closest("tr").dataset.nova) {
      if (!t.value.trim()) return;
      const e = r.estacoes[+t.closest(".estacao").dataset.e];
      e.leituras.push({ ponto: t.value.trim(), hz: null, z: null, d: null, tipo_d: "inclinada", hp: e.leituras.at(-1)?.hp ?? 1.6, ligada: true });
      registar(); desenharPainel();
      const novas = document.querySelectorAll(`.estacao[data-e="${t.closest(".estacao")?.dataset.e}"] tr[data-j]`);
      novas[novas.length - 1]?.querySelector('input[data-l="hz"]')?.focus();
      return;                                         // sem Hz ainda não se grava (seria recusada)
    } else if (t.id === "sel-fonte") {
      if (!t.value) return;
      const [tipo, i] = t.value.split(":");
      const f = E.fontes[tipo][+i];
      if ((r.pontos || []).some((p) => p.nome === String(f.nome))) { aviso(IDIOMA.t("O ponto {nome} já está na lista.", { nome: f.nome }), "erro"); t.value = ""; return; }
      r.pontos.push({ nome: String(f.nome), e: f.e, n: f.n, h: f.h, se: f.se ?? 0.02, sn: f.sn ?? 0.02, sh: f.sh ?? 0.03,
                      estado: tipo === "gnss" ? "ponderado" : "fixo", origem: tipo === "gnss" ? `GNSS (${f.metodo})` : IDIOMA.t("pontos do projeto") });
      desenharPainel();
    } else return;
    agendarGravar();
  });

  $("painel").addEventListener("paste", (ev) => {
    const tabela = ev.target.closest("table[data-leituras]");
    const texto = ev.clipboardData?.getData("text") || "";
    if (!tabela || !/[\t\n]/.test(texto.trim())) return;
    ev.preventDefault();
    const r = rede(), e = r.estacoes[+tabela.closest(".estacao").dataset.e];
    let n = 0;
    for (const linha of texto.split(/\r?\n/)) {
      const c = linha.split("\t").map((x) => x.trim());
      if (!c[0] || lerNum(c[1]) == null) continue;
      e.leituras.push({ ponto: c[0], hz: lerNum(c[1]), z: lerNum(c[2]), d: lerNum(c[3]), tipo_d: "inclinada",
                        hp: lerNum(c[4]) ?? e.leituras.at(-1)?.hp ?? 0, ligada: true });
      n++;
    }
    if (n) { aviso(IDIOMA.t("{n} leitura(s) coladas.", { n }), "ok"); desenharPainel(); agendarGravar(); }
  });

  $("painel").addEventListener("click", async (ev) => {
    const b = ev.target.closest("button");
    const r = rede();
    if (!b || !r || E.ocupado) return;
    const d = b.dataset; let tirado = null;
    if (b.id === "btn-ajustar") return ajustar();
    if (b.id === "btn-apagar") {
      if (!confirm(IDIOMA.t("Apagar a rede \"{nome}\"? As observações perdem-se.", { nome: r.nome }))) return;
      await acao(async () => { await pedir("/api/redes/apagar", { projeto: PROJETO, id: r.id }); E.redes = E.redes.filter((x) => x !== r); E.atual = E.redes[0]?.id || null; });
    } else if (b.id === "btn-mais-ponto") {
      r.pontos.push({ nome: `P${r.pontos.length + 1}`, e: null, n: null, h: null, se: 0.02, sn: 0.02, sh: 0.03, estado: "livre", origem: "manual" });
    } else if (d.tirar !== undefined) {
      tirado = IDIOMA.t("Ponto {nome} tirado.", { nome: r.pontos.splice(+d.tirar, 1)[0].nome });
    } else if (d.descongelar) {
      return acao(async () => { Object.assign(r, (await pedir("/api/redes/congelar", { projeto: PROJETO, id: r.id, pontos: [d.descongelar], descongelar: true })).rede); rebasear(r, true); });
    } else if (b.id === "btn-mais-est") {
      const ids = new Set(r.estacoes.map((e) => e.id));
      let k = r.estacoes.length + 1;
      while (ids.has(`E${k}`)) k++;
      r.estacoes.push({ id: `E${k}`, ponto: `E${k}`, hi: 0, leituras: [] });
    } else if (d.tirarE !== undefined) {
      tirado = IDIOMA.t("Estação {nome} tirada, com as suas leituras.", { nome: r.estacoes.splice(+d.tirarE, 1)[0].ponto });
    } else if (d.tirarL !== undefined) {
      r.estacoes[+b.closest(".estacao").dataset.e].leituras.splice(+d.tirarL, 1); tirado = IDIOMA.t("Leitura tirada.");
    } else if (d.desligar) {
      const [est, ponto] = d.desligar.split("|");
      for (const l of r.estacoes.find((e) => e.id === est)?.leituras || []) if (l.ponto === ponto) l.ligada = false;
      aviso(IDIOMA.t("Leituras de {est} → {ponto} desligadas. Volte a ajustar.", { est, ponto }));
    } else if (b.id === "btn-congelar") {
      if (!confirm(IDIOMA.t("Congelar os pontos ajustados? Passam a fixos e não se mexem nos ajustes seguintes."))) return;
      return acao(async () => { await gravar(); Object.assign(r, (await pedir("/api/redes/congelar", { projeto: PROJETO, id: r.id })).rede); rebasear(r, true); aviso(IDIOMA.t("Pontos congelados."), "ok"); });
    } else if (d.exportar) {
      return acao(async () => { await gravar(); const x = await pedir("/api/redes/exportar", { projeto: PROJETO, id: r.id, formato: d.exportar, sigmas: d.exportar === "csv", abrir: true }); aviso(IDIOMA.t("Guardado: {ficheiro}", { ficheiro: x.ficheiro }), "ok"); });
    } else if (b.id === "btn-enviar") {
      return acao(async () => {
        const x = await pedir("/api/redes/enviar_pontos", { projeto: PROJETO, id: r.id });
        aviso(IDIOMA.t("{n} ponto(s) acrescentados ao projeto", { n: x.acrescentados }) + (x.repetidos?.length ? "; " + IDIOMA.t("já existiam: {lista}", { lista: x.repetidos.join(", ") }) : "") + (x.sem_cota?.length ? "; " + IDIOMA.t("sem cota: {lista}", { lista: x.sem_cota.join(", ") }) : "") + ".", x.acrescentados ? "ok" : "");
      });
    } else if (b.id === "btn-fixos") {
      return acao(async () => {
        await gravar();
        const x = await pedir("/api/redes/testar_fixos", { projeto: PROJETO, id: r.id });
        E.fixos = Object.assign({ id: r.id }, x);
        aviso(x.avisos.length ? IDIOMA.t("{n} ponto(s) fixo(s) não encaixam.", { n: x.avisos.length }) : IDIOMA.t("Todos os fixos encaixam."), x.avisos.length ? "" : "ok");
      });
    } else if (b.id === "btn-comparar") {
      return acao(async () => {
        await gravar();
        const x = await pedir("/api/redes/comparar", { projeto: PROJETO, id: r.id });
        if (x.cancelado) return;
        E.comparar = Object.assign({ id: r.id }, x);
      });
    } else if (b.id === "btn-relatorio") {
      return acao(async () => { await gravar(); await pedir("/api/redes/relatorio", { projeto: PROJETO, id: r.id }); });
    } else if (b.id === "btn-csv") {
      return lerCsv();
    } else if (b.id === "btn-importar-csv") {
      return importarCsv();
    } else return;
    agendarGravar(); desenharPainel();
    if (tirado) apagado(tirado);
  });

  async function acao(f) {
    E.ocupado = true;
    try { await f(); } catch (e) { aviso(e.message, "erro"); }
    E.ocupado = false;
    desenharLista();
    desenharPainel();
  }

  async function ajustar() {
    const r = rede();
    const b = $("btn-ajustar");
    if (b) { b.disabled = true; b.textContent = IDIOMA.t("A ajustar…"); }
    await acao(async () => {
      await gravar();
      const d = await pedir("/api/redes/ajustar", { projeto: PROJETO, id: r.id });
      E.fixos = null;
      E.comparar = null;
      Object.assign(r, d.rede); rebasear(r);
      const s = d.rede.ajuste.suspeitas.length;
      aviso(s ? IDIOMA.t("Ajustada, com {n} observação(ões) suspeita(s).", { n: s }) : IDIOMA.t("Ajustada."), s ? "" : "ok");
    });
  }

  /* ---------------------------------------------------------------- CSV em duas fases */
  let csv = null;
  async function lerCsv() {
    try {
      const d = await pedir("/api/redes/ler_csv", { projeto: PROJETO });
      if (d.cancelado) return;
      csv = d;
      const campos = [["estacao", IDIOMA.t("Estação")], ["hi", "hi"], ["ponto", IDIOMA.t("Ponto")], ["hz", "Hz"], ["z", IDIOMA.t("Zenital")], ["d", IDIOMA.t("Distância")], ["hp", "hp"]];
      const ncol = Math.max(...d.linhas.map((l) => l.length));
      const sel = (k) => `<select data-col="${k}"><option value="">—</option>${Array.from({ length: ncol }, (_, i) => `<option value="${i}" ${d.colunas[k] === i ? "selected" : ""}>${IDIOMA.t("coluna {n}", { n: i + 1 })}</option>`).join("")}</select>`;
      $("csv-previa").innerHTML = `<div class="alerta"><b>${esc(d.caminho)}</b>
        <table class="t">${d.linhas.slice(0, 6).map((l) => `<tr>${l.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>
        <div class="grelha" style="margin-top:6px">${campos.map(([k, n]) => `<label>${n}${sel(k)}</label>`).join("")}
          <label>${IDIOMA.t("Distância")}<select id="csv-tipo"><option value="inclinada">${IDIOMA.t("inclinada")}</option><option value="horizontal">${IDIOMA.t("horizontal")}</option></select></label></div>
        <div class="botoes"><button id="btn-importar-csv" class="principal">${IDIOMA.t("Importar estas estações")}</button></div></div>`;
    } catch (e) { aviso(e.message, "erro"); }
  }
  async function importarCsv() {
    const r = rede();
    const colunas = {};
    document.querySelectorAll("#csv-previa select[data-col]").forEach((s) => { if (s.value !== "") colunas[s.dataset.col] = +s.value; });
    await acao(async () => {
      await gravar();
      const d = await pedir("/api/redes/importar_csv", { projeto: PROJETO, id: r.id, caminho: csv.caminho, colunas, tipo_d: $("csv-tipo").value });
      Object.assign(r, d.rede); registar();
      (d.avisos || []).forEach((a) => aviso(a));
      aviso(IDIOMA.t("Estações importadas."), "ok");
    });
  }

  /* ---------------------------------------------------------------- esquerda */
  $("btn-nova").addEventListener("click", async () => {
    try {
      if (espera) await gravar();
      const d = await pedir("/api/redes/rede", { projeto: PROJETO, rede: { nome: "", unidade: "grados", fator: "auto", k: 0.13, pontos: [], estacoes: [] } });
      E.redes.push(d.rede);
      E.atual = d.rede.id;
      desenharLista();
      desenharPainel();
    } catch (e) { aviso(e.message, "erro"); }
  });
  $("btn-fbk").addEventListener("click", async () => {
    try {
      if (espera) await gravar();
      const d = await pedir("/api/redes/importar_fbk", { projeto: PROJETO });
      if (d.cancelado) return;
      E.redes.push(d.rede);
      E.atual = d.rede.id;
      (d.avisos || []).forEach((a) => aviso(a));
      aviso(IDIOMA.t("Caderneta importada: {n} estações.", { n: d.rede.estacoes.length }), "ok");
      desenharLista();
      desenharPainel();
    } catch (e) { aviso(e.message, "erro"); }
  });

  /* ---------------------------------------------------------------- monografias (etapa 2) */
  let esperaMono = null;
  async function abrirMono() {
    try {
      if (espera) await gravar();
      E.mono = await pedir(`/api/redes/monografias?projeto=${encodeURIComponent(PROJETO)}`);
      desenharLista();
      desenharMono();
    } catch (e) { aviso(e.message, "erro"); }
  }
  function linhasVertices() {
    const c = E.mono.config, tirar = new Set(c.tirar || []);
    const visiveis = E.mono.vertices.map((v) => v.nome);
    const tirados = [...tirar].filter((n) => !visiveis.includes(n)).map((n) => ({ nome: n, tirado: true }));
    return [...E.mono.vertices, ...tirados].map((v) => `<tr data-v="${esc(v.nome)}">
      <td><input type="checkbox" ${v.tirado ? "" : "checked"} title="${IDIOMA.t("Entra no caderno")}"></td>
      <td>${esc(v.nome)}${v.controle ? " <span class='tenue'>" + IDIOMA.t("(Controle)") + "</span>" : ""}</td><td class="tenue">${esc(v.rede_nome || "")}</td>
      <td><input data-pk value="${esc((c.pk_mao || {})[v.nome] || "")}" placeholder="${esc(v.pk || "")}" style="width:80px" title="${IDIOMA.t("PK escrito à mão (ex.: 0+225); vazio: pelo eixo")}"></td>
      <td>${v.tirado ? "" : v.fotos ? `${v.fotos} fotografia(s)` : `<span class="mal">${IDIOMA.t("sem fotografias")}</span>`}</td></tr>`).join("");
  }
  function desenharMono() {
    const m = E.mono, c = m.config;
    const sel = new Set(c.redes || m.redes.map((r) => r.id));
    $("painel").innerHTML = `<section><h2>${IDIOMA.t("Monografias")}<span class="folga"></span><button id="btn-gerar-mono" class="principal">${IDIOMA.t("Gerar PDF")}</button></h2>
      <div class="grelha">
        <label style="grid-column: span 2">${IDIOMA.t("Título")}<input data-mono="titulo" value="${esc(c.titulo)}"></label>
        <label>${IDIOMA.t("Sistema")}<input data-mono="sistema" value="${esc(c.sistema)}"></label>
        <label>${IDIOMA.t("Eixo para o PK")}<select data-mono="eixo"><option value="">${IDIOMA.t("sem eixo (PK à mão)")}</option>
          ${m.eixos.map((e) => `<option value="${esc(e.id)}" ${c.eixo === e.id ? "selected" : ""}>${esc(e.nome)}</option>`).join("")}</select></label>
      </div>
      <h3>${IDIOMA.t("Logótipos")} <span class="tenue">${IDIOMA.t("(até 3, pela ordem)")}</span></h3>
      <div class="logos">${c.logos.map((l, i) => `<span>${esc(l.split(/[\\/]/).pop())} <button data-tirar-logo="${i}" title="${IDIOMA.t("Tirar")}">×</button></span>`).join("")}
        ${c.logos.length < 3 ? `<button id="btn-mono-logo">${IDIOMA.t("Acrescentar…")}</button>` : ""}</div>
      <h3>${IDIOMA.t("Fotografias")}</h3>
      <div class="suave">${c.pasta_fotos ? esc(c.pasta_fotos) : IDIOMA.t("Sem pasta escolhida.")} <button id="btn-mono-pasta">${IDIOMA.t("Escolher pasta…")}</button></div>
      <p class="tenue">${IDIOMA.t("Em cada vértice procuram-se &lt;nome&gt;.jpg e &lt;nome&gt;-2.jpg (ex.: A01.jpeg e A01-2.jpeg). A pasta só se lê.")}</p>
      <h3>${IDIOMA.t("Nota do bloco de ajustamento")}</h3><textarea data-mono="nota">${esc(c.nota)}</textarea>
      <h3>${IDIOMA.t("Redes (blocos)")}</h3>
      <div>${m.redes.map((r) => `<label style="margin-right:12px"><input type="checkbox" data-mono-rede="${esc(r.id)}" ${sel.has(r.id) ? "checked" : ""}> ${esc(r.nome)}${r.ajustada ? "" : " <span class='tenue'>" + IDIOMA.t("(por ajustar)") + "</span>"}</label>`).join("")}</div>
      <div id="mono-avisos">${(m.avisos || []).map((a) => `<div class="alerta">${esc(a)}</div>`).join("")}</div>
      <h3>${IDIOMA.t("Vértices")} <span class="tenue">${IDIOMA.t("({n} páginas, pela ordem do PK)", { n: m.vertices.length })}</span></h3>
      <table class="t" id="mono-vertices"><tr><th></th><th>${IDIOMA.t("Vértice")}</th><th>${IDIOMA.t("Bloco")}</th><th>${IDIOMA.t("PK")}</th><th>${IDIOMA.t("Fotografias")}</th></tr>${linhasVertices()}</table></section>`;
    desenharEsquema();
  }
  function agendarMono(redesenhar) {
    clearTimeout(esperaMono);
    esperaMono = setTimeout(() => gravarMono(redesenhar), 600);
  }
  async function gravarMono(redesenhar) {
    clearTimeout(esperaMono);
    esperaMono = null;
    try {
      await pedir("/api/redes/monografias_config", { projeto: PROJETO, config: E.mono.config });
      if (redesenhar) await atualizarMono();
    } catch (e) { aviso(e.message, "erro"); }
  }
  async function atualizarMono() {
    const d = await pedir(`/api/redes/monografias?projeto=${encodeURIComponent(PROJETO)}`);
    Object.assign(E.mono, { vertices: d.vertices, avisos: d.avisos, eixos: d.eixos, redes: d.redes });
    const t = $("mono-vertices");
    if (t) t.innerHTML = `<tr><th></th><th>${IDIOMA.t("Vértice")}</th><th>${IDIOMA.t("Bloco")}</th><th>${IDIOMA.t("PK")}</th><th>${IDIOMA.t("Fotografias")}</th></tr>${linhasVertices()}`;
    if ($("mono-avisos")) $("mono-avisos").innerHTML = (d.avisos || []).map((a) => `<div class="alerta">${esc(a)}</div>`).join("");
  }
  $("painel").addEventListener("input", (ev) => {
    const t = ev.target;
    if (!E.mono) return;
    if (t.dataset.mono && t.tagName !== "SELECT") { E.mono.config[t.dataset.mono] = t.value; agendarMono(false); }
    else if (t.dataset.pk !== undefined) {
      const n = t.closest("tr").dataset.v, pk = { ...(E.mono.config.pk_mao || {}) };
      if (t.value.trim()) pk[n] = t.value.trim(); else delete pk[n];
      E.mono.config.pk_mao = pk;
      agendarMono(false);
    }
  });
  $("painel").addEventListener("change", (ev) => {
    const t = ev.target, c = E.mono?.config;
    if (!c) return;
    if (t.dataset.mono === "eixo") { c.eixo = t.value || null; agendarMono(true); }
    else if (t.dataset.monoRede !== undefined) {
      c.redes = [...document.querySelectorAll("input[data-mono-rede]")].filter((x) => x.checked).map((x) => x.dataset.monoRede);
      agendarMono(true);
    } else if (t.type === "checkbox" && t.closest("#mono-vertices")) {
      const n = t.closest("tr").dataset.v, tirar = new Set(c.tirar || []);
      if (t.checked) tirar.delete(n); else tirar.add(n);
      c.tirar = [...tirar];
      agendarMono(true);
    } else if (t.dataset.pk !== undefined) agendarMono(true);
  });
  $("painel").addEventListener("click", async (ev) => {
    const b = ev.target.closest("button");
    if (!b || !E.mono || E.ocupado) return;
    const c = E.mono.config;
    if (b.dataset.tirarLogo !== undefined) {
      c.logos = c.logos.filter((_, i) => i !== +b.dataset.tirarLogo);
      await gravarMono(false);
      desenharMono();
    } else if (b.id === "btn-mono-logo" || b.id === "btn-mono-pasta") {
      try {
        if (esperaMono) await gravarMono(false);
        const d = await pedir(b.id === "btn-mono-logo" ? "/api/redes/monografias_logo" : "/api/redes/monografias_pasta", { projeto: PROJETO });
        if (d.cancelado) return;
        E.mono.config = d.config;
        await atualizarMono();
        desenharMono();
      } catch (e) { aviso(e.message, "erro"); }
    } else if (b.id === "btn-gerar-mono") {
      E.ocupado = true;
      b.disabled = true; b.textContent = IDIOMA.t("A gerar… (fotografias e ortofotos)");
      try {
        if (esperaMono) await gravarMono(false);
        const d = await pedir("/api/redes/monografias_gerar", { projeto: PROJETO });
        (d.avisos || []).forEach((a) => aviso(a));
        aviso(IDIOMA.t("Caderno com {paginas} página(s): {ficheiro}", { paginas: d.paginas, ficheiro: d.ficheiro }), "ok");
      } catch (e) { aviso(e.message, "erro"); }
      E.ocupado = false;
      b.disabled = false; b.textContent = IDIOMA.t("Gerar PDF");
    }
  });
  $("btn-monografias").addEventListener("click", abrirMono);

  /* ---------------------------------------------------------------- esquema */
  function desenharEsquema() {
    const cv = $("esquema"), ctx = cv.getContext("2d");
    const w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1;
    cv.width = w * dpr; cv.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const r = rede();
    $("legenda").textContent = "";
    if (!r) return;
    const aj = r.ajuste;
    const pts = {};
    for (const p of r.pontos || []) if (p.e != null && p.n != null) pts[p.nome] = { e: p.e, n: p.n, estado: p.estado };
    for (const p of aj?.planimetria?.pontos || []) pts[p.nome] = p;
    const lista = Object.values(pts);
    if (!lista.length) return;
    const es = lista.map((p) => p.e), ns = lista.map((p) => p.n);
    const e0 = Math.min(...es), e1 = Math.max(...es), n0 = Math.min(...ns), n1 = Math.max(...ns);
    const ext = Math.max(e1 - e0, n1 - n0, 1), m = 30;
    const k = Math.min((w - 2 * m) / Math.max(e1 - e0, 1e-9), (h - 2 * m) / Math.max(n1 - n0, 1e-9), (Math.min(w, h) - 2 * m) / ext * 4);
    const ox = (w - (e1 - e0) * k) / 2, oy = (h - (n1 - n0) * k) / 2;
    const xy = (p) => [ox + (p.e - e0) * k, oy + (n1 - p.n) * k];
    const susp = new Set((aj?.suspeitas || []).map((s) => `${s.estacao}|${s.ponto}`));
    for (const est of r.estacoes || []) {
      const a = pts[est.ponto];
      if (!a) continue;
      for (const l of est.leituras || []) {
        const b = pts[l.ponto];
        if (!b) continue;
        const [x1, y1] = xy(a), [x2, y2] = xy(b);
        ctx.strokeStyle = susp.has(`${est.id}|${l.ponto}`) ? "#ff5c6c" : l.ligada === false ? "#444" : "#5d6f86";
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      }
    }
    const maior = Math.max(0, ...lista.map((p) => p.elipse?.a || 0));
    const ex = maior > 0 ? (0.04 * ext) / maior : 0;
    for (const [nome, p] of Object.entries(pts)) {
      const [x, y] = xy(p);
      if (p.elipse && ex) {
        ctx.strokeStyle = "#5fb4ff";
        ctx.beginPath();
        ctx.ellipse(x, y, p.elipse.a * ex * k, p.elipse.b * ex * k, p.elipse.az - Math.PI / 2, 0, 2 * Math.PI);
        ctx.stroke();
      }
      ctx.fillStyle = p.estado === "fixo" ? "#e8e8e8" : p.estado === "ponderado" ? "#ffb347" : p.verificado === false ? "#888" : "#4cd07d";
      ctx.beginPath();
      if (p.estado === "fixo") { ctx.moveTo(x, y - 6); ctx.lineTo(x - 5, y + 4); ctx.lineTo(x + 5, y + 4); ctx.closePath(); } else ctx.arc(x, y, 3.5, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = "#cfd6de";
      ctx.font = "11px system-ui";
      ctx.fillText(nome, x + 6, y - 5);
    }
    $("legenda").textContent = IDIOMA.t("▲ fixo · ● ponderado (laranja), novo (verde), sem verificação (cinzento)") + (ex ? " · " + IDIOMA.t("elipses a 95% × {n}", { n: Math.round(ex) }) : "");
  }
  window.addEventListener("resize", desenharEsquema);

  /* ---------------------------------------------------------------- arranque */
  async function carregar() {
    if (!PROJETO) { $("painel").innerHTML = `<section><p class="suave">${IDIOMA.t("Abra um projeto primeiro.")}</p></section>`; return; }
    try {
      const d = await pedir(`/api/redes/estado?projeto=${encodeURIComponent(PROJETO)}`);
      Object.assign(E, { redes: d.redes, epsg: d.epsg, fontes: d.fontes });
      if (!E.atual || !rede()) E.atual = E.redes[0]?.id || null;
      desenharLista();
      desenharPainel();
    } catch (e) { aviso(e.message, "erro"); }
  }
  window.REDES = { estado: E, recarregar: carregar };
  carregar();
})();
